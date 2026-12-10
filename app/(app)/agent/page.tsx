import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { pendingAgentActions, recentAgentRuns } from "@/lib/services/sales-agent";
import { decideAgentActionAction } from "@/app/actions";
import { brandContext } from "@/lib/services/session";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  EngineBadge,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  buttonClass,
} from "@/components/ui";
import { formatDateTime, formatNumber, humanise } from "@/lib/format";
import { RunAgent } from "./agent-client";

/** Actions the agent may never carry out on its own authority. */
const AUTHORISATION_REQUIRED: Record<string, string> = {
  quote_price: "Stating a price commits your business to a number.",
  offer_discount: "A discount is a commercial decision, not a drafting one.",
  agree_terms: "Contractual terms must be agreed by a person.",
  create_opportunity: "Creating an opportunity records a commitment and changes your forecast.",
  prepare_meeting: "Writing to a calendar changes someone's diary.",
};

export default async function AgentPage() {
  const session = await requireSession();
  const [actions, runs, brand] = await Promise.all([
    pendingAgentActions(session.organisationId),
    recentAgentRuns(session.organisationId, 8),
    brandContext(session.organisationId),
  ]);

  const needsAuthorisation = actions.filter((a) => a.needsHumanAuthorisation);
  const proposals = actions.filter((a) => !a.needsHumanAuthorisation);
  const quotableServices = brand.services.filter((s) => s.priceIsQuotable);

  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="AI Sales Agent"
        description="It identifies prospects, researches them, qualifies them, recommends an offer and drafts replies. Everything that commits your business comes back here for a decision."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Awaiting authorisation" value={formatNumber(needsAuthorisation.length)} tone={needsAuthorisation.length ? "caution" : "neutral"} />
        <Stat label="Recommendations" value={formatNumber(proposals.length)} tone={proposals.length ? "accent" : "neutral"} />
        <Stat label="Runs" value={formatNumber(runs.length)} />
        <Stat
          label="Quotable services"
          value={`${formatNumber(quotableServices.length)} of ${formatNumber(brand.services.length)}`}
          sub="the only prices it may state"
          tone={quotableServices.length ? "info" : "neutral"}
        />
      </div>

      <Notice tone="info" title="What the agent is not allowed to do">
        It cannot send an email, promise a price, offer a discount, agree a deadline or a contractual term, or create
        an opportunity on its own. Those arrive here as proposals and take effect only once you approve them. It may
        only recommend the services recorded in your brand profile, and may only state a price for the{" "}
        {quotableServices.length ? (
          <>
            {quotableServices.length} service{quotableServices.length === 1 ? "" : "s"} you have marked quotable (
            {quotableServices.map((s) => s.name).join(", ")})
          </>
        ) : (
          <>none that you have marked quotable — so it will never state a price at all</>
        )}
        .
      </Notice>

      <div className="mt-4">
        <RunAgent />
      </div>

      {needsAuthorisation.length > 0 && (
        <div className="mt-4">
          <Card>
            <CardHeader
              title="Needs your authorisation"
              description="These change something outside this screen, so the agent stopped and asked."
            />
            <ul className="flex flex-col gap-2">
              {needsAuthorisation.map((action) => (
                <li key={action.id} className="relative overflow-hidden rounded-card border border-caution/40 bg-caution-soft py-3 pl-4 pr-3">
                  <Stripe tone="caution" />
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="caution">{humanise(action.kind)}</Badge>
                        {action.companyName ? (
                          <Link href={`/companies/${action.companyId}`} className="text-[12px] underline underline-offset-2">
                            {action.companyName}
                          </Link>
                        ) : null}
                        <span className="text-[11px] text-faint">{formatDateTime(action.createdAt)}</span>
                      </div>
                      <p className="mt-1 max-w-[80ch] text-[12.5px] leading-snug">{action.rationale}</p>
                      {AUTHORISATION_REQUIRED[action.kind] ? (
                        <p className="mt-1 text-[11.5px] italic text-muted">
                          Why you are being asked: {AUTHORISATION_REQUIRED[action.kind]}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <form action={decideAgentActionAction}>
                        <input type="hidden" name="actionId" value={action.id} />
                        <input type="hidden" name="decision" value="approve" />
                        <button type="submit" className={buttonClass("primary")}>Approve</button>
                      </form>
                      <form action={decideAgentActionAction}>
                        <input type="hidden" name="actionId" value={action.id} />
                        <input type="hidden" name="decision" value="reject" />
                        <button type="submit" className={buttonClass("ghost")}>Reject</button>
                      </form>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Recommendations" description="Approving one creates a task so the work is tracked." />
            {!proposals.length ? (
              <Empty
                title="No open recommendations"
                detail="Run the agent above. It will look at unscored and unresearched companies first, then work the inbox."
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {proposals.map((action) => (
                  <li key={action.id} className="relative overflow-hidden rounded-card border border-line bg-sunken py-2.5 pl-4 pr-3">
                    <Stripe tone="accent" />
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="accent">{humanise(action.kind)}</Badge>
                          {action.companyName ? (
                            <Link href={`/companies/${action.companyId}`} className="text-[12px] underline underline-offset-2">
                              {action.companyName}
                            </Link>
                          ) : null}
                        </div>
                        <p className="mt-1 max-w-[80ch] text-[12.5px] leading-snug">{action.rationale}</p>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <form action={decideAgentActionAction}>
                          <input type="hidden" name="actionId" value={action.id} />
                          <input type="hidden" name="decision" value="approve" />
                          <button type="submit" className={buttonClass("secondary", "text-[12px]")}>Accept</button>
                        </form>
                        <form action={decideAgentActionAction}>
                          <input type="hidden" name="actionId" value={action.id} />
                          <input type="hidden" name="decision" value="reject" />
                          <button type="submit" className={buttonClass("ghost", "text-[12px]")}>Dismiss</button>
                        </form>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Recent runs" />
            {!runs.length ? (
              <p className="text-[12.5px] text-muted">The agent has not run yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line/60">
                {runs.map((run) => (
                  <li key={run.id} className="py-2 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[12.5px] font-medium">{run.goal}</span>
                      <EngineBadge engine={run.engine} />
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">{run.summary}</p>
                    <p className="text-[10.5px] text-faint">
                      {humanise(run.trigger)} · {formatDateTime(run.startedAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Where it gets its facts" />
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] leading-snug text-muted">
              <li>
                Your brand profile: what your business does, the claims you have approved, and the wording you have
                forbidden.
              </li>
              <li>Your services, and only those — it cannot invent an offer you do not sell.</li>
              <li>Evidenced research observations. Hypotheses are never passed into anything a prospect will read.</li>
              <li>Lead scores, with the data behind each dimension.</li>
            </ul>
            <p className="mt-2 text-[11.5px] leading-snug text-faint">
              <Link href="/settings/brand" className="underline underline-offset-2 hover:text-ink">
                Edit the brand profile
              </Link>{" "}
              to change what it is allowed to say.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
