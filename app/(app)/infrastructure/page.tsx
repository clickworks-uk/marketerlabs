import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mailboxes, sendingDomains } from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { acceptPrimaryDomainRiskAction, saveMailboxAction } from "@/app/actions";
import { AddDomain } from "./infrastructure-client";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Empty,
  Field,
  Notice,
  PageHeader,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber, formatPercent, humanise } from "@/lib/format";
import { config } from "@/lib/config";

const HEALTH_TONE = { healthy: "positive", watch: "info", at_risk: "caution", halted: "critical" } as const;
const STATUS_TONE = { connected: "positive", needs_reauth: "caution", disconnected: "neutral", paused: "neutral", error: "critical" } as const;

export default async function InfrastructurePage() {
  const session = await requireSession();
  const db = await getDb();

  const [domains, boxes] = await Promise.all([
    db.select().from(sendingDomains).where(eq(sendingDomains.organisationId, session.organisationId)),
    db.select().from(mailboxes).where(eq(mailboxes.organisationId, session.organisationId)),
  ]);

  const unacknowledgedPrimary = domains.filter((d) => d.isPrimaryBusinessDomain && !d.primaryDomainRiskAcceptedAt);

  return (
    <>
      <PageHeader
        eyebrow="Outbound"
        title="Sending Infrastructure"
        description="The mailboxes and domains your outbound goes through. Sending limits, pacing and health are enforced here, not suggested."
      />

      {unacknowledgedPrimary.length > 0 && (
        <div className="mb-4 flex flex-col gap-2">
          {unacknowledgedPrimary.map((domain) => (
            <Notice
              key={domain.id}
              tone="critical"
              title={`${domain.domain} looks like your primary business domain`}
              action={
                <form action={acceptPrimaryDomainRiskAction}>
                  <input type="hidden" name="domainId" value={domain.id} />
                  <button type="submit" className={buttonClass("danger")}>
                    I accept the risk
                  </button>
                </form>
              }
            >
              It receives mail, which means real mailboxes live on it. Cold outbound from this domain puts the
              reputation of your invoices, client mail and password resets at risk. The engine will not send from it
              until someone accepts that explicitly. The safer route is a separate outbound domain.
            </Notice>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="flex flex-col gap-4 lg:col-span-3">
          <Card>
            <CardHeader
              title="Mailboxes"
              description="Volume and pacing are per mailbox. Health is recomputed from real bounce and complaint events."
            />
            {!boxes.length ? (
              <Empty title="No mailboxes" detail="Add one below. Until a mailbox is connected, no campaign can send." />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>Mailbox</Th>
                    <Th>Status</Th>
                    <Th align="right">Today</Th>
                    <Th align="right">Limit</Th>
                    <Th align="right">Gap</Th>
                    <Th>Health</Th>
                  </tr>
                </thead>
                <tbody>
                  {boxes.map((box) => (
                    <tr key={box.id} className="align-top">
                      <Td>
                        <div className="font-medium">{box.fromName}</div>
                        <div className="font-mono text-[11.5px] text-muted">{box.fromAddress}</div>
                        <Badge tone="neutral">{box.provider}</Badge>
                      </Td>
                      <Td>
                        <Badge tone={STATUS_TONE[box.status] ?? "neutral"}>{humanise(box.status)}</Badge>
                      </Td>
                      <Td align="right" className="tnum">{formatNumber(box.sentToday)}</Td>
                      <Td align="right" className="tnum">{formatNumber(box.dailySendLimit)}</Td>
                      <Td align="right" className="tnum whitespace-nowrap text-[12px]">
                        {Math.round(box.minSecondsBetweenSends / 60)} min
                      </Td>
                      <Td>
                        <Badge tone={HEALTH_TONE[box.healthState] ?? "neutral"}>{humanise(box.healthState)}</Badge>
                        <div className="mt-0.5 text-[11px] text-faint">
                          bounce {formatPercent(box.bounceRate)} · complaints {formatPercent(box.complaintRate, 2)}
                        </div>
                        {box.healthNote ? (
                          <div className="mt-0.5 max-w-[28ch] text-[11px] leading-snug text-critical">{box.healthNote}</div>
                        ) : null}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}

            <form action={saveMailboxAction} className="mt-4 grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
              <Field label="From address" htmlFor="fromAddress">
                <input id="fromAddress" name="fromAddress" type="email" required className={inputClass} placeholder="sam@outbound.yourfirm.co.uk" />
              </Field>
              <Field label="From name" htmlFor="fromName">
                <input id="fromName" name="fromName" required className={inputClass} placeholder="Sam at Clickworks" />
              </Field>
              <Field label="Reply-to" htmlFor="replyToAddress" hint="Where replies should land, if different.">
                <input id="replyToAddress" name="replyToAddress" type="email" className={inputClass} />
              </Field>
              <Field label="Provider" htmlFor="provider">
                <select id="provider" name="provider" className={selectClass}>
                  <option value="google">Google Workspace (Gmail)</option>
                  <option value="microsoft">Microsoft 365</option>
                  <option value="smtp">SMTP</option>
                  <option value="resend">Resend</option>
                  <option value="sendgrid">SendGrid</option>
                </select>
              </Field>
              <Field label="Domain" htmlFor="domainId">
                <select id="domainId" name="domainId" className={selectClass} defaultValue="">
                  <option value="">Not linked to a domain</option>
                  {domains.map((d) => (
                    <option key={d.id} value={d.id}>{d.domain}</option>
                  ))}
                </select>
              </Field>
              <Field
                label="Daily send limit"
                htmlFor="dailySendLimit"
                hint="Keep it low on a new mailbox. Reputation is built by consistency, not volume."
              >
                <input id="dailySendLimit" name="dailySendLimit" type="number" min={1} max={500} defaultValue={30} className={inputClass} />
              </Field>
              <Field label="Minimum gap between sends (seconds)" htmlFor="minSecondsBetweenSends">
                <input id="minSecondsBetweenSends" name="minSecondsBetweenSends" type="number" min={30} max={3600} defaultValue={240} className={inputClass} />
              </Field>
              <Field label="Status" htmlFor="status">
                <select id="status" name="status" className={selectClass} defaultValue="disconnected">
                  <option value="disconnected">Disconnected</option>
                  <option value="connected">Connected</option>
                  <option value="paused">Paused</option>
                </select>
              </Field>
              <div className="sm:col-span-2">
                <button type="submit" disabled={!can(session, CAPABILITIES.manageIntegrations)} className={buttonClass("primary")}>
                  Add mailbox
                </button>
              </div>
            </form>
          </Card>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-2">
          <AddDomain canManage={can(session, CAPABILITIES.manageIntegrations)} />

          <Card>
            <CardHeader title="Domains" description="Authentication state is checked live against DNS." />
            {!domains.length ? (
              <Empty title="No domains" detail="Add the domain you send from so its SPF, DKIM and DMARC can be checked." />
            ) : (
              <ul className="flex flex-col gap-3">
                {domains.map((domain) => (
                  <li key={domain.id} className="rounded-card border border-line bg-sunken p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-mono text-[12.5px] font-semibold">{domain.domain}</span>
                      <span className="flex gap-1">
                        {domain.isPrimaryBusinessDomain ? (
                          <Badge tone={domain.primaryDomainRiskAcceptedAt ? "caution" : "critical"}>
                            {domain.primaryDomainRiskAcceptedAt ? "primary, risk accepted" : "primary — blocked"}
                          </Badge>
                        ) : (
                          <Badge tone="positive">dedicated outbound</Badge>
                        )}
                      </span>
                    </div>
                    <dl className="mt-2">
                      <Detail label="SPF">
                        <Badge tone={domain.spfStatus === "pass" ? "positive" : domain.spfStatus === "unchecked" ? "neutral" : "critical"}>
                          {humanise(domain.spfStatus)}
                        </Badge>
                      </Detail>
                      <Detail label="DKIM">
                        <Badge tone={domain.dkimStatus === "pass" ? "positive" : domain.dkimStatus === "unchecked" ? "neutral" : "critical"}>
                          {humanise(domain.dkimStatus)}
                        </Badge>
                      </Detail>
                      <Detail label="DMARC">
                        <Badge tone={domain.dmarcStatus === "pass" ? "positive" : domain.dmarcStatus === "unchecked" ? "neutral" : "critical"}>
                          {domain.dmarcStatus === "pass" ? `p=${domain.dmarcPolicy}` : humanise(domain.dmarcStatus)}
                        </Badge>
                      </Detail>
                      <Detail label="Checked">{formatDate(domain.lastCheckedAt)}</Detail>
                    </dl>
                    <div className="mt-2">
                      <Link href="/deliverability" className={buttonClass("ghost", "text-[12px]")}>
                        See what to fix
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="What this will not do" />
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] leading-snug text-muted">
              <li>Promise inbox placement. No sender can; authentication is a prerequisite, not a guarantee.</li>
              <li>Run artificial warm-up traffic or fake engagement between mailboxes.</li>
              <li>Rotate content or headers to evade spam filtering.</li>
              <li>Send from a domain your business depends on without a recorded, named acknowledgement.</li>
            </ul>
            <p className="mt-2 text-[11.5px] leading-snug text-faint">
              What it does do: enforce per-mailbox daily limits and pacing, halt a mailbox whose bounce or complaint
              rate crosses the level at which providers start filtering, and tell you exactly which DNS record is
              wrong.
            </p>
          </Card>

          {!config.liveSending && (
            <Notice tone="caution" title="Rehearsal mode">
              Mailboxes can be configured and campaigns can run, but no message is transmitted. Set{" "}
              <code className="font-mono text-[12px]">MARKETERLABS_LIVE_SENDING=1</code> to go live.
            </Notice>
          )}
        </div>
      </div>
    </>
  );
}
