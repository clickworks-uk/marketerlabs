import { requireSession } from "@/lib/services/session";
import { brandIntelligence } from "@/lib/services/brand";
import { addWritingSampleAction, deleteWritingSampleAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Detail,
  Empty,
  EngineBadge,
  Field,
  Notice,
  PageHeader,
  Stat,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber, truncate } from "@/lib/format";
import { RefreshVoice } from "./voice-client";

/** A -1..1 axis drawn as a position between two named ends. */
function AxisBar({ axis }: { axis: { axis: string; low: string; high: string; value: number; evidence: string } }) {
  const percent = ((axis.value + 1) / 2) * 100;
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold">{axis.axis}</span>
        <span className="text-faint">
          {axis.value > 0.3 ? axis.high : axis.value < -0.3 ? axis.low : "in between"}
        </span>
      </div>
      <div className="relative h-5">
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-inset" />
        <div
          className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-raised bg-accent"
          style={{ left: `${percent}%` }}
          aria-hidden="true"
        />
      </div>
      <div className="flex justify-between text-[10.5px] text-faint">
        <span>{axis.low}</span>
        <span>{axis.high}</span>
      </div>
      <p className="mt-0.5 text-[11px] leading-snug text-muted">{axis.evidence}</p>
    </li>
  );
}

export default async function VoicePage() {
  const session = await requireSession();
  const brand = await brandIntelligence(session.organisationId);
  const voice = brand.voice;
  const measurements = voice?.measurements;
  const exemplars = brand.samples.filter((s) => s.isExemplar);

  return (
    <>
      <PageHeader
        eyebrow="Brand Intelligence"
        title="Voice"
        description="How your business actually writes, measured from your own words rather than described from taste. The consistency check compares new copy against this."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Samples" value={formatNumber(brand.samples.length)} sub={`${formatNumber(exemplars.length)} used for the profile`} />
        <Stat
          label="Words measured"
          value={formatNumber(measurements?.sampleWords ?? 0)}
          tone={(measurements?.sampleWords ?? 0) >= 300 ? "positive" : (measurements?.sampleWords ?? 0) > 0 ? "caution" : "neutral"}
          sub="300+ gives a stable profile"
        />
        <Stat label="Sentence length" value={measurements ? `${measurements.averageSentenceWords}` : "—"} sub="words, on average" />
        <Stat
          label="Reading age"
          value={measurements ? `${measurements.readingAgeApprox}` : "—"}
          sub="Flesch–Kincaid, approximate"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader
              title="Your voice"
              description={voice ? `Derived from ${formatNumber(voice.derivedFromSamples)} sample(s), last updated ${formatDate(voice.updatedAt)}.` : undefined}
              action={voice ? <EngineBadge engine={voice.engine} /> : null}
            />
            {!voice?.axes.length ? (
              <Empty
                title="No voice profile yet"
                detail="Add a page of your website, a proposal or a few sent emails below, then analyse them. The measurements are counted from the text, so this works with no model configured."
              />
            ) : (
              <>
                <p className="mb-4 text-[13px] leading-relaxed">{voice.summary}</p>
                <ul className="flex flex-col gap-4">
                  {voice.axes.map((axis) => (
                    <AxisBar key={axis.axis} axis={axis} />
                  ))}
                </ul>

                {measurements ? (
                  <div className="mt-4 border-t border-line pt-3">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-faint">
                      Counted from your writing
                    </p>
                    <dl className="grid gap-x-6 sm:grid-cols-2">
                      <Detail label="Average sentence">{measurements.averageSentenceWords} words</Detail>
                      <Detail label="Longest sentence">{measurements.longestSentenceWords} words</Detail>
                      <Detail label="Exclamation marks">{measurements.exclamationsPer1000Words} per 1,000 words</Detail>
                      <Detail label="Questions">{measurements.questionsPer1000Words} per 1,000 words</Detail>
                      <Detail label="Passive constructions">{measurements.passiveHints}</Detail>
                      <Detail label="Reading age">about {measurements.readingAgeApprox}</Detail>
                    </dl>
                    {measurements.jargonTerms.length > 0 && (
                      <div className="mt-2">
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-caution">
                          Stock business phrases found in your own writing
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {measurements.jargonTerms.map((term) => (
                            <Badge key={term} tone="caution">{term}</Badge>
                          ))}
                        </div>
                        <p className="mt-1 text-[11px] leading-snug text-muted">
                          These are the phrases that make outreach read as mass-produced. They are flagged here because
                          they came from your own copy, so the consistency check will not treat them as a deviation
                          unless new copy adds more.
                        </p>
                      </div>
                    )}
                  </div>
                ) : null}

                {(voice.preferredTerms.length > 0 || voice.avoidedTerms.length > 0) && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {voice.preferredTerms.length > 0 && (
                      <div>
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Words you use</p>
                        <div className="flex flex-wrap gap-1">
                          {voice.preferredTerms.map((term) => (
                            <Badge key={term} tone="positive">{term}</Badge>
                          ))}
                        </div>
                      </div>
                    )}
                    {voice.avoidedTerms.length > 0 && (
                      <div>
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Words to avoid</p>
                        <div className="flex flex-wrap gap-1">
                          {voice.avoidedTerms.map((term) => (
                            <Badge key={term} tone="neutral">{term}</Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </Card>

          <Card>
            <CardHeader title={`Writing samples (${formatNumber(brand.samples.length)})`} description="Only samples marked as exemplars feed the profile." />
            {!brand.samples.length ? (
              <Empty title="No samples" detail="Paste something you have written — a page of your site, a proposal, a few sent emails. Running a brand audit also adds your website copy automatically." />
            ) : (
              <ul className="flex flex-col gap-2">
                {brand.samples.map((sample) => (
                  <li key={sample.id} className="rounded-card border border-line bg-sunken p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-semibold">{sample.label}</span>
                      <span className="flex items-center gap-1.5">
                        <Badge tone="neutral">{sample.source}</Badge>
                        {sample.isExemplar ? <Badge tone="positive">exemplar</Badge> : <Badge tone="neutral">not used</Badge>}
                        <span className="tnum text-[10.5px] text-faint">
                          {formatNumber(sample.body.split(/\s+/).length)} words
                        </span>
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-snug text-muted">{truncate(sample.body, 260)}</p>
                    <form action={deleteWritingSampleAction} className="mt-1">
                      <input type="hidden" name="sampleId" value={sample.id} />
                      <button type="submit" className={buttonClass("ghost", "text-[11px]")}>Remove</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title="Analyse" description="Counts sentence length, reading age, jargon and punctuation from your samples." />
            <RefreshVoice sampleCount={exemplars.length} />
            {exemplars.length > 0 && (measurements?.sampleWords ?? 0) < 300 && (
              <div className="mt-3">
                <Notice tone="caution" title="Not much to go on yet">
                  Under about 300 words the profile swings on single sentences. Add another sample or two before
                  trusting it.
                </Notice>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Add a sample" />
            <form action={addWritingSampleAction} className="flex flex-col gap-2.5">
              <Field label="Label" htmlFor="sampleLabel">
                <input id="sampleLabel" name="label" required className={inputClass} placeholder="Homepage copy" />
              </Field>
              <Field label="Where it came from" htmlFor="sampleSource">
                <select id="sampleSource" name="source" className={selectClass} defaultValue="website">
                  <option value="website">Website</option>
                  <option value="email">Email we sent</option>
                  <option value="proposal">Proposal</option>
                  <option value="social">Social post</option>
                  <option value="other">Other</option>
                </select>
              </Field>
              <Field label="The writing" htmlFor="sampleBody">
                <textarea id="sampleBody" name="body" rows={8} required className={`${inputClass} resize-y`} />
              </Field>
              <label className="flex items-start gap-2 text-[12px]">
                <input type="checkbox" name="isExemplar" defaultChecked className="mt-0.5 accent-[var(--accent)]" />
                <span>
                  This is how we should sound
                  <span className="block text-[11px] text-faint">
                    Untick for something you want on file but not imitated.
                  </span>
                </span>
              </label>
              <button type="submit" className={buttonClass()}>Add sample</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}
