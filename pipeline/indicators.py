"""Indicators and breakdowns for every area and Census year, from the DataPack tables.

- 2021 from the General Community Profile (all area types, suburbs included).
- 2011 and 2016 from the Time Series Profile (LGAs, SA2s, comparators and custom areas).
- 2011 and 2016 from TableBuilder exports (`tb` in the config, see tablebuilder.py) for measures the Time Series
  Profile lacks, and for every area it doesn't cover (suburbs; the region's medians).
- The region (a custom area) is the sum of its parts; its medians are estimated.

Each value carries a method:
  published   ABS's own figure (counts, and medians for ABS areas)
  derived     a share or ratio calculated from ABS counts for an ABS area
  aggregated  a count, share or ratio for a custom area, from summed ABS counts
  estimated   a median ABS doesn't publish for the area, interpolated from binned counts (or a ratio of sums); or
              a TableBuilder value built partly from units shared between areas, or from a split income band

Writes data/indicators.parquet and data/breakdowns.parquet."""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import areas, census, config, medians, spec, tablebuilder
from .paths import DATA

CUSTOM_TYPES = ("region",)


def with_custom(frame: pd.DataFrame, area_df: pd.DataFrame) -> pd.DataFrame:
    """Add one row per custom area: the sum of its components (NaN if any component is NaN).
    A merged row ("lga:35740+36720", a council later split in two) stands in for all the components it covers.
    Merged rows themselves are dropped from the result: they aren't areas of the site."""
    merged = {m: set(tablebuilder.parts_of(m)) for m in frame.index if "+" in m}
    rows = {}
    for r in area_df[area_df["type"].isin(CUSTOM_TYPES)].itertuples():
        comps = [c for c in r.components if c in frame.index]
        missing = set(r.components) - set(comps)
        for m, covers in merged.items():
            if covers <= missing:
                comps.append(m)
                missing -= covers
        if missing:
            continue   # e.g. a component without TSP data
        rows[r.area_id] = frame.loc[comps].sum(axis=0, skipna=False, min_count=1)
    frame = frame.loc[[i for i in frame.index if "+" not in i]]
    if not rows:
        return frame
    return pd.concat([frame, pd.DataFrame.from_dict(rows, orient="index")])


def _div(num: pd.Series, den: pd.Series) -> pd.Series:
    return num / den.where(den != 0)


def evaluate(ind: dict, frame: pd.DataFrame, pack: str, year: int, custom: pd.Index) -> pd.DataFrame:
    """Values of one indicator for every row of `frame`: DataFrame(value, method)."""
    s = ind.get(pack.lower()) or {}
    y = year if pack in ("TSP", "TB") else None
    is_custom = frame.index.isin(custom)
    kind = ind["type"]
    if kind == "count":
        value = spec.total(frame, s["num"], y)
        method = np.where(is_custom, "aggregated", "published")
    elif kind in ("share", "ratio"):
        value = _div(spec.total(frame, s["num"], y), spec.total(frame, s["den"], y))
        if kind == "share":
            value = value * 100
        method = np.where(is_custom, "aggregated", "derived")
    elif kind == "median":
        est = ind.get("estimate") or {}
        if pack == "TB":                    # TableBuilder has no medians: every value is interpolated
            method = np.full(len(frame), "estimated", dtype=object)
            if "ratio_tb" in est:
                value = _div(spec.total(frame, est["ratio_tb"]["num"]), spec.total(frame, est["ratio_tb"]["den"]))
            else:
                cols, bounds = tablebuilder.bin_columns(frame, est["bins_tb"])
                if not cols:
                    raise KeyError(f"no {est['bins_tb']} bins")
                value = frame[cols].apply(lambda row: medians.interpolate(row.to_numpy(), bounds), axis=1)
            if est.get("floor"):            # ABS gives median age in whole years, rounded down
                value = np.floor(value)
        else:
            value = spec.total(frame, s["num"], y).where(~is_custom)
            method = np.where(is_custom, "estimated", "published")
            if pack == "GCP" and is_custom.any():
                sub = frame.loc[is_custom]
                if "ratio" in est:
                    value.loc[is_custom] = _div(spec.total(sub, est["ratio"]["num"]), spec.total(sub, est["ratio"]["den"]))
                elif "bins_gcp" in est:
                    value.loc[is_custom] = estimate_from_bins(sub, census.bins(est["bins_gcp"]))
    else:
        raise ValueError(f"{ind['id']}: type {kind} isn't computed from the Census")
    return pd.DataFrame({"value": value.astype(float), "method": method}, index=frame.index)


def _tb_spec_kinds(ind_or_cat) -> set[str]:
    """Which TableBuilder datasets (P, D, F, W) a tb spec reads."""
    out = set()
    def walk(x):
        if isinstance(x, dict):
            for v in x.values():
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)
        elif isinstance(x, str):
            out.add(x.lstrip("-")[0])
    walk(ind_or_cat)
    return out


def _mark_estimates(v: pd.DataFrame, shared: pd.DataFrame, kinds: set[str], year: int, estimated_years) -> pd.DataFrame:
    """A TableBuilder value is an estimate where its area leans on shared units for more than 1% of a dataset it
    reads (tablebuilder.SHARED), or where the config says the year's bands are split (tb_estimated)."""
    if year in (estimated_years or []):
        v["method"] = "estimated"
        return v
    cols = [f"shared:{k}" for k in kinds if f"shared:{k}" in shared]
    if cols:
        lean = shared.reindex(v.index)[cols].max(axis=1).fillna(0) > tablebuilder.SHARED
        v.loc[lean.to_numpy(), "method"] = "estimated"
    return v


def estimate_from_bins(frame: pd.DataFrame, bins: list[list]) -> pd.Series:
    cols = [b[0] for b in bins]
    bounds = [(b[1], b[2]) for b in bins]
    return frame[cols].apply(lambda row: medians.interpolate(row.to_numpy(), bounds), axis=1)


def _years(ind_or_cat_tsp) -> list[int]:
    return [2011, 2016] if ind_or_cat_tsp else []


def _has(s, year: int) -> bool:
    """Whether a `tb` spec (a list, a {num, den} pair, or either per year) gives columns for that year."""
    if not s:
        return False
    if isinstance(s, dict) and ("num" in s or "den" in s):
        return all(_has(s[k], year) for k in s)
    return bool(spec.expand(s, year))


def build() -> tuple[pd.DataFrame, pd.DataFrame]:
    cfg = config.load()
    area_df = areas.load()
    custom = pd.Index(area_df.loc[area_df["type"].isin(CUSTOM_TYPES), "area_id"])
    frames = census.load()
    gcp = with_custom(frames["GCP"], area_df)
    tsp = with_custom(frames["TSP"], area_df)
    tb, shared = {}, {}
    for y, f in tablebuilder.load().items():
        sc = [c for c in f.columns if c.startswith("shared:")]
        shared[y] = f[sc]                   # custom areas' sums aren't affected by sharing within them: none
        f = with_custom(f.drop(columns=sc), area_df)
        tb[y] = f.drop(index=[i for i in tablebuilder.hidden(y) if i in f.index])

    def tb_run(ind_or_cat, year, fn):
        """fn(frame) on TableBuilder's frame for the year; None if the tables it needs aren't there yet."""
        try:
            return fn(tb[year])
        except KeyError as e:
            print(f"  ({ind_or_cat.get('id') or ind_or_cat.get('label')} {year}: no TableBuilder figures yet: {e})")
            return None

    out = []
    for ind in cfg["indicators"]:
        if ind["type"] in ("external", "survey"):
            continue
        has_tb = bool(ind.get("tb") or {"bins_tb", "ratio_tb"} & set(ind.get("estimate") or {}))
        kinds = _tb_spec_kinds(ind.get("tb")) | {(ind.get("estimate") or {}).get("bins_tb", " ")[0]} - {" "}
        if "ratio_tb" in (ind.get("estimate") or {}):
            kinds |= _tb_spec_kinds(ind["estimate"]["ratio_tb"])
        runs = [(evaluate(ind, gcp, "GCP", 2021, custom), 2021)]
        for y in sorted(tb) if (ind.get("tsp") or has_tb) else []:
            have = None
            if ind.get("tsp"):
                have = evaluate(ind, tsp, "TSP", y, custom)
                have = have[have["value"].notna()]
                runs.append((have, y))
            if has_tb and (not ind.get("tb") or _has(ind["tb"], y)):
                v = tb_run(ind, y, lambda f: evaluate(ind, f, "TB", y, custom))
                if v is not None:
                    if have is not None:            # the Time Series Profile wins where it has a value
                        v = v[~v.index.isin(have.index)]
                    runs.append((_mark_estimates(v, shared[y], kinds, y, ind.get("tb_estimated")), y))
        for v, year in runs:
            v = v.copy()
            v["area_id"], v["indicator"], v["year"] = v.index, ind["id"], year
            out.append(v.reset_index(drop=True))
    ind_df = pd.concat(out, ignore_index=True)
    ind_df = ind_df[ind_df["value"].notna()][["area_id", "indicator", "year", "value", "method"]]

    out = []
    for bd in cfg["breakdowns"]:
        if bd.get("source"):                # built by its own module (qhts)
            continue
        has_tsp = all(c.get("tsp") for c in bd["categories"])
        has_tb = all(c.get("tb") for c in bd["categories"])
        cats = [(c, gcp, "gcp", None) for c in bd["categories"]]
        rows = [(2021, gcp, "gcp", None, None)]
        for y in sorted(tb):
            if has_tsp:
                rows.append((y, tsp, "tsp", y, None))
            if has_tb and all(_has(c["tb"], y) for c in bd["categories"]):
                rows.append((y, tb[y], "tb", y, tsp.index if has_tsp else None))
        for year, frame, key, y, skip in rows:
            vals = {}
            try:
                for cat in bd["categories"]:
                    vals[cat["label"]] = spec.total(frame, cat[key], y)
            except KeyError as e:
                print(f"  ({bd['id']} {year}: no TableBuilder figures yet: {e})")
                continue
            for label, val in vals.items():
                if skip is not None:                # Time Series Profile areas keep its figures
                    tsp_ok = spec.total(tsp, next(c for c in bd["categories"] if c["label"] == label)["tsp"], y).dropna()
                    val = val[~val.index.isin(tsp_ok.index)]
                out.append(pd.DataFrame({"area_id": val.index, "breakdown": bd["id"], "category": label,
                                         "year": year, "value": val.to_numpy()}))
    bd_df = pd.concat(out, ignore_index=True)
    bd_df = bd_df[bd_df["value"].notna()]
    # Perturbation can push a difference of counts slightly below zero ("Other" categories).
    bd_df["value"] = bd_df["value"].clip(lower=0)

    ind_df.to_parquet(DATA / "indicators.parquet", index=False)
    bd_df.to_parquet(DATA / "breakdowns.parquet", index=False)
    print(f"  indicators: {len(ind_df)} values; breakdowns: {len(bd_df)} values")
    return ind_df, bd_df
