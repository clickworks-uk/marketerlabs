import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { campaigns, mailboxes, prospectLists } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  activeCountForCampaign,
  enrolledCountForCampaign,
  replyCountForCampaign,
  sentCountForCampaign,
  skippedCountForCampaign,
  stepCountForCampaign,
} from "@/lib/db/subqueries";
import { campaignMetrics } from "@/lib/services/campaigns";
import { createCampaignAction, runSendTickAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Notice,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber, formatPercent, humanise } from "@/lib/format";
import { config } from "@/lib/config";

const STATUS_TONE = {
  draft: "neutral",
  scheduled: "info",
  running: "positive",
  paused: "caution",
  stopped: "critical",
  completed: "neutral",
} as const;

export default async function CampaignsPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [rows, lists, mailboxRows, overall] = await Promise.all([
    db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        objective: campaigns.objective,
        status: campaigns.status,
        lawfulBasis: campaigns.lawfulBasis,
        complianceFlags: campaigns.complianceFlags,
        startsAt: campaigns.startsAt,
        listName: prospectLists.name,
        enrolled: enrolledCountForCampaign(),
        active: activeCountForCampaign(),
        skipped: skippedCountForCampaign(),
        sent: sentCountForCampaign(),
        replies: replyCountForCampaign(),
        steps: stepCountForCampaign(),
      })
      .from(campaigns)
      .leftJoin(prospectLists, eq(campaigns.listId, prospectLists.id))
      .where(eq(campaigns.organisationId, org))
      .orderBy(desc(campaigns.createdAt)),
    db.select({ id: prospectLists.id, name: prospectLists.name }).from(prospectLists).where(eq(prospectLists.organisationId, org)),
    db.select().from(mailboxes).where(eq(mailboxes.organisationId, org)),
    campaignMetrics(org),
  ]);

  const connectedMailboxes = mailboxRows.filter((m) => m.status === "connected");
  const dueNow = rows.filter((r) => r.status === "running").reduce((sum, r) => sum + r.active, 0);

  return (
    <>
      <PageHeader
        eyebrow="Outbound"
        title="Campaigns"
        description="Cold email campaigns. Each one records its own lawful basis, permitted countries and sender identification, and cannot launch until those clear."
        actions={
          dueNow > 0 ? (
            <form action={runSendTickAction}>
              <button type="submit" className={buttonClass("primary")}>
                Process {formatNumber(dueNow)} due now
              </button>
            </form>
          ) : null
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Contacted" value={formatNumber(overall.prospectsContacted)} />
        <Stat label="Sent" value={formatNumber(overall.emailsSent)} />
        <Stat label="Replies" value={formatNumber(overall.replies)} sub={formatPercent(overall.replyRate)} tone={overall.replies ? "accent" : "neutral"} />
        <Stat label="Positive" value={formatNumber(overall.positiveReplies)} tone={overall.positiveReplies ? "positive" : "neutral"} />
        <Stat label="Meetings" value={formatNumber(overall.meetingsBooked)} tone={overall.meetingsBooked ? "positive" : "neutral"} />
        <Stat
          label="Bounce rate"
          value={formatPercent(overall.bounceRate)}
          tone={overall.bounceRate > 0.03 ? "critical" : overall.bounceRate > 0.02 ? "caution" : "positive"}
        />
      </div>

      {!connectedMailboxes.length && (
        <div className="mb-4">
          <Notice tone="caution" title="No mailbox is connected">
            A campaign cannot send without one. Set one up under{" "}
            <Link href="/infrastructure" className="underline underline-offset-2">
              Sending Infrastructure
            </Link>
            .
          </Notice>
        </div>
      )}

      <Card>
        <CardHeader title="All campaigns" />
        {!rows.length ? (
          <Empty title="No campaigns yet" detail="Create one below, point it at a list, write the sequence, then clear its compliance checks to launch." />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>Campaign</Th>
                <Th>Status</Th>
                <Th>Compliance</Th>
                <Th align="right">Prospects</Th>
                <Th align="right">Sent</Th>
                <Th align="right">Replies</Th>
                <Th>Started</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const blockers = row.complianceFlags.filter((f) => f.severity === "blocker").length;
                return (
                  <tr key={row.id} className="align-top">
                    <Td>
                      <Link href={`/campaigns/${row.id}`} className="font-medium hover:text-accent hover:underline">
                        {row.name}
                      </Link>
                      <div className="mt-0.5 text-[11.5px] text-faint">
                        {humanise(row.objective)} · {row.steps} step{row.steps === 1 ? "" : "s"}
                        {row.listName ? ` · ${row.listName}` : " · no list"}
                      </div>
                    </Td>
                    <Td>
                      <Badge tone={STATUS_TONE[row.status] ?? "neutral"}>{humanise(row.status)}</Badge>
                    </Td>
                    <Td>
                      {blockers > 0 ? (
                        <Badge tone="critical">{blockers} blocker{blockers === 1 ? "" : "s"}</Badge>
                      ) : row.lawfulBasis === "not_assessed" ? (
                        <Badge tone="caution">basis not set</Badge>
                      ) : (
                        <Badge tone="positive">{humanise(row.lawfulBasis)}</Badge>
                      )}
                    </Td>
                    <Td align="right" className="tnum">
                      {formatNumber(row.enrolled)}
                      {row.skipped > 0 ? (
                        <div className="text-[10.5px] font-normal text-caution">{formatNumber(row.skipped)} skipped</div>
                      ) : null}
                    </Td>
                    <Td align="right" className="tnum">{formatNumber(row.sent)}</Td>
                    <Td align="right" className="tnum">{formatNumber(row.replies)}</Td>
                    <Td className="whitespace-nowrap text-muted">{formatDate(row.startsAt)}</Td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </Card>

      <div className="mt-4">
        <Card>
          <CardHeader title="New campaign" />
          <form action={createCampaignAction} className="flex flex-wrap items-end gap-3">
            <Field label="Name" htmlFor="campaignName">
              <input id="campaignName" name="name" required className={inputClass} placeholder="West Midlands garages — Q1" />
            </Field>
            <Field label="Objective" htmlFor="objective">
              <select id="objective" name="objective" className={selectClass}>
                <option value="book_meeting">Book a meeting</option>
                <option value="start_conversation">Start a conversation</option>
                <option value="promote_service">Promote a service</option>
                <option value="re_engage">Re-engage</option>
                <option value="event_invite">Event invitation</option>
              </select>
            </Field>
            <Field label="Prospect list" htmlFor="campaignList">
              <select id="campaignList" name="listId" className={selectClass} defaultValue="">
                <option value="">Choose later</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Send from" htmlFor="campaignMailbox">
              <select id="campaignMailbox" name="mailboxId" className={selectClass} defaultValue="">
                <option value="">Choose later</option>
                {mailboxRows.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fromAddress} {m.status !== "connected" ? `(${m.status})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <button type="submit" className={buttonClass("primary")}>
              Create campaign
            </button>
          </form>
        </Card>
      </div>

      {!config.liveSending && (
        <p className="mt-4 text-[12px] leading-relaxed text-faint">
          Live sending is off, so everything above runs in rehearsal: messages are rendered, queued, counted against
          mailbox limits and recorded, but never handed to a provider. This is the default so that a half-configured
          installation cannot mail real people.
        </p>
      )}
    </>
  );
}
