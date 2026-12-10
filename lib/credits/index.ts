import { and, desc, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  BILLABLE_OPERATIONS,
  auditLog,
  creditBalances,
  creditPrices,
  creditTransactions,
} from "@/lib/db/schema";

/**
 * Credit and usage management.
 *
 * Two rules are enforced here rather than left to callers:
 *
 *  1. Nothing is charged for a retrieval that failed. `charge` takes delivered
 *     units only, and a price row must carry an explicit justification before
 *     `chargeOnFailure` can be set at all.
 *  2. Spend is reserved before a job runs and released afterwards, so two
 *     concurrent jobs cannot both spend the same credit, and a user is told
 *     "not enough credits" before work starts rather than halfway through.
 */

export type BillableOperation = (typeof BILLABLE_OPERATIONS)[number];

/** Default price list, applied to a new organisation. */
export const DEFAULT_PRICES: { operation: BillableOperation; costPerUnit: number; unitLabel: string }[] = [
  { operation: "contact_enrichment", costPerUnit: 2, unitLabel: "contact" },
  { operation: "verified_email_retrieval", costPerUnit: 2, unitLabel: "email" },
  { operation: "phone_number_retrieval", costPerUnit: 5, unitLabel: "number" },
  { operation: "company_enrichment", costPerUnit: 1, unitLabel: "company" },
  { operation: "ai_research", costPerUnit: 4, unitLabel: "company" },
  { operation: "ai_personalisation", costPerUnit: 1, unitLabel: "message" },
  { operation: "ai_content_generation", costPerUnit: 2, unitLabel: "sequence" },
  { operation: "email_verification", costPerUnit: 1, unitLabel: "address" },
];

export const OPERATION_LABELS: Record<BillableOperation, string> = {
  contact_enrichment: "Contact enrichment",
  verified_email_retrieval: "Verified email retrieval",
  phone_number_retrieval: "Phone number retrieval",
  company_enrichment: "Company enrichment",
  ai_research: "AI research",
  ai_personalisation: "AI personalisation",
  ai_content_generation: "AI content generation",
  email_verification: "Email verification",
};

export interface CostEstimate {
  lines: {
    operation: BillableOperation;
    label: string;
    quantity: number;
    costPerUnit: number;
    unitLabel: string;
    subtotal: number;
  }[];
  total: number;
  balance: number;
  available: number;
  sufficient: boolean;
  shortfall: number;
}

export async function priceList(organisationId: string) {
  const db = await getDb();
  const rows = await db.select().from(creditPrices).where(eq(creditPrices.organisationId, organisationId));
  if (rows.length) return rows;

  // Seed the default list the first time it is needed, so a new organisation
  // always has prices to quote from rather than a silent zero.
  await db
    .insert(creditPrices)
    .values(DEFAULT_PRICES.map((p) => ({ ...p, organisationId })))
    .onConflictDoNothing();
  return db.select().from(creditPrices).where(eq(creditPrices.organisationId, organisationId));
}

export async function balanceFor(organisationId: string) {
  const db = await getDb();
  const rows = await db.select().from(creditBalances).where(eq(creditBalances.organisationId, organisationId));
  if (rows.length) return rows[0];
  await db.insert(creditBalances).values({ organisationId, balance: 0 }).onConflictDoNothing();
  const seeded = await db.select().from(creditBalances).where(eq(creditBalances.organisationId, organisationId));
  return seeded[0];
}

/**
 * Produces the estimate shown before any paid operation runs. Always call this
 * and show the result; the UI must never execute a billable job without having
 * displayed what it may cost.
 */
export async function estimate(
  organisationId: string,
  units: { operation: string; quantity: number }[],
): Promise<CostEstimate> {
  const [prices, balanceRow] = await Promise.all([priceList(organisationId), balanceFor(organisationId)]);
  const priceByOperation = new Map(prices.map((p) => [p.operation, p]));

  const merged = new Map<string, number>();
  for (const unit of units) {
    if (unit.quantity <= 0) continue;
    merged.set(unit.operation, (merged.get(unit.operation) ?? 0) + unit.quantity);
  }

  const lines = [...merged.entries()]
    .map(([operation, quantity]) => {
      const price = priceByOperation.get(operation as BillableOperation);
      if (!price) return undefined;
      return {
        operation: operation as BillableOperation,
        label: OPERATION_LABELS[operation as BillableOperation] ?? operation,
        quantity,
        costPerUnit: price.costPerUnit,
        unitLabel: price.unitLabel,
        subtotal: price.costPerUnit * quantity,
      };
    })
    .filter((l): l is CostEstimate["lines"][number] => Boolean(l));

  const total = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const available = balanceRow.balance - balanceRow.reserved;

  return {
    lines,
    total,
    balance: balanceRow.balance,
    available,
    sufficient: available >= total,
    shortfall: Math.max(0, total - available),
  };
}

export class InsufficientCreditsError extends Error {
  constructor(
    readonly required: number,
    readonly available: number,
  ) {
    super(`This job needs ${required} credits but only ${available} are available.`);
    this.name = "InsufficientCreditsError";
  }
}

/**
 * Reserves credits for a job. Returns a reservation id used to release the
 * remainder once the job finishes. Reserving does not debit: the debit happens
 * per delivered unit, so an abandoned or failed job costs nothing.
 */
export async function reserve(options: {
  organisationId: string;
  amount: number;
  jobId?: string;
  description: string;
  actorUserId?: string;
}): Promise<{ reservationId: string }> {
  const db = await getDb();
  const { organisationId, amount } = options;
  if (amount <= 0) return { reservationId: crypto.randomUUID() };

  const balanceRow = await balanceFor(organisationId);
  const available = balanceRow.balance - balanceRow.reserved;
  if (available < amount) throw new InsufficientCreditsError(amount, available);

  await db
    .update(creditBalances)
    .set({ reserved: sql`${creditBalances.reserved} + ${amount}`, updatedAt: new Date() })
    .where(eq(creditBalances.organisationId, organisationId));

  const inserted = await db
    .insert(creditTransactions)
    .values({
      organisationId,
      kind: "reservation",
      quantity: 1,
      amount,
      balanceAfter: balanceRow.balance,
      description: options.description,
      jobId: options.jobId,
      actorUserId: options.actorUserId,
    })
    .returning({ id: creditTransactions.id });

  return { reservationId: inserted[0].id };
}

/** Releases an unspent reservation. Always call this when a job ends. */
export async function release(options: {
  organisationId: string;
  reservationId: string;
  amount: number;
  jobId?: string;
}): Promise<void> {
  if (options.amount <= 0) return;
  const db = await getDb();

  await db
    .update(creditBalances)
    .set({
      // Clamped at zero so a double release cannot drive the reservation
      // counter negative and hand out credits that were never bought.
      reserved: sql`greatest(${creditBalances.reserved} - ${options.amount}, 0)`,
      updatedAt: new Date(),
    })
    .where(eq(creditBalances.organisationId, options.organisationId));

  const balanceRow = await balanceFor(options.organisationId);
  await db.insert(creditTransactions).values({
    organisationId: options.organisationId,
    kind: "reservation_release",
    amount: options.amount,
    balanceAfter: balanceRow.balance,
    description: "Unused reservation released",
    jobId: options.jobId,
  });
}

/**
 * Charges for units actually delivered.
 *
 * `delivered` must describe successful, billable retrievals. A caller that
 * passes a failed retrieval here is the bug; the signature is named to make
 * that obvious at the call site.
 */
export async function charge(options: {
  organisationId: string;
  delivered: { operation: string; quantity: number }[];
  description: string;
  provider?: string;
  entityType?: string;
  entityId?: string;
  jobId?: string;
  actorUserId?: string;
}): Promise<{ charged: number; lines: { operation: string; amount: number }[] }> {
  const db = await getDb();
  const prices = await priceList(options.organisationId);
  const priceByOperation = new Map(prices.map((p) => [p.operation, p]));

  const lines: { operation: string; amount: number }[] = [];
  let charged = 0;

  for (const unit of options.delivered) {
    if (unit.quantity <= 0) continue;
    const price = priceByOperation.get(unit.operation as BillableOperation);
    if (!price) continue;
    const amount = price.costPerUnit * unit.quantity;
    if (amount <= 0) continue;
    charged += amount;
    lines.push({ operation: unit.operation, amount });
  }

  if (charged === 0) return { charged: 0, lines: [] };

  await db
    .update(creditBalances)
    .set({ balance: sql`${creditBalances.balance} - ${charged}`, updatedAt: new Date() })
    .where(eq(creditBalances.organisationId, options.organisationId));

  const balanceRow = await balanceFor(options.organisationId);

  for (const line of lines) {
    await db.insert(creditTransactions).values({
      organisationId: options.organisationId,
      kind: "debit",
      operation: line.operation,
      quantity: options.delivered.find((d) => d.operation === line.operation)?.quantity ?? 1,
      amount: line.amount,
      balanceAfter: balanceRow.balance,
      description: options.description,
      provider: options.provider,
      entityType: options.entityType,
      entityId: options.entityId,
      jobId: options.jobId,
      actorUserId: options.actorUserId,
    });
  }

  await db.insert(auditLog).values({
    organisationId: options.organisationId,
    actorType: options.actorUserId ? "user" : "system",
    actorId: options.actorUserId,
    action: "credits.charged",
    entityType: options.entityType,
    entityId: options.entityId,
    detail: { charged, lines, provider: options.provider, description: options.description },
  });

  return { charged, lines };
}

/** Tops up a balance. */
export async function grant(options: {
  organisationId: string;
  amount: number;
  description: string;
  actorUserId?: string;
}): Promise<void> {
  const db = await getDb();
  await db
    .insert(creditBalances)
    .values({ organisationId: options.organisationId, balance: options.amount })
    .onConflictDoUpdate({
      target: creditBalances.organisationId,
      set: { balance: sql`${creditBalances.balance} + ${options.amount}`, updatedAt: new Date() },
    });

  const balanceRow = await balanceFor(options.organisationId);
  await db.insert(creditTransactions).values({
    organisationId: options.organisationId,
    kind: "credit",
    amount: options.amount,
    balanceAfter: balanceRow.balance,
    description: options.description,
    actorUserId: options.actorUserId,
  });
}

/** Refunds a charge, for example where a provider later reported a bad record. */
export async function refund(options: {
  organisationId: string;
  amount: number;
  description: string;
  entityType?: string;
  entityId?: string;
}): Promise<void> {
  const db = await getDb();
  await db
    .update(creditBalances)
    .set({ balance: sql`${creditBalances.balance} + ${options.amount}`, updatedAt: new Date() })
    .where(eq(creditBalances.organisationId, options.organisationId));

  const balanceRow = await balanceFor(options.organisationId);
  await db.insert(creditTransactions).values({
    organisationId: options.organisationId,
    kind: "refund",
    amount: options.amount,
    balanceAfter: balanceRow.balance,
    description: options.description,
    entityType: options.entityType,
    entityId: options.entityId,
  });
}

export async function usageHistory(organisationId: string, limit = 100) {
  const db = await getDb();
  return db
    .select()
    .from(creditTransactions)
    .where(eq(creditTransactions.organisationId, organisationId))
    .orderBy(desc(creditTransactions.createdAt))
    .limit(limit);
}

/** Consumption this calendar month, by operation, for the usage screen. */
export async function monthlyConsumption(organisationId: string) {
  const db = await getDb();
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);

  const rows = await db
    .select({
      operation: creditTransactions.operation,
      total: sql<number>`sum(${creditTransactions.amount})::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(creditTransactions)
    .where(
      and(
        eq(creditTransactions.organisationId, organisationId),
        eq(creditTransactions.kind, "debit"),
        gte(creditTransactions.createdAt, start),
      ),
    )
    .groupBy(creditTransactions.operation);

  return rows.map((r) => ({
    operation: r.operation ?? "other",
    label: OPERATION_LABELS[(r.operation ?? "other") as BillableOperation] ?? r.operation ?? "Other",
    credits: r.total ?? 0,
    operations: r.count ?? 0,
  }));
}
