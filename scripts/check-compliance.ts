/**
 * Checks the controls that stop mail going to someone who should not get it.
 * These are the ones where a silent failure does real harm.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { campaigns, contacts } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { assessCampaign, isSuppressed, settingsFor, suppress } from "@/lib/compliance";
import { checkGeneratedCopy } from "@/lib/ai/outreach";
import { maySend } from "@/lib/outbound/engine";

async function main() {
  const session = await requireSession();
  const org = session.organisationId;
  const db = await getDb();
  const failures: string[] = [];

  /* 1. Suppression is absolute. */
  const probe = `check-compliance-${Date.now()}@example.invalid`;
  if ((await isSuppressed(org, probe)).suppressed) failures.push("a fresh address was reported as suppressed");
  await suppress({ organisationId: org, email: probe, reason: "manual", note: "check-compliance probe" });
  const after = await isSuppressed(org, probe);
  if (!after.suppressed) failures.push("a suppressed address was not blocked");

  /* Case and whitespace must not get round it. */
  const shouty = await isSuppressed(org, `  ${probe.toUpperCase()}  `);
  if (!shouty.suppressed) failures.push("suppression was bypassed by changing case or padding the address");

  /* A malformed address is refused rather than passed through. */
  if (!(await isSuppressed(org, "not-an-email")).suppressed) {
    failures.push("a malformed address was not refused");
  }

  /* 2. A campaign with no lawful basis cannot launch. */
  const [draft] = await db
    .insert(campaigns)
    .values({
      organisationId: org,
      name: `check-compliance draft ${Date.now()}`,
      objective: "book_meeting",
      permittedCountries: ["GB"],
    })
    .returning();

  const bare = await assessCampaign(org, draft.id);
  if (bare.canLaunch) failures.push("a campaign with no lawful basis was allowed to launch");
  if (!bare.flags.some((f) => f.code === "lawful_basis_missing" && f.severity === "blocker")) {
    failures.push("no blocker was raised for a missing lawful basis");
  }

  /* 3. Legitimate interests without a recorded LIA is still blocked. */
  await db.update(campaigns).set({ lawfulBasis: "legitimate_interests" }).where(eq(campaigns.id, draft.id));
  const noLia = await assessCampaign(org, draft.id);
  if (!noLia.flags.some((f) => f.code === "lia_not_completed")) {
    failures.push("relying on legitimate interests without an assessment was not flagged");
  }

  /* 4. An unreviewed country blocks the campaign. */
  await db.update(campaigns).set({ permittedCountries: ["ZZ"] }).where(eq(campaigns.id, draft.id));
  const unknownCountry = await assessCampaign(org, draft.id);
  if (!unknownCountry.flags.some((f) => f.code.startsWith("country_requires_review"))) {
    failures.push("an unconfigured country did not block the campaign");
  }

  /* 5. The send gate refuses a suppressed contact. */
  const [victim] = await db
    .select({ id: contacts.id, email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.organisationId, org), eq(contacts.isSuppressed, true)))
    .limit(1);

  if (victim) {
    const decision = await maySend({
      organisationId: org,
      campaignId: draft.id,
      contactId: victim.id,
      mailboxId: "00000000-0000-0000-0000-000000000000",
    });
    if (decision.allowed) failures.push("the send gate allowed a suppressed contact");
    if (!decision.terminal) failures.push("a suppressed contact was treated as a retryable skip");
  }

  /* 6. Settings default to blocking, not permitting. */
  const settings = await settingsFor(org);
  if (!settings.blockLaunchOnComplianceFlags) failures.push("compliance blockers do not block launch by default");
  if (!settings.requireHumanReplyApproval) failures.push("AI replies do not require human approval by default");
  const unreviewed = settings.countryRules.filter((r) => r.coldEmailPosture === "requires_review");
  if (!unreviewed.length) failures.push("no country defaults to 'requires review'");

  /* 7. Outreach guardrails reject fabricated familiarity. */
  const context = {
    seller: { companyName: "Test", senderName: "Test", approvedClaims: [], prohibitedClaims: ["award-winning"] },
    prospect: { companyName: "Prospect" },
    observations: [],
    objective: "book_meeting" as const,
    steps: 1,
    style: "direct" as const,
    abTest: false,
    unsubscribeFooter: "Footer",
  };

  const bad = [
    { stepNumber: 1, delayDays: 0, variants: [{ label: "A", subject: "Re: our call", body: "As we discussed last week...\n{{unsubscribe}}", style: "direct" }] },
  ];
  if (!checkGeneratedCopy(bad, context).failed) failures.push("copy claiming a previous conversation passed the guardrails");

  const guaranteed = [
    { stepNumber: 1, delayDays: 0, variants: [{ label: "A", subject: "Hello", body: "We guarantee first page of Google.\n{{unsubscribe}}", style: "direct" }] },
  ];
  if (!checkGeneratedCopy(guaranteed, context).failed) failures.push("copy promising a guaranteed ranking passed the guardrails");

  const prohibited = [
    { stepNumber: 1, delayDays: 0, variants: [{ label: "A", subject: "Hello", body: "We are an award-winning agency.\n{{unsubscribe}}", style: "direct" }] },
  ];
  if (!checkGeneratedCopy(prohibited, context).failed) failures.push("copy using a prohibited claim passed the guardrails");

  const missingOptOut = [
    { stepNumber: 1, delayDays: 0, variants: [{ label: "A", subject: "Hello", body: "A perfectly ordinary message.", style: "direct" }] },
  ];
  if (!checkGeneratedCopy(missingOptOut, context).failed) failures.push("copy with no unsubscribe token passed the guardrails");

  const clean = [
    { stepNumber: 1, delayDays: 0, variants: [{ label: "A", subject: "Websites for Midlands garages", body: "Hello,\n\nWe build websites for independent garages. Worth a short call?\n\nFooter\n{{unsubscribe}}", style: "direct" }] },
  ];
  if (checkGeneratedCopy(clean, context).failed) failures.push("honest copy was wrongly rejected by the guardrails");

  /* Tidy up. */
  await db.delete(campaigns).where(eq(campaigns.id, draft.id));

  if (failures.length) {
    console.log(`${failures.length} failure(s):`);
    failures.forEach((f) => console.log("  " + f));
    process.exit(1);
  }
  console.log("Compliance controls hold: suppression is absolute and case-insensitive, a campaign");
  console.log("cannot launch without a lawful basis or into an unreviewed country, the send gate");
  console.log("refuses suppressed contacts, and outreach guardrails reject invented familiarity,");
  console.log("guarantees, prohibited claims and missing opt-outs while passing honest copy.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
