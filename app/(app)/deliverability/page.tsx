import Link from "next/link";
import { and, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { emailEvents, mailboxes, sendingDomains } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { recheckDomainAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  LinkButton,
  Meter,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  TableWrap,
  Td,
  Th,
  UnreliableMetric,
  buttonClass,
} from "@/components/ui";
import { daysAgo, formatDateTime, formatNumber, formatPercent, humanise } from "@/lib/format";

export default async function DeliverabilityPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;
  const since = daysAgo(30);

  const [domains, boxes, events, recentFailures] = await Promise.all([
    db.select().from(sendingDomains).where(eq(sendingDomains.organisationId, org)),
    db.select().from(mailboxes).where(eq(mailboxes.organisationId, org)),
    db
      .select({ type: emailEvents.type, total: sql<number>`count(*)::int` })
      .from(emailEvents)
      .where(and(eq(emailEvents.organisationId, org), gte(emailEvents.occurredAt, since)))
      .groupBy(emailEvents.type),
    db
      .select({
        id: emailEvents.id,
        type: emailEvents.type,
        bounceType: emailEvents.bounceType,
        detail: emailEvents.detail,
        occurredAt: emailEvents.occurredAt,
      })
      .from(emailEvents)
      .where(and(eq(emailEvents.organisationId, org), sql`${emailEvents.type} in ('bounced','complained','failed','deferred')`))
      .orderBy(sql`${emailEvents.occurredAt} desc`)
      .limit(20),
  ]);

  const counts = new Map(events.map((e) => [e.type, e.total]));
  const sent = (counts.get("sent") ?? 0) + (counts.get("delivered") ?? 0);
  const bounced = counts.get("bounced") ?? 0;
  const complained = counts.get("complained") ?? 0;
  const unsubscribed = counts.get("unsubscribed") ?? 0;
  const opened = counts.get("opened") ?? 0;

  const rate = (n: number) => (sent > 0 ? n / sent : 0);
  const allRecommendations = domains.flatMap((d) => d.recommendations.map((r) => ({ ...r, domain: d.domain, domainId: d.id })));
  const critical = allRecommendations.filter((r) => r.severity === "critical");

  return (
    <>
      <PageHeader
        eyebrow="Outbound"
        title="Deliverability"
        description="Authentication, sending reputation and the numbers that actually predict whether your mail arrives."
        actions={<LinkButton href="/infrastructure">Sending infrastructure</LinkButton>}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Sent (30 days)" value={formatNumber(sent)} />
        <Stat
          label="Bounce rate"
          value={formatPercent(rate(bounced))}
          tone={rate(bounced) >= 0.05 ? "critical" : rate(bounced) >= 0.03 ? "caution" : "positive"}
          sub={`${formatNumber(bounced)} bounces · 3% is the warning line`}
        />
        <Stat
          label="Complaint rate"
          value={formatPercent(rate(complained), 2)}
          tone={rate(complained) >= 0.003 ? "critical" : rate(complained) > 0 ? "caution" : "positive"}
          sub={`${formatNumber(complained)} complaints · 0.3% halts sending`}
        />
        <Stat
          label="Unsubscribe rate"
          value={formatPercent(rate(unsubscribed))}
          tone={rate(unsubscribed) > 0.01 ? "caution" : "neutral"}
          sub={`${formatNumber(unsubscribed)} opt-outs`}
        />
        <Stat
          label="Authenticated domains"
          value={`${formatNumber(domains.filter((d) => d.spfStatus === "pass" && d.dkimStatus === "pass" && d.dmarcStatus === "pass").length)} / ${formatNumber(domains.length)}`}
          tone={domains.length && domains.every((d) => d.spfStatus === "pass") ? "positive" : "caution"}
          sub="SPF, DKIM and DMARC all passing"
        />
      </div>

      {critical.length > 0 && (
        <div className="mb-4">
          <Notice tone="critical" title={`${critical.length} critical authentication problem${critical.length === 1 ? "" : "s"}`}>
            Mail from a domain without working SPF, DKIM and DMARC is far more likely to be filtered or rejected
            outright. Fix these before increasing volume.
          </Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader title="Domain authentication" description="Checked live. Each recommendation names the exact record to publish." />
            {!domains.length ? (
              <Empty
                title="No sending domains"
                detail="Add the domain you send from so its DNS can be checked."
                action={<LinkButton href="/infrastructure" variant="primary">Add a domain</LinkButton>}
              />
            ) : (
              <ul className="flex flex-col gap-4">
                {domains.map((domain) => (
                  <li key={domain.id}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[13px] font-semibold">{domain.domain}</span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={domain.spfStatus === "pass" ? "positive" : domain.spfStatus === "unchecked" ? "neutral" : "critical"}>
                          SPF {humanise(domain.spfStatus)}
                        </Badge>
                        <Badge tone={domain.dkimStatus === "pass" ? "positive" : domain.dkimStatus === "unchecked" ? "neutral" : "critical"}>
                          DKIM {humanise(domain.dkimStatus)}
                        </Badge>
                        <Badge tone={domain.dmarcStatus === "pass" ? "positive" : domain.dmarcStatus === "unchecked" ? "neutral" : "critical"}>
                          DMARC {domain.dmarcStatus === "pass" ? `p=${domain.dmarcPolicy}` : humanise(domain.dmarcStatus)}
                        </Badge>
                        <form action={recheckDomainAction}>
                          <input type="hidden" name="domainId" value={domain.id} />
                          <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                            Re-check
                          </button>
                        </form>
                      </span>
                    </div>

                    {domain.recommendations.length ? (
                      <ul className="flex flex-col gap-2">
                        {domain.recommendations.map((rec, index) => (
                          <li
                            key={`${domain.id}-${index}`}
                            className="relative overflow-hidden rounded-card border border-line bg-sunken py-2 pl-3.5 pr-3"
                          >
                            <Stripe tone={rec.severity === "critical" ? "critical" : rec.severity === "warning" ? "caution" : "info"} />
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="text-[12px] font-semibold">{rec.check}</span>
                              <Badge tone={rec.severity === "critical" ? "critical" : rec.severity === "warning" ? "caution" : "info"}>
                                {rec.severity}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-[12px] leading-snug text-muted">{rec.action}</p>
                            {rec.recordType && rec.host ? (
                              <pre className="mt-1.5 overflow-x-auto rounded-card border border-line bg-raised p-2 font-mono text-[11px] leading-relaxed">
                                {rec.recordType}  {rec.host}
                                {rec.value ? `\n${rec.value}` : ""}
                              </pre>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[12.5px] text-muted">No recommendations — this domain is correctly configured.</p>
                    )}

                    {domain.spfRecord ? (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-[11.5px] text-faint hover:text-ink">Published records</summary>
                        <pre className="mt-1 overflow-x-auto rounded-card border border-line bg-sunken p-2 font-mono text-[10.5px] leading-relaxed">
                          {`SPF   ${domain.spfRecord}`}
                          {domain.dmarcRecord ? `\nDMARC ${domain.dmarcRecord}` : ""}
                          {domain.dkimSelector ? `\nDKIM  selector "${domain.dkimSelector}"` : ""}
                        </pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Recent delivery problems" />
            {!recentFailures.length ? (
              <p className="text-[12.5px] text-muted">No bounces, complaints or failures recorded.</p>
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>When</Th>
                    <Th>Type</Th>
                    <Th>Detail</Th>
                  </tr>
                </thead>
                <tbody>
                  {recentFailures.map((event) => (
                    <tr key={event.id}>
                      <Td className="whitespace-nowrap text-muted">{formatDateTime(event.occurredAt)}</Td>
                      <Td>
                        <Badge tone={event.type === "complained" || event.type === "bounced" ? "critical" : "caution"}>
                          {humanise(event.type)}
                          {event.bounceType ? ` (${event.bounceType})` : ""}
                        </Badge>
                      </Td>
                      <Td className="text-[12px] text-muted">{event.detail}</Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Mailbox health" description="Recomputed from real events, not a vanity score." />
            {!boxes.length ? (
              <p className="text-[12.5px] text-muted">No mailboxes configured.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {boxes.map((box) => (
                  <li key={box.id}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-[11.5px]">{box.fromAddress}</span>
                      <Badge
                        tone={
                          box.healthState === "healthy"
                            ? "positive"
                            : box.healthState === "watch"
                              ? "info"
                              : box.healthState === "at_risk"
                                ? "caution"
                                : "critical"
                        }
                      >
                        {humanise(box.healthState)}
                      </Badge>
                    </div>
                    <div className="mt-1">
                      <Meter
                        value={Math.max(0, 100 - box.bounceRate * 1000 - box.complaintRate * 10000)}
                        showValue={false}
                        label={`${box.fromAddress} health`}
                      />
                    </div>
                    <p className="mt-0.5 text-[11px] text-faint">
                      {formatNumber(box.sentToday)} of {formatNumber(box.dailySendLimit)} sent today · bounce{" "}
                      {formatPercent(box.bounceRate)} · complaints {formatPercent(box.complaintRate, 2)}
                    </p>
                    {box.healthNote ? (
                      <p className="mt-0.5 text-[11px] leading-snug text-critical">{box.healthNote}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Open rate" />
            <p className="text-[13px]">
              <UnreliableMetric why="Mail privacy features pre-fetch images on the recipient's behalf, so a recorded open may be a machine rather than a person.">
                {formatNumber(opened)} opens recorded
              </UnreliableMetric>
            </p>
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              Open tracking is recorded where a provider reports it, but it is deliberately kept out of every headline
              figure and every recommendation. Apple Mail Privacy Protection and similar features load tracking pixels
              automatically, which inflates opens for reasons that have nothing to do with whether anyone read the
              message.
            </p>
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              Replies, positive replies and meetings booked are measured instead. Those cannot be faked by a mail
              client.
            </p>
          </Card>

          <Card>
            <CardHeader title="Reading these numbers" />
            <dl className="flex flex-col gap-2 text-[12px] leading-snug">
              <div>
                <dt className="font-semibold">Bounce rate above 3%</dt>
                <dd className="text-muted">Your list needs verifying. Above 5% the engine halts the mailbox.</dd>
              </div>
              <div>
                <dt className="font-semibold">Complaint rate above 0.3%</dt>
                <dd className="text-muted">
                  Sending is halted automatically. This is the level at which mailbox providers begin filtering a
                  sender outright, and it is very hard to recover from.
                </dd>
              </div>
              <div>
                <dt className="font-semibold">DMARC at p=none</dt>
                <dd className="text-muted">
                  You are monitoring but asking receivers to do nothing about failures. Move to quarantine, then
                  reject, once SPF and DKIM pass consistently.
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      </div>

      <p className="mt-6 text-[12px] leading-relaxed text-faint">
        Authentication is a prerequisite for delivery, not a guarantee of it. No platform can promise inbox placement,
        and any that does is guessing.{" "}
        <Link href="/infrastructure" className="underline decoration-line-strong underline-offset-2 hover:text-ink">
          Manage mailboxes and domains
        </Link>
        .
      </p>
    </>
  );
}
