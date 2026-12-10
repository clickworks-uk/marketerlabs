import Link from "next/link";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { campaignSteps, campaigns, stepVariants } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { stepCountForCampaign } from "@/lib/db/subqueries";
import { updateVariantAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  LinkButton,
  Notice,
  PageHeader,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { PERSONALISATION_VARIABLES } from "@/lib/outbound/engine";
import { formatNumber, humanise } from "@/lib/format";

export default async function SequencesPage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const db = await getDb();

  const campaignRows = await db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      steps: stepCountForCampaign(),
    })
    .from(campaigns)
    .where(eq(campaigns.organisationId, session.organisationId))
    .orderBy(desc(campaigns.createdAt));

  const selectedId = params.campaign ?? campaignRows.find((c) => c.steps > 0)?.id ?? campaignRows[0]?.id;
  const selected = campaignRows.find((c) => c.id === selectedId);

  const steps = selectedId
    ? await db.select().from(campaignSteps).where(eq(campaignSteps.campaignId, selectedId)).orderBy(asc(campaignSteps.stepNumber))
    : [];
  const stepIds = steps.map((s) => s.id);
  const variants = stepIds.length
    ? await db.select().from(stepVariants).where(sql`${stepVariants.stepId} in ${stepIds}`).orderBy(asc(stepVariants.label))
    : [];

  return (
    <>
      <PageHeader
        eyebrow="Outbound"
        title="Sequence Builder"
        description="Write and edit every email in a sequence. Variants are weighted for A/B testing; an inactive variant is never sent."
        actions={selectedId ? <LinkButton href={`/campaigns/${selectedId}`}>Open campaign</LinkButton> : null}
      />

      {!campaignRows.length ? (
        <Card>
          <Empty
            title="No campaigns yet"
            detail="A sequence belongs to a campaign. Create one first, then generate or write its emails."
            action={<LinkButton href="/campaigns" variant="primary">Create a campaign</LinkButton>}
          />
        </Card>
      ) : (
        <>
          <Card>
            <form className="flex flex-wrap items-end gap-2">
              <Field label="Campaign" htmlFor="campaign">
                <select id="campaign" name="campaign" defaultValue={selectedId} className={`${inputClass} pr-7`}>
                  {campaignRows.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {humanise(c.status)} ({c.steps} step{c.steps === 1 ? "" : "s"})
                    </option>
                  ))}
                </select>
              </Field>
              <button type="submit" className={buttonClass()}>
                Open
              </button>
            </form>
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-4">
            <div className="flex flex-col gap-4 lg:col-span-3">
              {!steps.length ? (
                <Card>
                  <Empty
                    title="This campaign has no steps"
                    detail="Generate a sequence from the campaign page — it writes copy grounded in your brand profile and evidenced research."
                    action={selectedId ? <LinkButton href={`/campaigns/${selectedId}`} variant="primary">Generate a sequence</LinkButton> : null}
                  />
                </Card>
              ) : (
                steps.map((step) => {
                  const stepVariantRows = variants.filter((v) => v.stepId === step.id);
                  return (
                    <Card key={step.id}>
                      <CardHeader
                        title={`Step ${step.stepNumber}${step.label ? ` — ${step.label}` : ""}`}
                        description={
                          step.delayDays === 0
                            ? "Sent as soon as the prospect is enrolled and the sending window is open."
                            : `Sent ${step.delayDays} day${step.delayDays === 1 ? "" : "s"} after the previous step, if they have not replied.`
                        }
                        action={step.stopOnReply ? <Badge tone="positive">stops on reply</Badge> : null}
                      />
                      <div className="flex flex-col gap-3">
                        {stepVariantRows.map((variant) => (
                          <form key={variant.id} action={updateVariantAction} className="rounded-card border border-line bg-sunken p-3">
                            <input type="hidden" name="variantId" value={variant.id} />
                            <input type="hidden" name="returnTo" value={`/sequences?campaign=${selectedId}`} />

                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5">
                                <Badge tone="accent">Variant {variant.label}</Badge>
                                {variant.style ? <Badge tone="neutral">{variant.style}</Badge> : null}
                                <Badge tone={variant.generatedBy === "human" ? "neutral" : "info"}>
                                  {variant.generatedBy === "ai"
                                    ? "written by AI"
                                    : variant.generatedBy === "ai_edited"
                                      ? "AI, edited by hand"
                                      : "written by hand"}
                                </Badge>
                              </span>
                              <span className="flex items-center gap-3">
                                <label className="flex items-center gap-1.5 text-[11.5px]">
                                  Weight
                                  <input
                                    name="weight"
                                    type="number"
                                    min={0}
                                    max={100}
                                    defaultValue={variant.weight}
                                    className={`${inputClass} w-16 px-1.5 py-1`}
                                  />
                                </label>
                                <label className="flex items-center gap-1.5 text-[11.5px]">
                                  <input
                                    type="checkbox"
                                    name="isActive"
                                    defaultChecked={variant.isActive}
                                    className="accent-[var(--accent)]"
                                  />
                                  Active
                                </label>
                              </span>
                            </div>

                            <Field label="Subject" htmlFor={`subject-${variant.id}`}>
                              <input
                                id={`subject-${variant.id}`}
                                name="subject"
                                defaultValue={variant.subject ?? ""}
                                className={inputClass}
                              />
                            </Field>

                            <div className="mt-2">
                              <Field label="Body" htmlFor={`body-${variant.id}`}>
                                <textarea
                                  id={`body-${variant.id}`}
                                  name="body"
                                  rows={12}
                                  defaultValue={variant.body}
                                  className={`${inputClass} resize-y font-mono text-[12px] leading-relaxed`}
                                />
                              </Field>
                            </div>

                            {!variant.body.includes("{{unsubscribe}}") && (
                              <div className="mt-2">
                                <Notice tone="critical" title="No unsubscribe token">
                                  This variant does not contain <code className="font-mono">{"{{unsubscribe}}"}</code>.
                                  Every message must carry a working one-click opt-out. Add the token and it will be
                                  replaced with a unique link at send time.
                                </Notice>
                              </div>
                            )}

                            <div className="mt-2">
                              <button type="submit" className={buttonClass()}>
                                Save variant {variant.label}
                              </button>
                            </div>
                          </form>
                        ))}
                      </div>
                    </Card>
                  );
                })
              )}
            </div>

            <div className="flex flex-col gap-4">
              <Card>
                <CardHeader title="Variables" />
                <ul className="flex flex-col gap-1">
                  {PERSONALISATION_VARIABLES.map((v) => (
                    <li key={v.token} className="text-[11.5px]">
                      <code className="font-mono text-accent">{`{{${v.token}}}`}</code>
                      <div className="text-faint">{v.description}</div>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card>
                <CardHeader title="What the writer will not do" />
                <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] leading-snug text-muted">
                  <li>Claim a previous conversation, meeting, referral or mutual connection.</li>
                  <li>Say it has used, bought from or visited the recipient&apos;s business.</li>
                  <li>State a price unless that service is marked quotable in your brand settings.</li>
                  <li>Promise a ranking, a revenue figure or a guaranteed outcome.</li>
                  <li>Assert a weakness in their business that research did not evidence.</li>
                </ul>
                <p className="mt-2 text-[11.5px] leading-snug text-faint">
                  Generated copy is checked against each of these mechanically. If a check fails, the generated version
                  is discarded and the plainer template output is used instead.
                </p>
              </Card>

              {selected ? (
                <Card>
                  <CardHeader title="Campaign" />
                  <p className="text-[12.5px] font-medium">{selected.name}</p>
                  <p className="mt-0.5 text-[12px] text-muted">
                    {humanise(selected.status)} · {formatNumber(selected.steps)} step{selected.steps === 1 ? "" : "s"}
                  </p>
                  <div className="mt-2">
                    <Link href={`/campaigns/${selected.id}`} className={buttonClass("secondary", "text-[12px]")}>
                      Open campaign
                    </Link>
                  </div>
                </Card>
              ) : null}
            </div>
          </div>
        </>
      )}
    </>
  );
}
