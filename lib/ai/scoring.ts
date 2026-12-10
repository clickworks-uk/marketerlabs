import { z } from "zod";
import type { LEAD_QUALIFICATIONS } from "@/lib/db/schema/intelligence";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * Lead scoring.
 *
 * The score is computed from rules over data actually held, and each dimension
 * reports its own reason and its own evidence. Where the data needed for a
 * dimension is missing, that dimension scores neutral and says so, and overall
 * confidence drops — a sparse record produces a low-confidence score, never a
 * confident guess.
 *
 * The model's only job is to write the summary and propose the offer. It is
 * not allowed to move the number.
 */

export type Qualification = (typeof LEAD_QUALIFICATIONS)[number];

export interface ScoreInput {
  company: {
    name: string;
    industry?: string | null;
    subIndustry?: string | null;
    city?: string | null;
    region?: string | null;
    country?: string | null;
    employeeCount?: number | null;
    revenueMin?: number | null;
    revenueMax?: number | null;
    website?: string | null;
    technologies: string[];
    growthSignals: { type: string; detail: string; observedAt: string; source: string }[];
    description?: string | null;
  };
  contacts: {
    jobTitle?: string | null;
    seniority: string;
    email?: string | null;
    emailVerificationStatus: string;
    phone?: string | null;
  }[];
  /** The organisation's ideal customer profile, from Brand Intelligence. */
  icp?: {
    industries?: string[];
    countries?: string[];
    regions?: string[];
    cities?: string[];
    employeeMin?: number;
    employeeMax?: number;
    revenueMin?: number;
    revenueMax?: number;
    seniorities?: string[];
  } | null;
  services: {
    id: string;
    name: string;
    solvesFor: string[];
    idealIndustries: string[];
  }[];
  /** Findings from AI Research, if it has been run. Observations only. */
  researchObservations?: { title: string; detail: string; category: string; severity: string }[];
}

export interface ScoreComponent {
  dimension: string;
  weight: number;
  value: number;
  reason: string;
  evidence: string | null;
}

export interface ScoreResult {
  score: number;
  qualification: Qualification;
  confidence: number;
  components: ScoreComponent[];
  summary: string;
  evidence: { claim: string; source: string; field?: string }[];
  hypotheses: string[];
  recommendedServiceId?: string;
  recommendedOffer?: string;
  engine: Engine;
}

/** Dimension weights. They sum to 100 so a component's contribution is legible. */
const WEIGHTS = {
  industryRelevance: 20,
  companySize: 15,
  geographicSuitability: 15,
  serviceCompatibility: 15,
  growthIndicators: 10,
  websiteQuality: 10,
  marketingOpportunity: 5,
  decisionMakerAccess: 10,
} as const;

/** Case-insensitive containment either way round, for loose industry matching. */
function looseMatch(value: string, candidates: string[]): boolean {
  const v = value.toLowerCase();
  return candidates.some((c) => {
    const l = c.toLowerCase();
    return v.includes(l) || l.includes(v);
  });
}

function scoreIndustry(input: ScoreInput): ScoreComponent {
  const target = input.icp?.industries ?? [];
  const industry = input.company.industry;

  if (!industry) {
    return {
      dimension: "Industry relevance",
      weight: WEIGHTS.industryRelevance,
      value: 50,
      reason: "No industry is recorded for this company, so relevance could not be assessed.",
      evidence: null,
    };
  }
  if (!target.length) {
    return {
      dimension: "Industry relevance",
      weight: WEIGHTS.industryRelevance,
      value: 50,
      reason: "No target industries are set in your brand profile, so every industry scores neutral.",
      evidence: `Company industry: ${industry}`,
    };
  }
  const exact = target.some((t) => t.toLowerCase() === industry.toLowerCase());
  const loose = looseMatch(industry, target);
  const serviceMatch = input.services.some((s) => looseMatch(industry, s.idealIndustries));

  const value = exact ? 100 : loose ? 80 : serviceMatch ? 70 : 20;
  return {
    dimension: "Industry relevance",
    weight: WEIGHTS.industryRelevance,
    value,
    reason: exact
      ? `"${industry}" is one of your target industries.`
      : loose
        ? `"${industry}" overlaps with your target industries (${target.join(", ")}).`
        : serviceMatch
          ? `"${industry}" is not in your target list but matches the ideal industries for one of your services.`
          : `"${industry}" is outside your target industries (${target.join(", ")}).`,
    evidence: `Company industry: ${industry}`,
  };
}

function scoreSize(input: ScoreInput): ScoreComponent {
  const count = input.company.employeeCount;
  const min = input.icp?.employeeMin;
  const max = input.icp?.employeeMax;

  if (count === null || count === undefined) {
    return {
      dimension: "Company size",
      weight: WEIGHTS.companySize,
      value: 50,
      reason: "Employee count is not held for this company.",
      evidence: null,
    };
  }
  if (min === undefined && max === undefined) {
    return {
      dimension: "Company size",
      weight: WEIGHTS.companySize,
      value: 50,
      reason: "Your brand profile sets no target company size.",
      evidence: `Employees: ${count}`,
    };
  }

  const lower = min ?? 0;
  const upper = max ?? Number.MAX_SAFE_INTEGER;
  if (count >= lower && count <= upper) {
    return {
      dimension: "Company size",
      weight: WEIGHTS.companySize,
      value: 100,
      reason: `${count} employees sits inside your target band of ${lower}–${max ?? "any"}.`,
      evidence: `Employees: ${count}`,
    };
  }

  // Near misses are scored on how far outside the band they fall, rather than
  // being cut to zero: a 55-person company against a 5–50 target is still a
  // far better prospect than a 5,000-person one.
  const distance = count < lower ? lower - count : count - upper;
  const span = Math.max(upper === Number.MAX_SAFE_INTEGER ? lower : upper - lower, 1);
  const value = Math.max(10, Math.round(70 - (distance / span) * 60));
  return {
    dimension: "Company size",
    weight: WEIGHTS.companySize,
    value,
    reason: `${count} employees is outside your target band of ${lower}–${max ?? "any"}, by ${distance}.`,
    evidence: `Employees: ${count}`,
  };
}

function scoreGeography(input: ScoreInput): ScoreComponent {
  const { city, region, country } = input.company;
  const icp = input.icp;
  const targets = [...(icp?.cities ?? []), ...(icp?.regions ?? [])];

  if (!city && !region && !country) {
    return {
      dimension: "Geographic suitability",
      weight: WEIGHTS.geographicSuitability,
      value: 50,
      reason: "No location is held for this company.",
      evidence: null,
    };
  }

  const where = [city, region, country].filter(Boolean).join(", ");

  if (icp?.countries?.length && country && !icp.countries.includes(country)) {
    return {
      dimension: "Geographic suitability",
      weight: WEIGHTS.geographicSuitability,
      value: 10,
      reason: `${country} is outside the countries you operate in (${icp.countries.join(", ")}).`,
      evidence: `Location: ${where}`,
    };
  }
  if (targets.length) {
    const cityHit = city && looseMatch(city, targets);
    const regionHit = region && looseMatch(region, targets);
    return {
      dimension: "Geographic suitability",
      weight: WEIGHTS.geographicSuitability,
      value: cityHit ? 100 : regionHit ? 85 : 40,
      reason: cityHit
        ? `${city} is one of your target locations.`
        : regionHit
          ? `${region} is one of your target regions, though ${city ?? "the town"} is not named specifically.`
          : `${where} is outside your named target locations (${targets.join(", ")}).`,
      evidence: `Location: ${where}`,
    };
  }
  return {
    dimension: "Geographic suitability",
    weight: WEIGHTS.geographicSuitability,
    value: 70,
    reason: `Located in ${where}; your brand profile names no target towns, so this is treated as serviceable.`,
    evidence: `Location: ${where}`,
  };
}

/** Which of the organisation's services this company plausibly needs. */
function matchService(input: ScoreInput): { serviceId?: string; serviceName?: string; value: number; reason: string } {
  if (!input.services.length) {
    return { value: 50, reason: "No services are recorded in your brand profile, so fit cannot be assessed." };
  }

  const industry = input.company.industry ?? "";
  const technologies = input.company.technologies.map((t) => t.toLowerCase());
  const observations = input.researchObservations ?? [];

  let best: { serviceId: string; serviceName: string; score: number; reason: string } | undefined;

  for (const service of input.services) {
    let score = 40;
    const reasons: string[] = [];

    if (industry && looseMatch(industry, service.idealIndustries)) {
      score += 30;
      reasons.push(`"${industry}" is an ideal industry for ${service.name}`);
    }

    // A research observation in a category this service covers is the
    // strongest available signal, because it is evidenced rather than assumed.
    //
    // Matching is on the finding's category, not on words in its title. A
    // title-substring match produced sentences like 'research found "Website
    // did not respond", which Website design and build addresses' — true only
    // in the sense that both contain the word "website".
    const covered = service.solvesFor.map((s) => s.toLowerCase().trim());
    const hits = observations.filter((o) => covered.includes(o.category.toLowerCase()));
    const serious = hits.filter((o) => o.severity === "high" || o.severity === "medium");

    if (serious.length) {
      score += 25;
      reasons.push(
        serious.length === 1
          ? `research found a ${serious[0].category} problem on their site ("${serious[0].title}") that ${service.name} addresses`
          : `research found ${serious.length} problems on their site in areas ${service.name} covers (${[...new Set(serious.map((o) => o.category))].join(", ")})`,
      );
    } else if (hits.length) {
      score += 10;
      reasons.push(`research found minor ${[...new Set(hits.map((o) => o.category))].join(" and ")} observations that ${service.name} covers`);
    }

    if (technologies.length && service.solvesFor.some((s) => technologies.some((t) => t.includes(s.toLowerCase())))) {
      score += 10;
      reasons.push(`their stack mentions something ${service.name} works with`);
    }

    const capped = Math.min(score, 100);
    if (!best || capped > best.score) {
      best = {
        serviceId: service.id,
        serviceName: service.name,
        score: capped,
        reason: reasons.length
          ? `${service.name} fits because ${reasons.join("; ")}.`
          : `${service.name} is the closest of your services, but nothing in the record specifically points to it.`,
      };
    }
  }

  return {
    serviceId: best?.serviceId,
    serviceName: best?.serviceName,
    value: best?.score ?? 50,
    reason: best?.reason ?? "No service could be matched.",
  };
}

function scoreGrowth(input: ScoreInput): ScoreComponent {
  const signals = input.company.growthSignals;
  if (!signals.length) {
    return {
      dimension: "Business growth indicators",
      weight: WEIGHTS.growthIndicators,
      value: 50,
      // Absence of a signal is not evidence of stagnation, and is not scored
      // as though it were.
      reason: "No growth signals are held. This is an absence of data, not a sign the business is static.",
      evidence: null,
    };
  }
  const recent = signals.filter(
    (s) => Date.now() - new Date(s.observedAt).getTime() < 1000 * 60 * 60 * 24 * 180,
  );
  return {
    dimension: "Business growth indicators",
    weight: WEIGHTS.growthIndicators,
    value: recent.length ? 100 : 70,
    reason: recent.length
      ? `${recent.length} growth signal${recent.length === 1 ? "" : "s"} in the last six months: ${recent.map((s) => s.type).join(", ")}.`
      : `Growth signals on record, but none recent: ${signals.map((s) => s.type).join(", ")}.`,
    evidence: signals.map((s) => `${s.type}: ${s.detail} (${s.source})`).join(" | "),
  };
}

function scoreWebsite(input: ScoreInput): ScoreComponent {
  const observations = (input.researchObservations ?? []).filter(
    (o) => o.category === "website" || o.category === "performance" || o.category === "accessibility",
  );

  if (!input.company.website) {
    return {
      dimension: "Website quality",
      weight: WEIGHTS.websiteQuality,
      value: 50,
      reason: "No website is recorded. Run AI Research to establish whether one exists.",
      evidence: null,
    };
  }
  if (!observations.length) {
    return {
      dimension: "Website quality",
      weight: WEIGHTS.websiteQuality,
      value: 50,
      reason: "A website is on record but has not been inspected. Run AI Research to assess it.",
      evidence: `Website: ${input.company.website}`,
    };
  }

  // A worse website is a better prospect for an agency selling web work, so
  // this dimension scores opportunity, not quality — and says so plainly.
  const serious = observations.filter((o) => o.severity === "high" || o.severity === "medium");

  // A site that did not answer at all is a separate case: it may be down, it
  // may be blocking us, or the address on the record may simply be wrong.
  // Treating that as "lots of work to win" would be guessing.
  const unreachable = observations.some(
    (o) => o.title.includes("did not respond") || o.title.includes("not a valid URL"),
  );
  if (unreachable) {
    return {
      dimension: "Website quality",
      weight: WEIGHTS.websiteQuality,
      value: 50,
      reason:
        "Their website did not answer when it was inspected, so its quality is unknown. It may be down, blocking automated requests, or the address on this record may be wrong — worth checking by hand.",
      evidence: observations.map((o) => o.title).join(" | "),
    };
  }

  return {
    dimension: "Website quality",
    weight: WEIGHTS.websiteQuality,
    value: serious.length >= 3 ? 100 : serious.length === 2 ? 85 : serious.length === 1 ? 70 : 40,
    reason: serious.length
      ? `${serious.length} evidenced issue${serious.length === 1 ? "" : "s"} on their site, which is work you could win: ${serious.map((o) => o.title).join("; ")}.`
      : "Their site was inspected and no significant issues were found, so there is less for you to improve.",
    evidence: observations.map((o) => o.title).join(" | "),
  };
}

function scoreMarketingOpportunity(input: ScoreInput): ScoreComponent {
  const observations = (input.researchObservations ?? []).filter(
    (o) => o.category === "seo" || o.category === "content" || o.category === "social" || o.category === "opportunity",
  );
  if (!observations.length) {
    return {
      dimension: "Identified marketing opportunities",
      weight: WEIGHTS.marketingOpportunity,
      value: 50,
      reason: "No marketing observations are held for this company.",
      evidence: null,
    };
  }
  return {
    dimension: "Identified marketing opportunities",
    weight: WEIGHTS.marketingOpportunity,
    value: Math.min(100, 50 + observations.length * 15),
    reason: `${observations.length} evidenced marketing observation${observations.length === 1 ? "" : "s"}: ${observations.map((o) => o.title).join("; ")}.`,
    evidence: observations.map((o) => `${o.category}: ${o.title}`).join(" | "),
  };
}

function scoreDecisionMakerAccess(input: ScoreInput): ScoreComponent {
  const wanted = input.icp?.seniorities ?? ["owner", "founder", "c_level", "partner", "director"];
  const senior = input.contacts.filter((c) => wanted.includes(c.seniority));
  const reachable = senior.filter(
    (c) => c.email && (c.emailVerificationStatus === "valid" || c.emailVerificationStatus === "catch_all"),
  );

  if (!input.contacts.length) {
    return {
      dimension: "Decision-maker information",
      weight: WEIGHTS.decisionMakerAccess,
      value: 0,
      reason: "No contacts are held at this company, so there is nobody to approach.",
      evidence: null,
    };
  }
  if (reachable.length) {
    return {
      dimension: "Decision-maker information",
      weight: WEIGHTS.decisionMakerAccess,
      value: 100,
      reason: `${reachable.length} decision-maker${reachable.length === 1 ? "" : "s"} with a verified address: ${reachable.map((c) => c.jobTitle ?? c.seniority).join(", ")}.`,
      evidence: reachable.map((c) => `${c.jobTitle ?? c.seniority} (${c.emailVerificationStatus})`).join(" | "),
    };
  }
  if (senior.length) {
    return {
      dimension: "Decision-maker information",
      weight: WEIGHTS.decisionMakerAccess,
      value: 55,
      reason: `${senior.length} decision-maker${senior.length === 1 ? "" : "s"} identified, but none has a verified email address yet.`,
      evidence: senior.map((c) => c.jobTitle ?? c.seniority).join(" | "),
    };
  }
  return {
    dimension: "Decision-maker information",
    weight: WEIGHTS.decisionMakerAccess,
    value: 25,
    reason: `${input.contacts.length} contact${input.contacts.length === 1 ? "" : "s"} held, but none at the seniority you target.`,
    evidence: input.contacts.map((c) => c.jobTitle ?? c.seniority).join(" | "),
  };
}

function qualify(score: number, confidence: number): Qualification {
  if (confidence < 0.35) return "insufficient_data";
  if (score >= 80) return "ideal_fit";
  if (score >= 65) return "strong_fit";
  if (score >= 50) return "possible_fit";
  if (score >= 35) return "weak_fit";
  return "not_a_fit";
}

/** Computes the score. This function is the single source of the number. */
export function scoreLeadDeterministically(input: ScoreInput): ScoreResult {
  const service = matchService(input);

  const components: ScoreComponent[] = [
    scoreIndustry(input),
    scoreSize(input),
    scoreGeography(input),
    {
      dimension: "Service compatibility",
      weight: WEIGHTS.serviceCompatibility,
      value: service.value,
      reason: service.reason,
      evidence: service.serviceName ? `Best match: ${service.serviceName}` : null,
    },
    scoreGrowth(input),
    scoreWebsite(input),
    scoreMarketingOpportunity(input),
    scoreDecisionMakerAccess(input),
  ];

  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  const score = Math.round(
    components.reduce((sum, c) => sum + (c.value * c.weight) / 100, 0) * (100 / totalWeight),
  );

  // Confidence is the share of the weighting that rested on real evidence
  // rather than a neutral default. A record with nothing in it cannot produce
  // a confident score, by construction.
  const evidencedWeight = components
    .filter((c) => c.evidence !== null)
    .reduce((sum, c) => sum + c.weight, 0);
  const confidence = Math.round((evidencedWeight / totalWeight) * 100) / 100;

  const evidence = components
    .filter((c) => c.evidence !== null)
    .map((c) => ({ claim: c.evidence as string, source: "held record", field: c.dimension }));

  const missing = components.filter((c) => c.evidence === null).map((c) => c.dimension);

  return {
    score: Math.max(0, Math.min(100, score)),
    qualification: qualify(score, confidence),
    confidence,
    components,
    summary: [
      `${input.company.name} scores ${score}/100 against your ideal customer profile.`,
      components
        .slice()
        .sort((a, b) => b.value * b.weight - a.value * a.weight)
        .slice(0, 2)
        .map((c) => c.reason)
        .join(" "),
      missing.length
        ? `Not assessed for lack of data: ${missing.join(", ")}. Enrich or research this record to raise confidence from ${Math.round(confidence * 100)}%.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
    evidence,
    hypotheses: [],
    recommendedServiceId: service.serviceId,
    recommendedOffer: service.serviceName,
    engine: "deterministic",
  };
}

const narrativeSchema = z.object({
  summary: z.string().describe("Two or three sentences a salesperson can read before a call."),
  hypotheses: z
    .array(z.string())
    .describe("Unverified possibilities worth checking. Each must be phrased as an open question or an explicit assumption."),
  recommendedOffer: z.string().optional().describe("Which of the listed services to lead with, and why."),
});

/**
 * Adds a readable narrative to a computed score. The model may not change the
 * score, the components or the evidence — it writes prose over the rules'
 * output, and anything it proposes beyond that evidence is stored separately
 * as a labelled hypothesis.
 */
export async function scoreLead(input: ScoreInput): Promise<ScoreResult> {
  const base = scoreLeadDeterministically(input);

  const narrative = await tryGenerateObject({
    schema: narrativeSchema,
    fast: true,
    system: `
You brief a salesperson on a scored prospect.

${HONESTY_RULES}

You are given a score that has already been computed, with the evidence behind it.
- Do not restate or dispute the number; explain what it rests on.
- Anything not in the evidence belongs in "hypotheses", phrased as a question or
  an explicit assumption ("worth checking whether...", "likely but unverified...").
- Never assert a weakness in their business as fact.
- Recommend only from the services listed. Do not mention price.
`.trim(),
    prompt: `
Company: ${input.company.name}
Industry: ${input.company.industry ?? "unknown"}
Location: ${[input.company.city, input.company.region, input.company.country].filter(Boolean).join(", ") || "unknown"}
Employees: ${input.company.employeeCount ?? "unknown"}
Technologies: ${input.company.technologies.join(", ") || "none recorded"}
Description: ${input.company.description ?? "none recorded"}

Score: ${base.score}/100 (${base.qualification}, confidence ${Math.round(base.confidence * 100)}%)

Score components:
${base.components.map((c) => `- ${c.dimension} (weight ${c.weight}): ${c.value}/100 — ${c.reason}${c.evidence ? ` [evidence: ${c.evidence}]` : " [no data held]"}`).join("\n")}

Your services: ${input.services.map((s) => `${s.name} (solves: ${s.solvesFor.join(", ") || "unspecified"})`).join("; ") || "none recorded"}

${input.researchObservations?.length ? `Evidenced research observations:\n${input.researchObservations.map((o) => `- [${o.category}/${o.severity}] ${o.title}: ${o.detail}`).join("\n")}` : "No research has been run on this company."}
`.trim(),
  });

  if (!narrative) return base;

  return {
    ...base,
    summary: narrative.summary,
    hypotheses: narrative.hypotheses,
    recommendedOffer: narrative.recommendedOffer ?? base.recommendedOffer,
    engine: "ai",
  };
}
