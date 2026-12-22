// The shell: the maroon masthead and topic bar, then a light page of cards: the area header, its key figures and the tab's screen.

import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import ContextBar from "./components/ContextBar";
import Navbar from "./components/Navbar";
import Picker from "./components/Picker";
import TopicBar from "./components/TopicBar";
import { SiteContext, useSiteData } from "./data";
import { href, parse } from "./route";
import { AppContext, CENSUS_YEARS, SUBS, TABS, type App as AppState, type Picker as PickerMode } from "./state";
import Crime from "./tabs/Crime";
import Indicators from "./tabs/Indicators";
import Methods from "./tabs/Methods";
import Overview from "./tabs/Overview";
import { Economy, Housing, People, Transport } from "./tabs/Topics";

const MapTab = lazy(() => import("./tabs/MapTab"));
const ReportDialog = lazy(() => import("./report/ReportDialog"));

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export default function App() {
  const site = useSiteData();
  const hash = useHash();
  const [picker, setPicker] = useState<PickerMode>(null);
  const [report, setReport] = useState(false);

  const go = useCallback<AppState["go"]>((next) => {
    const cur = parse(window.location.hash);
    const params = new URLSearchParams(cur.params);
    for (const [k, v] of Object.entries(next.set ?? {})) { if (v === null || v === "") params.delete(k); else params.set(k, v); }
    window.location.hash = href({ screen: next.tab ?? (cur.screen || "overview"), area: next.area ?? cur.area, params });
  }, []);

  const app = useMemo<AppState | null>(() => {
    if (!site) return null;
    const r = parse(hash);
    const screen = r.screen === "around" ? "transport" : r.screen;
    const tab = TABS.some((t) => t.id === screen) ? screen : "overview";
    const area = (r.area && site.area.get(r.area)) || site.area.get(site.regionId)!;
    const vs = r.params.get("vs");
    const cmp = vs && vs !== area.id ? site.area.get(vs) ?? null : null;
    const y = Number(r.params.get("y"));
    const sub = r.params.get("sub") ?? "";
    return {
      site, tab, area, cmp, params: r.params, year: CENSUS_YEARS.includes(y) ? y : 2021,
      sub: SUBS[tab]?.some((s) => s.id === sub) ? sub : "",
      doc: r.params.get("doc") === "methods", picker, report, setPicker, setReport, go,
    };
  }, [site, hash, picker, report, go]);

  useEffect(() => {
    if (app) document.title = `${app.area.name} · SEQ Community Profiles`;
  }, [app]);

  if (site === undefined) return <div className="app"><Navless /><div className="splash">Loading the profiles…</div></div>;
  if (site === null || !app) return <div className="app"><Navless /><div className="splash" role="alert">The data couldn't be loaded. Run <code>uv run python -m pipeline export</code>, then reload.</div></div>;

  return (
    <SiteContext.Provider value={site}>
      <AppContext.Provider value={app}>
        <a className="skip" href="#screen">Skip to the profile</a>
        <div className="app">
          <Navbar />
          <TopicBar />
          <div className="shell-body">
            <main className="work">
              <ContextBar />
              <div className="screen" id="screen" data-tab={app.tab}>
                {app.tab === "overview" && <Overview />}
                {app.tab === "people" && <People />}
                {app.tab === "housing" && <Housing />}
                {app.tab === "economy" && <Economy />}
                {app.tab === "transport" && <Transport />}
                {app.tab === "crime" && <Crime />}
                {app.tab === "indicators" && <Indicators />}
                {app.tab === "map" && <Suspense fallback={<div className="pn"><div className="loading" style={{ height: 520 }} /></div>}><MapTab /></Suspense>}
              </div>
            </main>
            {app.doc && <Methods />}
          </div>
          {picker && <Picker />}
          {report && <Suspense fallback={null}><ReportDialog /></Suspense>}
        </div>
      </AppContext.Provider>
    </SiteContext.Provider>
  );
}

function Navless() {
  return <header className="nav"><span className="brand">SEQ Community Profiles</span></header>;
}
