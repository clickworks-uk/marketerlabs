/**
 * Seeds Brand Intelligence for an organisation that already exists.
 *
 * Deliberately includes claims in all three states — evidenced, recorded but
 * unevidenced, and expired — because the whole point of the library is the
 * difference between them, and a seed where everything is green demonstrates
 * nothing.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { brandClaims, brandPillars, brandProfiles, brandWritingSamples, competitors } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";

export async function seedBrand() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const existing = await db.select({ id: brandPillars.id }).from(brandPillars).where(eq(brandPillars.organisationId, org));
  if (existing.length) {
    console.log("Brand Intelligence already seeded; nothing written.");
    return;
  }

  await db
    .update(brandProfiles)
    .set({
      audience: "Owner-managed businesses in the West Midlands, typically 5 to 50 staff, with nobody in-house doing marketing.",
      boilerplate:
        "Clickworks is a West Midlands digital agency. We design and build websites and run search and paid campaigns for established local businesses. We are a small team and you deal with the person doing the work.",
    })
    .where(eq(brandProfiles.organisationId, org));

  const pillars = await db
    .insert(brandPillars)
    .values([
      {
        organisationId: org,
        name: "Local and reachable",
        description:
          "We are twenty minutes away and you speak to the person who built your site, not an account manager reading a script.",
        leadLine: "We are twenty minutes down the road and you deal with whoever built the thing.",
        audience: "Owner-managed businesses",
        position: 1,
      },
      {
        organisationId: org,
        name: "Built to be maintained",
        description:
          "Sites are built on platforms the client can update themselves. No proprietary lock-in and no ransom when they want to leave.",
        leadLine: "You will be able to change your own opening hours without ringing us.",
        position: 2,
      },
      {
        organisationId: org,
        name: "Plain about what works",
        description:
          "We measure enquiries, not impressions, and we say when something is not worth doing.",
        leadLine: "We will tell you when a thing is not worth paying for.",
        position: 3,
      },
    ])
    .returning();

  await db.insert(brandClaims).values([
    {
      organisationId: org,
      claim: "We are based in the West Midlands and work with businesses across the region",
      status: "substantiated",
      substantiationType: "public_record",
      evidence: "Registered office in Dudley, Companies House number on the website footer. Client addresses on file.",
      evidenceUrl: "https://find-and-update.company-information.service.gov.uk",
      allowedInOutreach: true,
      verifiedAt: new Date(),
      pillarId: pillars[0].id,
    },
    {
      organisationId: org,
      claim: "Every site we build can be updated by the client without coming back to us",
      status: "substantiated",
      substantiationType: "contract_or_warranty",
      evidence:
        "Standard terms clause 4.2: handover includes CMS access, an editing guide and a recorded walkthrough. Applies to all builds since 2023.",
      allowedInOutreach: true,
      verifiedAt: new Date(),
      reviewBy: new Date(Date.now() + 240 * 86_400_000),
      pillarId: pillars[1].id,
    },
    {
      organisationId: org,
      // Recorded but with nothing behind it: withheld from outreach, and the
      // UI explains why.
      claim: "We have rebuilt over 200 websites",
      status: "unsubstantiated",
      substantiationType: "none",
      allowedInOutreach: false,
      usageNotes: "Someone put this on a slide. Nobody has checked it against the project log.",
    },
    {
      organisationId: org,
      // Substantiated once, now past its review date: automatically withheld.
      claim: "We are rated 4.9 out of 5 by our clients",
      status: "substantiated",
      substantiationType: "third_party_review",
      evidence: "Google Business Profile, 31 reviews averaging 4.9, screenshot taken at the time.",
      allowedInOutreach: true,
      verifiedAt: new Date(Date.now() - 400 * 86_400_000),
      reviewBy: new Date(Date.now() - 35 * 86_400_000),
      usageNotes: "Re-check the live rating before using this again.",
    },
  ]);

  await db.insert(brandWritingSamples).values([
    {
      organisationId: org,
      label: "Homepage, current",
      source: "website",
      body:
        "We build websites for businesses around the Black Country. Most of our clients came to us because their old site was slow, hard to change, or built by someone who has since disappeared. " +
        "We will look at what you have, tell you honestly whether it needs replacing, and give you a fixed price if it does. " +
        "You will deal with the person doing the work. There is no account manager and no weekly status call. " +
        "When the site is done you will be able to change your own opening hours, add a page, and put up a photo without ringing us first. " +
        "If something breaks, we fix it. If you want to leave, you take the site with you.",
      isExemplar: true,
    },
    {
      organisationId: org,
      label: "Email to a prospect, October",
      source: "email",
      body:
        "Hello Dave,\n\n" +
        "I had a look at your site this morning. It loads fine on a desktop but on a phone the menu sits over the booking form, so anyone trying to book from their phone has to zoom out first. " +
        "About two thirds of the traffic to garage sites is on a phone, so that is worth an hour of someone's time.\n\n" +
        "We rebuild sites like yours for a fixed fee and you can edit it yourself afterwards. Happy to show you what I mean on a quick call if it is useful.\n\n" +
        "If not, the menu thing is a ten-minute fix for whoever looks after it. Either way it is worth doing.\n\n" +
        "Sam",
      isExemplar: true,
    },
  ]);

  await db.insert(competitors).values([
    {
      organisationId: org,
      name: "Example National Web Group",
      website: "https://example-national-web.test",
      domain: "example-national-web.test",
      positioning: "Volume website builds on a monthly contract, sold by a phone team, delivered offshore.",
      positioningSource: "stated_by_us",
      weAreStrongerOn: ["local", "you meet the builder", "no lock-in", "honest about scope"],
      theyAreStrongerOn: ["price", "brand recognition", "turnaround on simple sites"],
      notes:
        "We lose on price and win when the client has been burned by a long contract. Worth asking early whether they are in one.",
      lastReviewedAt: new Date(),
    },
    {
      organisationId: org,
      name: "Example Freelance Developers",
      positioning: "Individual contractors, cheapest option, variable availability.",
      positioningSource: "stated_by_us",
      weAreStrongerOn: ["continuity", "someone answers the phone", "support after launch"],
      theyAreStrongerOn: ["price", "flexibility on small jobs"],
      notes: "We do not try to beat them on price. The pitch is what happens in year two.",
      lastReviewedAt: new Date(),
    },
  ]);

  console.log("Brand Intelligence seeded:");
  console.log("  3 messaging pillars");
  console.log("  4 claims — 2 evidenced and usable, 1 with no evidence, 1 past its review date");
  console.log("  2 writing samples");
  console.log("  2 competitors");
}

if (process.argv[1]?.includes("seed-brand")) {
  seedBrand()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
