import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { stageProbabilities } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { MINIMUM_FOR_A_RATE, forecast } from "@/lib/services/revenue";
import { Basis, MagnitudeChip, RankedBars } from "@/components/revenue";
import { Badge, Card, CardHeader, Notice, PageHeader, Stat, TableWrap, Td, Th } from "@/components/ui";
import { DeriveWeights, SetWeight } from "../revenue-client";
import { formatDate, formatMoney, formatNumber, formatPercent, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const BASIS_LABEL: Record<string, { label: string; tone: "neutral" | "caution" | "accent" | "info" }> = {
  platform_default: { label: "Platform default", tone: "caution" },
  derived_from_history: { label: "Your history", tone: "accent" },
  set_by_user: { label: "Set by you", tone: "info" },
};

export default async function ForecastPage() {
  const session = await requireSession();
  const db = await getDb();

  const [fc, stored] = await Promise.all([
    forecast(session.organisationId),
    db
      .select()
      .from(stageProbabilities)
      .where(eq(stageProbabilities.organisationId, session.organisationId)),
  ]);

  const notesByStage = new Map(stored.map((s) => [s.stage, s]));
  const withPipeline = fc.stages.filter((s) => s.count > 0);

  return (
    <>
      <PageHeader
        eyebrow="Revenue intelligence"
        title="Forecast"
        description="Open pipeline weighted by the chance each stage actually closes. A weighted forecast is only as good as its weights, so every weight here says where it came from."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Open pipeline" value={formatMoney(fc.openValue, "GBP")} />
        <Stat
          label="Weighted"
          value={formatMoney(fc.weightedValue, "GBP")}
          tone={fc.allDefaults ? "caution" : "accent"}
        />
        <Stat
          label="Closed deals behind the weights"
          value={formatNumber(fc.closedDeals)}
          sub={fc.closedDeals < MINIMUM_FOR_A_RATE ? `Fewer than the ${MINIMUM_FOR_A_RATE} needed to derive any` : undefined}
          tone={fc.closedDeals < MINIMUM_FOR_A_RATE ? "caution" : "neutral"}
        />
      </div>

      <Notice tone={fc.allDefaults ? "caution" : "info"} title="What this number is">
        {fc.caveat}
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        <Card>
          <CardHeader
            title="Weighted value by stage"
            description="Bar length is the weighted value. The chip beside each weight shows its size in three bands."
          />
          <Basis>
            Nothing here is a prediction of a date. It is the open value of each stage multiplied by that stage&rsquo;s
            weight — useful for comparing stages, and only as trustworthy as the weights in the table beside it.
          </Basis>
          {withPipeline.length ? (
            <RankedBars
              data={withPipeline.map((s) => ({
                key: s.stage,
                label: s.label,
                value: s.weighted,
                display: formatMoney(s.weighted, "GBP"),
                hint: `${formatNumber(s.count)} ${s.count === 1 ? "deal" : "deals"} worth ${formatMoney(s.value, "GBP")}, weighted at ${formatPercent(s.probability, 0)}`,
                caption: (
                  <>
                    {formatNumber(s.count)} {s.count === 1 ? "deal" : "deals"} · {formatMoney(s.value, "GBP")} open ·{" "}
                    {formatPercent(s.probability, 0)}{" "}
                    <span className="text-faint">({BASIS_LABEL[s.basis]?.label.toLowerCase()})</span>
                  </>
                ),
              }))}
            />
          ) : (
            <p className="text-[12.5px] text-faint">No open deals, so there is nothing to weight.</p>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Where each weight came from" />
            <TableWrap>
                  <thead>
                  <tr>
                    <Th>Stage</Th>
                    <Th align="right">Weight</Th>
                    <Th>Basis</Th>
                  </tr>
                </thead>
                <tbody>
                  {fc.stages.map((s) => {
                    const meta = BASIS_LABEL[s.basis] ?? BASIS_LABEL.platform_default;
                    const note = notesByStage.get(s.stage);
                    return (
                      <tr key={s.stage} className="border-t border-line align-top">
                        <Td>
                          <span className="text-[13px]">{s.label}</span>
                        </Td>
                        <Td align="right">
                          <MagnitudeChip
                            value={s.probability}
                            title={`${formatPercent(s.probability, 0)} of deals at this stage are expected to close`}
                          >
                            {formatPercent(s.probability, 0)}
                          </MagnitudeChip>
                        </Td>
                        <Td>
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          {s.derivedFromDeals !== null ? (
                            <p className="mt-1 text-[11.5px] text-muted">
                              from {formatNumber(s.derivedFromDeals)} {s.derivedFromDeals === 1 ? "deal" : "deals"}
                            </p>
                          ) : null}
                          {note?.note ? <p className="mt-1 max-w-[28ch] text-[11.5px] text-muted">{note.note}</p> : null}
                          {note?.updatedAt && s.basis !== "platform_default" ? (
                            <p className="mt-0.5 text-[11px] text-faint">{formatDate(note.updatedAt)}</p>
                          ) : null}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableWrap>
          </Card>

          <Card>
            <CardHeader
              title="Replace the defaults"
              description="Derived from outcomes, or set by hand and labelled as yours."
            />
            <DeriveWeights closedDeals={fc.closedDeals} />
            <div className="mt-4 border-t border-line pt-4">
              <SetWeight />
            </div>
          </Card>
        </div>
      </div>

      <Card className="mt-4">
        <CardHeader title="What a forecast here will not do" />
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[12.5px] leading-relaxed text-muted">
          <li>
            It will not predict a close date. The platform knows when deals moved, not when a buyer&rsquo;s budget
            opens.
          </li>
          <li>
            It will not derive a weight from fewer than {MINIMUM_FOR_A_RATE} deals that reached the stage. A weight from
            three deals is a coincidence with a percentage sign on it.
          </li>
          <li>
            It will not quietly upgrade a default to look derived. {humanise("platform_default")} stays on the row until
            your own history replaces it.
          </li>
        </ul>
      </Card>
    </>
  );
}
