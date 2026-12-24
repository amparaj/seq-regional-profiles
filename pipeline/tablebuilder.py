"""2011 and 2016 Census tables from ABS TableBuilder, for the measures the Time Series Profile doesn't have
(travel to work, cars, dwellings, bedrooms, household income bands, Year 12, industry and occupation).

The CSVs are archived in sources/tablebuilder/<year>/ (exported by tools/tablebuilder_export.py; see the README
there). Each is one table at one level: councils (LGA, on that Census's boundaries), Greater Brisbane, Queensland.
Large council tables come in parts (_part01, _part02), which are stacked here.

Areas are matched by name to the 2021 areas. Boundaries:
  - Queensland, Greater Brisbane and the SEQ councils are the same in 2016 as in 2021, so the figures are ABS's own.
  - In 2011 Noosa was still part of Sunshine Coast. That council's 2011 row is kept as "lga:35740+36720" (both
    councils together): it counts towards the region, but neither council on its own.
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
EIGHT_PLUS = 8.9     # average size of an "Eight or more persons" household (checked against the TSP's averages)
# 2011 councils that 2021 split: TableBuilder name -> the 2021 councils it covers.
MERGED = {2011: {"Sunshine Coast": ["35740", "36720"]}}
NAME = re.compile(r"^(?P<year>\d{4})_(?P<table>[A-Z]\d+)_[A-Z0-9]+_(?P<level>LGA|GCCSA|STE|SA2|SAL|POWSA2|DZN)(?:_part\d+)?\.csv$")
SHARED = 0.01        # an area whose count leans on shared units for more than this share is an estimate


def read(path: Path) -> pd.DataFrame:
    """One TableBuilder CSV: rows = area names, columns = categories (as labelled), values = counts. A table with a
    second column variable nested in the first has two header rows; its columns are "outer|inner"."""
    rows = list(csv.reader(path.open(encoding="utf-8-sig")))
    start = next(i for i, r in enumerate(rows) if r and r[0] == "Filters:")
    h = next(i for i in range(start + 1, len(rows)) if rows[i] and rows[i][0] and rows[i][0] != "Default summation")
    heads = [rows[h]]
    while any(c for c in rows[h + len(heads)][1:]):    # another header row (the row variable's line has no cells)
        heads.append(rows[h + len(heads)])
    if len(heads) == 1:
        cats = [c for c in heads[0][1:] if c]
    else:
        outer, last = [], ""
        for c in heads[0][1:]:
            last = c or last
            outer.append(last)
        cats = [f"{o}|{i}" for o, i in zip(outer, heads[1][1:]) if i]
    data = {}
    for r in rows[h + len(heads) + 1:]:                # then the line naming the row variable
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
    """Household income ranges that line up with the 2021 tables. Where an edge falls inside one of that year's bands
    (2011 has $400-$599 and $600-$799, so no $500 or $650 edge), the band is split evenly (see `between`)."""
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
        """Households in [lo, hi). A band that an edge falls inside (2011 has $400-$599 and $600-$799, so no $500
        or $650 edge) counts by the share of the band inside, as if spread evenly: the config marks those years'
        values as estimates (tb_estimated)."""
        out = pd.Series(0.0, index=df.index)
        for c, (a, b) in bands.items():
            inside = max(0.0, min(b, hi) - max(a, lo))
            if inside <= 0:
                continue
            out = out + df[c] * (1.0 if (a >= lo and b <= hi) else inside / (b - a))
        return out

    ranges = {"stated": (-np.inf, np.inf), "under_650": (-np.inf, 650), "3000_plus": (3000, np.inf),
              "under_500": (-np.inf, 500), "500_999": (500, 1000), "1000_1499": (1000, 1500),
              "1500_1999": (1500, 2000), "2000_2999": (2000, 3000)}
    return {f"D5:{k}": between(lo, hi) for k, (lo, hi) in ranges.items()}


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
        # people in occupied private dwellings, for average household size: "Eight or more" counted as EIGHT_PLUS
        persons = pd.Series(0.0, index=df.index)
        for c in df.columns:
            n = _number(c)
            if n is not None and c not in ("Not stated", "Not applicable"):
                persons = persons + df[c] * (EIGHT_PLUS if n >= 8 else n)
        out["D3:persons"] = persons
    elif table == "D4":
        out |= _counts(df, "D4", 6)
    elif table == "D5":
        out |= _income(df) | _bins(df, "D5")
    elif table == "P5":
        out |= _ages(df)
    elif table == "P6":
        out |= _pyramid(df)
    elif table in DERIVE:
        out |= {f"{table}:{k}": _match(df, pats) for k, pats in DERIVE[table].items()}
    if table in ("P13", "F1"):
        out |= _bins(df, table)
    elif table in ("D10", "D11"):
        out |= _bins(df, table)
    return out


OCC = r"(?!Not applicable$|Total$)[^|]+$"
ANY = r"(?!Total$)[^|]+$"            # D8/D9: every dwelling (the TSP's T18 counts visitor-only households too)
# Suburb tables' groupings, matching the Time Series Profile's (and the GCP's): {column: category regexes}, matched
# against TableBuilder's labels (some differ between 2011 and 2016). A "|" in a label is a nested column.
DERIVE = {
    "P7": {"indigenous": [r"^Aboriginal$", r"^Torres Strait Islander$", r"^Both Aboriginal"]},
    "P8": {"australia": [r"^Australia \(includes External Territories\)$"], "not_stated": [r"^Not stated$"],
           "total": [r"^Total$"]},
    "P9": {"english_only": [r"^Speaks English only$"], "other": [r"^Speaks other language"]},   # as T01, within 0.2%
    "P10": {"same": [r"^Same as in"], "different": [r"^Elsewhere in Australia$", r"^Overseas in"]},
    "P11": {"ft": [r"^Employed, worked full-time$"], "pt": [r"^Employed, worked part-time$"],
            "away": [r"^Employed, away from work$"], "unemployed": [r"^Unemployed"],
            "nilf": [r"^Not in the labour force$"]},
    "P12": {"postgrad": [r"^Postgraduate Degree Level, nfd$", r"^Doctoral Degree Level$", r"^Master Degree Level$"],
            "graddip": [r"^Graduate Diploma and Graduate Certificate Level, nfd$", r"^Graduate Diploma Level$",
                        r"^Graduate Certificate Level$"],
            "bachelor": [r"^Bachelor Degree Level$"],
            "diploma": [r"^Advanced Diploma and Diploma Level, nfd$", r"^Advanced Diploma and Associate Degree Level$",
                        r"^Diploma Level$"],
            "cert34": [r"^Certificate III & IV Level$"], "cert12": [r"^Certificate I & II Level$"]},
    "D6": {"family": [r"^One family household", r"^Two family household", r"^Three or more family household"],
           "lone": [r"^Lone person household$"], "group": [r"^Group household$"]},
    # D7 is crossed with NPRD: the dwellings T15 counts are those not "Not applicable" there
    "D7": {"total": [r"^Total\|" + OCC], "separate": [r"^Separate house\|" + OCC], "semi": [r"^Semi-detached.*\|" + OCC],
           "flat": [r"^Flat.*\|" + OCC], "not_stated": [r"^Not stated\|" + OCC],
           "other": [r"^(Caravan|Cabin|Improvised|House or flat attached|Other).*\|" + OCC]},
    "D8": {"in_scope": [r"^(?!Not applicable\||Total\|)[^|]+\|" + ANY], "owned_outright": [r"^Owned outright\|" + ANY],
           "mortgage": [r"^Owned with a mortgage\|" + ANY], "rented": [r"^Rented\|" + ANY],
           "other": [r"^(Being purchased|Being occupied|Other tenure type).*\|" + ANY],
           "not_stated": [r"^Not stated\|" + ANY]},
    "D9": {"sha": [r"^State or territory housing authority\|" + ANY],
           "community": [r"^Housing co-operative.*\|" + ANY]},
}


def _match(df: pd.DataFrame, patterns: list[str]) -> pd.Series:
    cols = [c for c in df.columns if any(re.search(p, c) for p in patterns)]
    return df[cols].sum(axis=1, min_count=1) if cols else pd.Series(np.nan, index=df.index)


def _ages(df: pd.DataFrame) -> dict[str, pd.Series]:
    """Single years of age as bins (for the median) and the GCP's age groups."""
    ages = {int(re.match(r"^(\d+)", c)[1]): c for c in df.columns if re.match(r"^\d+", c)}
    out = {f"P5:bin:{a}:{a + 1 if a < max(ages) else ''}": df[c] for a, c in sorted(ages.items())}
    groups = {"0_4": (0, 5), "5_14": (5, 15), "15_19": (15, 20), "20_24": (20, 25), "25_34": (25, 35),
              "35_44": (35, 45), "45_54": (45, 55), "55_64": (55, 65), "65_74": (65, 75), "75_84": (75, 85),
              "85_plus": (85, 999)}
    for k, (lo, hi) in groups.items():
        out[f"P5:age_{k}"] = df[[c for a, c in ages.items() if lo <= a < hi]].sum(axis=1)
    out["P5:persons"] = df["Total"] if "Total" in df else df[list(ages.values())].sum(axis=1)
    return out


def _pyramid(df: pd.DataFrame) -> dict[str, pd.Series]:
    """Five-year groups by sex, as the pyramid's: 0-4 ... 80-84, 85+ (85-89 and over summed)."""
    out = {}
    for sex, s in (("Male", "M"), ("Female", "F")):
        for c in df.columns:
            m = re.match(r"^(\d+)-(\d+) years\|" + sex + "$", c)
            if m and int(m[1]) < 85:
                out[f"P6:{m[1]}_{m[2]}_{s}"] = df[c]
        old = [c for c in df.columns if c.endswith("|" + sex) and (m := re.match(r"^(\d+)", c)) and int(m[1]) >= 85]
        out[f"P6:85_plus_{s}"] = df[old].sum(axis=1)
    return out


def _bins(df: pd.DataFrame, table: str, skip: str | None = None) -> dict[str, pd.Series]:
    """Dollar ranges as bins "T:bin:lo:hi" (hi empty = open top), for interpolating a median. Negative and nil
    incomes go in a [0, 1) bin, as the GCP's bins do; a `skip` pattern leaves categories out (nil rent)."""
    out = {}
    for c in df.columns:
        if skip and re.search(skip, c):
            continue
        if re.match(r"^(Negative|Nil)\b", c):         # incomes, and nil rent or repayments (closer to ABS's medians)
            k = f"{table}:bin:0:1"
        elif m := re.match(r"^\$([\d,]+)\s*-\s*\$([\d,]+)", c):
            k = f"{table}:bin:{int(m[1].replace(',', ''))}:{int(m[2].replace(',', '')) + 1}"
        elif m := re.match(r"^\$([\d,]+)\s*(or more|and over)", c):
            k = f"{table}:bin:{int(m[1].replace(',', ''))}:"
        else:
            continue
        out[k] = out[k] + df[c] if k in out else df[c]
    return out


def bin_columns(frame: pd.DataFrame, table: str) -> tuple[list[str], list[tuple[float, float | None]]]:
    """A table's bin columns in order, with their bounds."""
    cols = [c for c in frame.columns if c.startswith(f"{table}:bin:")]
    bounds = [(float(c.split(":")[2]), float(c.split(":")[3]) if c.split(":")[3] else None) for c in cols]
    order = sorted(range(len(cols)), key=lambda i: bounds[i][0])
    return [cols[i] for i in order], [bounds[i] for i in order]


def _area_ids(year: int) -> dict[str, str]:
    cfg = config.load()
    area_df = areas.load()
    ids = {f"LGA:{n}": a for a, n in zip(area_df.loc[area_df["type"] == "lga", "area_id"], area_df.loc[area_df["type"] == "lga", "name"])}
    for c in cfg["comparators"]:
        ids[f"{c['type'].upper()}:{c['label']}"] = f"{c['type']}:{c['code']}"
    for a in area_df.loc[area_df["type"] == "sa2", "code"]:
        ids[f"SA2:SA2 {a}"] = f"sa2:{a}"          # custom groups named by tools/tablebuilder_sa2.py
    for a in area_df.loc[area_df["type"] == "sal", "code"]:
        ids[f"SAL:SAL {a}"] = f"sal:{a}"          # suburb groups named by tools/tablebuilder_groups.py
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
        by_table: dict[str, list[pd.DataFrame]] = {}
        for f in sorted((SRC / str(year)).glob("*.csv")):
            m = NAME.match(f.name)
            if not m:
                continue
            df = read(f)
            df.index = [_row_id(ids, m["level"], n) for n in df.index]
            by_table.setdefault(m["table"], []).append(df[df.index.notna()])
        ap = _apportion_weights(year)
        dz = _dzn_weights(year)
        shared: dict[str, pd.Series] = {}
        cols = []
        for table in sorted(by_table, key=lambda t: (t[0], int(t[1:]))):
            df = pd.concat(by_table[table])
            df = df[~df.index.duplicated()]
            kind = table[0]
            df, share = apportion(df, dz if kind == "W" else ap, "w_d" if kind == "D" else "w_p")
            shared.setdefault(kind, share)          # P1, D1, F1, W1: each kind's first table
            df = _rebuild_split_councils(df, year)
            cols.append(pd.DataFrame({f"{table}:{c}": df[c] for c in df.columns} | derive(table, df)))
        wide = pd.concat(cols, axis=1)
        wide = wide.loc[:, ~wide.columns.duplicated()]
        wide = _check(wide, tsp, year)
        for kind, share in sorted(shared.items(), reverse=True):
            wide.insert(0, f"shared:{kind}", share.reindex(wide.index).fillna(0.0))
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


def _row_id(ids: dict[str, str], level: str, name: str) -> str | None:
    """area_id of a table row; split units ("U11 <SA1>", "U16 <MB>") keep their name as "unit:<name>"."""
    plain = _plain(name)
    if plain.startswith(("U11 ", "U16 ")):
        return f"unit:{plain}"
    if level == "DZN":
        return f"unit:DZN {plain}"
    return ids.get(f"{level}:{plain}")


def _dzn_weights(year: int) -> pd.DataFrame:
    """Jobs: Destination Zones -> 2021 SA2s (sources/tablebuilder/<year>/dzn_sa2.csv), as apportion weights."""
    f = SRC / str(year) / "dzn_sa2.csv"
    if not f.exists():
        return pd.DataFrame(columns=["unit", "area_id", "w_p", "w_d"])
    d = pd.read_csv(f, dtype={"dzn": str, "area_id": str})
    return pd.DataFrame({"unit": "unit:DZN " + d["dzn"], "area_id": d["area_id"], "w_p": d["w"], "w_d": d["w"]})


def _apportion_weights(year: int) -> pd.DataFrame:
    """unit, area_id, w_p, w_d (tools/tablebuilder_groups.py); empty if there's no file for the year."""
    f = SRC / str(year) / "apportion.csv"
    if not f.exists():
        return pd.DataFrame(columns=["unit", "area_id", "w_p", "w_d"])
    ap = pd.read_csv(f, dtype={"unit": str, "area_id": str})
    ap["unit"] = "unit:" + ap["unit"]
    return ap


def apportion(df: pd.DataFrame, ap: pd.DataFrame, weight: str) -> tuple[pd.DataFrame, pd.Series]:
    """Share the split units' rows out to the areas: area = its own group (if any) + sum of weight x unit. Returns
    the table without the unit rows, and per area the share of its Total that came from shared units. A negative
    weight (the part of a unit lying outside the SA2 group that held it whole, taken back out) is shared out by
    population too, so it counts towards that share as well."""
    units = df[df.index.str.startswith("unit:")]
    base = df[~df.index.str.startswith("unit:")]
    share = pd.Series(0.0, index=base.index)
    if ap.empty:
        return base, share
    missing = set(ap["unit"]) - set(units.index)
    if missing:   # its areas are left out: a unit that's missing would make them too small
        bad = set(ap.loc[ap["unit"].isin(missing), "area_id"])
        print(f"  ! {len(missing)} split units missing from a table: {len(bad)} areas left out of it")
        base = base.drop(index=[a for a in bad if a in base.index])
        ap = ap[~ap["area_id"].isin(bad)]
        share = share.reindex(base.index)
        if ap.empty:
            return base, share
    w = ap.pivot_table(index="area_id", columns="unit", values=weight, aggfunc="sum").fillna(0.0)
    u = units.reindex(w.columns).fillna(0.0)
    add = pd.DataFrame(w.to_numpy() @ u.to_numpy(), index=w.index, columns=u.columns)
    out = base.reindex(base.index.union(add.index))
    has = out.index.isin(add.index)
    out.loc[has] = out.loc[has].fillna(0.0) + add.reindex(out.index[has])
    if "Total" in u:
        # only units that are really split count (a Destination Zone wholly inside one SA2 is exact)
        split = w.clip(lower=0).max(axis=0) < 0.99
        pos = pd.Series(w.abs().loc[:, split].to_numpy() @ u.loc[split[split].index, "Total"].to_numpy(),
                        index=w.index)
        share = (pos / out["Total"].reindex(pos.index).where(lambda t: t > 0)).fillna(0.0) \
            .reindex(out.index).fillna(0.0)
    return out, share


def _rebuild_split_councils(df: pd.DataFrame, year: int) -> pd.DataFrame:
    """A council that ABS's tables for that year don't have on its 2021 boundary (2011: Noosa and Sunshine Coast,
    then one council) is the sum of its 2021 SA2s, once every one of them is in the table."""
    merged = MERGED.get(year, {})
    if not merged:
        return df
    area_df = areas.load()
    sa2 = area_df[area_df["type"] == "sa2"]
    for codes in merged.values():
        rows = {}
        for c in codes:
            mine = [f"sa2:{s}" for s in sa2.loc[sa2["parent_lga"] == c, "code"]]
            if not mine or not set(mine) <= set(df.index):
                return df
            rows[f"lga:{c}"] = df.loc[mine].sum(min_count=1)
        merged_id = "+".join(f"lga:{c}" if i == 0 else c for i, c in enumerate(codes))
        df = pd.concat([df.drop(index=[merged_id], errors="ignore"), pd.DataFrame.from_dict(rows, orient="index")])
    return df


def hidden(year: int) -> set[str]:
    """SA2s whose custom group can't match the 2021 SA2 exactly (2011: an SA1 split between SA2s). They aren't shown,
    but they still count towards the region (with Toowoomba's urban SA2s), whose sums they
    don't disturb: of the two split 2011 SA1s there, one lies between two of those SA2s, and only about 2% of the
    other (a handful of people) is inside the region. Checked by tools/tablebuilder_sa2.py's split listing."""
    f = SRC / str(year) / "sa2_inexact.txt"
    if not f.exists():
        return set()
    shared = set(_apportion_weights(year)["area_id"])       # filled by sharing out the split SA1s instead
    return {f"sa2:{c}" for c in f.read_text(encoding="utf-8").split()} - shared


def _check(wide: pd.DataFrame, tsp: pd.DataFrame, year: int) -> pd.DataFrame:
    """Drop areas whose population (everyone in a persons table) doesn't match the Time Series Profile on 2021 boundaries."""
    col = f"T01:Tot_persons_C{str(year)[2:]}_P"
    keep, hide = [], hidden(year)
    for a in wide.index:
        if a in hide or not a.startswith(("lga:", "sa2:", "ste:", "gccsa:")):
            keep.append(a)                          # hidden, or a suburb: no Time Series Profile to check against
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
