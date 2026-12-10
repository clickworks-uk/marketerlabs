import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { enrichmentJobs, enrichmentRecords } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { Badge, Card, CardHeader, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { formatDateTime, formatNumber, humanise } from "@/lib/format";

const RECORD_TONE = {
  pending: "neutral",
  processing: "info",
  enriched: "positive",
  partially_enriched: "caution",
  not_found: "neutral",
  failed: "critical",
} as const;

export default async function EnrichmentJobPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const db = await getDb();

  const jobRows = await db
    .select()
    .from(enrichmentJobs)
    .where(and(eq(enrichmentJobs.organisationId, session.organisationId), eq(enrichmentJobs.id, id)))
    .limit(1);

  const job = jobRows[0];
  if (!job) notFound();

  const records = await db.select().from(enrichmentRecords).where(eq(enrichmentRecords.jobId, id)).limit(500);

  return (
    <>
      <PageHeader
        eyebrow="Enrichment job"
        title={job.name}
        description={`${humanise(job.source)} · requested: ${job.operations.join(", ") || "nothing"} · ${formatDateTime(job.startedAt ?? job.createdAt)}`}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Records" value={formatNumber(job.totalRecords)} />
        <Stat label="Enriched" value={formatNumber(job.enrichedRecords)} tone="positive" sub="all fields filled" />
        <Stat label="Partial" value={formatNumber(job.partialRecords)} tone={job.partialRecords ? "caution" : "neutral"} sub="some fields filled" />
        <Stat label="Not found" value={formatNumber(job.notFoundRecords)} sub="no charge" />
        <Stat label="Failed" value={formatNumber(job.failedRecords)} tone={job.failedRecords ? "critical" : "neutral"} sub="no charge" />
        <Stat
          label="Charged"
          value={formatNumber(job.actualCredits)}
          sub={`of ${formatNumber(job.estimatedCredits)} estimated`}
          tone={job.actualCredits < job.estimatedCredits ? "positive" : "neutral"}
          hint="Only successful, billable retrievals are charged. The rest of the reservation is released."
        />
      </div>

      <div className="mt-4">
        <Card>
          <CardHeader
            title="Records"
            description="Every input row, what happened to it, and what it cost."
          />
          <TableWrap>
            <thead>
              <tr>
                <Th>Input</Th>
                <Th>Status</Th>
                <Th>Filled</Th>
                <Th>Not found</Th>
                <Th>Providers</Th>
                <Th align="right">Credits</Th>
                <Th>Note</Th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.id} className="align-top">
                  <Td className="font-mono text-[11px]">
                    {Object.entries(record.input)
                      .filter(([k]) => k !== "__raw")
                      .slice(0, 3)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(" · ")}
                  </Td>
                  <Td>
                    <Badge tone={RECORD_TONE[record.status] ?? "neutral"}>{humanise(record.status)}</Badge>
                    {record.duplicateOfId ? (
                      <div className="mt-0.5">
                        <Badge tone="neutral">duplicate</Badge>
                      </div>
                    ) : null}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {record.fieldsFilled.length ? (
                        record.fieldsFilled.map((f) => (
                          <Badge key={f} tone="positive">
                            {f}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {record.fieldsMissing.length ? (
                        record.fieldsMissing.map((f) => (
                          <Badge key={f} tone="neutral">
                            {f}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </div>
                  </Td>
                  <Td className="text-[11.5px] text-muted">{record.providersUsed.join(", ") || "—"}</Td>
                  <Td align="right" className="tnum">
                    {record.creditsCharged > 0 ? (
                      formatNumber(record.creditsCharged)
                    ) : (
                      <span className="text-positive">0</span>
                    )}
                  </Td>
                  <Td className="max-w-[260px] text-[11.5px] leading-snug text-muted">{record.message}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      </div>

      <p className="mt-6 text-[12px] text-faint">
        <Link href="/enrichment" className="underline decoration-line-strong underline-offset-2 hover:text-ink">
          ← Back to enrichment
        </Link>
      </p>
    </>
  );
}
