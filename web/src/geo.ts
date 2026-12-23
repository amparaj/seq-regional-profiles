// Boundaries for the plate, the compact bar's mark and the PDF report: simplified GeoJSON (web/public/data/geo), drawn as SVG
// paths with a plain equirectangular projection (fine at SEQ's latitude, and the same everywhere it is used).

import { geoUrl, type Area } from "./data";

type Pos = [number, number];
export interface Geometry { type: "Polygon" | "MultiPolygon"; coordinates: Pos[][] | Pos[][][] }
export interface Feature { type: "Feature"; properties: { id: string }; geometry: Geometry }
export interface FC { type: "FeatureCollection"; features: Feature[] }

const cache = new Map<string, Promise<FC>>();
export function loadGeo(kind: string): Promise<FC> {
  if (!cache.has(kind)) cache.set(kind, fetch(geoUrl(kind)).then((r) => r.json() as Promise<FC>));
  return cache.get(kind)!;
}

export function kindOf(a: Area): string | null {
  if (a.type === "region" || a.type === "subregion") return "custom";
  if (a.type === "lga" || a.type === "sa2" || a.type === "sal") return a.type;
  return null;   // Queensland and Greater Brisbane have no boundary in the site's data
}

export async function featureOf(a: Area | null): Promise<Feature | null> {
  const k = a && kindOf(a);
  if (!a || !k) return null;
  const fc = await loadGeo(k);
  return fc.features.find((f) => f.properties.id === a.id) ?? null;
}

function polygons(g: Geometry): Pos[][][] {
  return g.type === "Polygon" ? [g.coordinates as Pos[][]] : (g.coordinates as Pos[][][]);
}

export type BBox = [number, number, number, number];   // west, south, east, north

export function bbox(g: Geometry): BBox {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const poly of polygons(g)) for (const [x, y] of poly[0]) {
    if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
  }
  return [w, s, e, n];
}

export const intersects = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export interface View { width: number; height: number; box: BBox; k: number; kx: number }

/** A view of `width` by `height` px around `box`, zoomed out by `pad` (2 = twice the box) and widened to the frame's shape. */
export function viewAround(box: BBox, width: number, height: number, pad = 1.8): View {
  const lat0 = ((box[1] + box[3]) / 2) * (Math.PI / 180);
  const kx = Math.cos(lat0);
  let w = (box[2] - box[0]) * kx * pad, h = (box[3] - box[1]) * pad;
  const min = 0.02;
  w = Math.max(w, min); h = Math.max(h, min);
  if (w / h > width / height) h = w * (height / width); else w = h * (width / height);
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  const view: BBox = [cx - w / kx / 2, cy - h / 2, cx + w / kx / 2, cy + h / 2];
  return { width, height, box: view, k: width / w, kx };
}

export function project(v: View, [x, y]: Pos): Pos {
  return [(x - v.box[0]) * v.kx * v.k, (v.box[3] - y) * v.k];
}

/** An SVG path for a geometry in a view, dropping points closer than `tol` px to the last one kept. */
export function pathOf(g: Geometry, v: View, tol = 0.7): string {
  let d = "";
  for (const poly of polygons(g)) for (const ring of poly) {
    let last: Pos | null = null, n = 0, part = "";
    for (const p of ring) {
      const q = project(v, p);
      if (last && Math.abs(q[0] - last[0]) < tol && Math.abs(q[1] - last[1]) < tol) continue;
      part += `${n ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`;
      last = q; n++;
    }
    if (n > 2) d += part + "Z";
  }
  return d;
}

/** The size of a geometry in a view, in px (its bounding box's larger side). */
export function sizeIn(g: Geometry, v: View): number {
  const b = bbox(g);
  return Math.max((b[2] - b[0]) * v.kx * v.k, (b[3] - b[1]) * v.k);
}

export interface Plate { width: number; height: number; others: string[]; region: string | null; shape: string | null; compare: string | null; cmpBox: BBox | null }

export const union = (a: BBox, b: BBox): BBox => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** The Overview plate: the area as a raised tile among its neighbours, the compared area outlined. The frame takes in the whole
 *  of both areas (its width and height should match the box it's drawn in, so none of it is cropped). */
export async function areaPlate(a: Area, cmp: Area | null, width = 640, height = 300): Promise<Plate | null> {
  const [self, other, custom] = await Promise.all([featureOf(a), featureOf(cmp), loadGeo("custom")]);
  const region = custom.features.find((f) => f.properties.id.startsWith("region:")) ?? null;
  const focus = self ?? region;
  if (!focus) return null;
  const wide = a.type === "region" || a.type === "subregion" || a.type === "ste" || a.type === "gccsa";
  const both = !!(self && other);
  const box = both ? union(bbox(self!.geometry), bbox(other!.geometry)) : bbox(focus.geometry);
  // The plate fades out towards its edges, so leave a margin: wider for a lone small area, to show its surroundings.
  const v = viewAround(box, width, height, a.type === "region" || !self ? 1.25 : both ? 1.6 : a.type === "subregion" ? 1.5 : 2.4);
  const nk = wide || a.type === "lga" ? "lga" : a.type;
  const nbrs = (await loadGeo(nk)).features.filter((f) => f.properties.id !== a.id && intersects(bbox(f.geometry), v.box));
  return {
    width, height,
    others: nbrs.map((f) => pathOf(f.geometry, v, 1)),
    region: region ? pathOf(region.geometry, v, 1) : null,
    shape: self ? pathOf(self.geometry, v, 0.6) : null,
    compare: other ? pathOf(other.geometry, v, 0.8) : null,
    cmpBox: other ? bbox(other.geometry) : null,
  };
}

export interface Mark { width: number; height: number; region: string; shape: string | null; ring: Pos | null; other: Pos | null }

/** The compact bar's mark: the region's outline with the area in white (a ringed dot when it is too small to see). */
export async function areaMark(a: Area, cmp: Area | null, width = 40, height = 46): Promise<Mark | null> {
  const custom = await loadGeo("custom");
  const region = custom.features.find((f) => f.properties.id.startsWith("region:"));
  if (!region) return null;
  const v = viewAround(bbox(region.geometry), width, height, 1.02);
  const [self, other] = await Promise.all([featureOf(a), featureOf(cmp)]);
  const centre = (g: Geometry): Pos => { const b = bbox(g); return project(v, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]); };
  const small = self && a.type !== "region" ? sizeIn(self.geometry, v) < 4 : false;
  return {
    width, height,
    region: pathOf(region.geometry, v, 0.5),
    shape: self && !small && a.type !== "region" ? pathOf(self.geometry, v, 0.4) : null,
    ring: self && small ? centre(self.geometry) : null,
    other: other ? centre(other.geometry) : null,
  };
}
