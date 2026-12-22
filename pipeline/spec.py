"""Variable specs from the config: "TABLE:COLUMN", optionally "-" in front to subtract.

TSP specs are templates over Census years ({yy} = 11, {yyyy} = 2011) or a per-year mapping."""

from __future__ import annotations

import numpy as np
import pandas as pd

CENSUS_YEARS = (2011, 2016, 2021)


def expand(spec, year: int | None = None) -> list[tuple[int, str]]:
    """[(sign, "TABLE:COLUMN")] for one year. `spec` is a list of strings or {year: [..]}."""
    if spec is None:
        return []
    if isinstance(spec, dict):
        spec = spec.get(year) or spec.get(str(year)) or []
    out = []
    for v in spec:
        sign = -1 if v.startswith("-") else 1
        v = v.lstrip("-")
        if year is not None:
            v = v.replace("{yyyy}", str(year)).replace("{yy}", str(year)[2:])
        out.append((sign, v))
    return out


def tables(spec, years=CENSUS_YEARS) -> set[str]:
    tabs = set()
    for y in (years if isinstance(spec, dict) or _templated(spec) else [None]):
        for _, v in expand(spec, y):
            tabs.add(v.split(":")[0])
    return tabs


def _templated(spec) -> bool:
    return bool(spec) and any("{" in v for v in spec)


def columns(spec, year: int | None = None) -> list[str]:
    return [v for _, v in expand(spec, year)]


def total(frame: pd.DataFrame, spec, year: int | None = None) -> pd.Series:
    """Signed sum of the spec's columns, row by row. NaN if any part is missing for that row.
    Raises KeyError naming every column the frame doesn't have."""
    terms = expand(spec, year)
    missing = [v for _, v in terms if v not in frame.columns]
    if missing:
        raise KeyError(f"columns not in the DataPack: {missing}")
    if not terms:
        return pd.Series(np.nan, index=frame.index)
    out = pd.Series(0.0, index=frame.index)
    for sign, v in terms:
        out = out + sign * frame[v]
    return out
