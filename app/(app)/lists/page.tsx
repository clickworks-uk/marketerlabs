import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { exclusionEntries, exclusionLists, prospectLists, savedSearches } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import {
  contactableCountForList,
  entryCountForExclusionList,
  memberCountForList,
} from "@/lib/db/subqueries";
import { addToExclusionAction, createListAction, deleteListAction } from "@/app/actions";
import {
  Badge,
  Card,
  CardHeader,
  Empty,
  EngineBadge,
  Field,
  PageHeader,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
  selectClass,
} from "@/components/ui";
import { formatDate, formatNumber } from "@/lib/format";

export default async function ListsPage() {
  const session = await requireSession();
  const db = await getDb();
  const org = session.organisationId;

  const [lists, searches, exclusions] = await Promise.all([
    db
      .select({
        id: prospectLists.id,
        name: prospectLists.name,
        description: prospectLists.description,
        createdAt: prospectLists.createdAt,
        members: memberCountForList(),
        contactable: contactableCountForList(),
      })
      .from(prospectLists)
      .where(eq(prospectLists.organisationId, org))
      .orderBy(desc(prospectLists.createdAt)),
    db
      .select()
      .from(savedSearches)
      .where(eq(savedSearches.organisationId, org))
      .orderBy(desc(savedSearches.createdAt))
      .limit(30),
    db
      .select({
        id: exclusionLists.id,
        name: exclusionLists.name,
        kind: exclusionLists.kind,
        appliedByDefault: exclusionLists.appliedByDefault,
        entries: entryCountForExclusionList(),
      })
      .from(exclusionLists)
      .where(eq(exclusionLists.organisationId, org)),
  ]);

  const exclusionIds = exclusions.map((e) => e.id);
  const entries = exclusionIds.length
    ? await db.select().from(exclusionEntries).where(sql`${exclusionEntries.listId} in ${exclusionIds}`).limit(200)
    : [];

  return (
    <>
      <PageHeader
        eyebrow="Lead generation"
        title="Saved Lists"
        description="Prospect lists point campaigns at people. Saved searches re-run a query. Exclusion lists keep customers, competitors and do-not-contact records out of both."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardHeader title="Prospect lists" description="Each list shows how many of its members can actually be emailed." />
            {!lists.length ? (
              <Empty
                title="No lists yet"
                detail="Run a search in Lead Finder and import the results into a list, or create an empty one below."
              />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <Th>List</Th>
                    <Th align="right">Members</Th>
                    <Th align="right">Contactable</Th>
                    <Th>Created</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {lists.map((list) => (
                    <tr key={list.id}>
                      <Td>
                        <div className="font-medium">{list.name}</div>
                        {list.description ? (
                          <div className="mt-0.5 max-w-[48ch] text-[11.5px] leading-snug text-muted">{list.description}</div>
                        ) : null}
                      </Td>
                      <Td align="right" className="tnum">{formatNumber(list.members)}</Td>
                      <Td align="right" className="tnum">
                        <span className={list.contactable === 0 && list.members > 0 ? "text-critical" : ""}>
                          {formatNumber(list.contactable)}
                        </span>
                        {list.members > 0 && list.contactable < list.members ? (
                          <div className="text-[10.5px] font-normal text-faint">
                            {formatNumber(list.members - list.contactable)} blocked
                          </div>
                        ) : null}
                      </Td>
                      <Td className="whitespace-nowrap text-muted">{formatDate(list.createdAt)}</Td>
                      <Td align="right">
                        <form action={deleteListAction}>
                          <input type="hidden" name="listId" value={list.id} />
                          <button type="submit" className={buttonClass("ghost", "text-[12px]")}>
                            Delete
                          </button>
                        </form>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}

            <form action={createListAction} className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <Field label="New list" htmlFor="listName">
                <input id="listName" name="name" required className={inputClass} placeholder="Birmingham garages, Q1" />
              </Field>
              <Field label="Description" htmlFor="listDescription">
                <input id="listDescription" name="description" className={inputClass} placeholder="Optional" />
              </Field>
              <button type="submit" className={buttonClass()}>
                Create list
              </button>
            </form>
          </Card>

          <Card>
            <CardHeader title="Saved searches" description="The prompt, the filters it compiled to, and how it was read." />
            {!searches.length ? (
              <Empty title="No saved searches" detail="Run a search in Lead Finder and save it to re-run the same criteria later." />
            ) : (
              <ul className="flex flex-col divide-y divide-line/60">
                {searches.map((search) => (
                  <li key={search.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[13px] font-semibold">{search.name}</span>
                      <span className="flex items-center gap-2">
                        {search.interpretation ? <EngineBadge engine={search.interpretation.engine} /> : null}
                        <span className="tnum text-[11.5px] text-faint">
                          {search.lastResultCount !== null ? `${formatNumber(search.lastResultCount)} results` : ""} ·{" "}
                          {formatDate(search.createdAt)}
                        </span>
                      </span>
                    </div>
                    {search.prompt ? (
                      <p className="mt-1 max-w-[80ch] text-[12.5px] leading-snug text-muted">&ldquo;{search.prompt}&rdquo;</p>
                    ) : null}
                    {search.interpretation?.unmapped.length ? (
                      <p className="mt-1 text-[11.5px] leading-snug text-caution">
                        Could not filter on: {search.interpretation.unmapped.join(" ")}
                      </p>
                    ) : null}
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[11.5px] text-faint hover:text-ink">Filters</summary>
                      <pre className="mt-1 overflow-x-auto rounded-card border border-line bg-sunken p-2 font-mono text-[11px]">
                        {JSON.stringify(search.filters, null, 2)}
                      </pre>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title="Exclusion lists"
              description="Applied to every search and campaign unless turned off."
            />
            <ul className="flex flex-col gap-2">
              {exclusions.map((list) => (
                <li key={list.id} className="rounded-card border border-line bg-sunken p-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[12.5px] font-semibold">{list.name}</span>
                    <span className="tnum text-[11.5px] text-faint">{formatNumber(list.entries)}</span>
                  </div>
                  <div className="mt-1 flex gap-1">
                    <Badge tone="neutral">{list.kind.replace(/_/g, " ")}</Badge>
                    {list.appliedByDefault ? <Badge tone="accent">applied by default</Badge> : null}
                  </div>
                </li>
              ))}
            </ul>

            <form action={addToExclusionAction} className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
              <Field label="Exclude" htmlFor="exclusionValue" hint="A domain, an email address or a company name.">
                <input id="exclusionValue" name="value" required className={inputClass} placeholder="example.co.uk" />
              </Field>
              <Field label="Match on" htmlFor="matchType">
                <select id="matchType" name="matchType" className={selectClass}>
                  <option value="domain">Domain</option>
                  <option value="email">Email address</option>
                  <option value="company_name">Company name</option>
                </select>
              </Field>
              <Field label="Add to" htmlFor="exclusionListId">
                <select id="exclusionListId" name="listId" className={selectClass} defaultValue="">
                  <option value="">Do not contact (created if needed)</option>
                  {exclusions.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button type="submit" className={buttonClass()}>
                Add exclusion
              </button>
            </form>
          </Card>

          {entries.length > 0 && (
            <Card>
              <CardHeader title={`Excluded (${formatNumber(entries.length)})`} />
              <ul className="flex max-h-[340px] flex-col gap-1 overflow-y-auto">
                {entries.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="truncate font-mono text-[11px]">{entry.value}</span>
                    <Badge tone="neutral">{entry.matchType.replace(/_/g, " ")}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <p className="mt-6 text-[12px] text-faint">
        Deduplication happens on import: a contact is matched on email address, a company on its registrable domain and
        then on a normalised name.{" "}
        <Link href="/lead-finder" className="underline decoration-line-strong underline-offset-2 hover:text-ink">
          Run a search
        </Link>
        .
      </p>
    </>
  );
}
