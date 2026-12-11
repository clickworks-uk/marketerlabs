import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  campaigns,
  clientReports,
  clients,
  companies,
  contacts,
  contentPieces,
  costRates,
  deliverables,
  retainers,
  timeEntries,
  users,
} from "@/lib/db/schema";
import type { DeliverableState } from "@/lib/db/schema/clients";

/**
 * Client Delivery.
 *
 * Two rules do most of the work here.
 *
 * Margin is withheld unless a cost rate is on file. The platform knows hours
 * and it knows retainer value, but what an hour costs the agency is something
 * only the agency can say. A margin computed from an assumed rate would look
 * exactly like a measured one and would be taken into a pricing conversation.
 *
 * Scope is counted, never estimated. Hours over the included hours, and work
 * marked out of scope, are both facts on record. Where a retainer is scoped by
 * deliverable rather than by time, there is no hours figure to be over, and
 * the screens say that instead of inventing a denominator.
 */

/** Money is held in pence throughout; this is the only place that divides. */
export function pounds(pence: number): number {
  return pence / 100;
}

export function hoursOf(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/* -------------------------------------------------------------------------- */
/*  Cost rates                                                                */
/* -------------------------------------------------------------------------- */

export interface RateLookup {
  /** Pence per hour for this user, or the default, or undefined. */
  forUser(userId: string | null | undefined): number | undefined;
  hasAny: boolean;
  defaultRate?: number;
  perUser: number;
}

/**
 * The rates in force, newest first.
 *
 * A rate is matched to a person where one exists and falls back to the
 * organisation default. Where neither exists the answer is `undefined`, which
 * is what every caller must handle rather than substituting a guess.
 */
export async function rateLookup(organisationId: string): Promise<RateLookup> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(costRates)
    .where(eq(costRates.organisationId, organisationId))
    .orderBy(desc(costRates.effectiveFrom));

  const byUser = new Map<string, number>();
  let fallback: number | undefined;
  for (const row of rows) {
    if (row.isDefault || !row.userId) {
      if (fallback === undefined) fallback = row.hourlyCost;
      continue;
    }
    if (!byUser.has(row.userId)) byUser.set(row.userId, row.hourlyCost);
  }

  return {
    forUser: (userId) => (userId ? byUser.get(userId) ?? fallback : fallback),
    hasAny: rows.length > 0,
    defaultRate: fallback,
    perUser: byUser.size,
  };
}

/* -------------------------------------------------------------------------- */
/*  Profitability                                                             */
/* -------------------------------------------------------------------------- */

export interface Profitability {
  clientId: string;
  clientName: string;
  /** Retainer value covering the period, in pence. */
  retainerValue: number;
  /** Agreed extras actually delivered in the period, in pence. */
  additionalCharges: number;
  revenue: number;

  minutes: number;
  billableMinutes: number;
  /** Hours the retainers include, null where they are scoped by deliverable. */
  includedHours: number | null;
  /** Hours beyond what is included. Null when there is nothing to be over. */
  hoursOverIncluded: number | null;

  /** Pence, and only where every hour had a rate behind it. */
  cost: number | null;
  margin: number | null;
  marginPercent: number | null;
  /** Why margin is absent, where it is. */
  costWithheld?: string;

  /** Minutes logged by someone with no rate on file. */
  minutesWithoutRate: number;
  /**
   * Minutes costed at a rate in force today rather than one recorded at the
   * time the work was done. Surfaced because such a cost is an estimate
   * wearing the same clothes as a measurement.
   */
  minutesAtTodaysRate: number;
  /** Set when any of the cost rests on today's rate rather than the day's. */
  costCaveat?: string;
  effectiveHourlyRate: number | null;
}

/**
 * What a client earned and what it cost to serve them.
 *
 * Cost is all-or-nothing on purpose. Summing the hours that happen to have a
 * rate and ignoring the rest would produce a cost that is confidently too low
 * and a margin that is confidently too high.
 */
export async function profitability(options: {
  organisationId: string;
  from: Date;
  to: Date;
  clientId?: string;
}): Promise<Profitability[]> {
  const db = await getDb();
  const org = options.organisationId;

  const clientRows = await db
    .select({ id: clients.id, name: companies.name })
    .from(clients)
    .innerJoin(companies, eq(clients.companyId, companies.id))
    .where(
      and(eq(clients.organisationId, org), options.clientId ? eq(clients.id, options.clientId) : sql`true`),
    )
    .orderBy(asc(companies.name));

  if (!clientRows.length) return [];
  const ids = clientRows.map((c) => c.id);

  const [retainerRows, timeRows, deliverableRows, rates] = await Promise.all([
    db
      .select()
      .from(retainers)
      .where(and(eq(retainers.organisationId, org), inArray(retainers.clientId, ids))),
    db
      .select()
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.organisationId, org),
          inArray(timeEntries.clientId, ids),
          gte(timeEntries.workedOn, options.from),
          lte(timeEntries.workedOn, options.to),
        ),
      ),
    db
      .select()
      .from(deliverables)
      .where(
        and(
          eq(deliverables.organisationId, org),
          inArray(deliverables.clientId, ids),
          eq(deliverables.state, "delivered"),
          gte(deliverables.deliveredAt, options.from),
          lte(deliverables.deliveredAt, options.to),
        ),
      ),
    rateLookup(org),
  ]);

  /* How many billing periods of each retainer fall inside the window. */
  const periodsIn = (billingPeriod: string): number => {
    const days = (options.to.getTime() - options.from.getTime()) / 86_400_000;
    switch (billingPeriod) {
      case "monthly":
        return days / 30.44;
      case "quarterly":
        return days / 91.31;
      case "annual":
        return days / 365.25;
      default:
        return 1;
    }
  };

  return clientRows.map((client) => {
    const theirRetainers = retainerRows.filter(
      (r) =>
        r.clientId === client.id &&
        r.isActive &&
        r.startsOn <= options.to &&
        (!r.endsOn || r.endsOn >= options.from),
    );
    const theirTime = timeRows.filter((t) => t.clientId === client.id);
    const theirDeliverables = deliverableRows.filter((d) => d.clientId === client.id);

    const retainerValue = Math.round(
      theirRetainers.reduce((total, r) => total + r.amount * periodsIn(r.billingPeriod), 0),
    );
    const additionalCharges = theirDeliverables
      .filter((d) => !d.inScope && d.additionalCharge)
      .reduce((total, d) => total + (d.additionalCharge ?? 0), 0);

    const minutes = theirTime.reduce((t, e) => t + e.minutes, 0);
    const billableMinutes = theirTime.filter((e) => e.isBillable).reduce((t, e) => t + e.minutes, 0);

    /*
     * Included hours only exist where a retainer is scoped by time. A
     * retainer scoped by deliverable contributes nothing here rather than
     * contributing a zero, which would make every such client read as over.
     */
    const timeScoped = theirRetainers.filter((r) => r.includedHours !== null);
    const includedHours = timeScoped.length
      ? Math.round(
          timeScoped.reduce((t, r) => t + (r.includedHours ?? 0) * periodsIn(r.billingPeriod), 0) * 100,
        ) / 100
      : null;

    const worked = hoursOf(minutes);
    const hoursOverIncluded =
      includedHours === null ? null : Math.round(Math.max(0, worked - includedHours) * 100) / 100;

    /* Cost, only where every logged minute had a rate behind it. */
    let cost = 0;
    let minutesWithoutRate = 0;
    let minutesAtTodaysRate = 0;
    for (const entry of theirTime) {
      /*
       * An entry logged before any rate existed has none frozen on it. Falling
       * back to the rate in force today is the only way such time is ever
       * costed, and it is worth having — but it is today's rate applied to
       * last month's work, so the share of cost that rests on it is counted
       * and reported rather than blended in silently.
       */
      const rate = entry.costRateAtEntry ?? rates.forUser(entry.userId);
      if (rate === undefined) {
        minutesWithoutRate += entry.minutes;
        continue;
      }
      if (entry.costRateAtEntry === null) minutesAtTodaysRate += entry.minutes;
      cost += Math.round((entry.minutes / 60) * rate);
    }

    const revenue = retainerValue + additionalCharges;
    const costKnown = minutes > 0 && minutesWithoutRate === 0;
    const margin = costKnown ? revenue - cost : null;

    return {
      clientId: client.id,
      clientName: client.name,
      retainerValue,
      additionalCharges,
      revenue,
      minutes,
      billableMinutes,
      includedHours,
      hoursOverIncluded,
      cost: costKnown ? cost : null,
      margin,
      marginPercent: margin !== null && revenue > 0 ? margin / revenue : null,
      costWithheld: costKnown
        ? undefined
        : minutes === 0
          ? "No time has been recorded for this period, so there is nothing to cost."
          : `${hoursOf(minutesWithoutRate)} of ${worked} hours were logged by someone with no cost rate on file. Cost is withheld rather than computed from the hours that happen to have one.`,
      minutesWithoutRate,
      minutesAtTodaysRate,
      costCaveat:
        costKnown && minutesAtTodaysRate > 0
          ? `${hoursOf(minutesAtTodaysRate)} of ${worked} hours had no cost rate recorded when they were logged, so they are costed at the rate in force today. That part of the figure is an estimate.`
          : undefined,
      effectiveHourlyRate: worked > 0 ? Math.round(revenue / worked) : null,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  Reading                                                                   */
/* -------------------------------------------------------------------------- */

export async function clientList(organisationId: string) {
  const db = await getDb();
  return db
    .select({
      id: clients.id,
      status: clients.status,
      health: clients.health,
      healthNote: clients.healthNote,
      healthAssessedAt: clients.healthAssessedAt,
      startedAt: clients.startedAt,
      companyId: companies.id,
      name: companies.name,
      domain: companies.domain,
      industry: companies.industry,
      accountManager: users.name,
      retainerCount: sql<number>`(
        select count(*)::int from retainers r
        where r.client_id = clients.id and r.is_active = true
      )`,
      monthlyValue: sql<number>`(
        select coalesce(sum(
          case r.billing_period
            when 'monthly' then r.amount
            when 'quarterly' then r.amount / 3
            when 'annual' then r.amount / 12
            else 0
          end
        ), 0)::int
        from retainers r
        where r.client_id = clients.id and r.is_active = true
      )`,
      openDeliverables: sql<number>`(
        select count(*)::int from deliverables d
        where d.client_id = clients.id and d.state not in ('delivered','cancelled')
      )`,
      overdueDeliverables: sql<number>`(
        select count(*)::int from deliverables d
        where d.client_id = clients.id
          and d.state not in ('delivered','cancelled')
          and d.due_on is not null and d.due_on < now()
      )`,
    })
    .from(clients)
    .innerJoin(companies, eq(clients.companyId, companies.id))
    .leftJoin(users, eq(clients.accountManagerId, users.id))
    .where(eq(clients.organisationId, organisationId))
    .orderBy(asc(companies.name));
}

export async function clientDetail(organisationId: string, clientId: string) {
  const db = await getDb();
  const [row] = await db
    .select({
      client: clients,
      company: companies,
      accountManager: users.name,
    })
    .from(clients)
    .innerJoin(companies, eq(clients.companyId, companies.id))
    .leftJoin(users, eq(clients.accountManagerId, users.id))
    .where(and(eq(clients.organisationId, organisationId), eq(clients.id, clientId)))
    .limit(1);
  if (!row) return undefined;

  const [theirRetainers, theirDeliverables, recentTime, reports, contactRows] = await Promise.all([
    db
      .select()
      .from(retainers)
      .where(eq(retainers.clientId, clientId))
      .orderBy(desc(retainers.isActive), desc(retainers.startsOn)),
    db
      .select({
        deliverable: deliverables,
        owner: users.name,
        contentTitle: contentPieces.title,
        campaignName: campaigns.name,
      })
      .from(deliverables)
      .leftJoin(users, eq(deliverables.ownerUserId, users.id))
      .leftJoin(contentPieces, eq(deliverables.contentPieceId, contentPieces.id))
      .leftJoin(campaigns, eq(deliverables.campaignId, campaigns.id))
      .where(eq(deliverables.clientId, clientId))
      .orderBy(asc(deliverables.dueOn)),
    db
      .select({ entry: timeEntries, who: users.name })
      .from(timeEntries)
      .leftJoin(users, eq(timeEntries.userId, users.id))
      .where(eq(timeEntries.clientId, clientId))
      .orderBy(desc(timeEntries.workedOn))
      .limit(25),
    db
      .select()
      .from(clientReports)
      .where(eq(clientReports.clientId, clientId))
      .orderBy(desc(clientReports.periodStart)),
    db
      .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email })
      .from(contacts)
      .where(eq(contacts.companyId, row.company.id)),
  ]);

  return {
    ...row,
    retainers: theirRetainers,
    deliverables: theirDeliverables,
    recentTime,
    reports,
    contacts: contactRows,
  };
}

export const DELIVERABLE_LABELS: Record<DeliverableState, string> = {
  planned: "Planned",
  in_progress: "In progress",
  blocked: "Blocked",
  with_client: "With client",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const STATUS_LABELS: Record<string, string> = {
  prospective: "Prospective",
  onboarding: "Onboarding",
  active: "Active",
  paused: "Paused",
  offboarding: "Offboarding",
  former: "Former",
};
