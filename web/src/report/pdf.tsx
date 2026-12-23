// The PDF report, drawn with react-pdf in the app's look: Overpass, the maroon frame on the cover, maroon for the area and teal for
// the compared one. Vector charts and tables only, so it prints sharply. Loaded only when a report is built.

import { Document, Font, Line, Page, Path, Rect, StyleSheet, Svg, Text, View, pdf, G } from "@react-pdf/renderer";
import qrcode from "qrcode-generator";
import f400 from "@fontsource/overpass/files/overpass-latin-400-normal.woff?url";
import f700 from "@fontsource/overpass/files/overpass-latin-700-normal.woff?url";
import f800 from "@fontsource/overpass/files/overpass-latin-800-normal.woff?url";
import type { ReactNode } from "react";
import { figure, TILES } from "../components/ContextBar";
import { childLabel, children, covers, kindLine, methodOf, references, type Area, type Indicator, type Site } from "../data";
import { fmt, fmtInd, tick, updated } from "../format";
import { areaPlate, type Plate } from "../geo";
import { surveyGap } from "../tabs/cards";
import { GROUPS } from "../tabs/Overview";

Font.register({ family: "Overpass", fonts: [{ src: f400, fontWeight: 400 }, { src: f700, fontWeight: 700 }, { src: f800, fontWeight: 800 }] });
Font.registerHyphenationCallback((w) => [w]);

const C = { frame: "#6e1530", frame2: "#861d3c", sel: "#9e1f47", cmp: "#0b84a5", cmpOnFrame: "#8fdcec", ref: "#a69a9e", text: "#23151a", muted: "#6a5a5f", grid: "#ece3e5", border: "#e2d6d9", band: "#f1dbe2", male: "#0072b2", female: "#cc79a7" };

const s = StyleSheet.create({
  page: { fontFamily: "Overpass", fontSize: 9, color: C.text, paddingBottom: 40 },
  head: { backgroundColor: C.frame, color: "#fff", paddingHorizontal: 32, paddingTop: 16, paddingBottom: 12, flexDirection: "row", alignItems: "flex-end" },
  headTitle: { fontSize: 20, fontWeight: 800 },
  headArea: { fontSize: 9, color: "#ffffffbb", marginLeft: "auto", textAlign: "right" },
  body: { paddingHorizontal: 32, paddingTop: 14 },
  h3: { fontSize: 12, fontWeight: 800, marginBottom: 4 },
  note: { fontSize: 7.5, color: C.muted, marginBottom: 4 },
  src: { fontSize: 7, color: C.muted, marginTop: 4 },
  foot: { position: "absolute", bottom: 16, left: 32, right: 32, flexDirection: "row", fontSize: 7, color: C.muted },
  row: { flexDirection: "row", gap: 16 },
  th: { fontSize: 7.5, fontWeight: 700, color: C.muted, paddingVertical: 3 },
  td: { fontSize: 8, paddingVertical: 2.5 },
});

interface Ctx { site: Site; area: Area; cmp: Area | null; W: number; landscape: boolean }

const WARN = { bg: "#fff6e0", ink: "#7a4f06", line: "#e0a52b" };

/** A survey figure to use with caution (relative standard error 25-50%): marked * in tables, with a footnote. */
const rough = (ind: Indicator, id: string, y: number) => ind.type === "survey" && !!ind.estimates?.[String(y)]?.includes(id);
const ROUGH_NOTE = "* Use with caution: a small survey sample (relative standard error 25–50%), so the figure could be well off. – : no figure (not surveyed, or too few households for a reliable one).";

/** Limits the reader must not miss: an amber box. */
function WarnBox({ items }: { items: (string | false | null | undefined)[] }) {
  const shown = items.filter((x): x is string => !!x);
  if (!shown.length) return null;
  return (
    <View style={{ backgroundColor: WARN.bg, borderLeftWidth: 3, borderLeftColor: WARN.line, paddingVertical: 5, paddingHorizontal: 8, marginBottom: 8 }} wrap={false}>
      {shown.map((t) => <Text key={t} style={{ fontSize: 7.8, color: WARN.ink, marginBottom: 2 }}>! {t}</Text>)}
    </View>
  );
}

// ---------------------------------------------------------------- chart primitives

/** Round axis ends and about five ticks at 1, 2, 2.5 or 5 times a power of ten. */
function niceScale(lo: number, hi: number): [number, number, number[]] {
  if (hi === lo) { hi = lo + 1; lo = lo - 1; }
  const raw = (hi - lo) / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) ticks.push(+v.toFixed(10));
  return [a, b, ticks];
}

interface LSeries { name: string; color: string; width: number; dash?: string; pts: { x: number; y: number }[] }

function LineChart({ w, h, series, band, xTicks, format, zero, area, mark }: {
  w: number; h: number; series: LSeries[]; band?: { x: number; lo: number; hi: number }[]; xTicks: number[]; format: Indicator["format"]; zero?: boolean; area?: boolean; mark?: number;
}) {
  const all = [...series.flatMap((x) => x.pts), ...(band ?? []).flatMap((b) => [{ x: b.x, y: b.lo }, { x: b.x, y: b.hi }])];
  if (!all.length) return <Text style={s.note}>No figures for these areas.</Text>;
  const ml = 40, mb = 14, mt = 6, mr = 10;
  const x0 = Math.min(...xTicks, ...all.map((p) => p.x)), x1 = Math.max(...xTicks, ...all.map((p) => p.x));
  const [y0, y1, yt] = niceScale(zero ? 0 : Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y)));
  const sx = (x: number) => ml + ((x - x0) / (x1 - x0 || 1)) * (w - ml - mr);
  const sy = (y: number) => mt + (1 - (y - y0) / (y1 - y0 || 1)) * (h - mt - mb);
  const d = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join("");
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {yt.map((v, i) => <G key={i}><Line x1={ml} x2={w - mr} y1={sy(v)} y2={sy(v)} stroke={C.grid} strokeWidth={0.6} /><Text x={ml - 4} y={sy(v) + 2.5} style={{ fontSize: 6.5 }} fill={C.muted} textAnchor="end">{tick(v, format)}</Text></G>)}
      {xTicks.map((x) => <Text key={x} x={sx(x)} y={h - 3} style={{ fontSize: 6.5 }} fill={C.muted} textAnchor="middle">{String(x)}</Text>)}
      {band && band.length > 1 && <Path d={`${d(band.map((b) => ({ x: b.x, y: b.hi })))}L${[...band].reverse().map((b) => `${sx(b.x).toFixed(1)},${sy(b.lo).toFixed(1)}`).join("L")}Z`} fill={C.band} />}
      {area && series[0] && series[0].pts.length > 1 && <Path d={`${d(series[0].pts)}L${sx(series[0].pts.at(-1)!.x)},${sy(y0)}L${sx(series[0].pts[0].x)},${sy(y0)}Z`} fill={C.band} />}
      {mark !== undefined && <Line x1={sx(mark)} x2={sx(mark)} y1={mt} y2={h - mb} stroke={C.muted} strokeWidth={0.6} strokeDasharray="2 2" />}
      {[...series].reverse().map((ls, i) => ls.pts.length > 1
        ? <Path key={i} d={d(ls.pts)} stroke={ls.color} strokeWidth={ls.width} fill="none" strokeDasharray={ls.dash} />
        : ls.pts.map((p, j) => <Rect key={`${i}-${j}`} x={sx(p.x) - 2} y={sy(p.y) - 2} width={4} height={4} fill={ls.color} />))}
      {series.filter((ls) => ls.pts.length <= 4 && ls.pts.length > 1 && !ls.dash).flatMap((ls, i) => ls.pts.map((p, j) => <Rect key={`d${i}-${j}`} x={sx(p.x) - 1.8} y={sy(p.y) - 1.8} width={3.6} height={3.6} fill={ls.color} />))}
    </Svg>
  );
}

function Legend({ items }: { items: { name: string; color: string; dash?: boolean; box?: boolean }[] }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 3 }}>
      {items.map((i) => (
        <View key={i.name} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <Svg width={12} height={6}>{i.box ? <Rect x={2} y={0} width={6} height={6} fill={i.color} /> : <Line x1={0} x2={12} y1={3} y2={3} stroke={i.color} strokeWidth={i.dash ? 1.2 : 2} strokeDasharray={i.dash ? "2 1.5" : undefined} />}</Svg>
          <Text style={{ fontSize: 7, color: C.muted }}>{i.name}</Text>
        </View>
      ))}
    </View>
  );
}

function shares(site: Site, bd: string, id: string, year: number) {
  const rows = site.counts(bd, id, year);
  const total = rows.reduce((a, r) => a + (r.value ?? 0), 0);
  return total ? rows.map((r) => ({ cat: r.category, v: ((r.value ?? 0) / total) * 100 })) : [];
}

function HBars({ ctx, bd, year, w, sort, top }: { ctx: Ctx; bd: string; year: number; w: number; sort?: boolean; top?: number }) {
  const { site, area, cmp } = ctx;
  const sel = shares(site, bd, area.id, year), cv = cmp ? shares(site, bd, cmp.id, year) : [];
  if (!sel.length) return <Text style={s.note}>No figures for this area.</Text>;
  let cats = sel.map((r) => r.cat);
  if (sort) cats = [...cats].sort((a, b) => (sel.find((r) => r.cat === b)?.v ?? 0) - (sel.find((r) => r.cat === a)?.v ?? 0));
  if (top) cats = cats.slice(0, top);
  const lw = Math.min(130, 8 + Math.max(...cats.map((c) => c.length)) * 3.6);
  const max = Math.max(...sel.map((r) => r.v), ...cv.map((r) => r.v), 1);
  const rh = cv.length ? 14 : 10, h = cats.length * rh + 4, bw = w - lw - 30;
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {cats.map((c, i) => {
        const y = 2 + i * rh, a = sel.find((r) => r.cat === c)?.v ?? 0, b = cv.find((r) => r.cat === c)?.v;
        const bh = cv.length ? 5.2 : 7;
        return (
          <G key={c}>
            <Text x={lw - 4} y={y + (cv.length ? 8 : 6.5)} style={{ fontSize: 6.8 }} fill={C.text} textAnchor="end">{c}</Text>
            <Rect x={lw} y={y} width={(a / max) * bw} height={bh} fill={C.sel} />
            <Text x={lw + (a / max) * bw + 3} y={y + bh - 1} style={{ fontSize: 6.2 }} fill={C.text}>{`${a.toFixed(1)}%`}</Text>
            {b !== undefined && <><Rect x={lw} y={y + bh + 0.8} width={(b / max) * bw} height={bh} fill={C.cmp} /><Text x={lw + (b / max) * bw + 3} y={y + 2 * bh} style={{ fontSize: 6.2 }} fill={C.cmp}>{`${b.toFixed(1)}%`}</Text></>}
          </G>
        );
      })}
    </Svg>
  );
}

function PyramidPdf({ ctx, year, w }: { ctx: Ctx; year: number; w: number }) {
  const { site, area, cmp } = ctx;
  const get = (id: string) => {
    const m = site.counts("pyramid_male", id, year), f = site.counts("pyramid_female", id, year);
    const t = [...m, ...f].reduce((a, r) => a + (r.value ?? 0), 0);
    return t ? m.map((r, i) => ({ age: r.category, m: ((r.value ?? 0) / t) * 100, f: ((f[i].value ?? 0) / t) * 100 })) : [];
  };
  const a = get(area.id), b = cmp ? get(cmp.id) : [];
  if (!a.length) return <Text style={s.note}>No age figures for this area.</Text>;
  const max = Math.max(...a.flatMap((r) => [r.m, r.f]), ...b.flatMap((r) => [r.m, r.f]));
  const rh = 9, h = a.length * rh + 14, mid = w / 2, half = mid - 22;
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <Text x={mid - 8} y={7} style={{ fontSize: 7, fontWeight: 700 }} fill={C.muted} textAnchor="end">Males</Text>
      <Text x={mid + 8} y={7} style={{ fontSize: 7, fontWeight: 700 }} fill={C.muted}>Females</Text>
      {[...a].reverse().map((r, i) => {
        const y = 11 + i * rh, c = b.find((x) => x.age === r.age);
        return (
          <G key={r.age}>
            <Rect x={mid - (r.m / max) * half} y={y} width={(r.m / max) * half} height={rh - 1.5} fill={C.male} />
            <Rect x={mid} y={y} width={(r.f / max) * half} height={rh - 1.5} fill={C.female} />
            {c && <><Rect x={mid - (c.m / max) * half} y={y} width={(c.m / max) * half} height={rh - 1.5} fill="none" stroke={C.cmp} strokeWidth={0.8} strokeDasharray="2 1" /><Rect x={mid} y={y} width={(c.f / max) * half} height={rh - 1.5} fill="none" stroke={C.cmp} strokeWidth={0.8} strokeDasharray="2 1" /></>}
            <Text x={4} y={y + 6.5} style={{ fontSize: 6 }} fill={C.muted}>{r.age}</Text>
          </G>
        );
      })}
      <Line x1={mid} x2={mid} y1={10} y2={h} stroke={C.text} strokeWidth={0.5} />
    </Svg>
  );
}

function Qr({ text, size }: { text: string; size: number }) {
  const q = qrcode(0, "M");
  q.addData(text); q.make();
  const n = q.getModuleCount(), cell = size / n;
  const cells: ReactNode[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) cells.push(<Rect key={`${r}-${c}`} x={c * cell} y={r * cell} width={cell + 0.1} height={cell + 0.1} fill={C.text} />);
  return <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>{cells}</Svg>;
}

// ---------------------------------------------------------------- tables

function IndTable({ ctx, ids, years = true }: { ctx: Ctx; ids: string[]; years?: boolean }) {
  const { site, area, cmp } = ctx;
  const refs = references(site, area).map((r) => site.area.get(r)!).filter(Boolean);
  const cols = [area, ...(cmp ? [cmp] : []), ...refs.filter((r) => r.id !== cmp?.id)].slice(0, 4);
  const inds = ids.map((i) => site.indicator.get(i)).filter((i): i is Indicator => !!i && !i.hidden);
  const lw = years ? "30%" : "38%";
  return (
    <View>
      <View style={{ flexDirection: "row", borderBottomWidth: 0.8, borderBottomColor: C.border }}>
        <Text style={[s.th, { width: lw }]}>Indicator</Text>
        {years && <Text style={[s.th, { width: "16%", textAlign: "right" }]}>{area.name.slice(0, 18)} 2011, 2016</Text>}
        {cols.map((c, i) => <Text key={c.id} style={[s.th, { flex: 1, textAlign: "right", color: i === 0 ? C.sel : c.id === cmp?.id ? C.cmp : C.muted }]}>{c.name}</Text>)}
      </View>
      {inds.map((ind) => {
        const y = site.latest(ind.id, area.id, ind.id === "proj_pop" ? 2046 : 2025) ?? Math.max(...ind.years);
        const early = [2011, 2016].map((yy) => site.value(ind.id, area.id, yy));
        return (
          <View key={ind.id} style={{ flexDirection: "row", borderBottomWidth: 0.4, borderBottomColor: C.grid }} wrap={false}>
            <Text style={[s.td, { width: lw }]}>{ind.label}{ind.type !== "survey" && methodOf(site, ind.id, area, y) === "estimated" ? " (est.)" : ""} <Text style={{ color: C.muted, fontSize: 6.5 }}>{ind.period ?? y}</Text></Text>
            {years && <Text style={[s.td, { width: "16%", textAlign: "right", color: C.muted }]}>{early.some((v) => v !== null) && y === 2021 ? early.map((v) => fmtInd(ind, v)).join(", ") : ""}</Text>}
            {cols.map((c, i) => <Text key={c.id} style={[s.td, { flex: 1, textAlign: "right", fontWeight: i === 0 ? 700 : 400, color: c.id === cmp?.id ? C.cmp : C.text }]}>{fmtInd(ind, site.value(ind.id, c.id, y))}{rough(ind, c.id, y) ? "*" : ""}</Text>)}
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------- pages

function Shell({ ctx, title, children: kids, landscape }: { ctx: Ctx; title: string; children: ReactNode; landscape: boolean }) {
  return (
    <Page size="A4" orientation={landscape ? "landscape" : "portrait"} style={s.page}>
      <View style={s.head} fixed>
        <Text style={s.headTitle}>{title}</Text>
        <Text style={s.headArea}>{ctx.area.name}{ctx.cmp ? ` compared with ${ctx.cmp.name}` : ""}{"\n"}SEQ Regional Profiles</Text>
      </View>
      <View style={s.body}>{kids}</View>
      <View style={s.foot} fixed>
        <View style={{ flex: 1, paddingRight: 14 }}><Text>Open data: ABS (Census 2011-2021, population estimates, SEIFA), QGSO projections and TMR's Household Travel Survey, CC BY 4.0. Not an official ABS or Queensland Government product.</Text></View>
        <Text style={{ width: 34, textAlign: "right" }} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
      </View>
    </Page>
  );
}

function Cover({ ctx, plate, url }: { ctx: Ctx; plate: Plate | null; url: string }) {
  const { site, area, cmp, landscape } = ctx;
  const specs = [...TILES.overview, { id: "unemployment_rate" }, { id: "renting_share" }, { id: "median_rent" }, { id: "born_overseas_share" }, { id: "irsd_decile", label: "SEIFA disadvantage decile" }, { id: "public_transport_share" }];
  const figs = specs.map((sp) => figure(site, sp, area, cmp, 2021)).filter((f): f is NonNullable<typeof f> => !!f).slice(0, 12);
  const cols = landscape ? 4 : 3;
  const pw = landscape ? 340 : 240;
  return (
    <Page size="A4" orientation={landscape ? "landscape" : "portrait"} style={s.page}>
      <View style={{ backgroundColor: C.frame, color: "#fff", paddingHorizontal: 32, paddingTop: 26, paddingBottom: 22, flexDirection: "row" }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 9, color: "#ffffffbb", fontWeight: 700 }}>SEQ REGIONAL PROFILES</Text>
          <Text style={{ fontSize: area.name.length > 22 ? 28 : 36, fontWeight: 800, marginTop: 10, lineHeight: 1.05 }}>{area.name}</Text>
          <Text style={{ fontSize: 10, color: "#ffffffbb", marginTop: 6 }}>{kindLine(site, area)}</Text>
          {cmp && <Text style={{ fontSize: 10, marginTop: 10, color: C.cmpOnFrame, fontWeight: 700 }}>Compared with {cmp.name}{covers(site, cmp) ? ` (${covers(site, cmp)})` : ""}</Text>}
          <Text style={{ fontSize: 8.5, color: "#ffffffbb", marginTop: 14 }}>Census 2021, population estimates to {Math.max(...site.indicator.get("erp")!.years)}, projections to 2046. Data built {updated(site.meta.generated)}</Text>
        </View>
        {plate && (
          <Svg width={pw} height={(pw * plate.height) / plate.width} viewBox={`0 0 ${plate.width} ${plate.height}`}>
            {plate.others.map((d, i) => <Path key={i} d={d} fill="#ffffff" fillOpacity={0.1} stroke={C.frame} strokeWidth={1.4} />)}
            {plate.region && area.type !== "region" && <Path d={plate.region} fill="none" stroke="#ffffff" strokeOpacity={0.4} strokeWidth={1.2} strokeDasharray="3 3" />}
            {plate.compare && <Path d={plate.compare} fill={C.cmpOnFrame} fillOpacity={0.15} stroke={C.cmpOnFrame} strokeWidth={1.6} />}
            {plate.shape && <Path d={plate.shape} fill="#a8395c" stroke="#ffffff" strokeWidth={2} />}
          </Svg>
        )}
      </View>
      <View style={s.body}>
        <Text style={[s.h3, { marginTop: 6 }]}>Key figures</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", borderTopWidth: 0.6, borderTopColor: C.border }}>
          {figs.map((f) => (
            <View key={f.id} style={{ width: `${100 / cols}%`, paddingVertical: 8, paddingRight: 10, borderBottomWidth: 0.6, borderBottomColor: C.border }} wrap={false}>
              <Text style={{ fontSize: 8, color: C.muted }}>{f.label}, {f.year}</Text>
              <Text style={{ fontSize: 17, fontWeight: 800, color: C.text }}>{f.value}{f.method === "estimated" ? <Text style={{ fontSize: 7, color: "#85560a" }}>  estimate</Text> : ""}</Text>
              {f.change && <Text style={{ fontSize: 7.5, color: C.muted }}><Text style={{ fontWeight: 700, color: C.text }}>{f.change}</Text> {f.since}</Text>}
              {f.compare !== null && cmp && <Text style={{ fontSize: 7.5, color: C.cmp, fontWeight: 700 }}>{cmp.name}: {f.compare}</Text>}
            </View>
          ))}
        </View>
        <View style={{ flexDirection: "row", gap: 18, marginTop: 16 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.h3}>How to read this profile</Text>
            <Text style={{ fontSize: 8, lineHeight: 1.45, color: C.text }}>
              {area.name} is drawn in maroon{cmp ? `, ${cmp.name} in teal` : ""}; reference areas ({references(site, area).map((r) => site.area.get(r)?.name).filter(Boolean).join(", ")}) are grey. Census figures are for 2011, 2016 and 2021 on 2021 boundaries, in each year's dollars. Population is ABS's estimated resident population at 30 June; projections are the Queensland Government's 2025 edition (medium series, with low and high where published). Values marked "estimate" are not published by ABS for this area and are interpolated from grouped counts; sub-region and region totals are sums of their councils and SA2s. ShapingSEQ sub-regions follow the official Map 21 of ShapingSEQ 2023; each is made of whole councils, with Toowoomba by its urban extent.
            </Text>
          </View>
          <View style={{ width: 120, alignItems: "center" }}>
            <Qr text={url} size={96} />
            <Text style={{ fontSize: 7, color: C.muted, textAlign: "center", marginTop: 4 }}>Scan for the live profile, with every chart and the map.</Text>
          </View>
        </View>
        <Text style={[s.src, { marginTop: 14 }]}>Sources: {site.meta.sources.map((x) => x.name).join("; ")}.</Text>
      </View>
      <View style={s.foot} fixed><Text>SEQ Regional Profiles, open data, CC BY 4.0</Text><Text style={{ marginLeft: "auto" }} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} /></View>
    </Page>
  );
}

function Glance({ ctx }: { ctx: Ctx }) {
  const { site, area, cmp, W, landscape } = ctx;
  const half = landscape ? (W - 64 - 16) / 2 : W - 64;
  const erp = site.indicator.get("erp")!, proj = site.indicator.get("proj_pop")!;
  const pts = (ind: string, id: string, ys: number[]) => ys.map((y) => ({ x: y, y: site.value(ind, id, y) })).filter((p): p is { x: number; y: number } => p.y !== null);
  const band = proj.years.map((y) => ({ x: y, lo: site.value("proj_low", area.id, y), hi: site.value("proj_high", area.id, y) })).filter((b): b is { x: number; lo: number; hi: number } => b.lo !== null && b.hi !== null);
  const growth: LSeries[] = [
    { name: area.name, color: C.sel, width: 1.8, pts: pts("erp", area.id, erp.years) },
    { name: `${area.name} projected`, color: C.sel, width: 1.4, dash: "4 3", pts: pts("proj_pop", area.id, proj.years) },
    ...(cmp ? [{ name: cmp.name, color: C.cmp, width: 1.5, pts: pts("erp", cmp.id, erp.years) }, { name: `${cmp.name} projected`, color: C.cmp, width: 1.2, dash: "4 3", pts: pts("proj_pop", cmp.id, proj.years) }] : []),
  ];
  const inc = site.indicator.get("median_household_income")!;
  const refs = references(site, area).map((r) => site.area.get(r)!).filter(Boolean);
  const incS: LSeries[] = [area, ...(cmp ? [cmp] : []), ...refs].map((a, i) => ({ name: a.name, color: i === 0 ? C.sel : a.id === cmp?.id ? C.cmp : C.ref, width: i === 0 ? 1.8 : 1.2, dash: i === 0 || a.id === cmp?.id ? undefined : "3 2", pts: pts(inc.id, a.id, inc.years) }));
  const end = site.value("proj_pop", area.id, 2046);
  return (
    <>
      <View style={landscape ? s.row : undefined}>
        <View style={{ width: half, marginBottom: 10 }}>
          <Text style={s.h3}>Residents to 2046</Text>
          <Text style={s.note}>ABS estimates to {Math.max(...erp.years)}, then QGSO projections (dashed; the band is the low to high series).{end ? ` Medium series 2046: ${fmt(end, "int")}.` : ""}</Text>
          <Legend items={[{ name: area.name, color: C.sel }, ...(cmp ? [{ name: cmp.name, color: C.cmp }] : []), { name: "Projected", color: C.sel, dash: true }, ...(band.length ? [{ name: "Low to high", color: C.band, box: true }] : [])]} />
          <LineChart w={half} h={landscape ? 150 : 170} series={growth.filter((g) => g.pts.length)} band={band} xTicks={[2001, 2011, 2021, 2031, 2046]} format="int" zero area mark={Math.max(...erp.years)} />
        </View>
        <View style={{ width: half, marginBottom: 10 }}>
          <Text style={s.h3}>Median weekly household income</Text>
          <Text style={s.note}>Census years, in each year's dollars (not adjusted for inflation).</Text>
          <Legend items={incS.filter((x) => x.pts.length).map((x) => ({ name: x.name, color: x.color, dash: !!x.dash }))} />
          <LineChart w={half} h={landscape ? 150 : 150} series={incS.filter((x) => x.pts.length)} xTicks={[2011, 2016, 2021]} format="dollars" />
        </View>
      </View>
      <Text style={s.h3}>Key measures</Text>
      <IndTable ctx={ctx} ids={GROUPS.flatMap((g) => g.rows.map((r) => r.id))} />
      <Text style={s.src}>Sources: ABS Census 2011-2021 (Time Series Profile, General Community Profile, Working Population Profile); ABS estimated resident population; QGSO population projections, 2025 edition.</Text>
    </>
  );
}

function Topic({ ctx, charts, ids, source }: { ctx: Ctx; charts: { title: string; note?: string; el: (w: number) => ReactNode }[]; ids: string[]; source: string }) {
  const { W, landscape, area, cmp } = ctx;
  const cols = landscape ? 3 : 2;
  const cw = (W - 64 - (cols - 1) * 14) / cols;
  return (
    <>
      <Legend items={[{ name: area.name, color: C.sel, box: true }, ...(cmp ? [{ name: cmp.name, color: C.cmp, box: true }] : [])]} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
        {charts.map((c) => (
          <View key={c.title} style={{ width: cw, marginBottom: 6 }} wrap={false}>
            <Text style={s.h3}>{c.title}</Text>
            {c.note && <Text style={s.note}>{c.note}</Text>}
            {c.el(cw)}
          </View>
        ))}
      </View>
      <Text style={[s.h3, { marginTop: 6 }]}>Indicators</Text>
      <IndTable ctx={ctx} ids={ids} />
      <Text style={s.src}>Source: {source}</Text>
    </>
  );
}

/** Daily travel from TMR's Household Travel Survey: after the Census transport figures (flowing onto a second page if need be), its limits first. */
function DailyTravel({ ctx }: { ctx: Ctx }) {
  const { site, area, cmp, W, landscape } = ctx;
  const ind = site.indicator.get("daily_trips");
  if (!ind) return null;
  const y = ind.years[0], period = ind.period ?? String(y);
  const ids = site.meta.indicators.filter((i) => i.type === "survey" && !i.hidden).map((i) => i.id);
  const has = (bd: string, id: string) => site.counts(bd, id, y).some((c) => c.value !== null);
  // Too few households for a breakdown here: chart the nearest area that has one, and say so
  const stand = has("daily_mode", area.id) ? area : site.area.get(references(site, area).find((r) => has("daily_mode", r)) ?? "");
  const bctx: Ctx = { ...ctx, area: stand ?? area, cmp: cmp && has("daily_mode", cmp.id) ? cmp : null };
  const standNote = stand && stand.id !== area.id ? `Too few households in ${area.name} took part for these charts: they show ${stand.name}.` : undefined;
  const anyRough = ids.some((i) => [area, cmp, ...references(site, area).map((r) => site.area.get(r))].some((a) => a && rough(site.indicator.get(i)!, a.id, y)));
  const cols = landscape ? 3 : 2;
  const cw = (W - 64 - (cols - 1) * 14) / cols;
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={[s.h3, { fontSize: 14 }]}>Daily travel, {period}</Text>
      <Text style={s.note}>Every trip residents made on an average day, for any purpose and at any age, from TMR's Queensland Household Travel Survey: a sample of about 11,000 households, pooled over {period}. It counts all trips, so it isn't comparable with the Census's travel to work above.</Text>
      <WarnBox items={[
        surveyGap(site, area, site.value("daily_trips", area.id, y) !== null),
        cmp && site.value("daily_trips", cmp.id, y) === null && surveyGap(site, cmp, false),
        "These are survey estimates, not counts. Small areas rest on few households: rough figures are marked *, and the least reliable aren't shown.",
        "TMR didn't sample Lockyer Valley, Somerset, Boonah or Toowoomba, so the South East Queensland and Greater Brisbane figures cover only their sampled parts (about 94% and 98% of residents), and there's no Queensland figure.",
      ]} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
        {[["daily_mode", `How residents travel, all trips, ${period}`], ["daily_purpose", `Why residents travel, ${period}`]].map(([bd, title]) => (
          <View key={bd} style={{ width: cw, marginBottom: 6 }} wrap={false}>
            <Text style={s.h3}>{title}</Text>
            {standNote && <Text style={[s.note, { color: WARN.ink }]}>{standNote}</Text>}
            <HBars ctx={bctx} bd={bd} year={y} w={cw} />
          </View>
        ))}
      </View>
      <Text style={[s.h3, { marginTop: 6 }]}>Daily travel indicators</Text>
      <IndTable ctx={ctx} ids={ids} years={false} />
      {anyRough && <Text style={[s.note, { color: WARN.ink, marginTop: 3 }]}>{ROUGH_NOTE}</Text>}
      <Text style={s.src}>Source: Queensland Department of Transport and Main Roads, Queensland Household Travel Survey {period} (pooled South East Queensland unit records, CC BY 4.0); estimates calculated by SEQ Regional Profiles, with uncertainty from a household bootstrap.</Text>
    </View>
  );
}

function Within({ ctx }: { ctx: Ctx }) {
  const { site, area } = ctx;
  const rows = children(site, area).sort((a, b) => (site.value("population", b.id, 2021) ?? 0) - (site.value("population", a.id, 2021) ?? 0));
  const latest = Math.max(...site.indicator.get("erp")!.years);
  const cols: [string, string, number][] = [["population", "Census 2021", 2021], ["erp", `Pop. ${latest}`, latest], ["erp_growth", "Growth a yr", latest], ["median_age", "Median age", 2021], ["median_household_income", "Hhld income", 2021], ["renting_share", "Renting", 2021], ["jobs", "Jobs here", 2021]];
  if (!rows.length) return <Text style={s.note}>{area.name} has no smaller areas in this profile.</Text>;
  return (
    <View>
      <View style={{ flexDirection: "row", borderBottomWidth: 0.8, borderBottomColor: C.border }} fixed>
        <Text style={[s.th, { width: "30%" }]}>{childLabel(area)}</Text>
        {cols.map(([, l]) => <Text key={l} style={[s.th, { flex: 1, textAlign: "right" }]}>{l}</Text>)}
      </View>
      {rows.map((a) => (
        <View key={a.id} style={{ flexDirection: "row", borderBottomWidth: 0.4, borderBottomColor: C.grid }} wrap={false}>
          <Text style={[s.td, { width: "30%" }]}>{a.name}</Text>
          {cols.map(([id, l, y]) => <Text key={l} style={[s.td, { flex: 1, textAlign: "right" }]}>{fmtInd(site.indicator.get(id)!, site.value(id, a.id, y))}</Text>)}
        </View>
      ))}
    </View>
  );
}

function AllIndicators({ ctx }: { ctx: Ctx }) {
  const { site, area } = ctx;
  const topics: [string, string][] = [["people", "People"], ["households", "Households"], ["housing", "Housing"], ["income", "Income and advantage"], ["work", "Jobs and education"], ["commute", "Transport"]];
  return (
    <>
      {topics.map(([t, label]) => (
        <View key={t} style={{ marginBottom: 8 }}>
          <Text style={s.h3}>{label}</Text>
          <IndTable ctx={ctx} ids={site.meta.indicators.filter((i) => i.screen === t && !i.hidden).map((i) => i.id)} years />
        </View>
      ))}
      <Text style={s.src}>Five-year change for {area.name}, where both years exist, is on the live profile's Indicators tab. {ROUGH_NOTE}</Text>
    </>
  );
}

export async function buildReport({ site, area, cmp, sections, orientation, url }: { site: Site; area: Area; cmp: Area | null; sections: string[]; orientation: "portrait" | "landscape"; url: string }): Promise<Blob> {
  const landscape = orientation === "landscape";
  const W = landscape ? 842 : 595;
  const ctx: Ctx = { site, area, cmp, W, landscape };
  const plate = await areaPlate(area, cmp, 640, 300).catch(() => null);
  const y = 2021;
  const pages: Record<string, ReactNode> = {
    glance: <Shell key="g" ctx={ctx} title="At a glance" landscape={landscape}><Glance ctx={ctx} /></Shell>,
    people: <Shell key="p" ctx={ctx} title="People" landscape={landscape}><Topic ctx={ctx} source="ABS 2021 Census, General Community Profile; Time Series Profile for 2011 and 2016." charts={[
      { title: "Age and sex, 2021", note: "Share of all residents.", el: (w) => <PyramidPdf ctx={ctx} year={y} w={w} /> },
      { title: "Household type, 2021", el: (w) => <HBars ctx={ctx} bd="household_type" year={y} w={w} /> },
      { title: "People in the household, 2021", el: (w) => <HBars ctx={ctx} bd="household_size" year={y} w={w} /> },
    ]} ids={["population", "erp", "median_age", "children_share", "seniors_share", "born_overseas_share", "other_language_share", "indigenous_share", "households", "household_size", "lone_person_share"]} /></Shell>,
    housing: <Shell key="h" ctx={ctx} title="Housing" landscape={landscape}><Topic ctx={ctx} source="ABS 2021 Census, General Community Profile; Time Series Profile for 2011 and 2016 (TableBuilder for dwellings and unoccupied dwellings)." charts={[
      { title: "Type of dwelling, 2021", note: "Occupied private dwellings.", el: (w) => <HBars ctx={ctx} bd="dwelling_type" year={y} w={w} /> },
      { title: "Tenure, 2021", el: (w) => <HBars ctx={ctx} bd="tenure" year={y} w={w} /> },
      { title: "Bedrooms, 2021", el: (w) => <HBars ctx={ctx} bd="bedrooms" year={y} w={w} /> },
    ]} ids={["dwellings", "unoccupied_share", "separate_house_share", "townhouse_share", "apartment_share", "renting_share", "mortgage_share", "owned_outright_share", "social_housing_share", "median_rent", "median_mortgage", "rent_to_income"]} /></Shell>,
    economy: <Shell key="e" ctx={ctx} title="Economy" landscape={landscape}><Topic ctx={ctx} source="ABS 2021 Census: General Community Profile (residents) and Working Population Profile (jobs located here); 2011 and 2016 from the Time Series Profile and TableBuilder; ABS SEIFA 2021." charts={[
      { title: "Jobs located here, by industry", note: "Largest 10 industries, people counted where they work.", el: (w) => <HBars ctx={ctx} bd="jobs_industry" year={y} w={w} sort top={10} /> },
      { title: "Employed residents, by occupation", el: (w) => <HBars ctx={ctx} bd="resident_occupation" year={y} w={w} sort /> },
      { title: "Weekly household income, 2021", el: (w) => <HBars ctx={ctx} bd="household_income" year={y} w={w} /> },
    ]} ids={["jobs", "employed", "jobs_per_worker", "unemployment_rate", "participation_rate", "bachelor_share", "vocational_share", "median_household_income", "median_personal_income", "low_income_household_share", "irsd_score", "irsd_decile"]} /></Shell>,
    transport: <Shell key="a" ctx={ctx} title="Transport" landscape={landscape}><Topic ctx={ctx} source="ABS 2021 Census, General Community Profile (Census day 10 August 2021, during COVID-19 restrictions in parts of Australia); 2011 and 2016 from TableBuilder." charts={[
      { title: "How employed residents got to work, 2021", el: (w) => <HBars ctx={ctx} bd="commute_mode" year={y} w={w} /> },
      { title: "Cars per household, 2021", el: (w) => <HBars ctx={ctx} bd="vehicles" year={y} w={w} /> },
    ]} ids={["car_driver_share", "public_transport_share", "active_share", "worked_home_share", "no_car_share"]} /><DailyTravel ctx={ctx} /></Shell>,
    within: <Shell key="w" ctx={ctx} title={`Areas within ${area.name}`} landscape={landscape}><Within ctx={ctx} /></Shell>,
    indicators: <Shell key="i" ctx={ctx} title="Every indicator" landscape={landscape}><AllIndicators ctx={ctx} /></Shell>,
  };
  const doc = (
    <Document title={`${area.name} regional profile`} author="SEQ Regional Profiles" subject="Open-data regional profile, South East Queensland">
      <Cover ctx={ctx} plate={plate} url={url} />
      {sections.map((id) => pages[id])}
    </Document>
  );
  return pdf(doc).toBlob();
}

