"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Dot } from "@/components/ui";

/** Navigation, exactly as specified in section 18, plus settings. */
export type SectionTone = "accent" | "info" | "positive" | "caution" | "critical" | "neutral";

/**
 * The sidebar, as ClickUp arranges one: a coloured dot per space, the section
 * name, and a count on the right where there is something waiting. Sections
 * collapse, and which ones are open is remembered for the session.
 */
export const NAV_SECTIONS: {
  label: string;
  tone: SectionTone;
  items: { href: string; label: string; hint: string }[];
}[] = [
  {
    label: "Brand",
    tone: "accent",
    items: [
      { href: "/brand", label: "Brand Profile", hint: "What the AI is allowed to say" },
      { href: "/brand/messaging", label: "Messaging", hint: "The few things you always want to land" },
      { href: "/brand/claims", label: "Claims", hint: "Claims and the evidence behind them" },
      { href: "/brand/voice", label: "Voice", hint: "How your business actually writes" },
      { href: "/brand/audit", label: "Brand Audit", hint: "Your website against your profile" },
      { href: "/brand/competitors", label: "Competitors", hint: "Positioning against the market" },
      { href: "/brand/review", label: "Consistency Check", hint: "Check any copy against the brand" },
    ],
  },
  {
    label: "Content",
    tone: "info",
    items: [
      { href: "/content", label: "Content", hint: "What is in flight and what needs you" },
      { href: "/content/strategy", label: "Strategy", hint: "What to write about, and what says so" },
      { href: "/content/briefs", label: "Briefs", hint: "What a piece argues, and what it may claim" },
      { href: "/content/calendar", label: "Calendar", hint: "Planned, late and published" },
      { href: "/content/performance", label: "Performance", hint: "What it did, and how we know" },
    ],
  },
  {
    label: "Lead generation",
    tone: "positive",
    items: [
      { href: "/lead-finder", label: "Lead Finder", hint: "Describe who you want in plain English" },
      { href: "/companies", label: "Company Database", hint: "Every company you hold" },
      { href: "/contacts", label: "Contact Database", hint: "Every contact you hold" },
      { href: "/enrichment", label: "Enrichment", hint: "Fill in missing details" },
      { href: "/lists", label: "Saved Lists", hint: "Lists and saved searches" },
      { href: "/research", label: "AI Research", hint: "What their website shows" },
    ],
  },
  {
    label: "Outbound",
    tone: "caution",
    items: [
      { href: "/campaigns", label: "Campaigns", hint: "Cold email campaigns" },
      { href: "/sequences", label: "Sequence Builder", hint: "Write and A/B test the emails" },
      { href: "/infrastructure", label: "Sending Infrastructure", hint: "Mailboxes and domains" },
      { href: "/inbox", label: "Master Inbox", hint: "Every reply in one place" },
      { href: "/deliverability", label: "Deliverability", hint: "SPF, DKIM, DMARC and health" },
    ],
  },
  {
    label: "Sales",
    tone: "critical",
    items: [
      { href: "/crm", label: "CRM", hint: "Companies, contacts and deals" },
      { href: "/pipeline", label: "Pipeline", hint: "Kanban by stage" },
      { href: "/agent", label: "AI Sales Agent", hint: "Proposals awaiting your decision" },
      { href: "/meetings", label: "Meetings", hint: "Booking and availability" },
      { href: "/tasks", label: "Tasks", hint: "What to do next" },
    ],
  },
  {
    label: "Revenue",
    tone: "accent",
    items: [
      { href: "/revenue", label: "Revenue Overview", hint: "Pipeline, target and what the figures rest on" },
      { href: "/revenue/funnel", label: "Funnel", hint: "Where it leaks, step by step" },
      { href: "/revenue/forecast", label: "Forecast", hint: "Weighted pipeline, and where the weights came from" },
      { href: "/revenue/velocity", label: "Stage Durations", hint: "How long deals really sit in each stage" },
      { href: "/revenue/attribution", label: "Attribution", hint: "Where revenue came from, and on what evidence" },
      { href: "/revenue/segments", label: "Segments", hint: "Which kinds of business actually convert" },
      { href: "/revenue/losses", label: "Loss Reasons", hint: "Why deals are lost, as recorded" },
      { href: "/revenue/economics", label: "Cost per Outcome", hint: "What the pipeline cost, in credits" },
    ],
  },
  {
    label: "Video",
    tone: "info",
    items: [
      { href: "/video", label: "Video Studio", hint: "Edits, footage and renders" },
      { href: "/video/styles", label: "Reference Styles", hint: "What a reference can and cannot tell you" },
      { href: "/video/library", label: "Media Library", hint: "Everything uploaded, and what was read from it" },
    ],
  },
  {
    label: "Paid",
    tone: "caution",
    items: [
      { href: "/paid", label: "Campaigns", hint: "Plan, pace and test" },
      { href: "/paid/pipeline", label: "Spend to Pipeline", hint: "What the spend produced" },
    ],
  },
  {
    label: "Search",
    tone: "positive",
    items: [
      { href: "/seo", label: "Search Visibility", hint: "Sites, crawls and what was actually read" },
      { href: "/seo/keywords", label: "Keywords", hint: "Terms you track, and what is known about them" },
    ],
  },
  {
    label: "Clients",
    tone: "critical",
    items: [
      { href: "/clients", label: "Clients", hint: "Who you work for and what is owed" },
      { href: "/clients/profitability", label: "Profitability", hint: "Value against cost to serve" },
    ],
  },
  {
    label: "Settings",
    tone: "neutral",
    items: [
      { href: "/settings/services", label: "Services", hint: "What you sell, and what may be quoted" },
      { href: "/settings/credits", label: "Credits & Usage", hint: "What you have spent" },
      { href: "/settings/compliance", label: "Compliance", hint: "Lawful basis, retention, requests" },
      { href: "/settings/integrations", label: "Integrations", hint: "Data and sending providers" },
    ],
  },
];

export function Sidebar({
  organisationName,
  userName,
  credits,
  pendingActions,
  unreadReplies,
}: {
  organisationName: string;
  userName: string;
  credits: number;
  pendingActions: number;
  unreadReplies: number;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  /*
   * Which sections are expanded. Seeded so the section containing the current
   * page is open on arrival: landing on a page whose nav entry is hidden
   * inside a collapsed group is disorienting.
   */
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const isOpen = (section: (typeof NAV_SECTIONS)[number]) => {
    if (section.label in collapsed) return !collapsed[section.label];
    return section.items.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  };

  const badgeFor = (href: string): number | undefined => {
    if (href === "/agent" && pendingActions > 0) return pendingActions;
    if (href === "/inbox" && unreadReplies > 0) return unreadReplies;
    return undefined;
  };

  const sectionCount = (section: (typeof NAV_SECTIONS)[number]) =>
    section.items.reduce((total, item) => total + (badgeFor(item.href) ?? 0), 0);

  return (
    <>
      {/* Mobile bar */}
      <div className="flex items-center justify-between gap-3 border-b border-line bg-raised px-4 py-2 lg:hidden">
        <Link href="/" className="flex items-center gap-2">
          <Mark />
          <span className="font-display text-[14px] font-bold">Marketer Labs</span>
        </Link>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="main-nav"
          className="rounded-[6px] border border-line px-2.5 py-1 text-[12px] font-medium"
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>

      <nav
        id="main-nav"
        aria-label="Main"
        className={`${open ? "block" : "hidden"} w-full shrink-0 overflow-y-auto border-line bg-raised lg:block lg:w-[228px] lg:border-r`}
      >
        {/* Workspace header */}
        <div className="hidden items-center gap-2 border-b border-line px-3 py-2.5 lg:flex">
          <Mark />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-[13.5px] leading-tight font-bold">{organisationName}</p>
            <p className="truncate text-[10.5px] leading-tight text-faint">{userName}</p>
          </div>
        </div>

        {/* Credits, the one number that limits what the product can do */}
        <div className="px-2 pt-2">
          <Link
            href="/settings/credits"
            className="tnum flex items-center justify-between rounded-[6px] bg-sunken px-2 py-1.5 text-[11.5px] transition-colors hover:bg-inset"
          >
            <span className="text-faint">Credits</span>
            <span className="font-bold">{new Intl.NumberFormat("en-GB").format(credits)}</span>
          </Link>
        </div>

        <ul className="px-2 py-2">
          <li>
            <Link
              href="/"
              onClick={() => setOpen(false)}
              className={`flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] font-medium transition-colors ${
                pathname === "/" ? "bg-accent-soft text-accent" : "text-ink hover:bg-inset"
              }`}
            >
              <HomeIcon />
              Home
            </Link>
          </li>
        </ul>

        <div className="px-2 pb-1">
          <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">Spaces</p>
        </div>

        {NAV_SECTIONS.map((section) => {
          const expanded = isOpen(section);
          const waiting = sectionCount(section);
          return (
            <div key={section.label} className="px-2 pb-0.5">
              <button
                type="button"
                onClick={() =>
                  setCollapsed((c) => ({ ...c, [section.label]: expanded }))
                }
                aria-expanded={expanded}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-inset"
              >
                <svg
                  viewBox="0 0 16 16"
                  className={`h-2.5 w-2.5 shrink-0 text-faint transition-transform ${expanded ? "rotate-90" : ""}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                >
                  <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <Dot tone={section.tone} />
                <span className="flex-1 truncate text-[12px] font-semibold">{section.label}</span>
                {waiting > 0 && !expanded ? (
                  <span className="tnum rounded-full bg-[color:var(--pill-accent)] px-1.5 py-[1px] text-[9.5px] font-bold text-[color:var(--pill-ink)]">
                    {waiting > 99 ? "99+" : waiting}
                  </span>
                ) : null}
              </button>

              {expanded ? (
                <ul className="mb-1 flex flex-col gap-px pl-[18px]">
                  {section.items.map((item) => {
                    const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                    const badge = badgeFor(item.href);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          title={item.hint}
                          onClick={() => setOpen(false)}
                          aria-current={active ? "page" : undefined}
                          className={`flex items-center justify-between gap-2 rounded-[6px] px-2 py-[5px] text-[12.5px] transition-colors ${
                            active
                              ? "bg-accent-soft font-semibold text-accent"
                              : "text-muted hover:bg-inset hover:text-ink"
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          {badge ? (
                            <span className="tnum shrink-0 rounded-full bg-[color:var(--pill-accent)] px-1.5 py-[1px] text-[9.5px] font-bold text-[color:var(--pill-ink)]">
                              {badge > 99 ? "99+" : badge}
                            </span>
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}

        <div className="h-6" />
      </nav>
    </>
  );
}

/** The workspace mark. */
function Mark() {
  return (
    <span
      aria-hidden
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-[color:var(--pill-accent)] font-display text-[12px] font-bold text-[color:var(--pill-ink)]"
    >
      M
    </span>
  );
}

function HomeIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M2.5 7 8 2.5 13.5 7v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V7Z" strokeLinejoin="round" />
    </svg>
  );
}
