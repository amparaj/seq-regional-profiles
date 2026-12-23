// The map: any indicator, or two at once, by sub-region, council, SA2 or suburb. One indicator is shaded yellow to green in five
// equal groups. Two are each split into thirds and crossed into a 3×3 grid: maroon rises with the first, teal with the second.
// Two overlays can go on top: QGSO projected growth as dots (one per 250 extra residents, scattered within each SA2's part of the
// ShapingSEQ Urban Footprint, so they sit where the growth is planned) and the ShapingSEQ 2023 regional activity centres.
// A transparency slider fades the area colours. The selected area is outlined in maroon, the compared one in dashed teal, and the legend marks where
// both sit. Hover for the value; click to choose an area, Shift-click to compare with it. Loaded lazily (MapLibre is big).

import maplibregl, { type ExpressionSpecification, type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { color } from "../colors";
import { covers, geoFileUrl, geoUrl, TYPE_LABEL, type Indicator } from "../data";
import { fmtInd, tick } from "../format";
import { loadGeo, type FC } from "../geo";
import { useApp, yearFor } from "../state";
import { useTheme } from "../theme";
import { Seg, Warn } from "../components/ui";
import { caution } from "../components/charts";

type Level = "subregion" | "lga" | "sa2" | "sal";
const LEVELS: { value: Level; label: string }[] = [
  { value: "subregion", label: "Sub-regions" }, { value: "lga", label: "Councils" }, { value: "sa2", label: "SA2s" }, { value: "sal", label: "Suburbs" },
];
const STYLE = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const TOPIC: Record<string, string> = { people: "People", households: "Households", housing: "Housing", income: "Income and advantage", work: "Jobs and education", commute: "Transport" };

// 3×3 two-variable scheme (after Joshua Stevens), [third of the second indicator][third of the first]: maroon along the first
// indicator, teal along the second, dark where both are high. The area fills stay light in dark mode too, so one set serves both.
const BIV = [["#e8e8e8", "#e4acac", "#c85a5a"], ["#b0d5df", "#ad9ea5", "#985356"], ["#64acbe", "#627f8c", "#574249"]];
const INK = "#23151a";                       // overlay marks: dark on the light fills in both themes
const GROW_BASE = 2021;                      // QGSO's base year
const GROW_YEARS = [2031, 2036, 2041, 2046];
const FILL_OPACITY = 0.82;
const TIER: Record<string, string> = {
  capital: "Capital city centre", principal: "Principal regional activity centre", major: "Major regional activity centre",
  rural_principal: "Principal rural activity centre", rural_major: "Major rural activity centre",
};

/** The k-1 cut points that split the values into k equal-sized groups ([] when there are fewer values than groups). */
function breaks(values: number[], k: number): number[] {
  const v = [...values].sort((a, b) => a - b);
  if (v.length < k) return [];
  return Array.from({ length: k - 1 }, (_, i) => v[Math.floor(((i + 1) / k) * (v.length - 1))]);
}
const classOf = (v: number | null, cuts: number[], mid: number) => (v === null ? -1 : cuts.length ? cuts.filter((c) => v > c).length : mid);
const pct = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
/** A diamond marker (28 px drawn at pixel ratio 2, so 14 px on screen). */
function diamond(fill: string, stroke: string): ImageData {
  const n = 28, c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  g.beginPath(); g.moveTo(n / 2, 2); g.lineTo(n - 2, n / 2); g.lineTo(n / 2, n - 2); g.lineTo(2, n / 2); g.closePath();
  g.fillStyle = fill; g.fill(); g.lineWidth = 3.5; g.strokeStyle = stroke; g.lineJoin = "round"; g.stroke();
  return g.getImageData(0, 0, n, n);
}
interface Dots { dot: number; base: number; sa2: Record<string, number[]> }

interface Tip { x: number; y: number; id: string | null; centre: { name: string; tier: string } | null }

export default function MapTab() {
  const { site, area, cmp, params, go } = useApp();
  const { dark } = useTheme();
  const ind = site.indicator.get(params.get("ind") ?? "") ?? site.indicator.get("median_household_income")!;
  const lvlParam = params.get("lvl") as Level | null;
  const level: Level = lvlParam && LEVELS.some((l) => l.value === lvlParam) ? lvlParam : "lga";
  const y = yearFor(ind.years, Number(params.get("y")) || Math.max(...ind.years.filter((x) => x <= 2025)));
  const ind2: Indicator | null = (() => { const i = site.indicator.get(params.get("and") ?? ""); return i && i.id !== ind.id ? i : null; })();
  const y2 = ind2 ? yearFor(ind2.years.filter((x) => x <= 2025), y) : y;
  // survey indicators are labelled with their period (2023–26), not the year they're stored under
  const yl = ind.period ?? String(y);
  const y2l = ind2?.period ?? String(y2);
  const growParam = Number(params.get("grow"));
  const growYear = GROW_YEARS.includes(growParam) ? growParam : null;
  const growOn = growYear !== null;
  const centresOn = params.get("centres") === "1";

  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(0);
  const [geo, setGeo] = useState<FC | null>(null);
  const [centres, setCentres] = useState<object | null>(null);
  const [dots, setDots] = useState<Dots | null>(null);
  const [fade, setFade] = useState(0);   // transparency of the area colours, 0-100
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    let live = true;
    loadGeo(level === "subregion" ? "custom" : level).then((fc) => {
      if (!live) return;
      setGeo(level === "subregion" ? { ...fc, features: fc.features.filter((f) => f.properties.id.startsWith("subregion:")) } : fc);
    });
    return () => { live = false; };
  }, [level]);

  useEffect(() => setTip(null), [level]);
  useEffect(() => {
    if (growOn && !dots) fetch(geoFileUrl("growth_dots.json")).then((r) => r.json()).then(setDots);
  }, [growOn, dots]);
  useEffect(() => {
    if (centresOn && !centres) fetch(geoUrl("centres")).then((r) => r.json()).then(setCentres);
  }, [centresOn, centres]);

  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: dark ? STYLE.dark : STYLE.light, bounds: [[151.75, -28.3], [153.6, -26.15]], fitBoundsOptions: { padding: 20 }, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      const empty = { type: "FeatureCollection" as const, features: [] };
      m.addSource("areas", { type: "geojson", data: empty, promoteId: "id" });
      m.addSource("region", { type: "geojson", data: empty });
      m.addSource("pick", { type: "geojson", data: empty });
      m.addSource("growth", { type: "geojson", data: empty });
      m.addSource("centres", { type: "geojson", data: empty });
      const firstSymbol = m.getStyle().layers.find((l) => l.type === "symbol")?.id;
      m.addLayer({ id: "fill", type: "fill", source: "areas", paint: { "fill-color": ["get", "c"], "fill-opacity": FILL_OPACITY } }, firstSymbol);
      m.addLayer({ id: "edge", type: "line", source: "areas", paint: { "line-color": dark ? "#1d1215" : "#ffffff", "line-width": 0.5, "line-opacity": 0.8 } }, firstSymbol);
      m.addLayer({ id: "region-edge", type: "line", source: "region", paint: { "line-color": color.text, "line-width": 1.2, "line-opacity": 0.6 } });
      m.addLayer({ id: "hover", type: "line", source: "areas", paint: { "line-color": color.text, "line-width": 1.6 }, filter: ["==", ["get", "id"], ""] });
      m.addLayer({ id: "cmp", type: "line", source: "pick", paint: { "line-color": color.cmp, "line-width": 3, "line-dasharray": [2, 1.2] }, filter: ["==", ["get", "role"], "cmp"] });
      m.addLayer({ id: "sel-halo", type: "line", source: "pick", paint: { "line-color": dark ? "#1d1215" : "#ffffff", "line-width": 6 }, filter: ["==", ["get", "role"], "sel"] });
      m.addLayer({ id: "sel", type: "line", source: "pick", paint: { "line-color": color.sel, "line-width": 3.2 }, filter: ["==", ["get", "role"], "sel"] });
      // projected growth: small dots that grow a little as you zoom in, with a white rim once they spread apart
      m.addLayer({ id: "grow", type: "circle", source: "growth", paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 1.3, 10, 2.2, 13, 3.4], "circle-color": INK, "circle-opacity": 0.78,
        "circle-stroke-color": "#ffffff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 8, 0, 11, 0.6],
      } });
      // ShapingSEQ centres as diamonds, so they never read as growth dots: filled for the capital city and principal centres,
      // open for major ones, rural centres a size smaller
      const filled: ExpressionSpecification = ["in", ["get", "tier"], ["literal", ["capital", "principal", "rural_principal"]]];
      m.addImage("ctr-filled", diamond(INK, "#ffffff"), { pixelRatio: 2 });
      m.addImage("ctr-open", diamond("#ffffff", INK), { pixelRatio: 2 });
      m.addLayer({ id: "ctr-dot", type: "symbol", source: "centres", layout: {
        visibility: "none", "icon-image": ["case", filled, "ctr-filled", "ctr-open"], "icon-allow-overlap": true, "icon-ignore-placement": true,
        "icon-size": ["match", ["get", "tier"], "capital", 1.25, "principal", 1, "major", 0.85, "rural_principal", 0.85, 0.7],
        "symbol-sort-key": ["match", ["get", "tier"], "capital", 0, "principal", 1, 2],
      } });
      const label = (id: string, filter: ExpressionSpecification, size: number, minzoom = 0) => m.addLayer({
        id, type: "symbol", source: "centres", minzoom, filter, layout: {
          visibility: "none", "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": size,
          "text-anchor": "left", "text-offset": [0.75, 0], "text-optional": true, "text-max-width": 9,
        }, paint: { "text-color": dark ? "#f1e8ea" : INK, "text-halo-color": dark ? "#1d1215" : "#ffffff", "text-halo-width": 1.6 },
      });
      label("ctr-lab", filled, 12);
      label("ctr-lab-minor", ["!", filled], 11, 9.4);
      setReady((r) => r + 1);
    });
    const at = (e: MapMouseEvent) => {
      if (!m.getLayer("fill")) return { id: undefined, centre: undefined };
      const { x, y } = e.point;
      const c = m.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]], { layers: ["ctr-dot"] })[0]?.properties;
      const id = m.queryRenderedFeatures(e.point, { layers: ["fill"] })[0]?.properties?.id as string | undefined;
      return { id, centre: c ? { name: c.name as string, tier: c.tier as string } : undefined };
    };
    m.on("mousemove", (e: MapMouseEvent) => {
      const { id, centre } = at(e);
      m.getCanvas().style.cursor = id ? "pointer" : "";
      if (m.getLayer("hover")) m.setFilter("hover", ["==", ["get", "id"], id ?? ""]);
      setTip(id || centre ? { x: e.point.x, y: e.point.y, id: id ?? null, centre: centre ?? null } : null);
    });
    m.on("mouseout", () => { setTip(null); if (m.getLayer("hover")) m.setFilter("hover", ["==", ["get", "id"], ""]); });
    m.on("click", (e) => {
      const { id } = at(e);
      if (!id) return;
      if (e.originalEvent.shiftKey) goRef.current({ set: { vs: id } }); else goRef.current({ area: id });
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, [dark]);

  const ids = useMemo(() => (geo?.features ?? []).map((f) => f.properties.id), [geo]);
  const values = useMemo(() => new Map(ids.map((id) => [id, site.value(ind.id, id, y)])), [ids, site, ind, y]);
  const values2 = useMemo(() => new Map(ids.map((id) => [id, ind2 ? site.value(ind2.id, id, y2) : null])), [ids, site, ind2, y2]);
  const shown = useMemo(() => [...values.values()].filter((v): v is number => v !== null), [values]);
  const shown2 = useMemo(() => [...values2.values()].filter((v): v is number => v !== null), [values2]);
  const cuts = useMemo(() => breaks(shown, ind2 ? 3 : 5), [shown, ind2]);
  const cuts2 = useMemo(() => (ind2 ? breaks(shown2, 3) : []), [shown2, ind2]);
  const ramp = useMemo(() => color.ramp, [dark]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** [first third, second third] for an area in the two-variable map, or null. */
  const cell = (v: number | null, v2: number | null): [number, number] | null => {
    const kx = classOf(v, cuts, 1), ky = classOf(v2, cuts2, 1);
    return kx < 0 || ky < 0 ? null : [kx, ky];
  };

  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !geo) return;
    const nodata = color.nodata;
    const fill = (id: string) => {
      const v = values.get(id) ?? null;
      if (ind2) { const c = cell(v, values2.get(id) ?? null); return c ? BIV[c[1]][c[0]] : nodata; }
      const k = classOf(v, cuts, 2);
      return k < 0 ? nodata : ramp[k];
    };
    (m.getSource("areas") as GeoJSONSource).setData({ type: "FeatureCollection", features: geo.features.map((f) => (
      { ...f, properties: { id: f.properties.id, c: fill(f.properties.id) } })) } as never);
    loadGeo("custom").then((c) => (m.getSource("region") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: c.features.filter((f) => f.properties.id === site.regionId) } as never));
  }, [ready, geo, values, values2, cuts, cuts2, ind2, ramp, site]);   // eslint-disable-line react-hooks/exhaustive-deps

  // projected growth: for each SA2, the first (gain / dot) of its pre-placed dots
  const growDots = useMemo(() => {
    if (!growOn || !dots) return null;
    const pts: [number, number][] = [];
    for (const [id, xy] of Object.entries(dots.sa2)) {
      const b = site.value("proj_pop", id, dots.base), e = site.value("proj_pop", id, growYear!);
      const n = b !== null && e !== null ? Math.min(xy.length / 2, Math.floor((e - b) / dots.dot)) : 0;
      for (let k = 0; k < n; k++) pts.push([xy[2 * k], xy[2 * k + 1]]);
    }
    return pts;
  }, [growOn, dots, site, growYear]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("growth") as GeoJSONSource).setData({ type: "FeatureCollection", features: (growDots ?? []).map((c) => (
      { type: "Feature", geometry: { type: "Point", coordinates: c }, properties: {} })) } as never);
  }, [ready, growDots]);

  useEffect(() => {
    const m = map.current;
    if (m && ready) m.setPaintProperty("fill", "fill-opacity", FILL_OPACITY * (1 - fade / 100));
  }, [ready, fade]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    if (centres) (m.getSource("centres") as GeoJSONSource).setData(centres as never);
    for (const l of ["ctr-dot", "ctr-lab", "ctr-lab-minor"]) m.setLayoutProperty(l, "visibility", centresOn ? "visible" : "none");
  }, [ready, centres, centresOn]);

  // the selected and compared outlines, from whichever layer holds them
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const want = [{ a: area, role: "sel" }, ...(cmp ? [{ a: cmp, role: "cmp" }] : [])];
    Promise.all(want.map(async ({ a, role }) => {
      const kind = a.type === "region" || a.type === "subregion" ? "custom" : a.type === "lga" || a.type === "sa2" || a.type === "sal" ? a.type : null;
      if (!kind) return null;
      const f = (await loadGeo(kind)).features.find((x) => x.properties.id === a.id);
      return f ? { ...f, properties: { id: a.id, role } } : null;
    })).then((fs) => (m.getSource("pick") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: fs.filter(Boolean) } as never));
  }, [ready, area, cmp]);

  const groups = Object.keys(TOPIC);
  const options = (skip?: string) => groups.map((g) => (
    <optgroup key={g} label={TOPIC[g]}>
      {site.meta.indicators.filter((i) => i.screen === g && !i.hidden && i.id !== "proj_pop" && i.id !== skip).map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
    </optgroup>
  ));
  const pos = (v: number | null) => {
    if (v === null || !cuts.length) return null;
    const all = [...shown].sort((a, b) => a - b);
    const k = cuts.filter((c) => v > c).length, lo = k === 0 ? all[0] : cuts[k - 1], hi = k === 4 ? all.at(-1)! : cuts[k];
    return (k + (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5)) * 48;
  };
  const selV = site.value(ind.id, area.id, y), cmpV = cmp ? site.value(ind.id, cmp.id, y) : null;
  const selV2 = ind2 ? site.value(ind2.id, area.id, y2) : null, cmpV2 = ind2 && cmp ? site.value(ind2.id, cmp.id, y2) : null;
  const selCell = ind2 ? cell(selV, selV2) : null, cmpCell = ind2 && cmp ? cell(cmpV, cmpV2) : null;
  const tipArea = tip?.id ? site.area.get(tip.id) : undefined;
  const tipGrow = (() => {
    if (!growOn || !tip?.id) return null;
    const b = site.value("proj_pop", tip.id, GROW_BASE), e = site.value("proj_pop", tip.id, growYear!);
    return b !== null && e !== null && b > 0 ? { g: e - b, rate: (e - b) / b } : null;
  })();
  const lvlName = LEVELS.find((l) => l.value === level)?.label.toLowerCase();
  const bivReady = ind2 && cuts.length > 0 && cuts2.length > 0;
  const who = (v: number | null, v2: number | null) => (ind2 ? `${fmtInd(ind, v)} and ${fmtInd(ind2, v2)}` : fmtInd(ind, v));

  return (
    <div className="tab">
      <section className="pn" aria-label="Map">
        <div className="toolbar">
          <label>Show
            <select value={ind.id} onChange={(e) => go({ set: { ind: e.target.value, y: null, and: e.target.value === ind2?.id ? null : ind2?.id ?? null } })}>{options()}</select>
          </label>
          <label>and
            <select value={ind2?.id ?? ""} onChange={(e) => go({ set: { and: e.target.value || null } })}>
              <option value="">Nothing else</option>
              {options(ind.id)}
            </select>
          </label>
          <Seg label="Areas" options={LEVELS} value={level} onChange={(v) => go({ set: { lvl: v } })} />
          {ind.years.length > 1 && ind.years.length <= 4 && <Seg label="Year" options={ind.years.map((v) => ({ value: v, label: String(v) }))} value={y} onChange={(v) => go({ set: { y: String(v) } })} />}
          {ind.years.length > 4 && (
            <label>Year<select value={y} onChange={(e) => go({ set: { y: e.target.value } })}>{[...ind.years].filter((v) => v <= 2025).reverse().map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
          )}
          <button className="tgl" aria-pressed={growOn}
            onClick={() => go({ set: { grow: growOn ? null : String(growYear ?? 2046) } })}>
            <span className="tgl-sw" aria-hidden="true" />Projected growth
          </button>
          {growOn && <Seg label="Projected to" options={GROW_YEARS.map((v) => ({ value: v, label: String(v) }))} value={growYear!} onChange={(v) => go({ set: { grow: String(v) } })} />}
          <button className="tgl" aria-pressed={centresOn} onClick={() => go({ set: { centres: centresOn ? null : "1" } })}>
            <span className="tgl-sw" aria-hidden="true" />ShapingSEQ centres
          </button>
        </div>
        <div className="map-wrap">
          <div ref={box} className="map" role="region" aria-label={`Map of ${ind.label}, ${yl}${ind2 ? ` and ${ind2.label}, ${y2l}` : ""}`} />
          {(cuts.length > 0 || growOn || centresOn) && (
            <div className="map-legend">
              {!ind2 && cuts.length > 0 && (
                <div className="lg-sec">
                  <div className="ttl">{ind.label}, {yl}</div>
                  <div className="ramp">
                    {ramp.map((c) => <span key={c} style={{ background: c }} />)}
                    {pos(cmpV) !== null && <i className="mk cmp" style={{ left: pos(cmpV)! }} title={cmp?.name} />}
                    {pos(selV) !== null && <i className="mk sel" style={{ left: pos(selV)! }} title={area.name} />}
                  </div>
                  <div className="ticks">{cuts.map((c) => <span key={c}>{tick(c, ind.format)}</span>)}<span /></div>
                </div>
              )}
              {bivReady && (
                <div className="lg-sec biv">
                  <div className="biv-ylab">↑ {ind2.label}{y2l !== yl ? `, ${y2l}` : ""}</div>
                  <div className="biv-yticks">{[...cuts2].reverse().map((c, i) => <span key={i} style={{ top: (i + 1) * 28 - 1 }}>{tick(c, ind2.format)}</span>)}</div>
                  <div className="biv-grid">
                    {[2, 1, 0].flatMap((ky) => [0, 1, 2].map((kx) => {
                      const s = selCell?.[0] === kx && selCell[1] === ky, c = cmpCell?.[0] === kx && cmpCell[1] === ky;
                      return (
                        <span key={`${kx}${ky}`} style={{ background: BIV[ky][kx] }}>
                          {c && <i className={`mk2 cmp${s ? " pair" : ""}`} title={cmp?.name} />}
                          {s && <i className={`mk2 sel${c ? " pair" : ""}`} title={area.name} />}
                        </span>
                      );
                    }))}
                  </div>
                  <div className="biv-xticks">{cuts.map((c, i) => <span key={i} style={{ left: (i + 1) * 42 - 1 }}>{tick(c, ind.format)}</span>)}</div>
                  <div className="biv-xlab">{ind.label}, {yl} →</div>
                </div>
              )}
              {(cuts.length > 0) && (
                <div className="who">
                  <span><i className="dot sel" /> {area.name} {who(selV, selV2)}</span>
                  {cmp && <span><i className="dot cmp" /> {cmp.name} {who(cmpV, cmpV2)}</span>}
                </div>
              )}
              {cuts.length > 0 && (
                <label className="fade">
                  <span>Transparency</span>
                  <input type="range" min={0} max={100} step={5} value={fade} onChange={(e) => setFade(Number(e.target.value))} aria-valuetext={`${fade}%`} />
                  <b>{fade}%</b>
                </label>
              )}
              {growOn && (
                <div className="lg-sec">
                  <div className="ttl">Projected growth, {GROW_BASE}–{growYear}</div>
                  <div className="grow-key">
                    <span><i className="gdot" />1 dot = {dots?.dot ?? 250} new residents</span>
                    <small>Placed at random within each SA2's ShapingSEQ Urban Footprint</small>
                  </div>
                </div>
              )}
              {centresOn && (
                <div className="lg-sec">
                  <div className="ttl">ShapingSEQ activity centres</div>
                  <div className="ctr-key">
                    <span><i className="c-pri" />Capital or principal</span>
                    <span><i className="c-maj" />Major</span>
                  </div>
                </div>
              )}
            </div>
          )}
          {tip && (tipArea || tip.centre) && (
            <div className="map-tip" style={{ left: Math.min(tip.x + 14, (box.current?.clientWidth ?? 400) - 220), top: tip.y + 14 }}>
              {tip.centre && <div className="tip-ctr"><strong>{tip.centre.name}</strong><small>{TIER[tip.centre.tier] ?? "Activity centre"}, ShapingSEQ 2023</small></div>}
              {tipArea && <>
                <strong>{tipArea.name}</strong><small>{covers(site, tipArea) ?? TYPE_LABEL[tipArea.type]}</small>
                <div className="big">{fmtInd(ind, values.get(tip.id!) ?? null)}</div>
                {caution(ind, tip.id!, y) && <small className="tip-warn">⚠ Use with caution: small survey sample</small>}
                {ind2 && <div className="tip-2"><small>{ind2.label}{y2l !== yl ? `, ${y2l}` : ""}</small><b>{fmtInd(ind2, values2.get(tip.id!) ?? null)}</b></div>}
                {ind2 && caution(ind2, tip.id!, y2) && <small className="tip-warn">⚠ {ind2.label}: use with caution (small survey sample)</small>}
                {tipGrow && <div className="tip-2"><small>Projected {GROW_BASE}–{growYear}</small><b>{tipGrow.g >= 0 ? "+" : "−"}{Math.abs(tipGrow.g).toLocaleString("en-AU")} ({pct(tipGrow.rate)})</b></div>}
                <small>Click to open<i className="sep" aria-hidden="true" />Shift-click to compare</small>
              </>}
            </div>
          )}
        </div>
        {(ind.type === "survey" || ind2?.type === "survey") && <Warn>Household Travel Survey figures ({(ind.type === "survey" ? ind : ind2)!.period}) are estimates from a sample. Blank areas weren't sampled (Lockyer Valley, Somerset, Boonah, Toowoomba) or had too few surveyed households; hover an area to see if its figure should be used with caution.</Warn>}
        {geo && shown.length === 0 && <p className="pn-note" style={{ marginTop: 8 }}>No {lvlName} figures for {ind.label.toLowerCase()} in {y}. Suburbs have 2021 Census and SEIFA figures only; population estimates, projections and jobs start at SA2.</p>}
        {geo && ind2 && shown.length > 0 && shown2.length === 0 && <p className="pn-note" style={{ marginTop: 8 }}>No {lvlName} figures for {ind2.label.toLowerCase()} in {y2}, so the map can't cross the two. Suburbs have 2021 Census and SEIFA figures only.</p>}
        <p className="src">
          {ind2
            ? `Each indicator is split into thirds over the areas shown and the two are crossed: redder means a higher ${ind.label.toLowerCase()}, bluer a higher ${ind2.label.toLowerCase()}, and dark where both are high. `
            : "Colours split the areas shown into five equal-sized groups. "}
          {ind.note ?? ""}{ind2?.note ? ` ${ind2.note}` : ""}
          {growOn && ` Dots: QGSO 2025 medium-series projections, ${GROW_BASE} to ${growYear}, by SA2. Each dot is ${dots?.dot ?? 250} extra residents, placed at random within the part of its SA2 that is in the ShapingSEQ 2023 Urban Footprint (or anywhere in the SA2 if almost none of it is), so a dot shows the SA2's growth, not a site. SA2s projected to shrink have no dots.`}
          {centresOn && " Centres: ShapingSEQ 2023 Table 7, each placed at its core (a station, town centre or main shopping centre), as the plan has yet to draw their boundaries."}
          {" "}Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors.
        </p>
      </section>
    </div>
  );
}
