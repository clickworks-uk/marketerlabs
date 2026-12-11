import Link from "next/link";
import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { contentPieces, contentTopics } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { inboundQuestions } from "@/lib/services/content";
import { saveTopicAction } from "@/app/actions";
import { RefreshTopics } from "../content-client";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  Notice,
  PageHeader,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber, humanise } from "@/lib/format";

export const dynamic = "force-dynamic";

const BASIS: Record<string, { label: string; tone: "accent" | "info" | "neutral"; detail: string }> = {
  observed: {
    label: "From your data",
    tone: "accent",
    detail: "This came from something already on file — a service, a pillar, or a question someone asked.",
  },
  hypothesis: {
    label: "Idea",
    tone: "info",
    detail: "A model suggested this. Nothing was counted to produce it, so treat it as a prompt, not a finding.",
  },
  user_defined: {
    label: "Yours",
    tone: "neutral",
    detail: "You added this yourself.",
  },
};

export default async function StrategyPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [topics, pieces, questions] = await Promise.all([
    db
      .select()
      .from(contentTopics)
      .where(eq(contentTopics.organisationId, org))
      .orderBy(desc(contentTopics.priority), asc(contentTopics.name)),
    db
      .select({ id: contentPieces.id, title: contentPieces.title, topicId: contentPieces.topicId, state: contentPieces.state })
      .from(contentPieces)
      .where(eq(contentPieces.organisationId, org)),
    inboundQuestions(org, 20),
  ]);

  const piecesByTopic = new Map<string, number>();
  for (const p of pieces) {
    if (!p.topicId) continue;
    piecesByTopic.set(p.topicId, (piecesByTopic.get(p.topicId) ?? 0) + 1);
  }

  const observed = topics.filter((t) => t.basis === "observed");
  const ideas = topics.filter((t) => t.basis === "hypothesis");
  const mine = topics.filter((t) => t.basis === "user_defined");
  const uncovered = topics.filter((t) => (piecesByTopic.get(t.id) ?? 0) === 0 && t.status !== "dropped");

  const renderTopic = (topic: (typeof topics)[number]) => {
    const meta = BASIS[topic.basis] ?? BASIS.user_defined;
    const written = piecesByTopic.get(topic.id) ?? 0;
    return (
      <li key={topic.id} className="py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 max-w-[60ch]">
            <p className="text-[13px] font-medium">{topic.name}</p>
            {topic.description ? (
              <p className="mt-0.5 text-[12px] leading-snug text-muted">{topic.description}</p>
            ) : null}
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone={meta.tone} title={meta.detail}>
                {meta.label}
              </Badge>
              <Badge tone="neutral">{humanise(topic.intent)}</Badge>
              {written > 0 ? (
                <Badge tone="positive">
                  {written} {written === 1 ? "piece" : "pieces"}
                </Badge>
              ) : (
                <Badge tone="caution">nothing written</Badge>
              )}
            </p>
            {topic.evidence.length ? (
              <ul className="mt-1.5 flex flex-col gap-0.5">
                {topic.evidence.map((e, i) => (
                  <li key={i} className="text-[11.5px] leading-snug text-faint">
                    <span className="font-medium">{humanise(e.source)}:</span> {e.detail}
                    {e.retrievedAt ? <span> · {formatDate(e.retrievedAt)}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-[11.5px] text-faint">No evidence recorded. This is an idea.</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href={`/content/briefs?topic=${topic.id}`}
              className={buttonClass("secondary", "text-[12px]")}
            >
              Write a brief
            </Link>
          </div>
        </div>
      </li>
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Content marketing"
        title="Strategy"
        description="What to write about, and what each suggestion rests on. Topics drawn from your own data are kept apart from ideas, because a plausible content plan is the easiest thing in marketing to invent."
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.9fr_1fr] lg:items-start">
        <Notice tone="neutral" title="How these are separated">
          <strong>From your data</strong> means something was counted: a service you sell with nothing published
          about it, a pillar nothing demonstrates, or a question a prospect actually asked. <strong>Idea</strong>{" "}
          means a model proposed it from the same material. Both are useful; only one is evidence.
        </Notice>
        <Card>
          <RefreshTopics questionCount={questions.length} />
        </Card>
      </div>

      {uncovered.length ? (
        <Notice tone="caution" title={`${uncovered.length} ${uncovered.length === 1 ? "topic has" : "topics have"} nothing written`}>
          These are counted, not estimated: a topic is listed here when no content piece references it.
        </Notice>
      ) : null}

      <div className="mt-4 flex flex-col gap-4">
        {observed.length ? (
          <Card>
            <CardHeader
              title={`From your data · ${formatNumber(observed.length)}`}
              description="Each of these follows from something already on file, shown beneath it."
            />
            <ul className="flex flex-col divide-y divide-line">{observed.map(renderTopic)}</ul>
          </Card>
        ) : null}

        {ideas.length ? (
          <Card>
            <CardHeader
              title={`Ideas · ${formatNumber(ideas.length)}`}
              description="Suggested by a model. Nothing was counted to produce these."
            />
            <ul className="flex flex-col divide-y divide-line">{ideas.map(renderTopic)}</ul>
          </Card>
        ) : null}

        {mine.length ? (
          <Card>
            <CardHeader title={`Yours · ${formatNumber(mine.length)}`} />
            <ul className="flex flex-col divide-y divide-line">{mine.map(renderTopic)}</ul>
          </Card>
        ) : null}

        {!topics.length ? (
          <Empty
            title="No topics yet"
            detail="Find topics reads your services, your brand pillars and any questions prospects have asked in replies. Nothing is invented to fill the list."
          />
        ) : null}

        <Card>
          <CardHeader title="Add a topic yourself" />
          <form action={saveTopicAction} className="grid gap-3 sm:grid-cols-[1.5fr_1fr_1fr_auto] sm:items-end">
            <Field label="Subject">
              <input name="name" className={inputClass} required placeholder="What happens after launch" />
            </Field>
            <Field label="Intent">
              <select name="intent" className={selectClass} defaultValue="awareness">
                <option value="awareness">Awareness</option>
                <option value="consideration">Consideration</option>
                <option value="decision">Decision</option>
                <option value="retention">Retention</option>
              </select>
            </Field>
            <Field label="Status">
              <select name="status" className={selectClass} defaultValue="active">
                <option value="proposed">Proposed</option>
                <option value="active">Active</option>
                <option value="parked">Parked</option>
              </select>
            </Field>
            <button type="submit" className={buttonClass()}>
              Add
            </button>
            <div className="sm:col-span-4">
              <Field label="Why it matters" hint="Optional.">
                <input name="description" className={inputClass} />
              </Field>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}
