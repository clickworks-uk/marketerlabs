import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  campaignProspects,
  campaignSteps,
  campaigns,
  companies,
  mailboxes,
  messages,
  prospectLists,
  services,
  stepVariants,
} from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { observationCountForCompany } from "@/lib/db/subqueries";
import { campaignMetrics, optimisationAdvice, variantPerformance } from "@/lib/services/campaigns";
import { assessCampaign, settingsFor } from "@/lib/compliance";
import { enrolListAction, setCampaignStatusAction, updateCampaignAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Empty,
  Field,
  PageHeader,
  Stat,
  Stripe,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { PERSONALISATION_VARIABLES } from "@/lib/outbound/engine";
import { formatDate, formatNumber, formatPercent, humanise } from "@/lib/format";
import { LaunchControl, SequenceGenerator } from "./campaign-client";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const db = await getDb();

  const rows = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.organisationId, session.organisationId), eq(campaigns.id, id)))
    .limit(1);

  const campaign = rows[0];
  if (!campaign) notFound();

  const [assessment, settings, lists, mailboxRows, serviceRows, steps, prospects, metrics, variants, advice, researched] =
    await Promise.all([
      assessCampaign(session.organisationId, id),
      settingsFor(session.organisationId),
      db.select({ id: prospectLists.id, name: prospectLists.name }).from(prospectLists).where(eq(prospectLists.organisationId, session.organisationId)),
      db.select().from(mailboxes).where(eq(mailboxes.organisationId, session.organisationId)),
      db.select().from(services).where(eq(services.organisationId, session.organisationId)),
      db.select().from(campaignSteps).where(eq(campaignSteps.campaignId, id)).orderBy(asc(campaignSteps.stepNumber)),
      db
        .select({
          status: campaignProspects.status,
          skipReason: campaignProspects.skipReason,
          total: sql<number>`count(*)::int`,
        })
        .from(campaignProspects)
        .where(eq(campaignProspects.campaignId, id))
        .groupBy(campaignProspects.status, campaignProspects.skipReason),
      campaignMetrics(session.organisationId, id),
      variantPerformance(session.organisationId, id),
      optimisationAdvice(session.organisationId, id),
      db
        .select({
          id: companies.id,
          name: companies.name,
          observations: observationCountForCompany(),
        })
        .from(companies)
        .where(and(eq(companies.organisationId, session.organisationId), sql`exists (select 1 from research_profiles rp where rp.company_id = ${companies.id} and rp.status = 'completed')`))
        .limit(20),
    ]);

  const stepIds = steps.map((s) => s.id);
  const variantRows = stepIds.length
    ? await db.select().from(stepVariants).where(sql`${stepVariants.stepId} in ${stepIds}`).orderBy(asc(stepVariants.label))
    : [];

  const recentMessages = await db
    .select({
      id: messages.id,
      toAddress: messages.toAddress,
      subject: messages.subject,
      status: messages.status,
      sentAt: messages.sentAt,
      direction: messages.direction,
    })
    .from(messages)
    .where(eq(messages.campaignId, id))
    .orderBy(desc(messages.createdAt))
    .limit(15);

  const blockers = assessment.flags.filter((f) => f.severity === "blocker");
  const enrolled = prospects.reduce((sum, p) => sum + p.total, 0);
  const skipped = prospects.filter((p) => p.status === "skipped");

  return (
    <>
      <PageHeader
        eyebrow="Campaign"
        title={campaign.name}
        description={`${humanise(campaign.objective)} · ${humanise(campaign.status)} · ${formatNumber(enrolled)} prospects enrolled`}
        actions={
          <>
            {campaign.status === "running" ? (
              <form action={setCampaignStatusAction}>
                <input type="hidden" name="campaignId" value={id} />
                <input type="hidden" name="status" value="paused" />
                <button type="submit" className={buttonClass()}>Pause</button>
              </form>
            ) : null}
            {campaign.status === "paused" ? (
              <form action={setCampaignStatusAction}>
                <input type="hidden" name="campaignId" value={id} />
                <input type="hidden" name="status" value="running" />
                <button type="submit" className={buttonClass()}>Resume</button>
              </form>
            ) : null}
            {["running", "paused"].includes(campaign.status) ? (
              <form action={setCampaignStatusAction}>
                <input type="hidden" name="campaignId" value={id} />
                <input type="hidden" name="status" value="stopped" />
                <input type="hidden" name="reason" value="Stopped by hand" />
                <button type="submit" className={buttonClass("danger")}>Stop</button>
              </form>
            ) : null}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Stat label="Enrolled" value={formatNumber(enrolled)} />
        <Stat label="Sent" value={formatNumber(metrics.emailsSent)} />
        <Stat label="Bounced" value={formatPercent(metrics.bounceRate)} tone={metrics.bounceRate > 0.03 ? "critical" : "neutral"} />
        <Stat label="Replies" value={formatNumber(metrics.replies)} sub={formatPercent(metrics.replyRate)} />
        <Stat label="Positive" value={formatNumber(metrics.positiveReplies)} tone={metrics.positiveReplies ? "positive" : "neutral"} />
        <Stat label="Meetings" value={formatNumber(metrics.meetingsBooked)} tone={metrics.meetingsBooked ? "positive" : "neutral"} />
        <Stat label="Unsubscribed" value={formatNumber(metrics.unsubscribes)} tone={metrics.unsubscribeRate > 0.01 ? "caution" : "neutral"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Compliance"
              description="This campaign cannot launch while a blocker is unresolved. Nothing here is legal advice — it is a checklist of decisions your organisation must record."
              action={
                <Badge tone={blockers.length ? "critical" : assessment.canLaunch ? "positive" : "caution"}>
                  {blockers.length ? `${blockers.length} blocker${blockers.length === 1 ? "" : "s"}` : "clear"}
                </Badge>
              }
            />
            <ul className="flex flex-col gap-2">
              {assessment.flags.map((flag) => (
                <li
                  key={flag.code}
                  className="relative overflow-hidden rounded-card border border-line bg-sunken py-2 pl-3.5 pr-3"
                >
                  <Stripe tone={flag.severity === "blocker" ? "critical" : flag.severity === "warning" ? "caution" : "info"} />
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono text-[11px] text-faint">{flag.code}</span>
                    <span className="flex gap-1">
                      <Badge tone={flag.severity === "blocker" ? "critical" : flag.severity === "warning" ? "caution" : "info"}>
                        {flag.severity}
                      </Badge>
                      {flag.requiresLegalReview ? <Badge tone="caution">legal review</Badge> : null}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] leading-snug">{flag.message}</p>
                </li>
              ))}
            </ul>
            <div className="mt-3">
              <LaunchControl campaignId={id} canLaunch={can(session, CAPABILITIES.launchCampaign)} />
            </div>
          </Card>

          <SequenceGenerator
            campaignId={id}
            services={serviceRows.map((s) => ({ id: s.id, name: s.name, priceIsQuotable: s.priceIsQuotable }))}
            companies={researched}
          />

          <Card>
            <CardHeader
              title={`Sequence (${steps.length} step${steps.length === 1 ? "" : "s"})`}
              description="Edit any variant in the Sequence Builder."
              action={<Link href="/sequences" className={buttonClass("ghost", "text-[12px]")}>Open builder</Link>}
            />
            {!steps.length ? (
              <Empty title="No steps yet" detail="Generate a sequence above, or write one by hand in the Sequence Builder." />
            ) : (
              <ol className="flex flex-col gap-3">
                {steps.map((step) => {
                  const stepVariantRows = variantRows.filter((v) => v.stepId === step.id);
                  return (
                    <li key={step.id} className="rounded-card border border-line bg-sunken p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-semibold">
                          Step {step.stepNumber}
                          {step.label ? ` — ${step.label}` : ""}
                        </span>
                        <span className="flex gap-1">
                          <Badge tone="neutral">
                            {step.delayDays === 0 ? "sends immediately" : `+${step.delayDays} day${step.delayDays === 1 ? "" : "s"}`}
                          </Badge>
                          {step.stopOnReply ? <Badge tone="positive">stops on reply</Badge> : null}
                        </span>
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {stepVariantRows.map((variant) => (
                          <div key={variant.id} className="rounded-card border border-line bg-raised p-2.5">
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <Badge tone="accent">Variant {variant.label}</Badge>
                              <span className="flex gap-1">
                                {variant.style ? <Badge tone="neutral">{variant.style}</Badge> : null}
                                <Badge tone={variant.generatedBy === "human" ? "neutral" : "info"}>
                                  {variant.generatedBy === "ai" ? "AI" : variant.generatedBy === "ai_edited" ? "AI, edited" : "written by hand"}
                                </Badge>
                              </span>
                            </div>
                            <p className="text-[12px] font-semibold">{variant.subject}</p>
                            <p className="prose-email mt-1 max-h-[200px] overflow-y-auto text-muted">{variant.body}</p>
                          </div>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>

          {variants.length > 1 && (
            <Card>
              <CardHeader
                title="Split test results"
                description="A variant is only called ahead once it has enough volume for the difference to mean anything."
              />
              <TableWrap>
                <thead>
                  <tr>
                    <Th>Step</Th>
                    <Th>Variant</Th>
                    <Th>Subject</Th>
                    <Th align="right">Sent</Th>
                    <Th align="right">Reply rate</Th>
                    <Th>Readable?</Th>
                  </tr>
                </thead>
                <tbody>
                  {variants.map((v) => (
                    <tr key={v.variantId}>
                      <Td className="tnum">{v.stepNumber}</Td>
                      <Td><Badge tone="accent">{v.label}</Badge></Td>
                      <Td className="max-w-[260px] truncate text-[12px]">{v.subject}</Td>
                      <Td align="right" className="tnum">{formatNumber(v.sent)}</Td>
                      <Td align="right" className="tnum">{formatPercent(v.replyRate)}</Td>
                      <Td>
                        {v.significant ? (
                          <Badge tone="positive">enough volume</Badge>
                        ) : (
                          <Badge tone="neutral" title="Under 100 sends, the difference between variants is noise.">
                            too early
                          </Badge>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </Card>
          )}

          <Card>
            <CardHeader title="What to change" description="Based on measured performance, not on open rates." />
            {!advice.advice.length ? (
              <p className="text-[12.5px] text-muted">Nothing to recommend yet.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {advice.advice.map((a) => (
                  <li key={a.title} className="relative overflow-hidden rounded-card border border-line bg-sunken py-2 pl-3.5 pr-3">
                    <Stripe tone={a.severity === "critical" ? "critical" : a.severity === "warning" ? "caution" : "info"} />
                    <p className="text-[12.5px] font-semibold">{a.title}</p>
                    <p className="mt-0.5 text-[12px] leading-snug text-muted">{a.detail}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Settings" />
            <form action={updateCampaignAction} className="flex flex-col gap-3">
              <input type="hidden" name="campaignId" value={id} />
              <Field label="Name" htmlFor="name">
                <input id="name" name="name" defaultValue={campaign.name} className={inputClass} />
              </Field>
              <Field label="Prospect list" htmlFor="listId">
                <select id="listId" name="listId" defaultValue={campaign.listId ?? ""} className={selectClass}>
                  <option value="">None</option>
                  {lists.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Send from" htmlFor="mailboxId">
                <select id="mailboxId" name="mailboxId" multiple size={3} defaultValue={campaign.mailboxIds} className={`${inputClass} h-auto`}>
                  {mailboxRows.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fromAddress} ({m.status})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Lawful basis" htmlFor="lawfulBasis" hint="Record why you may process these contacts' data for marketing.">
                <select id="lawfulBasis" name="lawfulBasis" defaultValue={campaign.lawfulBasis} className={selectClass}>
                  <option value="not_assessed">Not assessed</option>
                  <option value="legitimate_interests">Legitimate interests</option>
                  <option value="consent">Consent</option>
                  <option value="contract">Contract</option>
                </select>
              </Field>
              <Field label="Why that basis applies" htmlFor="lawfulBasisNote">
                <textarea id="lawfulBasisNote" name="lawfulBasisNote" rows={2} defaultValue={campaign.lawfulBasisNote ?? ""} className={`${inputClass} resize-y`} />
              </Field>
              <label className="flex items-start gap-2 text-[12px]">
                <input type="checkbox" name="liaCompleted" defaultChecked={Boolean(campaign.liaCompletedAt)} className="mt-0.5 accent-[var(--accent)]" />
                <span>
                  A Legitimate Interests Assessment has been completed and recorded for this campaign
                  {campaign.liaCompletedAt ? (
                    <span className="block text-[11px] text-faint">Recorded {formatDate(campaign.liaCompletedAt)}</span>
                  ) : null}
                </span>
              </label>
              <Field label="Permitted countries" htmlFor="permittedCountries" hint="ISO codes, comma separated. Rules differ by country.">
                <input id="permittedCountries" name="permittedCountries" defaultValue={campaign.permittedCountries.join(", ")} className={inputClass} placeholder="GB" />
              </Field>
              <Field label="Sender postal address" htmlFor="senderPostalAddress" hint="Marketing mail must identify the sender.">
                <textarea id="senderPostalAddress" name="senderPostalAddress" rows={2} defaultValue={campaign.senderPostalAddress ?? settings.organisationPostalAddress ?? ""} className={`${inputClass} resize-y`} />
              </Field>
              <Field label="Unsubscribe wording" htmlFor="unsubscribeFooter">
                <textarea id="unsubscribeFooter" name="unsubscribeFooter" rows={2} defaultValue={campaign.unsubscribeFooter ?? ""} className={`${inputClass} resize-y`} />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Send from (hour)" htmlFor="sendWindowStartHour">
                  <input id="sendWindowStartHour" name="sendWindowStartHour" type="number" min={0} max={23} defaultValue={campaign.sendWindowStartHour} className={inputClass} />
                </Field>
                <Field label="Send until (hour)" htmlFor="sendWindowEndHour">
                  <input id="sendWindowEndHour" name="sendWindowEndHour" type="number" min={1} max={24} defaultValue={campaign.sendWindowEndHour} className={inputClass} />
                </Field>
              </div>
              <fieldset>
                <legend className="mb-1 text-[12px] font-semibold text-muted">Sending days</legend>
                <div className="flex flex-wrap gap-1">
                  {DAYS.map((day, index) => (
                    <label key={day} className="flex items-center gap-1 rounded-card border border-line px-2 py-1 text-[11.5px]">
                      <input type="checkbox" name="sendDay" value={index} defaultChecked={campaign.sendDays.includes(index)} className="accent-[var(--accent)]" />
                      {day}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field label="Daily prospect cap" htmlFor="dailyProspectCap">
                <input id="dailyProspectCap" name="dailyProspectCap" type="number" min={1} max={500} defaultValue={campaign.dailyProspectCap} className={inputClass} />
              </Field>
              <button type="submit" className={buttonClass("primary")}>Save settings</button>
            </form>
          </Card>

          <Card>
            <CardHeader title="Prospects" />
            {!enrolled ? (
              <form action={enrolListAction} className="flex flex-col gap-2">
                <input type="hidden" name="campaignId" value={id} />
                <Field label="Enrol a list" htmlFor="enrolListId">
                  <select id="enrolListId" name="listId" className={selectClass} required>
                    <option value="">Choose a list…</option>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </Field>
                <button type="submit" className={buttonClass()}>Enrol</button>
              </form>
            ) : (
              <>
                <dl>
                  {prospects
                    .filter((p) => p.status !== "skipped")
                    .map((p) => (
                      <Detail key={p.status} label={humanise(p.status)}>
                        {formatNumber(p.total)}
                      </Detail>
                    ))}
                </dl>
                {skipped.length > 0 && (
                  <div className="mt-3">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-caution">
                      Skipped, and why
                    </p>
                    <ul className="flex flex-col gap-1">
                      {skipped.map((s) => (
                        <li key={s.skipReason} className="flex items-start justify-between gap-2 text-[12px]">
                          <span className="text-muted">{s.skipReason}</span>
                          <span className="tnum shrink-0 font-semibold">{formatNumber(s.total)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </Card>

          <Card>
            <CardHeader title="Personalisation variables" description="Use these in any variant." />
            <ul className="flex flex-col gap-0.5">
              {PERSONALISATION_VARIABLES.map((v) => (
                <li key={v.token} className="flex items-baseline justify-between gap-2 text-[11.5px]">
                  <code className="font-mono text-accent">{`{{${v.token}}}`}</code>
                  <span className="text-right text-faint">{v.description}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] leading-snug text-faint">
              A message with an unfilled variable is held rather than sent, and the prospect is marked skipped with the
              missing field named.
            </p>
          </Card>

          {recentMessages.length > 0 && (
            <Card>
              <CardHeader title="Recent messages" />
              <ul className="flex flex-col divide-y divide-line/60">
                {recentMessages.map((m) => (
                  <li key={m.id} className="py-1.5 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-[11px]">{m.toAddress}</span>
                      <Badge
                        tone={
                          m.status === "bounced" || m.status === "failed"
                            ? "critical"
                            : m.status === "sent" || m.status === "delivered"
                              ? "positive"
                              : "neutral"
                        }
                      >
                        {humanise(m.status)}
                      </Badge>
                    </div>
                    <p className="truncate text-[11.5px] text-muted">{m.subject}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <p className="mt-6 text-[12px] text-faint">
        <Link href="/campaigns" className="underline decoration-line-strong underline-offset-2 hover:text-ink">
          ← Back to campaigns
        </Link>
      </p>
    </>
  );
}
