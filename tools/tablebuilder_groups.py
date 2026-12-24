"""Custom geographies for TableBuilder's suburb tables, and the split units that fill the areas an earlier Census's
smallest areas can't build exactly.

Suburbs (2021 SALs) are built like the SA2s in tablebuilder_sa2.py:
  2016: mesh blocks. 23 Queensland 2016 mesh blocks cross a 2021 suburb boundary, so those are left out of the groups.
  2011: SA1s (TableBuilder has no 2011 mesh blocks). An SA1 goes into a suburb's group when at least 99% of its
        people are in that suburb.

Every SA1 or mesh block that doesn't fit one area (a "split unit") is uploaded as a group of its own ("U11 <SA1>",
"U16 <MB>") and exported like the suburbs. The pipeline then shares each one out between the areas it covers, in
proportion to where its people were (sources/tablebuilder/<year>/apportion.csv). That fills every suburb, and the
2011 SA2s whose SA1s are split (the existing SA2 groups put a split SA1 wholly in the SA2 with most of its people: the
apportion file takes it back out and shares it instead). Values that rely on shared units for more than 1% of an
area's count are marked as estimates on the site.

Weights:
  2011 SA1 -> 2021 SA1: ABS correspondences (CG_SA1_2011_SA1_2016 then CG_SA1_2016_SA1_2021, both by population).
  2021 SA1 -> 2021 suburb: the 2021 mesh blocks of the SA1, by their 2021 Census counts (persons for persons and
           families tables, dwellings for dwellings tables).
  2016 MB -> 2021 MB: CG_MB_2016_MB_2021 (each 2021 mesh block lies in one suburb).

Writes:
  raw/tablebuilder-custom/<year>_<kind>_sal/<name>.csv   upload files (TableBuilder's custom group format)
  sources/tablebuilder/<year>/sal_groups.csv               which units make up each suburb group
  sources/tablebuilder/<year>/apportion.csv                unit, area_id, w_p, w_d

    uv run --with openpyxl python tools/tablebuilder_groups.py
"""

from __future__ import annotations

import csv
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tablebuilder_sa2 import CORR, CUTS, OUT, ROOT, SPLIT, prepare, template  # noqa: E402

SRC = ROOT / "sources" / "tablebuilder"
ASGS3 = ("https://www.abs.gov.au/statistics/standards/australian-statistical-geography-standard-asgs-edition-3/"
         "jul2021-jun2026/access-and-downloads")
FILES = {
    "SAL_2021_AUST.xlsx": f"{ASGS3}/allocation-files/SAL_2021_AUST.xlsx",
    "mb_counts_2021.xlsx": "https://www.abs.gov.au/census/guide-census-data/mesh-block-counts/2021/"
                           "Mesh%20Block%20Counts%2C%202021.xlsx",
}
KINDS = ("P", "D", "F")
MIN_PIECE = 0.001       # pieces of a unit smaller than this share are dropped


def fetch(name: str) -> Path:
    import urllib.request
    p = CORR / name
    if not p.exists():
        CORR.mkdir(parents=True, exist_ok=True)
        print("downloading", name)
        req = urllib.request.Request(FILES[name], headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=600) as r:
            p.write_bytes(r.read())
    return p


def mesh_blocks_2021() -> pd.DataFrame:
    """Queensland 2021 mesh blocks: MB, SA1, suburb, persons, dwellings (cut kept in sources/.../correspondences)."""
    cut = CUTS / "mb2021_sal_counts_qld.parquet"
    if cut.exists():
        return pd.read_parquet(cut)
    s = pd.read_excel(fetch("SAL_2021_AUST.xlsx"), usecols=["MB_CODE_2021", "SAL_CODE_2021", "STATE_CODE_2021"], dtype=str)
    s = s[s["STATE_CODE_2021"] == "3"].drop(columns="STATE_CODE_2021")
    s["SAL_CODE_2021"] = s["SAL_CODE_2021"].str.replace(r"^SAL", "", regex=True)
    mb = pd.read_excel(CORR / "MB_2021_AUST.xlsx", usecols=["MB_CODE_2021", "SA1_CODE_2021", "STATE_CODE_2021"], dtype=str)
    mb = mb[mb["STATE_CODE_2021"] == "3"].drop(columns="STATE_CODE_2021")
    cnt = pd.concat([pd.read_excel(fetch("mb_counts_2021.xlsx"), t, header=6, dtype={"MB_CODE_2021": str})
                     for t in ("Table 3", "Table 3.1")])
    cnt = cnt[cnt["MB_CODE_2021"].str.match(r"^3\d{10}$", na=False)][["MB_CODE_2021", "Dwelling", "Person"]]
    for c in ("Dwelling", "Person"):
        cnt[c] = pd.to_numeric(cnt[c], errors="coerce").fillna(0)
    out = mb.merge(s, on="MB_CODE_2021").merge(cnt, on="MB_CODE_2021", how="left").fillna({"Person": 0, "Dwelling": 0})
    out.to_parquet(cut, index=False)
    return out


def mb_2016_ratio() -> pd.DataFrame:
    cut = CUTS / "mb2016_mb2021_ratio_qld.parquet"
    if cut.exists():
        return pd.read_parquet(cut)
    c = pd.read_csv(CORR / "CG_MB_2016_MB_2021.csv", dtype=str, usecols=["MB_CODE_2016", "MB_CODE_2021", "RATIO_FROM_TO"])
    c = c[c["MB_CODE_2016"].str.startswith("3") | c["MB_CODE_2021"].str.startswith("3")].copy()
    c["ratio"] = c.pop("RATIO_FROM_TO").astype(float)
    c.to_parquet(cut, index=False)
    return c


def scope() -> tuple[set[str], set[str]]:
    a = pd.read_parquet(ROOT / "data" / "areas.parquet")
    return set(a.loc[a["type"] == "sal", "code"]), set(a.loc[a["type"] == "sa2", "code"])


def shares(df: pd.DataFrame, unit: str, area: str) -> pd.DataFrame:
    """unit, area, w_p, w_d with the weights summed per unit and area."""
    g = df.groupby([unit, area])[["w_p", "w_d"]].sum().reset_index()
    return g[(g["w_p"] >= MIN_PIECE) | (g["w_d"] >= MIN_PIECE)]


def split_groups(g: pd.DataFrame, unit: str, area: str, inside: set[str]) -> tuple[dict[str, list[str]], pd.DataFrame]:
    """Groups of the units at least SPLIT inside one area of `inside`, and the rest (split units) with their pieces."""
    g = g[g[unit].isin(g.loc[g[area].isin(inside), unit])]
    best = g.sort_values("w_p").groupby(unit).tail(1)
    whole = best[best["w_p"] >= SPLIT]
    groups = {k: sorted(v[unit]) for k, v in whole[whole[area].isin(inside)].groupby(area)}
    split = g[~g[unit].isin(whole[unit]) & g[area].isin(inside)]
    return groups, split


def build_2016(sal: set[str]):
    mb = mesh_blocks_2021()
    c = mb_2016_ratio().merge(mb, on="MB_CODE_2021")
    c["w_p"] = c["w_d"] = c["ratio"]
    g = shares(c, "MB_CODE_2016", "SAL_CODE_2021")
    groups, split = split_groups(g, "MB_CODE_2016", "SAL_CODE_2021", sal)
    ap = pd.DataFrame({"unit": "U16 " + split["MB_CODE_2016"], "area_id": "sal:" + split["SAL_CODE_2021"],
                       "w_p": split["w_p"], "w_d": split["w_d"]})
    units = sorted(split["MB_CODE_2016"].unique())
    return groups, units, ap


def build_2011(sal: set[str], sa2: set[str]):
    mb = mesh_blocks_2021()
    t = pd.read_parquet(CUTS / "sa1_2011_2016_qld.parquet")
    c = pd.read_parquet(CUTS / "sa1_2016_2021_qld.parquet")
    m = t.merge(c, on="SA1_MAINCODE_2016")
    m["r"] = m["r1"] * m["RATIO_FROM_TO"].astype(float)
    m = m[["SA1_7DIGITCODE_2011", "SA1_CODE_2021", "r"]]

    # 2021 SA1 -> suburb, by the 2021 counts of its mesh blocks (evenly if it has nobody)
    p = mb.groupby(["SA1_CODE_2021", "SAL_CODE_2021"])[["Person", "Dwelling"]].sum().reset_index()
    for col, w in (("Person", "s_p"), ("Dwelling", "s_d")):
        tot = p.groupby("SA1_CODE_2021")[col].transform("sum")
        n = p.groupby("SA1_CODE_2021")[col].transform("size")
        p[w] = (p[col] / tot.where(tot > 0)).fillna(1 / n)
    s = m.merge(p[["SA1_CODE_2021", "SAL_CODE_2021", "s_p", "s_d"]], on="SA1_CODE_2021")
    s["w_p"], s["w_d"] = s["r"] * s["s_p"], s["r"] * s["s_d"]
    g_sal = shares(s, "SA1_7DIGITCODE_2011", "SAL_CODE_2021")
    groups, split_sal = split_groups(g_sal, "SA1_7DIGITCODE_2011", "SAL_CODE_2021", sal)

    # SA2s: the same split as tablebuilder_sa2.py; the existing SA2 groups hold each split SA1 in its biggest SA2
    m["SA2"] = m["SA1_CODE_2021"].str[:9]
    m["w_p"] = m["w_d"] = m["r"]
    g_sa2 = shares(m, "SA1_7DIGITCODE_2011", "SA2")
    g_sa2 = g_sa2[g_sa2["SA1_7DIGITCODE_2011"].isin(g_sa2.loc[g_sa2["SA2"].isin(sa2), "SA1_7DIGITCODE_2011"])]
    best = g_sa2.sort_values("w_p").groupby("SA1_7DIGITCODE_2011").tail(1)
    split_ids = set(best.loc[best["w_p"] < SPLIT, "SA1_7DIGITCODE_2011"])
    split_sa2 = g_sa2[g_sa2["SA1_7DIGITCODE_2011"].isin(split_ids) & g_sa2["SA2"].isin(sa2)]
    held = best[best["SA1_7DIGITCODE_2011"].isin(split_ids) & best["SA2"].isin(sa2)]

    ap = pd.concat([
        pd.DataFrame({"unit": "U11 " + split_sal["SA1_7DIGITCODE_2011"], "area_id": "sal:" + split_sal["SAL_CODE_2021"],
                      "w_p": split_sal["w_p"], "w_d": split_sal["w_d"]}),
        pd.DataFrame({"unit": "U11 " + split_sa2["SA1_7DIGITCODE_2011"], "area_id": "sa2:" + split_sa2["SA2"],
                      "w_p": split_sa2["w_p"], "w_d": split_sa2["w_d"]}),
        pd.DataFrame({"unit": "U11 " + held["SA1_7DIGITCODE_2011"], "area_id": "sa2:" + held["SA2"],
                      "w_p": -1.0, "w_d": -1.0}),          # take it out of the SA2 group that holds it
    ])
    ap = ap.groupby(["unit", "area_id"])[["w_p", "w_d"]].sum().reset_index()
    ap = ap[(ap["w_p"].abs() > 1e-9) | (ap["w_d"].abs() > 1e-9)]
    units = sorted(set(split_sal["SA1_7DIGITCODE_2011"]) | split_ids)
    return groups, units, ap


def dzn_weights(sa2: set[str]) -> dict[int, pd.DataFrame]:
    """Jobs: the place-of-work dataset takes no custom groups, so 2021 SA2s are built from Destination Zones, which
    TableBuilder lists under their (2011 or 2016) SA2. 2016 DZNs are made of 2016 mesh blocks (ABS allocation file);
    16 of the 675 in SEQ cross a 2021 SA2 boundary and are shared by CG_MB_2016_MB_2021's ratios. 2011 DZNs go to
    2016 DZNs by ABS's population-weighted correspondence. Returns {year: dzn, sa2_name (the tree node it's under),
    area_id, w}."""
    alloc = pd.read_csv(fetch_dzn("mb_dzn_2016"), dtype=str)
    alloc = alloc[alloc["STATE_CODE_2016"] == "3"]
    mb21 = pd.read_parquet(CUTS / "mb2021_sa2_qld.parquet")
    c = mb_2016_ratio().merge(alloc[["MB_CODE_2016", "DZN_CODE_2016"]], on="MB_CODE_2016").merge(mb21, on="MB_CODE_2021")
    g16 = c.groupby(["DZN_CODE_2016", "SA2_CODE_2021"])["ratio"].sum().reset_index()
    # share of each DZN by its mesh blocks' ratios (each 2016 mesh block's ratios sum to 1); normalise per DZN
    g16["w"] = g16["ratio"] / g16.groupby("DZN_CODE_2016")["ratio"].transform("sum")
    g16 = g16[g16["DZN_CODE_2016"].isin(g16.loc[g16["SA2_CODE_2021"].isin(sa2), "DZN_CODE_2016"])]
    names16 = alloc.drop_duplicates("DZN_CODE_2016").set_index("DZN_CODE_2016")["SA2_NAME_2016"]
    out = {2016: pd.DataFrame({"dzn": g16["DZN_CODE_2016"], "sa2_name": g16["DZN_CODE_2016"].map(names16),
                               "area_id": "sa2:" + g16["SA2_CODE_2021"], "w": g16["w"]})}
    cg = pd.read_csv(fetch_dzn("cg_dzn_2011_dzn_2016"), dtype=str)
    cg["r"] = cg["RATIO"].astype(float)
    m = cg.merge(g16, on="DZN_CODE_2016")
    m["w"] = m["r"] * m["w"]
    g11 = m.groupby(["DZN_CODE_2011", "SA2_CODE_2021"])["w"].sum().reset_index()
    # the SA2 a 2011 DZN is listed under: that of the 2016 DZN taking most of it
    top = cg.sort_values("r").groupby("DZN_CODE_2011").tail(1).set_index("DZN_CODE_2011")["DZN_CODE_2016"].map(names16)
    out[2011] = pd.DataFrame({"dzn": g11["DZN_CODE_2011"], "sa2_name": g11["DZN_CODE_2011"].map(top),
                              "area_id": "sa2:" + g11["SA2_CODE_2021"], "w": g11["w"]})
    for y, d in out.items():
        out[y] = d[(d["w"] >= MIN_PIECE) & d["area_id"].str[4:].isin(sa2)]
    return out


DZN_FILES = {
    "mb_dzn_2016": ("https://www.abs.gov.au/statistics/people/population/census-population-and-housing-destination-"
                    "zones/aug-2016/80000_mb_dzn_sa2_2016_aust_csv.zip", "MB_DZN_SA2_2016_AUST.csv"),
    "cg_dzn_2011_dzn_2016": ("https://www.abs.gov.au/statistics/people/population/census-population-and-housing-"
                             "destination-zones/aug-2016/cg_dzn_2011_dzn_2016.xls", None),
}


def fetch_dzn(name: str) -> Path:
    """The DZN files, as Queensland cuts in sources/tablebuilder/correspondences (downloaded and cut if missing)."""
    import io
    import urllib.request
    import zipfile
    cut = CUTS / f"{name}_qld.csv"
    if cut.exists():
        return cut
    url, member = DZN_FILES[name]
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    print("downloading", url.rsplit("/", 1)[1])
    with urllib.request.urlopen(req, timeout=600) as r:
        data = r.read()
    if member:
        d = pd.read_csv(zipfile.ZipFile(io.BytesIO(data)).open(member), dtype=str)
        d[d["STATE_CODE_2016"] == "3"].to_csv(cut, index=False)
    else:
        t = pd.read_excel(io.BytesIO(data), "Table 3", header=5, dtype=str).dropna(subset=["DZN_CODE_2011"])
        t = t[t["DZN_CODE_2011"].str.match(r"^3\d+$")]
        t[["DZN_CODE_2011", "DZN_CODE_2016", "RATIO"]].to_csv(cut, index=False)
    return cut


def write(year: int, kind: str, groups: dict[str, list[str]], units: list[str]) -> Path:
    head = template(year, kind)
    folder = OUT / f"{year}_{kind}_sal"
    folder.mkdir(parents=True, exist_ok=True)
    tag = "U11" if year == 2011 else "U16"
    named = {f"SAL {k}": v for k, v in groups.items()} | {f"{tag} {u}": [u] for u in units}
    for name, codes in named.items():
        with (folder / f"{name.replace(' ', '_')}.csv").open("w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["FactTableCode", "FactTableName", "FieldCode", "FieldName", "ValueSetCode", "ValueSetName",
                        "ValueCode", "ValueName", "GroupName"])
            for c in codes:
                w.writerow(head + [c, c, name])
    return folder


def main() -> None:
    prepare()
    sal, sa2 = scope()
    dzn = dzn_weights(sa2)
    for year, build in ((2016, lambda: build_2016(sal)), (2011, lambda: build_2011(sal, sa2))):
        groups, units, ap = build()
        unit_col = "MB_CODE_2016" if year == 2016 else "SA1_7DIGITCODE_2011"
        pd.DataFrame([(k, c) for k, v in groups.items() for c in v], columns=["SAL_CODE_2021", unit_col]) \
            .to_csv(SRC / str(year) / "sal_groups.csv", index=False)
        ap.sort_values(["unit", "area_id"]).to_csv(SRC / str(year) / "apportion.csv", index=False, float_format="%.6f")
        covered = set(groups) | {a[4:] for a in ap.loc[ap["area_id"].str.startswith("sal:"), "area_id"]}
        exact = set(groups) - {a[4:] for a in ap.loc[ap["area_id"].str.startswith("sal:"), "area_id"]}
        print(f"{year}: {len(groups)} suburb groups, {len(units)} split units; suburbs covered {len(covered & sal)} "
              f"of {len(sal)}, {len(exact & sal)} without shared units")
        dz = dzn[year]
        dz.sort_values(["dzn", "area_id"]).to_csv(SRC / str(year) / "dzn_sa2.csv", index=False, float_format="%.6f")
        print(f"  jobs: {dz['dzn'].nunique()} DZNs for {dz['area_id'].nunique()} SA2s, "
              f"{(dz.groupby('dzn')['w'].max() < SPLIT).sum()} shared")
        for kind in KINDS:
            try:
                print("  wrote", write(year, kind, groups, units))
            except FileNotFoundError as e:
                print(f"  no template yet for {year} {kind}: {e.filename}")


if __name__ == "__main__":
    main()
