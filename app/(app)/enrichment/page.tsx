import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { enrichmentJobs, prospectLists } from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { Badge, Card, CardHeader, Empty, Meter, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { formatDateTime, formatNumber, humanise } from "@/lib/format";
import { EnrichmentUpload } from "./enrichment-client";

const JOB_TONE = {
  queued: "neutral",
  running: "info",
  completed: "positive",
  completed_with_errors: "caution",
  failed: "critical",
  cancelled: "neutral",
} as const;

export default async function EnrichmentPage() {
  const session = await requireSession();
  const db = await getDb();

  const [jobs, lists] = await Promise.all([
    db
      .select()
      .from(enrichmentJobs)
      .where(eq(enrichmentJobs.organisationId, session.organisationId))
      .orderBy(desc(enrichmentJobs.createdAt))
      .limit(30),
    db
      .select({ id: prospectLists.id, name: prospectLists.name })
      .from(prospectLists)
      .where(eq(prospectLists.organisationId, session.organisationId)),
  ]);

  return (
    <>
      <PageHeader
        eyebrow="Lead generation"
        title="Enrichment"
        description="Upload a list, fill in what is missing, and see exactly which records were enriched, partially enriched, not found or failed — and what each one cost."
      />

      <EnrichmentUpload lists={lists} canPurchase={can(session, CAPABILITIES.purchaseData)} />

      <div className="mt-4">
        <Card>
          <CardHeader title="Jobs" description="Live status of every enrichment run." />
          {!jobs.length ? (
            <Empty title="No jobs yet" detail="Upload a CSV above to run your first enrichment." />
          ) : (
            <TableWrap>
              <thead>
                <tr>
                  <Th>Job</Th>
                  <Th>Status</Th>
                  <Th align="right">Progress</Th>
                  <Th>Outcome</Th>
                  <Th align="right">Estimated</Th>
                  <Th align="right">Charged</Th>
                  <Th>Started</Th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id} className="align-top">
                    <Td>
                      <Link href={`/enrichment/${job.id}`} className="font-medium hover:text-accent hover:underline">
                        {job.name}
                      </Link>
                      <div className="mt-0.5 text-[11.5px] text-faint">
                        {humanise(job.source)} · {job.operations.join(", ") || "no fields"}
                      </div>
                    </Td>
                    <Td>
                      <Badge tone={JOB_TONE[job.status] ?? "neutral"}>{humanise(job.status)}</Badge>
                      {job.error ? <div className="mt-0.5 text-[11px] text-critical">{job.error}</div> : null}
                    </Td>
                    <Td align="right" className="min-w-[110px]">
                      <Meter
                        value={job.totalRecords ? (job.processedRecords / job.totalRecords) * 100 : 0}
                        showValue={false}
                        tone="accent"
                        label="progress"
                      />
                      <span className="tnum text-[11px] text-faint">
                        {formatNumber(job.processedRecords)} / {formatNumber(job.totalRecords)}
                      </span>
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {job.enrichedRecords > 0 ? <Badge tone="positive">{job.enrichedRecords} enriched</Badge> : null}
                        {job.partialRecords > 0 ? <Badge tone="caution">{job.partialRecords} partial</Badge> : null}
                        {job.notFoundRecords > 0 ? <Badge tone="neutral">{job.notFoundRecords} not found</Badge> : null}
                        {job.failedRecords > 0 ? <Badge tone="critical">{job.failedRecords} failed</Badge> : null}
                      </div>
                    </Td>
                    <Td align="right" className="tnum">{formatNumber(job.estimatedCredits)}</Td>
                    <Td align="right" className="tnum font-semibold">
                      {formatNumber(job.actualCredits)}
                      {job.actualCredits < job.estimatedCredits ? (
                        <div className="text-[10.5px] font-normal text-positive">
                          {formatNumber(job.estimatedCredits - job.actualCredits)} released
                        </div>
                      ) : null}
                    </Td>
                    <Td className="whitespace-nowrap text-muted">{formatDateTime(job.startedAt ?? job.createdAt)}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>
      </div>
    </>
  );
}
