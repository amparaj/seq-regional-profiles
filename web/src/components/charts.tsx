// The charts, all drawn with Observable Plot in the colour grammar: the selected area maroon, the compared area teal, the
// references warm grey with dash patterns. Every chart answers the pointer with a tooltip and has a table view (in its panel).

import * as Plot from "@observablehq/plot";
import { useCallback, useMemo } from "react";
import { color } from "../colors";
import type { Indicator, Site } from "../data";
import { fmt, fmtInd, tick } from "../format";
import type { Series } from "../state";
import { Chart, Empty, SeriesLegend, Warn, plotBase, type TableData } from "./ui";

const stroke = (s: Series) => (s.role === "sel" ? color.sel : s.role === "cmp" ? color.cmp : color.ref);
const width = (s: Series) => (s.role === "sel" ? 2.6 : s.role === "cmp" ? 2.2 : 1.5);

interface Pt { id: string; series: string; role: Series["role"]; year: number; value: number; caution: boolean }

/** A survey figure to use with caution (relative standard error 25-50%): drawn faded with a warning sign, flagged in tables. */
export const caution = (ind: Indicator, areaId: string, year: number) =>
  ind.type === "survey" && !!ind.estimates?.[String(year)]?.includes(areaId);
const CAUTION_KEY = "Faded bars with ⚠ are rough survey figures: use with caution (small sample, relative standard error 25–50%).";

function points(site: Site, ind: string, series: Series[], years: number[]): Pt[] {
  const def = site.indicator.get(ind)!;
  return series.flatMap((s) => years.map((y) => ({ id: s.id, series: s.name, role: s.role, year: y, value: site.value(ind, s.id, y), caution: caution(def, s.id, y) })))
    .filter((d): d is Pt => d.value !== null);
}

export function trendTable(site: Site, ind: Indicator, series: Series[], years = ind.years): TableData {
  return {
    columns: [{ key: "year", label: "Year" }, ...series.map((s) => ({ key: s.id, label: s.name, num: true }))],
    rows: years.map((y) => ({ year: ind.period ?? y, ...Object.fromEntries(series.map((s) => {
      const v = fmtInd(ind, site.value(ind.id, s.id, y));
      return [s.id, caution(ind, s.id, y) ? `${v} ⚠ use with caution` : v];
    })) })),
  };
}

/** One indicator over time for every series, the chosen year ringed and labelled on the selected area's line. */
export function TrendChart({ site, ind, series, year, height = 260, years }: {
  site: Site; ind: Indicator; series: Series[]; year?: number; height?: number; years?: number[];
}) {
  const ys = years ?? ind.years;
  const data = useMemo(() => points(site, ind.id, series, ys), [site, ind, series, ys]);
  const shown = series.filter((s) => data.some((d) => d.series === s.name));
  const make = useCallback((w: number) => {
    const sparse = ys.length <= 6;
    const share = ind.format === "pct1";
    const hl = year !== undefined ? data.filter((d) => d.role === "sel" && d.year === year) : [];
    if (ys.length === 1) {
      // One Census year (or survey period) only: compare the areas as bars rather than draw a one-point line.
      const h = Math.max(110, shown.length * 44 + 30);
      return Plot.plot({
        ...plotBase(w, h),
        marginLeft: Math.min(200, 12 + Math.max(...shown.map((s) => s.name.length)) * 7.2), marginRight: 64,
        x: { label: null, grid: true, nice: true, zero: true, tickFormat: (v: number) => tick(v, ind.format) },
        y: { label: null, domain: shown.map((s) => s.name), padding: 0.35 },
        marks: [
          Plot.barX(data, { y: "series", x: "value", fill: (d: Pt) => (d.role === "sel" ? color.sel : d.role === "cmp" ? color.cmp : color.ref), fillOpacity: (d: Pt) => (d.caution ? 0.4 : 1), stroke: (d: Pt) => (d.caution ? "#c98a12" : "none"), strokeDasharray: "4 3", strokeWidth: 1.5, rx2: 4 } as Plot.BarXOptions),
          Plot.text(data, { y: "series", x: "value", text: (d: Pt) => `${fmtInd(ind, d.value)}${d.caution ? " ⚠" : ""}`, dx: 6, textAnchor: "start", fill: color.text, fontWeight: 700, fontSize: 12.5 }),
          Plot.ruleX([0], { stroke: color.muted }),
        ],
      });
    }
    return Plot.plot({
      ...plotBase(w, height),
      marginLeft: ind.format === "dollars" || ind.format === "int" ? 58 : 46,
      x: { label: null, tickFormat: "d", ticks: sparse ? ys : undefined, inset: 14 },
      y: { label: null, grid: true, zero: share || ind.format === "int", nice: true, tickFormat: (v: number) => tick(v, ind.format) },
      marks: [
        ...[...shown].reverse().map((s) => Plot.line(data.filter((d) => d.series === s.name), {
          x: "year", y: "value", stroke: stroke(s), strokeWidth: width(s), strokeDasharray: s.dash, curve: "monotone-x",
        })),
        ...(sparse ? [Plot.dot(data.filter((d) => d.role !== "ref"), { x: "year", y: "value", r: 4, fill: (d: Pt) => (d.role === "sel" ? color.sel : color.cmp), stroke: color.surface, strokeWidth: 1.5 })] : []),
        Plot.dot(hl, { x: "year", y: "value", r: 7, fill: "none", stroke: color.sel, strokeWidth: 2 }),
        Plot.text(hl, { x: "year", y: "value", text: (d: Pt) => fmtInd(ind, d.value), dy: -15, fontWeight: 800, fontSize: 13, fill: color.text, stroke: color.surface, strokeWidth: 4, paintOrder: "stroke" }),
        Plot.tip(data, Plot.pointer({ x: "year", y: "value", title: (d: Pt) => `${d.series}\n${d.year}: ${fmtInd(ind, d.value)}` })),
      ],
    });
  }, [data, shown, ind, ys, year, height]);
  if (!data.length) return <Empty>No figures for these areas.</Empty>;
  return (
    <>
      {shown.length > 1 && ys.length > 1 && <SeriesLegend series={shown} />}
      {data.some((d) => d.caution) && <Warn small>{CAUTION_KEY}</Warn>}
      {ys.length === 1 && <p className="pn-note">{ind.period ? `One survey period (${ind.period}), so no trend.` : `${ys[0]} Census only, so no trend.`}</p>}
      <Chart make={make} height={ys.length === 1 ? Math.max(110, shown.length * 44 + 30) : height} label={ys.length === 1 ? `${ind.label}, ${ind.period ?? ys[0]}, by area` : `${ind.label} over time`} />
    </>
  );
}

/** Residents over time (ABS estimates) and to 2046 (QGSO projections: the medium series dashed, low to high as a band). */
export function GrowthChart({ site, series, height = 300 }: { site: Site; series: Series[]; height?: number }) {
  const erp = site.indicator.get("erp")!;
  const proj = site.indicator.get("proj_pop")!;
  const main = series.filter((s) => s.role !== "ref");
  const hist = useMemo(() => points(site, "erp", main, erp.years), [site, main, erp]);
  const fut = useMemo(() => points(site, "proj_pop", main, proj.years), [site, main, proj]);
  const band = useMemo(() => proj.years.map((y) => ({ year: y, lo: site.value("proj_low", main[0].id, y), hi: site.value("proj_high", main[0].id, y) }))
    .filter((d) => d.lo !== null && d.hi !== null), [site, main, proj]);
  const make = useCallback((w: number) => {
    const last = Math.max(...hist.filter((d) => d.role === "sel").map((d) => d.year));
    const now = hist.find((d) => d.role === "sel" && d.year === last);
    const end = fut.filter((d) => d.role === "sel").at(-1);
    const all = [...hist, ...fut];
    return Plot.plot({
      ...plotBase(w, height),
      marginLeft: 58, marginRight: end ? 120 : 14,
      x: { label: null, tickFormat: "d", domain: [Math.min(...erp.years), fut.length ? 2046 : last] },
      y: { label: null, grid: true, zero: true, nice: true, tickFormat: (v: number) => tick(v, "int") },
      marks: [
        Plot.areaY(hist.filter((d) => d.role === "sel"), { x: "year", y: "value", fill: color.band }),
        Plot.areaY(band, { x: "year", y1: "lo", y2: "hi", fill: color.band, curve: "monotone-x" }),
        Plot.ruleX([last], { stroke: color.muted, strokeDasharray: "2 3", strokeOpacity: 0.7 }),
        ...[...main].reverse().flatMap((s) => [
          Plot.line(hist.filter((d) => d.series === s.name), { x: "year", y: "value", stroke: stroke(s), strokeWidth: width(s) }),
          Plot.line(fut.filter((d) => d.series === s.name), { x: "year", y: "value", stroke: stroke(s), strokeWidth: width(s) - 0.4, strokeDasharray: "6 4" }),
        ]),
        ...(now ? [Plot.dot([now], { x: "year", y: "value", r: 7, fill: color.surface, stroke: color.sel, strokeWidth: 2.4 })] : []),
        ...(end ? [Plot.text([end], { x: "year", y: "value", text: (d: Pt) => `QGSO projection\n${fmt(d.value, "int")}`, dx: 10, textAnchor: "start", lineAnchor: "middle", fill: color.sel, fontWeight: 700, fontSize: 12.5 })] : []),
        Plot.tip(all, Plot.pointer({ x: "year", y: "value", title: (d: Pt) => `${d.series}\n${d.year}${d.year > last ? " (projected)" : ""}: ${fmt(d.value, "int")}` })),
      ],
    });
  }, [hist, fut, band, main, erp, height]);
  if (!hist.length) return <Empty>ABS doesn't publish annual population estimates for suburbs. Their Census counts are on the People tab.</Empty>;
  return (
    <>
      <SeriesLegend series={main.filter((s) => hist.some((d) => d.series === s.name))} extra={fut.length ? (
        <>
          <span className="legend-item"><span className="key key-dash" style={{ borderColor: "var(--sel)" }} />Projected (medium)</span>
          {band.length > 0 && <span className="legend-item"><span className="key key-band" />Low to high series</span>}
        </>
      ) : null} />
      <Chart make={make} height={height} label="Residents over time and projected to 2046" />
    </>
  );
}

export function growthTable(site: Site, series: Series[]): TableData {
  const main = series.filter((s) => s.role !== "ref");
  const years = [...new Set([...site.indicator.get("erp")!.years, ...site.indicator.get("proj_pop")!.years.filter((y) => y > 2025)])].sort();
  return {
    columns: [{ key: "year", label: "Year" }, ...main.map((s) => ({ key: s.id, label: s.name, num: true })), { key: "kind", label: "Figure" }],
    rows: years.map((y) => {
      const projected = y > 2025;
      return { year: y, kind: projected ? "QGSO projection (medium)" : "ABS estimate", ...Object.fromEntries(main.map((s) => [s.id, fmt(site.value(projected ? "proj_pop" : "erp", s.id, y), "int")])) };
    }),
  };
}

// ---------------------------------------------------------------- category shares

interface Bar { category: string; series: string; role: Series["role"]; value: number; count: number }

function bars(site: Site, bd: string, series: Series[], year: number): Bar[] {
  return series.flatMap((s) => {
    const rows = site.counts(bd, s.id, year);
    const total = rows.reduce((a, r) => a + (r.value ?? 0), 0);
    if (!total) return [];
    return rows.map((r) => ({ category: r.category, series: s.name, role: s.role, value: ((r.value ?? 0) / total) * 100, count: r.value ?? 0 }));
  });
}

export function shareTable(site: Site, bd: string, series: Series[], year: number): TableData {
  const def = site.meta.breakdowns.find((b) => b.id === bd)!;
  const data = bars(site, bd, series, year);
  return {
    columns: [{ key: "category", label: def.label }, ...series.flatMap((s) => [{ key: `${s.id}:n`, label: `${s.name} (${def.unit})`, num: true }, { key: `${s.id}:p`, label: `${s.name} (%)`, num: true }])],
    rows: def.categories.map((c) => ({
      category: c,
      ...Object.fromEntries(series.flatMap((s) => {
        const d = data.find((x) => x.category === c && x.series === s.name);
        return [[`${s.id}:n`, d ? fmt(d.count, "int") : null], [`${s.id}:p`, d ? fmt(d.value, "pct1") : null]];
      })),
    })),
  };
}

/** Each category's share: a bar for the selected area (and the compared one beside it), the references as grey ticks. */
export function ShareChart({ site, bd, series, year, sort = false }: { site: Site; bd: string; series: Series[]; year: number; sort?: boolean }) {
  const def = site.meta.breakdowns.find((b) => b.id === bd)!;
  const data = useMemo(() => bars(site, bd, series, year), [site, bd, series, year]);
  const main = series.filter((s) => s.role !== "ref" && data.some((d) => d.series === s.name));
  const refs = series.filter((s) => s.role === "ref" && data.some((d) => d.series === s.name));
  const order = useMemo(() => {
    if (!sort) return def.categories;
    const sel = data.filter((d) => d.role === "sel");
    return [...def.categories].sort((a, b) => (sel.find((d) => d.category === b)?.value ?? 0) - (sel.find((d) => d.category === a)?.value ?? 0));
  }, [def, data, sort]);
  const longest = Math.max(...def.categories.map((c) => c.length));
  const rowH = main.length > 1 ? 30 : 22;
  const height = order.length * rowH + 36;
  const make = useCallback((w: number) => {
    const mb = data.filter((d) => d.role !== "ref");
    const labels = order.length <= 12;
    return Plot.plot({
      ...plotBase(w, height),
      marginLeft: Math.min(230, 12 + longest * 6.6), marginRight: labels ? 52 : 18, marginBottom: 26,
      x: { label: null, grid: true, nice: true, tickFormat: (v: number) => `${v}%` },
      fy: { domain: order, label: null, padding: 0.18 },
      y: { domain: main.map((s) => s.name), axis: null, padding: 0.1 },
      marks: [
        Plot.barX(mb, { fy: "category", y: "series", x: "value", fill: (d: Bar) => (d.role === "sel" ? color.sel : color.cmp), rx2: 3 }),
        Plot.tickX(data.filter((d) => d.role === "ref"), { fy: "category", x: "value", stroke: color.text, strokeOpacity: 0.55, strokeWidth: 1.5, strokeDasharray: "2 2" }),
        ...(labels ? [Plot.text(mb, { fy: "category", y: "series", x: "value", text: (d: Bar) => `${d.value.toFixed(1)}%`, dx: 5, textAnchor: "start", fill: color.text, fontSize: 11.5, stroke: color.surface, strokeWidth: 3, paintOrder: "stroke" })] : []),
        Plot.tip(data, Plot.pointerY({ fy: "category", y: (d: Bar) => (d.role === "ref" ? main[0]?.name : d.series), x: "value", title: (d: Bar) => `${d.category}\n${d.series}: ${d.value.toFixed(1)}% (${fmt(d.count, "int")} ${def.unit})` })),
      ],
    });
  }, [data, order, main, def, longest, height]);
  if (!data.length) return <Empty>No figures for these areas in {year}.</Empty>;
  return (
    <>
      <div className="legend">
        {main.map((s) => <span key={s.id} className="legend-item"><span className="key key-rect" style={{ background: s.role === "sel" ? "var(--sel)" : "var(--cmp)" }} />{s.name}</span>)}
        {refs.length > 0 && <span className="legend-item"><span className="key key-dash" style={{ borderColor: "var(--text)", opacity: 0.55 }} />{refs.map((r) => r.name).join(", ")}</span>}
      </div>
      <Chart make={make} height={height} label={`${def.label}, ${year}`} />
    </>
  );
}

// ---------------------------------------------------------------- population pyramid

interface Age { age: string; sex: "Males" | "Females"; series: string; role: Series["role"]; value: number; count: number }

function ages(site: Site, series: Series[], year: number): Age[] {
  return series.flatMap((s) => {
    const m = site.counts("pyramid_male", s.id, year), f = site.counts("pyramid_female", s.id, year);
    const total = [...m, ...f].reduce((a, r) => a + (r.value ?? 0), 0);
    if (!total) return [];
    return [...m.map((r) => ({ ...r, sex: "Males" as const })), ...f.map((r) => ({ ...r, sex: "Females" as const }))]
      .map((r) => ({ age: r.category, sex: r.sex, series: s.name, role: s.role, value: ((r.value ?? 0) / total) * 100, count: r.value ?? 0 }));
  });
}

export function pyramidTable(site: Site, series: Series[], year: number): TableData {
  const data = ages(site, series, year);
  const cats = site.meta.breakdowns.find((b) => b.id === "pyramid_male")!.categories;
  return {
    columns: [{ key: "age", label: "Age" }, ...series.flatMap((s) => [{ key: `${s.id}:m`, label: `${s.name}: males (%)`, num: true }, { key: `${s.id}:f`, label: `${s.name}: females (%)`, num: true }])],
    rows: cats.map((c) => ({ age: c, ...Object.fromEntries(series.flatMap((s) => (["Males", "Females"] as const).map((x) => {
      const d = data.find((r) => r.age === c && r.series === s.name && r.sex === x);
      return [`${s.id}:${x === "Males" ? "m" : "f"}`, d ? d.value.toFixed(2) : null];
    }))) })),
  };
}

/** Males left, females right, as shares of everyone; the compared area as a dashed outline. */
export function Pyramid({ site, series, year, height = 420 }: { site: Site; series: Series[]; year: number; height?: number }) {
  const main = series.filter((s) => s.role !== "ref").slice(0, 2);
  const data = useMemo(() => ages(site, main, year), [site, main, year]);
  const cats = site.meta.breakdowns.find((b) => b.id === "pyramid_male")!.categories;
  const make = useCallback((w: number) => {
    const sel = data.filter((d) => d.role === "sel"), cmp = data.filter((d) => d.role === "cmp");
    const signed = (d: Age) => (d.sex === "Males" ? -d.value : d.value);
    const max = Math.max(...data.map((d) => d.value), 1);
    return Plot.plot({
      ...plotBase(w, height),
      marginLeft: 46, marginBottom: 30,
      x: { domain: [-max * 1.08, max * 1.08], tickFormat: (v: number) => `${Math.abs(v)}%`, grid: true, label: null },
      y: { domain: [...cats].reverse(), label: null, padding: 0.12 },
      marks: [
        Plot.barX(sel, { y: "age", x: signed, fill: (d: Age) => (d.sex === "Males" ? color.male : color.female) }),
        Plot.barX(cmp, { y: "age", x: signed, fill: "none", stroke: color.cmp, strokeWidth: 1.6, strokeDasharray: "3 2" }),
        Plot.ruleX([0], { stroke: color.text, strokeOpacity: 0.5 }),
        Plot.text([{ x: -max, t: "Males" }, { x: max, t: "Females" }], { x: "x", frameAnchor: "top", text: "t", dy: -6, fill: color.muted, fontWeight: 700, textAnchor: "middle" }),
        Plot.tip(data, Plot.pointerY({ y: "age", x: signed, title: (d: Age) => `${d.series}, ${d.sex.toLowerCase()} ${d.age}\n${d.value.toFixed(1)}% (${fmt(d.count, "int")} people)` })),
      ],
    });
  }, [data, cats, height]);
  if (!data.length) return <Empty>No age figures for this area in {year}.</Empty>;
  return (
    <>
      <div className="legend">
        <span className="legend-item"><span className="key key-rect" style={{ background: "var(--male)" }} />Males</span>
        <span className="legend-item"><span className="key key-rect" style={{ background: "var(--female)" }} />Females</span>
        <span className="legend-item">{main[0].name}</span>
        {main[1] && <span className="legend-item"><span className="key key-dash" style={{ borderColor: "var(--cmp)" }} />{main[1].name}</span>}
      </div>
      <Chart make={make} height={height} label={`Age and sex, ${year}`} />
    </>
  );
}

// ---------------------------------------------------------------- sparkline (plain SVG)

/** A small line over a fixed span of years, the chosen year marked; the compared area's line in teal under it. */
export function Spark({ sel, cmp, x0, x1, mark, w = 140, h = 28 }: {
  sel: { x: number; y: number }[]; cmp?: { x: number; y: number }[]; x0: number; x1: number; mark?: number; w?: number; h?: number;
}) {
  const all = [...sel, ...(cmp ?? [])];
  if (sel.length < 1) return null;
  const ys = all.map((p) => p.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const sx = (x: number) => 3 + ((x - x0) / (x1 - x0 || 1)) * (w - 6);
  const sy = (y: number) => h - 4 - ((y - y0) / (y1 - y0 || 1)) * (h - 8);
  const d = (s: { x: number; y: number }[]) => s.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join("");
  const m = mark !== undefined ? sel.find((p) => p.x === mark) ?? sel.at(-1)! : sel.at(-1)!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ display: "block", marginLeft: "auto", overflow: "visible" }}>
      <line x1={sx(mark ?? m.x)} x2={sx(mark ?? m.x)} y1={0} y2={h} stroke="var(--muted)" strokeDasharray="1.5 2.5" strokeOpacity={0.6} />
      {cmp && cmp.length > 1 && <path d={d(cmp)} fill="none" stroke="var(--cmp)" strokeWidth={1.6} />}
      {sel.length > 1 && <path d={d(sel)} fill="none" stroke="var(--sel)" strokeWidth={2} />}
      <circle cx={sx(m.x)} cy={sy(m.y)} r={3.2} fill="var(--sel)" stroke="var(--surface)" strokeWidth={1.5} />
    </svg>
  );
}
