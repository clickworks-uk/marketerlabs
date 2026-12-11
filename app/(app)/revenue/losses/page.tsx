import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, deals, lossReasons } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { MINIMUM_FOR_A_RATE, rateOf } from "@/lib/services/revenue";
import { Basis, RankedBars } from "@/components/revenue";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { SaveLossReason } from "../revenue-client";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const ADDRESSABLE: Record<string, { label: string; tone: "caution" | "neutral" }> = {
  yes: { label: "You could act on this", tone: "caution" },
  no: { label: "Outside your control", tone: "neutral" },
  unknown: { label: "Not categorised", tone: "neutral" },
};

export default async function LossesPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [reasons, lostDeals, closedCounts] = await Promise.all([
    db.select().from(lossReasons).where(eq(lossReasons.organisationId, org)).orderBy(lossReasons.label),
    db
      .select({
        id: deals.id,
        name: deals.name,
        value: deals.value,
        lostReason: deals.lostReason,
        closedAt: deals.closedAt,
        companyName: companies.name,
      })
      .from(deals)
      .leftJoin(companies, eq(deals.companyId, companies.id))
      .where(and(eq(deals.organisationId, org), eq(deals.stage, "lost")))
      .orderBy(desc(deals.closedAt))
      .limit(50),
    db
      .select({ stage: deals.stage, count: sql<number>`count(*)::int` })
      .from(deals)
      .where(and(eq(deals.organisationId, org), sql`${deals.stage} in ('won','lost')`))
      .groupBy(deals.stage),
  ]);

  const wonCount = closedCounts.find((r) => r.stage === "won")?.count ?? 0;
  const lostCount = closedCounts.find((r) => r.stage === "lost")?.count ?? 0;
  const lossRate = rateOf(lostCount, wonCount + lostCount, "closed deals were lost");

  // Group the recorded free-text reasons, which are the only evidence there is.
  const grouped = new Map<string, { count: number; value: number }>();
  let unrecorded = 0;
  for (const d of lostDeals) {
    const key = d.lostReason?.trim();
    if (!key) {
      unrecorded += 1;
      continue;
    }
    const entry = grouped.get(key) ?? { count: 0, value: 0 };
    entry.count += 1;
    entry.value += d.value ?? 0;
    grouped.set(key, entry);
  }
  const groupedRows = [...grouped.entries()].sort((a, b) => b[1].count - a[1].count);
  const lostValue = lostDeals.reduce((t, d) => t + (d.value ?? 0), 0);

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Why deals are lost"
        description="The reasons recorded against lost deals, grouped as recorded. Nothing here is inferred — an uncategorised loss is counted as uncategorised."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat
          label="Lost deals"
          value={formatNumber(lostCount)}
          sub={`${formatMoney(lostValue, "GBP")} across the ${Math.min(lostCount, 50)} most recent`}
        />
        <Stat
          label="Share of closed deals lost"
          value={lossRate.rate === null ? `${formatNumber(lossRate.numerator)} of ${formatNumber(lossRate.denominator)}` : `${Math.round(lossRate.rate * 100)}%`}
          tone={lossRate.rate === null ? "neutral" : lossRate.rate > 0.5 ? "caution" : "neutral"}
          hint={lossRate.note}
        />
        <Stat
          label="Losses with no reason recorded"
          value={formatNumber(unrecorded)}
          tone={unrecorded > 0 ? "caution" : "neutral"}
          sub={unrecorded > 0 ? "Counted as uncategorised, not distributed across the others" : undefined}
        />
      </div>

      {lossRate.rate === null && lostCount > 0 ? (
        <Notice tone="neutral" title="Too few closed deals for a loss rate">
          {lossRate.note} A loss rate needs {MINIMUM_FOR_A_RATE} closed deals before it means anything, so the counts
          are what you have.
        </Notice>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader title="Reasons as recorded" description="Grouped by the exact text entered on each deal." />
          <Basis>
            Grouping is literal: &ldquo;price&rdquo; and &ldquo;too expensive&rdquo; stay separate, because merging
            them would be the platform deciding what someone meant. Add categories below to tidy this up at source.
          </Basis>
          {groupedRows.length ? (
            <RankedBars
              data={[
                ...groupedRows.map(([label, v]) => ({
                  key: label,
                  label,
                  value: v.count,
                  hint: `${formatMoney(v.value, "GBP")} of pipeline`,
                  caption: <>{formatMoney(v.value, "GBP")}</>,
                })),
                ...(unrecorded
                  ? [
                      {
                        key: "__unrecorded",
                        label: "No reason recorded",
                        value: unrecorded,
                        hint: "These are not distributed across the reasons above.",
                      },
                    ]
                  : []),
              ]}
            />
          ) : (
            <Empty
              title="No reasons recorded"
              detail="Lost deals carry a free-text reason field. Until it is filled in, this screen has nothing to group."
            />
          )}
        </Card>

        <Card>
          <CardHeader
            title="Your categories"
            description="Your own words, because 'lost on price' means something different in every business."
          />
          <SaveLossReason />
          {reasons.length ? (
            <ul className="mt-4 flex flex-col divide-y divide-line border-t border-line">
              {reasons.map((r) => {
                const meta = ADDRESSABLE[r.isAddressable] ?? ADDRESSABLE.unknown;
                return (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-[12.5px] font-medium">{r.label}</span>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-3 text-[12.5px] text-faint">None yet.</p>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Recent losses" />
        {lostDeals.length ? (
          <TableWrap>
              <thead>
                <tr>
                  <Th>Deal</Th>
                  <Th>Reason recorded</Th>
                  <Th align="right">Value</Th>
                  <Th align="right">Closed</Th>
                </tr>
              </thead>
              <tbody>
                {lostDeals.map((d) => (
                  <tr key={d.id} className="border-t border-line">
                    <Td>
                      <p className="text-[13px] font-medium">{d.name}</p>
                      <p className="text-[11.5px] text-muted">{d.companyName ?? "No company"}</p>
                    </Td>
                    <Td>
                      {d.lostReason ? (
                        <span className="text-[12.5px]">{d.lostReason}</span>
                      ) : (
                        <span className="text-[12px] text-faint">not recorded</span>
                      )}
                    </Td>
                    <Td align="right">
                      <span className="tnum text-[13px]">{formatMoney(d.value ?? 0, "GBP")}</span>
                    </Td>
                    <Td align="right">
                      <span className="text-[12.5px] text-muted">{formatDate(d.closedAt)}</span>
                    </Td>
                  </tr>
                ))}
              </tbody>
          </TableWrap>
        ) : (
          <Empty title="No lost deals" detail="Nothing has been marked lost yet." />
        )}
      </Card>
    </>
  );
}
