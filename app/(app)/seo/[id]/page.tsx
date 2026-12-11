import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { seoSites } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { OUTCOME_LABELS, SEVERITY_ORDER, coverage, latestCrawl } from "@/lib/services/seo";
import { RunCrawl } from "../seo-client";
import { RankedBars } from "@/components/revenue";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  TableWrap,
  Td,
  Th,
} from "@/components/ui";
import { formatDateTime, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const SEVERITY_TONE: Record<string, "critical" | "caution" | "info"> = {
  critical: "critical",
  warning: "caution",
  note: "info",
};

export default async function SeoSitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [site] = await db
    .select()
    .from(seoSites)
    .where(and(eq(seoSites.organisationId, org), eq(seoSites.id, id)))
    .limit(1);
  if (!site) notFound();

  const [latest, cover] = await Promise.all([latestCrawl(org, id), coverage(org, id)]);
  const outcome = latest ? OUTCOME_LABELS[latest.crawl.outcome] : undefined;
  const readNothing = latest && latest.counts.read === 0;

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link href="/seo" className="hover:underline">
              SEO
            </Link>{" "}
            / Audit
          </>
        }
        title={site.label ?? site.origin}
        description={site.origin}
        actions={outcome ? <Badge tone={outcome.tone}>{outcome.label}</Badge> : null}
      />

      {latest ? (
        <Notice
          tone={
            latest.crawl.outcome === "completed"
              ? "info"
              : latest.crawl.outcome === "partial"
                ? "caution"
                : "critical"
          }
          title={`Crawl of ${formatDateTime(latest.crawl.startedAt)}`}
        >
          {latest.crawl.outcomeDetail}
          {latest.crawl.skippedByRobots > 0 ? (
            <>
              {" "}
              {formatNumber(latest.crawl.skippedByRobots)}{" "}
              {latest.crawl.skippedByRobots === 1 ? "address was" : "addresses were"} skipped because robots.txt
              disallows them
              {latest.crawl.disallowedPaths.length ? ` (${latest.crawl.disallowedPaths.join(", ")})` : ""}.
            </>
          ) : null}
        </Notice>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Pages read" value={formatNumber(latest?.counts.read ?? 0)} />
          <Stat
            label="Not read"
            value={formatNumber(latest?.counts.unread ?? 0)}
            tone={(latest?.counts.unread ?? 0) > 0 ? "caution" : "neutral"}
            sub={(latest?.counts.unread ?? 0) > 0 ? "No conclusions drawn about these" : undefined}
          />
          <Stat
            label="Critical"
            value={formatNumber(latest?.counts.critical ?? 0)}
            tone={(latest?.counts.critical ?? 0) > 0 ? "critical" : "neutral"}
          />
          <Stat label="Worth a look" value={formatNumber(latest?.counts.warning ?? 0)} />
        </div>
        <Card>
          <RunCrawl siteId={site.id} origin={site.origin} />
        </Card>
      </div>

      {!latest ? (
        <div className="mt-4">
          <Empty
            title="Not crawled yet"
            detail="Run a crawl to read the pages and see what is actually on them. Nothing is reported until something has been read."
          />
        </div>
      ) : readNothing ? (
        <div className="mt-4">
          <Empty
            title="Nothing was read, so nothing is reported"
            detail={latest.crawl.outcomeDetail}
          />
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <Card>
            <CardHeader
              title="Findings by kind"
              description="How many pages each thing affects. Length is the count."
            />
            {latest.byKind.length ? (
              <RankedBars
                data={latest.byKind
                  .sort(
                    (a, b) =>
                      (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || b.count - a.count,
                  )
                  .map((k) => ({
                    key: k.kind,
                    label: k.title,
                    value: k.count,
                    hint: `${k.count} ${k.count === 1 ? "page" : "pages"}`,
                    caption: <Badge tone={SEVERITY_TONE[k.severity] ?? "info"}>{k.severity}</Badge>,
                  }))}
                caption="Ordered by severity first, then by how many pages are affected."
              />
            ) : (
              <p className="text-[12.5px] text-positive">
                Nothing found on the {formatNumber(latest.counts.read)} pages that were read.
              </p>
            )}
          </Card>

          <Card>
            <CardHeader
              title={`Pages · ${formatNumber(latest.pages.length)}`}
              description="Each finding shows the observation behind it."
            />
            <TableWrap>
              <thead>
                <tr>
                  <Th>Page</Th>
                  <Th align="right">Status</Th>
                  <Th align="right">Words</Th>
                  <Th>Findings</Th>
                </tr>
              </thead>
              <tbody>
                {latest.pages.map((page) => {
                  const issues = (latest.issuesByPage.get(page.id) ?? []).sort(
                    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9),
                  );
                  const unread = page.status === null;
                  return (
                    <tr key={page.id} className="border-t border-line align-top">
                      <Td>
                        <a
                          href={page.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="break-all text-[12.5px] font-medium hover:text-accent hover:underline"
                        >
                          {page.url.replace(site.origin, "") || "/"}
                        </a>
                        {page.title ? (
                          <p className="mt-0.5 max-w-[42ch] text-[11.5px] leading-snug text-muted">{page.title}</p>
                        ) : null}
                        {page.redirectedTo ? (
                          <p className="mt-0.5 text-[11px] text-faint">→ {page.redirectedTo}</p>
                        ) : null}
                      </Td>
                      <Td align="right">
                        {unread ? (
                          <Badge tone="neutral" title={page.fetchError ?? "No response"}>
                            not read
                          </Badge>
                        ) : (
                          <span
                            className={`tnum text-[13px] ${page.status && page.status >= 400 ? "font-semibold text-critical" : ""}`}
                          >
                            {page.status}
                          </span>
                        )}
                      </Td>
                      <Td align="right">
                        <span className="tnum text-[13px]">
                          {page.wordCount === null ? "—" : formatNumber(page.wordCount)}
                        </span>
                      </Td>
                      <Td>
                        {issues.length ? (
                          <ul className="flex flex-col gap-1.5">
                            {issues.map((issue) => (
                              <li
                                key={issue.id}
                                className="relative overflow-hidden rounded-card border border-line bg-sunken px-2 py-1.5"
                              >
                                <Stripe tone={SEVERITY_TONE[issue.severity] ?? "info"} />
                                <p className="pl-1 text-[12px] font-medium">{issue.title}</p>
                                <p className="mt-0.5 max-w-[48ch] pl-1 text-[11px] leading-snug text-muted">
                                  {issue.detail}
                                </p>
                                {issue.measured ? (
                                  <p className="mt-0.5 pl-1 font-mono text-[10.5px] text-faint">{issue.measured}</p>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-[12px] text-positive">Nothing found</span>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </Card>
        </div>
      )}

      {cover.hasCrawl ? (
        <Card className="mt-4">
          <CardHeader
            title="Coverage"
            description="Counted from the crawl and from the terms you track. Nothing here depends on a data provider."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">
                Terms with no page chosen · {formatNumber(cover.termsWithoutATarget.length)}
              </p>
              {cover.termsWithoutATarget.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {cover.termsWithoutATarget.slice(0, 20).map((k) => (
                    <li key={k.id}>
                      <Badge tone="caution">{k.term}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12px] text-faint">Every tracked term has a page.</p>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">
                Pages no tracked term points at · {formatNumber(cover.pagesWithoutATerm.length)}
              </p>
              {cover.pagesWithoutATerm.length ? (
                <ul className="flex flex-col gap-0.5">
                  {cover.pagesWithoutATerm.slice(0, 12).map((p) => (
                    <li key={p.id} className="break-all text-[11.5px] text-muted">
                      {p.url.replace(site.origin, "") || "/"}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12px] text-faint">Every page read is targeted by a term.</p>
              )}
            </div>
          </div>
          <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
            This is a comparison of two lists you own, not a judgement about what you should rank for. Deciding
            that needs search volume, which needs a provider.
          </p>
        </Card>
      ) : null}
    </>
  );
}
