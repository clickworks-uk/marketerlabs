import { z } from "zod";
import { inspectWebsite } from "./research";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * Brand audit.
 *
 * Reads the organisation's own public website and compares it to what the
 * brand profile says. The point is drift: a business changes its website and
 * forgets the profile, and every message the platform generates is then
 * written from a description of the business that is a year out of date.
 */

export interface DriftFinding {
  kind: "missing_from_profile" | "missing_from_site" | "contradiction" | "unsubstantiated_on_site";
  severity: "info" | "warning" | "critical";
  title: string;
  detail: string;
  evidence?: string;
}

export interface BrandAuditResult {
  observedPositioning?: string;
  observedServices: string[];
  observedClaims: { text: string; source: string }[];
  sourcesInspected: { url: string; status: number; fetchedAt: string; bytes?: number }[];
  driftFindings: DriftFinding[];
  /** Text actually fetched, for the voice analyser to use as a sample. */
  fetchedText: string;
  engine: Engine;
  error?: string;
}

/** Sentences on a page that assert something objective. */
const CLAIM_SENTENCE =
  /[^.!?]*\b(?:\d+(?:,\d{3})*\+?\s+(?:clients?|customers?|businesses|years?|projects?)|\d+(?:\.\d+)?%|award[- ]winning|certified|accredited|guarantee[ds]?|the (?:best|largest|leading|number one)|trusted by|rated)\b[^.!?]*[.!?]/gi;

function extractClaims(text: string, source: string): { text: string; source: string }[] {
  const matches = text.match(CLAIM_SENTENCE) ?? [];
  return [
    ...new Set(
      matches
        .map((sentence) => sentence.replace(/\s+/g, " ").trim())
        .filter((sentence) => sentence.length > 15 && sentence.length < 300),
    ),
  ]
    .slice(0, 25)
    .map((sentence) => ({ text: sentence, source }));
}

const auditSchema = z.object({
  positioning: z.string().describe("How this business positions itself, drawn only from the page text supplied."),
  services: z.array(z.string()).describe("Services or products named on the site, in their own words."),
});

export interface BrandAuditInput {
  website: string;
  /** What the brand profile currently says, to compare against. */
  recorded: {
    companyName: string;
    summary?: string | null;
    positioning?: string | null;
    services: string[];
    substantiatedClaims: string[];
    unsubstantiatedClaims: string[];
  };
}

export async function auditBrand(input: BrandAuditInput): Promise<BrandAuditResult> {
  const inspection = await inspectWebsite(input.website);

  const sourcesInspected = inspection.pages.map((page) => ({
    url: page.url,
    status: page.status,
    fetchedAt: page.fetchedAt,
    bytes: page.bytes,
  }));

  if (!inspection.bodyText) {
    return {
      observedServices: [],
      observedClaims: [],
      sourcesInspected,
      fetchedText: "",
      driftFindings: [
        {
          kind: "missing_from_site",
          severity: "critical",
          title: "Your own website could not be read",
          detail: `Nothing readable was fetched from ${input.website}. Until it can be, the brand profile cannot be checked against what the site actually says, and the outreach writer is working from the profile alone.`,
        },
      ],
      engine: "deterministic",
      error: "No readable text was fetched.",
    };
  }

  const observedClaims = inspection.pages
    .filter((page) => page.status < 400)
    .flatMap((page) => extractClaims(page.html.replace(/<[^>]+>/g, " "), page.url));

  const deterministicPositioning = inspection.description ?? inspection.title;
  const driftFindings: DriftFinding[] = [];

  /* Claims live on the site that the library does not substantiate. */
  const substantiated = input.recorded.substantiatedClaims.map((c) => c.toLowerCase());
  for (const claim of observedClaims) {
    const lower = claim.text.toLowerCase();
    const covered = substantiated.some(
      (known) => lower.includes(known) || known.includes(lower.slice(0, 40)),
    );
    if (covered) continue;

    const recorded = input.recorded.unsubstantiatedClaims.find((c) =>
      lower.includes(c.toLowerCase().slice(0, 30)),
    );

    driftFindings.push({
      kind: "unsubstantiated_on_site",
      severity: "warning",
      title: "A claim on your website has no evidence on file",
      detail: recorded
        ? `This matches "${recorded}" in your claims library, which has no substantiation recorded. The claim is live on your site, so the evidence should exist somewhere — put it on the record.`
        : "This is live on your website but is not in your claims library at all. Add it with its evidence, so outreach can use it and so you can show your working if anyone asks.",
      evidence: `${claim.text} — ${claim.source}`,
    });
  }

  /* Positioning recorded but not visible on the site, and the reverse. */
  if (input.recorded.positioning && deterministicPositioning) {
    const recordedWords = new Set(
      input.recorded.positioning.toLowerCase().split(/\W+/).filter((w) => w.length > 4),
    );
    const observedWords = new Set(
      `${deterministicPositioning} ${inspection.bodyText.slice(0, 3000)}`
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 4),
    );
    const shared = [...recordedWords].filter((w) => observedWords.has(w));
    if (recordedWords.size >= 4 && shared.length / recordedWords.size < 0.25) {
      driftFindings.push({
        kind: "contradiction",
        severity: "warning",
        title: "Your recorded positioning barely appears on your own site",
        detail: `The profile says "${input.recorded.positioning}". Very little of that language shows up on the pages fetched. Either the site has moved on, or the profile was aspirational — and the outreach writer works from the profile.`,
        evidence: deterministicPositioning,
      });
    }
  }

  /* Services on the site that are not in the services list, and vice versa. */
  const bodyLower = inspection.bodyText.toLowerCase();
  const missingFromSite = input.recorded.services.filter(
    (service) => !bodyLower.includes(service.toLowerCase().split(" ")[0]),
  );
  if (missingFromSite.length) {
    driftFindings.push({
      kind: "missing_from_site",
      severity: "info",
      title: `${missingFromSite.length} service${missingFromSite.length === 1 ? "" : "s"} you sell are not mentioned on the pages fetched`,
      detail: `${missingFromSite.join(", ")}. They may be on a page that was not read, but a prospect who checks your site after reading your email will not find them.`,
    });
  }

  if (!input.recorded.positioning) {
    driftFindings.push({
      kind: "missing_from_profile",
      severity: "warning",
      title: "No positioning is recorded in your brand profile",
      detail:
        "Outreach is written from the profile. With no positioning recorded, the writer has nothing to say about what makes you different, so it will not try.",
      evidence: deterministicPositioning ?? undefined,
    });
  }

  const deterministic: BrandAuditResult = {
    observedPositioning: deterministicPositioning,
    observedServices: [],
    observedClaims,
    sourcesInspected,
    driftFindings,
    fetchedText: inspection.bodyText,
    engine: "deterministic",
  };

  const refined = await tryGenerateObject({
    schema: auditSchema,
    system: `
You read a business's own website and report what it says about itself.

${HONESTY_RULES}

- Everything must be supported by the page text supplied. If the text does not say it,
  leave it out.
- Use the business's own words for its services rather than tidying them into
  categories.
- Do not evaluate the site. You are recording what it claims, not judging it.
`.trim(),
    prompt: `
Business: ${input.recorded.companyName}
Site: ${input.website}
Page title: ${inspection.title ?? "none"}
Meta description: ${inspection.description ?? "none"}

Text fetched:
"""
${inspection.bodyText.slice(0, 14_000)}
"""
`.trim(),
  });

  if (!refined) return deterministic;

  /* With services named, re-check which recorded ones are absent. */
  const observedServiceText = refined.services.join(" ").toLowerCase();
  const stillMissing = input.recorded.services.filter(
    (service) =>
      !observedServiceText.includes(service.toLowerCase().split(" ")[0]) &&
      !bodyLower.includes(service.toLowerCase().split(" ")[0]),
  );

  const refinedDrift = driftFindings.filter((f) => !f.title.includes("are not mentioned on the pages fetched"));
  if (stillMissing.length) {
    refinedDrift.push({
      kind: "missing_from_site",
      severity: "info",
      title: `${stillMissing.length} service${stillMissing.length === 1 ? "" : "s"} you sell are not mentioned on your site`,
      detail: `${stillMissing.join(", ")}. A prospect who checks your site after reading your email will not find them.`,
    });
  }

  const newToProfile = refined.services.filter(
    (service) =>
      !input.recorded.services.some(
        (recorded) => recorded.toLowerCase().includes(service.toLowerCase().split(" ")[0]),
      ),
  );
  if (newToProfile.length) {
    refinedDrift.push({
      kind: "missing_from_profile",
      severity: "warning",
      title: `Your site offers ${newToProfile.length} thing${newToProfile.length === 1 ? "" : "s"} not in your services list`,
      detail: `${newToProfile.join(", ")}. The sales agent may only recommend services on the list, so it will never offer these.`,
    });
  }

  return {
    ...deterministic,
    observedPositioning: refined.positioning,
    observedServices: refined.services,
    driftFindings: refinedDrift,
    engine: "ai",
  };
}
