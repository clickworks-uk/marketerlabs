import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { enrichmentJobs } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { balanceFor, monthlyConsumption, priceList, usageHistory, OPERATION_LABELS } from "@/lib/credits";
import { grantCreditsAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Meter,
  Notice,
  PageHeader,
  Stat,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { formatDateTime, formatNumber, humanise } from "@/lib/format";
import type { BillableOperation } from "@/lib/credits";

export default async function CreditsPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [balance, prices, history, monthly, jobs] = await Promise.all([
    balanceFor(org),
    priceList(org),
    usageHistory(org, 60),
    monthlyConsumption(org),
    db.select().from(enrichmentJobs).where(eq(enrichmentJobs.organisationId, org)).limit(50),
  ]);

  const spentThisMonth = monthly.reduce((sum, m) => sum + m.credits, 0);
  const maxMonthly = Math.max(...monthly.map((m) => m.credits), 1);
  const totalEstimated = jobs.reduce((s, j) => s + j.estimatedCredits, 0);
  const totalActual = jobs.reduce((s, j) => s + j.actualCredits, 0);

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Credits and Usage"
        description="What you have, what things cost, and exactly what each charge was for."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Available" value={formatNumber(balance.balance - balance.reserved)} tone={balance.balance - balance.reserved > 0 ? "positive" : "critical"} />
        <Stat label="Balance" value={formatNumber(balance.balance)} sub={`${formatNumber(balance.reserved)} reserved against jobs in flight`} />
        <Stat label="Spent this month" value={formatNumber(spentThisMonth)} />
        <Stat
          label="Released unspent"
          value={formatNumber(Math.max(0, totalEstimated - totalActual))}
          tone={totalEstimated > totalActual ? "positive" : "neutral"}
          sub="estimates that were not used"
        />
      </div>

      <Notice tone="info" title="When you are and are not charged">
        You are charged for a data point only when a provider actually returns it. A record that comes back &ldquo;not
        found&rdquo; costs nothing, a job that fails costs nothing, and a malformed address never reaches a paid
        verification check. Credits are reserved from the estimate before a job runs, so two jobs cannot spend the same
        credit, and the unused remainder is released the moment the job finishes.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Usage history" description="Every ledger entry, newest first." />
            {!history.length ? (
              <Empty title="Nothing spent yet" detail="Charges appear here the moment a provider delivers a billable data point." />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>When</Th>
                    <Th>Type</Th>
                    <Th>Operation</Th>
                    <Th>What for</Th>
                    <Th align="right">Amount</Th>
                    <Th align="right">Balance</Th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((entry) => (
                    <tr key={entry.id}>
                      <Td className="whitespace-nowrap text-muted">{formatDateTime(entry.createdAt)}</Td>
                      <Td>
                        <Badge
                          tone={
                            entry.kind === "debit"
                              ? "critical"
                              : entry.kind === "credit" || entry.kind === "refund"
                                ? "positive"
                                : "neutral"
                          }
                        >
                          {humanise(entry.kind)}
                        </Badge>
                      </Td>
                      <Td className="text-[12px]">
                        {entry.operation ? OPERATION_LABELS[entry.operation as BillableOperation] ?? entry.operation : "—"}
                        {entry.provider ? <div className="text-[11px] text-faint">{entry.provider}</div> : null}
                      </Td>
                      <Td className="max-w-[260px] text-[12px] text-muted">{entry.description}</Td>
                      <Td align="right" className="tnum font-semibold">
                        {entry.kind === "debit" ? "−" : entry.kind === "credit" || entry.kind === "refund" ? "+" : ""}
                        {formatNumber(entry.amount)}
                      </Td>
                      <Td align="right" className="tnum text-muted">{formatNumber(entry.balanceAfter)}</Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="This month" />
            {!monthly.length ? (
              <p className="text-[12.5px] text-muted">Nothing spent this month.</p>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {monthly
                  .slice()
                  .sort((a, b) => b.credits - a.credits)
                  .map((row) => (
                    <li key={row.operation}>
                      <div className="mb-1 flex items-baseline justify-between gap-2">
                        <span className="text-[12px]">{row.label}</span>
                        <span className="tnum text-[12px] font-semibold">{formatNumber(row.credits)}</span>
                      </div>
                      <Meter value={(row.credits / maxMonthly) * 100} showValue={false} tone="accent" label={row.label} />
                      <p className="text-[10.5px] text-faint">{formatNumber(row.operations)} operations</p>
                    </li>
                  ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Price list" description="Cost per unit, in credits." />
            <ul className="flex flex-col divide-y divide-line/60">
              {prices.map((price) => (
                <li key={price.id} className="flex items-baseline justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                  <span className="text-[12.5px]">
                    {OPERATION_LABELS[price.operation] ?? price.operation}
                    <span className="block text-[11px] text-faint">per {price.unitLabel}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="tnum text-[13px] font-semibold">{price.costPerUnit}</span>
                    {price.chargeOnFailure ? (
                      <Badge tone="caution" title={price.chargeOnFailureJustification ?? undefined}>
                        charged on failure
                      </Badge>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] leading-snug text-faint">
              No operation is marked &ldquo;charged on failure&rdquo;. That flag exists only for providers whose
              commercial terms explicitly require payment regardless of outcome, and setting it requires a written
              justification on the price row.
            </p>
          </Card>

          <Card>
            <CardHeader title="Add credits" />
            <form action={grantCreditsAction} className="flex flex-wrap items-end gap-2">
              <Field label="Amount" htmlFor="amount">
                <input id="amount" name="amount" type="number" min={1} defaultValue={500} className={`${inputClass} w-28`} />
              </Field>
              <Field label="Note" htmlFor="description">
                <input id="description" name="description" className={inputClass} placeholder="Top-up" />
              </Field>
              <button type="submit" className={buttonClass()}>Add</button>
            </form>
            <p className="mt-2 text-[11px] leading-snug text-faint">
              In production this is where a billing provider would credit the account. The ledger is append-only, so
              every balance can be reconciled against it.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
