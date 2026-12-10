import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { consentRecords, dsarRequests, legalReviewFlags, suppressions } from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { DEFAULT_COUNTRY_RULES, settingsFor } from "@/lib/compliance";
import { applyRetentionAction, clearLegalFlagAction, saveComplianceAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Notice,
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
import { formatDate, formatNumber, humanise, isPast } from "@/lib/format";
import { DsarForm } from "./compliance-client";

const POSTURE_LABELS: Record<string, string> = {
  permitted_with_conditions: "Permitted, with conditions",
  consent_required: "Consent required",
  prohibited: "Prohibited",
  requires_review: "Requires review",
};

export default async function CompliancePage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [settings, flags, requests, suppressionCounts, consents] = await Promise.all([
    settingsFor(org),
    db
      .select()
      .from(legalReviewFlags)
      .where(eq(legalReviewFlags.organisationId, org))
      .orderBy(desc(legalReviewFlags.createdAt))
      .limit(40),
    db.select().from(dsarRequests).where(eq(dsarRequests.organisationId, org)).orderBy(desc(dsarRequests.receivedAt)).limit(20),
    db
      .select({ reason: suppressions.reason, total: sql<number>`count(*)::int` })
      .from(suppressions)
      .where(eq(suppressions.organisationId, org))
      .groupBy(suppressions.reason),
    db.select({ total: sql<number>`count(*)::int` }).from(consentRecords).where(eq(consentRecords.organisationId, org)),
  ]);

  const rules = settings.countryRules.length ? settings.countryRules : DEFAULT_COUNTRY_RULES;
  const openFlags = flags.filter((f) => f.status === "open" || f.status === "under_review");
  const totalSuppressions = suppressionCounts.reduce((s, r) => s + r.total, 0);
  const overdueRequests = requests.filter((r) => r.status !== "completed" && isPast(r.dueAt));

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Compliance"
        description="Controls for UK GDPR, PECR and the equivalent rules elsewhere. These are decisions your organisation records, not legal advice."
      />

      <Notice tone="caution" title="This platform does not assume cold B2B email is lawful">
        It assumes nothing about lawfulness at all. Every country starts at &ldquo;requires review&rdquo; until someone
        here records a decision about it, every campaign must name a lawful basis, and anything a reasonable
        practitioner would want a lawyer to look at is flagged rather than waved through. Nothing on this page is legal
        advice; take your own.
      </Notice>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Open legal flags" value={formatNumber(openFlags.length)} tone={openFlags.length ? "caution" : "positive"} />
        <Stat label="Suppressed addresses" value={formatNumber(totalSuppressions)} sub="permanently blocked from sending" />
        <Stat label="Consent records" value={formatNumber(Number(consents[0]?.total ?? 0))} />
        <Stat
          label="Overdue requests"
          value={formatNumber(overdueRequests.length)}
          tone={overdueRequests.length ? "critical" : "positive"}
          sub="one month statutory deadline"
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader title="Organisation settings" />
            <form action={saveComplianceAction} className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Prospect retention (days)"
                  htmlFor="prospectRetentionDays"
                  hint="Prospects never engaged with are erased after this. Suppression entries are kept far longer, so an opt-out is never forgotten."
                >
                  <input id="prospectRetentionDays" name="prospectRetentionDays" type="number" min={30} max={3650} defaultValue={settings.prospectRetentionDays} className={inputClass} />
                </Field>
                <Field label="Privacy notice URL" htmlFor="privacyNoticeUrl">
                  <input id="privacyNoticeUrl" name="privacyNoticeUrl" type="url" defaultValue={settings.privacyNoticeUrl ?? ""} className={inputClass} />
                </Field>
                <Field label="Data protection contact" htmlFor="dataProtectionContact">
                  <input id="dataProtectionContact" name="dataProtectionContact" defaultValue={settings.dataProtectionContact ?? ""} className={inputClass} />
                </Field>
                <Field label="ICO registration number" htmlFor="icoRegistrationNumber">
                  <input id="icoRegistrationNumber" name="icoRegistrationNumber" defaultValue={settings.icoRegistrationNumber ?? ""} className={inputClass} />
                </Field>
              </div>

              <Field
                label="Organisation postal address"
                htmlFor="organisationPostalAddress"
                hint="Marketing mail must identify the sender. Without this, campaigns cannot launch."
              >
                <textarea id="organisationPostalAddress" name="organisationPostalAddress" rows={2} defaultValue={settings.organisationPostalAddress ?? ""} className={`${inputClass} resize-y`} />
              </Field>

              <Field
                label="Privacy notice summary"
                htmlFor="privacyNoticeSummary"
                hint="Shown to a prospect who asks why you hold their details."
              >
                <textarea id="privacyNoticeSummary" name="privacyNoticeSummary" rows={2} defaultValue={settings.privacyNoticeSummary ?? ""} className={`${inputClass} resize-y`} />
              </Field>

              <div className="border-t border-line pt-3">
                <h3 className="mb-2 text-[13px] font-semibold">Country rules</h3>
                <p className="mb-2 text-[12px] text-muted">
                  Electronic marketing rules differ by jurisdiction. A country set to &ldquo;requires review&rdquo;
                  blocks any campaign permitted to reach it.
                </p>
                <div className="flex flex-col gap-2">
                  {rules.map((rule) => (
                    <div key={rule.country} className="rounded-card border border-line bg-sunken p-2.5">
                      <input type="hidden" name="countryCode" value={rule.country} />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-8 font-mono text-[12.5px] font-semibold">{rule.country}</span>
                        <select name="countryPosture" defaultValue={rule.coldEmailPosture} className={`${selectClass} max-w-[220px]`}>
                          {Object.entries(POSTURE_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                        <label className="flex items-center gap-1.5 text-[11.5px]">
                          <input type="checkbox" name="countryExcludeSoleTraders" defaultChecked={rule.excludeSoleTradersAndPartnerships} className="accent-[var(--accent)]" />
                          Exclude sole traders and partnerships
                        </label>
                      </div>
                      {rule.notes ? <p className="mt-1 text-[11.5px] leading-snug text-muted">{rule.notes}</p> : null}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-line pt-3">
                <label className="flex items-start gap-2 text-[12.5px]">
                  <input type="checkbox" name="blockLaunchOnComplianceFlags" defaultChecked={settings.blockLaunchOnComplianceFlags} className="mt-0.5 accent-[var(--accent)]" />
                  <span>
                    Block a campaign from launching while any blocker-level flag is unresolved
                    <span className="block text-[11px] text-faint">
                      Turning this off does not clear the flags; they stay on the record and the override is written to
                      the audit log.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-[12.5px]">
                  <input type="checkbox" name="requireHumanCampaignApproval" defaultChecked={settings.requireHumanCampaignApproval} className="mt-0.5 accent-[var(--accent)]" />
                  <span>Require a named person to sign off each campaign before it runs</span>
                </label>
                <label className="flex items-start gap-2 text-[12.5px]">
                  <input type="checkbox" name="requireHumanReplyApproval" defaultChecked={settings.requireHumanReplyApproval} className="mt-0.5 accent-[var(--accent)]" />
                  <span>Require human approval before any AI-drafted reply is sent</span>
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="submit" className={buttonClass("primary")}>Save compliance settings</button>
              </div>
            </form>
          </Card>

          <Card>
            <CardHeader
              title="Legal review"
              description="Raised when a campaign relies on something a lawyer should look at. Clearing one is recorded against your name."
            />
            {!flags.length ? (
              <Empty title="Nothing flagged" detail="Flags are raised automatically when a campaign is assessed." />
            ) : (
              <ul className="flex flex-col gap-2">
                {flags.map((flag) => (
                  <li key={flag.id} className="relative overflow-hidden rounded-card border border-line bg-sunken py-2.5 pl-4 pr-3">
                    <Stripe tone={flag.status === "cleared" ? "positive" : flag.severity === "blocker" ? "critical" : "caution"} />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-mono text-[11px] text-faint">{flag.code}</span>
                      <span className="flex gap-1">
                        <Badge tone={flag.severity === "blocker" ? "critical" : "caution"}>{flag.severity}</Badge>
                        <Badge tone={flag.status === "cleared" ? "positive" : flag.status === "accepted_risk" ? "caution" : "neutral"}>
                          {humanise(flag.status)}
                        </Badge>
                      </span>
                    </div>
                    <p className="mt-0.5 max-w-[80ch] text-[12.5px] leading-snug">{flag.detail}</p>
                    {flag.clearedAt ? (
                      <p className="mt-1 text-[11px] text-faint">
                        {humanise(flag.status)} on {formatDate(flag.clearedAt)}
                        {flag.clearanceNote ? ` — ${flag.clearanceNote}` : ""}
                      </p>
                    ) : can(session, CAPABILITIES.clearCompliance) ? (
                      <form action={clearLegalFlagAction} className="mt-2 flex flex-wrap items-end gap-2">
                        <input type="hidden" name="flagId" value={flag.id} />
                        <input name="note" className={`${inputClass} max-w-[320px]`} placeholder="What was decided, and by whom" />
                        <button type="submit" name="status" value="cleared" className={buttonClass("secondary", "text-[12px]")}>
                          Clear
                        </button>
                        <button type="submit" name="status" value="accepted_risk" className={buttonClass("ghost", "text-[12px]")}>
                          Accept the risk
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <DsarForm canErase={can(session, CAPABILITIES.eraseData)} />

          <Card>
            <CardHeader title="Requests" />
            {!requests.length ? (
              <p className="text-[12.5px] text-muted">No requests recorded.</p>
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>Subject</Th>
                    <Th>Type</Th>
                    <Th>Due</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((request) => (
                    <tr key={request.id}>
                      <Td className="font-mono text-[11px]">{request.subjectEmail}</Td>
                      <Td><Badge tone="neutral">{humanise(request.type)}</Badge></Td>
                      <Td className="whitespace-nowrap text-[11.5px]">{formatDate(request.dueAt)}</Td>
                      <Td>
                        <Badge tone={request.status === "completed" ? "positive" : isPast(request.dueAt) ? "critical" : "caution"}>
                          {humanise(request.status)}
                        </Badge>
                        {request.outcome ? (
                          <div className="mt-0.5 text-[10.5px] text-faint">
                            {request.outcome.recordsFound} found, {request.outcome.recordsErased} erased
                          </div>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>

          <Card>
            <CardHeader title="Suppression list" description="Checked immediately before every send. There is no override." />
            {!suppressionCounts.length ? (
              <p className="text-[12.5px] text-muted">Nothing suppressed.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {suppressionCounts.map((row) => (
                  <li key={row.reason} className="flex items-center justify-between gap-2 text-[12.5px]">
                    <Badge tone={row.reason === "unsubscribed" || row.reason === "complained" ? "critical" : "neutral"}>
                      {humanise(row.reason)}
                    </Badge>
                    <span className="tnum font-semibold">{formatNumber(row.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Retention" />
            <p className="text-[12.5px] leading-relaxed text-muted">
              Prospect records never engaged with are erased after {settings.prospectRetentionDays} days. The record is
              kept as a tombstone with a suppression entry, because deleting the row outright would let the same person
              be re-imported and mailed again next week.
            </p>
            <form action={applyRetentionAction} className="mt-3">
              <button type="submit" disabled={!can(session, CAPABILITIES.eraseData)} className={buttonClass()}>
                Apply retention policy now
              </button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
