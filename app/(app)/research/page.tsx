import Link from "next/link";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, researchFindings, researchProfiles } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { researchCompanyAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  EngineBadge,
  LinkButton,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  buttonClass,
} from "@/components/ui";
import { formatDate, formatNumber, humanise } from "@/lib/format";

export default async function ResearchPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [profiles, unresearched, findingCounts] = await Promise.all([
    db
      .select({
        id: researchProfiles.id,
        companyId: researchProfiles.companyId,
        companyName: companies.name,
        website: companies.website,
        status: researchProfiles.status,
        engine: researchProfiles.engine,
        businessSummary: researchProfiles.businessSummary,
        researchedAt: researchProfiles.researchedAt,
        sources: researchProfiles.sourcesInspected,
        error: researchProfiles.error,
      })
      .from(researchProfiles)
      .innerJoin(companies, eq(researchProfiles.companyId, companies.id))
      .where(eq(researchProfiles.organisationId, org))
      .orderBy(desc(researchProfiles.createdAt))
      .limit(50),
    db
      .select({ id: companies.id, name: companies.name, website: companies.website })
      .from(companies)
      .where(
        and(
          eq(companies.organisationId, org),
          isNotNull(companies.website),
          sql`not exists (select 1 from research_profiles rp where rp.company_id = ${companies.id})`,
        ),
      )
      .limit(12),
    db
      .select({
        profileId: researchFindings.profileId,
        kind: researchFindings.kind,
        severity: researchFindings.severity,
        total: sql<number>`count(*)::int`,
      })
      .from(researchFindings)
      .groupBy(researchFindings.profileId, researchFindings.kind, researchFindings.severity),
  ]);

  const countsFor = (profileId: string) => {
    const rows = findingCounts.filter((f) => f.profileId === profileId);
    return {
      observations: rows.filter((r) => r.kind === "observation").reduce((s, r) => s + r.total, 0),
      hypotheses: rows.filter((r) => r.kind === "hypothesis").reduce((s, r) => s + r.total, 0),
      serious: rows
        .filter((r) => r.kind === "observation" && (r.severity === "high" || r.severity === "medium"))
        .reduce((s, r) => s + r.total, 0),
    };
  };

  const totalObservations = findingCounts.filter((f) => f.kind === "observation").reduce((s, r) => s + r.total, 0);
  const totalHypotheses = findingCounts.filter((f) => f.kind === "hypothesis").reduce((s, r) => s + r.total, 0);

  return (
    <>
      <PageHeader
        eyebrow="Lead generation"
        title="AI Research"
        description="Fetches a prospect's public website, measures what is actually there, and records each finding with its evidence. Anything the model proposes without evidence is stored separately and labelled as a hypothesis."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Companies researched" value={formatNumber(profiles.filter((p) => p.status === "completed").length)} />
        <Stat label="Evidenced observations" value={formatNumber(totalObservations)} tone="positive" sub="each tied to a fetched page" />
        <Stat label="Labelled hypotheses" value={formatNumber(totalHypotheses)} sub="unverified, never stated as fact" />
        <Stat label="Awaiting research" value={formatNumber(unresearched.length)} tone={unresearched.length ? "caution" : "neutral"} />
      </div>

      <Notice tone="info" title="What research will and will not do">
        Only publicly accessible pages are read, and <code className="font-mono text-[12px]">robots.txt</code> is
        honoured. Nothing behind a login is touched. Findings describe what was measured on the page — a missing
        viewport tag, a deprecated analytics script, images without alt text — never a guess about the business behind
        it.
      </Notice>

      {unresearched.length > 0 && (
        <div className="mt-4">
          <Card>
            <CardHeader
              title="Not yet researched"
              description="These companies have a website on record but have never been inspected."
            />
            <ul className="flex flex-wrap gap-2">
              {unresearched.map((company) => (
                <li key={company.id}>
                  <form action={researchCompanyAction}>
                    <input type="hidden" name="companyId" value={company.id} />
                    <button type="submit" className={buttonClass("secondary", "text-[12px]")}>
                      Research {company.name}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <div className="mt-4">
        <Card>
          <CardHeader title="Research profiles" />
          {!profiles.length ? (
            <Empty
              title="Nothing researched yet"
              detail="Research a company from its record, or from the list above. Each run fetches the home page plus up to three service or about pages."
              action={<LinkButton href="/companies" variant="primary">Open the company database</LinkButton>}
            />
          ) : (
            <ul className="flex flex-col gap-2.5">
              {profiles.map((profile) => {
                const counts = countsFor(profile.id);
                return (
                  <li
                    key={profile.id}
                    className="relative overflow-hidden rounded-card border border-line bg-sunken py-3 pl-4 pr-3"
                  >
                    <Stripe
                      tone={
                        profile.status === "failed"
                          ? "critical"
                          : counts.serious >= 3
                            ? "positive"
                            : counts.serious > 0
                              ? "accent"
                              : "neutral"
                      }
                    />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <Link href={`/companies/${profile.companyId}`} className="text-[13px] font-semibold hover:text-accent hover:underline">
                        {profile.companyName}
                      </Link>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <EngineBadge engine={profile.engine} />
                        <Badge tone={profile.status === "completed" ? "positive" : profile.status === "failed" ? "critical" : "neutral"}>
                          {humanise(profile.status)}
                        </Badge>
                        <span className="text-[11px] text-faint">{formatDate(profile.researchedAt)}</span>
                      </span>
                    </div>

                    {profile.error ? (
                      <p className="mt-1 text-[12px] text-critical">{profile.error}</p>
                    ) : (
                      <>
                        {profile.businessSummary ? (
                          <p className="mt-1 max-w-[86ch] text-[12.5px] leading-snug text-muted">{profile.businessSummary}</p>
                        ) : null}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone={counts.serious > 0 ? "accent" : "neutral"}>
                            {counts.serious} opportunit{counts.serious === 1 ? "y" : "ies"}
                          </Badge>
                          <Badge tone="neutral">{counts.observations} observations</Badge>
                          <Badge tone="neutral">{counts.hypotheses} hypotheses</Badge>
                          <span className="text-[11px] text-faint">
                            {profile.sources.length} page{profile.sources.length === 1 ? "" : "s"} fetched
                          </span>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
