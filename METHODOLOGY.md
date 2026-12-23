# Methods

SEQ Regional Profiles brings public statistics for South East Queensland together, area by area. Every number
comes from a public source under a Creative Commons licence. A Python pipeline in this repository rebuilds them
from scratch. This page explains where each number comes from and how far to trust it.

## Areas

| Area | What it is | Source |
| --- | --- | --- |
| Council (LGA) | Local government areas, ASGS 2021 boundaries | ABS |
| SA2 | Statistical Area Level 2: ABS's "suburb-sized" areas of about 3,000-25,000 people | ABS |
| Suburb or locality | ABS's approximation of gazetted suburbs and localities (SAL) | ABS |
| South East Queensland | The ShapingSEQ 2023 regional plan area | Queensland Government, built from ABS areas |
| Sub-regions | Metro, Northern, Southern and Western sub-regions of ShapingSEQ 2023 (Map 21) | Queensland Government, built from ABS areas |
| Queensland, Greater Brisbane | Shown for comparison | ABS |

**The region.** ShapingSEQ covers 11 whole councils (Brisbane, Gold Coast, Ipswich, Lockyer Valley, Logan,
Moreton Bay, Noosa, Redland, Scenic Rim, Somerset and Sunshine Coast) and the urban part of Toowoomba. Here the
region is the sum of those 11 councils plus the Toowoomba SA2s whose representative point lies inside the
regional plan boundary (13 SA2s). The whole Toowoomba council still has its own profile. Its page says that
only part of it is in the region.

**SA2s and suburbs** are included when their representative point (a point guaranteed to be inside the shape)
lies inside the regional plan boundary. Each is placed in the council that contains that point. SA2s and
suburbs don't always nest inside councils, so a few straddle a council boundary. In total the SA2s kept hold
100% of the region's Census population and the suburbs 99.9%.

**Sub-regions** are the four in ShapingSEQ 2023's
[Map 21, "SEQ sub-regions"](https://planning.qld.gov.au/__data/assets/pdf_file/0020/86024/Map21_Sub_Regions_SEQ.pdf).
Each is made of whole councils, so each is the sum of its councils here:

| Sub-region | Councils |
| --- | --- |
| Metro | Brisbane, Logan, Moreton Bay, Redland |
| Northern | Noosa, Sunshine Coast |
| Southern | Gold Coast |
| Western | Ipswich, Lockyer Valley, Scenic Rim, Somerset, Toowoomba (urban extent, as for the region) |

The site names these councils wherever a sub-region can be chosen or compared. The grouping lives in
`config/config.yml`.

**Comparisons.** Each profile is drawn against grey reference lines: the next area up, then the wider ones.
An SA2 or suburb gets its council, South East Queensland and Queensland. A council in Greater Brisbane gets
Greater Brisbane, South East Queensland and Queensland, and any other council gets South East Queensland and
Queensland. A council counts as in Greater Brisbane when most of its 2021 residents live inside the ABS
boundary, which takes in Lockyer Valley (52%) and Scenic Rim (64%). Sub-regions aren't reference lines, but the
compare picker offers an area's sub-region.

## Sources

- **2021 Census General Community Profile (GCP) DataPacks** (ABS): every 2021 Census figure, for councils,
  SA2s, suburbs, Queensland and Greater Brisbane.
- **2021 Census Time Series Profile (TSP) DataPacks** (ABS): the 2011 and 2016 Censuses recast onto 2021
  boundaries, so the three years compare like with like. ABS doesn't publish a TSP for suburbs, so suburbs
  show 2021 only.
- **2011 and 2016 Census TableBuilder** (ABS): the earlier years for measures the TSP doesn't carry: travel
  to work, cars per household, private and unoccupied dwellings, bedrooms, people per household, household
  income bands, Year 12, and residents' and jobs' industry and occupation. Exported table by table for every
  Queensland council, Greater Brisbane and Queensland, and archived unedited in `sources/tablebuilder/`.
  These are ABS's own counts, not estimates: the councils (and Greater Brisbane and Queensland) are on the same
  boundaries in 2016 as in 2021, and in 2011 too, except that Noosa was still part of Sunshine Coast. So Noosa
  and Sunshine Coast have no 2011 figures for these measures, but their combined 2011 count fills the Northern
  sub-region.
  SA2s use custom areas uploaded to TableBuilder: each 2021 SA2 is built from the 2016 mesh blocks or 2011 SA1s
  that fall inside it (ABS correspondences; the area lists are in `sources/tablebuilder/<year>/sa2_groups.csv`),
  so TableBuilder sums whole small areas and applies its privacy adjustment once per SA2. In 2016 every SEQ mesh
  block lies wholly inside one 2021 SA2, so the SA2 figures are exact. In 2011, 46 SA2s share an SA1 with a
  neighbour (listed in `sources/tablebuilder/2011/sa2_inexact.txt`); those show no 2011 figure for these measures,
  but they still count towards the region and Western sub-region, which they share whole. The region and Western
  sub-region therefore have 2011 and 2016 figures too. Suburbs stay 2021 only, and jobs (counted where people work)
  stay at council level, because TableBuilder's place-of-work data can't be grouped into custom areas.
  The 2011 income bands break at $600, not $650, so the share of households
  under $650 a week and the income chart start in 2016.
- **Estimated resident population (ERP)** (ABS Data API): 30 June each year from 2001. Councils come from
  *ERP by LGA* (2001-2021) and *Data by Region* (2020 on), both on 2021 council boundaries. SA2s, Queensland
  and Greater Brisbane come from the annual ERP series. ERP isn't published for suburbs.
- **2021 Census Working Population Profile (WPP) DataPacks** (ABS): jobs located in each council and SA2
  (people counted where they work on Census day, by industry and occupation). Not published for suburbs, and
  2021 only.
- **Queensland population projections, 2025 edition** (Queensland Government Statistician's Office): residents
  in 2026-2046 in five-year steps. Councils have low, medium and high series; SA2s the medium series only.
- **SEIFA 2021** (ABS Data API): Index of Relative Socio-economic Disadvantage (IRSD) score and Australian
  decile, and the Index of Relative Socio-economic Advantage and Disadvantage (IRSAD) score.
- **Boundaries**: ABS ASGS Edition 3 (2021) map services, simplified for the web. The ShapingSEQ 2023
  regional plan boundary comes from the Queensland Government's planning map service.
- **ShapingSEQ 2023 regional activity centres**: the 52 centres in Table 7 of the plan (the capital city
  centre, 16 principal and 27 major regional activity centres, and 8 rural activity centres). The plan names
  them but publishes no map layer, and its Priority Action 5 says centre boundaries are still to be agreed with
  councils. So the map shows each as a point at a named place in its core (a station, town centre or main
  shopping centre), found with OpenStreetMap's Nominatim and checked to fall inside the right council
  (`tools/shapingseq_centres.py`, which writes `sources/shapingseq/centres.csv`).

- **Queensland Household Travel Survey** (Department of Transport and Main Roads, CC BY 4.0): the Daily travel
  page. TMR asks a random sample of households about every trip each member made on one day. The site uses the
  pooled 2023–26 South East Queensland unit records from the Open Data Portal (about 11,000 households, 22,000
  people and 52,000 trips) and makes its own estimates from them (`pipeline/qhts.py`). The columns it uses are
  kept in `sources/qhts/`.

## How each number is made

Each value is tagged with how it was produced:

| Method | Meaning |
| --- | --- |
| Published | ABS's own figure: a count, or a median ABS publishes for that area |
| Derived | A share or ratio calculated from ABS counts for an ABS area (for example renters ÷ households with a stated tenure) |
| Aggregated | A count, share or ratio for the region or a sub-region, from the summed counts of its parts |
| Estimated | A median for the region or a sub-region, interpolated from grouped counts (marked "est.") |

**Shares** leave out "not stated" answers from the denominator where ABS publishes them separately. Each
indicator's exact columns are in `config/config.yml`.

**Medians for custom areas.** ABS doesn't publish medians for areas it doesn't define. For the region and
sub-regions the pipeline sums the grouped counts (weekly rent bands, income bands, single years of age) and
interpolates within the group that holds the middle value. The same method applied to councils and SA2s, where
ABS does publish the median, lands within about 1-2% of ABS's figure (the Methods checks below give the exact
numbers). Medians for 2011 and 2016 aren't estimated for custom areas, because the TSP groups change between
Censuses. Average household size for custom areas is people in occupied private dwellings ÷ occupied private
dwellings.

**Matching TableBuilder to the 2021 tables.** Each measure uses the 2021 definition. Method of travel is
grouped as in GCP table G62: public transport is train, bus, ferry or tram alone, or any two or three methods
that include a train or bus. Occupied private dwellings leave out visitor-only households, as the 2021 tables
do, so dwelling counts and the unoccupied share line up across the years. The pipeline checks the people,
employed people and occupied dwellings in every TableBuilder table against the TSP; all agree to within 0.1%.

**Population growth** is the average annual growth in ERP over the five years to the year shown.

**Projections** for the region and sub-regions are sums of their councils (and Toowoomba's urban SA2s). For
an SA2 in a council only partly in the region, the low and high series are scaled from its council's ratio to
the medium series, and marked estimated.

**Jobs per employed resident** is jobs located in the area ÷ employed residents (Census). Above 1, the area
draws workers in; below 1, more residents work elsewhere.

**Rent as a share of income** is median weekly rent ÷ median weekly household income. The two medians come from
different households, so it's a rough affordability gauge, not rent stress (the share of renting households
paying over 30% of income). ABS publishes rent stress through TableBuilder only, not the DataPacks.

**Daily travel** figures are weighted with TMR's person weights, which TMR set council by council. Each household
counts towards the areas around its home: its SA2, the suburb holding most of its SA1's dwellings, its council,
sub-region, Greater Brisbane and the region. So the figures describe residents' travel, wherever they went.
- Trips per person counts everyone, including people who made no trips that day.
- Mode is the trip's main mode, in TMR's own grouping. "Car" includes motorbikes and trucks, and public transport
  includes school buses.
- Average trip distance leaves out trips over 200 km, which are travel away rather than daily travel.
- School trips are primary and secondary students' trips whose purpose is education.

**How sure the survey figures are.** Every survey estimate's uncertainty is measured by resampling households
(300 bootstrap replicates; households, not people, were sampled). Figures are then handled the way ABS handles
its own survey results:
- A relative standard error under 25% is shown as it is.
- 25–50% is shown marked **Use with caution**.
- Over 50% isn't shown.

Areas with fewer than 20 surveyed households show nothing. The mode and purpose charts need 100 households; for
smaller areas they show the nearest area that has one (usually the council) and say so.

**Age pyramids** are five-year age groups by sex as a share of all residents; the compared area is outlined.

## Things to keep in mind

- **Census figures are counts on Census night**, by place of usual residence. They differ from ERP, which
  adds people missed by the Census and adjusts to 30 June. ERP is about 1.5% above the Census count across the
  region.
- **Small numbers are adjusted.** ABS slightly perturbs small cells to protect privacy, so in small areas
  percentages can be off by a few points. Parts don't always add exactly to totals. Profiles for areas under
  1,000 people say so.
- **Dollar values are not adjusted for inflation.** The 2011, 2016 and 2021 medians are in each Census's dollars.
- **Commuting** is method of travel on Census day. On 10 August 2021 parts of Australia were in COVID-19
  lockdowns, so working at home was unusually high and public transport unusually low compared with 2011 and
  2016.
- **Dwelling type over time.** ABS changed how some attached dwellings were coded between Censuses. In a few
  areas (for example around Toowoomba) the split between townhouses and flats moves more between 2011 and 2016
  than building could explain.
- **Daily travel covers most of South East Queensland, not all of it.** TMR's SEQ sample takes in Noosa, Sunshine
  Coast, Moreton Bay, Brisbane, Ipswich, Logan, Redland, Gold Coast, and the Beaudesert and Tamborine – Canungra
  parts of Scenic Rim. It leaves out Lockyer Valley, Somerset, Boonah and Toowoomba, which have no figures; nor
  do Scenic Rim as a whole, the Western sub-region or Queensland. The South East Queensland and Greater Brisbane
  figures cover their sampled parts (about 94% and 98% of their residents). The survey pools three years, so there's no
  trend yet, and it isn't comparable with the Census's method of travel to work, which counts one trip, by
  workers, on one day.
- **SEIFA** scores rank areas. They can't be added up, so the region and sub-regions have no SEIFA score.

## The map

- **One indicator**: the areas shown (sub-regions, councils, SA2s or suburbs) are split into five equal-sized
  groups.
- **Two indicators**: each is split into thirds over the areas shown, and the thirds are crossed into a 3×3 grid
  of nine colours. Redder means higher on the first indicator, bluer higher on the second, and dark means high on
  both. Each uses the year picked, or its latest earlier year if it has no figure for that year. With 12
  councils some cells hold only one area, so patterns show best at SA2 or suburb level.
- **Projected growth**: QGSO's medium series by SA2, from the 2021 base to the year picked, as dots: one for
  every 250 extra residents. Each SA2's dots are scattered at random within the part of it that is in the
  ShapingSEQ 2023 Urban Footprint, where the plan puts new housing (12 SA2s with almost no footprint use their
  whole area). So the dots show roughly where growth is planned, but a single dot is not a site. SA2s projected
  to shrink have no dots. The dots always come from SA2s, at every area level; the hover box gives each area's
  own projected change (`pipeline/growth.py` places them, with a fixed seed).
- **Transparency**: a slider in the legend fades the area colours so the basemap shows through.
- **ShapingSEQ centres**: the regional activity centres above. Capital city and principal centres are filled
  diamonds, major centres are open diamonds, and rural centres are drawn a size smaller.

## The PDF report

The PDF report button builds a profile in the browser for the area on screen (and the compared area, if any):
a cover with the key figures and a QR code back to the live page, then the chosen sections. It uses the same
figures as the site.

## Reproducing the data

```
uv sync
uv run python -m pipeline all     # downloads to raw/, writes data/ and web/public/data/
uv run pytest
cd web && npm ci && npm run dev
```

No API keys are needed. Downloads are cached in `raw/`, and `--refresh` fetches them again. The `qa` stage
writes `data/meta/qa.json`: a check of every 2011/2016 column mapping against the 2021 tables, the median
estimates against ABS's own, ERP against Census counts, and the coverage of SA2s and suburbs.

## Licence

Data: © Commonwealth of Australia (Australian Bureau of Statistics) and © State of Queensland (Queensland
Government Statistician's Office), CC BY 4.0.
This site is not endorsed by either. Basemap © OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors.
