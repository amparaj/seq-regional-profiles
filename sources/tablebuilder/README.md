# ABS TableBuilder exports (2011 and 2016 Census)

Fills the measures that ABS's Time Series Profile doesn't publish: travel to work, cars, dwellings, bedrooms, household
size, household income bands, Year 12, industry and occupation, and jobs by place of work. The files are exported by
hand from ABS TableBuilder (free login, CC BY 4.0), so they are kept here, unedited, as the archived source. Don't
open and re-save them in Excel.

## Exporting with the script

`tools/tablebuilder_export.py` does the clicking: it opens Edge at TableBuilder, waits for you to log in, then builds and
exports every table below for councils, Greater Brisbane and Queensland, naming and filing each file. Try one first:

    uv run --group tablebuilder python tools/tablebuilder_export.py --only 2016:P1:LGA

then all of them (files already here are skipped):

    uv run --group tablebuilder python tools/tablebuilder_export.py

TableBuilder's queue for large tables doesn't work for this account, so a council table of about 10,000 cells or more
is split into batches of councils that download directly, saved as `_part01`, `_part02`. The pipeline stacks the parts.
Finished batches are kept in `raw/tablebuilder-parts/`, so a re-run after a logout fetches only what's missing.

## How the pipeline uses them

`uv run python -m pipeline census` reads every file here (`pipeline/tablebuilder.py`): it matches the areas by name to
the 2021 areas, checks each against the Time Series Profile's population, and derives the groupings the 2021 tables use
(see `METHODOLOGY.md`). The config's `tb:` entries then say which columns each measure uses.

SA2 files (`*_SA2*.csv`) use custom areas: `tools/tablebuilder_sa2.py` groups the 2016 mesh blocks and 2011 SA1s into
2021 SA2s (lists in `<year>/sa2_groups.csv`; 2011 SA2s split by an SA1 in `2011/sa2_inexact.txt`), the script uploads
them with `--upload-sa2` (Custom data, "SA2 <code>" groups), and `--level SA2` exports the tables, in batches of SA2s
small enough to download directly.

The rest of this page is what the script picks, if you'd rather do it by hand.

## Step 0: check the geography first

Open the 2016 dataset and expand its geography tree. **If it offers 2021 areas (e.g. "SA2 (2021)" or "LGA (2021)")**,
use those for every table: the figures then match the site's areas exactly and need no conversion. Do the same check
on the 2011 dataset. Otherwise use the fallback levels below.

## Datasets

| Code | Dataset (2016 name; 2011 is the same with 2011) | Counts |
|---|---|---|
| P | 2016 Census - Counting Persons, Place of Usual Residence | people where they live |
| D | 2016 Census - Counting Dwellings, Place of Enumeration | dwellings and households |
| W | 2016 Census - Counting Employed Persons, Place of Work | jobs where they are |

## Tables

Geography in rows, the variable in columns. Keep **every** category, including "Not stated" and "Not applicable".
Leave totals on. Add no filters beyond the geography.

| # | Dataset | Variable (columns) | Notes | Feeds |
|---|---|---|---|---|
| P1 | P | MTWP Method of Travel to Work | full detail, not the short "MTW15P" style grouping if both exist | travel to work, drove, public transport, walked/cycled, worked at home |
| P2 | P | HSCP Highest Year of School Completed | | Year 12 |
| P3 | P | INDP Industry of Employment, **1-digit division** | | residents' industries |
| P4 | P | OCCP Occupation, **1-digit major group** | | residents' occupations |
| D1 | D | DWTD Dwelling Type | occupied / unoccupied private, non-private | dwellings, unoccupied |
| D2 | D | VEHRD Number of Motor Vehicles (ranges) | no filter: "Not applicable" = unoccupied and non-private | cars per household, no car |
| D3 | D | NPRD Number of Persons Usually Resident in Dwelling | no filter: "Not applicable" = unoccupied and non-private | household size |
| D4 | D | BEDRD Number of Bedrooms in Private Dwelling | no filter: "Not applicable" = unoccupied and non-private | bedrooms |
| D5 | D | HIND Total Household Income (weekly) | no filter: "Not applicable" = unoccupied and non-private; all ranges | income bands, under $650, $3,000+ |
| W1 | W | INDP Industry of Employment, 1-digit | place-of-work geography (POW LGA / POW SA2) | jobs, jobs by industry, jobs per worker |
| W2 | W | OCCP Occupation, 1-digit | place-of-work geography | jobs by occupation |

## Geography levels (fallback, if 2021 areas aren't offered)

Export each table once per level:

1. **State**: Queensland
2. **GCCSA**: Greater Brisbane
3. **LGA**: all Queensland LGAs (or at least the SEQ councils and Toowoomba)
4. **Mesh block (MB)**, limited to the SEQ councils and Toowoomba. This is what rebuilds 2021 SA2s, which changed
   in growth areas after 2016. If MB is too big for TableBuilder's cell limit, split it by council. If MB isn't
   offered, use SA2 instead.

For W tables use the place-of-work versions of these levels (POW State, POW LGA, POW SA2 or Destination Zone).

## Saving

- Format: CSV (Comma Separated Value). One table per file.
- Put the files in `2016/` and `2011/` here and name them `<year>_<table>_<level>.csv`, e.g.
  `2016_P1_MTWP_LGA.csv`, `2011_D2_VEHRD_MB.csv`.
- Also save each table in TableBuilder ("Save table") so it can be re-run.
- Add a line below for each year: the exact dataset names as TableBuilder shows them and the date exported.

## Export log

| Year | Dataset names | Exported |
|---|---|---|
| 2016 | 2016 Census - Counting Persons, Place of Usual Residence (MB); Counting Dwellings, Place of Enumeration (MB); Counting Employed Persons, Place of Work (POW) | 2026-12-22 (script) |
| 2011 | 2011 Census - Counting Persons, Place of Usual Residence; Counting Dwellings, Place of Enumeration; Counting Employed Persons, Place of Work | 2026-12-22 (script) |
