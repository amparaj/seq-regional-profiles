# ABS TableBuilder exports (2011 and 2016 Census)

Fills the measures that ABS's Time Series Profile doesn't publish: travel to work, cars, dwellings, bedrooms, household
size, household income bands, Year 12, industry and occupation, and jobs by place of work. And, for suburbs (which
have no Time Series Profile), every measure: tables P5-P13, D6-D11 and F1 below. The files are exported by
hand from ABS TableBuilder (free login, CC BY 4.0), so they are kept here, unedited, as the archived source. Don't
open and re-save them in Excel.

## What's archived

Everything needed to rebuild the site without going back to TableBuilder is in the repo:

- `2016/`, `2011/`: every export, unedited (councils, Greater Brisbane, Queensland, SA2s, suburbs and Destination
  Zones).
- `<year>/sa2_groups.csv`, `<year>/sal_groups.csv`: which 2016 mesh blocks or 2011 SA1s make up each 2021 SA2 and
  suburb group; `2011/sa2_inexact.txt`: the 46 SA2s an SA1 is split between.
- `<year>/apportion.csv`: the split units (`U11 <SA1>`, `U16 <mesh block>`, exported as groups of their own) and the
  share of each that goes to each suburb or SA2 (`w_p` persons, `w_d` dwellings). A weight of -1 takes a split SA1
  back out of the 2011 SA2 group that held it whole.
- `<year>/dzn_sa2.csv`: Destination Zones and their share in each 2021 SA2, for jobs.
- `correspondences/`: Queensland cuts of the ABS correspondences the groups are built from. ABS has already retired
  the link for the 2011 SA1 file, so these are the copy to rely on.
- `templates/`: one custom group saved from each TableBuilder dataset, which gives the upload file's dataset fields.
- `data/census/tablebuilder.parquet` (and the other files in `data/`): the processed result, so the site's build
  (`python -m pipeline export`) needs nothing in `raw/`.

`raw/` (gitignored) holds only downloads that can be fetched again, logs, debug pages and the browser profile.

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

Suburbs work the same way (`tools/tablebuilder_groups.py` makes the groups and the apportion and DZN files;
`--upload-sal` uploads them to the persons, dwellings and families datasets; `--level SAL` exports). Jobs come from
the place-of-work dataset's Destination Zones (`--level DZN`), which TableBuilder lists under each SA2.

`--everything` does it all in one browser session: TableBuilder's login doesn't outlast the browser, and it expires
after roughly 40 minutes idle or so, after which the page goes blank. The script then waits for you to log in again.
Two TableBuilder rules shaped the tables: it takes categories from one level of a hierarchy only (so BPLP, QALLP
and HHCD are taken at their second level), and visitor-only households need a second variable to leave out (STRD is
crossed with NPRD, whose "Not applicable" is exactly what the TSP's dwelling structure table leaves out).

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
| W1 | W | INDP Industry of Employment, 1-digit | place-of-work geography (POW LGA; DZN for SA2s) | jobs, jobs by industry, jobs per worker |
| W2 | W | OCCP Occupation, 1-digit | place-of-work geography | jobs by occupation |

Suburb tables (councils too, to check against the TSP; P5, D10 and D11 also for SA2s, for the region's medians):

| # | Dataset | Variable (columns) | Feeds |
|---|---|---|---|
| P5 | P | AGEP single years | population, age groups, median age |
| P6 | P | AGE5P by SEXP | age pyramid |
| P7 | P | INGP | Aboriginal and Torres Strait Islander people |
| P8 | P | BPLP, 2nd level | born overseas |
| P9 | P | ENGLP | language other than English |
| P10 | P | UAI5P | moved in the last 5 years |
| P11 | P | LFSP | labour force, participation, unemployment, full time, people 15+ |
| P12 | P | QALLP, 2nd level | qualifications |
| P13 | P | INCP | median personal income |
| D6 | D | HHCD, 2nd level | households, household type |
| D7 | D | STRD by NPRD | dwelling structure (occupied, as T15) |
| D8 | D | TEND by NPRD | tenure |
| D9 | D | LLDD by NPRD | social housing |
| D10 | D | RNTRD | median rent |
| D11 | D | MRERD | median mortgage repayments |
| F1 | F | FINF (Counting Families dataset) | median family income |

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
| 2016, 2011 | SA2 tables, from the custom "SA2 <code>" groups in the same Persons and Dwellings datasets | 2026-12-23 (script) |

## Still to download (TableBuilder offline until 4 January 2027)

ABS took its website and TableBuilder offline on 24 December 2026, so the suburb export stopped part-way. The site
is built from what came in; the rest shows as gaps (never as wrong numbers: an area missing from a table is left
out of it, and the region is blank if any of its parts is). Councils, Greater Brisbane, Queensland and the region
are complete for both years.

Missing suburb (SAL) tables, plus the SA2 tables marked:

- 2016: F1 (families). Single batches missing from P1 (part 3), P5 (part 3, and SA2 part 3) and D5 (part 2).
- 2011: P1, P2, P7, P9, P10, P11, P13, D6, D9, D10 (and SA2), D11 (and SA2), F1. Batches missing from P5 (SAL
  parts 2, 8-10, 12, 14, 15; SA2 parts 1 and 3).

All the groups are already uploaded. Once TableBuilder is back, one run picks up what's missing (it skips every
file already here):

    uv run --group tablebuilder python tools/tablebuilder_export.py --everything

Then rebuild (`uv run python -m pipeline all`). Before rebuilding, check that each new file holds every group and
every category. Damaged downloads (a batch saved while TableBuilder was still tabulating, or with only some of
its categories ticked) were moved to `raw/tablebuilder-bad/`. The split batches of a table must be taken out
together, since the export re-downloads a table only when none of its files is here. So for the single missing
batches above, move that table's other parts out too (or put them back in `raw/tablebuilder-parts/` under their
`_s<size>of<total>_partNN` names, which the export resumes from).

The families dataset sometimes won't open in TableBuilder (it goes back to the dataset list). The export reloads
the dataset page and tries "New table" up to three times. If F1 still won't come, try it on its own:
`--only 2016:F1:SAL`.

## Next Census (2026)

ABS plans to release the first 2026 Census data in mid-2027, with TableBuilder following later. Here's what carries over:

- **The 2026 figures themselves** should come from the 2026 DataPacks (General Community Profile and Time Series
  Profile), as 2021's do now, not from TableBuilder. That's `pipeline/census.py`, which downloads them.
- **The 2026 Census comes with new boundaries (ASGS Edition 4).** Check which SEQ SA2s and councils change:
  - Councils that don't change keep all the archived history as it is.
  - SA2s that don't change keep their archived 2011 and 2016 figures. Their 2021 figures come from the 2026 Time
    Series Profile where it has the measure.
  - Changed SA2s need their history re-exported on the new boundaries, the same way the 2021 SA2s were built. That
    includes 2021, which then becomes a history year for the measures the Time Series Profile lacks.
- **Re-exporting uses the same two scripts:**
  1. `tools/tablebuilder_sa2.py`: point it at the 2026 SA2 list and the ABS correspondences to 2026 (mesh blocks for
     2016 and 2021, SA1s for 2011), and add 2021 alongside 2016 and 2011.
  2. `tools/tablebuilder_export.py --probe-custom` saves a template from each dataset (into `templates/`), `--upload-sa2`
     uploads the groups, and `--level SA2` exports. Add the new year to `YEARS`, `CUSTOM_BASE` and any variable whose
     name changed (`TABLES` lists fallbacks such as VEHD/VEHRD), then test one table with `--only` first.
- TableBuilder's page structure may change by then. If a step fails, the script saves the page and a screenshot in
  `raw/tablebuilder-debug/`, which shows what to fix.
