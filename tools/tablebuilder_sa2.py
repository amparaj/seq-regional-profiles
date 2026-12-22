"""Custom geographies for TableBuilder: each 2021 SA2 in scope, built from the smallest areas of an earlier Census.

2016: mesh blocks. Every 2016 mesh block in SEQ lies wholly in one 2021 SA2 (ABS correspondence CG_MB_2016_MB_2021 with
      the 2021 mesh block allocation), so the custom SA2s are exactly the 2021 SA2s.
2011: SA1s (TableBuilder has no 2011 mesh blocks). Each 2011 SA1 goes to the 2021 SA2 holding most of its people
      (CG_SA1_2011_SA1_2016 then CG_SA1_2016_SA1_2021). An SA2 that gains or loses more than 1% of any SA1 is
      listed in sources/tablebuilder/2011/sa2_inexact.txt; the pipeline leaves out its 2011 figures.

The membership of every group is archived with the exports, as sources/tablebuilder/<year>/sa2_groups.csv.

Writes raw/tablebuilder-custom/<year>_<kind>/<SA2 code>.csv in TableBuilder's custom group format (the header and
dataset fields copied from a group saved in that dataset: raw/tablebuilder-debug/probe-<year>[-<kind>].csv).

    uv run python tools/tablebuilder_sa2.py
"""

from __future__ import annotations

import csv
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
CORR = ROOT / "raw" / "correspondences"
OUT = ROOT / "raw" / "tablebuilder-custom"
DEBUG = ROOT / "raw" / "tablebuilder-debug"
SPLIT = 0.99            # an SA1 with less than this share in one 2021 SA2 is split


def sa2_codes() -> set[str]:
    a = pd.read_parquet(ROOT / "data" / "areas.parquet")
    return set(a.loc[a["type"] == "sa2", "code"])


def members_2016(sa2: set[str]) -> dict[str, list[str]]:
    mb21 = pd.read_parquet(CORR / "mb2021_sa2_qld.parquet")
    c = pd.read_csv(CORR / "CG_MB_2016_MB_2021.csv", dtype=str, usecols=["MB_CODE_2016", "MB_CODE_2021"])
    c = c.merge(mb21, on="MB_CODE_2021")
    c = c[c["MB_CODE_2016"].isin(c.loc[c["SA2_CODE_2021"].isin(sa2), "MB_CODE_2016"])]
    per = c.groupby("MB_CODE_2016")["SA2_CODE_2021"].nunique()
    if (per > 1).any():
        sys.exit(f"{(per > 1).sum()} 2016 mesh blocks are split across 2021 SA2s: the 2016 custom SA2s wouldn't be exact")
    c = c[c["SA2_CODE_2021"].isin(sa2)].drop_duplicates("MB_CODE_2016")
    return {k: sorted(g["MB_CODE_2016"]) for k, g in c.groupby("SA2_CODE_2021")}


def members_2011(sa2: set[str]) -> tuple[dict[str, list[str]], set[str]]:
    t = pd.read_parquet(CORR / "sa1_2011_2016_qld.parquet")
    c = pd.read_csv(CORR / "CG_SA1_2016_SA1_2021.csv", dtype=str)
    m = t.merge(c, on="SA1_MAINCODE_2016")
    m["sa2"] = m["SA1_CODE_2021"].str[:9]
    m["r"] = m["r1"] * m["RATIO_FROM_TO"].astype(float)
    g = m.groupby(["SA1_MAINCODE_2011", "SA1_7DIGITCODE_2011", "sa2"])["r"].sum().reset_index()
    g = g[g["SA1_MAINCODE_2011"].isin(g.loc[g["sa2"].isin(sa2), "SA1_MAINCODE_2011"])]
    best = g.sort_values("r").groupby("SA1_MAINCODE_2011").tail(1)
    split = g[g["SA1_MAINCODE_2011"].isin(best.loc[best["r"] < SPLIT, "SA1_MAINCODE_2011"]) & (g["r"] > 1 - SPLIT)]
    inexact = set(split["sa2"]) & sa2
    best = best[best["sa2"].isin(sa2)]
    return {k: sorted(v["SA1_7DIGITCODE_2011"]) for k, v in best.groupby("sa2")}, inexact


def template(year: int, kind: str) -> list[str]:
    """The dataset fields (everything before ValueCode) from a group saved in that dataset."""
    name = DEBUG / (f"probe-{year}.csv" if kind == "P" else f"probe-{year}-{kind}.csv")
    rows = list(csv.reader(name.open(encoding="utf-8-sig")))
    assert rows[0][6] == "ValueCode", rows[0]
    return rows[1][:6]


def write(year: int, kind: str, members: dict[str, list[str]]) -> Path:
    head = template(year, kind)
    folder = OUT / f"{year}_{kind}"
    folder.mkdir(parents=True, exist_ok=True)
    for sa2, codes in members.items():
        with (folder / f"{sa2}.csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["FactTableCode", "FactTableName", "FieldCode", "FieldName", "ValueSetCode", "ValueSetName",
                        "ValueCode", "ValueName", "GroupName"])
            for c in codes:
                w.writerow(head + [c, c, f"SA2 {sa2}"])
    return folder


def main() -> None:
    sa2 = sa2_codes()
    m16 = members_2016(sa2)
    m11, inexact = members_2011(sa2)
    print(f"2016: {len(m16)} of {len(sa2)} SA2s, {sum(map(len, m16.values()))} mesh blocks")
    print(f"2011: {len(m11)} SA2s, {sum(map(len, m11.values()))} SA1s; {len(inexact)} SA2s inexact (split SA1s)")
    OUT.mkdir(parents=True, exist_ok=True)
    src = ROOT / "sources" / "tablebuilder"
    (src / "2011" / "sa2_inexact.txt").write_text("\n".join(sorted(inexact)) + "\n", encoding="utf-8")
    for year, m, unit in [(2016, m16, "MB_CODE_2016"), (2011, m11, "SA1_7DIGITCODE_2011")]:
        pd.DataFrame([(k, c) for k, v in m.items() for c in v], columns=["SA2_CODE_2021", unit]) \
            .to_csv(src / str(year) / "sa2_groups.csv", index=False)
    for year, kind, m in [(2016, "P", m16), (2016, "D", m16), (2011, "P", m11), (2011, "D", m11)]:
        try:
            print("wrote", write(year, kind, m))
        except FileNotFoundError as e:
            print(f"no template yet for {year} {kind}: {e.filename}")


if __name__ == "__main__":
    main()
