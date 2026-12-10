import Link from "next/link";
import { and, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  campaigns,
  companies,
  contacts,
  deals,
  enrichmentJobs,
  leadScores,
  mailboxes,
  tasks,
  threads,
} from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { campaignMetrics } from "@/lib/services/campaigns";
import { Badge, Card, CardHeader, Empty, LinkButton, Meter, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { formatDateTime, formatMoney, formatNumber, formatPercent, humanise } from "@/lib/format";

export default async function OverviewPage() {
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
    dealRows,
    openTasks,
    recentActivity,
    runningJobs,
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
      .select({ stage: deals.stage, total: count(), value: sql<number>`coalesce(sum(${deals.value}),0)::int` })
      .from(deals)
      .where(eq(deals.organisationId, org))
      .groupBy(deals.stage),
    db
      .select({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, priority: tasks.priority, kind: tasks.kind })
      .from(tasks)
      .where(and(eq(tasks.organisationId, org), inArray(tasks.status, ["open", "in_progress"])))
      .orderBy(sql`${tasks.dueAt} asc nulls last`)
      .limit(6),
    db
      .select()
      .from(activities)
      .where(eq(activities.organisationId, org))
      .orderBy(desc(activities.occurredAt))
      .limit(12),
    db
      .select()
      .from(enrichmentJobs)
      .where(and(eq(enrichmentJobs.organisationId, org), inArray(enrichmentJobs.status, ["queued", "running"])))
      .limit(3),
    campaignMetrics(org),
  ]);

  const totalScored = scoredRows.reduce((sum, r) => sum + Number(r.total), 0);
  const strongFits = scoredRows
    .filter((r) => r.qualification === "ideal_fit" || r.qualification === "strong_fit")
    .reduce((sum, r) => sum + Number(r.total), 0);
  const averageScore = totalScored
    ? Math.round(scoredRows.reduce((sum, r) => sum + (r.avg ?? 0) * Number(r.total), 0) / totalScored)
    : 0;

  const running = campaignRows.find((c) => c.status === "running");
  const interested = openThreads
    .filter((t) => t.category === "interested" || t.category === "meeting_requested")
    .reduce((sum, t) => sum + Number(t.total), 0);
  const unhealthyMailboxes = mailboxRows.filter((m) => m.healthState === "at_risk" || m.healthState === "halted");
  const pipelineValue = dealRows
    .filter((d) => !["won", "lost"].includes(d.stage))
    .reduce((sum, d) => sum + Number(d.value), 0);
  const won = dealRows.find((d) => d.stage === "won");

  return (
    <>
      <PageHeader
        eyebrow="Lead Intelligence"
        title={`${session.organisationName} overview`}
        description="Where your prospecting, outbound and pipeline stand right now. Every figure below links to the screen it came from."
        actions={
          <>
            <LinkButton href="/lead-finder" variant="primary">
              Find prospects
            </LinkButton>
            <LinkButton href="/agent">Sales agent</LinkButton>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Companies" value={formatNumber(Number(companyCount[0]?.total ?? 0))} sub="held in your database" />
        <Stat
          label="Contacts"
          value={formatNumber(Number(contactCount[0]?.total ?? 0))}
          sub={`${formatNumber(Number(reachableCount[0]?.total ?? 0))} with a usable address`}
        />
        <Stat
          label="Strong fits"
          value={formatNumber(strongFits)}
          tone={strongFits > 0 ? "positive" : "neutral"}
          sub={totalScored ? `of ${formatNumber(totalScored)} scored, avg ${averageScore}` : "nothing scored yet"}
        />
        <Stat
          label="Replies waiting"
          value={formatNumber(interested)}
          tone={interested > 0 ? "accent" : "neutral"}
          sub="interested or asking to meet"
        />
        <Stat
          label="Pipeline"
          value={formatMoney(pipelineValue, "GBP", { compact: true })}
          sub={`${formatNumber(dealRows.filter((d) => !["won", "lost"].includes(d.stage)).reduce((s, d) => s + Number(d.total), 0))} open deals`}
        />
        <Stat
          label="Won"
          value={formatMoney(Number(won?.value ?? 0), "GBP", { compact: true })}
          tone={Number(won?.total ?? 0) > 0 ? "positive" : "neutral"}
          sub={`${formatNumber(Number(won?.total ?? 0))} closed`}
        />
      </div>

      {unhealthyMailboxes.length > 0 && (
        <div className="mt-4">
          <Card>
            <CardHeader
              title="Sending health needs attention"
              description="A mailbox in this state is damaging your deliverability for everything else you send."
              action={<LinkButton href="/deliverability">Open deliverability</LinkButton>}
            />
            <ul className="flex flex-col gap-2">
              {unhealthyMailboxes.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="font-medium">{m.fromAddress}</span>
                  <span className="flex items-center gap-2">
                    <Badge tone={m.healthState === "halted" ? "critical" : "caution"}>{humanise(m.healthState)}</Badge>
                    <span className="text-muted">{m.healthNote}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Outbound performance"
            description="Replies and meetings, not opens. Mail privacy features pre-fetch images, so an open may be a machine rather than a person."
            action={<LinkButton href="/campaigns">Campaigns</LinkButton>}
          />
          {metrics.emailsSent === 0 ? (
            <Empty
              title="Nothing has been sent yet"
              detail="Build a list in Lead Finder, create a campaign, then clear its compliance checks to launch. The engine will show every send here."
              action={<LinkButton href="/lead-finder" variant="primary">Start with Lead Finder</LinkButton>}
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Contacted" value={formatNumber(metrics.prospectsContacted)} sub="distinct prospects" />
              <Stat label="Sent" value={formatNumber(metrics.emailsSent)} sub={`${formatNumber(metrics.delivered)} confirmed delivered`} />
              <Stat
                label="Bounced"
                value={formatPercent(metrics.bounceRate)}
                tone={metrics.bounceRate > 0.03 ? "critical" : metrics.bounceRate > 0.02 ? "caution" : "positive"}
                sub={`${formatNumber(metrics.bounced)} addresses`}
              />
              <Stat
                label="Replied"
                value={formatPercent(metrics.replyRate)}
                tone={metrics.replyRate >= 0.04 ? "positive" : metrics.replyRate >= 0.02 ? "info" : "caution"}
                sub={`${formatNumber(metrics.replies)} replies`}
              />
              <Stat
                label="Positive"
                value={formatNumber(metrics.positiveReplies)}
                tone={metrics.positiveReplies > 0 ? "positive" : "neutral"}
                sub={formatPercent(metrics.positiveReplyRate)}
              />
              <Stat label="Meetings" value={formatNumber(metrics.meetingsBooked)} tone={metrics.meetingsBooked ? "positive" : "neutral"} sub="booked or held" />
              <Stat
                label="Unsubscribed"
                value={formatNumber(metrics.unsubscribes)}
                tone={metrics.unsubscribeRate > 0.01 ? "caution" : "neutral"}
                sub={formatPercent(metrics.unsubscribeRate)}
              />
              <Stat
                label="Complaints"
                value={formatNumber(metrics.complaints)}
                tone={metrics.complaints > 0 ? "critical" : "positive"}
                sub="spam reports"
              />
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Lead quality" description="How your scored companies fall against your ideal customer profile." action={<LinkButton href="/companies">Companies</LinkButton>} />
          {!totalScored ? (
            <Empty
              title="No companies scored yet"
              detail="Scoring reads your brand profile's ideal customer profile and the data held on each company, then explains the number it gives."
              action={<LinkButton href="/companies">Score companies</LinkButton>}
            />
          ) : (
            <ul className="flex flex-col gap-2.5">
              {["ideal_fit", "strong_fit", "possible_fit", "weak_fit", "not_a_fit", "insufficient_data"].map((q) => {
                const row = scoredRows.find((r) => r.qualification === q);
                const total = Number(row?.total ?? 0);
                if (!total) return null;
                return (
                  <li key={q}>
                    <div className="mb-1 flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium">{humanise(q)}</span>
                      <span className="tnum text-[12px] text-muted">
                        {formatNumber(total)} · avg {row?.avg ?? 0}
                      </span>
                    </div>
                    <Meter
                      value={(total / totalScored) * 100}
                      showValue={false}
                      tone={q === "ideal_fit" ? "positive" : q === "strong_fit" ? "accent" : q === "insufficient_data" ? "neutral" : "info"}
                      label={`${humanise(q)}: ${total} of ${totalScored} scored companies`}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Next actions" description="Open tasks, soonest first." action={<LinkButton href="/tasks">All tasks</LinkButton>} />
          {!openTasks.length ? (
            <Empty title="No open tasks" detail="The sales agent creates tasks from its recommendations once you approve them." />
          ) : (
            <ul className="flex flex-col divide-y divide-line/60">
              {openTasks.map((t) => (
                <li key={t.id} className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <span className="min-w-0 text-[12.5px] leading-snug">{t.title}</span>
                  <span className="shrink-0">
                    {t.priority === "high" ? <Badge tone="caution">High</Badge> : <Badge tone="neutral">{humanise(t.kind)}</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Inbox" description="Open conversations by category." action={<LinkButton href="/inbox">Master Inbox</LinkButton>} />
          {!openThreads.length ? (
            <Empty title="No conversations yet" detail="Replies to your campaigns arrive here, classified, with a draft response held for your approval." />
          ) : (
            <ul className="flex flex-col gap-1.5">
              {openThreads
                .sort((a, b) => Number(b.total) - Number(a.total))
                .map((t) => (
                  <li key={t.category} className="flex items-center justify-between gap-2 text-[12.5px]">
                    <Badge
                      tone={
                        t.category === "interested" || t.category === "meeting_booked"
                          ? "positive"
                          : t.category === "meeting_requested"
                            ? "accent"
                            : t.category === "unsubscribe" || t.category === "bounce"
                              ? "critical"
                              : t.category === "not_interested"
                                ? "caution"
                                : "neutral"
                      }
                    >
                      {humanise(t.category)}
                    </Badge>
                    <span className="tnum font-semibold">{formatNumber(Number(t.total))}</span>
                  </li>
                ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Status" description="What is configured and what is running." />
          <dl className="flex flex-col gap-0">
            <div className="flex items-center justify-between border-b border-line/60 py-1.5 text-[12.5px]">
              <dt className="text-faint">Campaigns running</dt>
              <dd className="font-semibold">{formatNumber(Number(running?.total ?? 0))}</dd>
            </div>
            <div className="flex items-center justify-between border-b border-line/60 py-1.5 text-[12.5px]">
              <dt className="text-faint">Mailboxes connected</dt>
              <dd className="font-semibold">
                {formatNumber(mailboxRows.filter((m) => m.status === "connected").length)} of {formatNumber(mailboxRows.length)}
              </dd>
            </div>
            <div className="flex items-center justify-between border-b border-line/60 py-1.5 text-[12.5px]">
              <dt className="text-faint">Enrichment jobs running</dt>
              <dd className="font-semibold">{formatNumber(runningJobs.length)}</dd>
            </div>
            <div className="flex items-center justify-between py-1.5 text-[12.5px]">
              <dt className="text-faint">Open opportunities</dt>
              <dd className="font-semibold">
                {formatNumber(dealRows.filter((d) => !["won", "lost"].includes(d.stage)).reduce((s, d) => s + Number(d.total), 0))}
              </dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <LinkButton href="/settings/integrations" variant="ghost">
              Integrations
            </LinkButton>
            <LinkButton href="/settings/compliance" variant="ghost">
              Compliance
            </LinkButton>
          </div>
        </Card>
      </div>

      <div className="mt-4">
        <Card>
          <CardHeader title="Recent activity" description="Everything the platform has done, newest first." />
          {!recentActivity.length ? (
            <Empty title="Nothing has happened yet" detail="Activity is recorded for every enrichment, score, send, reply and stage change." />
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Event</Th>
                  <Th>What happened</Th>
                  <Th>By</Th>
                </tr>
              </thead>
              <tbody>
                {recentActivity.map((a) => (
                  <tr key={a.id}>
                    <Td className="whitespace-nowrap text-muted">{formatDateTime(a.occurredAt)}</Td>
                    <Td>
                      <Badge tone={a.type.includes("bounce") || a.type.includes("suppressed") ? "critical" : a.type.includes("won") ? "positive" : "neutral"}>
                        {humanise(a.type)}
                      </Badge>
                    </Td>
                    <Td>{a.summary}</Td>
                    <Td className="text-muted">{a.actorType === "ai_agent" ? "Sales agent" : humanise(a.actorType)}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>
      </div>

      <p className="mt-6 text-[12px] leading-relaxed text-faint">
        Prospect data is held under the terms of whichever provider supplied it. Every field records its source,
        retrieval date, confidence and usage restrictions — see any company record, or{" "}
        <Link href="/settings/compliance" className="underline decoration-line-strong underline-offset-2 hover:text-ink">
          compliance settings
        </Link>
        .
      </p>
    </>
  );
}
