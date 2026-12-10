import Link from "next/link";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, leadScores } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { companyHasResearch, contactCountForCompany } from "@/lib/db/subqueries";
import { scoreAllAction } from "@/app/actions";
import {
  Badge,
  Card,
  Empty,
  LinkButton,
  Meter,
  PageHeader,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { formatNumber, formatRevenueBand, humanise } from "@/lib/format";

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; fit?: string }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const db = await getDb();

  const where = [eq(companies.organisationId, session.organisationId)];
  if (params.q) {
    const term = `%${params.q}%`;
    const match = or(
      ilike(companies.name, term),
      ilike(companies.domain, term),
      ilike(companies.industry, term),
      ilike(companies.city, term),
    );
    if (match) where.push(match);
  }
  if (params.fit) where.push(eq(leadScores.qualification, params.fit as "ideal_fit"));

  const rows = await db
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      website: companies.website,
      industry: companies.industry,
      city: companies.city,
      region: companies.region,
      employeeCount: companies.employeeCount,
      revenueMin: companies.revenueMin,
      revenueMax: companies.revenueMax,
      technologies: companies.technologies,
      enrichmentStatus: companies.enrichmentStatus,
      sourceProvider: companies.sourceProvider,
      isCustomer: companies.isCustomer,
      score: leadScores.score,
      qualification: leadScores.qualification,
      scoreConfidence: leadScores.confidence,
      scoreEngine: leadScores.engine,
      recommendedOffer: leadScores.recommendedOffer,
      contactCount: contactCountForCompany(),
      researched: companyHasResearch(),
    })
    .from(companies)
    .leftJoin(leadScores, eq(leadScores.companyId, companies.id))
    .where(and(...where))
    .orderBy(desc(sql`coalesce(${leadScores.score}, -1)`), companies.name)
    .limit(300);

  const unscored = rows.filter((r) => r.score === null).length;

  return (
    <>
      <PageHeader
        eyebrow="Lead generation"
        title="Company Database"
        description="Every company this organisation holds, with its score, where its data came from and whether it has been researched."
        actions={
          <>
            <form action={scoreAllAction}>
              <button type="submit" className={buttonClass()}>
                Score all{unscored ? ` (${unscored} unscored)` : ""}
              </button>
            </form>
            <LinkButton href="/lead-finder" variant="primary">
              Find more
            </LinkButton>
          </>
        }
      />

      <Card padded={false} className="p-4">
        <form className="mb-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="q" className="mb-1 block text-[12px] font-semibold text-muted">
              Search
            </label>
            <input
              id="q"
              name="q"
              defaultValue={params.q ?? ""}
              className={inputClass}
              placeholder="Name, domain, industry or town"
            />
          </div>
          <div>
            <label htmlFor="fit" className="mb-1 block text-[12px] font-semibold text-muted">
              Qualification
            </label>
            <select id="fit" name="fit" defaultValue={params.fit ?? ""} className={`${inputClass} pr-7`}>
              <option value="">Any</option>
              {["ideal_fit", "strong_fit", "possible_fit", "weak_fit", "not_a_fit", "insufficient_data"].map((q) => (
                <option key={q} value={q}>
                  {humanise(q)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonClass()}>
            Apply
          </button>
          {(params.q || params.fit) && (
            <Link href="/companies" className={buttonClass("ghost")}>
              Clear
            </Link>
          )}
        </form>

        {!rows.length ? (
          <Empty
            title="No companies match"
            detail="Use Lead Finder to discover prospects, or upload a CSV under Enrichment to bring your own list in."
            action={<LinkButton href="/lead-finder" variant="primary">Open Lead Finder</LinkButton>}
          />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th align="right">Score</Th>
                <Th>Recommended offer</Th>
                <Th align="right">Size</Th>
                <Th align="right">Revenue</Th>
                <Th align="right">Contacts</Th>
                <Th>Data source</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="align-top">
                  <Td>
                    <Link href={`/companies/${row.id}`} className="font-medium hover:text-accent hover:underline">
                      {row.name}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {row.industry ? <Badge tone="neutral">{row.industry}</Badge> : null}
                      {row.isCustomer ? <Badge tone="accent">Customer</Badge> : null}
                      {row.researched ? <Badge tone="positive">Researched</Badge> : null}
                      <Badge
                        tone={
                          row.enrichmentStatus === "enriched"
                            ? "positive"
                            : row.enrichmentStatus === "partially_enriched"
                              ? "caution"
                              : "neutral"
                        }
                      >
                        {humanise(row.enrichmentStatus)}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-faint">
                      {[row.city, row.region].filter(Boolean).join(", ") || "location unknown"}
                    </div>
                  </Td>
                  <Td align="right" className="min-w-[120px]">
                    {row.score === null ? (
                      <span className="text-[12px] text-faint">not scored</span>
                    ) : (
                      <div className="flex flex-col items-end gap-1">
                        <Meter value={row.score} label={`${row.name} score`} />
                        <span className="text-[11px] text-faint">
                          {humanise(row.qualification)} · {Math.round((row.scoreConfidence ?? 0) * 100)}% confidence
                        </span>
                      </div>
                    )}
                  </Td>
                  <Td className="max-w-[180px] text-[12px]">
                    {row.recommendedOffer ?? <span className="text-faint">—</span>}
                  </Td>
                  <Td align="right" className="tnum">
                    {row.employeeCount ?? <span className="text-faint">—</span>}
                  </Td>
                  <Td align="right" className="tnum whitespace-nowrap text-[12px]">
                    {formatRevenueBand(row.revenueMin, row.revenueMax)}
                  </Td>
                  <Td align="right" className="tnum">
                    {formatNumber(row.contactCount)}
                  </Td>
                  <Td>
                    <Badge tone={row.sourceProvider === "sample_dataset" ? "caution" : "neutral"}>
                      {row.sourceProvider ?? "unknown"}
                    </Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </>
  );
}
