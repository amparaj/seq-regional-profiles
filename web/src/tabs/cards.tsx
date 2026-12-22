// The cards every tab builds from: an indicator over time, a breakdown's shares, the residents chart and the age pyramid. Each
// names its source for the year shown and has a table view.

import { GrowthChart, growthTable, Pyramid, pyramidTable, ShareChart, shareTable, TrendChart, trendTable } from "../components/charts";
import type { Card } from "../components/ui";
import { seriesFor, yearFor, type App } from "../state";

export const SRC = {
  census: (years: number[]) => years.length > 1
    ? "ABS Census of Population and Housing 2011, 2016 and 2021 (Time Series Profile, on 2021 boundaries)"
    : `ABS ${years[0]} Census of Population and Housing, General Community Profile`,
  gcp: (y: number) => y === 2021 ? "ABS 2021 Census of Population and Housing, General Community Profile" : `ABS ${y} Census, from the Time Series Profile (2021 boundaries)`,
  wpp: "ABS 2021 Census, Working Population Profile (people counted where they work)",
  erp: "ABS estimated resident population (30 June); Queensland Government population projections, 2025 edition (QGSO)",
  seifa: "ABS Socio-Economic Indexes for Areas (SEIFA) 2021",
};

export function trendCard(app: App, id: string, opts: { label?: string; title?: string; note?: string } = {}): Card {
  const { site, area, cmp, year, go } = app;
  const ind = site.indicator.get(id)!;
  const series = seriesFor(site, area, cmp, ind.format !== "int" || ind.years.length === 1);
  const years = ind.years;
  const src = ind.id === "rent_to_income" ? `${SRC.census(years)}; calculated from its medians` : ind.type === "external" ? SRC.erp : SRC.census(years.filter((y) => y <= 2021));
  return {
    id, label: opts.label ?? ind.label, title: opts.title ?? ind.label, note: opts.note ?? ind.note ?? undefined, source: src,
    body: <TrendChart site={site} ind={ind} series={series} year={yearFor(years, year)} />,
    table: () => trendTable(site, ind, series),
    onMap: () => go({ tab: "map", set: { ind: id } }),
  };
}

export function shareCard(app: App, bd: string, opts: { label?: string; title?: string; note?: string; sort?: boolean; withRefs?: boolean } = {}): Card {
  const { site, area, cmp, year } = app;
  const def = site.meta.breakdowns.find((b) => b.id === bd)!;
  const y = yearFor(def.years, year);
  const series = seriesFor(site, area, cmp, opts.withRefs ?? true);
  const wpp = bd.startsWith("jobs_");
  return {
    id: bd, label: opts.label ?? def.label, title: `${opts.title ?? def.label}${y !== 2021 || def.years.length > 1 ? `, ${y}` : ""}`,
    note: opts.note, source: wpp ? SRC.wpp : SRC.gcp(y),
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
