import Link from "next/link";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  campaigns,
  companies,
  contacts,
  deals,
  memberships,
  messages,
  notes,
  services,
  threads,
  users,
} from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { settingsFor } from "@/lib/compliance";
import {
  addThreadNoteAction,
  approveReplyAction,
  createOpportunityFromThreadAction,
  discardReplyAction,
  setFollowUpAction,
  updateThreadAction,
} from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  EngineBadge,
  Field,
  Notice,
  PageHeader,
  Stat,
  Stripe,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatDateTime, formatMoney, formatNumber, humanise } from "@/lib/format";
import { RecordReply } from "./inbox-client";

const CATEGORY_TONE = {
  interested: "positive",
  meeting_requested: "accent",
  meeting_booked: "positive",
  follow_up_required: "info",
  not_interested: "caution",
  out_of_office: "neutral",
  unsubscribe: "critical",
  bounce: "critical",
  other: "neutral",
  unclassified: "neutral",
} as const;

type Category = keyof typeof CATEGORY_TONE;

const CATEGORIES: Category[] = [
  "interested",
  "meeting_requested",
  "meeting_booked",
  "follow_up_required",
  "not_interested",
  "out_of_office",
  "unsubscribe",
  "bounce",
  "other",
];

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; thread?: string }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const db = await getDb();
  const org = session.organisationId;

  const where = [eq(threads.organisationId, org)];
  if (params.category) where.push(eq(threads.category, params.category as "interested"));

  const [threadRows, counts, settings] = await Promise.all([
    db
      .select({
        id: threads.id,
        subject: threads.subject,
        category: threads.category,
        confidence: threads.categoryConfidence,
        engine: threads.categoryEngine,
        state: threads.state,
        hasUnread: threads.hasUnread,
        lastMessageAt: threads.lastMessageAt,
        assignedToUserId: threads.assignedToUserId,
        followUpAt: threads.followUpAt,
        contactId: threads.contactId,
        firstName: contacts.firstName,
        lastName: contacts.lastName,
        email: contacts.email,
        jobTitle: contacts.jobTitle,
        companyId: threads.companyId,
        companyName: companies.name,
        campaignName: campaigns.name,
      })
      .from(threads)
      .leftJoin(contacts, eq(threads.contactId, contacts.id))
      .leftJoin(companies, eq(threads.companyId, companies.id))
      .leftJoin(campaigns, eq(threads.campaignId, campaigns.id))
      .where(and(...where))
      .orderBy(desc(threads.lastMessageAt))
      .limit(60),
    db
      .select({ category: threads.category, total: sql<number>`count(*)::int` })
      .from(threads)
      .where(eq(threads.organisationId, org))
      .groupBy(threads.category),
    settingsFor(org),
  ]);

  const selectedId = params.thread ?? threadRows[0]?.id;
  const selected = threadRows.find((t) => t.id === selectedId);

  const [threadMessages, threadNotes, threadDeals, teamMembers, serviceRows] = selectedId
    ? await Promise.all([
        db.select().from(messages).where(eq(messages.threadId, selectedId)).orderBy(asc(messages.createdAt)),
        db
          .select({
            id: notes.id,
            body: notes.body,
            createdAt: notes.createdAt,
            authorName: users.name,
          })
          .from(notes)
          .leftJoin(users, eq(notes.authorUserId, users.id))
          .where(eq(notes.threadId, selectedId))
          .orderBy(desc(notes.createdAt)),
        db
          .select({ id: deals.id, name: deals.name, stage: deals.stage, value: deals.value })
          .from(deals)
          .where(eq(deals.sourceThreadId, selectedId)),
        db
          .select({ id: users.id, name: users.name })
          .from(memberships)
          .innerJoin(users, eq(memberships.userId, users.id))
          .where(eq(memberships.organisationId, org)),
        db.select({ id: services.id, name: services.name }).from(services).where(eq(services.organisationId, org)),
      ])
    : [[], [], [], [], []];

  const pendingDrafts = threadMessages.filter((m) => m.status === "awaiting_approval");
  const totalByCategory = new Map(counts.map((c) => [c.category, c.total]));
  const interested = (totalByCategory.get("interested") ?? 0) + (totalByCategory.get("meeting_requested") ?? 0);

  return (
    <>
      <PageHeader
        eyebrow="Outbound"
        title="Master Inbox"
        description="Every reply from every campaign in one place, classified, with a draft response held for your approval."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Open conversations" value={formatNumber(threadRows.filter((t) => t.state === "open").length)} />
        <Stat label="Interested" value={formatNumber(interested)} tone={interested ? "positive" : "neutral"} sub="or asking to meet" />
        <Stat label="Unread" value={formatNumber(threadRows.filter((t) => t.hasUnread).length)} tone={threadRows.some((t) => t.hasUnread) ? "accent" : "neutral"} />
        <Stat label="Opted out" value={formatNumber(totalByCategory.get("unsubscribe") ?? 0)} tone={(totalByCategory.get("unsubscribe") ?? 0) > 0 ? "critical" : "neutral"} sub="suppressed automatically" />
      </div>

      {settings.requireHumanReplyApproval && (
        <div className="mb-4">
          <Notice tone="info" title="AI replies require your approval before sending">
            This is on by default. A drafted reply sits here until someone reads it; nothing the model writes reaches a
            prospect on its own. Turn it off under{" "}
            <Link href="/settings/compliance" className="underline underline-offset-2">
              Compliance
            </Link>{" "}
            if your organisation decides otherwise.
          </Notice>
        </div>
      )}

      <div className="mb-3 flex flex-wrap gap-1.5">
        <Link href="/inbox" className={buttonClass(params.category ? "ghost" : "secondary", "text-[12px]")}>
          All ({formatNumber(counts.reduce((s, c) => s + c.total, 0))})
        </Link>
        {CATEGORIES.map((category) => {
          const total = totalByCategory.get(category) ?? 0;
          if (!total) return null;
          return (
            <Link
              key={category}
              href={`/inbox?category=${category}`}
              className={buttonClass(params.category === category ? "secondary" : "ghost", "text-[12px]")}
            >
              {humanise(category)} ({formatNumber(total)})
            </Link>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <Card padded={false} className="p-0">
            {!threadRows.length ? (
              <div className="p-4">
                <Empty
                  title="No conversations"
                  detail="Replies to your campaigns arrive here automatically. You can also record one by hand below to see how classification behaves."
                />
              </div>
            ) : (
              <ul className="max-h-[640px] divide-y divide-line/60 overflow-y-auto">
                {threadRows.map((thread) => (
                  <li key={thread.id}>
                    <Link
                      href={`/inbox?thread=${thread.id}${params.category ? `&category=${params.category}` : ""}`}
                      className={`relative block overflow-hidden px-3.5 py-2.5 hover:bg-inset ${
                        thread.id === selectedId ? "bg-accent-soft" : ""
                      }`}
                    >
                      <Stripe tone={CATEGORY_TONE[thread.category] ?? "neutral"} />
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[12.5px] font-semibold">
                          {[thread.firstName, thread.lastName].filter(Boolean).join(" ") || thread.email || "Unknown sender"}
                        </span>
                        {thread.hasUnread ? <Badge tone="accent">new</Badge> : null}
                      </div>
                      <p className="truncate text-[11.5px] text-muted">
                        {thread.companyName ?? "—"}
                        {thread.jobTitle ? ` · ${thread.jobTitle}` : ""}
                      </p>
                      <p className="mt-0.5 truncate text-[11.5px]">{thread.subject ?? "(no subject)"}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Badge tone={CATEGORY_TONE[thread.category] ?? "neutral"}>{humanise(thread.category)}</Badge>
                        <EngineBadge engine={thread.engine} />
                        <span className="text-[10.5px] text-faint">{formatDateTime(thread.lastMessageAt)}</span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-3">
          {selected ? (
            <>
              <Card>
                <CardHeader
                  title={selected.subject ?? "(no subject)"}
                  description={
                    <>
                      {selected.companyId ? (
                        <Link href={`/companies/${selected.companyId}`} className="underline underline-offset-2 hover:text-ink">
                          {selected.companyName}
                        </Link>
                      ) : (
                        selected.companyName ?? "—"
                      )}
                      {selected.email ? ` · ${selected.email}` : ""}
                      {selected.campaignName ? ` · from "${selected.campaignName}"` : ""}
                    </>
                  }
                  action={
                    <span className="flex items-center gap-1.5">
                      <Badge tone={CATEGORY_TONE[selected.category] ?? "neutral"}>{humanise(selected.category)}</Badge>
                      <EngineBadge engine={selected.engine} />
                      <span className="text-[11px] text-faint">{Math.round(selected.confidence * 100)}%</span>
                    </span>
                  }
                />

                <ul className="flex flex-col gap-3">
                  {threadMessages
                    .filter((m) => m.status !== "awaiting_approval")
                    .map((message) => (
                      <li
                        key={message.id}
                        className={`rounded-card border p-3 ${
                          message.direction === "inbound" ? "border-accent/30 bg-accent-soft/40" : "border-line bg-sunken"
                        }`}
                      >
                        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-[11.5px] font-semibold">
                            {message.direction === "inbound" ? "They wrote" : "We sent"}
                          </span>
                          <span className="flex items-center gap-1.5">
                            <Badge
                              tone={
                                message.status === "bounced" || message.status === "failed"
                                  ? "critical"
                                  : message.status === "sent" || message.status === "delivered" || message.status === "received"
                                    ? "positive"
                                    : "neutral"
                              }
                            >
                              {humanise(message.status)}
                            </Badge>
                            <span className="text-[10.5px] text-faint">
                              {formatDateTime(message.sentAt ?? message.receivedAt ?? message.createdAt)}
                            </span>
                          </span>
                        </div>
                        {message.subject ? <p className="text-[12px] font-medium">{message.subject}</p> : null}
                        <p className="prose-email mt-1">{message.body}</p>
                      </li>
                    ))}
                </ul>
              </Card>

              {pendingDrafts.map((draft) => (
                <Card key={draft.id}>
                  <CardHeader
                    title="Drafted reply, awaiting your approval"
                    description="Nothing is sent until you approve it. Edit freely — your version is what goes out."
                    action={<Badge tone="info">AI draft</Badge>}
                  />
                  <form action={approveReplyAction} className="flex flex-col gap-2">
                    <input type="hidden" name="messageId" value={draft.id} />
                    <Field label="Reply" htmlFor={`draft-${draft.id}`}>
                      <textarea
                        id={`draft-${draft.id}`}
                        name="body"
                        rows={10}
                        defaultValue={draft.body}
                        className={`${inputClass} resize-y font-mono text-[12px] leading-relaxed`}
                      />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={!can(session, CAPABILITIES.approveReplies)}
                        className={buttonClass("primary")}
                      >
                        Approve and queue
                      </button>
                    </div>
                  </form>
                  <form action={discardReplyAction} className="mt-2">
                    <input type="hidden" name="messageId" value={draft.id} />
                    <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                      Discard this draft
                    </button>
                  </form>
                </Card>
              ))}

              <Card>
                <CardHeader
                  title="Triage"
                  description="Correcting a category is recorded as a human decision, so classification accuracy stays honest."
                />
                <form action={updateThreadAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="threadId" value={selected.id} />
                  <Field label="Category" htmlFor="category">
                    <select id="category" name="category" defaultValue={selected.category} className={selectClass}>
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {humanise(c)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="State" htmlFor="state">
                    <select id="state" name="state" defaultValue={selected.state} className={selectClass}>
                      <option value="open">Open</option>
                      <option value="snoozed">Snoozed</option>
                      <option value="closed">Closed</option>
                    </select>
                  </Field>
                  <Field label="Assigned to" htmlFor="assignedToUserId">
                    <select
                      id="assignedToUserId"
                      name="assignedToUserId"
                      defaultValue={selected.assignedToUserId ?? ""}
                      className={selectClass}
                    >
                      <option value="">Nobody</option>
                      {teamMembers.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button type="submit" className={buttonClass()}>
                    Save
                  </button>
                </form>
              </Card>

              <div className="grid gap-4 sm:grid-cols-2">
                <Card>
                  <CardHeader
                    title="Follow-up reminder"
                    description="Snoozes the conversation and creates a dated task so it cannot be forgotten."
                  />
                  {selected.followUpAt ? (
                    <p className="mb-2 text-[12.5px]">
                      <Badge tone="accent">Reminder set</Badge>{" "}
                      <span className="text-muted">{formatDateTime(selected.followUpAt)}</span>
                    </p>
                  ) : null}
                  <form action={setFollowUpAction} className="flex flex-col gap-2">
                    <input type="hidden" name="threadId" value={selected.id} />
                    <Field label="Remind me on" htmlFor="followUpAt">
                      <input id="followUpAt" name="followUpAt" type="date" className={inputClass} />
                    </Field>
                    <Field label="What for?" htmlFor="followUpNote">
                      <input id="followUpNote" name="note" className={inputClass} placeholder="Chase the proposal" />
                    </Field>
                    <button type="submit" className={buttonClass()}>
                      {selected.followUpAt ? "Change reminder" : "Set reminder"}
                    </button>
                  </form>
                </Card>

                <Card>
                  <CardHeader
                    title="Opportunity"
                    description="Carries the campaign through, so the revenue is attributed to the outbound that produced it."
                  />
                  {threadDeals.length ? (
                    <ul className="flex flex-col gap-1.5">
                      {threadDeals.map((deal) => (
                        <li key={deal.id} className="flex items-baseline justify-between gap-2 text-[12.5px]">
                          <span className="font-medium">{deal.name}</span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <Badge tone="accent">{humanise(deal.stage)}</Badge>
                            {deal.value ? <span className="tnum">{formatMoney(deal.value)}</span> : null}
                          </span>
                        </li>
                      ))}
                      <li>
                        <Link href="/pipeline" className={buttonClass("ghost", "mt-1 text-[12px]")}>
                          Open the pipeline
                        </Link>
                      </li>
                    </ul>
                  ) : (
                    <form action={createOpportunityFromThreadAction} className="flex flex-col gap-2">
                      <input type="hidden" name="threadId" value={selected.id} />
                      <Field label="Name" htmlFor="dealName">
                        <input
                          id="dealName"
                          name="name"
                          className={inputClass}
                          defaultValue={`${selected.companyName ?? "New"} — ${selected.subject ?? "inbound reply"}`}
                        />
                      </Field>
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Stage" htmlFor="dealStage">
                          <select id="dealStage" name="stage" defaultValue="interested" className={selectClass}>
                            <option value="replied">Replied</option>
                            <option value="interested">Interested</option>
                            <option value="meeting_booked">Meeting booked</option>
                          </select>
                        </Field>
                        <Field label="Value (£)" htmlFor="dealValue">
                          <input id="dealValue" name="value" type="number" min={0} className={inputClass} />
                        </Field>
                      </div>
                      <Field label="Service" htmlFor="dealService">
                        <select id="dealService" name="serviceId" defaultValue="" className={selectClass}>
                          <option value="">Not decided</option>
                          {serviceRows.map((service) => (
                            <option key={service.id} value={service.id}>
                              {service.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <button type="submit" className={buttonClass("primary")}>
                        Create opportunity
                      </button>
                    </form>
                  )}
                </Card>
              </div>

              <Card>
                <CardHeader
                  title="Internal notes"
                  description="Only your team sees these. They are never sent and never shown to the prospect."
                />
                <form action={addThreadNoteAction} className="flex flex-col gap-2">
                  <input type="hidden" name="threadId" value={selected.id} />
                  <Field label="Add a note" htmlFor="noteBody">
                    <textarea
                      id="noteBody"
                      name="body"
                      rows={2}
                      required
                      className={`${inputClass} resize-y`}
                      placeholder="Spoke to their office — the owner is back next week."
                    />
                  </Field>
                  <div>
                    <button type="submit" className={buttonClass()}>
                      Add note
                    </button>
                  </div>
                </form>
                {threadNotes.length ? (
                  <ul className="mt-3 flex flex-col divide-y divide-line/60 border-t border-line pt-2">
                    {threadNotes.map((note) => (
                      <li key={note.id} className="py-2 first:pt-0 last:pb-0">
                        <p className="text-[12.5px] leading-snug">{note.body}</p>
                        <p className="mt-0.5 text-[10.5px] text-faint">
                          {note.authorName ?? "Someone"} · {formatDate(note.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Card>
            </>
          ) : (
            <Card>
              <Empty title="No conversation selected" detail="Choose one from the list, or record a reply below." />
            </Card>
          )}

          <RecordReply />
        </div>
      </div>
    </>
  );
}
