import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  clients,
  companies,
  contentPieces,
  providerConnections,
  seoCrawls,
  seoIssues,
  seoKeywords,
  seoPages,
  seoSites,
} from "@/lib/db/schema";
import { crawlSite } from "@/lib/seo/crawl";
import { auditPage, readPage, summarise, type Finding, type PageFacts } from "@/lib/seo/audit";
import { SUPPORTED_KEYWORD_PROVIDERS, noProviderExplanation } from "@/lib/seo/providers";

/**
 * SEO Intelligence.
 *
 * The department divides into what this platform can measure by fetching
 * pages, and what it cannot measure at all without a licensed provider. The
 * service keeps those apart everywhere, so a screen can never quietly present
 * the second as though it were the first.
 */

/* -------------------------------------------------------------------------- */
/*  Providers                                                                 */
/* -------------------------------------------------------------------------- */

export interface KeywordDataAvailability {
  connected: boolean;
  providerName?: string;
  /** Written for the user, not for a log. */
  explanation: string;
  supported: string[];
}

/**
 * Whether keyword figures can be obtained at all.
 *
 * Checked in one place so every screen gives the same answer in the same
 * words, rather than each inventing its own empty state.
 */
export async function keywordDataAvailability(organisationId: string): Promise<KeywordDataAvailability> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.organisationId, organisationId),
        eq(providerConnections.category, "seo"),
        eq(providerConnections.status, "connected"),
      ),
    );

  const usable = rows.find((r) => SUPPORTED_KEYWORD_PROVIDERS.includes(r.provider));
  if (usable) {
    return {
      connected: true,
      providerName: usable.provider,
      explanation: `Figures come from ${usable.provider}.`,
      supported: SUPPORTED_KEYWORD_PROVIDERS,
    };
  }

  return {
    connected: false,
    explanation: noProviderExplanation("Search volume, difficulty and ranking data"),
    supported: SUPPORTED_KEYWORD_PROVIDERS,
  };
}

/* -------------------------------------------------------------------------- */
/*  Crawling                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Crawls a site and stores what was found, including what was not.
 *
 * The crawl row is written whatever happens. A crawl that reached nothing is
 * a recorded fact with a reason, not a silent no-op that leaves yesterday's
 * results on screen looking current.
 */
export async function runCrawl(options: {
  organisationId: string;
  siteId: string;
  userId?: string;
  maxPages?: number;
}): Promise<{ crawlId: string; outcome: string; outcomeDetail: string; read: number; unread: number; critical: number }> {
  const db = await getDb();

  const [site] = await db
    .select()
    .from(seoSites)
    .where(and(eq(seoSites.organisationId, options.organisationId), eq(seoSites.id, options.siteId)))
    .limit(1);
  if (!site) throw new Error("No such site.");

  const result = await crawlSite({ origin: site.origin, maxPages: options.maxPages });

  const [crawl] = await db
    .insert(seoCrawls)
    .values({
      organisationId: options.organisationId,
      siteId: site.id,
      outcome: result.outcome,
      outcomeDetail: result.outcomeDetail,
      pagesFetched: result.pages.filter((p) => p.status !== undefined).length,
      pagesRequested: result.pagesRequested,
      disallowedPaths: result.disallowedPaths,
      skippedByRobots: result.skippedByRobots,
      finishedAt: new Date(),
      runByUserId: options.userId,
    })
    .returning({ id: seoCrawls.id });

  /* Published content, so a page can be tied back to the piece that is on it. */
  const published = await db
    .select({ id: contentPieces.id, url: contentPieces.publishedUrl })
    .from(contentPieces)
    .where(
      and(eq(contentPieces.organisationId, options.organisationId), eq(contentPieces.state, "published")),
    );
  const pieceByUrl = new Map(published.filter((p) => p.url).map((p) => [p.url as string, p.id]));

  const audited: { facts: PageFacts; findings: Finding[] }[] = [];

  for (const page of result.pages) {
    const facts = readPage(page, site.origin);
    const findings = auditPage(facts);
    audited.push({ facts, findings });

    const [stored] = await db
      .insert(seoPages)
      .values({
        organisationId: options.organisationId,
        crawlId: crawl.id,
        siteId: site.id,
        url: facts.url,
        status: facts.status ?? null,
        fetchError: facts.fetchError ?? null,
        redirectedTo: facts.redirectedTo ?? null,
        title: facts.title ?? null,
        titleLength: facts.titleLength ?? null,
        metaDescription: facts.metaDescription ?? null,
        metaDescriptionLength: facts.metaDescriptionLength ?? null,
        h1s: facts.h1s,
        canonical: facts.canonical ?? null,
        robotsMeta: facts.robotsMeta ?? null,
        wordCount: facts.wordCount ?? null,
        imageCount: facts.imageCount ?? null,
        imagesWithoutAlt: facts.imagesWithoutAlt ?? null,
        internalLinks: facts.internalLinks ?? null,
        externalLinks: facts.externalLinks ?? null,
        bytes: facts.bytes ?? null,
        elapsedMs: facts.elapsedMs ?? null,
        contentPieceId: pieceByUrl.get(facts.url) ?? pieceByUrl.get(facts.redirectedTo ?? "") ?? null,
      })
      .returning({ id: seoPages.id });

    if (findings.length) {
      await db.insert(seoIssues).values(
        findings.map((f) => ({
          organisationId: options.organisationId,
          crawlId: crawl.id,
          pageId: stored.id,
          kind: f.kind,
          severity: f.severity,
          title: f.title,
          detail: f.detail,
          measured: f.measured ?? null,
        })),
      );
    }
  }

  const summary = summarise(audited);
  return {
    crawlId: crawl.id,
    outcome: result.outcome,
    outcomeDetail: result.outcomeDetail,
    read: summary.pagesRead,
    unread: summary.pagesUnread,
    critical: summary.critical,
  };
}

/* -------------------------------------------------------------------------- */
/*  Reading                                                                   */
/* -------------------------------------------------------------------------- */

export async function sites(organisationId: string) {
  const db = await getDb();
  return db
    .select({
      id: seoSites.id,
      origin: seoSites.origin,
      label: seoSites.label,
      clientId: seoSites.clientId,
      clientName: companies.name,
      lastCrawlAt: sql<Date | null>`(
        select max(started_at) from seo_crawls c where c.site_id = seo_sites.id
      )`,
      lastOutcome: sql<string | null>`(
        select c.outcome from seo_crawls c where c.site_id = seo_sites.id
        order by c.started_at desc limit 1
      )`,
      openCritical: sql<number>`(
        select count(*)::int from seo_issues i
        where i.crawl_id = (
          select c.id from seo_crawls c where c.site_id = seo_sites.id
          order by c.started_at desc limit 1
        ) and i.severity = 'critical'
      )`,
      pagesRead: sql<number>`(
        select coalesce(c.pages_fetched, 0) from seo_crawls c where c.site_id = seo_sites.id
        order by c.started_at desc limit 1
      )`,
    })
    .from(seoSites)
    .leftJoin(clients, eq(seoSites.clientId, clients.id))
    .leftJoin(companies, eq(clients.companyId, companies.id))
    .where(eq(seoSites.organisationId, organisationId))
    .orderBy(desc(seoSites.isPrimary), asc(seoSites.origin));
}

export async function latestCrawl(organisationId: string, siteId: string) {
  const db = await getDb();
  const [crawl] = await db
    .select()
    .from(seoCrawls)
    .where(and(eq(seoCrawls.organisationId, organisationId), eq(seoCrawls.siteId, siteId)))
    .orderBy(desc(seoCrawls.startedAt))
    .limit(1);
  if (!crawl) return undefined;

  const [pages, issues] = await Promise.all([
    db.select().from(seoPages).where(eq(seoPages.crawlId, crawl.id)).orderBy(asc(seoPages.url)),
    db.select().from(seoIssues).where(eq(seoIssues.crawlId, crawl.id)),
  ]);

  const issuesByPage = new Map<string, typeof issues>();
  for (const issue of issues) {
    if (!issue.pageId) continue;
    const list = issuesByPage.get(issue.pageId) ?? [];
    list.push(issue);
    issuesByPage.set(issue.pageId, list);
  }

  const byKind = new Map<string, { kind: string; title: string; severity: string; count: number }>();
  for (const issue of issues) {
    const entry = byKind.get(issue.kind) ?? {
      kind: issue.kind,
      title: issue.title,
      severity: issue.severity,
      count: 0,
    };
    entry.count += 1;
    byKind.set(issue.kind, entry);
  }

  return {
    crawl,
    pages,
    issues,
    issuesByPage,
    byKind: [...byKind.values()].sort((a, b) => b.count - a.count),
    counts: {
      read: pages.filter((p) => p.status !== null).length,
      unread: pages.filter((p) => p.status === null).length,
      critical: issues.filter((i) => i.severity === "critical").length,
      warning: issues.filter((i) => i.severity === "warning").length,
      note: issues.filter((i) => i.severity === "note").length,
    },
  };
}

export interface KeywordRow {
  id: string;
  term: string;
  market: string;
  intent: string;
  targetUrl: string | null;
  searchVolume: number | null;
  difficulty: number | null;
  volumeSource: string | null;
  volumeRetrievedAt: Date | null;
  latestPosition: number | null;
  latestCheckedOn: Date | null;
  rankingProvider: string | null;
  /** True when the term is tracked but nothing is known about it beyond the term. */
  unmeasured: boolean;
}

/**
 * Tracked terms with whatever is actually known about them.
 *
 * Sorted by volume where volume exists, then alphabetically. Terms with no
 * volume are not sorted last as though they were the least important: they
 * are in their own group, because an unknown volume is not a low one.
 */
export async function keywords(organisationId: string): Promise<{
  withData: KeywordRow[];
  withoutData: KeywordRow[];
}> {
  const db = await getDb();
  const rows = await db
    .select({
      id: seoKeywords.id,
      term: seoKeywords.term,
      market: seoKeywords.market,
      intent: seoKeywords.intent,
      targetUrl: seoKeywords.targetUrl,
      searchVolume: seoKeywords.searchVolume,
      difficulty: seoKeywords.difficulty,
      volumeSource: seoKeywords.volumeSource,
      volumeRetrievedAt: seoKeywords.volumeRetrievedAt,
      latestPosition: sql<number | null>`(
        select r.position from seo_rankings r
        where r.keyword_id = seo_keywords.id
        order by r.checked_on desc limit 1
      )`,
      latestCheckedOn: sql<Date | null>`(
        select r.checked_on from seo_rankings r
        where r.keyword_id = seo_keywords.id
        order by r.checked_on desc limit 1
      )`,
      rankingProvider: sql<string | null>`(
        select r.provider from seo_rankings r
        where r.keyword_id = seo_keywords.id
        order by r.checked_on desc limit 1
      )`,
    })
    .from(seoKeywords)
    .where(and(eq(seoKeywords.organisationId, organisationId), eq(seoKeywords.isActive, "true")))
    .orderBy(asc(seoKeywords.term));

  const mapped: KeywordRow[] = rows.map((r) => ({
    ...r,
    unmeasured: r.searchVolume === null && r.latestPosition === null,
  }));

  return {
    withData: mapped
      .filter((r) => !r.unmeasured)
      .sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0)),
    withoutData: mapped.filter((r) => r.unmeasured),
  };
}

/**
 * Pages that rank for nothing you track, and terms with no page.
 *
 * Both sides are counted from records rather than guessed at, and the second
 * is only meaningful at all because the terms are yours.
 */
export async function coverage(organisationId: string, siteId: string) {
  const db = await getDb();
  const latest = await latestCrawl(organisationId, siteId);
  const tracked = await db
    .select({ id: seoKeywords.id, term: seoKeywords.term, targetUrl: seoKeywords.targetUrl })
    .from(seoKeywords)
    .where(and(eq(seoKeywords.organisationId, organisationId), eq(seoKeywords.isActive, "true")));

  const targeted = new Set(tracked.map((k) => k.targetUrl).filter(Boolean) as string[]);
  const readPages = (latest?.pages ?? []).filter((p) => p.status !== null && p.status < 400);

  return {
    termsWithoutATarget: tracked.filter((k) => !k.targetUrl),
    pagesWithoutATerm: readPages.filter((p) => !targeted.has(p.url)),
    pagesRead: readPages.length,
    hasCrawl: Boolean(latest),
  };
}

export const SEVERITY_ORDER: Record<string, number> = { critical: 0, warning: 1, note: 2 };

export const OUTCOME_LABELS: Record<string, { label: string; tone: "positive" | "caution" | "critical" | "neutral" }> = {
  completed: { label: "Completed", tone: "positive" },
  partial: { label: "Partly read", tone: "caution" },
  unreachable: { label: "Site unreachable", tone: "critical" },
  robots_blocked: { label: "Blocked by robots.txt", tone: "neutral" },
  robots_unreadable: { label: "robots.txt unreadable", tone: "caution" },
  failed: { label: "Failed", tone: "critical" },
};
