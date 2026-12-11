/**
 * Checks the controls Client Delivery exists to enforce.
 *
 * The central ones: margin is withheld unless every logged hour had a cost
 * rate behind it, a retainer scoped by deliverable is never reported as over
 * its hours, a report says what it refused to include, the commercial section
 * never reaches the client, and a report cannot be sent without a named
 * person approving it.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { clients, companies, costRates, retainers, timeEntries, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { hoursOf, profitability, rateLookup } from "@/lib/services/clients";
import { buildReport, clientFacingSections, maySend } from "@/lib/services/client-reports";

const DAY = 86_400_000;

async function main() {
  const session = await requireSession();
  const org = session.organisationId;
  const db = await getDb();
  const failures: string[] = [];

  const from = new Date(Date.now() - 30 * DAY);
  const to = new Date();

  /* A disposable client to exercise the rules against. */
  const [company] = await db
    .insert(companies)
    .values({
      organisationId: org,
      name: "Check Fixture Ltd",
      domain: `check-fixture-${Date.now()}.example`,
      sourceProvider: "sample_dataset",
    })
    .returning({ id: companies.id });

  const [client] = await db
    .insert(clients)
    .values({ organisationId: org, companyId: company.id, status: "active", startedAt: from })
    .returning({ id: clients.id });

  const cleanup = async () => {
    await db.delete(timeEntries).where(eq(timeEntries.clientId, client.id));
    await db.delete(retainers).where(eq(retainers.clientId, client.id));
    await db.delete(clients).where(eq(clients.id, client.id));
    await db.delete(companies).where(eq(companies.id, company.id));
  };

  try {
    /* 1. A retainer scoped by deliverable has no hours allowance to be over. */
    const [byDeliverable] = await db
      .insert(retainers)
      .values({
        organisationId: org,
        clientId: client.id,
        name: "Scoped by deliverable",
        amount: 150_000,
        billingPeriod: "monthly",
        includedHours: null,
        startsOn: from,
      })
      .returning({ id: retainers.id });

    await db.insert(timeEntries).values({
      organisationId: org,
      clientId: client.id,
      userId: session.userId,
      minutes: 600,
      workedOn: new Date(Date.now() - 2 * DAY),
      description: "check fixture",
    });

    let [p] = await profitability({ organisationId: org, from, to, clientId: client.id });
    if (p.includedHours !== null) {
      failures.push("a retainer scoped by deliverable reported an hours allowance");
    }
    if (p.hoursOverIncluded !== null) {
      failures.push("a retainer with no hours allowance was reported as over it");
    }

    /* 2. With no cost rate on file, margin is withheld rather than guessed. */
    const rates = await rateLookup(org);
    if (!rates.hasAny) {
      if (p.cost !== null) failures.push("a cost was computed with no cost rate on file");
      if (p.margin !== null) failures.push("a margin was computed with no cost rate on file");
      if (!p.costWithheld) failures.push("cost was withheld without saying why");
      if (p.minutesWithoutRate !== 600) {
        failures.push(`unrated minutes were miscounted: ${p.minutesWithoutRate} instead of 600`);
      }
    }

    /* 3. With a rate on file, cost and margin appear and reconcile. */
    const [rate] = await db
      .insert(costRates)
      .values({ organisationId: org, isDefault: true, hourlyCost: 4_000, note: "check fixture" })
      .returning({ id: costRates.id });

    [p] = await profitability({ organisationId: org, from, to, clientId: client.id });
    if (p.cost === null) failures.push("cost stayed withheld after a default rate was recorded");
    else if (p.cost !== 40_000) failures.push(`cost was ${p.cost} pence, expected 40000 for 10 hours at £40`);
    if (p.margin === null) failures.push("margin stayed withheld after a default rate was recorded");
    else if (p.margin !== p.revenue - (p.cost ?? 0)) failures.push("margin did not reconcile with revenue less cost");

    /*
     * 3b. The ten hours were logged before any rate existed, so they carry no
     * frozen rate and are costed at the rate in force today. That is useful,
     * but it is today's rate applied to older work, and it must be declared
     * rather than presented as a measurement.
     */
    if (p.minutesAtTodaysRate !== 600) {
      failures.push(
        `time logged before any rate existed was not counted as costed at today's rate: ${p.minutesAtTodaysRate} minutes`,
      );
    }
    if (!p.costCaveat) {
      failures.push("cost rested partly on today's rate without saying so");
    } else if (!/estimate/i.test(p.costCaveat)) {
      failures.push("the cost caveat did not describe the affected part as an estimate");
    }

    /*
     * Time logged after a rate exists freezes it, and is not caveated.
     */
    const [frozenEntry] = await db
      .insert(timeEntries)
      .values({
        organisationId: org,
        clientId: client.id,
        userId: session.userId,
        minutes: 120,
        workedOn: new Date(Date.now() - DAY),
        description: "check fixture, rate frozen",
        costRateAtEntry: 5_000,
      })
      .returning({ id: timeEntries.id });
    [p] = await profitability({ organisationId: org, from, to, clientId: client.id });
    if (p.minutesAtTodaysRate !== 600) {
      failures.push("an entry with a frozen rate was counted as costed at today's rate");
    }
    await db.delete(timeEntries).where(eq(timeEntries.id, frozenEntry.id));

    /* 4. One unrated hour is enough to withhold the whole cost again. */
    const [ghost] = await db
      .insert(users)
      .values({ name: "Check Fixture User", email: `check-fixture-${Date.now()}@example.invalid` })
      .returning({ id: users.id });
    const [ghostEntry] = await db
      .insert(timeEntries)
      .values({
        organisationId: org,
        clientId: client.id,
        userId: ghost.id,
        minutes: 60,
        workedOn: new Date(Date.now() - DAY),
        description: "check fixture, unrated",
      })
      .returning({ id: timeEntries.id });

    /*
     * The default rate still covers this person, so cost stays known. That is
     * correct: a default exists precisely so an unlisted person is costed.
     * Remove the default and it must be withheld again.
     */
    await db.delete(costRates).where(eq(costRates.id, rate.id));

    /*
     * Only assert the withholding rule when no rate is left to fall back on.
     * The organisation may legitimately have its own rates on file, and this
     * check must not delete those to make its assertion true.
     */
    const remaining = await rateLookup(org);
    [p] = await profitability({ organisationId: org, from, to, clientId: client.id });
    if (!remaining.hasAny) {
      if (p.cost !== null) failures.push("cost survived the removal of the only rate on file");
      if (!p.costWithheld) failures.push("cost was withheld again without saying why");
    } else if (p.cost === null) {
      failures.push("cost was withheld even though a fallback rate is still on file");
    }

    await db.delete(timeEntries).where(eq(timeEntries.id, ghostEntry.id));
    await db.delete(users).where(eq(users.id, ghost.id));

    /* 5. Hours convert correctly. */
    if (hoursOf(90) !== 1.5) failures.push(`90 minutes came out as ${hoursOf(90)} hours`);

    /* 6. A report states what it would not say. */
    const report = await buildReport({ organisationId: org, clientId: client.id, from, to });
    if (!report.withheld.length) failures.push("a report withheld nothing at all, not even open rates");
    const openRates = report.withheld.find((w) => /open rate/i.test(w.what));
    if (!openRates) failures.push("a report did not decline to report open rates");
    else if (!/privacy|pre-load|reliab/i.test(openRates.why)) {
      failures.push("open rates were withheld without explaining why");
    }
    for (const w of report.withheld) {
      if (!w.why.trim()) failures.push(`"${w.what}" was withheld with no reason given`);
    }

    /*
     * 6b. A cost that rests partly on a rate set after the work was done must
     * carry that caveat into the snapshot, not only onto the live screen. A
     * report is read months later by someone who will not remember.
     */
    const commercial = report.sections.find((sec) => sec.heading === "Commercial");
    if (commercial) {
      const costLine = commercial.lines.find((l) => l.label === "Cost to serve");
      const [current] = await profitability({ organisationId: org, from, to, clientId: client.id });
      if (current.costCaveat && costLine && !/estimate/i.test(costLine.basis)) {
        failures.push("a partly estimated cost was reported without saying so");
      }
      const marginLine = commercial.lines.find((l) => l.label === "Margin");
      if (current.costCaveat && marginLine && !/estimate/i.test(marginLine.basis)) {
        failures.push("a margin resting on an estimated cost was reported as though measured");
      }
    }

    /* 7. Every line states its basis. */
    for (const section of report.sections) {
      for (const line of section.lines) {
        if (!line.basis.trim()) failures.push(`"${section.heading} / ${line.label}" has no basis`);
      }
    }

    /* 8. The commercial section never reaches the client. */
    const facing = clientFacingSections(report);
    if (facing.some((s) => s.heading === "Commercial")) {
      failures.push("the commercial section was included in what the client receives");
    }
    if (report.sections.some((s) => s.heading === "Commercial") && facing.length !== report.sections.length - 1) {
      failures.push("filtering the commercial section removed the wrong number of sections");
    }

    /* 9. A report cannot be sent without a named approver. */
    const unapproved = maySend({ state: "draft", approvedByUserId: null, snapshot: report });
    if (unapproved.allowed) failures.push("a report could be sent with nobody approving it");
    if (!unapproved.reasons.some((r) => /approv/i.test(r))) {
      failures.push("sending was blocked without mentioning approval");
    }
    const approved = maySend({ state: "approved", approvedByUserId: session.userId, snapshot: report });
    if (!approved.allowed) failures.push(`an approved report could not be sent: ${approved.reasons.join("; ")}`);
    const alreadySent = maySend({ state: "sent", approvedByUserId: session.userId, snapshot: report });
    if (alreadySent.allowed) failures.push("a report could be sent twice");

    void byDeliverable;
  } finally {
    await cleanup();
  }

  if (failures.length) {
    console.error(`${failures.length} failure(s):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log("Client controls hold: margin is withheld unless every logged hour has a cost");
  console.log("rate behind it and returns once one does, a retainer scoped by deliverable is");
  console.log("never reported as over an hours allowance it does not have, every report line");
  console.log("states what it counted, a report records what it declined to say and why,");
  console.log("the commercial section never reaches the client, and a report cannot be sent");
  console.log("without a named person approving it. Cost that rests on a rate set after the");
  console.log("work was done is declared as an estimate rather than passed off as measured.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
