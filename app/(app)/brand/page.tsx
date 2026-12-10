import Link from "next/link";
import { requireSession } from "@/lib/services/session";
import { brandIntelligence, brandReadiness } from "@/lib/services/brand";
import { saveBrandAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Field,
  LinkButton,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { formatNumber } from "@/lib/format";

export default async function BrandPage() {
  const session = await requireSession();
  const [brand, readiness] = await Promise.all([
    brandIntelligence(session.organisationId),
    brandReadiness(session.organisationId),
  ]);

  const profile = brand.profile;
  const icp = profile?.idealCustomerProfile;
  const freeTextClaims = profile?.approvedClaims ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Brand Profile"
        description="This record is the boundary of what the platform may say about your business. Outreach, replies, lead-score narratives and the sales agent are all written from it and none of them may exceed it."
        actions={<LinkButton href="/brand/audit" variant="primary">Audit your website</LinkButton>}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label="Ready"
          value={`${readiness.done} / ${readiness.total}`}
          tone={readiness.done === readiness.total ? "positive" : readiness.done >= 5 ? "info" : "caution"}
          sub="things that change what the platform can do"
        />
        <Stat
          label="Usable claims"
          value={formatNumber(brand.usableClaims.length)}
          tone={brand.usableClaims.length ? "positive" : "caution"}
          sub={`of ${formatNumber(brand.claims.length)} recorded`}
        />
        <Stat label="Messaging pillars" value={formatNumber(brand.pillars.length)} />
        <Stat
          label="Voice"
          value={brand.voice?.measurements ? "Profiled" : "Not profiled"}
          tone={brand.voice?.measurements ? "positive" : "neutral"}
          sub={brand.voice ? `from ${formatNumber(brand.voice.derivedFromSamples)} sample(s)` : "add writing samples"}
        />
      </div>

      {readiness.done < readiness.total && (
        <div className="mb-4">
          <Card>
            <CardHeader
              title="What is still missing"
              description="Each of these changes what the platform can actually do, rather than making a score go up."
            />
            <ul className="flex flex-col gap-2">
              {readiness.items
                .filter((item) => !item.done)
                .map((item) => (
                  <li
                    key={item.label}
                    className="relative overflow-hidden rounded-card border border-line bg-sunken py-2 pl-3.5 pr-3"
                  >
                    <Stripe tone="caution" />
                    <p className="text-[12.5px] font-semibold">{item.label}</p>
                    <p className="mt-0.5 text-[12px] leading-snug text-muted">{item.why}</p>
                  </li>
                ))}
            </ul>
            {readiness.items.some((item) => item.done) && (
              <p className="mt-3 text-[11.5px] text-faint">
                Already done: {readiness.items.filter((i) => i.done).map((i) => i.label).join(", ")}.
              </p>
            )}
          </Card>
        </div>
      )}

      {freeTextClaims.length > 0 && (
        <div className="mb-4">
          <Notice
            tone="caution"
            title={`${freeTextClaims.length} claim${freeTextClaims.length === 1 ? "" : "s"} recorded here have no evidence on file`}
            action={<LinkButton href="/brand/claims">Open the claims library</LinkButton>}
          >
            These are free text from the old brand profile and are <strong>not</strong> given to the outreach writer.
            Move each one into the claims library with its substantiation, and it becomes usable. Until then the
            writer will describe what you do but not assert anything about how well you do it.
          </Notice>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Identity and positioning" />
            <form action={saveBrandAction} className="grid gap-3 sm:grid-cols-2">
              <Field label="Company name" htmlFor="companyName">
                <input id="companyName" name="companyName" required defaultValue={profile?.companyName ?? ""} className={inputClass} />
              </Field>
              <Field label="Website" htmlFor="website" hint="What the brand audit reads.">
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
                <Field label="Positioning" htmlFor="positioning" hint="What makes you different from the other agency emailing them this week.">
                  <textarea id="positioning" name="positioning" rows={2} defaultValue={profile?.positioning ?? ""} className={`${inputClass} resize-y`} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Who you sell to" htmlFor="audience">
                  <input id="audience" name="audience" defaultValue={profile?.audience ?? ""} className={inputClass} placeholder="Owner-managed businesses in the West Midlands" />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Boilerplate" htmlFor="boilerplate" hint="A paragraph you are happy to see quoted verbatim.">
                  <textarea id="boilerplate" name="boilerplate" rows={2} defaultValue={profile?.boilerplate ?? ""} className={`${inputClass} resize-y`} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Tone of voice, in your words" htmlFor="toneOfVoice" hint="The measured voice profile lives under Voice; this is the instruction you want followed.">
                  <input id="toneOfVoice" name="toneOfVoice" defaultValue={profile?.toneOfVoice ?? ""} className={inputClass} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field
                  label="Never say"
                  htmlFor="prohibitedClaims"
                  hint="One per line. Generated copy containing any of these is rejected outright, and copy written by hand is flagged by the consistency check."
                >
                  <textarea
                    id="prohibitedClaims"
                    name="prohibitedClaims"
                    rows={3}
                    defaultValue={(profile?.prohibitedClaims ?? []).join("\n")}
                    className={`${inputClass} resize-y`}
                  />
                </Field>
              </div>
              <input type="hidden" name="approvedClaims" value={freeTextClaims.join("\n")} />

              <div className="sm:col-span-2 border-t border-line pt-3">
                <h3 className="mb-2 text-[13px] font-semibold">Ideal customer profile</h3>
                <p className="mb-3 text-[12px] text-muted">
                  Every lead score is measured against this. A field left blank makes its dimension score neutral and
                  say so, rather than guessing.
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
            <CardHeader title="What reads this" description="Change the profile and all of these change with it." />
            <ul className="flex flex-col gap-2 text-[12.5px] leading-snug">
              <li>
                <Link href="/sequences" className="font-medium underline underline-offset-2 hover:text-accent">
                  The outreach writer
                </Link>
                <span className="block text-muted">
                  Writes only from your summary, positioning, services and substantiated claims.
                </span>
              </li>
              <li>
                <Link href="/companies" className="font-medium underline underline-offset-2 hover:text-accent">
                  Lead scoring
                </Link>
                <span className="block text-muted">Measures every company against the ideal customer profile.</span>
              </li>
              <li>
                <Link href="/agent" className="font-medium underline underline-offset-2 hover:text-accent">
                  The sales agent
                </Link>
                <span className="block text-muted">
                  May only recommend your services and may only state a price for ones marked quotable.
                </span>
              </li>
              <li>
                <Link href="/inbox" className="font-medium underline underline-offset-2 hover:text-accent">
                  Drafted replies
                </Link>
                <span className="block text-muted">Held to the same claims and prohibited wording.</span>
              </li>
            </ul>
          </Card>

          <Card>
            <CardHeader title="Services" description="What you sell, and which prices may be quoted." />
            {brand.services.length ? (
              <ul className="flex flex-col gap-1.5">
                {brand.services.map((service) => (
                  <li key={service.id} className="flex items-baseline justify-between gap-2 text-[12.5px]">
                    <span className="font-medium">{service.name}</span>
                    <Badge tone={service.priceIsQuotable ? "caution" : "neutral"}>
                      {service.priceIsQuotable ? "price quotable" : "price withheld"}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12.5px] text-muted">
                No services recorded. The sales agent will recommend nothing until there is at least one.
              </p>
            )}
            <div className="mt-2">
              <LinkButton href="/settings/services" variant="ghost">Manage services</LinkButton>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
