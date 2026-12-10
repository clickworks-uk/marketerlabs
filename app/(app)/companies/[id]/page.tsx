import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  activities,
  companies,
  contacts,
  dataPoints,
  leadScores,
  researchFindings,
  researchProfiles,
  services,
} from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { researchCompanyAction, scoreCompanyAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Empty,
  EngineBadge,
  Meter,
  Notice,
  PageHeader,
  Stripe,
  TableWrap,
  Td,
  Th,
  buttonClass,
} from "@/components/ui";
import { formatDate, formatDateTime, formatNumber, formatRevenueBand, humanise } from "@/lib/format";

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const db = await getDb();

  const rows = await db
    .select()
    .from(companies)
    .where(and(eq(companies.organisationId, session.organisationId), eq(companies.id, id)))
    .limit(1);

  const company = rows[0];
  if (!company) notFound();

  const [companyContacts, scoreRows, provenance, profileRows, serviceRows, timeline] = await Promise.all([
    db.select().from(contacts).where(eq(contacts.companyId, id)),
    db.select().from(leadScores).where(eq(leadScores.companyId, id)).limit(1),
    db
      .select()
      .from(dataPoints)
      .where(and(eq(dataPoints.entityType, "company"), eq(dataPoints.entityId, id)))
      .orderBy(dataPoints.field),
    db.select().from(researchProfiles).where(eq(researchProfiles.companyId, id)).limit(1),
    db.select().from(services).where(eq(services.organisationId, session.organisationId)),
    db
      .select()
      .from(activities)
      .where(eq(activities.companyId, id))
      .orderBy(desc(activities.occurredAt))
      .limit(15),
  ]);

  const score = scoreRows[0];
  const profile = profileRows[0];
  const findings = profile
    ? await db.select().from(researchFindings).where(eq(researchFindings.profileId, profile.id))
    : [];
  const observations = findings.filter((f) => f.kind === "observation");
  const hypotheses = findings.filter((f) => f.kind === "hypothesis");
  const serviceName = (serviceId: string | null) => serviceRows.find((s) => s.id === serviceId)?.name;

  // Any field whose terms forbid outreach blocks this company from campaigns.
  const restricted = provenance.filter((p) => !p.usageRestrictions.allowedForOutreach);

  return (
    <>
      <PageHeader
        eyebrow="Company"
        title={company.name}
        description={
          <>
            {[company.industry, company.city, company.region].filter(Boolean).join(" · ")}
            {company.website ? (
              <>
                {" · "}
                <a
                  href={company.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="underline decoration-line-strong underline-offset-2 hover:text-ink"
                >
                  {company.domain ?? company.website}
                </a>
              </>
            ) : null}
          </>
        }
        actions={
          <>
            <form action={scoreCompanyAction}>
              <input type="hidden" name="companyId" value={company.id} />
              <button type="submit" className={buttonClass()}>
                {score ? "Re-score" : "Score this company"}
              </button>
            </form>
            <form action={researchCompanyAction}>
              <input type="hidden" name="companyId" value={company.id} />
              <button type="submit" className={buttonClass("primary")}>
                {profile ? "Re-run research" : "Run AI research"}
              </button>
            </form>
          </>
        }
      />

      {restricted.length > 0 && (
        <div className="mb-4">
          <Notice tone="caution" title="This company's data may not be used for outreach">
            {restricted.length} field{restricted.length === 1 ? "" : "s"} came from{" "}
            <strong>{[...new Set(restricted.map((r) => r.provider))].join(", ")}</strong>, whose recorded terms do not
            permit use for outreach. The send engine will skip this company rather than mail it.
          </Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {score ? (
            <Card>
              <CardHeader
                title={`Lead score: ${score.score}/100`}
                description={`${humanise(score.qualification)} · confidence ${Math.round(score.confidence * 100)}% · scored ${formatDate(score.scoredAt)}`}
                action={<EngineBadge engine={score.engine} />}
              />
              <p className="text-[13px] leading-relaxed">{score.summary}</p>

              {score.recommendedOffer ? (
                <p className="mt-2 rounded-card border border-accent/30 bg-accent-soft px-3 py-2 text-[12.5px]">
                  <strong>Lead with:</strong> {score.recommendedOffer}
                </p>
              ) : null}

              <div className="mt-4">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
                  How the score was built
                </p>
                <ul className="flex flex-col gap-2.5">
                  {score.components.map((c) => (
                    <li key={c.dimension}>
                      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-medium">
                          {c.dimension}{" "}
                          <span className="font-normal text-faint">(weight {c.weight})</span>
                        </span>
                        <span className="tnum text-[12px] font-semibold">{c.value}/100</span>
                      </div>
                      <Meter value={c.value} showValue={false} label={c.dimension} />
                      <p className="mt-1 text-[11.5px] leading-snug text-muted">{c.reason}</p>
                      {c.evidence ? (
                        <p className="mt-0.5 font-mono text-[10.5px] leading-snug text-faint">{c.evidence}</p>
                      ) : (
                        <p className="mt-0.5 text-[10.5px] text-caution">
                          No data held for this dimension, so it scored neutral and lowered confidence.
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              {score.hypotheses.length > 0 && (
                <div className="mt-4 rounded-card border border-dashed border-line-strong bg-sunken p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
                    Unverified — worth checking, not facts
                  </p>
                  <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-4">
                    {score.hypotheses.map((h) => (
                      <li key={h} className="text-[12.5px] leading-snug text-muted">
                        {h}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          ) : (
            <Card>
              <Empty
                title="Not scored yet"
                detail="Scoring compares this record against the ideal customer profile in your brand settings, and shows the evidence behind every dimension."
              />
            </Card>
          )}

          <Card>
            <CardHeader
              title="AI research"
              description={
                profile
                  ? `${observations.length} evidenced observation${observations.length === 1 ? "" : "s"}, ${hypotheses.length} labelled hypothes${hypotheses.length === 1 ? "is" : "es"}, from ${profile.sourcesInspected.length} page(s)`
                  : "Nothing has been researched yet."
              }
              action={profile ? <EngineBadge engine={profile.engine} /> : null}
            />

            {!profile ? (
              <Empty
                title="No research on file"
                detail="Research fetches this company's public website, measures what is actually there, and records each finding with its evidence."
              />
            ) : profile.status === "failed" ? (
              <Notice tone="critical" title="Research failed">
                {profile.error}
              </Notice>
            ) : (
              <>
                {profile.businessSummary ? (
                  <p className="text-[13px] leading-relaxed">{profile.businessSummary}</p>
                ) : null}
                {profile.marketPositioning ? (
                  <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                    <strong className="text-ink">Positioning: </strong>
                    {profile.marketPositioning}
                  </p>
                ) : null}
                {profile.existingMarketing ? (
                  <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                    <strong className="text-ink">Marketing: </strong>
                    {profile.existingMarketing}
                  </p>
                ) : null}

                {observations.length > 0 && (
                  <div className="mt-4">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
                      Observed — each one measured on a page we fetched
                    </p>
                    <ul className="flex flex-col gap-2">
                      {observations.map((f) => (
                        <li key={f.id} className="relative overflow-hidden rounded-card border border-line bg-sunken py-2 pl-3.5 pr-3">
                          <Stripe
                            tone={f.severity === "high" ? "critical" : f.severity === "medium" ? "caution" : "neutral"}
                          />
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="text-[12.5px] font-semibold">{f.title}</span>
                            <span className="flex gap-1">
                              <Badge tone="neutral">{f.category}</Badge>
                              <Badge
                                tone={f.severity === "high" ? "critical" : f.severity === "medium" ? "caution" : "neutral"}
                              >
                                {f.severity}
                              </Badge>
                              {f.suggestedServiceId ? (
                                <Badge tone="accent">{serviceName(f.suggestedServiceId)}</Badge>
                              ) : null}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[12px] leading-snug text-muted">{f.detail}</p>
                          {f.evidence?.length ? (
                            <p className="mt-1 font-mono text-[10.5px] leading-snug text-faint">
                              {f.evidence
                                .map((e) => `${e.source}${e.measurement ? ` — ${e.measurement}` : ""}${e.excerpt ? ` — "${e.excerpt}"` : ""}`)
                                .join(" | ")}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {hypotheses.length > 0 && (
                  <div className="mt-4 rounded-card border border-dashed border-line-strong bg-sunken p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
                      AI hypotheses — unverified, never say these to the prospect as fact
                    </p>
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                      {hypotheses.map((f) => (
                        <li key={f.id} className="text-[12.5px] leading-snug">
                          <span className="font-medium">{f.title}</span>
                          <span className="text-muted"> — {f.detail}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {profile.sourcesInspected.length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[12px] text-faint hover:text-ink">
                      Pages fetched ({profile.sourcesInspected.length})
                    </summary>
                    <ul className="mt-1.5 flex flex-col gap-0.5">
                      {profile.sourcesInspected.map((s) => (
                        <li key={s.url} className="font-mono text-[11px] text-muted">
                          HTTP {s.status} · {s.url} · {formatDateTime(s.fetchedAt)}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </Card>

          <Card>
            <CardHeader title={`Contacts (${companyContacts.length})`} description="Decision-makers held at this company." />
            {!companyContacts.length ? (
              <Empty title="No contacts held" detail="Run enrichment on this company to find its decision-makers." />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Role</Th>
                    <Th>Email</Th>
                    <Th>Phone</Th>
                    <Th align="right">State</Th>
                  </tr>
                </thead>
                <tbody>
                  {companyContacts.map((c) => (
                    <tr key={c.id}>
                      <Td className="font-medium">
                        {c.isErased ? <span className="italic text-faint">Erased</span> : [c.firstName, c.lastName].filter(Boolean).join(" ")}
                      </Td>
                      <Td>
                        <div className="text-[12.5px]">{c.jobTitle ?? "—"}</div>
                        <Badge tone="neutral">{humanise(c.seniority)}</Badge>
                      </Td>
                      <Td className="font-mono text-[11.5px]">
                        {c.email ?? "—"}
                        {c.email ? (
                          <div className="mt-0.5">
                            <Badge
                              tone={
                                c.emailVerificationStatus === "valid"
                                  ? "positive"
                                  : c.emailVerificationStatus === "invalid"
                                    ? "critical"
                                    : "neutral"
                              }
                            >
                              {humanise(c.emailVerificationStatus)}
                            </Badge>
                          </div>
                        ) : null}
                      </Td>
                      <Td className="font-mono text-[11.5px]">{c.phone ?? "—"}</Td>
                      <Td align="right">
                        {c.isSuppressed ? <Badge tone="critical">Suppressed</Badge> : <Badge tone="positive">Contactable</Badge>}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Record" />
            <dl>
              <Detail label="Industry">{company.industry ?? "—"}</Detail>
              <Detail label="Sub-industry">{company.subIndustry ?? "—"}</Detail>
              <Detail label="Employees">{company.employeeCount ? formatNumber(company.employeeCount) : "—"}</Detail>
              <Detail label="Revenue">{formatRevenueBand(company.revenueMin, company.revenueMax, company.revenueCurrency ?? "GBP")}</Detail>
              <Detail label="Business model">{humanise(company.businessModel)}</Detail>
              <Detail label="Address">
                {[company.addressLine1, company.city, company.postcode, company.country].filter(Boolean).join(", ") || "—"}
              </Detail>
              <Detail label="LinkedIn">
                {company.linkedinUrl ? (
                  <a href={company.linkedinUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                    Profile
                  </a>
                ) : (
                  "—"
                )}
              </Detail>
              <Detail label="Enrichment">{humanise(company.enrichmentStatus)}</Detail>
              <Detail label="First retrieved">{formatDate(company.firstRetrievedAt)}</Detail>
              <Detail label="Last refreshed">{formatDate(company.lastRefreshedAt)}</Detail>
            </dl>

            {company.technologies.length > 0 && (
              <div className="mt-3">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Technologies</p>
                <div className="flex flex-wrap gap-1">
                  {company.technologies.map((t) => (
                    <Badge key={t} tone="neutral">
                      {t}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {company.growthSignals.length > 0 && (
              <div className="mt-3">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Growth signals</p>
                <ul className="flex flex-col gap-1">
                  {company.growthSignals.map((g) => (
                    <li key={`${g.type}-${g.observedAt}`} className="text-[12px] leading-snug">
                      <Badge tone="info">{g.type}</Badge>{" "}
                      <span className="text-muted">
                        {g.detail} <span className="text-faint">({g.source}, {formatDate(g.observedAt)})</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Where this data came from"
              description="Source, retrieval date, confidence and licence terms, per field."
            />
            {!provenance.length ? (
              <p className="text-[12.5px] text-muted">No provenance recorded for this company.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line/60">
                {provenance.map((p) => (
                  <li key={p.id} className="py-2 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium">{p.field}</span>
                      <span className="flex items-center gap-1">
                        <Badge tone="neutral">{p.provider}</Badge>
                        <Badge
                          tone={p.confidence >= 0.8 ? "positive" : p.confidence >= 0.5 ? "caution" : "critical"}
                          title={`Confidence ${Math.round(p.confidence * 100)}%`}
                        >
                          {Math.round(p.confidence * 100)}%
                        </Badge>
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted" title={p.value ?? ""}>
                      {p.value}
                    </p>
                    <p className="mt-0.5 text-[10.5px] text-faint">
                      Retrieved {formatDate(p.retrievedAt)}
                      {p.wasBillable ? " · charged" : " · free"}
                      {p.usageRestrictions.exportable ? " · exportable" : " · not exportable"}
                      {p.usageRestrictions.allowedForOutreach ? " · may be used for outreach" : " · NOT for outreach"}
                      {p.usageRestrictions.refreshAfterDays ? ` · refresh after ${p.usageRestrictions.refreshAfterDays} days` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Activity" />
            {!timeline.length ? (
              <p className="text-[12.5px] text-muted">Nothing recorded yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line/60">
                {timeline.map((a) => (
                  <li key={a.id} className="py-1.5 first:pt-0 last:pb-0">
                    <p className="text-[12.5px] leading-snug">{a.summary}</p>
                    <p className="text-[10.5px] text-faint">{formatDateTime(a.occurredAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <p className="mt-6 text-[12px] text-faint">
        <Link href="/companies" className="underline decoration-line-strong underline-offset-2 hover:text-ink">
          ← Back to all companies
        </Link>
      </p>
    </>
  );
}
