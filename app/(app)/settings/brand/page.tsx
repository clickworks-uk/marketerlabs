import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { brandProfiles, services } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { deleteServiceAction, saveBrandAction, saveServiceAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Field,
  Notice,
  PageHeader,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatMoney, humanise } from "@/lib/format";

export default async function BrandSettingsPage() {
  const session = await requireSession();
  const db = await getDb();

  const [profileRows, serviceRows] = await Promise.all([
    db.select().from(brandProfiles).where(eq(brandProfiles.organisationId, session.organisationId)).limit(1),
    db.select().from(services).where(eq(services.organisationId, session.organisationId)),
  ]);

  const profile = profileRows[0];
  const icp = profile?.idealCustomerProfile;

  return (
    <>
      <PageHeader
        eyebrow="Settings"
        title="Brand & Services"
        description="This record is the boundary of what the AI may say. Scoring, research, outreach and the sales agent are all grounded in it, and none of them may exceed it."
      />

      <Notice tone="info" title="Why this matters more than it looks">
        Everything the platform generates is written from these fields. An approved claim is the only kind of claim
        outreach may make. A service with no quotable price is a service whose price the AI will never state. The
        ideal customer profile is what every lead score is measured against.
      </Notice>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Brand profile" />
            <form action={saveBrandAction} className="grid gap-3 sm:grid-cols-2">
              <Field label="Company name" htmlFor="companyName">
                <input id="companyName" name="companyName" defaultValue={profile?.companyName ?? ""} className={inputClass} required />
              </Field>
              <Field label="Website" htmlFor="website">
                <input id="website" name="website" defaultValue={profile?.website ?? ""} className={inputClass} />
              </Field>
              <div className="sm:col-span-2">
                <Field
                  label="What the business does"
                  htmlFor="summary"
                  hint="Written to follow your company name in a sentence, e.g. “Clickworks designs and builds websites for…”."
                >
                  <textarea id="summary" name="summary" rows={2} defaultValue={profile?.summary ?? ""} className={`${inputClass} resize-y`} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Positioning" htmlFor="positioning">
                  <textarea id="positioning" name="positioning" rows={2} defaultValue={profile?.positioning ?? ""} className={`${inputClass} resize-y`} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Tone of voice" htmlFor="toneOfVoice">
                  <input id="toneOfVoice" name="toneOfVoice" defaultValue={profile?.toneOfVoice ?? ""} className={inputClass} placeholder="Plain, direct, no jargon." />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field
                  label="Approved claims"
                  htmlFor="approvedClaims"
                  hint="One per line. The AI may make these claims and no others about your business."
                >
                  <textarea
                    id="approvedClaims"
                    name="approvedClaims"
                    rows={4}
                    defaultValue={(profile?.approvedClaims ?? []).join("\n")}
                    className={`${inputClass} resize-y`}
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field
                  label="Never say"
                  htmlFor="prohibitedClaims"
                  hint="One per line. Generated copy containing any of these is rejected outright."
                >
                  <textarea
                    id="prohibitedClaims"
                    name="prohibitedClaims"
                    rows={3}
                    defaultValue={(profile?.prohibitedClaims ?? []).join("\n")}
                    className={`${inputClass} resize-y`}
                    placeholder={"guaranteed first page\nnumber one on Google"}
                  />
                </Field>
              </div>

              <div className="sm:col-span-2 border-t border-line pt-3">
                <h3 className="mb-2 text-[13px] font-semibold">Ideal customer profile</h3>
                <p className="mb-3 text-[12px] text-muted">
                  Every lead score is measured against this. Leave a field blank and the matching dimension scores
                  neutral and says so, rather than guessing.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Industries" htmlFor="icpIndustries" hint="Comma separated">
                    <input id="icpIndustries" name="icpIndustries" defaultValue={icp?.industries?.join(", ") ?? ""} className={inputClass} />
                  </Field>
                  <Field label="Countries" htmlFor="icpCountries" hint="ISO codes">
                    <input id="icpCountries" name="icpCountries" defaultValue={icp?.countries?.join(", ") ?? ""} className={inputClass} />
                  </Field>
                  <Field label="Regions" htmlFor="icpRegions">
                    <input id="icpRegions" name="icpRegions" defaultValue={icp?.regions?.join(", ") ?? ""} className={inputClass} />
                  </Field>
                  <Field label="Cities" htmlFor="icpCities">
                    <input id="icpCities" name="icpCities" defaultValue={icp?.cities?.join(", ") ?? ""} className={inputClass} />
                  </Field>
                  <Field label="Employees" htmlFor="icpEmployeeMin">
                    <div className="flex items-center gap-2">
                      <input id="icpEmployeeMin" name="icpEmployeeMin" type="number" min={0} defaultValue={icp?.employeeMin ?? ""} className={inputClass} />
                      <span className="text-faint">to</span>
                      <input name="icpEmployeeMax" type="number" min={0} defaultValue={icp?.employeeMax ?? ""} className={inputClass} />
                    </div>
                  </Field>
                  <Field label="Revenue (£)" htmlFor="icpRevenueMin">
                    <div className="flex items-center gap-2">
                      <input id="icpRevenueMin" name="icpRevenueMin" type="number" min={0} defaultValue={icp?.revenueMin ?? ""} className={inputClass} />
                      <span className="text-faint">to</span>
                      <input name="icpRevenueMax" type="number" min={0} defaultValue={icp?.revenueMax ?? ""} className={inputClass} />
                    </div>
                  </Field>
                  <Field label="Seniority you sell to" htmlFor="icpSeniorities">
                    <input id="icpSeniorities" name="icpSeniorities" defaultValue={icp?.seniorities?.join(", ") ?? ""} className={inputClass} placeholder="owner, founder, c_level, director" />
                  </Field>
                  <Field label="Notes" htmlFor="icpNotes">
                    <input id="icpNotes" name="icpNotes" defaultValue={icp?.notes ?? ""} className={inputClass} />
                  </Field>
                </div>
              </div>

              <div className="sm:col-span-2">
                <button type="submit" className={buttonClass("primary")}>Save brand profile</button>
              </div>
            </form>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Services" description="The only offers the AI may recommend." />
            <ul className="flex flex-col gap-2">
              {serviceRows.map((service) => (
                <li key={service.id} className="rounded-card border border-line bg-sunken p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12.5px] font-semibold">{service.name}</span>
                    <Badge tone={service.isActive ? "positive" : "neutral"}>{service.isActive ? "active" : "paused"}</Badge>
                  </div>
                  {service.description ? (
                    <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{service.description}</p>
                  ) : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {service.priceFrom ? (
                      <Badge tone={service.priceIsQuotable ? "caution" : "neutral"}>
                        {service.priceIsQuotable
                          ? `may quote ${formatMoney(service.priceFrom, service.priceCurrency)}`
                          : `${formatMoney(service.priceFrom, service.priceCurrency)} — never quoted`}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">price on application</Badge>
                    )}
                    <Badge tone="neutral">{humanise(service.priceModel)}</Badge>
                  </div>
                  {service.solvesFor.length > 0 && (
                    <p className="mt-1 text-[11px] text-faint">Solves: {service.solvesFor.join(", ")}</p>
                  )}
                  <form action={deleteServiceAction} className="mt-1.5">
                    <input type="hidden" name="serviceId" value={service.id} />
                    <button type="submit" className={buttonClass("ghost", "text-[11.5px]")}>Remove</button>
                  </form>
                </li>
              ))}
            </ul>

            <form action={saveServiceAction} className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
              <Field label="Service name" htmlFor="serviceName">
                <input id="serviceName" name="name" required className={inputClass} placeholder="Website design and build" />
              </Field>
              <Field label="Description" htmlFor="serviceDescription">
                <textarea id="serviceDescription" name="description" rows={2} className={`${inputClass} resize-y`} />
              </Field>
              <Field
                label="Problems it solves"
                htmlFor="solvesFor"
                hint="Comma separated. Matched against research findings — e.g. seo, website, performance, accessibility, content."
              >
                <input id="solvesFor" name="solvesFor" className={inputClass} placeholder="website, performance, seo" />
              </Field>
              <Field label="Ideal industries" htmlFor="idealIndustries">
                <input id="idealIndustries" name="idealIndustries" className={inputClass} placeholder="Automotive, Trades" />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Price from (£)" htmlFor="priceFrom">
                  <input id="priceFrom" name="priceFrom" type="number" min={0} className={inputClass} />
                </Field>
                <Field label="Model" htmlFor="priceModel">
                  <select id="priceModel" name="priceModel" className={selectClass}>
                    <option value="on_application">On application</option>
                    <option value="one_off">One off</option>
                    <option value="monthly">Monthly</option>
                    <option value="retainer">Retainer</option>
                    <option value="day_rate">Day rate</option>
                  </select>
                </Field>
              </div>
              <label className="flex items-start gap-2 text-[12px]">
                <input type="checkbox" name="priceIsQuotable" className="mt-0.5 accent-[var(--accent)]" />
                <span>
                  The AI may state this price without asking
                  <span className="block text-[11px] text-faint">
                    Leave this off and the agent routes any pricing question to a person instead.
                  </span>
                </span>
              </label>
              <button type="submit" className={buttonClass()}>Add service</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
