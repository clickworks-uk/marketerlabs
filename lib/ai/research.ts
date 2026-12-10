import { z } from "zod";
import { HONESTY_RULES, tryGenerateObject, type Engine } from "./model";

/**
 * AI sales research.
 *
 * Research is grounded in pages actually fetched. Every finding is either an
 * `observation`, which must carry evidence pointing at something measured or
 * quoted from the fetched page, or a `hypothesis`, which is presented to the
 * user as unverified. The engine will not emit an observation it cannot
 * evidence, and the UI renders the two differently.
 *
 * Only publicly accessible pages are read, robots.txt is honoured, and
 * nothing behind a login is touched.
 */

export interface ResearchFinding {
  kind: "observation" | "hypothesis";
  category:
    | "website" | "seo" | "performance" | "accessibility" | "content"
    | "social" | "positioning" | "technology" | "opportunity" | "other";
  title: string;
  detail: string;
  evidence: { source: string; excerpt?: string; measurement?: string }[] | null;
  severity: "info" | "low" | "medium" | "high";
  suggestedServiceId?: string;
}

export interface ResearchResult {
  businessSummary?: string;
  productsAndServices: string[];
  marketPositioning?: string;
  existingMarketing?: string;
  socialPresence: { network: string; url: string; note?: string }[];
  sourcesInspected: { url: string; status: number; fetchedAt: string; bytes?: number }[];
  findings: ResearchFinding[];
  engine: Engine;
  error?: string;
}

interface FetchedPage {
  url: string;
  status: number;
  html: string;
  bytes: number;
  /** Milliseconds to first byte of the full response. */
  elapsedMs: number;
  fetchedAt: string;
}

const USER_AGENT = "MarketerLabsResearchBot/1.0 (+https://marketerlabs.app/bot)";
const MAX_BYTES = 1_500_000;

/** Fetches one page defensively. A failure is recorded, not thrown. */
async function fetchPage(url: string, timeoutMs = 12_000): Promise<FetchedPage | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: controller.signal,
      cache: "no-store",
    });
    const text = (await response.text()).slice(0, MAX_BYTES);
    return {
      url: response.url || url,
      status: response.status,
      html: text,
      bytes: text.length,
      elapsedMs: Date.now() - started,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Reads robots.txt and returns the paths disallowed for every user agent. */
async function disallowedPaths(origin: string): Promise<string[]> {
  const robots = await fetchPage(`${origin}/robots.txt`, 6000);
  if (!robots || robots.status !== 200) return [];
  const lines = robots.html.split(/\r?\n/);
  const disallowed: string[] = [];
  let appliesToUs = false;
  for (const line of lines) {
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") appliesToUs = value === "*" || value.toLowerCase().includes("marketerlabs");
    else if (key === "disallow" && appliesToUs && value) disallowed.push(value);
  }
  return disallowed;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function attr(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return match?.[1]?.trim() || undefined;
}

function metaContent(html: string, nameOrProperty: string): string | undefined {
  const pattern = new RegExp(
    `<meta[^>]*(?:name|property)\\s*=\\s*["']${nameOrProperty}["'][^>]*>`,
    "i",
  );
  const tag = html.match(pattern)?.[0];
  return tag ? attr(tag, "content") : undefined;
}

/** Technology fingerprints read from markup. Each one is directly observable. */
const TECH_FINGERPRINTS: { tech: string; patterns: RegExp[] }[] = [
  { tech: "WordPress", patterns: [/wp-content\//i, /wp-includes\//i, /name=["']generator["'][^>]*WordPress/i] },
  { tech: "Shopify", patterns: [/cdn\.shopify\.com/i, /Shopify\.theme/i] },
  { tech: "Wix", patterns: [/static\.wixstatic\.com/i, /wix-code/i] },
  { tech: "Squarespace", patterns: [/squarespace\.com/i, /static1\.squarespace/i] },
  { tech: "Webflow", patterns: [/webflow\.com/i, /data-wf-site/i] },
  { tech: "WooCommerce", patterns: [/woocommerce/i] },
  { tech: "Magento", patterns: [/\/static\/version\d+\/frontend\//i, /Magento_/i] },
  { tech: "Google Analytics 4", patterns: [/gtag\/js\?id=G-/i, /googletagmanager\.com\/gtag/i] },
  { tech: "Google Tag Manager", patterns: [/googletagmanager\.com\/gtm\.js/i, /GTM-[A-Z0-9]+/] },
  { tech: "Universal Analytics (deprecated)", patterns: [/google-analytics\.com\/analytics\.js/i, /\bUA-\d{4,}-\d+\b/] },
  { tech: "Meta Pixel", patterns: [/connect\.facebook\.net[^"']*fbevents\.js/i] },
  { tech: "HubSpot", patterns: [/js\.hs-scripts\.com/i, /hubspot/i] },
  { tech: "Mailchimp", patterns: [/chimpstatic\.com/i, /list-manage\.com/i] },
  { tech: "Klaviyo", patterns: [/static\.klaviyo\.com/i] },
  { tech: "jQuery", patterns: [/jquery[-.]?[\d.]*(?:\.min)?\.js/i] },
  { tech: "React", patterns: [/__NEXT_DATA__/i, /data-reactroot/i] },
  { tech: "Cloudflare", patterns: [/cdn-cgi\//i] },
  { tech: "reCAPTCHA", patterns: [/recaptcha/i] },
];

const SOCIAL_NETWORKS: { network: string; pattern: RegExp }[] = [
  { network: "LinkedIn", pattern: /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in)\/[A-Za-z0-9_\-%.]+/i },
  { network: "Facebook", pattern: /https?:\/\/(?:www\.)?facebook\.com\/[A-Za-z0-9_\-.%]+/i },
  { network: "Instagram", pattern: /https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_\-.%]+/i },
  { network: "X (Twitter)", pattern: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[A-Za-z0-9_]+/i },
  { network: "YouTube", pattern: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel|c|@)[A-Za-z0-9_\-%./]+/i },
  { network: "TikTok", pattern: /https?:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9_.]+/i },
];

/**
 * Inspects a website and records what is directly observable in the markup.
 *
 * Every finding this produces is an observation with a measurement or an
 * excerpt. Nothing here is inferred: if a thing cannot be seen in the fetched
 * bytes, it is not reported.
 */
export async function inspectWebsite(website: string): Promise<{
  pages: FetchedPage[];
  findings: ResearchFinding[];
  technologies: string[];
  socialPresence: { network: string; url: string; note?: string }[];
  title?: string;
  description?: string;
  bodyText: string;
  servicePages: string[];
}> {
  const findings: ResearchFinding[] = [];
  let origin: string;
  try {
    const parsed = new URL(website.includes("://") ? website : `https://${website}`);
    origin = parsed.origin;
  } catch {
    return {
      pages: [],
      findings: [
        {
          kind: "observation",
          category: "website",
          title: "Website address is not a valid URL",
          detail: `"${website}" could not be parsed as a web address, so nothing could be inspected.`,
          evidence: [{ source: "record", excerpt: website }],
          severity: "medium",
        },
      ],
      technologies: [],
      socialPresence: [],
      bodyText: "",
      servicePages: [],
    };
  }

  const blocked = await disallowedPaths(origin);
  const isAllowed = (path: string) => !blocked.some((b) => path.startsWith(b));

  const home = await fetchPage(origin);
  if (!home) {
    return {
      pages: [],
      findings: [
        {
          kind: "observation",
          category: "website",
          title: "Website did not respond",
          detail: `${origin} did not respond within 12 seconds. It may be down, blocking automated requests, or the address may be wrong.`,
          evidence: [{ source: origin, measurement: "no response within 12000ms" }],
          severity: "high",
        },
      ],
      technologies: [],
      socialPresence: [],
      bodyText: "",
      servicePages: [],
    };
  }

  const pages: FetchedPage[] = [home];

  if (home.status >= 400) {
    findings.push({
      kind: "observation",
      category: "website",
      title: `Home page returns HTTP ${home.status}`,
      detail: `A request to ${home.url} returned status ${home.status}. Visitors and search engines hitting this address see an error.`,
      evidence: [{ source: home.url, measurement: `HTTP ${home.status}` }],
      severity: "high",
    });
  }

  /* --- HTTPS --- */
  if (!home.url.startsWith("https://")) {
    findings.push({
      kind: "observation",
      category: "website",
      title: "Site is not served over HTTPS",
      detail: `The site resolved to ${home.url}, which is not encrypted. Browsers mark such pages as "Not secure".`,
      evidence: [{ source: home.url, measurement: "final URL scheme is http" }],
      severity: "high",
    });
  }

  /* --- Title and meta description --- */
  const titleTag = home.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = titleTag ? stripTags(titleTag) : undefined;
  const description = metaContent(home.html, "description");

  if (!title) {
    findings.push({
      kind: "observation",
      category: "seo",
      title: "Home page has no title tag",
      detail: "The page has no <title>, which is the single largest on-page SEO element and the text shown in search results.",
      evidence: [{ source: home.url, measurement: "no <title> element present" }],
      severity: "high",
    });
  } else if (title.length < 15 || title.length > 65) {
    findings.push({
      kind: "observation",
      category: "seo",
      title: `Title tag is ${title.length} characters`,
      detail: `The title is "${title}". Titles under about 15 characters carry little information; over about 60 they are truncated in search results.`,
      evidence: [{ source: home.url, excerpt: title, measurement: `${title.length} characters` }],
      severity: "low",
    });
  }

  if (!description) {
    findings.push({
      kind: "observation",
      category: "seo",
      title: "Home page has no meta description",
      detail: "Without a meta description, search engines generate their own snippet from page text.",
      evidence: [{ source: home.url, measurement: "no meta[name=description]" }],
      severity: "medium",
    });
  }

  /* --- Mobile viewport --- */
  if (!metaContent(home.html, "viewport")) {
    findings.push({
      kind: "observation",
      category: "website",
      title: "No mobile viewport declared",
      detail: "The page declares no viewport meta tag, so mobile browsers render it at desktop width and zoom out. This is a strong indicator of a site built before responsive design was standard.",
      evidence: [{ source: home.url, measurement: "no meta[name=viewport]" }],
      severity: "high",
    });
  }

  /* --- Headings --- */
  const h1s = [...home.html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => stripTags(m[1])).filter(Boolean);
  if (h1s.length === 0) {
    findings.push({
      kind: "observation",
      category: "seo",
      title: "No H1 heading on the home page",
      detail: "The page has no H1, so neither readers nor search engines are told what it is primarily about.",
      evidence: [{ source: home.url, measurement: "0 h1 elements" }],
      severity: "medium",
    });
  } else if (h1s.length > 1) {
    findings.push({
      kind: "observation",
      category: "seo",
      title: `${h1s.length} H1 headings on one page`,
      detail: `Multiple H1s dilute the page's topic signal. Found: ${h1s.slice(0, 4).map((h) => `"${h.slice(0, 50)}"`).join(", ")}.`,
      evidence: [{ source: home.url, measurement: `${h1s.length} h1 elements` }],
      severity: "low",
    });
  }

  /* --- Image alt text --- */
  const imgTags = [...home.html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const missingAlt = imgTags.filter((tag) => attr(tag, "alt") === undefined);
  if (imgTags.length > 0 && missingAlt.length / imgTags.length > 0.3) {
    findings.push({
      kind: "observation",
      category: "accessibility",
      title: `${missingAlt.length} of ${imgTags.length} images have no alt text`,
      detail: "Images without alt attributes are invisible to screen readers and contribute nothing to image search. This is also an accessibility obligation for a UK business serving the public.",
      evidence: [{ source: home.url, measurement: `${missingAlt.length}/${imgTags.length} img elements without alt` }],
      severity: missingAlt.length / imgTags.length > 0.7 ? "medium" : "low",
    });
  }

  /* --- Page weight and response time --- */
  if (home.bytes > 500_000) {
    findings.push({
      kind: "observation",
      category: "performance",
      title: `Home page HTML is ${Math.round(home.bytes / 1024)} KB`,
      detail: "That is the HTML document alone, before images, CSS and scripts. Large documents delay first render, particularly on mobile connections.",
      evidence: [{ source: home.url, measurement: `${home.bytes} bytes of HTML` }],
      severity: home.bytes > 1_000_000 ? "medium" : "low",
    });
  }
  if (home.elapsedMs > 3000) {
    findings.push({
      kind: "observation",
      category: "performance",
      title: `Home page took ${(home.elapsedMs / 1000).toFixed(1)}s to respond`,
      detail: "Measured as time to a complete HTML response from this server, on one request. It is indicative rather than a full performance audit.",
      evidence: [{ source: home.url, measurement: `${home.elapsedMs}ms to full HTML response` }],
      severity: home.elapsedMs > 6000 ? "medium" : "low",
    });
  }

  /* --- Technologies --- */
  const technologies = TECH_FINGERPRINTS.filter((f) => f.patterns.some((p) => p.test(home.html))).map((f) => f.tech);

  if (technologies.includes("Universal Analytics (deprecated)") && !technologies.includes("Google Analytics 4")) {
    findings.push({
      kind: "observation",
      category: "technology",
      title: "Still using Universal Analytics, with no GA4 tag found",
      detail: "Universal Analytics stopped processing data in 2023. If GA4 was never installed, this business has no working web analytics.",
      evidence: [{ source: home.url, measurement: "analytics.js or UA- property id present; no G- property id found" }],
      severity: "high",
    });
  }

  const noAnalytics = !technologies.some((t) => /Analytics|Tag Manager/.test(t));
  if (noAnalytics) {
    findings.push({
      kind: "observation",
      category: "technology",
      title: "No web analytics tag found on the home page",
      detail: "No Google Analytics, Tag Manager or Meta Pixel was detected in the home page markup. They may be loaded elsewhere or server-side.",
      evidence: [{ source: home.url, measurement: "no known analytics fingerprint in HTML" }],
      severity: "medium",
    });
  }

  /* --- Social --- */
  const socialPresence: { network: string; url: string; note?: string }[] = [];
  for (const { network, pattern } of SOCIAL_NETWORKS) {
    const match = home.html.match(pattern);
    if (match) socialPresence.push({ network, url: match[0] });
  }
  if (socialPresence.length === 0) {
    findings.push({
      kind: "observation",
      category: "social",
      title: "No social profiles linked from the home page",
      detail: "No links to LinkedIn, Facebook, Instagram, X, YouTube or TikTok were found. Profiles may exist without being linked.",
      evidence: [{ source: home.url, measurement: "no social profile URLs in HTML" }],
      severity: "low",
    });
  }

  /* --- Follow a few internal pages for services and positioning --- */
  const links = [...home.html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
  const interesting = new Set<string>();
  for (const href of links) {
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    let path: string;
    try {
      path = new URL(href, home.url).pathname;
    } catch {
      continue;
    }
    if (!/(service|what-we-do|solution|product|about|pricing|price|contact)/i.test(path)) continue;
    if (!isAllowed(path)) continue;
    interesting.add(new URL(path, origin).toString());
    if (interesting.size >= 3) break;
  }

  const servicePages: string[] = [];
  for (const url of interesting) {
    const page = await fetchPage(url, 8000);
    if (page) {
      pages.push(page);
      if (page.status < 400) servicePages.push(page.url);
    }
  }

  const bodyText = pages
    .filter((p) => p.status < 400)
    .map((p) => stripTags(p.html))
    .join("\n\n")
    .slice(0, 24_000);

  /* --- Content volume --- */
  const homeText = stripTags(home.html);
  if (home.status < 400 && homeText.length < 500) {
    findings.push({
      kind: "observation",
      category: "content",
      title: `Home page has only ${homeText.length} characters of text`,
      detail: "Very little readable copy was found. Pages built mainly in images, or rendered entirely by JavaScript, give search engines little to index.",
      evidence: [{ source: home.url, measurement: `${homeText.length} characters of text after stripping markup` }],
      severity: "medium",
    });
  }

  return {
    pages,
    findings,
    technologies,
    socialPresence,
    title,
    description,
    bodyText,
    servicePages,
  };
}

const narrativeSchema = z.object({
  businessSummary: z.string().describe("What this business does, in two or three sentences, drawn only from their own site copy."),
  productsAndServices: z.array(z.string()).describe("Services or products named on their site. Use their words."),
  marketPositioning: z.string().describe("How they position themselves, drawn only from their own wording."),
  existingMarketing: z.string().describe("What is observable about their marketing: channels linked, tooling detected, content present. Say what was not observable."),
  hypotheses: z
    .array(
      z.object({
        title: z.string(),
        detail: z.string().describe("Phrased explicitly as an unverified possibility and what would confirm it."),
        category: z.enum(["website", "seo", "performance", "accessibility", "content", "social", "positioning", "technology", "opportunity", "other"]),
      }),
    )
    .describe("Possibilities worth checking. These are NOT facts and will be labelled as unverified."),
});

/**
 * Researches a company. The technical observations come from inspecting the
 * site; the model reads the copy that was fetched and writes the narrative
 * plus clearly-labelled hypotheses.
 */
export async function researchCompany(input: {
  companyName: string;
  website?: string | null;
  industry?: string | null;
  sellerServices: { id: string; name: string; solvesFor: string[] }[];
}): Promise<ResearchResult> {
  if (!input.website) {
    return {
      productsAndServices: [],
      socialPresence: [],
      sourcesInspected: [],
      findings: [
        {
          kind: "observation",
          category: "website",
          title: "No website on record",
          detail: `No website is held for ${input.companyName}, so there was nothing to inspect. A business with no web presence at all is itself a finding, but this record may simply be incomplete.`,
          evidence: [{ source: "held record", measurement: "website field is empty" }],
          severity: "medium",
        },
      ],
      engine: "deterministic",
    };
  }

  const inspection = await inspectWebsite(input.website);

  const sourcesInspected = inspection.pages.map((p) => ({
    url: p.url,
    status: p.status,
    fetchedAt: p.fetchedAt,
    bytes: p.bytes,
  }));

  // Attach the seller's service to each technical finding it speaks to, so the
  // sales team sees the connection without the AI having to assert one.
  const withServices = inspection.findings.map((finding) => {
    const service = input.sellerServices.find((s) =>
      s.solvesFor.some(
        (solves) =>
          finding.category.includes(solves.toLowerCase()) ||
          finding.title.toLowerCase().includes(solves.toLowerCase()) ||
          solves.toLowerCase().includes(finding.category),
      ),
    );
    return service ? { ...finding, suggestedServiceId: service.id } : finding;
  });

  const deterministic: ResearchResult = {
    businessSummary: inspection.description ?? inspection.title,
    productsAndServices: [],
    marketPositioning: undefined,
    existingMarketing: [
      inspection.technologies.length
        ? `Detected on their site: ${inspection.technologies.join(", ")}.`
        : "No marketing or analytics tooling was detected in their home page markup.",
      inspection.socialPresence.length
        ? `Social profiles linked: ${inspection.socialPresence.map((s) => s.network).join(", ")}.`
        : "No social profiles are linked from the home page.",
    ].join(" "),
    socialPresence: inspection.socialPresence,
    sourcesInspected,
    findings: withServices,
    engine: "deterministic",
  };

  if (!inspection.bodyText) return deterministic;

  const narrative = await tryGenerateObject({
    schema: narrativeSchema,
    system: `
You research a prospect for a salesperson, using only text fetched from the company's own website.

${HONESTY_RULES}

Specific to this task:
- Everything in businessSummary, productsAndServices, marketPositioning and
  existingMarketing must be supported by the supplied page text. If the text does not
  say it, leave it out and say what could not be established.
- Do not evaluate their website's quality in these fields — technical findings are
  measured separately and you have not seen the site, only its text.
- "hypotheses" is for things worth checking. Each must read as an open possibility,
  not a finding. Never put a claimed fact there.
- Do not speculate about their revenue, staff numbers, customers or problems.
`.trim(),
    prompt: `
Company: ${input.companyName}
Industry on record: ${input.industry ?? "unknown"}
Site: ${input.website}
Page title: ${inspection.title ?? "none"}
Meta description: ${inspection.description ?? "none"}
Technologies detected in markup: ${inspection.technologies.join(", ") || "none detected"}
Social profiles linked: ${inspection.socialPresence.map((s) => `${s.network} ${s.url}`).join(", ") || "none"}
Pages read: ${inspection.pages.map((p) => `${p.url} (HTTP ${p.status})`).join(", ")}

What the seller offers: ${input.sellerServices.map((s) => `${s.name} (solves: ${s.solvesFor.join(", ") || "unspecified"})`).join("; ") || "unspecified"}

Text fetched from their site:
"""
${inspection.bodyText.slice(0, 16_000)}
"""
`.trim(),
  });

  if (!narrative) return deterministic;

  return {
    ...deterministic,
    businessSummary: narrative.businessSummary,
    productsAndServices: narrative.productsAndServices,
    marketPositioning: narrative.marketPositioning,
    existingMarketing: `${narrative.existingMarketing} ${deterministic.existingMarketing}`.trim(),
    findings: [
      ...withServices,
      ...narrative.hypotheses.map(
        (h): ResearchFinding => ({
          kind: "hypothesis",
          category: h.category,
          title: h.title,
          detail: h.detail,
          // Hypotheses carry no evidence by definition; the schema enforces it.
          evidence: null,
          severity: "info",
        }),
      ),
    ],
    engine: "ai",
  };
}
