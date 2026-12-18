"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";


/** Navigation, exactly as specified in section 18, plus settings. */

/**
 * The rail, arranged as Muse arranges Spaces: every part of the product is
 * reachable from the side, one space per department, and selecting a space is
 * what puts its screens on screen. Spaces stay collapsed until they are the
 * one you are in, which is the progressive disclosure the app is built on —
 * sixty links shown at once is a site map, not a workspace.
 *
 * Each space used to carry a hue. There is no palette to carry now, so it
 * carries its initial instead, set in Retroica: eleven identical grey dots
 * would have been decoration, and a letter is something you can aim at.
 */
export const NAV_SECTIONS: {
  label: string;
  items: { href: string; label: string; hint: string }[];
}[] = [
  {
    label: "Brand",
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
    items: [
      { href: "/video", label: "Video Studio", hint: "Edits, footage and renders" },
      { href: "/video/styles", label: "Reference Styles", hint: "What a reference can and cannot tell you" },
      { href: "/video/library", label: "Media Library", hint: "Everything uploaded, and what was read from it" },
    ],
  },
  {
    label: "Paid",
    items: [
      { href: "/paid", label: "Campaigns", hint: "Plan, pace and test" },
      { href: "/paid/pipeline", label: "Spend to Pipeline", hint: "What the spend produced" },
    ],
  },
  {
    label: "Search",
    items: [
      { href: "/seo", label: "Search Visibility", hint: "Sites, crawls and what was actually read" },
      { href: "/seo/keywords", label: "Keywords", hint: "Terms you track, and what is known about them" },
    ],
  },
  {
    label: "Clients",
    items: [
      { href: "/clients", label: "Clients", hint: "Who you work for and what is owed" },
      { href: "/clients/profitability", label: "Profitability", hint: "Value against cost to serve" },
    ],
  },
  {
    label: "Settings",
    items: [
      { href: "/settings/services", label: "Services", hint: "What you sell, and what may be quoted" },
      { href: "/settings/credits", label: "Credits and Usage", hint: "What you have spent" },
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
   * Which spaces are expanded. Seeded so the space containing the current page
   * is open on arrival: landing on a page whose entry is hidden inside a
   * collapsed space is disorienting.
   */
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const inSpace = (section: (typeof NAV_SECTIONS)[number]) =>
    section.items.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  const isOpen = (section: (typeof NAV_SECTIONS)[number]) =>
    section.label in collapsed ? !collapsed[section.label] : inSpace(section);

  const badgeFor = (href: string): number | undefined => {
    if (href === "/agent" && pendingActions > 0) return pendingActions;
    if (href === "/inbox" && unreadReplies > 0) return unreadReplies;
    return undefined;
  };

  const sectionCount = (section: (typeof NAV_SECTIONS)[number]) =>
    section.items.reduce((total, item) => total + (badgeFor(item.href) ?? 0), 0);

  const waiting = pendingActions + unreadReplies;

  return (
    <>
      {/* Mobile bar */}
      <div className="flex items-center justify-between gap-3 border-b border-line bg-raised px-4 py-2.5 lg:hidden">
        <Link href="/" className="flex items-center gap-2.5">
          <Mark />
          <span className="font-display text-[13px] tracking-[0.02em]">Marketer Labs</span>
        </Link>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="main-nav"
          className="font-display rounded-full border border-line-strong px-3 py-1 text-[10px] uppercase tracking-[0.14em]"
        >
          {open ? "Close" : "Spaces"}
        </button>
      </div>

      <nav
        id="main-nav"
        aria-label="Main"
        className={`${open ? "block" : "hidden"} w-full shrink-0 overflow-y-auto border-line bg-raised lg:block lg:w-[236px] lg:border-r`}
      >
        {/* Workspace */}
        <div className="hidden items-center gap-2.5 border-b border-line px-3 py-3 lg:flex">
          <Mark />
          <div className="min-w-0 flex-1">
            <p className="font-display truncate text-[13px] leading-tight tracking-[0.02em]">{organisationName}</p>
            <p className="truncate text-[10.5px] leading-tight text-faint">{userName}</p>
          </div>
        </div>

        {/* Home is the conversation with the agent, so it sits above the spaces. */}
        <ul className="px-2 pt-2">
          <li>
            <Link
              href="/"
              onClick={() => setOpen(false)}
              aria-current={pathname === "/" ? "page" : undefined}
              className={`flex items-center gap-2.5 rounded-control px-2 py-[7px] transition-colors ${
                pathname === "/"
                  ? "bg-[color:var(--ink)] text-[color:var(--surface-raised)]"
                  : "text-ink hover:bg-sunken"
              }`}
            >
              <HomeIcon />
              <span className="font-display flex-1 text-[12px] tracking-[0.02em]">Home</span>
              {waiting > 0 && pathname !== "/" ? <Count n={waiting} /> : null}
            </Link>
          </li>
        </ul>

        {/* The one number that limits what the product can do */}
        <div className="px-2 pt-1.5">
          <Link
            href="/settings/credits"
            className="flex items-center justify-between gap-2 rounded-control border border-line px-2.5 py-[7px] transition-colors hover:border-line-strong"
          >
            <span className="font-display text-[9.5px] uppercase tracking-[0.14em] text-faint">Credits</span>
            <span className="tnum text-[12px] font-semibold">{new Intl.NumberFormat("en-GB").format(credits)}</span>
          </Link>
        </div>

        <p className="font-display px-4 pt-5 pb-2 text-[9.5px] uppercase tracking-[0.18em] text-faint">Spaces</p>

        {NAV_SECTIONS.map((section) => {
          const expanded = isOpen(section);
          const current = inSpace(section);
          const count = sectionCount(section);
          return (
            <div key={section.label} className="px-2 pb-px">
              <button
                type="button"
                onClick={() => setCollapsed((c) => ({ ...c, [section.label]: expanded }))}
                aria-expanded={expanded}
                className={`flex w-full items-center gap-2.5 rounded-control px-2 py-[7px] text-left transition-colors ${
                  current ? "bg-sunken" : "hover:bg-sunken"
                }`}
              >
                <SpaceMark label={section.label} filled={current} />
                <span className="font-display flex-1 truncate text-[12px] tracking-[0.02em]">{section.label}</span>
                {count > 0 && !expanded ? <Count n={count} /> : null}
                <Chevron expanded={expanded} />
              </button>

              {expanded ? (
                <ul className="mb-1.5 flex flex-col gap-px pl-[30px]">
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
                          className={`flex items-center justify-between gap-2 rounded-control px-2 py-[5px] text-[12px] transition-colors ${
                            active
                              ? "bg-[color:var(--ink)] text-[color:var(--surface-raised)]"
                              : "text-muted hover:bg-sunken hover:text-ink"
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          {badge ? <Count n={badge} inverted={active} /> : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}

        <div className="h-8" />
      </nav>
    </>
  );
}

/** The workspace mark. */
function Mark() {
  return (
    <span
      aria-hidden
      className="font-display inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-chip bg-[color:var(--ink)] text-[11px] text-[color:var(--surface-raised)]"
    >
      M
    </span>
  );
}

/**
 * A space's initial, in the display face.
 *
 * Filled while you are inside that space, outlined otherwise — which is the
 * whole of the "where am I" signal now that there is no colour to spend on it.
 */
function SpaceMark({ label, filled }: { label: string; filled: boolean }) {
  return (
    <span
      aria-hidden
      className={`font-display inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-chip text-[9.5px] leading-none transition-colors ${
        filled
          ? "bg-[color:var(--ink)] text-[color:var(--surface-raised)]"
          : "border border-line-strong text-muted"
      }`}
    >
      {label.charAt(0).toUpperCase()}
    </span>
  );
}

/** A count of things waiting. Never the only signal: the row is named too. */
function Count({ n, inverted = false }: { n: number; inverted?: boolean }) {
  return (
    <span
      className={`tnum shrink-0 rounded-full px-1.5 py-[1px] text-[9.5px] font-semibold ${
        inverted
          ? "bg-[color:var(--surface-raised)] text-[color:var(--ink)]"
          : "bg-[color:var(--ink)] text-[color:var(--surface-raised)]"
      }`}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

function Chevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className={`h-2.5 w-2.5 shrink-0 text-faint transition-transform ${expanded ? "rotate-90" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
    >
      <path d="M6 3.5 10.5 8 6 12.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HomeIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="h-[18px] w-[18px] shrink-0 p-[2px]" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M2.5 7 8 2.5 13.5 7v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V7Z" strokeLinejoin="round" />
    </svg>
  );
}
