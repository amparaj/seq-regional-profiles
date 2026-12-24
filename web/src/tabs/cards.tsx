// The cards every tab builds from: an indicator over time, a breakdown's shares, the residents chart and the age pyramid. Each
// names its source for the year shown and has a table view.

import { GrowthChart, growthTable, Pyramid, pyramidTable, ShareChart, shareTable, TrendChart, trendTable } from "../components/charts";
import type { Card } from "../components/ui";
import { CAUTION } from "../components/ui";
import { methodOf, references, type Area, type Site } from "../data";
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
  qhts: (period: string) => `Queensland Department of Transport and Main Roads, Queensland Household Travel Survey ${period} (pooled South East Queensland sample, CC BY 4.0); estimates calculated by this site`,
};

// When the chosen Census year isn't there for a card, the card shows its nearest year instead: say so, rather than leave it
// looking as if the year applied. Either ABS has no figures for that year at all (`years`, for every area), or it has
// some, but not for this area (a suburb that hardly anyone lived in then, say).
function fallback(years: number[], have: number[], chosen: number, shown: number, area: Area): string | undefined {
  if (chosen > 2021 || have.includes(chosen)) return undefined;
  const census = years.filter((y) => y <= 2021);
  if (!years.includes(chosen))
    return `No ${chosen} figures: ABS publishes this for ${census.length === 1 ? `the ${census[0]} Census only` : census.join(", ")}, so ${shown} is shown.`;
  return `No ${chosen} figures for ${area.name}, so ${shown} is shown: ABS's ${chosen} tables have none for this area on its present boundary (too few people lived there, or the measure isn't counted for it).`;
}

// The earlier Census figures for a suburb, and some SA2s and councils, are partly estimated: ABS counted 2011 in SA1s and
// 2016 in mesh blocks, and where today's boundary cuts through one, its people are shared out in proportion to where they
// lived. Suburb medians are interpolated from ABS's ranges (age, income, rent, repayments).
function estimateNote(app: App, ind: string | null, y: number, extra?: string): string | undefined {
  const { site, area } = app;
  if (y >= 2021) return undefined;
  const est = ind ? methodOf(site, ind, area, y) === "estimated" && area.type !== "region" : false;
  if (!est && !extra) return undefined;
  return [est ? `The ${y} figure for ${area.name} is an estimate: ABS's ${y} tables don't follow its present boundary exactly, or give ranges rather than a median (Help → Methods and sources).` : null, extra].filter(Boolean).join(" ");
}
const earlyTb = (area: Area, tb?: boolean) => !!tb || area.type === "sal";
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
  const fb = ind.type === "external" ? undefined : fallback(years, have, year, shown, area);
  const tb = earlyTb(area, ind.tb);
  const src = ind.id === "rent_to_income" ? `${SRC.census(years)}; calculated from its medians` : ind.type === "external" ? SRC.erp : SRC.census(years.filter((y) => y <= 2021), tb);
  const est = ind.type === "external" ? undefined : estimateNote(app, id, shown,
    ind.id === "low_income_household_share" && shown === 2011 ? "2011's income ranges have no $650 edge, so its $600–$799 range is split evenly." : undefined);
  return {
    id, label: opts.label ?? ind.label, title: opts.title ?? (fb ? `${ind.label}, ${shown}` : ind.label), note: withNote(fb, est, opts.note ?? ind.note), source: src,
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
  const fb = fallback(def.years, have, year, y, area);
  // breakdowns carry no method of their own: they're estimates where the area's head count is
  const proxy = wpp ? "jobs" : ["household_type", "household_size", "vehicles", "dwelling_type", "tenure", "household_income", "bedrooms"].includes(bd) ? "households" : "population";
  const est = estimateNote(app, proxy, y, bd === "household_income" && y === 2011 ? "2011's income ranges have no $500 edge, so its $400–$599 range is split evenly." : undefined);
  return {
    id: bd, label: opts.label ?? def.label, title: `${opts.title ?? def.label}${y !== 2021 || def.years.length > 1 || fb ? `, ${y}` : ""}`,
    note: withNote(fb, est, opts.note), source: y === 2021 ? (wpp ? SRC.wpp : SRC.gcp(y)) : earlyTb(area, def.tb) ? SRC.tb(y, wpp) : SRC.gcp(y),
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
    id: "pyramid", label: "Age and sex", title: `Age and sex, ${y}`, source: y < 2021 && area.type === "sal" ? SRC.tb(y) : SRC.gcp(y),
    note: withNote("Share of all residents in each five-year age group.", estimateNote(app, "population", y)),
    body: <Pyramid site={site} series={series} year={y} />,
    table: () => pyramidTable(site, series, y),
  };
}

// ---------------------------------------------------------------- daily travel (Household Travel Survey)
// A sample survey, so not every area has figures: TMR sampled most SEQ councils but not Lockyer Valley, Somerset, Boonah or
// Toowoomba, and many SA2s and suburbs had too few households for a reliable estimate. Values with a relative standard error
// of 25-50% are kept and marked; less reliable ones aren't published.

/** Why an area has no survey figure, or a note that its figure is a rough one. */
export function surveyGap(site: Site, area: Area, has: boolean, what = "estimate"): string | undefined {
  if (has) return undefined;
  if (area.type === "ste") return "The survey's sample covers South East Queensland only, so there's no Queensland figure.";
  const lga = area.type === "lga" ? area : area.parent ? site.area.get(area.parent) : undefined;
  if (lga && ["34580", "36580", "36910"].includes(lga.code))
    return `TMR's survey didn't sample ${lga.name}, so there's no figure for ${area.name}.`;
  if (area.type === "lga" && area.code === "36510")
    return "TMR sampled only the Beaudesert and Tamborine – Canungra parts of Scenic Rim (not Boonah), so there's no council figure: choose one of those SA2s.";
  if (area.type === "sa2" && area.code === "310021277") return "TMR's survey didn't sample Boonah, so it has no figure.";
  if (lga?.code === "36510")
    return `TMR sampled only the Beaudesert and Tamborine – Canungra parts of Scenic Rim, and too few of ${area.name}'s households (if any) took part for a reliable ${what}.`;
  return `Too few households in ${area.name} took part in the survey for a reliable ${what}; the council and wider areas are shown.`;
}

export function surveyCard(app: App, id: string, opts: { label?: string; title?: string; note?: string } = {}): Card {
  const { site, area, cmp, go } = app;
  const ind = site.indicator.get(id)!;
  const y = ind.years[0];
  const series = seriesFor(site, area, cmp, true);
  const v = site.value(id, area.id, y);
  const rough = v !== null && methodOf(site, id, area, y) === "estimated";
  const cv = cmp && cmp.id !== area.id ? site.value(id, cmp.id, y) : undefined;
  return {
    id, label: opts.label ?? ind.label, title: `${opts.title ?? ind.label}, ${ind.period}`,
    warn: [
      surveyGap(site, area, v !== null),
      rough && `${CAUTION[0]}: ${area.name}'s figure comes from a small survey sample (relative standard error 25–50%), so it could be well off.`,
      cmp && cv === null && surveyGap(site, cmp, false),
    ],
    note: opts.note ?? ind.description ?? undefined,
    source: SRC.qhts(ind.period ?? String(y)),
    body: <TrendChart site={site} ind={ind} series={series} year={y} />,
    table: () => trendTable(site, ind, series),
    onMap: () => go({ tab: "map", set: { ind: id } }),
  };
}

export function surveyShareCard(app: App, bd: string, opts: { label?: string; title?: string; note?: string } = {}): Card {
  const { site, area, cmp } = app;
  const def = site.meta.breakdowns.find((b) => b.id === bd)!;
  const y = def.years[0];
  const period = site.meta.indicators.find((i) => i.type === "survey")?.period ?? String(y);
  const has = (id: string) => site.counts(bd, id, y).some((c) => c.value !== null);
  let series = seriesFor(site, area, cmp, true);
  let stand: string | undefined;
  if (!has(area.id)) {
    // Too small a sample here for a breakdown: draw the nearest area that has one in its place, and say so
    const near = references(site, area).find(has);
    if (near) {
      stand = site.area.get(near)!.name;
      series = [{ ...series[0], id: near, name: stand }, ...series.slice(1).filter((s) => s.id !== near)];
    }
  }
  const gap = surveyGap(site, area, has(area.id), "breakdown");
  const small = has(area.id) && (area.type === "sa2" || area.type === "sal");
  return {
    id: bd, label: opts.label ?? def.label, title: `${opts.title ?? def.label}, ${period}`,
    warn: [
      gap && `${gap.replace(/;? ?the council and wider areas are shown\./, ".")}${stand ? ` The chart shows ${stand} instead.` : ""}`,
      small && `Based on a small survey sample for ${area.name} (100+ households): treat differences of a few points from the council as noise.`,
      cmp && cmp.id !== area.id && !has(cmp.id) && surveyGap(site, cmp, false, "breakdown")?.replace(/;? ?the council and wider areas are shown\./, "."),
    ],
    note: opts.note,
    source: SRC.qhts(period),
    body: <ShareChart site={site} bd={bd} series={series} year={y} />,
    table: () => shareTable(site, bd, series, y),
  };
}
