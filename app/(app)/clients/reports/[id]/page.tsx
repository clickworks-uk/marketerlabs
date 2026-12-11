import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { clientReports, clients, companies, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { clientFacingSections, maySend } from "@/lib/services/client-reports";
import { ApproveReport, MarkSent } from "../../clients-client";
import { Badge, Card, CardHeader, Notice, PageHeader, Stripe } from "@/components/ui";
import { formatDate, formatDateTime, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const RELIABILITY_TONE: Record<string, "accent" | "info" | "caution"> = {
  measured: "accent",
  reported_by_platform: "info",
  estimated: "caution",
};

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const db = await getDb();

  const [row] = await db
    .select({ report: clientReports, clientId: clients.id, clientName: companies.name, approver: users.name })
    .from(clientReports)
    .innerJoin(clients, eq(clientReports.clientId, clients.id))
    .innerJoin(companies, eq(clients.companyId, companies.id))
    .leftJoin(users, eq(clientReports.approvedByUserId, users.id))
    .where(and(eq(clientReports.organisationId, session.organisationId), eq(clientReports.id, id)))
    .limit(1);
  if (!row) notFound();

  const { report } = row;
  const gate = maySend(report);
  const facing = clientFacingSections(report.snapshot);
  const internal = report.snapshot.sections.filter((s) => !facing.includes(s));

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Link href="/clients" className="hover:underline">
              Clients
            </Link>{" "}
            /{" "}
            <Link href={`/clients/${row.clientId}`} className="hover:underline">
              {row.clientName}
            </Link>
          </>
        }
        title={report.title}
        description={`${formatDate(report.periodStart)} to ${formatDate(report.periodEnd)}`}
        actions={
          <Badge tone={report.state === "sent" ? "positive" : report.state === "approved" ? "accent" : "neutral"}>
            {humanise(report.state)}
          </Badge>
        }
      />

      <Notice tone="info" title="This report is a record of what was said">
        The figures were snapshotted when it was built, so they do not move when the underlying data does. If
        something has changed since, build a new report rather than expecting this one to restate itself.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex flex-col gap-4">
          {report.commentary ? (
            <Card>
              <CardHeader
                title="Commentary"
                description={
                  report.commentaryEngine === "manual"
                    ? "Written by a person."
                    : "No commentary was written."
                }
              />
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{report.commentary}</p>
            </Card>
          ) : null}

          {facing.map((section) => (
            <Card key={section.heading}>
              <CardHeader title={section.heading} />
              <ul className="flex flex-col divide-y divide-line">
                {section.lines.map((line) => (
                  <li key={line.label} className="py-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-3">
                      <span className="text-[13px] font-medium">{humanise(line.label)}</span>
                      <span className="tnum flex items-center gap-1.5 text-[14px] font-semibold">
                        {line.value}
                        {line.reliability ? (
                          <Badge tone={RELIABILITY_TONE[line.reliability] ?? "neutral"}>
                            {humanise(line.reliability)}
                          </Badge>
                        ) : null}
                      </span>
                    </div>
                    <p className="mt-0.5 max-w-[62ch] text-[11.5px] leading-snug text-muted">{line.basis}</p>
                  </li>
                ))}
              </ul>
              {section.note ? (
                <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
                  {section.note}
                </p>
              ) : null}
            </Card>
          ))}

          {/*
            Part of the document, not a footnote. A reader who does not see a
            ranking figure assumes it was forgotten rather than refused.
          */}
          <Card>
            <CardHeader
              title="What this report does not tell you"
              description="Recorded here rather than left out, so the gaps are visible."
            />
            {report.snapshot.withheld.length ? (
              <ul className="flex flex-col gap-2">
                {report.snapshot.withheld.map((w) => (
                  <li key={w.what} className="relative overflow-hidden rounded-card border border-line bg-sunken p-2.5">
                    <Stripe tone="info" />
                    <p className="pl-1 text-[12.5px] font-semibold">{w.what}</p>
                    <p className="mt-0.5 max-w-[66ch] pl-1 text-[11.5px] leading-snug text-muted">{w.why}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12.5px] text-faint">Nothing was withheld.</p>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Approve" description="A report leaves the business, so a person signs it off." />
            {report.approvedAt ? (
              <p className="text-[12.5px]">
                Approved by {row.approver ?? "someone"} on {formatDateTime(report.approvedAt)}.
              </p>
            ) : (
              <ApproveReport reportId={report.id} />
            )}
          </Card>

          <Card>
            <CardHeader title="Send" />
            {report.sentAt ? (
              <p className="text-[12.5px]">
                Recorded as sent {formatDateTime(report.sentAt)}
                {report.sentTo ? ` to ${report.sentTo}` : ""}.
              </p>
            ) : (
              <MarkSent reportId={report.id} blockedBy={gate.reasons} />
            )}
          </Card>

          {internal.length ? (
            <Card>
              <CardHeader
                title="Not sent to the client"
                description="Held back from what they receive."
              />
              {internal.map((section) => (
                <div key={section.heading} className="mb-3 last:mb-0">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">
                    {section.heading}
                  </p>
                  <ul className="flex flex-col divide-y divide-line">
                    {section.lines.map((line) => (
                      <li key={line.label} className="py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[12.5px]">{humanise(line.label)}</span>
                          <span className="tnum text-[12.5px] font-semibold">{line.value}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-faint">{line.basis}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
