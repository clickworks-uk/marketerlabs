import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  contentBriefs,
  contentDistribution,
  contentMetrics,
  contentPieces,
  contentTopics,
  contentVersions,
  messages,
  contacts,
  companies,
} from "@/lib/db/schema";
import type { ContentFormat, ContentState } from "@/lib/db/schema/content";
import { brandIntelligence } from "@/lib/services/brand";
import { reviewAgainstBrand, type BrandReviewContext } from "@/lib/ai/brand-review";
import {
  countWords,
  outlineFromBrief,
  proposeTopics,
  writeDraft,
  type DraftContext,
  type TopicContext,
} from "@/lib/ai/content";
import { charge, estimate } from "@/lib/credits";

/**
 * Content Marketing.
 *
 * The gates that matter all live here rather than in the screens, because a
 * gate a page enforces is a gate a form post walks straight through.
 */

/* -------------------------------------------------------------------------- */
/*  Context                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Questions real prospects asked, pulled out of inbound replies.
 *
 * The best evidence that a subject is worth writing about is that someone
 * already asked. Deliberately crude: a sentence ending in a question mark,
 * quoted as written. Nothing is paraphrased, because a paraphrase of a real
 * question is no longer a real question.
 */
export async function inboundQuestions(
  organisationId: string,
  limit = 20,
): Promise<{ question: string; askedBy?: string; when?: string }[]> {
  const db = await getDb();
  const rows = await db
    .select({
      body: messages.body,
      receivedAt: messages.createdAt,
      firstName: contacts.firstName,
      companyName: companies.name,
    })
    .from(messages)
    .leftJoin(contacts, eq(messages.contactId, contacts.id))
    .leftJoin(companies, eq(contacts.companyId, companies.id))
    .where(and(eq(messages.organisationId, organisationId), eq(messages.direction, "inbound")))
    .orderBy(desc(messages.createdAt))
    .limit(200);

  const found: { question: string; askedBy?: string; when?: string }[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    /* Strip quoted history so a question is not harvested once per reply. */
    const body = row.body.split(/^\s*(?:>|On .+wrote:)/m)[0] ?? row.body;
    for (const sentence of body.split(/(?<=\?)\s+|\n+/)) {
      const q = sentence.trim().replace(/\s+/g, " ");
      if (!q.endsWith("?") || q.length < 15 || q.length > 200) continue;
      const key = q.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({
        question: q,
        askedBy: row.companyName ?? row.firstName ?? undefined,
        when: row.receivedAt?.toISOString(),
      });
      if (found.length >= limit) return found;
    }
  }
  return found;
}

/** Everything the topic planner needs, gathered once. */
export async function topicContext(organisationId: string): Promise<TopicContext> {
  const db = await getDb();
  const [brand, topics, published, questions] = await Promise.all([
    brandIntelligence(organisationId),
    db.select({ name: contentTopics.name }).from(contentTopics).where(eq(contentTopics.organisationId, organisationId)),
    db
      .select({ title: contentPieces.title })
      .from(contentPieces)
      .where(and(eq(contentPieces.organisationId, organisationId), eq(contentPieces.state, "published"))),
    inboundQuestions(organisationId),
  ]);

  return {
    companyName: brand.profile?.companyName ?? "the business",
    audience: brand.profile?.audience ?? undefined,
    services: brand.services.map((s) => ({ name: s.name, description: s.description })),
    pillars: brand.pillars.map((p) => ({ name: p.name, description: p.description })),
    existingTopics: topics.map((t) => t.name),
    publishedTitles: published.map((p) => p.title),
    inboundQuestions: questions,
  };
}

/** Builds the review context from the brand record, as the brand screens do. */
async function reviewContext(organisationId: string): Promise<BrandReviewContext> {
  const brand = await brandIntelligence(organisationId);
  return {
    substantiatedClaims: brand.usableClaims.map((c) => c.claim),
    unsubstantiatedClaims: brand.claims.filter((c) => c.status !== "substantiated").map((c) => c.claim),
    prohibitedTerms: brand.profile?.prohibitedClaims ?? [],
    voiceAxes: brand.voice?.axes ?? [],
    voiceMeasurements: brand.voice?.measurements ?? undefined,
    preferredTerms: brand.voice?.preferredTerms ?? [],
    avoidedTerms: brand.voice?.avoidedTerms ?? [],
    companyName: brand.profile?.companyName ?? "the business",
  };
}

/* -------------------------------------------------------------------------- */
/*  Topics                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Refreshes the topic list.
 *
 * Existing topics are never overwritten — someone may have edited one — so
 * this only adds what is not already there, and reports how many of each kind
 * it added so the caller can say whether the new suggestions were counted or
 * thought up.
 */
export async function refreshTopics(options: {
  organisationId: string;
  userId?: string;
}): Promise<{ added: number; observed: number; hypotheses: number; engine: "ai" | "deterministic" }> {
  const db = await getDb();
  const context = await topicContext(options.organisationId);
  const { proposals, engine } = await proposeTopics(context);

  const existing = new Set(
    (
      await db
        .select({ name: contentTopics.name })
        .from(contentTopics)
        .where(eq(contentTopics.organisationId, options.organisationId))
    ).map((t) => t.name.toLowerCase()),
  );

  let observed = 0;
  let hypotheses = 0;
  for (const p of proposals) {
    if (existing.has(p.name.toLowerCase())) continue;
    existing.add(p.name.toLowerCase());
    await db.insert(contentTopics).values({
      organisationId: options.organisationId,
      name: p.name,
      description: p.description,
      intent: p.intent,
      basis: p.basis,
      evidence: p.evidence,
      priority: p.priority,
      status: "proposed",
    }).onConflictDoNothing();
    if (p.basis === "observed") observed += 1;
    else hypotheses += 1;
  }

  if (engine === "ai" && hypotheses > 0) {
    await charge({
      organisationId: options.organisationId,
      delivered: [{ operation: "ai_personalisation", quantity: 1 }],
      description: "Content topic suggestions",
      entityType: "content_topics",
      actorUserId: options.userId,
    });
  }

  return { added: observed + hypotheses, observed, hypotheses, engine };
}

/* -------------------------------------------------------------------------- */
/*  Briefs                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Records which claims were substantiated at this moment.
 *
 * Taken as a snapshot rather than read live, so that a claim expiring next
 * month does not quietly change what last month's brief appeared to permit.
 */
export async function snapshotAllowedClaims(organisationId: string): Promise<string[]> {
  const brand = await brandIntelligence(organisationId);
  return brand.usableClaims.map((c) => c.claim);
}

/**
 * Where a brief's permitted claims have since diverged from the live library.
 *
 * Surfaced on the piece rather than silently reconciled: if a claim has
 * expired since the brief was written, someone needs to decide what to do
 * about the paragraph that rests on it.
 */
export async function claimDrift(options: {
  organisationId: string;
  allowedClaims: string[];
}): Promise<{ withdrawn: string[]; added: string[] }> {
  const live = new Set(await snapshotAllowedClaims(options.organisationId));
  const snapshot = new Set(options.allowedClaims);
  return {
    withdrawn: [...snapshot].filter((c) => !live.has(c)),
    added: [...live].filter((c) => !snapshot.has(c)),
  };
}

/* -------------------------------------------------------------------------- */
/*  Drafting and review                                                       */
/* -------------------------------------------------------------------------- */

/** What drafting will cost, quoted before anything is spent. */
export async function draftEstimate(organisationId: string) {
  return estimate(organisationId, [{ operation: "ai_personalisation", quantity: 1 }]);
}

/**
 * Produces a draft and reviews it in one pass.
 *
 * The review is not optional and is not something the author has to remember
 * to run: a draft arrives with its voice score and its findings already
 * attached, because a draft nobody checked is exactly the one that gets
 * published in a hurry.
 */
export async function draftPiece(options: {
  organisationId: string;
  pieceId: string;
  userId?: string;
  note?: string;
}): Promise<{ engine: "ai" | "deterministic"; isOutline: boolean; voiceScore: number; critical: number; leftOut: string[]; note: string }> {
  const db = await getDb();

  const [piece] = await db
    .select()
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, options.organisationId), eq(contentPieces.id, options.pieceId)))
    .limit(1);
  if (!piece) throw new Error("No such piece.");

  const brief = piece.briefId
    ? (
        await db
          .select()
          .from(contentBriefs)
          .where(eq(contentBriefs.id, piece.briefId))
          .limit(1)
      )[0]
    : undefined;

  const brand = await brandIntelligence(options.organisationId);

  /*
   * The brief's snapshot is used where there is one. Falling back to the live
   * list would mean a brief approved with no claims could later gain some
   * without anyone agreeing to it.
   */
  const allowedClaims = brief?.allowedClaims?.length
    ? brief.allowedClaims
    : brief
      ? []
      : brand.usableClaims.map((c) => c.claim);

  const voice = brand.voice;
  const context: DraftContext = {
    companyName: brand.profile?.companyName ?? "the business",
    title: piece.title,
    angle: brief?.angle,
    audience: brief?.audience ?? brand.profile?.audience,
    format: piece.format as ContentFormat,
    keyPoints: brief?.keyPoints ?? [],
    mustAnswer: brief?.mustAnswer ?? [],
    keywords: brief?.keywords ?? [],
    wordTarget: brief?.wordTarget,
    callToAction: brief?.callToAction,
    allowedClaims,
    prohibitedTerms: brand.profile?.prohibitedClaims ?? [],
    preferredTerms: voice?.preferredTerms ?? [],
    avoidedTerms: voice?.avoidedTerms ?? [],
    voiceSummary: voice?.summary ?? undefined,
    boilerplate: brand.profile?.boilerplate,
  };

  const draft = brief ? await writeDraft(context) : { ...outlineFromBrief(context), leftOut: [] };

  /* Check it against the brand before it is stored, never after. */
  const review = await reviewAgainstBrand(draft.body, await reviewContext(options.organisationId));
  const words = countWords(draft.body);

  const nextVersion =
    (
      await db
        .select({ max: sql<number>`coalesce(max(${contentVersions.version}), 0)::int` })
        .from(contentVersions)
        .where(eq(contentVersions.pieceId, piece.id))
    )[0]?.max ?? 0;

  await db.insert(contentVersions).values({
    organisationId: options.organisationId,
    pieceId: piece.id,
    version: nextVersion + 1,
    title: piece.title,
    body: draft.body,
    engine: draft.engine,
    isOutline: draft.isOutline ? "true" : "false",
    note: options.note ?? draft.note,
    voiceScore: review.voiceScore,
    wordCount: words,
    authorUserId: options.userId,
  });

  await db
    .update(contentPieces)
    .set({
      body: draft.body,
      engine: draft.engine,
      isOutline: draft.isOutline ? "true" : "false",
      state: piece.state === "idea" || piece.state === "briefed" ? "drafting" : piece.state,
      voiceScore: review.voiceScore,
      reviewFindings: review.findings,
      reviewedAt: new Date(),
      wordCount: words,
      /*
       * A new draft invalidates any previous approval. Approving version 2
       * has to be a decision someone makes about version 2.
       */
      approvedByUserId: null,
      approvedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(contentPieces.id, piece.id));

  if (draft.engine === "ai") {
    await charge({
      organisationId: options.organisationId,
      delivered: [{ operation: "ai_personalisation", quantity: 1 }],
      description: `Content draft: ${piece.title}`,
      entityType: "content_piece",
      entityId: piece.id,
      actorUserId: options.userId,
    });
  }

  return {
    engine: draft.engine,
    isOutline: draft.isOutline,
    voiceScore: review.voiceScore,
    critical: review.findings.filter((f) => f.severity === "critical").length,
    leftOut: draft.leftOut,
    note: draft.note,
  };
}

/** Re-checks the stored body, for a piece someone edited by hand. */
export async function reviewPiece(options: {
  organisationId: string;
  pieceId: string;
}): Promise<{ voiceScore: number; critical: number }> {
  const db = await getDb();
  const [piece] = await db
    .select()
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, options.organisationId), eq(contentPieces.id, options.pieceId)))
    .limit(1);
  if (!piece) throw new Error("No such piece.");

  const review = await reviewAgainstBrand(piece.body, await reviewContext(options.organisationId));
  await db
    .update(contentPieces)
    .set({
      voiceScore: review.voiceScore,
      reviewFindings: review.findings,
      reviewedAt: new Date(),
      wordCount: countWords(piece.body),
      updatedAt: new Date(),
    })
    .where(eq(contentPieces.id, piece.id));

  return {
    voiceScore: review.voiceScore,
    critical: review.findings.filter((f) => f.severity === "critical").length,
  };
}

/* -------------------------------------------------------------------------- */
/*  The gates                                                                 */
/* -------------------------------------------------------------------------- */

export interface Gate {
  allowed: boolean;
  reasons: string[];
}

/**
 * Whether a piece may be approved.
 *
 * An unresolved critical finding blocks approval. The finding is a claim the
 * copy makes that the claims library does not support, or a term the business
 * has forbidden — neither is a matter of taste, and neither should be waved
 * through because the deadline is today.
 */
export function mayApprove(piece: {
  state: ContentState;
  body: string;
  isOutline?: string;
  reviewFindings: { severity: string; title: string }[];
  reviewedAt: Date | null;
}): Gate {
  const reasons: string[] = [];
  if (!piece.body.trim()) reasons.push("There is nothing written yet.");
  if (piece.isOutline === "true") {
    reasons.push("This is still the outline, not a draft. Write it before approving it.");
  }
  if (!piece.reviewedAt) reasons.push("It has not been checked against your brand since it was last changed.");
  const critical = piece.reviewFindings.filter((f) => f.severity === "critical");
  for (const finding of critical) reasons.push(finding.title);
  if (piece.state === "published") reasons.push("It is already published.");
  return { allowed: reasons.length === 0, reasons };
}

/**
 * Whether a piece may be published.
 *
 * A piece whose current draft came from a model needs a named human approver.
 * This is enforced here rather than by hiding a button, because a form post
 * does not care which buttons were rendered.
 */
export function mayPublish(piece: {
  state: ContentState;
  engine: string;
  body: string;
  isOutline?: string;
  approvedByUserId: string | null;
  reviewFindings: { severity: string; title: string }[];
}): Gate {
  const reasons: string[] = [];
  if (!piece.body.trim()) reasons.push("There is nothing written yet.");
  /*
   * An outline is a skeleton that says so in its own first lines. Letting it
   * be published because it happens to contain no unsupported claims would be
   * the platform shipping its own scaffolding as the finished article.
   */
  if (piece.isOutline === "true") {
    reasons.push("This is still the outline, not a draft. Write it before publishing it.");
  }
  if (piece.engine === "ai" && !piece.approvedByUserId) {
    reasons.push("A model wrote this draft, so a person has to approve it before it goes out.");
  }
  const critical = piece.reviewFindings.filter((f) => f.severity === "critical");
  if (critical.length) {
    reasons.push(
      `${critical.length} unresolved ${critical.length === 1 ? "problem" : "problems"} from the brand check.`,
    );
  }
  return { allowed: reasons.length === 0, reasons };
}

/* -------------------------------------------------------------------------- */
/*  Reading                                                                   */
/* -------------------------------------------------------------------------- */

export async function calendar(options: {
  organisationId: string;
  from: Date;
  to: Date;
}) {
  const db = await getDb();
  return db
    .select({
      id: contentPieces.id,
      title: contentPieces.title,
      format: contentPieces.format,
      state: contentPieces.state,
      engine: contentPieces.engine,
      plannedFor: contentPieces.plannedFor,
      publishedAt: contentPieces.publishedAt,
      voiceScore: contentPieces.voiceScore,
      topicName: contentTopics.name,
    })
    .from(contentPieces)
    .leftJoin(contentTopics, eq(contentPieces.topicId, contentTopics.id))
    .where(eq(contentPieces.organisationId, options.organisationId))
    .orderBy(asc(contentPieces.plannedFor), desc(contentPieces.updatedAt));
}

export interface PerformanceRow {
  pieceId: string;
  title: string;
  format: string;
  publishedAt: Date | null;
  /** Totals kept apart by how the figure was obtained. */
  byReliability: {
    measured: Record<string, number>;
    reported_by_platform: Record<string, number>;
    estimated: Record<string, number>;
  };
  sources: string[];
  /** True when figures for this piece came from more than one kind of source. */
  mixedSources: boolean;
}

/**
 * What published work actually did.
 *
 * Figures are totalled within a reliability class and never across one.
 * Adding a measured visit to a platform-reported impression produces a number
 * that describes nothing, and once it is on a screen somebody will divide by
 * it.
 */
/**
 * Stated on every performance result, including the empty one.
 *
 * Kept as a constant rather than written inline twice, so the empty state
 * cannot quietly drop the rule that the populated state relies on.
 */
export const RELIABILITY_RULE =
  "Figures are totalled within a reliability class and never across one. A visit measured on your own site " +
  "and an impression reported by a social platform are not the same unit, so they are not added together.";

export async function performance(organisationId: string): Promise<{
  rows: PerformanceRow[];
  unmeasured: { id: string; title: string; publishedAt: Date | null }[];
  note: string;
}> {
  const db = await getDb();

  const published = await db
    .select({
      id: contentPieces.id,
      title: contentPieces.title,
      format: contentPieces.format,
      publishedAt: contentPieces.publishedAt,
    })
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, organisationId), eq(contentPieces.state, "published")))
    .orderBy(desc(contentPieces.publishedAt));

  if (!published.length) {
    return {
      rows: [],
      unmeasured: [],
      note: `Nothing is published yet, so there is nothing to measure. ${RELIABILITY_RULE}`,
    };
  }

  const metricRows = await db
    .select()
    .from(contentMetrics)
    .where(
      and(
        eq(contentMetrics.organisationId, organisationId),
        inArray(
          contentMetrics.pieceId,
          published.map((p) => p.id),
        ),
      ),
    );

  const byPiece = new Map<string, typeof metricRows>();
  for (const m of metricRows) {
    const list = byPiece.get(m.pieceId) ?? [];
    list.push(m);
    byPiece.set(m.pieceId, list);
  }

  const rows: PerformanceRow[] = [];
  const unmeasured: { id: string; title: string; publishedAt: Date | null }[] = [];

  for (const piece of published) {
    const metrics = byPiece.get(piece.id);
    if (!metrics?.length) {
      unmeasured.push({ id: piece.id, title: piece.title, publishedAt: piece.publishedAt });
      continue;
    }
    const byReliability: PerformanceRow["byReliability"] = {
      measured: {},
      reported_by_platform: {},
      estimated: {},
    };
    const sources = new Set<string>();
    for (const m of metrics) {
      const bucket = byReliability[m.reliability];
      bucket[m.metric] = (bucket[m.metric] ?? 0) + m.value;
      sources.add(m.source);
    }
    rows.push({
      pieceId: piece.id,
      title: piece.title,
      format: piece.format,
      publishedAt: piece.publishedAt,
      byReliability,
      sources: [...sources],
      mixedSources: sources.size > 1,
    });
  }

  return {
    rows,
    unmeasured,
    note: RELIABILITY_RULE,
  };
}

/** The department's state in one object, for the overview. */
export async function contentOverview(organisationId: string) {
  const db = await getDb();
  const [stateRows, topicRows, briefCount, needsAttention, questions] = await Promise.all([
    db
      .select({ state: contentPieces.state, count: sql<number>`count(*)::int` })
      .from(contentPieces)
      .where(eq(contentPieces.organisationId, organisationId))
      .groupBy(contentPieces.state),
    db
      .select({ basis: contentTopics.basis, status: contentTopics.status, count: sql<number>`count(*)::int` })
      .from(contentTopics)
      .where(eq(contentTopics.organisationId, organisationId))
      .groupBy(contentTopics.basis, contentTopics.status),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(contentBriefs)
      .where(eq(contentBriefs.organisationId, organisationId)),
    db
      .select({
        id: contentPieces.id,
        title: contentPieces.title,
        state: contentPieces.state,
        engine: contentPieces.engine,
        voiceScore: contentPieces.voiceScore,
        reviewFindings: contentPieces.reviewFindings,
        approvedByUserId: contentPieces.approvedByUserId,
        plannedFor: contentPieces.plannedFor,
      })
      .from(contentPieces)
      .where(
        and(
          eq(contentPieces.organisationId, organisationId),
          inArray(contentPieces.state, ["drafting", "in_review", "approved", "scheduled"]),
        ),
      )
      .orderBy(asc(contentPieces.plannedFor))
      .limit(20),
    inboundQuestions(organisationId, 5),
  ]);

  return {
    byState: Object.fromEntries(stateRows.map((r) => [r.state, r.count])) as Partial<Record<ContentState, number>>,
    topics: topicRows,
    briefs: briefCount[0]?.count ?? 0,
    needsAttention,
    questions,
  };
}

export async function pieceWithContext(organisationId: string, pieceId: string) {
  const db = await getDb();
  const [piece] = await db
    .select()
    .from(contentPieces)
    .where(and(eq(contentPieces.organisationId, organisationId), eq(contentPieces.id, pieceId)))
    .limit(1);
  if (!piece) return undefined;

  const [brief, versions, distribution] = await Promise.all([
    piece.briefId
      ? db.select().from(contentBriefs).where(eq(contentBriefs.id, piece.briefId)).limit(1)
      : Promise.resolve([]),
    db
      .select()
      .from(contentVersions)
      .where(eq(contentVersions.pieceId, piece.id))
      .orderBy(desc(contentVersions.version)),
    db
      .select()
      .from(contentDistribution)
      .where(eq(contentDistribution.pieceId, piece.id))
      .orderBy(desc(contentDistribution.publishedAt)),
  ]);

  const drift = brief[0]
    ? await claimDrift({ organisationId, allowedClaims: brief[0].allowedClaims })
    : { withdrawn: [], added: [] };

  return { piece, brief: brief[0], versions, distribution, drift };
}

/** Whether any draft of this piece was written by a model. */
export function everUsedAModel(versions: { engine: string }[]): boolean {
  return versions.some((v) => v.engine === "ai");
}

export const FORMAT_LABELS: Record<ContentFormat, string> = {
  blog_post: "Blog post",
  landing_page: "Landing page",
  case_study: "Case study",
  email_newsletter: "Email newsletter",
  social_post: "Social post",
  guide: "Guide",
  faq: "FAQ",
  video_script: "Video script",
};

export const STATE_LABELS: Record<ContentState, string> = {
  idea: "Idea",
  briefed: "Briefed",
  drafting: "Drafting",
  in_review: "In review",
  approved: "Approved",
  scheduled: "Scheduled",
  published: "Published",
  archived: "Archived",
};
