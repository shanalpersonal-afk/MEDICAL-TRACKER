"use client";

export type MemberProfileTab = "insights" | "vitals" | "medicines" | "records";
const profileTabs: MemberProfileTab[] = ["insights", "vitals", "medicines", "records"];

// Keep all four profile sections within comfortable reach on small screens.
export function MemberProfileTabs({ activeTab, onSelectTab }: { activeTab: MemberProfileTab; onSelectTab: (tab: MemberProfileTab) => void }) {
  return <nav aria-label="Member profile sections" className="grid grid-cols-4 gap-1 rounded-2xl border bg-muted/40 p-1">
    {profileTabs.map((tab) => <button key={tab} type="button" aria-current={activeTab === tab ? "page" : undefined} onClick={() => onSelectTab(tab)} className={`min-h-12 rounded-xl px-1 text-sm font-semibold capitalize transition-colors focus-visible:outline-2 focus-visible:outline-primary ${activeTab === tab ? "bg-foreground text-background shadow-sm" : "text-muted-foreground hover:bg-muted"}`}>{tab}</button>)}
  </nav>;
}
