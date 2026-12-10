import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  brandAudits,
  brandClaims,
  brandPillars,
  brandProfiles,
  brandReviews,
  brandVoiceProfiles,
  brandWritingSamples,
  competitors,
  services,
} from "@/lib/db/schema";
import { analyseVoice } from "@/lib/ai/voice";
import { auditBrand } from "@/lib/ai/brand-audit";
import { reviewAgainstBrand, type BrandReviewContext } from "@/lib/ai/brand-review";
import { charge } from "@/lib/credits";
import { normaliseDomain } from "@/lib/providers/normalise";

/**
 * Brand Intelligence service layer.
 *
 * The important function here is `substantiatedClaims`: it is what the
 * outreach writer, the reply drafter and the sales agent are given, and it
 * deliberately returns less than the organisation has typed in. A claim
 * without evidence on file does not reach anything that writes to a prospect.
 */

/** Claims the organisation may actually make, with the evidence behind them. */
export async function substantiatedClaims(organisationId: string): Promise<string[]> {
  const db = await getDb();
  const now = new Date();

  const rows = await db
    .select({ claim: brandClaims.claim, reviewBy: brandClaims.reviewBy })
    .from(brandClaims)
    .where(
      and(
        eq(brandClaims.organisationId, organisationId),
        eq(brandClaims.status, "substantiated"),
        eq(brandClaims.allowedInOutreach, true),
      ),
    );

  // A claim whose review date has passed is treated as unsubstantiated until
  // someone looks again. "We work with 40 local businesses" was true once.
  return rows.filter((row) => !row.reviewBy || row.reviewBy > now).map((row) => row.claim);
}

/** Claims recorded but not usable, so the UI can explain why they are absent. */
export async function unsubstantiatedClaims(organisationId: string) {
  const db = await getDb();
  const now = new Date();
  const rows = await db
    .select()
    .from(brandClaims)
    .where(and(eq(brandClaims.organisationId, organisationId), inArray(brandClaims.status, ["draft", "unsubstantiated", "expired"])));

  const expired = await db
    .select()
    .from(brandClaims)
    .where(
      and(
        eq(brandClaims.organisationId, organisationId),
        eq(brandClaims.status, "substantiated"),
        lte(brandClaims.reviewBy, now),
      ),
    );

  return [...rows, ...expired];
}

/** Moves any substantiated claim past its review date into "expired". */
export async function expireStaleClaims(organisationId: string): Promise<number> {
  const db = await getDb();
  const result = await db
    .update(brandClaims)
    .set({ status: "expired", updatedAt: new Date() })
    .where(
      and(
        eq(brandClaims.organisationId, organisationId),
        eq(brandClaims.status, "substantiated"),
        lte(brandClaims.reviewBy, new Date()),
      ),
    )
    .returning({ id: brandClaims.id });
  return result.length;
}

/** Everything the brand screens and the AI engines need, in one read. */
export async function brandIntelligence(organisationId: string) {
  const db = await getDb();

  const [profileRows, pillars, claims, samples, voiceRows, serviceRows, competitorRows, auditRows] =
    await Promise.all([
      db.select().from(brandProfiles).where(eq(brandProfiles.organisationId, organisationId)).limit(1),
      db
        .select()
        .from(brandPillars)
        .where(eq(brandPillars.organisationId, organisationId))
        .orderBy(asc(brandPillars.position)),
      db
        .select()
        .from(brandClaims)
        .where(eq(brandClaims.organisationId, organisationId))
        .orderBy(desc(brandClaims.updatedAt)),
      db
        .select()
        .from(brandWritingSamples)
        .where(eq(brandWritingSamples.organisationId, organisationId))
        .orderBy(desc(brandWritingSamples.createdAt)),
      db.select().from(brandVoiceProfiles).where(eq(brandVoiceProfiles.organisationId, organisationId)).limit(1),
      db.select().from(services).where(eq(services.organisationId, organisationId)),
      db
        .select()
        .from(competitors)
        .where(eq(competitors.organisationId, organisationId))
        .orderBy(asc(competitors.name)),
      db
        .select()
        .from(brandAudits)
        .where(eq(brandAudits.organisationId, organisationId))
        .orderBy(desc(brandAudits.createdAt))
        .limit(5),
    ]);

  const now = new Date();
  const usable = claims.filter(
    (c) => c.status === "substantiated" && c.allowedInOutreach && (!c.reviewBy || c.reviewBy > now),
  );

  return {
    profile: profileRows[0],
    pillars,
    claims,
    usableClaims: usable,
    samples,
    voice: voiceRows[0],
    services: serviceRows,
    competitors: competitorRows,
    audits: auditRows,
  };
}

/**
 * How complete the brand record is.
 *
 * Shown as a checklist rather than a score out of ten, because each line is
 * something that changes what the platform can do, not a vanity metric.
 */
export async function brandReadiness(organisationId: string): Promise<{
  items: { label: string; done: boolean; why: string }[];
  done: number;
  total: number;
}> {
  const brand = await brandIntelligence(organisationId);
  const profile = brand.profile;

  const items = [
    {
      label: "What the business does",
      done: Boolean(profile?.summary),
      why: "Every cold email opens by saying who is writing. Without this the writer has nothing to put there.",
    },
    {
      label: "Positioning",
      done: Boolean(profile?.positioning),
      why: "What makes you different from the other agency emailing them this week.",
    },
    {
      label: "Ideal customer profile",
      done: Boolean(profile?.idealCustomerProfile?.industries?.length),
      why: "Every lead score is measured against this. Without it, scoring returns neutral on most dimensions.",
    },
    {
      label: "At least one service",
      done: brand.services.length > 0,
      why: "The sales agent may only recommend services on the list, and will recommend nothing if it is empty.",
    },
    {
      label: "At least one substantiated claim",
      done: brand.usableClaims.length > 0,
      why: "Outreach may only make claims with evidence on file. With none, it can describe what you do but not why you are good at it.",
    },
    {
      label: "Messaging pillars",
      done: brand.pillars.length > 0,
      why: "The few things you always want to land, so every message is not written from scratch.",
    },
    {
      label: "Voice profile",
      done: Boolean(brand.voice?.measurements),
      why: "Lets the consistency check compare new copy against how you actually write, rather than against nothing.",
    },
    {
      label: "Brand audit run",
      done: brand.audits.some((a) => a.status === "completed"),
      why: "Catches the case where your website has moved on and the profile has not.",
    },
  ];

  return { items, done: items.filter((i) => i.done).length, total: items.length };
}

/* -------------------------------------------------------------------------- */
/*  Operations                                                                */
/* -------------------------------------------------------------------------- */

/** Re-derives the voice profile from every exemplar sample on file. */
export async function refreshVoiceProfile(options: {
  organisationId: string;
  userId?: string;
}): Promise<{ sampleCount: number; words: number; engine: string }> {
  const db = await getDb();
  const samples = await db
    .select({ body: brandWritingSamples.body })
    .from(brandWritingSamples)
    .where(
      and(
        eq(brandWritingSamples.organisationId, options.organisationId),
        eq(brandWritingSamples.isExemplar, true),
      ),
    );

  const profile = await analyseVoice(samples.map((s) => s.body));

  const values = {
    axes: profile.axes,
    measurements: profile.measurements,
    summary: profile.summary,
    preferredTerms: profile.preferredTerms,
    avoidedTerms: profile.avoidedTerms,
    engine: profile.engine,
    derivedFromSamples: samples.length,
    updatedAt: new Date(),
  };

  await db
    .insert(brandVoiceProfiles)
    .values({ organisationId: options.organisationId, ...values })
    .onConflictDoUpdate({ target: brandVoiceProfiles.organisationId, set: values });

  if (profile.engine === "ai") {
    await charge({
      organisationId: options.organisationId,
      delivered: [{ operation: "ai_research", quantity: 1 }],
      description: "Brand voice analysis",
      entityType: "brand_voice",
      actorUserId: options.userId,
    });
  }

  return { sampleCount: samples.length, words: profile.measurements.sampleWords, engine: profile.engine };
}

/** Audits the organisation's own website against its recorded brand. */
export async function runBrandAudit(options: {
  organisationId: string;
  userId?: string;
}): Promise<{ auditId: string; findings: number }> {
  const db = await getDb();
  const brand = await brandIntelligence(options.organisationId);
  const website = brand.profile?.website;

  const [audit] = await db
    .insert(brandAudits)
    .values({ organisationId: options.organisationId, website, status: "running" })
    .returning();

  if (!website) {
    await db
      .update(brandAudits)
      .set({
        status: "failed",
        error: "No website is recorded in the brand profile.",
        driftFindings: [
          {
            kind: "missing_from_profile",
            severity: "critical",
            title: "No website is recorded",
            detail:
              "Add your website to the brand profile. Without it the audit has nothing to read, and the outreach writer cannot point a prospect anywhere.",
          },
        ],
        completedAt: new Date(),
      })
      .where(eq(brandAudits.id, audit.id));
    return { auditId: audit.id, findings: 1 };
  }

  try {
    const result = await auditBrand({
      website,
      recorded: {
        companyName: brand.profile?.companyName ?? "the business",
        summary: brand.profile?.summary,
        positioning: brand.profile?.positioning,
        services: brand.services.map((s) => s.name),
        substantiatedClaims: brand.usableClaims.map((c) => c.claim),
        unsubstantiatedClaims: brand.claims
          .filter((c) => c.status !== "substantiated")
          .map((c) => c.claim),
      },
    });

    await db
      .update(brandAudits)
      .set({
        status: result.error ? "failed" : "completed",
        observedPositioning: result.observedPositioning,
        observedServices: result.observedServices,
        observedClaims: result.observedClaims,
        sourcesInspected: result.sourcesInspected,
        driftFindings: result.driftFindings,
        engine: result.engine,
        error: result.error,
        completedAt: new Date(),
      })
      .where(eq(brandAudits.id, audit.id));

    /* The fetched copy is the organisation's own writing, so it is offered
       to the voice analyser rather than thrown away. */
    if (result.fetchedText.length > 200) {
      await db
        .insert(brandWritingSamples)
        .values({
          organisationId: options.organisationId,
          label: `Website copy, ${new Date().toLocaleDateString("en-GB")}`,
          source: "website",
          body: result.fetchedText.slice(0, 20_000),
          isExemplar: true,
        })
        .onConflictDoNothing();
    }

    if (result.engine === "ai") {
      await charge({
        organisationId: options.organisationId,
        delivered: [{ operation: "ai_research", quantity: 1 }],
        description: "Brand audit",
        entityType: "brand_audit",
        entityId: audit.id,
        actorUserId: options.userId,
      });
    }

    return { auditId: audit.id, findings: result.driftFindings.length };
  } catch (error) {
    await db
      .update(brandAudits)
      .set({
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        completedAt: new Date(),
      })
      .where(eq(brandAudits.id, audit.id));
    throw error;
  }
}

/** Reviews a piece of copy against the brand and records the result. */
export async function reviewCopy(options: {
  organisationId: string;
  userId?: string;
  content: string;
  label?: string;
}): Promise<{ reviewId: string; voiceScore: number; critical: number }> {
  const db = await getDb();
  const brand = await brandIntelligence(options.organisationId);

  const context: BrandReviewContext = {
    substantiatedClaims: brand.usableClaims.map((c) => c.claim),
    unsubstantiatedClaims: brand.claims
      .filter((c) => c.status !== "substantiated")
      .map((c) => c.claim),
    prohibitedTerms: brand.profile?.prohibitedClaims ?? [],
    voiceAxes: brand.voice?.axes ?? [],
    voiceMeasurements: brand.voice?.measurements ?? undefined,
    preferredTerms: brand.voice?.preferredTerms ?? [],
    avoidedTerms: brand.voice?.avoidedTerms ?? [],
    companyName: brand.profile?.companyName ?? "the business",
  };

  const result = await reviewAgainstBrand(options.content, context);

  const [review] = await db
    .insert(brandReviews)
    .values({
      organisationId: options.organisationId,
      label: options.label,
      content: options.content,
      voiceScore: result.voiceScore,
      findings: result.findings,
      engine: result.engine,
      reviewedByUserId: options.userId,
    })
    .returning({ id: brandReviews.id });

  if (result.engine === "ai") {
    await charge({
      organisationId: options.organisationId,
      delivered: [{ operation: "ai_personalisation", quantity: 1 }],
      description: "Brand consistency review",
      entityType: "brand_review",
      entityId: review.id,
      actorUserId: options.userId,
    });
  }

  return {
    reviewId: review.id,
    voiceScore: result.voiceScore,
    critical: result.findings.filter((f) => f.severity === "critical").length,
  };
}

/** Normalises a competitor's website into a comparable domain on save. */
export function competitorDomain(website?: string | null): string | undefined {
  return normaliseDomain(website);
}

/** Recent consistency reviews, for the review screen. */
export async function recentReviews(organisationId: string, limit = 10) {
  const db = await getDb();
  return db
    .select()
    .from(brandReviews)
    .where(eq(brandReviews.organisationId, organisationId))
    .orderBy(desc(brandReviews.createdAt))
    .limit(limit);
}

export { sql };
