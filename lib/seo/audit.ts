import type { CrawledPage } from "./crawl";

/**
 * On-page analysis.
 *
 * Every rule here runs against HTML that was actually returned. A page that
 * failed to fetch produces exactly one finding — that it could not be read —
 * and never appears in the counts for missing titles, thin content or
 * anything else it was not observed to lack.
 *
 * Thresholds are stated rather than hidden. "Title is 78 characters, which is
 * usually truncated in results around 60" is a fact and a convention, and the
 * reader can disagree with the convention. "Title too long" is an instruction
 * with no working shown.
 */

export interface PageFacts {
  url: string;
  status?: number;
  fetchError?: string;
  redirectedTo?: string;
  title?: string;
  titleLength?: number;
  metaDescription?: string;
  metaDescriptionLength?: number;
  h1s: string[];
  canonical?: string;
  robotsMeta?: string;
  wordCount?: number;
  imageCount?: number;
  imagesWithoutAlt?: number;
  internalLinks?: number;
  externalLinks?: number;
  bytes?: number;
  elapsedMs?: number;
  /** False when nothing was read, so no on-page rule may run. */
  wasRead: boolean;
}

export interface Finding {
  kind: string;
  severity: "critical" | "warning" | "note";
  title: string;
  detail: string;
  /** The observation behind it, so the reader can check the reasoning. */
  measured?: string;
}

/* Conventions, named so they can be argued with rather than obeyed. */
export const TITLE_TRUNCATES_AROUND = 60;
export const DESCRIPTION_TRUNCATES_AROUND = 160;
export const THIN_CONTENT_UNDER = 250;

function textBetween(html: string, tag: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi"))) {
    const text = stripTags(m[1]);
    if (text) out.push(text);
  }
  return out;
}

export function stripTags(html: string): string {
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

function metaContent(html: string, nameOrProperty: string): string | undefined {
  const pattern = new RegExp(
    `<meta[^>]*(?:name|property)\\s*=\\s*["']${nameOrProperty}["'][^>]*>`,
    "i",
  );
  const tag = html.match(pattern)?.[0];
  if (!tag) return undefined;
  return tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1]?.trim() || undefined;
}

/** Turns a fetched page into facts. Nothing is inferred about an unread page. */
export function readPage(page: CrawledPage, origin: string): PageFacts {
  const wasRead = page.status !== undefined && page.html !== undefined;
  if (!wasRead) {
    return { url: page.url, status: page.status, fetchError: page.fetchError, h1s: [], wasRead: false };
  }

  const html = page.html as string;
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const cleanTitle = title ? stripTags(title) : undefined;
  const description = metaContent(html, "description");
  const canonical = html
    .match(/<link[^>]*rel\s*=\s*["']canonical["'][^>]*>/i)?.[0]
    ?.match(/href\s*=\s*["']([^"']*)["']/i)?.[1];

  const images = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const withoutAlt = images.filter((img) => !/\balt\s*=\s*["'][^"']+["']/i.test(img)).length;

  let internal = 0;
  let external = 0;
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)) {
    const raw = m[1].trim();
    if (!raw || raw.startsWith("#") || /^(mailto|tel|javascript):/i.test(raw)) continue;
    try {
      const resolved = new URL(raw, page.redirectedTo ?? page.url);
      if (resolved.origin === origin) internal += 1;
      else external += 1;
    } catch {
      /* An unparseable href is not a link to anywhere. */
    }
  }

  const body = stripTags(html);

  return {
    url: page.url,
    status: page.status,
    redirectedTo: page.redirectedTo,
    title: cleanTitle,
    titleLength: cleanTitle?.length,
    metaDescription: description,
    metaDescriptionLength: description?.length,
    h1s: textBetween(html, "h1"),
    canonical,
    robotsMeta: metaContent(html, "robots"),
    wordCount: body ? body.split(/\s+/).filter(Boolean).length : 0,
    imageCount: images.length,
    imagesWithoutAlt: withoutAlt,
    internalLinks: internal,
    externalLinks: external,
    bytes: page.bytes,
    elapsedMs: page.elapsedMs,
    wasRead: true,
  };
}

/**
 * Findings for one page.
 *
 * An unread page yields one finding and stops. Running the title rule against
 * a page we never saw would produce "missing title" for a page whose title is
 * perfectly fine.
 */
export function auditPage(facts: PageFacts): Finding[] {
  if (!facts.wasRead) {
    return [
      {
        kind: "not_read",
        severity: "note",
        title: "This page could not be read",
        detail:
          "No conclusions are drawn about it. It is listed so you can see the crawl did not simply ignore it.",
        measured: facts.fetchError ?? (facts.status ? `Responded ${facts.status}` : "No response"),
      },
    ];
  }

  const findings: Finding[] = [];
  const status = facts.status ?? 0;

  if (status >= 500) {
    findings.push({
      kind: "server_error",
      severity: "critical",
      title: "The server returned an error",
      detail: "Search engines that meet this repeatedly will drop the page.",
      measured: `HTTP ${status}`,
    });
    return findings;
  }
  if (status >= 400) {
    findings.push({
      kind: "not_found",
      severity: "critical",
      title: "This page is linked but does not exist",
      detail: "Something on the site links here. Either fix the link or restore the page.",
      measured: `HTTP ${status}`,
    });
    return findings;
  }

  if (!facts.title) {
    findings.push({
      kind: "title_missing",
      severity: "critical",
      title: "No title",
      detail: "The title is what appears as the clickable line in results.",
      measured: "No <title> element in the HTML returned",
    });
  } else if ((facts.titleLength ?? 0) > TITLE_TRUNCATES_AROUND) {
    findings.push({
      kind: "title_long",
      severity: "note",
      title: "Title is likely to be cut off",
      detail: `Results usually truncate around ${TITLE_TRUNCATES_AROUND} characters. This is a convention, not a rule, and a longer title is not penalised.`,
      measured: `${facts.titleLength} characters`,
    });
  }

  if (!facts.metaDescription) {
    findings.push({
      kind: "description_missing",
      severity: "warning",
      title: "No meta description",
      detail:
        "Search engines will write one from the page. That is allowed, but you lose the chance to write the line people read before deciding to click.",
      measured: "No description meta tag in the HTML returned",
    });
  } else if ((facts.metaDescriptionLength ?? 0) > DESCRIPTION_TRUNCATES_AROUND) {
    findings.push({
      kind: "description_long",
      severity: "note",
      title: "Description is likely to be cut off",
      detail: `Usually truncated around ${DESCRIPTION_TRUNCATES_AROUND} characters.`,
      measured: `${facts.metaDescriptionLength} characters`,
    });
  }

  if (facts.h1s.length === 0) {
    findings.push({
      kind: "h1_missing",
      severity: "warning",
      title: "No h1",
      detail: "The page has no top-level heading, so its subject is not stated in its structure.",
      measured: "0 h1 elements",
    });
  } else if (facts.h1s.length > 1) {
    findings.push({
      kind: "h1_multiple",
      severity: "note",
      title: "More than one h1",
      detail: "Not an error in current HTML, but it usually means the heading levels drifted.",
      measured: `${facts.h1s.length} h1 elements: ${facts.h1s.slice(0, 3).map((h) => `"${h}"`).join(", ")}`,
    });
  }

  if ((facts.wordCount ?? 0) < THIN_CONTENT_UNDER && status === 200) {
    findings.push({
      kind: "thin_content",
      severity: "note",
      title: "Very little text",
      detail: `Under ${THIN_CONTENT_UNDER} words. That is fine for a contact page and a problem for a page meant to rank, so this is a note rather than a fault.`,
      measured: `${facts.wordCount} words`,
    });
  }

  if ((facts.imagesWithoutAlt ?? 0) > 0) {
    findings.push({
      kind: "images_without_alt",
      severity: "warning",
      title: "Images with no alt text",
      detail: "Alt text is what a screen reader announces. It is an accessibility requirement before it is an SEO one.",
      measured: `${facts.imagesWithoutAlt} of ${facts.imageCount} images`,
    });
  }

  if (facts.robotsMeta && /noindex/i.test(facts.robotsMeta)) {
    findings.push({
      kind: "noindex",
      severity: "critical",
      title: "This page asks not to be indexed",
      detail: "Deliberate on a thank-you page, and a serious problem anywhere else.",
      measured: `robots meta: "${facts.robotsMeta}"`,
    });
  }

  if (!facts.canonical) {
    findings.push({
      kind: "canonical_missing",
      severity: "note",
      title: "No canonical link",
      detail: "Without one, the same page reachable at two addresses can compete with itself.",
      measured: "No rel=canonical in the HTML returned",
    });
  }

  if (facts.redirectedTo) {
    findings.push({
      kind: "redirected",
      severity: "note",
      title: "This address redirects",
      detail: "Fine in itself. Worth checking the links that point at the old address.",
      measured: `${facts.url} → ${facts.redirectedTo}`,
    });
  }

  return findings;
}

export interface AuditSummary {
  pagesRead: number;
  pagesUnread: number;
  critical: number;
  warning: number;
  note: number;
  /** Findings grouped by kind, commonest first. */
  byKind: { kind: string; title: string; severity: Finding["severity"]; count: number }[];
}

export function summarise(pages: { facts: PageFacts; findings: Finding[] }[]): AuditSummary {
  const byKind = new Map<string, { kind: string; title: string; severity: Finding["severity"]; count: number }>();
  let critical = 0;
  let warning = 0;
  let note = 0;

  for (const { findings } of pages) {
    for (const f of findings) {
      if (f.severity === "critical") critical += 1;
      else if (f.severity === "warning") warning += 1;
      else note += 1;
      const entry = byKind.get(f.kind) ?? { kind: f.kind, title: f.title, severity: f.severity, count: 0 };
      entry.count += 1;
      byKind.set(f.kind, entry);
    }
  }

  return {
    pagesRead: pages.filter((p) => p.facts.wasRead).length,
    pagesUnread: pages.filter((p) => !p.facts.wasRead).length,
    critical,
    warning,
    note,
    byKind: [...byKind.values()].sort((a, b) => b.count - a.count),
  };
}
