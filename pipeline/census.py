"""2021 Census DataPacks: the General Community Profile (GCP, 2021) and the Time Series Profile
(TSP, 2011/2016/2021 on 2021 boundaries), and the Working Population Profile (WPP, 2021, people counted
where they work: the W tables, written in the config next to the GCP columns).

Downloads each pack once into raw/datapacks/, reads only the tables the config refers to, keeps
only the areas in scope and writes one wide table per pack: data/census/{gcp,tsp}.parquet
(rows = area_id, columns = "TABLE:COLUMN"). ABS marks unavailable cells ".."; they become NaN."""

from __future__ import annotations

import io
import re
import zipfile

import pandas as pd

from . import areas, config, fetch, spec
from .paths import DATA

OUT = DATA / "census"
GEO_TYPE = {"LGA": "lga", "SA2": "sa2", "SAL": "sal", "STE": "ste", "GCCSA": "gccsa"}

# Single years of age 0-79 then five-year groups, for interpolating median age (GCP G04).
AGE_TOP = [("80_84", 80, 85), ("85_89", 85, 90), ("90_94", 90, 95), ("95_99", 95, 100), ("100_yr_over", 100, None)]


def age_bins() -> list[list]:
    bins = [[f"{'G04A' if a < 55 else 'G04B'}:Age_yr_{a}_P", a, a + 1] for a in range(80)]
    return bins + [[f"G04B:Age_yr_{k}_P", lo, hi] for k, lo, hi in AGE_TOP]


def bins(name: str) -> list[list]:
    b = config.load()["bins"][name]
    return age_bins() if b == "generated" else b


def referenced_columns() -> dict[str, set[str]]:
    """Every "TABLE:COLUMN" the config uses, by pack."""
    cfg = config.load()
    cols = {"GCP": set(), "TSP": set(), "WPP": set()}

    def add_gcp(s):
        for c in spec.columns(s):
            cols["WPP" if c.startswith("W") else "GCP"].add(c)

    def add_tsp(s):
        for y in spec.CENSUS_YEARS:
            cols["TSP"].update(spec.columns(s, y))

    for ind in cfg["indicators"]:
        for part in ("num", "den"):
            add_gcp((ind.get("gcp") or {}).get(part))
            add_tsp((ind.get("tsp") or {}).get(part))
        est = ind.get("estimate") or {}
        if "ratio" in est:
            add_gcp(est["ratio"]["num"]); add_gcp(est["ratio"]["den"])
        if "bins_gcp" in est:
            add_gcp([b[0] for b in bins(est["bins_gcp"])])
    for bd in cfg["breakdowns"]:
        for cat in bd["categories"]:
            add_gcp(cat.get("gcp"))
            add_tsp(cat.get("tsp"))
    return cols


def _pack_zip(pack: str, geo: str, refresh: bool) -> zipfile.ZipFile:
    cfg = config.load()
    src = cfg["sources"]["datapacks"]
    state = cfg["scope"]["state_abbr"]
    url = src["url"].format(pack=pack, geo=geo, state=state)
    path = fetch.cached(f"datapacks/2021_{pack}_{geo}_{state}.zip", url, refresh=refresh)
    return zipfile.ZipFile(path)


def _read_tables(z: zipfile.ZipFile, tables: set[str], geo: str, state: str) -> pd.DataFrame:
    frames = []
    for table in sorted(tables):
        # GCP/TSP: ..._G01_QLD_LGA.csv; WPP: ..._W09A_QLD_POW_LGA.csv, ..._W09A_POW_QLDGCCSA.csv
        pat = re.compile(rf"2021Census_{table}[A-Z]?_(?:{state}_)?(?:POW_)?(?:{state})?{geo}\.csv$")
        names = [n for n in z.namelist() if pat.search(n)]
        if not names:
            raise FileNotFoundError(f"table {table} not in the {geo} DataPack")
        for n in names:
            df = pd.read_csv(io.BytesIO(z.read(n)), dtype=str)
            code_col = df.columns[0]
            df = df.set_index(code_col)
            df.columns = [f"{table}:{c}" for c in df.columns]
            frames.append(df)
    wide = pd.concat(frames, axis=1)
    wide = wide.loc[:, ~wide.columns.duplicated()]
    wide = wide.apply(lambda s: pd.to_numeric(s.str.strip().replace("..", None), errors="coerce"))
    codes = wide.index.astype(str).str.replace(r"^(LGA|SAL)", "", regex=True)
    wide.index = [f"{GEO_TYPE[geo]}:{c}" for c in codes]
    return wide


def build(refresh: bool = False) -> dict[str, pd.DataFrame]:
    cfg = config.load()
    state = cfg["scope"]["state_abbr"]
    wanted_ids = set(areas.load()["area_id"])
    cols = referenced_columns()
    OUT.mkdir(parents=True, exist_ok=True)
    out = {}
    for pack, geos in cfg["sources"]["datapacks"]["packs"].items():
        tables = {c.split(":")[0] for c in cols[pack]}
        parts = []
        for geo in geos:
            with _pack_zip(pack, geo, refresh) as z:
                wide = _read_tables(z, tables, geo, state)
            parts.append(wide.loc[wide.index.isin(wanted_ids)])
        frame = pd.concat(parts)
        missing = sorted(cols[pack] - set(frame.columns))
        if missing:
            raise KeyError(f"{pack}: {len(missing)} configured columns not in the DataPacks: {missing}")
        frame = frame[sorted(cols[pack])]
        frame.index.name = "area_id"
        frame.to_parquet(OUT / f"{pack.lower()}.parquet")
        out[pack] = frame
        print(f"  {pack}: {frame.shape[0]} areas x {frame.shape[1]} columns")
    return out


def load() -> dict[str, pd.DataFrame]:
    """GCP (with the WPP columns joined on: they share the 2021 run) and TSP."""
    gcp = pd.read_parquet(OUT / "gcp.parquet")
    wpp_path = OUT / "wpp.parquet"
    if wpp_path.exists():
        gcp = gcp.join(pd.read_parquet(wpp_path), how="left")
    return {"GCP": gcp, "TSP": pd.read_parquet(OUT / "tsp.parquet")}
