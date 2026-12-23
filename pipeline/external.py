"""Non-Census-DataPack sources, from the ABS Data API (SDMX, CSV):

- Estimated resident population (ERP), 30 June each year: LGAs from Data by Region (2020 on) and
  ERP by LGA (2001-2021), both on ASGS 2021 LGAs; SA2s, Queensland and Greater Brisbane from the annual ERP flow. Custom areas are the sums.
  erp_growth = average annual growth over the previous five years.
- SEIFA 2021: IRSD score and Australian decile, IRSAD score, for LGAs, SA2s and suburbs.
  SEIFA scores can't be summed, so custom areas have none.
- QGSO population projections, 2025 edition, 2021-2046 in five-year steps: low, medium and high series
  for LGAs and Queensland, medium for SA2s. Custom areas are sums; Toowoomba's urban part has only the
  medium series (from its SA2s), so its low and high are scaled by Toowoomba LGA's low/medium and
  high/medium ratios (method "estimated").
- rent_to_income: median weekly rent / median weekly household income, from the Census indicators.
- Daily travel from TMR's Queensland Household Travel Survey (pipeline/qhts.py), which also writes
  data/qhts_breakdowns.parquet.

Writes data/external.parquet in the same shape as data/indicators.parquet."""

from __future__ import annotations

import pandas as pd

from . import areas, config, fetch, qhts
from .paths import DATA

CSV = {"Accept": "application/vnd.sdmx.data+csv"}


def _sdmx(name: str, flow: str, key: str, refresh: bool, **params) -> pd.DataFrame:
    base = config.load()["sources"]["abs_api"]["base"]
    url = f"{base}/{flow}/{key}"
    path = fetch.cached(f"abs_api/{name}.csv", url, params={"dimensionAtObservation": "AllDimensions", **params},
                        headers=CSV, refresh=refresh)
    return pd.read_csv(path, dtype=str)


def erp(area_df: pd.DataFrame, refresh: bool = False) -> pd.DataFrame:
    src = config.load()["sources"]["abs_api"]["erp"]
    lga = _sdmx("erp_lga", src["lga"]["flow"], src["lga"]["key"], refresh)
    lga = pd.DataFrame({"area_id": "lga:" + lga["LGA_2021"], "year": lga["TIME_PERIOD"], "value": lga["OBS_VALUE"]})
    # Data by Region starts in 2020; earlier years come from the ERP-by-LGA flow on the same
    # 2021 boundaries. Where both have a year, Data by Region (the later release) wins.
    hist = _sdmx("erp_lga_history", src["lga_history"]["flow"], src["lga_history"]["key"], refresh)
    hist = pd.DataFrame({"area_id": "lga:" + hist["LGA_2021"], "year": hist["TIME_PERIOD"], "value": hist["OBS_VALUE"]})
    lga = pd.concat([lga, hist]).drop_duplicates(["area_id", "year"], keep="first")
    other = _sdmx("erp_asgs", src["other"]["flow"], src["other"]["key"], refresh)
    other = pd.DataFrame({"area_id": other["REGION_TYPE"].str.lower() + ":" + other["ASGS_2021"],
                          "year": other["TIME_PERIOD"], "value": other["OBS_VALUE"]})
    df = pd.concat([lga, other])
    df["year"] = df["year"].astype(int)
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    df = df[df["area_id"].isin(area_df["area_id"]) & df["value"].notna()]
    df["method"] = "published"

    wide = df.pivot_table(index="area_id", columns="year", values="value", aggfunc="first")
    custom = []
    for r in area_df[area_df["components"].notna()].itertuples():
        if all(c in wide.index for c in r.components):
            s = wide.loc[list(r.components)].sum(axis=0, skipna=False, min_count=1)
            custom.append(pd.DataFrame({"area_id": r.area_id, "year": s.index, "value": s.to_numpy(),
                                        "method": "aggregated"}))
    df = pd.concat([df, *custom], ignore_index=True)
    df = df[df["value"].notna()]
    df["indicator"] = "erp"

    g = df.pivot_table(index="area_id", columns="year", values="value", aggfunc="first")
    years = sorted(g.columns)
    growth = []
    for y in years:
        if y - 5 in g.columns:
            base = g[y - 5].where(g[y - 5] > 0)       # areas empty five years earlier have no rate
            rate = ((g[y] / base) ** (1 / 5) - 1) * 100
            growth.append(pd.DataFrame({"area_id": rate.index, "year": y, "value": rate.to_numpy()}))
    growth = pd.concat(growth, ignore_index=True).dropna()
    methods = df.drop_duplicates("area_id").set_index("area_id")["method"]
    growth["method"] = growth["area_id"].map(methods).replace({"published": "derived"})
    growth["indicator"] = "erp_growth"
    return pd.concat([df, growth], ignore_index=True)


SEIFA = {("IRSD", "SCORE"): "irsd_score", ("IRSD", "RWAD"): "irsd_decile", ("IRSAD", "SCORE"): "irsad_score"}


def seifa(area_df: pd.DataFrame, refresh: bool = False) -> pd.DataFrame:
    flows = config.load()["sources"]["abs_api"]["seifa"]
    out = []
    for kind, flow in flows.items():
        raw = _sdmx(f"seifa_{kind}", flow, "all", refresh)
        code_col = raw.columns[1]       # LGA_2021, ASGS_2021 or SAL
        raw["area_id"] = f"{kind}:" + raw[code_col]
        raw["indicator"] = [SEIFA.get((t, m)) for t, m in zip(raw["SEIFAINDEXTYPE"], raw["SEIFA_MEASURE"])]
        raw = raw[raw["indicator"].notna() & raw["area_id"].isin(area_df["area_id"])]
        out.append(pd.DataFrame({"area_id": raw["area_id"], "indicator": raw["indicator"], "year": 2021,
                                 "value": pd.to_numeric(raw["OBS_VALUE"], errors="coerce"), "method": "published"}))
    return pd.concat(out, ignore_index=True).dropna(subset=["value"])


SERIES = {"Medium series": "proj_pop", "Low series": "proj_low", "High series": "proj_high"}


def _proj_years(header: list) -> list[int]:
    return [int(float(str(h).split()[0])) for h in header]


def projections(area_df: pd.DataFrame, refresh: bool = False) -> pd.DataFrame:
    src = config.load()["sources"]["qgso"]
    lga_path = fetch.cached("qgso/projections_lga.xlsx", src["lga"], refresh=refresh)
    sa2_path = fetch.cached("qgso/projections_sa2.xlsx", src["sa2"], refresh=refresh)
    names = {r.name: r.area_id for r in area_df[area_df["type"].isin(["lga", "ste"])].itertuples()}
    names["Queensland"] = "ste:3"
    rows = []
    for sheet, ind in SERIES.items():
        x = pd.read_excel(lga_path, sheet_name=sheet, header=None)
        hdr = next(i for i in range(10) if any(str(c).startswith("2021") for c in x.iloc[i]))
        first = next(j for j, c in enumerate(x.iloc[hdr]) if str(c).startswith("2021"))
        years = _proj_years(x.iloc[hdr, first:first + 6].tolist())
        for r in x.iloc[hdr + 1:].itertuples(index=False):
            aid = names.get(str(r[0]).strip())
            if aid:
                rows += [(aid, ind, y, float(v)) for y, v in zip(years, r[first:first + 6])]
    x = pd.read_excel(sa2_path, sheet_name="Data", header=None)
    hdr = next(i for i in range(10) if any(str(c).startswith("2021") for c in x.iloc[i]))
    first = next(j for j, c in enumerate(x.iloc[hdr]) if str(c).startswith("2021"))
    years = _proj_years(x.iloc[hdr, first:first + 6].tolist())
    sa2s = set(area_df.loc[area_df["type"] == "sa2", "area_id"])
    for r in x.iloc[hdr + 2:].itertuples(index=False):
        aid = f"sa2:{r[4]}"
        if aid in sa2s:
            rows += [(aid, "proj_pop", y, float(v)) for y, v in zip(years, r[6:12])]
    df = pd.DataFrame(rows, columns=["area_id", "indicator", "year", "value"])
    df["method"] = "published"
    lgas = {r.area_id for r in area_df.itertuples() if r.type == "lga"}
    found = set(df.loc[df["area_id"].str.startswith("lga:"), "area_id"])
    if lgas - found:
        raise KeyError(f"QGSO projections: no LGA row for {sorted(lgas - found)}")

    wide = {ind: g.pivot_table(index="area_id", columns="year", values="value") for ind, g in df.groupby("indicator")}
    custom = []
    for r in area_df[area_df["components"].notna()].itertuples():
        comps = list(r.components)
        for ind, w in wide.items():
            parts, method = [], "aggregated"
            for c in comps:
                if c in w.index:
                    parts.append(w.loc[c])
                elif ind != "proj_pop" and c in wide["proj_pop"].index:
                    # an SA2 of a partial LGA: scale its medium series by its LGA's ratio
                    lga = "lga:" + area_df.set_index("area_id").at[c, "parent_lga"]
                    parts.append(wide["proj_pop"].loc[c] * w.loc[lga] / wide["proj_pop"].loc[lga])
                    method = "estimated"
                else:
                    parts = None
                    break
            if parts:
                s = sum(parts)
                custom.append(pd.DataFrame({"area_id": r.area_id, "indicator": ind, "year": s.index, "value": s.to_numpy(), "method": method}))
    return pd.concat([df, *custom], ignore_index=True)


def rent_to_income() -> pd.DataFrame:
    d = pd.read_parquet(DATA / "indicators.parquet")
    d = d[d["indicator"].isin(["median_rent", "median_household_income"])]
    v = d.pivot_table(index=["area_id", "year"], columns="indicator", values="value").dropna()
    m = d.pivot_table(index=["area_id", "year"], columns="indicator", values="method", aggfunc="first").reindex(v.index)
    est = (m == "estimated").any(axis=1)
    out = pd.DataFrame({"value": v["median_rent"] / v["median_household_income"] * 100,
                        "method": est.map({True: "estimated", False: "derived"})}).reset_index()
    out["indicator"] = "rent_to_income"
    return out


def build(refresh: bool = False) -> pd.DataFrame:
    area_df = areas.load()
    df = pd.concat([erp(area_df, refresh), seifa(area_df, refresh), projections(area_df, refresh), rent_to_income(),
                    qhts.build(refresh)], ignore_index=True)
    df = df[["area_id", "indicator", "year", "value", "method"]]
    df.to_parquet(DATA / "external.parquet", index=False)
    print(f"  external: {len(df)} values ({df['indicator'].value_counts().to_dict()})")
    from . import growth
    growth.build(df, refresh)
    return df
