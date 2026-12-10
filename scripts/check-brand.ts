/**
 * Checks the controls Brand Intelligence exists to enforce.
 *
 * The central one: a claim without evidence on file must never reach anything
 * that writes to a prospect, however it was entered and whatever flags are
 * set on it.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { brandClaims } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { brandIntelligence, substantiatedClaims } from "@/lib/services/brand";
import { findProhibitedTerms, findUnsubstantiatedClaims, type BrandReviewContext } from "@/lib/ai/brand-review";
import { deriveAxes, measureWriting } from "@/lib/ai/voice";

async function main() {
  const session = await requireSession();
  const org = session.organisationId;
  const db = await getDb();
  const failures: string[] = [];

  /* 1. Only evidenced, in-date, outreach-allowed claims are handed out. */
  const usable = await substantiatedClaims(org);
  const all = await db.select().from(brandClaims).where(eq(brandClaims.organisationId, org));

  for (const claim of all) {
    const handedOut = usable.includes(claim.claim);
    const shouldBe =
      claim.status === "substantiated" &&
      claim.allowedInOutreach &&
      (!claim.reviewBy || claim.reviewBy > new Date());
    if (handedOut !== shouldBe) {
      failures.push(
        `"${claim.claim.slice(0, 50)}…" is ${handedOut ? "handed to the writer" : "withheld"} but should be ${shouldBe ? "handed over" : "withheld"} (status ${claim.status}, allowed ${claim.allowedInOutreach}, review ${claim.reviewBy?.toISOString().slice(0, 10) ?? "none"})`,
      );
    }
  }

  /* 2. A claim past its review date is withheld even though it was once fine. */
  const expiredProbe = `check-brand expired ${Date.now()}`;
  await db.insert(brandClaims).values({
    organisationId: org,
    claim: expiredProbe,
    status: "substantiated",
    substantiationType: "measurement",
    evidence: "Measured once, a long time ago.",
    allowedInOutreach: true,
    verifiedAt: new Date(Date.now() - 400 * 86_400_000),
    reviewBy: new Date(Date.now() - 1 * 86_400_000),
  });
  if ((await substantiatedClaims(org)).includes(expiredProbe)) {
    failures.push("a claim past its review date was still handed to the outreach writer");
  }

  /* 3. allowedInOutreach on an unevidenced claim must not override anything. */
  const unevidencedProbe = `check-brand unevidenced ${Date.now()}`;
  await db.insert(brandClaims).values({
    organisationId: org,
    claim: unevidencedProbe,
    status: "unsubstantiated",
    substantiationType: "none",
    // Deliberately contradictory: the flag says yes, the evidence says no.
    allowedInOutreach: true,
  });
  if ((await substantiatedClaims(org)).includes(unevidencedProbe)) {
    failures.push("an unevidenced claim marked allowed-in-outreach was handed to the writer anyway");
  }

  await db.delete(brandClaims).where(and(eq(brandClaims.organisationId, org), eq(brandClaims.claim, expiredProbe)));
  await db.delete(brandClaims).where(and(eq(brandClaims.organisationId, org), eq(brandClaims.claim, unevidencedProbe)));

  /* 4. The review engine catches claim shapes with nothing behind them. */
  const brand = await brandIntelligence(org);
  const context: BrandReviewContext = {
    substantiatedClaims: brand.usableClaims.map((c) => c.claim),
    unsubstantiatedClaims: brand.claims.filter((c) => c.status !== "substantiated").map((c) => c.claim),
    prohibitedTerms: brand.profile?.prohibitedClaims ?? [],
    voiceAxes: brand.voice?.axes ?? [],
    voiceMeasurements: brand.voice?.measurements ?? undefined,
    preferredTerms: [],
    avoidedTerms: [],
    companyName: brand.profile?.companyName ?? "Test",
  };

  const shouldFlag: [string, string][] = [
    ["We have helped over 200 businesses grow.", "a countable claim"],
    ["We are the best agency in the Midlands.", "a superlative"],
    ["We guarantee results within 90 days.", "a guarantee"],
    ["Our award-winning team is ready to help.", "a credential"],
    ["Clients see a 40% increase in enquiries.", "a percentage"],
    ["Trusted by hundreds of local firms.", "a third-party endorsement"],
  ];
  for (const [copy, what] of shouldFlag) {
    if (!findUnsubstantiatedClaims(copy, context).length) {
      failures.push(`the review engine missed ${what}: "${copy}"`);
    }
  }

  /* 5. Copy that asserts nothing objective must not be flagged. */
  const shouldPass = [
    "We build websites for businesses in the Black Country. Worth a quick call?",
    "I had a look at your site and the mobile menu sits over the booking form.",
  ];
  for (const copy of shouldPass) {
    const flagged = findUnsubstantiatedClaims(copy, context);
    if (flagged.length) {
      failures.push(`the review engine wrongly flagged honest copy: "${copy}" (${flagged[0].title})`);
    }
  }

  /* 6. A substantiated claim used verbatim is allowed through. */
  if (brand.usableClaims.length) {
    const verbatim = brand.usableClaims[0].claim;
    if (findUnsubstantiatedClaims(verbatim, context).length) {
      failures.push("a claim with evidence on file was flagged when used verbatim");
    }
  }

  /* 7. Prohibited terms are caught. */
  const prohibited = brand.profile?.prohibitedClaims ?? [];
  if (prohibited.length) {
    const copy = `Our ${prohibited[0]} team can help.`;
    if (!findProhibitedTerms(copy, context).length) {
      failures.push(`a prohibited term was not caught: "${prohibited[0]}"`);
    }
  }

  /* 8. Voice measurement is counted, not guessed. */
  const terse = measureWriting(["We build sites. They work. You can edit them."]);
  const florid = measureWriting([
    "In an increasingly competitive digital landscape, our best-in-class solutions are designed to leverage cutting-edge technology in order to deliver holistic, scalable outcomes for discerning organisations seeking to move the needle.",
  ]);
  if (!(terse.averageSentenceWords < florid.averageSentenceWords)) {
    failures.push("sentence-length measurement did not distinguish terse from florid writing");
  }
  if (!(florid.jargonTerms.length > terse.jargonTerms.length)) {
    failures.push("jargon detection did not distinguish plain from florid writing");
  }
  const floridAxes = deriveAxes(florid);
  if (!((floridAxes.find((a) => a.axis === "Plainness")?.value ?? 0) > 0.3)) {
    failures.push("the plainness axis did not register heavy jargon");
  }
  if (floridAxes.some((axis) => !axis.evidence)) {
    failures.push("a voice axis was produced with no evidence behind it");
  }

  if (failures.length) {
    console.log(`${failures.length} failure(s):`);
    failures.forEach((f) => console.log("  " + f));
    process.exit(1);
  }
  console.log("Brand controls hold: only evidenced, in-date claims reach the outreach writer,");
  console.log("an expired or unevidenced claim is withheld whatever its flags say, the review");
  console.log("engine catches counts, superlatives, guarantees, credentials, percentages and");
  console.log("endorsements without flagging honest copy, and voice axes are measured with");
  console.log("the evidence attached.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
