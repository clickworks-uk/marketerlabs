import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { clients, companies } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { OUTCOME_LABELS, keywordDataAvailability, sites } from "@/lib/services/seo";
import { AddSite, RunCrawl } from "./seo-client";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat } from "@/components/ui";
import { formatNumber, formatRelative } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function SeoPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [siteRows, clientRows, availability] = await Promise.all([
    sites(org),
    db
      .select({ id: clients.id, name: companies.name })
      .from(clients)
      .innerJoin(companies, eq(clients.companyId, companies.id))
      .where(eq(clients.organisationId, org))
      .orderBy(companies.name),
    keywordDataAvailability(org),
  ]);

  const crawled = siteRows.filter((s) => s.lastCrawlAt);
  const critical = siteRows.reduce((t, s) => t + Number(s.openCritical ?? 0), 0);
  const unreachable = siteRows.filter(
    (s) => s.lastOutcome === "unreachable" || s.lastOutcome === "robots_unreadable",
  );

  return (
    <>
      <PageHeader
        eyebrow="SEO"
        title="Search visibility"
        description="This department does two different things, and keeps them apart. What your pages actually contain is measured here by reading them. What people search for, and where you rank, is not — that comes from a licensed provider."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Sites tracked" value={formatNumber(siteRows.length)} />
        <Stat label="Crawled" value={formatNumber(crawled.length)} />
        <Stat
          label="Critical findings"
          value={formatNumber(critical)}
          tone={critical > 0 ? "critical" : "neutral"}
          sub="From the most recent crawl of each site"
        />
        <Stat
          label="Keyword data"
          value={availability.connected ? "Connected" : "None"}
          tone={availability.connected ? "positive" : "neutral"}
          sub={availability.connected ? availability.providerName : "Volume and rank unavailable"}
        />
      </div>

      {!availability.connected ? (
        <Notice tone="info" title="No keyword data provider is connected, and that limits half of this department">
          {availability.explanation}{" "}
          <Link href="/settings/integrations" className="font-medium text-accent underline">
            Integrations
          </Link>
          . Everything on the audit side works without one, because it is measured by reading your pages.
        </Notice>
      ) : null}

      {unreachable.length ? (
        <div className={!availability.connected ? "mt-3" : ""}>
          <Notice tone="caution" title={`${unreachable.length} ${unreachable.length === 1 ? "site" : "sites"} could not be read`}>
            Nothing is concluded about them. A site the crawler could not reach is not a site without problems, and
            it is not reported as one.
          </Notice>
        </div>
      ) : null}

      <Card className="mt-4">
        <CardHeader title="Add a site" />
        <AddSite clients={clientRows} />
      </Card>

      <div className="mt-4 flex flex-col gap-4">
        {siteRows.length ? (
          siteRows.map((site) => {
            const outcome = site.lastOutcome ? OUTCOME_LABELS[site.lastOutcome] : undefined;
            return (
              <Card key={site.id}>
                <CardHeader
                  title={
                    <Link href={`/seo/${site.id}`} className="hover:text-accent hover:underline">
                      {site.label ?? site.origin}
                    </Link>
                  }
                  description={site.clientName ? `${site.origin} · ${site.clientName}` : site.origin}
                  action={
                    <Link href={`/seo/${site.id}`} className="text-[12.5px] font-medium text-accent hover:underline">
                      Audit →
                    </Link>
                  }
                />
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {outcome ? <Badge tone={outcome.tone}>{outcome.label}</Badge> : <Badge tone="neutral">Never crawled</Badge>}
                  {site.lastCrawlAt ? (
                    <span className="text-[11.5px] text-faint">{formatRelative(site.lastCrawlAt)}</span>
                  ) : null}
                  {site.lastCrawlAt ? (
                    <span className="text-[11.5px] text-muted">
                      {formatNumber(Number(site.pagesRead ?? 0))} pages read
                    </span>
                  ) : null}
                  {Number(site.openCritical ?? 0) > 0 ? (
                    <Badge tone="critical">{formatNumber(Number(site.openCritical))} critical</Badge>
                  ) : null}
                </div>
                <RunCrawl siteId={site.id} origin={site.origin} />
              </Card>
            );
          })
        ) : (
          <Empty
            title="No sites yet"
            detail="Add your own site, or a client's, and crawl it. The audit needs no third-party service: it reads the pages and reports what is actually there."
          />
        )}
      </div>
    </>
  );
}
