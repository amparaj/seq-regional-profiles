// The cards every tab builds from: an indicator over time, a breakdown's shares, the residents chart and the age pyramid. Each
// names its source for the year shown and has a table view.

import { GrowthChart, growthTable, Pyramid, pyramidTable, ShareChart, shareTable, TrendChart, trendTable } from "../components/charts";
import type { Card } from "../components/ui";
import type { Area } from "../data";
import { seriesFor, yearFor, type App } from "../state";

export const SRC = {
  census: (years: number[], tb = false) => years.length > 1
    ? tb
      ? `ABS Census of Population and Housing: ${years.filter((y) => y < 2021).join(" and ")} from TableBuilder, 2021 from the General Community Profile`
      : "ABS Census of Population and Housing 2011, 2016 and 2021 (Time Series Profile, on 2021 boundaries)"
    : `ABS ${years[0]} Census of Population and Housing, General Community Profile`,
  gcp: (y: number) => y === 2021 ? "ABS 2021 Census of Population and Housing, General Community Profile" : `ABS ${y} Census, from the Time Series Profile (2021 boundaries)`,
  tb: (y: number, wpp = false) => `ABS ${y} Census, TableBuilder${wpp ? " (people counted where they work)" : ""}`,
  wpp: "ABS 2021 Census, Working Population Profile (people counted where they work)",
  erp: "ABS estimated resident population (30 June); Queensland Government population projections, 2025 edition (QGSO)",
  seifa: "ABS Socio-Economic Indexes for Areas (SEIFA) 2021",
};

// When the chosen Census year isn't there for a card, the card shows its nearest year instead: say so, rather than leave it
// looking as if the year applied. Either ABS has no figures for that year at all (`years`, for every area), or it has
// some, but not for this area (`have`: suburbs aren't in the Time Series Profile; the 2011/2016 TableBuilder tables cover
// councils, Greater Brisbane and Queensland only so far).
function fallback(years: number[], have: number[], chosen: number, shown: number, area: Area, tb?: boolean): string | undefined {
  if (chosen > 2021 || have.includes(chosen)) return undefined;
  const census = years.filter((y) => y <= 2021);
  if (!years.includes(chosen))
    return `No ${chosen} figures: ABS publishes this for ${census.length === 1 ? `the ${census[0]} Census only` : census.join(", ")}, so ${shown} is shown.`;
  const why = !tb ? ""
    : area.type === "lga" ? " In 2011 Noosa was still part of Sunshine Coast, so ABS's 2011 tables have neither council on its present boundary."
    : area.type === "region" || area.type === "subregion" ? " It takes in Toowoomba's urban SA2s, and the earlier Census figures for this measure don't cover SA2s yet."
    : " The earlier Census figures for this measure cover councils, Greater Brisbane and Queensland only so far.";
  return `No ${chosen} figures for ${area.name}, so ${shown} is shown.${why}`;
}
const withNote = (...notes: (string | null | undefined)[]) => {
  const n = notes.filter((x): x is string => !!x);
  return n.length ? n.join(" ") : undefined;
};

export function trendCard(app: App, id: string, opts: { label?: string; title?: string; note?: string } = {}): Card {
  const { site, area, cmp, year, go } = app;
  const ind = site.indicator.get(id)!;
  const series = seriesFor(site, area, cmp, ind.format !== "int" || ind.years.length === 1);
  const years = ind.years;
  const have = years.filter((y) => site.value(id, area.id, y) !== null);
  const shown = yearFor(have.length ? have : years, year);
  const fb = ind.type === "external" ? undefined : fallback(years, have, year, shown, area, ind.tb);
  const src = ind.id === "rent_to_income" ? `${SRC.census(years)}; calculated from its medians` : ind.type === "external" ? SRC.erp : SRC.census(years.filter((y) => y <= 2021), ind.tb);
  return {
    id, label: opts.label ?? ind.label, title: opts.title ?? (fb ? `${ind.label}, ${shown}` : ind.label), note: withNote(fb, opts.note ?? ind.note), source: src,
    body: <TrendChart site={site} ind={ind} series={series} year={shown} />,
    table: () => trendTable(site, ind, series),
    onMap: () => go({ tab: "map", set: { ind: id } }),
  };
}

export function shareCard(app: App, bd: string, opts: { label?: string; title?: string; note?: string; sort?: boolean; withRefs?: boolean } = {}): Card {
  const { site, area, cmp, year } = app;
  const def = site.meta.breakdowns.find((b) => b.id === bd)!;
  const have = def.years.filter((yy) => site.counts(bd, area.id, yy).some((c) => c.value !== null));
  const y = yearFor(have.length ? have : def.years, year);
  const series = seriesFor(site, area, cmp, opts.withRefs ?? true);
  const wpp = bd.startsWith("jobs_");
  const fb = fallback(def.years, have, year, y, area, def.tb);
  return {
    id: bd, label: opts.label ?? def.label, title: `${opts.title ?? def.label}${y !== 2021 || def.years.length > 1 || fb ? `, ${y}` : ""}`,
    note: withNote(fb, opts.note), source: y === 2021 ? (wpp ? SRC.wpp : SRC.gcp(y)) : def.tb ? SRC.tb(y, wpp) : SRC.gcp(y),
    body: <ShareChart site={site} bd={bd} series={series} year={y} sort={opts.sort} />,
    table: () => shareTable(site, bd, series, y),
  };
}

export function growthCard(app: App): Card {
  const { site, area, cmp, go } = app;
  const series = seriesFor(site, area, cmp, false);
  return {
    id: "growth", label: "Residents", title: "Residents to 2046", source: SRC.erp,
    note: area.type === "sa2" ? "SA2 projections are QGSO's medium series only." : undefined,
    body: <GrowthChart site={site} series={series} />,
    table: () => growthTable(site, series),
    onMap: () => go({ tab: "map", set: { ind: "erp_growth" } }),
  };
}

export function pyramidCard(app: App): Card {
  const { site, area, cmp, year } = app;
  const def = site.meta.breakdowns.find((b) => b.id === "pyramid_male")!;
  const y = yearFor(def.years, year);
  const series = seriesFor(site, area, cmp, false);
  return {
    id: "pyramid", label: "Age and sex", title: `Age and sex, ${y}`, source: SRC.gcp(y),
    note: "Share of all residents in each five-year age group.",
    body: <Pyramid site={site} series={series} year={y} />,
    table: () => pyramidTable(site, series, y),
  };
}
