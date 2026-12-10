# Marketer Labs — Lead Intelligence

B2B prospecting, enrichment, outbound and sales intelligence in one platform:
find the right businesses, research them, prepare personalised outreach, run
compliant campaigns, work the replies, and measure the opportunities that come
out of it.

Two departments are built: **Brand Intelligence**, which decides what the
platform is allowed to say, and **Lead Intelligence**, which does the
prospecting and outbound. They are built to sit alongside the rest of Marketer
Labs — the Marketing Director, Revenue Intelligence, the Agency Command Centre
and the Automation Centre — and already expose the integration points each of
those needs.

---

## Running it

```bash
npm install
```

```bash
npm run setup && npm run db:seed:brand
```

```bash
npm run dev
```

That is the whole setup. With no environment variables at all the platform
runs against an embedded Postgres at `./data/pglite`, uses its rule engines in
place of a model, and refuses to transmit email. Nothing is stubbed out: the
database is real Postgres, the searches are real SQL, the website research
really fetches pages, and the DNS checks really query DNS.

Copy `.env.example` to `.env.local` when you are ready to connect a hosted
database, a model, licensed data providers or a mailbox.

---

## Three things to know before you use it

**1. Nothing is sent until you say so.** Outbound is in rehearsal mode unless
`MARKETERLABS_LIVE_SENDING=1`. Campaigns schedule, render, queue, count against
mailbox limits and report exactly as they would live — but no message reaches a
provider. This is the default so a half-configured installation cannot mail
real people.

**2. Every AI result says whether it came from a model.** Natural-language
search, lead scoring, research, outreach and reply classification each have a
deterministic engine behind them. With no model configured the platform is
fully usable, and every screen labels its results **AI** or **Rules**. The
platform never presents rule-based output as model output, or the reverse.

**3. The seeded sample companies cannot be emailed.** They are invented records
included so the interface can be explored, marked with the provider
`sample_dataset` and usage restrictions that forbid outreach. The send engine
reads those restrictions and refuses, which is also a live demonstration of how
provider licence terms are enforced. Connect a licensed data provider for real
prospects.

---

## What is here

### Brand
- **Brand Profile** — identity, positioning, audience and ideal customer
  profile. Everything the AI writes is grounded here and may not exceed it.
- **Messaging** — the few pillars you always want to land, each paired with
  the evidence that makes it land.
- **Claims** — every claim your marketing makes, with its substantiation.
  Only claims with evidence on file reach the outreach writer.
- **Voice** — how your business actually writes, measured from your own words.
- **Brand Audit** — reads your own website and reports where it and your
  profile disagree.
- **Competitors** — your read of the market, marked as yours.
- **Consistency Check** — paste any copy and see what it claims without
  evidence, what it says that you have forbidden, and how far it sits from
  how you write.

### Lead generation
- **Lead Finder** — plain-English prospecting compiled into structured filters,
  run across every connected provider. Shows how it read your request, what it
  assumed, and what it could not express as a filter.
- **Company & Contact Database** — every record with its score, its source and
  its state.
- **Enrichment** — CSV upload with automatic column matching, per-record status,
  and a live job dashboard.
- **Saved Lists** — prospect lists, saved searches and exclusion lists.
- **AI Research** — fetches a prospect's public website and records what is
  measurably there.

### Outbound
- **Campaigns** — with their own lawful basis, permitted countries and sender
  identification, which must clear before launch.
- **Sequence Builder** — multi-step sequences with weighted A/B variants.
- **Sending Infrastructure** — mailboxes, domains, per-mailbox limits and pacing.
- **Master Inbox** — every reply, classified, with a draft response held for
  approval, internal notes, assignment, follow-up reminders, and opportunity
  creation that carries the campaign through for attribution.
- **Deliverability** — live SPF, DKIM and DMARC checks with the exact record to
  publish, plus mailbox health from real bounce and complaint events.

### Sales
- **CRM** and an eleven-stage **Pipeline** with a kanban board, plus CSV import
  and export.
- **AI Sales Agent** — researches, qualifies, recommends and drafts; everything
  that commits the business comes back for a decision.
- **Meetings** — availability profiles and a public booking link at `/book/<slug>`
  that needs no account, shows times in the visitor's zone as well as the
  host's, and re-checks the slot at the moment of booking.
- **Tasks**.

### Settings
- **Brand & Services** — the boundary of what the AI may say.
- **Credits & Usage** — prices, estimates and a full ledger.
- **Compliance** — lawful basis, country rules, retention, suppression, DSARs.
- **Integrations** — every provider, its capabilities and its licence terms.

---

## Design decisions worth knowing

### Provider abstraction, not a scraped database

The platform does not build or mirror a contact database of its own. It talks
to licensed providers through their authorised APIs behind one interface
(`lib/providers/`), so a customer can connect Apollo today and ZoomInfo
tomorrow without a line changing above that layer. Adapters ship for Apollo,
ZoomInfo, Lusha, Crunchbase and Clay, plus an "owned records" provider that
searches what you already hold and never charges for it.

Discovery runs every connected provider in parallel, merges on registrable
domain and then on a normalised company name, and reports which provider
supplied each record. Enrichment runs as a waterfall that stops as soon as
every requested field is filled, so a field already supplied is never bought
twice.

### Provenance on every field

`data_points` records the source, retrieval date, confidence and licence terms
of each individual value — not each record. Those terms are enforced, not
merely displayed: a field whose terms forbid outreach stops the send engine, and
a field whose terms forbid export is withheld from CSV with a note saying how
many values were held back and why.

### Credits: you are charged for what arrives

Spend is reserved from the estimate before a job starts, so two jobs cannot
spend the same credit and you are told "not enough credits" before work begins
rather than halfway through. Charges are then made per delivered unit, and the
remainder of the reservation is released when the job ends. A record that comes
back "not found" costs nothing, a job that fails costs nothing, and a malformed
address never reaches a paid verification check.

### A claim without evidence is not a claim the platform will make

The claims library is the control that matters most in Brand Intelligence. A
claim is handed to the outreach writer only when someone has recorded what
substantiates it — a case study, a measurement, a certification, a contractual
commitment — and only until its review date passes. Ticking "may be used in
outreach" on a claim with an empty evidence box does nothing; the status is
derived from the evidence rather than chosen.

This is partly the CAP Code, which expects an advertiser to hold evidence for
an objective claim before making it. Mostly it is that a prospect who asks
"where does that figure come from?" deserves an answer, and a cold email is
the worst possible place to discover you never had one.

The consistency check applies the same rule to copy written by hand. It looks
for the *shapes* a claim takes — a number, a superlative, a credential, a
guarantee, a percentage, an endorsement — and asks whether evidence exists for
each. A sentence can be well written, on brand and entirely unsupportable,
and that is exactly the sentence that causes trouble later.

### Evidence and hypotheses are different things

Research findings are either an **observation**, which must carry evidence
pointing at something measured or quoted from a page that was actually fetched,
or a **hypothesis**, which is stored separately and shown as unverified. Only
observations feed the lead score. Hypotheses are never passed to the outreach
writer, because an unverified guess about a business must not appear in a
message sent to that business as though it were known.

Lead scores work the same way: each dimension reports its own reason and its own
evidence, a dimension with no data scores neutral and says so, and overall
confidence is the share of the weighting that rested on real evidence. A sparse
record produces a low-confidence score rather than a confident guess.

### Outreach guardrails are mechanical, not advisory

Generated copy is checked against the specific failure modes of AI cold email —
invented prior conversations, invented mutual connections, claimed custom,
guarantees, promised rankings, unevidenced statistics, invented financials, your
own prohibited claims, unauthorised pricing, and a missing opt-out token. If a
check fails, the generated copy is **discarded** and the plainer template
output is used instead. A duller true message beats a polished false one.

A price reaches the writer only for a service explicitly marked quotable.

### Compliance assumes nothing

The platform does not assume cold B2B email is lawful anywhere. Every country
starts at "requires review" until someone records a decision; every campaign
must name a lawful basis and complete a Legitimate Interests Assessment if it
relies on one; sender identification and unsubscribe wording are required before
launch; and anything a reasonable practitioner would want a lawyer to see is
flagged rather than waved through. None of this is legal advice — it is a
control surface for decisions your organisation makes and records.

Suppression is absolute and has no override: the check runs immediately before
every single send. Erasure keeps a tombstone and a suppression entry, because
deleting the row outright would let the same person be re-imported and mailed
again next week.

### Open rate is not treated as a measure

Opens are recorded where a provider reports them, and deliberately excluded from
every headline figure and every recommendation. Mail privacy features pre-fetch
images, so an "open" may be a machine rather than a person. Replies, positive
replies and meetings booked are measured instead, and the Deliverability screen
says so where the number appears.

### The agent proposes; a person disposes

Every action the AI Sales Agent takes is written to `agent_actions` before it
has any effect. Research, scoring and drafting it does itself, because none of
that reaches the customer. Quoting a price, offering a discount, agreeing terms,
creating an opportunity and writing to a calendar are marked
`needsHumanAuthorisation` and cannot execute until approved.

---

## Checks

```bash
npm run check
```

Runs the typechecker, the linter and four behavioural suites against the real
engines:

| Suite | What it proves |
|---|---|
| `check:search` | Prompts compile to the right filters; seller-offer phrases and unmappable criteria are reported rather than dropped; a product name like "Shopify" is not read as an industry |
| `check:classifier` | 34 realistic replies classify correctly; an opt-out buried in a decline still suppresses; a plain decline does not; an out-of-office pauses rather than stops |
| `check:availability` | Wall-clock availability windows resolve correctly across daylight-saving boundaries, half-hour zones and zones either side of UTC |
| `check:credits` | Reservations do not debit; failed and empty retrievals are never charged; partial delivery charges only for what arrived; releases cannot go negative; overspend is refused up front |
| `check:brand` | Only evidenced, in-date claims reach the outreach writer; an expired or unevidenced claim is withheld whatever its flags say; the review engine catches counts, superlatives, guarantees, credentials, percentages and endorsements without flagging honest copy |
| `check:compliance` | Suppression survives case and padding; a campaign cannot launch without a lawful basis or into an unreviewed country; the send gate refuses suppressed contacts; outreach guardrails reject invented familiarity, guarantees and missing opt-outs while passing honest copy |

---

## Going to production

1. **Database.** Provision Postgres (Neon or Prisma Postgres through the Vercel
   Marketplace), set `DATABASE_URL`, run `npm run db:migrate`. The schema and
   SQL are unchanged — the embedded database is real Postgres.
2. **Data provider.** Add credentials for at least one licensed provider.
   Until then, Lead Finder searches only records you already hold.
3. **Model.** Set `AI_GATEWAY_API_KEY` for the AI paths. Everything works
   without it.
4. **Sending.** Connect a mailbox, add a dedicated outbound domain, fix the DNS
   recommendations on the Deliverability screen, then set
   `MARKETERLABS_LIVE_SENDING=1`.
5. **The engine is already scheduled.** `vercel.json` declares a Vercel
   Schedule that runs the send tick every five minutes during UK working
   hours. It is a *private* function, so only Vercel's scheduler can invoke
   it — there is no public URL and no shared secret to rotate. It processes
   every organisation with a running campaign, and every send still passes
   the full permission check immediately before it goes out. Adjust the
   cadence in `vercel.json`, or run it on demand with
   `vercel schedules invoke outbound-send-tick`.
6. **Authentication.** Identity resolution lives in one place,
   `lib/services/session.ts`. Everything downstream already takes
   `organisationId` and `userId` as arguments, so dropping in a real identity
   provider is a change to that file alone.

---

## Layout

```
app/
  (app)/            Every screen, grouped by the navigation sections
  api/export        CSV export, honouring per-field export restrictions
  api/outbound/tick The send engine's private scheduled entry point
  book/[slug]       Public booking page, no login required
  unsubscribe/      Public one-click opt-out, no login required
  actions.ts        Server actions, each re-checking its own capability
lib/
  providers/        Data, verification, sending and calendar adapters
  ai/               NL search, scoring, research, outreach, replies, voice,
                    brand audit, brand review
  outbound/engine   Permission checks, rendering, sending, inbound, health
  compliance/       Lawful basis, suppression, retention, DSARs
  credits/          Estimates, reservations, the ledger
  deliverability/   SPF, DKIM, DMARC
  services/         Brand, prospecting, enrichment, campaigns, availability,
                    the sales agent
  db/               Drizzle schema, dual-driver client, migrations, seed
scripts/            The behavioural checks
```

## Integration points for the rest of Marketer Labs

Events are raised to an outbox (`automation_events`) and delivered to
subscribers, so a failing webhook neither loses the event nor fails the
operation that raised it. Subscribers can be internal departments or external
URLs.

`prospect.discovered` · `prospect.enriched` · `prospect.scored` ·
`prospect.research_completed` · `campaign.launched` · `campaign.paused` ·
`campaign.completed` · `email.sent` · `email.bounced` · `reply.received` ·
`reply.classified_interested` · `meeting.booked` · `deal.created` ·
`deal.stage_changed` · `deal.won` · `deal.lost` · `unsubscribe.received` ·
`compliance.flag_raised` · `credits.low`

Brand Intelligence supplies the brand profile and services every AI feature is
grounded in. Revenue Intelligence reads `deals.sourceCampaignId` and
`wonRevenue` for attribution. The Agency Command Centre uses the
`organisations.parentOrganisationId` hierarchy to manage client workspaces.
