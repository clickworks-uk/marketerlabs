import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, contacts, deals, services } from "@/lib/db/schema";
import { PIPELINE_STAGES } from "@/lib/db/schema/sales";
import { requireSession } from "@/lib/services/session";
import { moveDealStageAction, saveDealAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
  selectClass,
  type Tone,
} from "@/components/ui";
import {
  Board,
  BoardCard,
  BoardColumn,
  GroupSection,
  Toolbar,
  type Priority,
  type ViewKind,
} from "@/components/views";
import { daysSince, formatMoney, formatNumber, formatRelative, humanise } from "@/lib/format";

const OPEN_STAGES = PIPELINE_STAGES.filter((s) => s !== "won" && s !== "lost");

/** A colour per stage, so a stage reads the same on every view. */
const STAGE_TONE: Record<string, Tone> = {
  new_prospect: "neutral",
  researched: "neutral",
  qualified: "info",
  outreach_prepared: "info",
  contacted: "accent",
  replied: "accent",
  interested: "accent",
  meeting_booked: "caution",
  proposal_sent: "caution",
  won: "positive",
  lost: "critical",
};

/**
 * How long a deal has sat, as a mark on the card.
 *
 * Deliberately not called a priority: nobody set one. It is days since the
 * stage last changed, which is measured, and the label says so.
 */
function ageOf(stage: string, changedAt: Date | null): { priority: Priority; label: string; detail: string } {
  if (stage === "won" || stage === "lost") {
    return { priority: "none", label: "Closed", detail: changedAt ? formatRelative(changedAt) : "—" };
  }
  const days = daysSince(changedAt);
  if (days >= 14) return { priority: "high", label: "Stalled", detail: `${days} ${days === 1 ? "day" : "days"} here` };
  if (days >= 7) return { priority: "moderate", label: "Slowing", detail: `${days} ${days === 1 ? "day" : "days"} here` };
  return { priority: "low", label: "Moving", detail: `${days} ${days === 1 ? "day" : "days"} here` };
}

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; empty?: string }>;
}) {
  const params = await searchParams;
  const view: ViewKind = params.view === "list" ? "list" : params.view === "table" ? "table" : "board";
  const showEmpty = params.empty === "1";
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [dealRows, companyRows, contactRows, serviceRows] = await Promise.all([
    db
      .select({
        id: deals.id,
        name: deals.name,
        stage: deals.stage,
        value: deals.value,
        currency: deals.currency,
        stageChangedAt: deals.stageChangedAt,
        expectedCloseDate: deals.expectedCloseDate,
        sourceKind: deals.sourceKind,
        companyId: deals.companyId,
        companyName: companies.name,
      })
      .from(deals)
      .leftJoin(companies, eq(deals.companyId, companies.id))
      .where(eq(deals.organisationId, org))
      .orderBy(desc(deals.stageChangedAt)),
    db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.organisationId, org)).limit(300),
    db
      .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, companyId: contacts.companyId })
      .from(contacts)
      .where(eq(contacts.organisationId, org))
      .limit(300),
    db.select({ id: services.id, name: services.name }).from(services).where(eq(services.organisationId, org)),
  ]);

  const byStage = (stage: string) => dealRows.filter((d) => d.stage === stage);
  const openDeals = dealRows.filter((d) => !["won", "lost"].includes(d.stage));
  const openValue = openDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
  const wonDeals = byStage("won");
  const wonValue = wonDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
  const lostDeals = byStage("lost");
  const winRate = wonDeals.length + lostDeals.length > 0 ? wonDeals.length / (wonDeals.length + lostDeals.length) : 0;

  /*
   * Eleven columns of which most are empty is a lot of scrolling for no
   * information. Empty stages are hidden by default and counted, so nothing
   * disappears silently.
   */
  const hiddenStages = PIPELINE_STAGES.filter((stage) => byStage(stage).length === 0);
  const visibleStages = showEmpty ? [...PIPELINE_STAGES] : PIPELINE_STAGES.filter((stage) => byStage(stage).length > 0);

  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="Pipeline"
        description="Every opportunity by stage. A deal that has not moved in a fortnight is flagged, because a stale pipeline overstates the forecast."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Open deals" value={formatNumber(openDeals.length)} />
        <Stat label="Open value" value={formatMoney(openValue, "GBP", { compact: true })} />
        <Stat label="Won" value={formatMoney(wonValue, "GBP", { compact: true })} tone={wonDeals.length ? "positive" : "neutral"} sub={`${formatNumber(wonDeals.length)} closed`} />
        <Stat
          label="Win rate"
          value={wonDeals.length + lostDeals.length ? `${Math.round(winRate * 100)}%` : "—"}
          sub={`${formatNumber(wonDeals.length)} won, ${formatNumber(lostDeals.length)} lost`}
          tone={wonDeals.length + lostDeals.length < 5 ? "neutral" : winRate >= 0.3 ? "positive" : "caution"}
          hint={wonDeals.length + lostDeals.length < 5 ? "Too few closed deals for this to mean much yet." : undefined}
        />
      </div>

      <Toolbar
        views={[
          { kind: "board", label: "Board", href: "/pipeline" },
          { kind: "list", label: "List", href: "/pipeline?view=list" },
          { kind: "table", label: "Table", href: "/pipeline?view=table" },
        ]}
        active={view}
        meta={`${formatNumber(dealRows.length)} ${dealRows.length === 1 ? "deal" : "deals"} across ${PIPELINE_STAGES.length} stages`}
      />

      {!dealRows.length ? (
        <Card>
          <Empty
            title="No opportunities yet"
            detail="The sales agent proposes an opportunity when a prospect replies with interest, and you confirm it. You can also add one by hand below."
          />
        </Card>
      ) : view === "board" ? (
        <>
          {hiddenStages.length && !showEmpty ? (
            <p className="mb-2 text-[11.5px] text-faint">
              {hiddenStages.length} empty {hiddenStages.length === 1 ? "stage is" : "stages are"} hidden
              {" — "}
              <Link href="/pipeline?empty=1" className="font-medium text-accent hover:underline">
                show all {PIPELINE_STAGES.length}
              </Link>
            </p>
          ) : hiddenStages.length === 0 ? null : (
            <p className="mb-2 text-[11.5px] text-faint">
              Showing every stage.{" "}
              <Link href="/pipeline" className="font-medium text-accent hover:underline">
                Hide the {hiddenStages.length} empty
              </Link>
            </p>
          )}
        <Board>
          {visibleStages.map((stage) => {
            const stageDeals = byStage(stage);
            const stageValue = stageDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
            return (
              <BoardColumn
                key={stage}
                title={humanise(stage)}
                tone={STAGE_TONE[stage] ?? "neutral"}
                count={stageDeals.length}
                subtitle={stageValue > 0 ? formatMoney(stageValue, "GBP", { compact: true }) : undefined}
              >
                {stageDeals.map((deal) => {
                  const age = ageOf(deal.stage, deal.stageChangedAt);
                  return (
                    <BoardCard
                      key={deal.id}
                      title={deal.name}
                      priority={age.priority}
                      priorityLabel={age.label}
                      meta={
                        <>
                          {deal.companyName ? <span className="block truncate">{deal.companyName}</span> : null}
                          <span className="mt-1 flex flex-wrap items-center gap-1">
                            {deal.value ? (
                              <span className="tnum text-[12px] font-bold text-ink">
                                {formatMoney(deal.value, deal.currency)}
                              </span>
                            ) : null}
                            {deal.sourceKind === "ai_agent" ? <Badge tone="info">agent</Badge> : null}
                            {deal.sourceKind === "outbound_campaign" ? <Badge tone="accent">outbound</Badge> : null}
                          </span>
                        </>
                      }
                      footer={age.detail}
                    />
                  );
                })}
                {!stageDeals.length ? (
                  <p className="px-1 py-3 text-center text-[11px] text-faint">Empty</p>
                ) : null}
              </BoardColumn>
            );
          })}
        </Board>
        </>
      ) : view === "list" ? (
        <div>
          {PIPELINE_STAGES.filter((stage) => byStage(stage).length).map((stage) => {
            const stageDeals = byStage(stage);
            const stageValue = stageDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);
            return (
              <GroupSection
                key={stage}
                title={humanise(stage)}
                tone={STAGE_TONE[stage] ?? "neutral"}
                count={stageDeals.length}
                summary={stageValue > 0 ? formatMoney(stageValue, "GBP", { compact: true }) : undefined}
              >
                <ul className="divide-y divide-line">
                  {stageDeals.map((deal) => {
                    const age = ageOf(deal.stage, deal.stageChangedAt);
                    return (
                      <li
                        key={deal.id}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 transition-colors hover:bg-sunken"
                      >
                        <span
                          aria-hidden
                          className="h-4 w-1 shrink-0 rounded-full"
                          style={{ background: `var(--priority-${age.priority === "none" ? "low" : age.priority})` }}
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{deal.name}</span>
                        {deal.companyName ? (
                          <span className="hidden w-40 truncate text-[11.5px] text-muted sm:block">
                            {deal.companyName}
                          </span>
                        ) : null}
                        <span className="tnum w-20 text-right text-[12px] font-semibold">
                          {deal.value ? formatMoney(deal.value, deal.currency, { compact: true }) : "—"}
                        </span>
                        <span className="w-28 text-right text-[11px] text-faint">{age.detail}</span>
                      </li>
                    );
                  })}
                </ul>
              </GroupSection>
            );
          })}
        </div>
      ) : (
        <Card padded={false}>
          <div className="p-3">
            <TableWrap>
              <thead>
                <tr>
                  <Th>#</Th>
                  <Th>Deal</Th>
                  <Th>Stage</Th>
                  <Th>Company</Th>
                  <Th align="right">Value</Th>
                  <Th>Source</Th>
                  <Th align="right">In stage</Th>
                </tr>
              </thead>
              <tbody>
                {dealRows.map((deal, i) => {
                  const age = ageOf(deal.stage, deal.stageChangedAt);
                  return (
                    <tr key={deal.id} className="border-t border-line">
                      <Td>
                        <span className="tnum text-[11.5px] text-faint">{i + 1}</span>
                      </Td>
                      <Td>
                        <span className="text-[12.5px] font-medium">{deal.name}</span>
                      </Td>
                      <Td>
                        <Badge tone={STAGE_TONE[deal.stage] ?? "neutral"}>{humanise(deal.stage)}</Badge>
                      </Td>
                      <Td>
                        {deal.companyId ? (
                          <Link
                            href={`/companies/${deal.companyId}`}
                            className="text-[12px] text-muted hover:text-accent hover:underline"
                          >
                            {deal.companyName}
                          </Link>
                        ) : (
                          <span className="text-[12px] text-faint">—</span>
                        )}
                      </Td>
                      <Td align="right">
                        <span className="tnum text-[12.5px] font-semibold">
                          {deal.value ? formatMoney(deal.value, deal.currency) : "—"}
                        </span>
                      </Td>
                      <Td>
                        <span className="text-[11.5px] text-muted">{humanise(deal.sourceKind)}</span>
                      </Td>
                      <Td align="right">
                        <span className={`text-[11.5px] ${age.priority === "high" ? "font-semibold text-caution" : "text-faint"}`}>
                          {age.detail}
                        </span>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </div>
        </Card>
      )}

      <div className="mt-4">
        <Card>
          <CardHeader title="Add an opportunity" />
          <form action={saveDealAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Name" htmlFor="dealName">
              <input id="dealName" name="name" required className={inputClass} placeholder="Website rebuild — Brierley Motors" />
            </Field>
            <Field label="Company" htmlFor="dealCompany">
              <select id="dealCompany" name="companyId" className={selectClass} defaultValue="">
                <option value="">None</option>
                {companyRows.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Primary contact" htmlFor="dealContact">
              <select id="dealContact" name="primaryContactId" className={selectClass} defaultValue="">
                <option value="">None</option>
                {contactRows.map((c) => (
                  <option key={c.id} value={c.id}>
                    {[c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed"}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Service" htmlFor="dealService">
              <select id="dealService" name="serviceId" className={selectClass} defaultValue="">
                <option value="">None</option>
                {serviceRows.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Value (£)" htmlFor="dealValue">
              <input id="dealValue" name="value" type="number" min={0} className={inputClass} placeholder="3500" />
            </Field>
            <Field label="Stage" htmlFor="dealStage">
              <select id="dealStage" name="stage" className={selectClass} defaultValue="new_prospect">
                {OPEN_STAGES.map((s) => (
                  <option key={s} value={s}>{humanise(s)}</option>
                ))}
              </select>
            </Field>
            <Field label="Expected close" htmlFor="dealClose">
              <input id="dealClose" name="expectedCloseDate" type="date" className={inputClass} />
            </Field>
            <div className="flex items-end">
              <button type="submit" className={buttonClass("primary")}>
                Add opportunity
              </button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
