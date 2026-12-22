// The page state lives in the hash, so every view has a link: #<screen>/<area>?vs=<area>&y=<year>&...
// e.g. #housing/lga:31000?vs=lga:33430&y=2016, #map/region:seq?ind=median_rent&lvl=sa2

import { useCallback, useEffect, useState } from "react";

export interface Route {
  screen: string;
  area: string | null;
  params: URLSearchParams;
}

export function parse(hash: string): Route {
  const h = decodeURIComponent(hash.replace(/^#/, ""));
  const [path, query = ""] = h.split("?");
  const [screen = "", ...rest] = path.split("/");
  return { screen, area: rest.join("/") || null, params: new URLSearchParams(query) };
}

export function href(r: { screen: string; area?: string | null; params?: Record<string, string | null | undefined> | URLSearchParams }): string {
  const p = new URLSearchParams(r.params instanceof URLSearchParams ? r.params : undefined);
  if (r.params && !(r.params instanceof URLSearchParams)) {
    for (const [k, v] of Object.entries(r.params)) if (v !== null && v !== undefined && v !== "") p.set(k, v);
  }
  const q = p.toString();
  return `#${r.screen}${r.area ? `/${r.area}` : ""}${q ? `?${q}` : ""}`;
}

export function useRoute(): [Route, (next: Partial<{ screen: string; area: string | null; set: Record<string, string | null> }>) => void] {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const route = parse(hash);
  const go = useCallback((next: Partial<{ screen: string; area: string | null; set: Record<string, string | null> }>) => {
    const cur = parse(window.location.hash);
    const params = new URLSearchParams(cur.params);
    for (const [k, v] of Object.entries(next.set ?? {})) {
      if (v === null || v === "") params.delete(k); else params.set(k, v);
    }
    window.location.hash = href({ screen: next.screen ?? cur.screen, area: next.area === undefined ? cur.area : next.area, params });
  }, []);
  return [route, go];
}
