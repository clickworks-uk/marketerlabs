import Link from "next/link";
import { and, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  agentActions,
  campaigns,
  companies,
  contacts,
  deals,
  leadScores,
  mailboxes,
  tasks,
  threads,
} from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { campaignMetrics } from "@/lib/services/campaigns";
import { aiEnabled } from "@/lib/config";
import { Badge, Card, Empty, LinkButton, PageHeader, Stat, inputClass } from "@/components/ui";
import { formatDateTime, formatMoney, formatNumber, humanise } from "@/lib/format";

/**
 * Home, arranged the way Muse arranges its main surface: not a dashboard of
 * figures but one place where the agent tells you what it has found, and you
 * answer it. The numbers are still here, moved below the feed, because a count
 * of companies is a fact you look up rather than a thing that needs you.
 *
 * Every card in the feed is something that already exists in the database and
 * is genuinely waiting on a person. Nothing is invented to fill the space, and
 * nothing is made to sound more urgent than it is — if there is nothing to
 * decide, the feed says so rather than finding something.
 */
export default async function HomePage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [
    companyCount,
    contactCount,
    reachableCount,
    scoredRows,
    campaignRows,
    mailboxRows,
    openThreads,
    unreadThreads,
    dealRows,
    openTasks,
    proposals,
    metrics,
  ] = await Promise.all([
    db.select({ total: count() }).from(companies).where(eq(companies.organisationId, org)),
    db.select({ total: count() }).from(contacts).where(and(eq(contacts.organisationId, org), eq(contacts.isErased, false))),
    db
      .select({ total: count() })
      .from(contacts)
      .where(
        and(
          eq(contacts.organisationId, org),
          eq(contacts.isErased, false),
          eq(contacts.isSuppressed, false),
          isNotNull(contacts.email),
        ),
      ),
    db
      .select({
        qualification: leadScores.qualification,
        total: count(),
        avg: sql<number>`round(avg(${leadScores.score}))::int`,
      })
      .from(leadScores)
      .where(eq(leadScores.organisationId, org))
      .groupBy(leadScores.qualification),
    db
      .select({ status: campaigns.status, total: count() })
      .from(campaigns)
      .where(eq(campaigns.organisationId, org))
      .groupBy(campaigns.status),
    db.select().from(mailboxes).where(eq(mailboxes.organisationId, org)),
    db
      .select({ category: threads.category, total: count() })
      .from(threads)
      .where(and(eq(threads.organisationId, org), eq(threads.state, "open")))
      .groupBy(threads.category),
    db
      .select({ id: threads.id, subject: threads.subject, category: threads.category, lastMessageAt: threads.lastMessageAt })
      .from(threads)
      .where(and(eq(threads.organisationId, org), eq(threads.hasUnread, true)))
      .orderBy(desc(threads.lastMessageAt))
      .limit(4),
    db
      .select({ stage: deals.stage, total: count(), value: sql<number>`coalesce(sum(${deals.value}),0)::int` })
      .from(deals)
      .where(eq(deals.organisationId, org))
      .groupBy(deals.stage),
    db
      .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, priority: tasks.priority, kind: tasks.kind })
      .from(tasks)
      .where(and(eq(tasks.organisationId, org), inArray(tasks.status, ["open", "in_progress"])))
      .orderBy(sql`${tasks.dueAt} asc nulls last`)
      .limit(4),
    db
      .select({
        id: agentActions.id,
        kind: agentActions.kind,
        rationale: agentActions.rationale,
        needsHumanAuthorisation: agentActions.needsHumanAuthorisation,
        createdAt: agentActions.createdAt,
      })
      .from(agentActions)
      .where(and(eq(agentActions.organisationId, org), inArray(agentActions.state, ["proposed", "requires_authorisation"])))
      .orderBy(desc(agentActions.createdAt))
      .limit(4),
    campaignMetrics(org),
  ]);

  const totalScored = scoredRows.reduce((sum, r) => sum + Number(r.total), 0);
  const strongFits = scoredRows
    .filter((r) => r.qualification === "ideal_fit" || r.qualification === "strong_fit")
    .reduce((sum, r) => sum + Number(r.total), 0);
  const averageScore = totalScored
    ? Math.round(scoredRows.reduce((sum, r) => sum + (r.avg ?? 0) * Number(r.total), 0) / totalScored)
    : 0;

  const interested = openThreads
    .filter((t) => t.category === "interested" || t.category === "meeting_requested")
    .reduce((sum, t) => sum + Number(t.total), 0);
  const unhealthyMailboxes = mailboxRows.filter((m) => m.healthState === "at_risk" || m.healthState === "halted");
  const openDeals = dealRows.filter((d) => !["won", "lost"].includes(d.stage));
  const pipelineValue = openDeals.reduce((sum, d) => sum + Number(d.value), 0);
  const won = dealRows.find((d) => d.stage === "won");
  const running = campaignRows.find((c) => c.status === "running");

  const feedIsEmpty =
    proposals.length === 0 && unreadThreads.length === 0 && unhealthyMailboxes.length === 0 && openTasks.length === 0;

  return (
    <>
      <PageHeader
        eyebrow="Lead Intelligence"
        /* Not a greeting: userName here is "Account Owner", a role, and
           splitting a role on its first word produced "Good day, Account". */
        title={session.organisationName}
        description="What the sales agent has found, and what is waiting on a decision from you. Figures are below."
        actions={<LinkButton href="/agent">Open the agent</LinkButton>}
      />

      {/* The agent, and the one promise it makes about itself. */}
      <Card className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="font-display mt-px inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink text-[13px] text-raised"
            >
              SA
            </span>
            <div className="min-w-0">
              <p className="font-display text-[14px] tracking-[0.015em]">Sales agent</p>
              <p className="mt-1 max-w-[70ch] text-[12.5px] leading-relaxed text-muted">
                It proposes and never sends. Everything it suggests waits here until you approve it, and anything
                touching price, discount or terms needs your authorisation even then.
              </p>
            </div>
          </div>
          <Badge tone={aiEnabled ? "accent" : "neutral"} title={aiEnabled ? "A language model is configured." : "No model is configured, so the built-in rule engine produces these."}>
            {aiEnabled ? "Model" : "Rules engine"}
          </Badge>
        </div>

        {/* Hands a sentence to Lead Finder. It does not search from here. */}
        <form action="/lead-finder" method="get" className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            name="prompt"
            aria-label="Describe who you want to reach"
            placeholder="Describe who you want to reach, in plain English"
            className={`${inputClass} min-w-[18rem] flex-1 py-2`}
          />
          <button type="submit" className="font-display rounded-full bg-ink px-4 py-2 text-[11px] uppercase tracking-[0.12em] text-raised transition-opacity hover:opacity-90">
            Take it to Lead Finder
          </button>
        </form>
        <p className="mt-2 text-[11.5px] text-faint">
          This carries your sentence to Lead Finder and stops there. Nothing is searched, bought or sent until you ask
          for it on that screen.
        </p>
      </Card>

      {/* The feed */}
      <h2 className="font-display mb-2.5 text-[9.5px] uppercase tracking-[0.18em] text-faint">Waiting on you</h2>

      {feedIsEmpty ? (
        <Empty
          title="Nothing is waiting on a decision"
          detail="No proposals, no unread replies, no sending problems and no open tasks. When any of those appear they will be here, newest first."
          action={<LinkButton href="/lead-finder" variant="primary">Find prospects</LinkButton>}
        />
      ) : (
        <ul className="flex flex-col gap-2.5">
          {unhealthyMailboxes.map((m) => (
            <FeedCard
              key={m.id}
              eyebrow="Sending health"
              tone="critical"
              title={`${m.fromAddress} is ${humanise(m.healthState).toLowerCase()}`}
              body={m.healthNote ?? "A mailbox in this state damages deliverability for everything else you send."}
              href="/deliverability"
              action="Open deliverability"
            />
          ))}

          {proposals.map((p) => (
            <FeedCard
              key={p.id}
              eyebrow={humanise(p.kind)}
              tone={p.needsHumanAuthorisation ? "caution" : "neutral"}
              title={p.needsHumanAuthorisation ? "Proposed, and needs your authorisation" : "Proposed, waiting for your approval"}
              body={p.rationale}
              meta={formatDateTime(p.createdAt)}
              href="/agent"
              action="Review it"
            />
          ))}

          {unreadThreads.map((t) => (
            <FeedCard
              key={t.id}
              eyebrow="Reply"
              tone="neutral"
              title={t.subject ?? "A reply with no subject"}
              body={`Categorised as ${humanise(t.category).toLowerCase()}. Nobody has read it yet.`}
              meta={formatDateTime(t.lastMessageAt)}
              href="/inbox"
              action="Open the inbox"
            />
          ))}

          {openTasks.map((t) => (
            <FeedCard
              key={t.id}
              eyebrow={humanise(t.kind)}
              tone="neutral"
              title={t.title}
              body={t.dueAt ? `Due ${formatDateTime(t.dueAt)}.` : "No due date set."}
              meta={humanise(t.priority)}
              href="/tasks"
              action="Open tasks"
            />
          ))}
        </ul>
      )}

      {/* The figures, kept but demoted: these are things you look up. */}
      <h2 className="font-display mt-7 mb-2.5 text-[9.5px] uppercase tracking-[0.18em] text-faint">Where things stand</h2>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Companies" value={formatNumber(Number(companyCount[0]?.total ?? 0))} sub="held in your database" />
        <Stat
          label="Contacts"
          value={formatNumber(Number(contactCount[0]?.total ?? 0))}
          sub={`${formatNumber(Number(reachableCount[0]?.total ?? 0))} with a usable address`}
        />
        <Stat
          label="Strong fits"
          value={formatNumber(strongFits)}
          sub={totalScored ? `of ${formatNumber(totalScored)} scored, avg ${averageScore}` : "nothing scored yet"}
        />
        <Stat label="Replies waiting" value={formatNumber(interested)} sub="interested or asking to meet" />
        <Stat
          label="Pipeline"
          value={formatMoney(pipelineValue, "GBP", { compact: true })}
          sub={`${formatNumber(openDeals.reduce((s, d) => s + Number(d.total), 0))} open deals`}
        />
        <Stat
          label="Won"
          value={formatMoney(Number(won?.value ?? 0), "GBP", { compact: true })}
          sub={`${formatNumber(Number(won?.total ?? 0))} closed`}
        />
      </div>

      <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
        {metrics.emailsSent === 0
          ? "Nothing has been sent yet, so there are no outbound results to report."
          : `${formatNumber(metrics.emailsSent)} sent, ${formatNumber(metrics.replies)} replies. Opens are not counted here: mail privacy features pre-fetch images, so an open may be a machine rather than a person.`}
        {running ? ` ${formatNumber(Number(running.total))} campaign${Number(running.total) === 1 ? "" : "s"} running.` : ""}
      </p>
    </>
  );
}

/**
 * One thing waiting on a person.
 *
 * The eyebrow says what kind of thing it is, the body says what is actually
 * recorded about it, and the link goes to the screen where the decision is
 * made — never a button here that commits anything, because this surface is
 * for reading.
 */
function FeedCard({
  eyebrow,
  tone,
  title,
  body,
  meta,
  href,
  action,
}: {
  eyebrow: string;
  tone: "neutral" | "caution" | "critical";
  title: string;
  body: string;
  meta?: string;
  href: string;
  action: string;
}) {
  return (
    <li>
      <Card padded={false}>
        <Link href={href} className="block px-4 py-3.5 transition-colors hover:bg-sunken">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tone}>{eyebrow}</Badge>
            {meta ? <span className="tnum text-[11px] text-faint">{meta}</span> : null}
            <span className="font-display ml-auto text-[10px] uppercase tracking-[0.12em] text-muted">{action}</span>
          </div>
          <p className="font-display mt-2 text-[14px] leading-snug tracking-[0.015em]">{title}</p>
          <p className="mt-1.5 max-w-[86ch] text-[12.5px] leading-relaxed text-muted">{body}</p>
        </Link>
      </Card>
    </li>
  );
}
