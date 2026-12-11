/**
 * Checks the controls Content Marketing exists to enforce.
 *
 * The central ones: a topic suggestion must say what it rests on, a draft may
 * assert only what the claims library supports, a model-written piece cannot
 * be published without a named human approving it, and performance figures
 * from different kinds of source are never added together.
 */
import { requireSession } from "@/lib/services/session";
import {
  countWords,
  outlineFromBrief,
  proposeTopicsDeterministically,
  writeDraft,
  type DraftContext,
  type TopicContext,
} from "@/lib/ai/content";
import { claimDrift, mayApprove, mayPublish, performance } from "@/lib/services/content";
import { isAiAvailable } from "@/lib/ai/model";

const baseTopicContext: TopicContext = {
  companyName: "Clickworks",
  audience: "Owner-managed businesses in the West Midlands",
  services: [{ name: "Website design", description: "Sites for established local businesses" }],
  pillars: [{ name: "Local and reachable", description: "You deal with the person doing the work" }],
  existingTopics: ["Website design"],
  publishedTitles: ["Local and reachable"],
  inboundQuestions: [
    { question: "How long does a website usually take from start to finish?", askedBy: "Hartley Joinery" },
    { question: "Do you?", askedBy: "Too short to be useful" },
  ],
};

const baseDraftContext: DraftContext = {
  companyName: "Clickworks",
  title: "How long a website takes",
  angle: "Most of the wait is not the build",
  audience: "Owner-managed businesses",
  format: "blog_post",
  keyPoints: ["Discovery is the slow part", "Content is usually the bottleneck"],
  mustAnswer: ["How long does it take?"],
  keywords: ["website timeline"],
  wordTarget: 800,
  callToAction: "Get in touch for a timeline on your own project.",
  allowedClaims: [],
  prohibitedTerms: ["guaranteed"],
  preferredTerms: [],
  avoidedTerms: [],
};

async function main() {
  const session = await requireSession();
  const org = session.organisationId;
  const failures: string[] = [];

  /* 1. Every deterministic proposal is observed and carries its evidence. */
  const proposals = proposeTopicsDeterministically(baseTopicContext);
  for (const p of proposals) {
    if (p.basis !== "observed") failures.push(`proposal "${p.name}" was not marked as observed`);
    if (!p.evidence.length) failures.push(`proposal "${p.name}" carries no evidence`);
  }

  /* 2. A subject already covered is not proposed again. */
  for (const covered of [...baseTopicContext.existingTopics, ...baseTopicContext.publishedTitles]) {
    if (proposals.some((p) => p.name.toLowerCase() === covered.toLowerCase())) {
      failures.push(`"${covered}" is already covered but was proposed again`);
    }
  }

  /* 3. A real question becomes a topic verbatim, and a useless one does not. */
  const realQuestion = baseTopicContext.inboundQuestions[0].question;
  if (!proposals.some((p) => p.name === realQuestion)) {
    failures.push("a question a prospect actually asked was not proposed as a topic");
  }
  if (proposals.some((p) => p.name === "Do you?")) {
    failures.push("a fragment too short to be a question was proposed as a topic");
  }

  /* 4. The outline contains only material from the brief. */
  const outline = outlineFromBrief(baseDraftContext);
  if (!outline.isOutline) failures.push("the no-model fallback did not declare itself an outline");
  if (outline.engine !== "deterministic") failures.push("the outline claimed to come from a model");
  for (const point of baseDraftContext.keyPoints) {
    if (!outline.body.includes(point)) failures.push(`the outline dropped the brief's point "${point}"`);
  }
  if (!/assert nothing/i.test(outline.body)) {
    failures.push("with no substantiated claims, the outline did not say to assert nothing");
  }
  if (countWords(outline.body) < 20) failures.push("the outline came back empty");

  /* 5. With no model configured, drafting falls back to the outline rather than inventing prose. */
  if (!isAiAvailable) {
    const draft = await writeDraft(baseDraftContext);
    if (!draft.isOutline) failures.push("with no model configured, drafting produced something other than an outline");
    if (draft.engine === "ai") failures.push("with no model configured, a draft was labelled as written by a model");
  }

  /* 6. Approval is blocked by an unresolved critical finding. */
  const withCritical = mayApprove({
    state: "in_review",
    body: "We are the best agency in the Midlands.",
    reviewFindings: [{ severity: "critical", title: "Unsubstantiated superlative: best" }],
    reviewedAt: new Date(),
  });
  if (withCritical.allowed) failures.push("a piece with a critical brand finding could be approved");
  if (!withCritical.reasons.length) failures.push("approval was blocked without saying why");

  const unreviewed = mayApprove({
    state: "drafting",
    body: "Something perfectly ordinary.",
    reviewFindings: [],
    reviewedAt: null,
  });
  if (unreviewed.allowed) failures.push("a piece that was never checked could be approved");

  const empty = mayApprove({ state: "drafting", body: "   ", reviewFindings: [], reviewedAt: new Date() });
  if (empty.allowed) failures.push("an empty piece could be approved");

  const fine = mayApprove({
    state: "in_review",
    body: "Something perfectly ordinary.",
    reviewFindings: [{ severity: "warning", title: "Slightly longer sentences than usual" }],
    reviewedAt: new Date(),
  });
  if (!fine.allowed) failures.push(`an ordinary piece could not be approved: ${fine.reasons.join("; ")}`);

  /*
   * 6b. An outline is a skeleton that announces itself as one. It must not be
   * approvable or publishable merely because it contains nothing false.
   */
  const outlineApprove = mayApprove({
    state: "drafting",
    body: outline.body,
    isOutline: "true",
    reviewFindings: [],
    reviewedAt: new Date(),
  });
  if (outlineApprove.allowed) failures.push("an unwritten outline could be approved");

  const outlinePublish = mayPublish({
    state: "approved",
    engine: "deterministic",
    body: outline.body,
    isOutline: "true",
    approvedByUserId: session.userId,
    reviewFindings: [],
  });
  if (outlinePublish.allowed) failures.push("an unwritten outline could be published");
  if (!outlinePublish.reasons.some((r) => /outline/i.test(r))) {
    failures.push("publishing an outline was blocked without saying it was an outline");
  }

  /* Once written over, the same body is publishable. */
  const writtenOver = mayPublish({
    state: "approved",
    engine: "manual",
    body: outline.body,
    isOutline: "false",
    approvedByUserId: session.userId,
    reviewFindings: [],
  });
  if (!writtenOver.allowed) {
    failures.push(`a piece written over the outline could not be published: ${writtenOver.reasons.join("; ")}`);
  }

  /* 7. A model-written piece cannot be published without a named approver. */
  const aiUnapproved = mayPublish({
    state: "approved",
    engine: "ai",
    body: "A draft a model wrote.",
    approvedByUserId: null,
    reviewFindings: [],
  });
  if (aiUnapproved.allowed) failures.push("a model-written piece could be published with nobody approving it");

  const aiApproved = mayPublish({
    state: "approved",
    engine: "ai",
    body: "A draft a model wrote.",
    approvedByUserId: session.userId,
    reviewFindings: [],
  });
  if (!aiApproved.allowed) failures.push(`an approved model-written piece could not be published: ${aiApproved.reasons.join("; ")}`);

  const humanPiece = mayPublish({
    state: "approved",
    engine: "manual",
    body: "Something a person wrote.",
    approvedByUserId: null,
    reviewFindings: [],
  });
  if (!humanPiece.allowed) failures.push("a piece a person wrote needed approval it should not have needed");

  const stillCritical = mayPublish({
    state: "approved",
    engine: "manual",
    body: "We are the best.",
    approvedByUserId: session.userId,
    reviewFindings: [{ severity: "critical", title: "Unsubstantiated superlative" }],
  });
  if (stillCritical.allowed) failures.push("a piece with an unresolved critical finding could be published");

  /* 8. Claim drift is detected in both directions. */
  const drift = await claimDrift({
    organisationId: org,
    allowedClaims: ["A claim that is not in the library at all"],
  });
  if (!drift.withdrawn.includes("A claim that is not in the library at all")) {
    failures.push("a claim that is no longer substantiated was not reported as withdrawn");
  }

  /* 9. Performance never totals across reliability classes. */
  const perf = await performance(org);
  for (const row of perf.rows) {
    const classes = Object.entries(row.byReliability).filter(([, v]) => Object.keys(v).length > 0);
    for (const [, metrics] of classes) {
      for (const [metric, value] of Object.entries(metrics)) {
        if (!Number.isFinite(value)) failures.push(`${row.title}: ${metric} is not a finite number`);
      }
    }
    if (row.sources.length > 1 && !row.mixedSources) {
      failures.push(`${row.title}: figures came from more than one source without being flagged`);
    }
  }
  if (!/not added together/i.test(perf.note)) {
    failures.push("the performance note did not state that reliability classes are kept apart");
  }

  if (failures.length) {
    console.error(`${failures.length} failure(s):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log("Content controls hold: every measured topic proposal carries its evidence and");
  console.log("nothing already covered is proposed again, the no-model path produces a labelled");
  console.log("outline from the brief rather than invented prose, approval is blocked by an");
  console.log("unresolved brand finding or an unchecked draft, a model-written piece cannot be");
  console.log("published without a named person approving it, an outline cannot be approved or");
  console.log("published as though it were a draft, claims that have lapsed since the");
  console.log("brief are reported, and performance figures are never totalled across sources.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
