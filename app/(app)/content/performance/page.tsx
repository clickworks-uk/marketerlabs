import Link from "next/link";
import { eq, and } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentPieces } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { FORMAT_LABELS, performance } from "@/lib/services/content";
import { RecordMetric } from "../content-client";
import { RankedBars } from "@/components/revenue";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, TableWrap, Td, Th } from "@/components/ui";
import { formatDate, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const RELIABILITY: Record<string, { label: string; tone: "accent" | "info" | "caution"; detail: string }> = {
  measured: {
    label: "Measured",
    tone: "accent",
    detail: "Counted on something you control, such as your own site analytics.",
  },
  reported_by_platform: {
    label: "Platform-reported",
    tone: "info",
    detail: "A number a third party chose to show you. Not independently verifiable, and not comparable to a measured visit.",
  },
  estimated: {
    label: "Estimated",
    tone: "caution",
    detail: "A figure somebody worked out rather than counted.",
  },
};

export default async function PerformancePage() {
  const session = await requireSession();
  const db = await getDb();

  const [result, published] = await Promise.all([
    performance(session.organisationId),
    db
      .select({ id: contentPieces.id, title: contentPieces.title })
      .from(contentPieces)
      .where(and(eq(contentPieces.organisationId, session.organisationId), eq(contentPieces.state, "published")))
      .orderBy(contentPieces.title),
  ]);

  /*
   * Ranking uses measured figures only. Ordering pieces by a mixture of
   * measured visits and platform-reported impressions would put whichever
   * piece went on the noisiest platform at the top and call it the best.
   */
  const rankable = result.rows
    .map((r) => ({ row: r, views: r.byReliability.measured.views ?? r.byReliability.measured.unique_visitors ?? 0 }))
    .filter((r) => r.views > 0)
    .sort((a, b) => b.views - a.views);

  return (
    <>
      <PageHeader
        eyebrow="Content marketing"
        title="Performance"
        description="What published work actually did, kept honest about where each figure came from."
      />

      <Notice tone="info" title="Why figures are not added up across sources">
        {result.note}
      </Notice>

      {result.rows.length ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.3fr]">
          <Card>
            <CardHeader
              title="Ranked by measured visits"
              description="Only pieces with a measured figure appear. The rest are not worse; they are unmeasured."
            />
            {rankable.length ? (
              <RankedBars
                data={rankable.map(({ row, views }) => ({
                  key: row.pieceId,
                  label: row.title,
                  value: views,
                  hint: `${formatNumber(views)} measured on something you control`,
                  caption: row.mixedSources ? (
                    <span className="text-caution">
                      also has figures from another kind of source, not included here
                    </span>
                  ) : undefined,
                }))}
                caption="Platform-reported numbers are deliberately excluded from this ranking."
              />
            ) : (
              <Empty
                title="Nothing measured yet"
                detail="Every figure recorded so far is platform-reported or estimated. Those are shown in the table but will not be used to rank pieces against each other."
              />
            )}
          </Card>

          <Card>
            <CardHeader title="Every figure, by how it was obtained" />
            <TableWrap>
              <thead>
                <tr>
                  <Th>Piece</Th>
                  <Th>Measured</Th>
                  <Th>Platform-reported</Th>
                  <Th>Estimated</Th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr key={row.pieceId} className="border-t border-line align-top">
                    <Td>
                      <Link
                        href={`/content/pieces/${row.pieceId}`}
                        className="text-[13px] font-medium hover:text-accent hover:underline"
                      >
                        {row.title}
                      </Link>
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        {FORMAT_LABELS[row.format as keyof typeof FORMAT_LABELS] ?? humanise(row.format)}
                        {row.publishedAt ? ` · ${formatDate(row.publishedAt)}` : ""}
                      </p>
                      {row.mixedSources ? (
                        <p className="mt-1">
                          <Badge tone="caution" title="Figures for this piece came from more than one kind of source, so they are kept apart.">
                            mixed sources
                          </Badge>
                        </p>
                      ) : null}
                    </Td>
                    {(["measured", "reported_by_platform", "estimated"] as const).map((bucket) => {
                      const metrics = Object.entries(row.byReliability[bucket]);
                      return (
                        <Td key={bucket}>
                          {metrics.length ? (
                            <ul className="flex flex-col gap-0.5">
                              {metrics.map(([metric, value]) => (
                                <li key={metric} className="tnum text-[12.5px]">
                                  <span className="font-semibold">{formatNumber(value)}</span>{" "}
                                  <span className="text-muted">{humanise(metric).toLowerCase()}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[12px] text-faint">—</span>
                          )}
                        </Td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-2">
              {Object.entries(RELIABILITY).map(([key, meta]) => (
                <Badge key={key} tone={meta.tone} title={meta.detail}>
                  {meta.label}
                </Badge>
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      {result.unmeasured.length ? (
        <Card className="mt-4">
          <CardHeader
            title={`Published with no figures · ${formatNumber(result.unmeasured.length)}`}
            description="Listed rather than omitted. A piece with no numbers is unmeasured, not unsuccessful, and leaving it out would make the rest look like the whole picture."
          />
          <ul className="flex flex-wrap gap-2">
            {result.unmeasured.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/content/pieces/${p.id}`}
                  className="inline-flex items-center gap-1.5 rounded-card border border-line bg-sunken px-2 py-1 text-[12px] hover:border-accent"
                >
                  {p.title}
                  {p.publishedAt ? <span className="text-faint">{formatDate(p.publishedAt)}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {published.length ? (
        <Card className="mt-4">
          <CardHeader
            title="Record a figure"
            description="Where it came from is required, because a number of unknown origin is worse than no number."
          />
          <RecordMetric pieces={published} />
        </Card>
      ) : (
        <div className="mt-4">
          <Empty
            title="Nothing published yet"
            detail="Once a piece is marked as published you can record how it did, and say where each figure came from."
            action={
              <Link href="/content/calendar" className="text-[12.5px] font-medium text-accent hover:underline">
                See what is planned →
              </Link>
            }
          />
        </div>
      )}
    </>
  );
}
