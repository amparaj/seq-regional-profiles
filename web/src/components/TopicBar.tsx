// The topics, across the top under the masthead: an icon beside each label. The open topic is a tab in the page's colour, joined
// to the page below it. On a phone the bar scrolls sideways.

import { useEffect, useRef, type KeyboardEvent } from "react";
import { TABS, useApp } from "../state";

export default function TopicBar() {
  const { tab, go } = useApp();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);
  const open = (id: string) => { go({ tab: id, set: { sub: null, doc: null } }); window.scrollTo({ top: 0 }); };
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(i + d + TABS.length) % TABS.length];
    open(next.id);
    setTimeout(() => document.getElementById(`tab-${next.id}`)?.focus(), 0);
  };
  return (
    <nav className="topics" aria-label="Topics" ref={bar} onKeyDown={key}>
      <div className="topics-in">
        {TABS.map((t) => (
          <button key={t.id} id={`tab-${t.id}`} aria-current={tab === t.id ? "page" : undefined} onClick={() => open(t.id)}>
            <t.icon size={18} strokeWidth={2.1} /><span>{t.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
