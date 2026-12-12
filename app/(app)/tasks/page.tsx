import Link from "next/link";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, deals, tasks, users } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { saveTaskAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  Field,
  PageHeader,
  Stat,
  Stripe,
  buttonClass,
  inputClass,
  selectClass,
  type Tone,
} from "@/components/ui";
import {
  Board,
  BoardCard,
  BoardColumn,
  Toolbar,
  WorkloadCard,
  type ViewKind,
} from "@/components/views";
import { formatDate, formatNumber, formatRelative, humanise, isPast } from "@/lib/format";

const TASK_STATUSES = ["open", "in_progress", "done", "cancelled"] as const;

const STATUS_TONE: Record<string, Tone> = {
  open: "neutral",
  in_progress: "accent",
  done: "positive",
  cancelled: "neutral",
};

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const params = await searchParams;
  const view: ViewKind = params.view === "board" ? "board" : params.view === "box" ? "box" : "list";
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [rows, companyRows, dealRows] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        detail: tasks.detail,
        kind: tasks.kind,
        status: tasks.status,
        priority: tasks.priority,
        dueAt: tasks.dueAt,
        createdByAgent: tasks.createdByAgent,
        completedAt: tasks.completedAt,
        companyId: tasks.companyId,
        companyName: companies.name,
        dealId: tasks.dealId,
        assignedTo: users.name,
      })
      .from(tasks)
      .leftJoin(companies, eq(tasks.companyId, companies.id))
      .leftJoin(users, eq(tasks.assignedToUserId, users.id))
      .where(eq(tasks.organisationId, org))
      .orderBy(
        asc(sql`case when ${tasks.status} = 'done' then 1 else 0 end`),
        sql`${tasks.dueAt} asc nulls last`,
        desc(tasks.createdAt),
      )
      .limit(200),
    db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.organisationId, org)).limit(300),
    db.select({ id: deals.id, name: deals.name }).from(deals).where(eq(deals.organisationId, org)).limit(200),
  ]);

  const open = rows.filter((t) => t.status === "open" || t.status === "in_progress");
  const overdue = open.filter((t) => isPast(t.dueAt));
  const fromAgent = open.filter((t) => t.createdByAgent);
  const done = rows.filter((t) => t.status === "done");

  /*
   * Workload per person, counted from what is actually assigned. Tasks with
   * nobody on them are their own row rather than being spread across the
   * team, because unassigned work is a real and separate problem.
   */
  const byPerson = new Map<string, { notDone: number; done: number; next: typeof rows }>();
  for (const task of rows) {
    const who = task.assignedTo ?? "Unassigned";
    const entry = byPerson.get(who) ?? { notDone: 0, done: 0, next: [] as typeof rows };
    if (task.status === "done" || task.status === "cancelled") entry.done += 1;
    else {
      entry.notDone += 1;
      if (entry.next.length < 4) entry.next.push(task);
    }
    byPerson.set(who, entry);
  }
  const workload = [...byPerson.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.notDone - a.notDone);

  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="Tasks"
        description="What to do next. Tasks the AI Sales Agent proposed are marked, so it is always clear which work a machine suggested."
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Open" value={formatNumber(open.length)} />
        <Stat label="Overdue" value={formatNumber(overdue.length)} tone={overdue.length ? "critical" : "positive"} />
        <Stat label="From the agent" value={formatNumber(fromAgent.length)} tone={fromAgent.length ? "info" : "neutral"} />
        <Stat label="Completed" value={formatNumber(done.length)} tone={done.length ? "positive" : "neutral"} />
      </div>

      <Toolbar
        views={[
          { kind: "list", label: "List", href: "/tasks" },
          { kind: "board", label: "Board", href: "/tasks?view=board" },
          { kind: "box", label: "Box", href: "/tasks?view=box" },
        ]}
        active={view}
        meta={`${formatNumber(rows.length)} ${rows.length === 1 ? "task" : "tasks"}`}
      />

      {view === "board" ? (
        <Board>
          {TASK_STATUSES.map((status) => {
            const inStatus = rows.filter((t) => t.status === status);
            return (
              <BoardColumn
                key={status}
                title={humanise(status)}
                tone={STATUS_TONE[status]}
                count={inStatus.length}
              >
                {inStatus.map((task) => (
                  <BoardCard
                    key={task.id}
                    title={task.title}
                    priority={task.priority === "high" ? "high" : task.priority === "low" ? "low" : "moderate"}
                    priorityLabel={`${humanise(task.priority)} priority`}
                    owners={task.assignedTo ? [task.assignedTo] : []}
                    meta={
                      <span className="flex flex-wrap items-center gap-1">
                        <Badge tone="neutral" soft>
                          {humanise(task.kind)}
                        </Badge>
                        {task.createdByAgent ? <Badge tone="info">agent</Badge> : null}
                      </span>
                    }
                    footer={
                      task.dueAt
                        ? `${isPast(task.dueAt) && task.status !== "done" ? "Overdue " : "Due "}${formatRelative(task.dueAt)}`
                        : undefined
                    }
                  />
                ))}
                {!inStatus.length ? (
                  <p className="px-1 py-3 text-center text-[11px] text-faint">Empty</p>
                ) : null}
              </BoardColumn>
            );
          })}
        </Board>
      ) : view === "box" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {workload.map((person) => (
            <WorkloadCard
              key={person.name}
              name={person.name}
              notDone={person.notDone}
              done={person.done}
            >
              <ul className="flex flex-col gap-1">
                {person.next.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="min-w-0 truncate">{t.title}</span>
                    {t.dueAt ? (
                      <span className={`shrink-0 ${isPast(t.dueAt) ? "font-semibold text-critical" : "text-faint"}`}>
                        {formatRelative(t.dueAt)}
                      </span>
                    ) : null}
                  </li>
                ))}
                {!person.next.length ? (
                  <li className="text-[11.5px] text-faint">Nothing outstanding</li>
                ) : null}
              </ul>
            </WorkloadCard>
          ))}
          {!workload.length ? (
            <Card className="sm:col-span-2 lg:col-span-3">
              <Empty
                title="Nothing is assigned to anyone"
                detail="Tasks with no assignee are grouped as unassigned. Assign one and it will appear here as a person's workload."
              />
            </Card>
          ) : null}
        </div>
      ) : (
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Open tasks" description="Soonest due first." />
            {!open.length ? (
              <Empty
                title="Nothing outstanding"
                detail="Run the AI Sales Agent to get recommendations, or add a task below."
                action={<Link href="/agent" className={buttonClass("primary")}>Open the sales agent</Link>}
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {open.map((task) => {
                  const isOverdue = isPast(task.dueAt);
                  return (
                    <li key={task.id} className="relative overflow-hidden rounded-card border border-line bg-sunken py-2.5 pl-4 pr-3">
                      <Stripe tone={isOverdue ? "critical" : task.priority === "high" ? "caution" : "neutral"} />
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium leading-snug">{task.title}</p>
                          {task.detail ? (
                            <p className="mt-0.5 max-w-[72ch] text-[12px] leading-snug text-muted">{task.detail}</p>
                          ) : null}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Badge tone="neutral">{humanise(task.kind)}</Badge>
                            {task.priority === "high" ? <Badge tone="caution">high priority</Badge> : null}
                            {task.createdByAgent ? <Badge tone="info">proposed by the agent</Badge> : null}
                            {task.companyId ? (
                              <Link href={`/companies/${task.companyId}`} className="text-[11.5px] text-muted underline underline-offset-2 hover:text-ink">
                                {task.companyName}
                              </Link>
                            ) : null}
                            {task.dueAt ? (
                              <span className={`text-[11.5px] ${isOverdue ? "font-semibold text-critical" : "text-faint"}`}>
                                {isOverdue ? "Overdue " : "Due "}
                                {formatRelative(task.dueAt)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <form action={saveTaskAction} className="shrink-0">
                          <input type="hidden" name="taskId" value={task.id} />
                          <input type="hidden" name="status" value="done" />
                          <button type="submit" className={buttonClass("secondary", "text-[12px]")}>
                            Mark done
                          </button>
                        </form>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {done.length > 0 && (
            <div className="mt-4">
              <Card>
                <CardHeader title={`Completed (${formatNumber(done.length)})`} />
                <ul className="flex max-h-[300px] flex-col divide-y divide-line/60 overflow-y-auto">
                  {done.map((task) => (
                    <li key={task.id} className="flex items-baseline justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                      <span className="text-[12.5px] text-muted line-through decoration-faint">{task.title}</span>
                      <span className="shrink-0 text-[11px] text-faint">{formatDate(task.completedAt)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )}
        </div>

        <div>
          <Card>
            <CardHeader title="Add a task" />
            <form action={saveTaskAction} className="flex flex-col gap-3">
              <Field label="Title" htmlFor="taskTitle">
                <input id="taskTitle" name="title" required className={inputClass} placeholder="Call Brierley Motors about their MOT page" />
              </Field>
              <Field label="Detail" htmlFor="taskDetail">
                <textarea id="taskDetail" name="detail" rows={3} className={`${inputClass} resize-y`} />
              </Field>
              <Field label="Kind" htmlFor="taskKind">
                <select id="taskKind" name="kind" className={selectClass}>
                  <option value="call">Call</option>
                  <option value="email">Email</option>
                  <option value="follow_up">Follow up</option>
                  <option value="research">Research</option>
                  <option value="meeting_prep">Meeting prep</option>
                  <option value="admin">Admin</option>
                  <option value="other">Other</option>
                </select>
              </Field>
              <Field label="Priority" htmlFor="taskPriority">
                <select id="taskPriority" name="priority" className={selectClass} defaultValue="normal">
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                </select>
              </Field>
              <Field label="Due" htmlFor="taskDue">
                <input id="taskDue" name="dueAt" type="date" className={inputClass} />
              </Field>
              <Field label="Company" htmlFor="taskCompany">
                <select id="taskCompany" name="companyId" className={selectClass} defaultValue="">
                  <option value="">None</option>
                  {companyRows.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Opportunity" htmlFor="taskDeal">
                <select id="taskDeal" name="dealId" className={selectClass} defaultValue="">
                  <option value="">None</option>
                  {dealRows.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </Field>
              <button type="submit" className={buttonClass("primary")}>Add task</button>
            </form>
          </Card>
        </div>
      </div>
      )}
    </>
  );
}
