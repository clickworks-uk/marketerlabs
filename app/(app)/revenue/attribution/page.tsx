import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { attribution } from "@/lib/services/revenue";
import { Basis, RateFigure, RankedBars } from "@/components/revenue";
import { Badge, Card, CardHeader, Empty, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { daysAgo, formatMoney, formatNumber } from "@/lib/format";

export const dynamic = "force-dynamic";

const WINDOWS = [
  { days: 0, label: "All time" },
  { days: 90, label: "Last 90 days" },
  { days: 365, label: "Last 12 months" },
];

const BASIS: Record<string, { label: string; tone: "accent" | "info" | "neutral"; detail: string }> = {
  recorded_campaign: {
    label: "Recorded campaign",
    tone: "accent",
    detail: "The deal carries the campaign it came from, recorded when the deal was created.",
  },
  recorded_thread: {
    label: "Recorded reply",
    tone: "info",
    detail: "The deal was created from a reply in the Master Inbox, so the thread links them.",
  },
  declared_source: {
    label: "Declared by a user",
    tone: "neutral",
    detail: "Someone typed the source in. It is their account of where the deal came from, not something observed.",
  },
  unattributed: {
    label: "Unattributed",
    tone: "neutral",
    detail: "Nothing links this deal to a source. It is shown rather than hidden, because hiding it would inflate everything else.",
  },
};

export default async function AttributionPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const params = await searchParams;
  const session = await requireSession();

  const days = Number(params.days ?? 0);
  const since = Number.isFinite(days) && days > 0 ? daysAgo(days) : undefined;

  const result = await attribution({ organisationId: session.organisationId, since });
  const attributed = result.rows.filter((r) => r.basis !== "unattributed");
  const totalWon = result.rows.reduce((t, r) => t + r.wonValue, 0);
  const credits = result.rows.reduce((t, r) => t + r.creditsSpent, 0);

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Attribution"
        description="Where revenue came from, and on what evidence. Every row says how the link between the deal and the source was established."
      />

      <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-card border border-line bg-raised px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Deals created</span>
        {WINDOWS.map((w) => (
          <Link
            key={w.days}
            href={w.days ? `/revenue/attribution?days=${w.days}` : "/revenue/attribution"}
            aria-current={days === w.days ? "page" : undefined}
            className={`rounded-card px-2 py-1 text-[12px] ${
              days === w.days ? "bg-accent-soft font-semibold text-accent" : "text-muted hover:bg-inset"
            }`}
          >
            {w.label}
          </Link>
        ))}
      </div>

      <Notice tone="info" title="This is single-touch attribution, and that is a choice">
        {result.model}
      </Notice>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Won revenue in view" value={formatMoney(totalWon, "GBP")} />
        <Stat
          label="Unattributed"
          value={formatMoney(result.unattributedValue, "GBP")}
          tone={result.unattributedValue > 0 ? "caution" : "neutral"}
          sub={
            result.unattributedValue > 0
              ? "Shown, not hidden — hiding it would flatter every other row"
              : "Every deal has a recorded source"
          }
        />
        <Stat label="Credits tied to a source" value={formatNumber(credits)} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardHeader title="Won revenue by source" description="Bar length is won revenue." />
          <Basis>
            A source with no won deals still appears, at zero, so a campaign that has produced nothing is visible
            rather than absent.
          </Basis>
          {result.rows.length ? (
            <RankedBars
              data={result.rows.map((r) => ({
                key: r.key,
                label: r.label,
                value: r.wonValue,
                display: formatMoney(r.wonValue, "GBP"),
                hint: BASIS[r.basis]?.detail,
                caption: (
                  <>
                    {formatNumber(r.wonCount)} won · {formatNumber(r.openCount)} open ·{" "}
                    {formatMoney(r.openValue, "GBP")} in play
                  </>
                ),
              }))}
            />
          ) : (
            <Empty title="No deals in this period" detail="Widen the period, or create an opportunity from a reply." />
          )}
        </Card>

        <Card>
          <CardHeader title="Every source, with its evidence" />
          <TableWrap>
              <thead>
                <tr>
                  <Th>Source</Th>
                  <Th align="right">Won</Th>
                  <Th align="right">Open</Th>
                  <Th align="right">Win rate</Th>
                  <Th align="right">Credits</Th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => {
                  const meta = BASIS[r.basis] ?? BASIS.unattributed;
                  return (
                    <tr key={r.key} className="border-t border-line align-top">
                      <Td>
                        <p className="text-[13px] font-medium">{r.label}</p>
                        <p className="mt-1">
                          <Badge tone={meta.tone} title={meta.detail}>
                            {meta.label}
                          </Badge>
                        </p>
                      </Td>
                      <Td align="right">
                        <span className="tnum text-[13px] font-semibold">{formatMoney(r.wonValue, "GBP")}</span>
                        <p className="tnum text-[11.5px] text-muted">
                          {formatNumber(r.wonCount)} {r.wonCount === 1 ? "deal" : "deals"}
                        </p>
                      </Td>
                      <Td align="right">
                        <span className="tnum text-[13px]">{formatMoney(r.openValue, "GBP")}</span>
                        <p className="tnum text-[11.5px] text-muted">{formatNumber(r.openCount)}</p>
                      </Td>
                      <Td align="right">
                        <RateFigure rate={r.winRate} />
                      </Td>
                      <Td align="right">
                        <span className="tnum text-[13px]">{formatNumber(r.creditsSpent)}</span>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
          </TableWrap>
          <p className="mt-3 border-t border-line pt-2 text-[11.5px] leading-relaxed text-faint">
            Credits are shown rather than money because the platform knows what a credit buys, not what a credit costs
            you — that depends on your plan. A cost per won deal in pounds would be an invention.
          </p>
        </Card>
      </div>

      {attributed.length === 0 && result.rows.length > 0 ? (
        <div className="mt-4">
          <Notice tone="caution" title="Nothing in this view is attributable">
            Every deal here was entered directly, with no campaign or reply recorded against it. Creating opportunities
            from the Master Inbox, rather than by hand, is what makes this screen say anything.
          </Notice>
        </div>
      ) : null}
    </>
  );
}
