// Light, dark or follow the system. The choice is kept in localStorage; the page reads data-theme on <html>.

import { useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
const KEY = "seq-profiles-theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

function resolve(p: ThemePref): "light" | "dark" {
  return p === "system" ? (media.matches ? "dark" : "light") : p;
}

function apply(p: ThemePref) {
  document.documentElement.dataset.theme = resolve(p);
}

const saved = (() => { try { return (localStorage.getItem(KEY) as ThemePref) || "system"; } catch { return "system"; } })();
apply(saved);

const listeners = new Set<() => void>();
let pref: ThemePref = saved;

export function setTheme(p: ThemePref) {
  pref = p;
  try { localStorage.setItem(KEY, p); } catch { /* private mode */ }
  apply(p);
  listeners.forEach((f) => f());
}

export function cycleTheme() {
  setTheme(pref === "system" ? "light" : pref === "light" ? "dark" : "system");
}

media.addEventListener("change", () => { if (pref === "system") { apply(pref); listeners.forEach((f) => f()); } });

/** The preference and the theme in force; re-renders when either changes. */
export function useTheme(): { pref: ThemePref; dark: boolean } {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return { pref, dark: resolve(pref) === "dark" };
}
