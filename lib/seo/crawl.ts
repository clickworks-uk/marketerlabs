/**
 * The crawler and its politeness rules.
 *
 * One rule governs everything here: a finding is only ever made about a page
 * that was actually read. The DNS checker elsewhere in this product once told
 * people they had no SPF record when the lookup had failed, which would have
 * had them adding records they already had. The same mistake in a site audit
 * is "your pages have no meta descriptions" said to someone whose pages are
 * fine and whose firewall blocked us. So every fetch failure is recorded as a
 * failure, and the audit skips those pages rather than reading them as empty.
 *
 * Politeness gets the same treatment. If robots.txt cannot be read, the
 * crawler stops instead of assuming it is allowed to proceed.
 */

export interface CrawledPage {
  url: string;
  status?: number;
  fetchError?: string;
  redirectedTo?: string;
  html?: string;
  bytes?: number;
  elapsedMs?: number;
  fetchedAt: string;
}

export type CrawlOutcome =
  | "completed"
  | "unreachable"
  | "robots_blocked"
  | "robots_unreadable"
  | "partial"
  | "failed";

export interface Crawl {
  outcome: CrawlOutcome;
  outcomeDetail: string;
  pages: CrawledPage[];
  disallowedPaths: string[];
  skippedByRobots: number;
  pagesRequested: number;
}

const USER_AGENT = "MarketerLabsSeoBot/1.0 (+https://marketerlabs.app/bot)";
const MAX_BYTES = 1_500_000;
/** Between requests, so a small site is never hit like a load test. */
const POLITE_DELAY_MS = 350;

async function fetchOnce(url: string, timeoutMs: number): Promise<CrawledPage> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  const fetchedAt = new Date().toISOString();
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: controller.signal,
      cache: "no-store",
    });
    const text = (await response.text()).slice(0, MAX_BYTES);
    return {
      url,
      status: response.status,
      redirectedTo: response.url && response.url !== url ? response.url : undefined,
      html: text,
      bytes: text.length,
      elapsedMs: Date.now() - started,
      fetchedAt,
    };
  } catch (error) {
    /*
     * Recorded, not swallowed. A page that could not be fetched is a
     * different thing from a page with nothing on it, and the audit has to be
     * able to tell them apart.
     */
    return {
      url,
      fetchError:
        error instanceof Error
          ? error.name === "AbortError"
            ? `No response within ${timeoutMs}ms`
            : error.message
          : "Request failed",
      elapsedMs: Date.now() - started,
      fetchedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

interface RobotsVerdict {
  readable: boolean;
  disallowed: string[];
  blocksEverything: boolean;
  detail: string;
}

/**
 * Reads robots.txt.
 *
 * A 404 genuinely means "no restrictions" and is treated as such. A network
 * failure does not: it means we do not know what we are allowed to read, so
 * the crawler stops rather than guessing in its own favour.
 */
async function readRobots(origin: string): Promise<RobotsVerdict> {
  const robots = await fetchOnce(`${origin}/robots.txt`, 8_000);

  if (robots.fetchError) {
    return {
      readable: false,
      disallowed: [],
      blocksEverything: false,
      detail: `robots.txt could not be read (${robots.fetchError}). The crawl stopped rather than assume it was allowed to proceed.`,
    };
  }
  if (robots.status === 404 || robots.status === 410) {
    return {
      readable: true,
      disallowed: [],
      blocksEverything: false,
      detail: "No robots.txt, so nothing is disallowed.",
    };
  }
  if (!robots.status || robots.status >= 400) {
    return {
      readable: false,
      disallowed: [],
      blocksEverything: false,
      detail: `robots.txt returned ${robots.status}. The crawl stopped rather than assume it was allowed to proceed.`,
    };
  }

  const disallowed: string[] = [];
  let appliesToUs = false;
  for (const line of (robots.html ?? "").split(/\r?\n/)) {
    const withoutComment = line.split("#")[0];
    const [rawKey, ...rest] = withoutComment.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      appliesToUs = value === "*" || value.toLowerCase().includes("marketerlabs");
    } else if (key === "disallow" && appliesToUs && value) {
      disallowed.push(value);
    }
  }

  return {
    readable: true,
    disallowed,
    blocksEverything: disallowed.includes("/"),
    detail: disallowed.length
      ? `robots.txt disallows ${disallowed.length} ${disallowed.length === 1 ? "path" : "paths"}.`
      : "robots.txt allows everything.",
  };
}

export function isDisallowed(pathname: string, disallowed: string[]): boolean {
  return disallowed.some((rule) => pathname.startsWith(rule));
}

/** Absolute, same-origin, de-fragmented links found in a page. */
export function linksIn(
  html: string,
  base: string,
  origin: string,
): { internal: string[]; externalCount: number } {
  const internal = new Set<string>();
  let externalCount = 0;
  for (const match of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith("#") || /^(mailto|tel|javascript):/i.test(raw)) continue;
    let resolved: URL;
    try {
      resolved = new URL(raw, base);
    } catch {
      continue;
    }
    if (resolved.origin !== origin) {
      externalCount += 1;
      continue;
    }
    resolved.hash = "";
    internal.add(resolved.toString());
  }
  return { internal: [...internal], externalCount };
}

/**
 * Walks a site, breadth first, from its home page.
 *
 * Deliberately modest: a bounded number of pages, a pause between requests,
 * and a stop at the first sign we are not welcome.
 */
export async function crawlSite(options: {
  origin: string;
  maxPages?: number;
  timeoutMs?: number;
}): Promise<Crawl> {
  const maxPages = Math.min(options.maxPages ?? 25, 100);
  const timeoutMs = options.timeoutMs ?? 12_000;

  let origin: string;
  try {
    origin = new URL(options.origin).origin;
  } catch {
    return {
      outcome: "failed",
      outcomeDetail: `"${options.origin}" is not a valid address.`,
      pages: [],
      disallowedPaths: [],
      skippedByRobots: 0,
      pagesRequested: 0,
    };
  }

  const robots = await readRobots(origin);
  if (!robots.readable) {
    return {
      outcome: "robots_unreadable",
      outcomeDetail: robots.detail,
      pages: [],
      disallowedPaths: [],
      skippedByRobots: 0,
      pagesRequested: 0,
    };
  }
  if (robots.blocksEverything) {
    return {
      outcome: "robots_blocked",
      outcomeDetail: "robots.txt disallows everything for this crawler, so nothing was read.",
      pages: [],
      disallowedPaths: robots.disallowed,
      skippedByRobots: 0,
      pagesRequested: 0,
    };
  }

  const queue: string[] = [`${origin}/`];
  const seen = new Set(queue);
  const pages: CrawledPage[] = [];
  let skippedByRobots = 0;
  let requested = 0;

  while (queue.length && pages.length < maxPages) {
    const next = queue.shift() as string;
    if (isDisallowed(new URL(next).pathname, robots.disallowed)) {
      skippedByRobots += 1;
      continue;
    }

    if (requested > 0) await new Promise((r) => setTimeout(r, POLITE_DELAY_MS));
    requested += 1;
    const page = await fetchOnce(next, timeoutMs);
    pages.push(page);

    if (page.html && page.status && page.status < 400) {
      const { internal } = linksIn(page.html, page.redirectedTo ?? page.url, origin);
      for (const link of internal) {
        if (seen.size >= maxPages * 4) break;
        if (!seen.has(link)) {
          seen.add(link);
          queue.push(link);
        }
      }
    }
  }

  const reached = pages.filter((p) => p.status !== undefined);
  if (!reached.length) {
    const first = pages[0];
    return {
      outcome: "unreachable",
      outcomeDetail: `Nothing on ${origin} could be fetched${first?.fetchError ? ` (${first.fetchError})` : ""}. No conclusions are drawn about pages that were never read.`,
      pages,
      disallowedPaths: robots.disallowed,
      skippedByRobots,
      pagesRequested: requested,
    };
  }

  const failed = pages.length - reached.length;
  return {
    outcome: failed > 0 ? "partial" : "completed",
    outcomeDetail:
      failed > 0
        ? `${reached.length} of ${pages.length} pages were read. The ${failed} that failed are listed as unread rather than counted as having problems.`
        : `${reached.length} ${reached.length === 1 ? "page" : "pages"} read. ${robots.detail}`,
    pages,
    disallowedPaths: robots.disallowed,
    skippedByRobots,
    pagesRequested: requested,
  };
}
