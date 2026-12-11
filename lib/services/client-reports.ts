import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  clientReports,
  clients,
  companies,
  contentDistribution,
  contentMetrics,
  contentPieces,
  deliverables,
  retainers,
  timeEntries,
} from "@/lib/db/schema";
import { RELIABILITY_RULE } from "@/lib/services/content";
import { hoursOf, pounds, profitability } from "@/lib/services/clients";
import { formatDate } from "@/lib/format";

/**
 * Client reporting.
 *
 * A monthly report is where a marketing platform is most tempted to flatter
 * its owner, because the reader is the person paying and the writer is the
 * person being paid. Three things keep it straight.
 *
 * Every line carries its basis: what was counted, over what period, from
 * where. A reader can tell a delivered deliverable from a platform-reported
 * impression without having to know the product.
 *
 * The report records what it would not say. `withheld` is part of the
 * document, not a developer comment: if open rates are unreliable, or no
 * ranking provider is connected, or a figure rests on too little data, the
 * report says so where the figure would have been. A report whose gaps are
 * invisible reads as a complete picture.
 *
 * Nothing is written as commentary unless a person writes it. The platform
 * assembles figures; it does not narrate them into a story about how well
 * the month went.
 */

export interface ReportLine {
  label: string;
  value: string;
  /** What was counted, and over what. */
  basis: string;
  reliability?: string;
}

export interface ReportSection {
  heading: string;
  lines: ReportLine[];
  note?: string;
}

export interface BuiltReport {
  sections: ReportSection[];
  withheld: { what: string; why: string }[];
}

/**
 * Things a client report is routinely expected to contain that this platform
 * will not assert, with the reason in each case.
 *
 * Listed in the report itself rather than quietly omitted, because a reader
 * who does not see a ranking figure assumes it was forgotten, not refused.
 */
function standardWithholdings(options: {
  hasSendingActivity: boolean;
  hasRankingProvider: boolean;
}): { what: string; why: string }[] {
  const withheld: { what: string; why: string }[] = [
    {
      what: "Email open rates",
      why: "Privacy features in modern mail clients pre-load images, so an open is recorded whether or not anyone read the message. The figure is not reliable enough to report, and replies are counted instead.",
    },
  ];
  if (!options.hasRankingProvider) {
    withheld.push({
      what: "Search rankings and keyword volumes",
      why: "No ranking data provider is connected, so there is nothing measured to report. An estimate would be a guess with a decimal point on it.",
    });
  }
  if (!options.hasSendingActivity) {
    withheld.push({
      what: "Outbound email results",
      why: "No email was sent in this period, so there is nothing to report rather than a row of zeros that implies the activity ran and failed.",
    });
  }
  return withheld;
}

/**
 * Assembles a report from what is actually on record for the period.
 *
 * Returns the figures only. Whether they are good news is for the person
 * sending it to say.
 */
export async function buildReport(options: {
  organisationId: string;
  clientId: string;
  from: Date;
  to: Date;
}): Promise<BuiltReport> {
  const db = await getDb();
  const org = options.organisationId;
  const period = `${formatDate(options.from)} to ${formatDate(options.to)}`;

  const [client] = await db
    .select({ id: clients.id, companyId: clients.companyId, name: companies.name })
    .from(clients)
    .innerJoin(companies, eq(clients.companyId, companies.id))
    .where(and(eq(clients.organisationId, org), eq(clients.id, options.clientId)))
    .limit(1);
  if (!client) throw new Error("No such client.");

  const [delivered, outstanding, timeRows, theirRetainers, profit] = await Promise.all([
    db
      .select()
      .from(deliverables)
      .where(
        and(
          eq(deliverables.clientId, client.id),
          eq(deliverables.state, "delivered"),
          gte(deliverables.deliveredAt, options.from),
          lte(deliverables.deliveredAt, options.to),
        ),
      ),
    db
      .select()
      .from(deliverables)
      .where(
        and(
          eq(deliverables.clientId, client.id),
          sql`${deliverables.state} not in ('delivered','cancelled')`,
        ),
      ),
    db
      .select({ minutes: timeEntries.minutes, billable: timeEntries.isBillable })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.clientId, client.id),
          gte(timeEntries.workedOn, options.from),
          lte(timeEntries.workedOn, options.to),
        ),
      ),
    db.select().from(retainers).where(and(eq(retainers.clientId, client.id), eq(retainers.isActive, true))),
    profitability({ organisationId: org, from: options.from, to: options.to, clientId: client.id }),
  ]);

  const sections: ReportSection[] = [];

  /* 1. What was delivered. Counted, not characterised. */
  const deliveryLines: ReportLine[] = [
    {
      label: "Delivered in this period",
      value: String(delivered.length),
      basis: `Deliverables marked delivered between ${period}.`,
    },
    {
      label: "Still open",
      value: String(outstanding.length),
      basis: "Deliverables not yet delivered or cancelled, as at today.",
    },
  ];
  const outOfScope = delivered.filter((d) => !d.inScope);
  if (outOfScope.length) {
    deliveryLines.push({
      label: "Delivered outside the retainer",
      value: String(outOfScope.length),
      basis: "Deliverables recorded as out of scope. Each was agreed separately.",
    });
  }
  sections.push({
    heading: "Work delivered",
    lines: deliveryLines,
    note: delivered.length
      ? delivered.map((d) => d.title).join(" · ")
      : "Nothing was marked delivered in this period.",
  });

  /* 2. Time. Reported against included hours only where there are any. */
  const minutes = timeRows.reduce((t, r) => t + r.minutes, 0);
  const timeScoped = theirRetainers.filter((r) => r.includedHours !== null);
  const timeLines: ReportLine[] = [
    {
      label: "Hours worked",
      value: String(hoursOf(minutes)),
      basis: `Time entries recorded against this client between ${period}.`,
    },
  ];
  if (timeScoped.length) {
    const included = timeScoped.reduce((t, r) => t + (r.includedHours ?? 0), 0);
    timeLines.push({
      label: "Hours included in the retainer",
      value: String(included),
      basis: "From the active retainer agreements.",
    });
    const over = Math.round(Math.max(0, hoursOf(minutes) - included) * 100) / 100;
    timeLines.push({
      label: "Hours beyond the retainer",
      value: String(over),
      basis: over > 0 ? "Worked and absorbed unless separately agreed." : "None.",
    });
  } else if (theirRetainers.length) {
    timeLines.push({
      label: "Hours included in the retainer",
      value: "Not applicable",
      basis: "This retainer is scoped by deliverable rather than by time, so there is no hours allowance to be over.",
    });
  }
  sections.push({ heading: "Time", lines: timeLines });

  /* 3. Content published for this client, and what is measured about it. */
  const published = await db
    .select({ id: contentPieces.id, title: contentPieces.title, publishedAt: contentPieces.publishedAt })
    .from(contentPieces)
    .innerJoin(deliverables, eq(deliverables.contentPieceId, contentPieces.id))
    .where(
      and(
        eq(deliverables.clientId, client.id),
        eq(contentPieces.state, "published"),
        gte(contentPieces.publishedAt, options.from),
        lte(contentPieces.publishedAt, options.to),
      ),
    );

  if (published.length) {
    const metrics = await db
      .select()
      .from(contentMetrics)
      .where(
        and(
          eq(contentMetrics.organisationId, org),
          inArray(
            contentMetrics.pieceId,
            published.map((p) => p.id),
          ),
        ),
      );

    const lines: ReportLine[] = [
      {
        label: "Pieces published",
        value: String(published.length),
        basis: `Content marked published between ${period}.`,
      },
    ];

    /*
     * Totalled within a reliability class and never across one, exactly as
     * the performance screen does. A client report is the last place to start
     * adding measured visits to platform-reported impressions.
     */
    const byClass = new Map<string, Map<string, number>>();
    for (const m of metrics) {
      const bucket = byClass.get(m.reliability) ?? new Map<string, number>();
      bucket.set(m.metric, (bucket.get(m.metric) ?? 0) + m.value);
      byClass.set(m.reliability, bucket);
    }
    for (const [reliability, bucket] of byClass) {
      for (const [metric, value] of bucket) {
        lines.push({
          label: metric.replace(/_/g, " "),
          value: String(value),
          basis:
            reliability === "measured"
              ? "Counted on a property you control."
              : reliability === "reported_by_platform"
                ? "As reported by the platform it was published on. Not independently verifiable."
                : "An estimate, not a count.",
          reliability,
        });
      }
    }
    sections.push({
      heading: "Content",
      lines,
      note: metrics.length ? RELIABILITY_RULE : "No performance figures have been recorded for these pieces yet.",
    });
  }

  /* 4. Commercial, for the agency's own copy. Margin only where it is known. */
  const p = profit[0];
  if (p) {
    const commercial: ReportLine[] = [
      {
        label: "Retainer value for the period",
        value: `£${pounds(p.retainerValue).toFixed(2)}`,
        basis: "From the active retainer agreements, apportioned to the period.",
      },
    ];
    if (p.additionalCharges) {
      commercial.push({
        label: "Agreed extras delivered",
        value: `£${pounds(p.additionalCharges).toFixed(2)}`,
        basis: "Out-of-scope deliverables with a separately agreed charge.",
      });
    }
    commercial.push({
      label: "Cost to serve",
      value: p.cost === null ? "Withheld" : `£${pounds(p.cost).toFixed(2)}`,
      /*
       * The caveat belongs in the snapshot, not only on the live screen. A
       * report is read months later by someone who will not remember that
       * part of this figure was costed at a rate set after the work was done.
       */
      basis: p.costWithheld ?? p.costCaveat ?? "Hours worked at the cost rates on file.",
      reliability: p.costCaveat ? "estimated" : undefined,
    });
    if (p.margin !== null) {
      commercial.push({
        label: "Margin",
        value: `£${pounds(p.margin).toFixed(2)}${p.marginPercent !== null ? ` (${Math.round(p.marginPercent * 100)}%)` : ""}`,
        basis: p.costCaveat
          ? "Revenue for the period less cost to serve. Part of that cost is estimated, so this margin is too."
          : "Revenue for the period less cost to serve.",
        reliability: p.costCaveat ? "estimated" : undefined,
      });
    }
    sections.push({
      heading: "Commercial",
      lines: commercial,
      note: "This section is for your own records. It is not included in what is sent to the client.",
    });
  }

  const sendingActivity = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(contentDistribution)
    .where(
      and(
        eq(contentDistribution.organisationId, org),
        eq(contentDistribution.channel, "outbound_sequence"),
        gte(contentDistribution.publishedAt, options.from),
        lte(contentDistribution.publishedAt, options.to),
      ),
    );

  return {
    sections,
    withheld: standardWithholdings({
      hasSendingActivity: (sendingActivity[0]?.total ?? 0) > 0,
      hasRankingProvider: false,
    }),
  };
}

/** Saves a report as it stands, so what was said stays answerable. */
export async function saveReport(options: {
  organisationId: string;
  clientId: string;
  title: string;
  from: Date;
  to: Date;
  commentary?: string;
  userId?: string;
}): Promise<{ reportId: string; sections: number; withheld: number }> {
  const db = await getDb();
  const built = await buildReport({
    organisationId: options.organisationId,
    clientId: options.clientId,
    from: options.from,
    to: options.to,
  });

  const [report] = await db
    .insert(clientReports)
    .values({
      organisationId: options.organisationId,
      clientId: options.clientId,
      title: options.title,
      periodStart: options.from,
      periodEnd: options.to,
      snapshot: built,
      commentary: options.commentary ?? null,
      commentaryEngine: options.commentary ? "manual" : "none",
      state: "draft",
      createdByUserId: options.userId,
    })
    .returning({ id: clientReports.id });

  return { reportId: report.id, sections: built.sections.length, withheld: built.withheld.length };
}

/**
 * Whether a report may be sent.
 *
 * A report goes to someone outside the business, so it needs a named person
 * behind it. The commercial section never leaves the building.
 */
export function maySend(report: {
  state: string;
  approvedByUserId: string | null;
  snapshot: BuiltReport;
}): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (report.state === "sent") reasons.push("It has already been sent.");
  if (!report.approvedByUserId) reasons.push("Nobody has approved it. A report leaves the business, so a person signs it off.");
  if (!report.snapshot.sections.length) reasons.push("There is nothing in it.");
  return { allowed: reasons.length === 0, reasons };
}

/** The sections a client actually receives. Commercial is kept back. */
export function clientFacingSections(snapshot: BuiltReport): ReportSection[] {
  return snapshot.sections.filter((s) => s.heading !== "Commercial");
}
