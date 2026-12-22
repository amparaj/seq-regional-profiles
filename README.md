# SEQ Community Profiles

Facts and figures for South East Queensland, area by area: every council, SA2 and suburb in the
ShapingSEQ region, plus its sub-regions, compared with each other, with the region and with
Queensland. Overview, People, Housing, Economy, Transport, an all-indicators table and a map; a
compare-two-areas mode; three Censuses of change, population every year since 2001 and projections to
2046; and a PDF report for any area.

It's an Australian take on WFRC's
[APP-Community-Profiles](https://github.com/WFRCAnalytics/APP-Community-Profiles) for the
Wasatch Front. It presents much the same data, with its own design: a maroon masthead with the topics as
folder tabs across it, a card header with a locator map, key-figure cards that rank each area among its
peers, and a light page of chart cards. Built on open data only:

| What | Source |
|---|---|
| People, households, housing, income, education, work, commute | ABS 2021 Census DataPacks: General Community Profile (GCP) and Time Series Profile (TSP, 2011/2016/2021 on 2021 boundaries) |
| Jobs located in each area, by industry and occupation | ABS 2021 Census Working Population Profile (WPP) |
| Population every year | ABS estimated resident population (ABS Data API) |
| Population projections to 2046 | Queensland Government Statistician's Office, 2025 edition (low/medium/high) |
| Advantage and disadvantage | ABS SEIFA 2021 (ABS Data API) |
| Boundaries | ABS ASGS 2021 (LGA, SA2, suburb/SAL, state, Greater Brisbane); Queensland Government ShapingSEQ 2023 regional plan boundary |

All of it is CC BY 4.0. The site is not an official ABS or Queensland Government product.

Most SEQ councils buy commercial community profiles (.id's profile.id and economy.id), and QGSO
publishes Queensland Regional Profiles. This site takes a different line: open and reproducible,
across council boundaries, map-first, and any area can be compared with any other.

## Layout

```
config/config.yml   what to build: region, sources, every indicator and breakdown (Census cells, medians)
pipeline/           Python pipeline: download, build areas, compute indicators, QA, export
data/               pipeline outputs, committed (parquet + simplified GeoJSON + QA report)
raw/                downloads cache (not committed, ~150 MB)
web/                React + Vite site (Observable Plot, MapLibre, react-pdf); reads web/public/data/, written by `export`
METHODOLOGY.md      how each number is made, shown on the site's Methods screen
```

## Run it

Needs [uv](https://docs.astral.sh/uv/) and Node 20+.

```powershell
uv sync
uv run python -m pipeline all      # download (first run only), rebuild data/, export to web/public/data/
uv run pytest
cd web
npm install
npm run dev
```

Stages run one at a time, too: `areas`, `census`, `indicators`, `external`, `qa`, `export`.
`--refresh` downloads again instead of using `raw/`.

`export` reads only `data/`, so the site builds without network access (that's what CI does).

## Deploy

Live at **https://amparaj.github.io/seq-regional-profiles/**.

`.github/workflows/site.yml` tests, builds and deploys the site to GitHub Pages on every push to `main`
that touches `web/`, `data/`, `pipeline/`, `config/` or `METHODOLOGY.md`, and on demand from the
Actions tab. Rebuilding the data is a local job (`uv run python -m pipeline all`, then commit `data/`):
it changes only when ABS releases something.

One-time setup: Settings > Pages > Build and deployment > Source: **GitHub Actions**.

## Adding things

- **An indicator** from the Census DataPacks: add it under `indicators:` in `config/config.yml` with
  its GCP cells (and TSP cells for trends), then run `census indicators qa export`.
- **Another region**: change `scope` and `regions` in the config. The pipeline works on national
  ASGS geographies, so another state means a different DataPack state code and LGA list.

## Known gaps

- ShapingSEQ sub-region membership is from the regional plan as remembered, not from a published
  dataset (none is online). The site flags it. Check it against ShapingSEQ 2023 before relying on it.
- Toowoomba is in the region by its urban SA2s only (those inside the plan boundary).
- Jobs (WPP) are for 2021 only and not published for suburbs. Rent and mortgage stress aren't in the
  DataPacks; the site shows rent as a share of median income instead.
- 2026 Census results are expected from mid-2027. The pipeline takes a new vintage through the config.

## Next

Annual jobs and businesses (ABS Jobs in Australia, CABEE), quarterly unemployment (DEWR Small Area
Labour Markets), Queensland housing (RTA rents, building approvals, land supply), a journey-to-work
flow map, and a national switch.
