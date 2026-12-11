"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

/** Navigation, exactly as specified in section 18, plus settings. */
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

  const badgeFor = (href: string): number | undefined => {
    if (href === "/agent" && pendingActions > 0) return pendingActions;
    if (href === "/inbox" && unreadReplies > 0) return unreadReplies;
    return undefined;
  };

  return (
    <>
      {/* Mobile bar */}
      <div className="flex items-center justify-between gap-3 border-b border-line bg-raised px-4 py-2.5 lg:hidden">
        <Link href="/" className="font-display text-[15px] font-semibold">
          Marketer Labs
        </Link>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="main-nav"
          className="rounded-card border border-line px-2.5 py-1 text-[12px] font-medium"
        >
          {open ? "Close" : "Menu"}
        </button>
      </div>

      <nav
        id="main-nav"
        aria-label="Main"
        className={`${open ? "block" : "hidden"} w-full shrink-0 overflow-y-auto border-line bg-raised lg:block lg:w-[232px] lg:border-r`}
      >
        <div className="hidden border-b border-line px-4 py-3.5 lg:block">
          <Link href="/" className="block">
            <p className="font-display text-[16px] leading-none font-semibold">Marketer Labs</p>
            <p className="mt-1 text-[11px] text-faint">Lead Intelligence</p>
          </Link>
        </div>

        <div className="border-b border-line px-4 py-3">
          <p className="truncate text-[12.5px] font-semibold">{organisationName}</p>
          <p className="truncate text-[11px] text-faint">{userName}</p>
          <Link
            href="/settings/credits"
            className="tnum mt-2 flex items-center justify-between rounded-card border border-line bg-sunken px-2 py-1 text-[11.5px] hover:border-accent"
          >
            <span className="text-faint">Credits</span>
            <span className="font-semibold">{new Intl.NumberFormat("en-GB").format(credits)}</span>
          </Link>
        </div>

        <ul className="px-2 py-2">
          <li>
            <Link
              href="/"
              onClick={() => setOpen(false)}
              className={`mb-1 block rounded-card px-2 py-1.5 text-[13px] font-medium ${
                pathname === "/" ? "bg-accent-soft text-accent" : "text-ink hover:bg-inset"
              }`}
            >
              Overview
            </Link>
          </li>
        </ul>

        {NAV_SECTIONS.map((section) => (
          <div key={section.label} className="px-2 pb-2">
            <p className="px-2 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-faint">
              {section.label}
            </p>
            <ul className="flex flex-col gap-px">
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
                      className={`flex items-center justify-between gap-2 rounded-card px-2 py-1.5 text-[13px] ${
                        active ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-inset"
                      }`}
                    >
                      <span className="truncate">{item.label}</span>
                      {badge ? (
                        <span className="tnum shrink-0 rounded-full bg-accent px-1.5 py-[1px] text-[10px] font-semibold text-[color:var(--accent-ink)]">
                          {badge > 99 ? "99+" : badge}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
