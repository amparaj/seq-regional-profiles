"""2011 and 2016 Census tables from ABS TableBuilder, for the measures the Time Series Profile doesn't have
(travel to work, cars, dwellings, bedrooms, household income bands, Year 12, industry and occupation).

The CSVs are archived in sources/tablebuilder/<year>/ (exported by tools/tablebuilder_export.py; see the README
there). Each is one table at one level: councils (LGA, on that Census's boundaries), Greater Brisbane, Queensland.
Large council tables come in parts (_part01, _part02), which are stacked here.

Areas are matched by name to the 2021 areas. Boundaries:
  - Queensland, Greater Brisbane and the SEQ councils are the same in 2016 as in 2021, so the figures are ABS's own.
  - In 2011 Noosa was still part of Sunshine Coast. That council's 2011 row is kept as "lga:35740+36720" (both
    councils together): it fills the Northern sub-region, but neither council on its own.
  - SA2s are custom groups uploaded to TableBuilder (tools/tablebuilder_sa2.py): for 2016, the mesh blocks of each
    2021 SA2, which is exact (no SEQ mesh block crosses a 2021 SA2 boundary); for 2011, SA1s, so the SA2s an SA1 is
    split between are listed in sources/tablebuilder/2011/sa2_inexact.txt: not shown, but counted in the region. Jobs (place of work) have
    no small areas in TableBuilder, so jobs stop at councils.
Every match is checked against the Time Series Profile's population (on 2021 boundaries): an area whose
TableBuilder population is off by more than 0.5% is dropped, since its boundary must differ.

Columns are "TABLE:category", with TableBuilder's labels, plus derived columns that line up with the 2021 GCP
(see derive()). Writes data/census/tablebuilder.parquet: area_id, year, then one column per "TABLE:category"."""

from __future__ import annotations

import csv
import re
from pathlib import Path

import numpy as np
import pandas as pd

from . import areas, config
from .paths import DATA, ROOT

SRC = ROOT / "sources" / "tablebuilder"
OUT = DATA / "census" / "tablebuilder.parquet"
YEARS = (2011, 2016)
TOLERANCE = 0.005
SMALL = 10           # people: perturbation in a small area
# 2011 councils that 2021 split: TableBuilder name -> the 2021 councils it covers.
MERGED = {2011: {"Sunshine Coast": ["35740", "36720"]}}
NAME = re.compile(r"^(?P<year>\d{4})_(?P<table>[A-Z]\d)_[A-Z]+_(?P<level>LGA|GCCSA|STE|SA2)(?:_part\d+)?\.csv$")


def read(path: Path) -> pd.DataFrame:
    """One TableBuilder CSV: rows = area names, columns = categories (as labelled), values = counts."""
    rows = list(csv.reader(path.open(encoding="utf-8-sig")))
    start = next(i for i, r in enumerate(rows) if r and r[0] == "Filters:")
    header = next(r for r in rows[start + 1:] if r and r[0] and r[0] != "Default summation")
    h = rows.index(header, start)
    cats = [c for c in header[1:] if c]
    data = {}
    for r in rows[h + 2:]:          # h + 1 names the row variable
        if not r or not r[0] or r[0] == "Total":
            break
        data[r[0]] = [float(v) if v.strip() else np.nan for v in r[1:len(cats) + 1]]
    return pd.DataFrame.from_dict(data, orient="index", columns=cats)


def _plain(name: str) -> str:
    return re.sub(r"\s*\([A-Z]+\)$", "", name).strip()


def _number(label: str) -> int | None:
    words = {"no": 0, "none": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8}
    first = label.split()[0].lower()
    if first.isdigit():
        return int(first)
    return words.get(first)


def _counts(df: pd.DataFrame, table: str, top: int) -> dict[str, pd.Series]:
    """Count categories ("No motor vehicles", "1 motor vehicle", "Four or more ...") as 0, 1, ... top+."""
    out = {f"{table}:{n}": pd.Series(0.0, index=df.index) for n in range(top)}
    out[f"{table}:{top}+"] = pd.Series(0.0, index=df.index)
    for c in df.columns:
        n = _number(c)
        if n is None or c in ("Not stated", "Not applicable"):
            continue
        out[f"{table}:{min(n, top)}{'+' if n >= top else ''}"] += df[c]
    return out


def _income(df: pd.DataFrame) -> dict[str, pd.Series]:
    """Household income ranges that line up with the 2021 tables. A range whose edge falls inside one of that
    year's bands (2011 has $400-$599 and $600-$799, so no $650 edge) is left out rather than estimated."""
    bands = {}
    for c in df.columns:
        if c == "Negative income" or c == "Negative Income":
            bands[c] = (-np.inf, 0)
        elif c.lower() == "nil income":
            bands[c] = (0, 1)
        elif m := re.match(r"^\$([\d,]+)-\$([\d,]+)", c):
            bands[c] = (int(m[1].replace(",", "")), int(m[2].replace(",", "")) + 1)
        elif m := re.match(r"^\$([\d,]+) or more", c):
            bands[c] = (int(m[1].replace(",", "")), np.inf)

    def between(lo, hi):
        if any(a < lo < b or a < hi < b for a, b in bands.values()):
            return None
        return df[[c for c, (a, b) in bands.items() if a >= lo and b <= hi]].sum(axis=1)

    ranges = {"stated": (-np.inf, np.inf), "under_650": (-np.inf, 650), "3000_plus": (3000, np.inf),
              "under_500": (-np.inf, 500), "500_999": (500, 1000), "1000_1499": (1000, 1500),
              "1500_1999": (1500, 2000), "2000_2999": (2000, 3000)}
    return {f"D5:{k}": v for k, (lo, hi) in ranges.items() if (v := between(lo, hi)) is not None}


PT = {"train", "bus", "ferry", "tram"}


def _travel(df: pd.DataFrame) -> dict[str, pd.Series]:
    """Method of travel grouped as in the 2021 GCP table G62: public transport is train, bus, ferry or tram alone,
    or any two or three methods that include a train or bus."""
    not_methods = {"Worked at home", "Did not go to work", "Not stated", "Not applicable", "Total"}
    methods = [c for c in df.columns if c not in not_methods]
    pt = []
    for c in methods:
        if c in ("Car, as driver", "Car, as passenger", "Walked only"):
            continue
        modes = [m.strip().lower() for m in c.split(",")]
        if (len(modes) == 1 and modes[0] in PT) or (len(modes) > 1 and ({"train", "bus"} & set(modes))):
            pt.append(c)
    return {
        "P1:driver": df["Car, as driver"],
        "P1:passenger": df["Car, as passenger"],
        "P1:public_transport": df[pt].sum(axis=1),
        "P1:walk_cycle": df["Walked only"] + df["Bicycle"],
        "P1:all_methods": df[methods].sum(axis=1),
        "P1:worked_home": df["Worked at home"],
        "P1:did_not_go": df["Did not go to work"],
        "P1:not_stated": df["Not stated"],
        "P1:employed": df["Total"] - df["Not applicable"],
    }


def derive(table: str, df: pd.DataFrame) -> dict[str, pd.Series]:
    """Columns that are the same in both years and match the GCP's groupings. "in_scope" is Total less "Not
    applicable": everyone in the table's population (employed, aged 15+, ...) for people; for dwellings, it depends
    on the table. The 2021 GCP counts occupied private dwellings without visitor-only and other non-classifiable
    households. Only the household-size table (D3, NPRD) leaves those out as "Not applicable", so D3:in_scope is the
    matching count of occupied dwellings (it equals the Time Series Profile's). In the car table (D2) they are
    almost all "Not stated", so shares of stated answers match G34; table D1 includes them as occupied."""
    out = {}
    if "Total" in df and "Not applicable" in df:
        out[f"{table}:in_scope"] = df["Total"] - df["Not applicable"]
    if table == "P1":
        out |= _travel(df)
    elif table == "D2":
        out |= _counts(df, "D2", 4)
    elif table == "D3":
        out |= _counts(df, "D3", 6)
    elif table == "D4":
        out |= _counts(df, "D4", 6)
    elif table == "D5":
        out |= _income(df)
    return out


def _area_ids(year: int) -> dict[str, str]:
    cfg = config.load()
    area_df = areas.load()
    ids = {f"LGA:{n}": a for a, n in zip(area_df.loc[area_df["type"] == "lga", "area_id"], area_df.loc[area_df["type"] == "lga", "name"])}
    for c in cfg["comparators"]:
        ids[f"{c['type'].upper()}:{c['label']}"] = f"{c['type']}:{c['code']}"
    for a in area_df.loc[area_df["type"] == "sa2", "code"]:
        ids[f"SA2:SA2 {a}"] = f"sa2:{a}"          # custom groups named by tools/tablebuilder_sa2.py
    for name, codes in MERGED.get(year, {}).items():
        for c in codes:
            ids = {k: v for k, v in ids.items() if v != f"lga:{c}"}
        ids[f"LGA:{name}"] = "+".join(f"lga:{c}" if i == 0 else c for i, c in enumerate(codes))
    return ids


def build() -> pd.DataFrame:
    tsp = pd.read_parquet(DATA / "census" / "tsp.parquet")
    frames = []
    for year in YEARS:
        ids = _area_ids(year)
        by_table: dict[tuple[str, str], list[pd.DataFrame]] = {}
        for f in sorted((SRC / str(year)).glob("*.csv")):
            m = NAME.match(f.name)
            if not m:
                continue
            by_table.setdefault((m["table"], m["level"]), []).append(read(f))
        cols = {}
        for (table, level), parts in by_table.items():
            df = pd.concat(parts)
            df.index = [ids.get(f"{level}:{_plain(n)}") for n in df.index]
            df = df[df.index.notna()]
            frame = pd.DataFrame({f"{table}:{c}": df[c] for c in df.columns} | derive(table, df))
            cols.setdefault(table, []).append(frame)
        wide = pd.concat([pd.concat(v) for v in cols.values()], axis=1)
        wide = wide.loc[:, ~wide.columns.duplicated()]
        wide = _check(wide, tsp, year)
        wide.insert(0, "year", year)
        frames.append(wide)
    out = pd.concat(frames)
    out.index.name = "area_id"
    OUT.parent.mkdir(parents=True, exist_ok=True)
    out.reset_index().to_parquet(OUT, index=False)
    for year in YEARS:
        sub = out[out["year"] == year]
        print(f"  TableBuilder {year}: {len(sub)} areas x {sub.shape[1] - 1} columns")
    return out


def hidden(year: int) -> set[str]:
    """SA2s whose custom group can't match the 2021 SA2 exactly (2011: an SA1 split between SA2s). They aren't shown,
    but they still count towards the region and the Western sub-region (Toowoomba's urban SA2s), whose sums they
    don't disturb: of the two split 2011 SA1s there, one lies between two of those SA2s, and only about 2% of the
    other (a handful of people) is inside the region. Checked by tools/tablebuilder_sa2.py's split listing."""
    f = SRC / str(year) / "sa2_inexact.txt"
    return {f"sa2:{c}" for c in f.read_text(encoding="utf-8").split()} if f.exists() else set()


def _check(wide: pd.DataFrame, tsp: pd.DataFrame, year: int) -> pd.DataFrame:
    """Drop areas whose population (everyone in a persons table) doesn't match the Time Series Profile on 2021 boundaries."""
    col = f"T01:Tot_persons_C{str(year)[2:]}_P"
    keep = []
    for a in wide.index:
        if a in hidden(year):                       # not shown on their own (see hidden()), so not checked here
            keep.append(a)
            continue
        ref = tsp.loc[[p for p in parts_of(a) if p in tsp.index], col].sum()
        # every persons table's Total is everyone counted; use the first this area has
        got = next((wide.at[a, c] for c in ("P1:Total", "P2:Total", "P3:Total", "P4:Total")
                    if c in wide and pd.notna(wide.at[a, c])), np.nan)
        if pd.isna(got):
            print(f"  ! {year} {a}: no persons table to check its population against; left out")
            continue
        off = abs(got - ref) / ref if ref else np.inf
        # Small areas: ABS perturbs each table's cells separately, so allow a few people either way.
        if off > TOLERANCE and abs(got - ref) > SMALL:
            print(f"  ! {year} {a}: population {got:,.0f} vs {ref:,.0f} on 2021 boundaries ({off:.1%}); left out")
        else:
            keep.append(a)
    return wide.loc[keep]


def load() -> dict[int, pd.DataFrame]:
    """{year: frame indexed by area_id}; empty if nothing has been imported."""
    if not OUT.exists():
        return {}
    df = pd.read_parquet(OUT).set_index("area_id")
    return {int(y): g.drop(columns="year").dropna(axis=1, how="all") for y, g in df.groupby("year")}


def parts_of(area_id: str) -> list[str]:
    """The 2021 areas a merged row covers: "lga:35740+36720" -> ["lga:35740", "lga:36720"]."""
    if "+" not in area_id:
        return [area_id]
    head, *rest = area_id.split("+")
    return [head] + [f"lga:{c}" for c in rest]
