// The map: any indicator by sub-region, council, SA2 or suburb, shaded yellow to green in five equal groups. The selected area is
// outlined in maroon, the compared one in dashed teal, and the legend marks where both sit. Hover for the value; click to choose an
// area, Shift-click to compare with it. Loaded lazily (MapLibre is big).

import maplibregl, { type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { color } from "../colors";
import { covers, TYPE_LABEL } from "../data";
import { fmtInd, tick } from "../format";
import { loadGeo, type FC } from "../geo";
import { useApp, yearFor } from "../state";
import { useTheme } from "../theme";
import { Seg } from "../components/ui";

type Level = "subregion" | "lga" | "sa2" | "sal";
const LEVELS: { value: Level; label: string }[] = [
  { value: "subregion", label: "Sub-regions" }, { value: "lga", label: "Councils" }, { value: "sa2", label: "SA2s" }, { value: "sal", label: "Suburbs" },
];
const STYLE = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const TOPIC: Record<string, string> = { people: "People", households: "Households", housing: "Housing", income: "Income and advantage", work: "Jobs and education", commute: "Transport" };

function breaks(values: number[]): number[] {
  const v = [...values].sort((a, b) => a - b);
  if (v.length < 5) return [];
  return [0.2, 0.4, 0.6, 0.8].map((q) => v[Math.floor(q * (v.length - 1))]);
}

export default function MapTab() {
  const { site, area, cmp, params, go } = useApp();
  const { dark } = useTheme();
  const ind = site.indicator.get(params.get("ind") ?? "") ?? site.indicator.get("median_household_income")!;
  const lvlParam = params.get("lvl") as Level | null;
  const level: Level = lvlParam && LEVELS.some((l) => l.value === lvlParam) ? lvlParam : "lga";
  const y = yearFor(ind.years, Number(params.get("y")) || Math.max(...ind.years.filter((x) => x <= 2025)));

  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(0);
  const [geo, setGeo] = useState<FC | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; id: string } | null>(null);

  useEffect(() => {
    let live = true;
    loadGeo(level === "subregion" ? "custom" : level).then((fc) => {
      if (!live) return;
      setGeo(level === "subregion" ? { ...fc, features: fc.features.filter((f) => f.properties.id.startsWith("subregion:")) } : fc);
    });
    return () => { live = false; };
  }, [level]);

  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: dark ? STYLE.dark : STYLE.light, bounds: [[151.75, -28.3], [153.6, -26.15]], fitBoundsOptions: { padding: 20 }, attributionControl: { compact: true } });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("areas", { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" });
      m.addSource("region", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addSource("pick", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      const firstSymbol = m.getStyle().layers.find((l) => l.type === "symbol")?.id;
      m.addLayer({ id: "fill", type: "fill", source: "areas", paint: { "fill-color": ["get", "c"], "fill-opacity": 0.82 } }, firstSymbol);
      m.addLayer({ id: "edge", type: "line", source: "areas", paint: { "line-color": dark ? "#1d1215" : "#ffffff", "line-width": 0.5, "line-opacity": 0.8 } }, firstSymbol);
      m.addLayer({ id: "region-edge", type: "line", source: "region", paint: { "line-color": color.text, "line-width": 1.2, "line-opacity": 0.6 } });
      m.addLayer({ id: "hover", type: "line", source: "areas", paint: { "line-color": color.text, "line-width": 1.6 }, filter: ["==", ["get", "id"], ""] });
      m.addLayer({ id: "cmp", type: "line", source: "pick", paint: { "line-color": color.cmp, "line-width": 3, "line-dasharray": [2, 1.2] }, filter: ["==", ["get", "role"], "cmp"] });
      m.addLayer({ id: "sel-halo", type: "line", source: "pick", paint: { "line-color": dark ? "#1d1215" : "#ffffff", "line-width": 6 }, filter: ["==", ["get", "role"], "sel"] });
      m.addLayer({ id: "sel", type: "line", source: "pick", paint: { "line-color": color.sel, "line-width": 3.2 }, filter: ["==", ["get", "role"], "sel"] });
      setReady((r) => r + 1);
    });
    m.on("mousemove", (e: MapMouseEvent) => {
      const id = m.queryRenderedFeatures(e.point, { layers: ["fill"] })[0]?.properties?.id as string | undefined;
      m.getCanvas().style.cursor = id ? "pointer" : "";
      if (m.getLayer("hover")) m.setFilter("hover", ["==", ["get", "id"], id ?? ""]);
      setTip(id ? { x: e.point.x, y: e.point.y, id } : null);
    });
    m.on("mouseout", () => { setTip(null); if (m.getLayer("hover")) m.setFilter("hover", ["==", ["get", "id"], ""]); });
    m.on("click", (e) => {
      const id = m.queryRenderedFeatures(e.point, { layers: ["fill"] })[0]?.properties?.id as string | undefined;
      if (!id) return;
      if (e.originalEvent.shiftKey) goRef.current({ set: { vs: id } }); else goRef.current({ area: id });
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, [dark]);

  const values = useMemo(() => new Map((geo?.features ?? []).map((f) => [f.properties.id, site.value(ind.id, f.properties.id, y)])), [geo, site, ind, y]);
  const cuts = useMemo(() => breaks([...values.values()].filter((v): v is number => v !== null)), [values]);
  const ramp = useMemo(() => color.ramp, [dark]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !geo) return;
    const nodata = color.nodata;
    const cls = (v: number | null) => (v === null ? -1 : cuts.length ? cuts.filter((c) => v > c).length : 2);
    (m.getSource("areas") as GeoJSONSource).setData({ type: "FeatureCollection", features: geo.features.map((f) => {
      const k = cls(values.get(f.properties.id) ?? null);
      return { ...f, properties: { id: f.properties.id, c: k < 0 ? nodata : ramp[k] } };
    }) } as never);
    loadGeo("custom").then((c) => (m.getSource("region") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: c.features.filter((f) => f.properties.id === site.regionId) } as never));
  }, [ready, geo, values, cuts, ramp, site]);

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
  const shown = [...values.values()].filter((v) => v !== null);
  const pos = (v: number | null) => {
    if (v === null || !cuts.length) return null;
    const all = [...shown].sort((a, b) => (a as number) - (b as number)) as number[];
    const k = cuts.filter((c) => v > c).length, lo = k === 0 ? all[0] : cuts[k - 1], hi = k === 4 ? all.at(-1)! : cuts[k];
    return (k + (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5)) * 48;
  };
  const selV = site.value(ind.id, area.id, y), cmpV = cmp ? site.value(ind.id, cmp.id, y) : null;
  const tipArea = tip ? site.area.get(tip.id) : undefined;

  return (
    <div className="tab">
      <section className="pn" aria-label="Map">
        <div className="toolbar">
          <label>Show
            <select value={ind.id} onChange={(e) => go({ set: { ind: e.target.value, y: null } })}>
              {groups.map((g) => (
                <optgroup key={g} label={TOPIC[g]}>
                  {site.meta.indicators.filter((i) => i.screen === g && !i.hidden && i.id !== "proj_pop").map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <Seg label="Areas" options={LEVELS} value={level} onChange={(v) => go({ set: { lvl: v } })} />
          {ind.years.length > 1 && ind.years.length <= 4 && <Seg label="Year" options={ind.years.map((v) => ({ value: v, label: String(v) }))} value={y} onChange={(v) => go({ set: { y: String(v) } })} />}
          {ind.years.length > 4 && (
            <label>Year<select value={y} onChange={(e) => go({ set: { y: e.target.value } })}>{[...ind.years].filter((v) => v <= 2025).reverse().map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
          )}
        </div>
        <div className="map-wrap">
          <div ref={box} className="map" role="region" aria-label={`Map of ${ind.label}, ${y}`} />
          {cuts.length > 0 && (
            <div className="map-legend">
              <div className="ttl">{ind.label}, {y}</div>
              <div className="ramp">
                {ramp.map((c) => <span key={c} style={{ background: c }} />)}
                {pos(cmpV) !== null && <i className="mk cmp" style={{ left: pos(cmpV)! }} title={cmp?.name} />}
                {pos(selV) !== null && <i className="mk sel" style={{ left: pos(selV)! }} title={area.name} />}
              </div>
              <div className="ticks">{cuts.map((c) => <span key={c}>{tick(c, ind.format)}</span>)}<span /></div>
              <div className="who">
                <span><i className="dot sel" /> {area.name} {fmtInd(ind, selV)}</span>
                {cmp && <span><i className="dot cmp" /> {cmp.name} {fmtInd(ind, cmpV)}</span>}
              </div>
            </div>
          )}
          {tip && tipArea && (
            <div className="map-tip" style={{ left: Math.min(tip.x + 14, (box.current?.clientWidth ?? 400) - 200), top: tip.y + 14 }}>
              <strong>{tipArea.name}</strong><small>{covers(site, tipArea) ?? TYPE_LABEL[tipArea.type]}</small>
              <div className="big">{fmtInd(ind, values.get(tip.id) ?? null)}</div>
              <small>Click to open<i className="sep" aria-hidden="true" />Shift-click to compare</small>
            </div>
          )}
        </div>
        {geo && shown.length === 0 && <p className="pn-note" style={{ marginTop: 8 }}>No {LEVELS.find((l) => l.value === level)?.label.toLowerCase()} figures for this indicator in {y}. Suburbs have 2021 Census and SEIFA figures only; population estimates, projections and jobs start at SA2.</p>}
        <p className="src">Colours split the areas shown into five equal-sized groups. {ind.note ?? ""} Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors.</p>
      </section>
    </div>
  );
}
