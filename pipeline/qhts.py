"""Daily travel from the Queensland Household Travel Survey (TMR), pooled SEQ waves (unit records, CC BY 4.0).

The survey asks a random sample of households about every trip they made on one day. TMR samples and weights it by
council ("strata"); the SEQ sample covers Noosa, Sunshine Coast, Moreton Bay, Brisbane, Ipswich, Logan, Redland,
Gold Coast and the Beaudesert and Tamborine - Canungra parts of Scenic Rim. Lockyer Valley, Somerset, Boonah and
Toowoomba aren't in it.

Each household is placed by its home SA1 (2021): in its SA2, Greater Brisbane, the region, its council (when the whole
council was sampled) and its sub-region (Metro, Northern and Southern, which were wholly sampled), and in the suburb
holding most of its SA1's dwellings. Figures are about residents of an area, wherever they travelled.

Estimates are weighted ratios (TMR's person weights, which it says to use for trips as well). Their uncertainty comes from
a Poisson bootstrap over households (households, not people or trips, were sampled). Following ABS practice, an estimate
with a relative standard error (RSE) under 25% is shown as it is, 25-50% is shown marked as an estimate ("use with
caution"), and over 50% isn't shown. Areas with fewer than MIN_HOUSEHOLDS surveyed households show nothing; breakdowns
(the shares charts) need MIN_HOUSEHOLDS_BREAKDOWN.

The tables come from TMR's Access database. Reading one needs pyodbc and Microsoft's Access driver (Windows), so the
columns used are kept in sources/qhts/<file>.parquet: rebuilds read those, and only a new wave needs the database.

Returns indicator values in data/external.parquet's shape and writes data/qhts_breakdowns.parquet."""

from __future__ import annotations

from decimal import Decimal

import numpy as np
import pandas as pd

from . import areas, config, fetch
from .paths import DATA, ROOT

ARCHIVE = ROOT / "sources" / "qhts"
SAL_MB = ROOT / "sources" / "tablebuilder" / "correspondences" / "mb2021_sal_counts_qld.parquet"
YEAR = 2025                 # the pooled 2023-26 wave is stored as its middle year; the site labels it with its period
REPLICATES = 300
MIN_HOUSEHOLDS = 20
MIN_HOUSEHOLDS_BREAKDOWN = 100
LONG_TRIP_KM = 200          # trips longer than this are travel away, not daily travel: left out of the average distance

TABLES = {
    "households": ("1_QTS_HOUSEHOLDS", ["HHID", "STRATA_LGA", "HOME_SA1_2021", "HHWGT_25"]),
    "persons": ("2_QTS_PERSONS", ["HHID", "PERSID", "MAINACT", "PERSWGT25"]),
    "trips": ("5_QTS_TRIPS", ["TRIPID", "HHID", "PERSID", "MAINMODE", "OVERALL_PURPOSE", "CUMDIST", "TRAVTIME"]),
    "asgs": ("R_ASGS_2021", ["Sa1_code21", "Sa2_code21", "Gcc_code21"]),
}

MODES = {   # TMR's main mode -> the site's groups (TMR's own GROUPMODE grouping, with drivers and passengers apart)
    "Car driver": "Car as driver", "Motorcycle driver": "Car as driver", "Truck driver": "Car as driver",
    "Car passenger": "Car as passenger", "Motorcycle passenger": "Car as passenger", "Truck passenger": "Car as passenger",
    "Public bus": "Public transport", "Train": "Public transport", "Ferry": "Public transport", "Light rail": "Public transport",
    "School bus (with route number)": "Public transport", "School bus (private/chartered)": "Public transport",
    "Charter/Courtesy/Other bus": "Public transport",
    "Walking": "Walking", "Bicycle": "Cycling or e-scooter", "E-bike or E-scooter": "Cycling or e-scooter",
}
MODE_CATS = ["Car as driver", "Car as passenger", "Public transport", "Walking", "Cycling or e-scooter", "Other"]

PURPOSES = {
    "Work": "Work", "Education": "Education and childcare", "Childcare or Kindergarten": "Education and childcare",
    "Childcare or kindergarten": "Education and childcare", "Shopping / Personal": "Shopping and personal business",
    "Social / Recreation": "Social and recreation", "Pickup/Dropoff/Deliver Someone/Something": "Picking up or dropping off",
}
PURPOSE_CATS = ["Work", "Education and childcare", "Shopping and personal business", "Social and recreation",
                "Picking up or dropping off", "Other"]
SCHOOL = {"Primary School", "Secondary School"}


def _src() -> dict:
    return config.load()["sources"]["qhts"]


def _read_access(path) -> dict[str, pd.DataFrame]:
    import pyodbc  # only to archive a new wave: `uv sync --group qhts`, on Windows with Microsoft's Access driver
    con = pyodbc.connect(r"DRIVER={Microsoft Access Driver (*.mdb, *.accdb)};DBQ=" + str(path))
    out = {}
    for key, (table, cols) in TABLES.items():
        cur = con.execute(f"SELECT {', '.join(f'[{c}]' for c in cols)} FROM [{table}]")
        df = pd.DataFrame.from_records([tuple(r) for r in cur.fetchall()], columns=cols)
        for c in df.columns:                # Access's decimal columns arrive as decimal.Decimal
            if df[c].map(lambda v: isinstance(v, Decimal)).any():
                df[c] = df[c].astype(float)
        out[key] = df
    con.close()
    return out


def load(refresh: bool = False) -> dict[str, pd.DataFrame]:
    src = _src()
    ARCHIVE.mkdir(parents=True, exist_ok=True)
    paths = {k: ARCHIVE / f"{src['file']}_{k}.parquet" for k in TABLES}
    if refresh or not all(p.exists() for p in paths.values()):
        db = fetch.cached(f"qhts/{src['file']}.accdb", src["url"], refresh=refresh)
        for k, df in _read_access(db).items():
            df.to_parquet(paths[k], index=False)
        print(f"  qhts: archived {src['file']} tables in sources/qhts/")
    return {k: pd.read_parquet(p) for k, p in paths.items()}


def _code(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s, errors="coerce").astype("Int64").astype(str)


def _household_sums(t: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """One row per household: weighted sums of everything the estimates are ratios of."""
    p = t["persons"][["HHID", "PERSID", "MAINACT", "PERSWGT25"]].rename(columns={"PERSWGT25": "w"})
    tr = t["trips"].merge(p[["PERSID", "w", "MAINACT"]], on="PERSID", how="inner")
    tr["mode"] = tr["MAINMODE"].map(MODES).fillna("Other")
    tr["purpose"] = tr["OVERALL_PURPOSE"].map(PURPOSES).fillna("Other")
    short = tr["CUMDIST"].notna() & (tr["CUMDIST"] <= LONG_TRIP_KM)
    school = tr["MAINACT"].isin(SCHOOL) & (tr["purpose"] == "Education and childcare")
    w = tr["w"]
    cols = {
        "trips": w,
        "time": w * tr["TRAVTIME"].fillna(0),
        "dist": (w * tr["CUMDIST"]).where(short, 0.0),
        "dist_n": w.where(short, 0.0),
        "school": w.where(school, 0.0),
        "school_car": w.where(school & tr["mode"].isin(["Car as driver", "Car as passenger"]), 0.0),
        "school_active": w.where(school & tr["mode"].isin(["Walking", "Cycling or e-scooter"]), 0.0),
    }
    cols |= {f"m:{c}": w.where(tr["mode"] == c, 0.0) for c in MODE_CATS}
    cols |= {f"p:{c}": w.where(tr["purpose"] == c, 0.0) for c in PURPOSE_CATS}
    sums = pd.DataFrame(cols).assign(HHID=tr["HHID"]).groupby("HHID").sum()
    persons = p.groupby("HHID")["w"].sum().rename("persons")
    return sums.reindex(persons.index, fill_value=0.0).join(persons)


def _places(t: dict[str, pd.DataFrame], area_df: pd.DataFrame) -> pd.DataFrame:
    """Each household's areas, one row per (household, area id)."""
    cfg = config.load()
    hh = t["households"][["HHID", "STRATA_LGA", "HOME_SA1_2021"]].copy()
    hh["sa1"] = _code(hh["HOME_SA1_2021"])
    asgs = t["asgs"].assign(sa1=lambda d: _code(d["Sa1_code21"]), sa2=lambda d: _code(d["Sa2_code21"]))
    hh = hh.merge(asgs[["sa1", "sa2", "Gcc_code21"]], on="sa1", how="left")
    known = set(area_df["area_id"])
    rows = [hh[["HHID"]].assign(area_id="sa2:" + hh["sa2"])]
    rows.append(hh.loc[hh["Gcc_code21"] == "3GBRI", ["HHID"]].assign(area_id="gccsa:3GBRI"))
    in_region = hh["sa2"].radd("sa2:").isin(known)
    rows.append(hh.loc[in_region, ["HHID"]].assign(area_id=f"region:{cfg['scope']['region']}"))

    # Councils and sub-regions: only where TMR sampled the whole council
    whole = {str(k): v for k, v in _src()["strata"].items()}        # stratum -> LGA code, whole councils only
    lga = hh["STRATA_LGA"].astype(str).map(whole)
    rows.append(hh.loc[lga.notna(), ["HHID"]].assign(area_id="lga:" + lga[lga.notna()]))
    for key, sub in cfg["regions"]["subregions"].items():
        if key == "verified" or sub.get("partial_lgas") or not set(sub["lgas"]) <= set(whole.values()):
            continue
        rows.append(hh.loc[lga.isin(sub["lgas"]), ["HHID"]].assign(area_id=f"subregion:{key}"))

    # Suburbs: the one holding most of the SA1's dwellings (SA1s nearly always sit inside one suburb)
    mb = pd.read_parquet(SAL_MB)
    by = mb.groupby(["SA1_CODE_2021", "SAL_CODE_2021"])["Dwelling"].sum().reset_index()
    top = by.sort_values("Dwelling", ascending=False).drop_duplicates("SA1_CODE_2021")
    sal = hh["sa1"].map(top.set_index("SA1_CODE_2021")["SAL_CODE_2021"])
    rows.append(hh.loc[sal.notna(), ["HHID"]].assign(area_id="sal:" + sal[sal.notna()]))
    out = pd.concat(rows, ignore_index=True)
    return out[out["area_id"].isin(known)]


# Indicators: id -> (numerator column(s), denominator column, scale)
RATIOS = {
    "daily_trips": (["trips"], "persons", 1),
    "daily_travel_minutes": (["time"], "persons", 1),
    "daily_trip_km": (["dist"], "dist_n", 1),
    "daily_car_share": (["m:Car as driver", "m:Car as passenger"], "trips", 100),
    "daily_pt_share": (["m:Public transport"], "trips", 100),
    "daily_active_share": (["m:Walking", "m:Cycling or e-scooter"], "trips", 100),
    "school_car_share": (["school_car"], "school", 100),
    "school_active_share": (["school_active"], "school", 100),
}


def build(refresh: bool = False) -> pd.DataFrame:
    t = load(refresh)
    area_df = areas.load()
    H = _household_sums(t)
    places = _places(t, area_df)
    places = places[places["HHID"].isin(H.index)]
    n_hh = places.groupby("area_id").size()

    rng = np.random.default_rng(20261223)
    R = rng.poisson(1.0, size=(len(H), REPLICATES)).astype(float)
    row = pd.Series(np.arange(len(H)), index=H.index)
    idx = row[places["HHID"]].to_numpy()
    codes, area_ids = pd.factorize(places["area_id"])

    def area_sums(col: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """(estimate, replicates) of an area total of a household column."""
        est = np.bincount(codes, weights=col[idx], minlength=len(area_ids))
        reps = np.zeros((len(area_ids), REPLICATES))
        np.add.at(reps, codes, col[idx, None] * R[idx])
        return est, reps

    cache: dict[str, tuple[np.ndarray, np.ndarray]] = {}

    def total(cols: list[str]) -> tuple[np.ndarray, np.ndarray]:
        key = "+".join(cols)
        if key not in cache:
            cache[key] = area_sums(H[cols].sum(axis=1).to_numpy())
        return cache[key]

    ind_rows, dropped = [], {}
    with np.errstate(divide="ignore", invalid="ignore"):
        for ind, (num, den, scale) in RATIOS.items():
            (n, nr), (d, dr) = total(num), total([den])
            est = n / d * scale
            se = (nr / dr * scale).std(axis=1, ddof=1)
            rse = se / est
            ok = (n_hh.reindex(area_ids).to_numpy() >= MIN_HOUSEHOLDS) & np.isfinite(est) & (d > 0) & (rse <= 0.5)
            dropped[ind] = int((~ok).sum())
            ind_rows.append(pd.DataFrame({"area_id": area_ids[ok], "indicator": ind, "year": YEAR, "value": est[ok],
                                          "method": np.where(rse[ok] <= 0.25, "derived", "estimated")}))
    ind_df = pd.concat(ind_rows, ignore_index=True)

    bd_rows = []
    big = n_hh.reindex(area_ids).to_numpy() >= MIN_HOUSEHOLDS_BREAKDOWN
    for bd, prefix, cats in (("daily_mode", "m:", MODE_CATS), ("daily_purpose", "p:", PURPOSE_CATS)):
        for c in cats:
            est, _ = total([prefix + c])
            bd_rows.append(pd.DataFrame({"area_id": area_ids[big], "breakdown": bd, "category": c, "year": YEAR,
                                         "value": est[big]}))
    bd_df = pd.concat(bd_rows, ignore_index=True)
    bd_df.to_parquet(DATA / "qhts_breakdowns.parquet", index=False)

    kinds = ind_df.drop_duplicates("area_id")["area_id"].str.split(":").str[0].value_counts().to_dict()
    print(f"  qhts: {len(H)} households, {len(ind_df)} values for {ind_df['area_id'].nunique()} areas {kinds}; "
          f"breakdowns for {bd_df['area_id'].nunique()} areas; "
          f"{(ind_df['method'] == 'estimated').sum()} values flagged RSE 25-50%")
    return ind_df
