import { requireSession } from "@/lib/services/session";
import { brandIntelligence } from "@/lib/services/brand";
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
} from "@/components/ui";
import { formatDateTime, formatNumber, humanise } from "@/lib/format";
import { RunAudit } from "./audit-client";

const DRIFT_LABELS: Record<string, string> = {
  missing_from_profile: "On your site, not in your profile",
  missing_from_site: "In your profile, not on your site",
  contradiction: "They disagree",
  unsubstantiated_on_site: "Claimed on your site, no evidence on file",
};

export default async function BrandAuditPage() {
  const session = await requireSession();
  const brand = await brandIntelligence(session.organisationId);
  const latest = brand.audits.find((a) => a.status === "completed") ?? brand.audits[0];

  const critical = latest?.driftFindings.filter((f) => f.severity === "critical") ?? [];
  const warnings = latest?.driftFindings.filter((f) => f.severity === "warning") ?? [];
  const info = latest?.driftFindings.filter((f) => f.severity === "info") ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Brand Audit"
        description="Reads your own public website and compares it to what this profile says. The point is drift: when the site moves on and the profile does not, everything the platform writes is written from a description of you that is out of date."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Audits run" value={formatNumber(brand.audits.length)} />
        <Stat
          label="Differences found"
          value={formatNumber(latest?.driftFindings.length ?? 0)}
          tone={critical.length ? "critical" : warnings.length ? "caution" : latest ? "positive" : "neutral"}
        />
        <Stat
          label="Claims seen on your site"
          value={formatNumber(latest?.observedClaims.length ?? 0)}
          sub="claim-shaped sentences"
        />
        <Stat label="Pages read" value={formatNumber(latest?.sourcesInspected.length ?? 0)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Differences"
              description={
                latest
                  ? `Last run ${formatDateTime(latest.createdAt)} against ${latest.website ?? "no website"}.`
                  : "Nothing audited yet."
              }
              action={latest ? <EngineBadge engine={latest.engine} /> : null}
            />

            {!latest ? (
              <Empty
                title="No audit yet"
                detail="Running one fetches your home page and up to three service or about pages, records what they say, and compares it to your profile. It also saves the copy as a writing sample for the voice profile."
              />
            ) : latest.status === "failed" ? (
              <Notice tone="critical" title="The audit could not complete">
                {latest.error}
              </Notice>
            ) : !latest.driftFindings.length ? (
              <Notice tone="positive" title="No drift found">
                Your website and your brand profile agree on positioning, services and claims.
              </Notice>
            ) : (
              [
                { label: "Must fix", items: critical, tone: "critical" as const },
                { label: "Worth looking at", items: warnings, tone: "caution" as const },
                { label: "Notes", items: info, tone: "info" as const },
              ]
                .filter((group) => group.items.length)
                .map((group) => (
                  <div key={group.label} className="mb-4 last:mb-0">
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">{group.label}</p>
                    <ul className="flex flex-col gap-2">
                      {group.items.map((finding, index) => (
                        <li
                          key={`${finding.title}-${index}`}
                          className="relative overflow-hidden rounded-card border border-line bg-sunken py-2.5 pl-4 pr-3"
                        >
                          <Stripe tone={group.tone} />
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-[12.5px] font-semibold">{finding.title}</p>
                            <Badge tone={group.tone}>{DRIFT_LABELS[finding.kind] ?? humanise(finding.kind)}</Badge>
                          </div>
                          <p className="mt-0.5 text-[12px] leading-snug text-muted">{finding.detail}</p>
                          {finding.evidence ? (
                            <p className="mt-1 border-l-2 border-line-strong pl-2 font-mono text-[11px] leading-snug text-faint">
                              {finding.evidence}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
            )}
          </Card>

          {latest?.observedClaims.length ? (
            <Card>
              <CardHeader
                title={`Claim-shaped sentences on your site (${formatNumber(latest.observedClaims.length)})`}
                description="Every one of these should have evidence behind it in the claims library."
                action={<LinkButton href="/brand/claims" variant="ghost">Claims library</LinkButton>}
              />
              <ul className="flex flex-col gap-1.5">
                {latest.observedClaims.map((claim, index) => (
                  <li key={`${claim.text}-${index}`} className="rounded-card border border-line bg-sunken p-2.5">
                    <p className="text-[12px] leading-snug">{claim.text}</p>
                    <p className="mt-0.5 font-mono text-[10.5px] text-faint">{claim.source}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title="Run an audit"
              description={brand.profile?.website ? `Will read ${brand.profile.website}.` : "No website is recorded in your brand profile."}
            />
            <RunAudit hasWebsite={Boolean(brand.profile?.website)} />
            <p className="mt-2 text-[11px] leading-snug text-faint">
              Only publicly accessible pages are read, and robots.txt is honoured.
            </p>
          </Card>

          {latest?.observedPositioning ? (
            <Card>
              <CardHeader title="What your site says" />
              <p className="text-[12.5px] leading-relaxed">{latest.observedPositioning}</p>
              {latest.observedServices.length > 0 && (
                <div className="mt-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Services named</p>
                  <div className="flex flex-wrap gap-1">
                    {latest.observedServices.map((service) => (
                      <Badge key={service} tone="neutral">{service}</Badge>
                    ))}
                  </div>
                </div>
              )}
              {brand.profile?.positioning ? (
                <div className="mt-3 border-t border-line pt-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">
                    What your profile says
                  </p>
                  <p className="text-[12.5px] leading-relaxed text-muted">{brand.profile.positioning}</p>
                </div>
              ) : null}
            </Card>
          ) : null}

          {latest?.sourcesInspected.length ? (
            <Card>
              <CardHeader title="Pages read" />
              <ul className="flex flex-col gap-0.5">
                {latest.sourcesInspected.map((source) => (
                  <li key={source.url} className="font-mono text-[11px] text-muted">
                    HTTP {source.status} · {source.url}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {brand.audits.length > 1 ? (
            <Card>
              <CardHeader title="Earlier audits" />
              <ul className="flex flex-col divide-y divide-line/60">
                {brand.audits.slice(1).map((audit) => (
                  <li key={audit.id} className="flex items-baseline justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                    <span className="text-[12px] text-muted">{formatDateTime(audit.createdAt)}</span>
                    <Badge tone={audit.status === "completed" ? "neutral" : "critical"}>
                      {audit.status === "completed"
                        ? `${audit.driftFindings.length} difference${audit.driftFindings.length === 1 ? "" : "s"}`
                        : humanise(audit.status)}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
