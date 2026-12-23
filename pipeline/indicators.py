"""Indicators and breakdowns for every area and Census year, from the DataPack tables.

- 2021 from the General Community Profile (all area types, suburbs included).
- 2011 and 2016 from the Time Series Profile (LGAs, SA2s, comparators and custom areas).
- 2011 and 2016 for measures the Time Series Profile lacks, from TableBuilder exports (`tb` in the config):
  councils, Greater Brisbane and Queensland only, see tablebuilder.py.
- Custom areas (region, sub-regions) are the sums of their parts; their medians are estimated.

Each value carries a method:
  published   ABS's own figure (counts, and medians for ABS areas)
  derived     a share or ratio calculated from ABS counts for an ABS area
  aggregated  a count, share or ratio for a custom area, from summed ABS counts
  estimated   a median for a custom area, interpolated from binned counts (or a ratio of sums)

Writes data/indicators.parquet and data/breakdowns.parquet."""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import areas, census, config, medians, spec, tablebuilder
from .paths import DATA

CUSTOM_TYPES = ("region", "subregion")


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
        value = spec.total(frame, s["num"], y).where(~is_custom)
        method = np.where(is_custom, "estimated", "published")
        est = ind.get("estimate") or {}
        if pack == "GCP" and is_custom.any():
            sub = frame.loc[is_custom]
            if "ratio" in est:
                value.loc[is_custom] = _div(spec.total(sub, est["ratio"]["num"]), spec.total(sub, est["ratio"]["den"]))
            elif "bins_gcp" in est:
                value.loc[is_custom] = estimate_from_bins(sub, census.bins(est["bins_gcp"]))
    else:
        raise ValueError(f"{ind['id']}: type {kind} isn't computed from the Census")
    return pd.DataFrame({"value": value.astype(float), "method": method}, index=frame.index)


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
    tb = {y: with_custom(f, area_df) for y, f in tablebuilder.load().items()}
    tb = {y: f.drop(index=[i for i in tablebuilder.hidden(y) if i in f.index]) for y, f in tb.items()}

    out = []
    for ind in cfg["indicators"]:
        if ind["type"] in ("external", "survey"):
            continue
        runs = [("GCP", gcp, 2021)] + [("TSP", tsp, y) for y in _years(ind.get("tsp"))]
        if not ind.get("tsp") and ind.get("tb"):
            runs += [("TB", tb[y], y) for y in sorted(tb) if _has(ind["tb"], y)]
        for pack, frame, year in runs:
            v = evaluate(ind, frame, pack, year, custom)
            v["area_id"], v["indicator"], v["year"] = v.index, ind["id"], year
            out.append(v.reset_index(drop=True))
    ind_df = pd.concat(out, ignore_index=True)
    ind_df = ind_df[ind_df["value"].notna()][["area_id", "indicator", "year", "value", "method"]]

    out = []
    for bd in cfg["breakdowns"]:
        if bd.get("source"):                # built by its own module (qhts)
            continue
        has_tsp = all(c.get("tsp") for c in bd["categories"])
        runs = [("GCP", gcp, None, 2021)] + ([("TSP", tsp, y, y) for y in (2011, 2016)] if has_tsp else [])
        if not has_tsp:
            runs += [("TB", tb[y], y, y) for y in sorted(tb) if all(_has(c.get("tb"), y) for c in bd["categories"])]
        for pack, frame, y, year in runs:
            for cat in bd["categories"]:
                val = spec.total(frame, cat[pack.lower()], y)
                out.append(pd.DataFrame({"area_id": frame.index, "breakdown": bd["id"], "category": cat["label"],
                                         "year": year, "value": val.to_numpy()}))
    bd_df = pd.concat(out, ignore_index=True)
    bd_df = bd_df[bd_df["value"].notna()]
    # Perturbation can push a difference of counts slightly below zero ("Other" categories).
    bd_df["value"] = bd_df["value"].clip(lower=0)

    ind_df.to_parquet(DATA / "indicators.parquet", index=False)
    bd_df.to_parquet(DATA / "breakdowns.parquet", index=False)
    print(f"  indicators: {len(ind_df)} values; breakdowns: {len(bd_df)} values")
    return ind_df, bd_df
