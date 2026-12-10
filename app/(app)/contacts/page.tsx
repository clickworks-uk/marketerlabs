import Link from "next/link";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, contacts } from "@/lib/db/schema";
import { requireSession } from "@/lib/services/session";
import { suppressAddressAction, verifyContactsAction } from "@/app/actions";
import {
  Badge,
  Card,
  Empty,
  LinkButton,
  PageHeader,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "@/components/ui";
import { formatDate, humanise } from "@/lib/format";

const VERIFICATION_TONE = {
  valid: "positive",
  catch_all: "caution",
  risky: "caution",
  invalid: "critical",
  unknown: "neutral",
  unverified: "neutral",
} as const;

export default async function ContactsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const db = await getDb();

  const where = [eq(contacts.organisationId, session.organisationId)];
  if (params.q) {
    const term = `%${params.q}%`;
    const match = or(
      ilike(contacts.firstName, term),
      ilike(contacts.lastName, term),
      ilike(contacts.email, term),
      ilike(contacts.jobTitle, term),
    );
    if (match) where.push(match);
  }
  if (params.status) {
    where.push(eq(contacts.emailVerificationStatus, params.status as "valid"));
  }

  const rows = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      jobTitle: contacts.jobTitle,
      seniority: contacts.seniority,
      department: contacts.department,
      email: contacts.email,
      status: contacts.emailVerificationStatus,
      verifiedAt: contacts.emailVerifiedAt,
      verificationProvider: contacts.emailVerificationProvider,
      phone: contacts.phone,
      isSuppressed: contacts.isSuppressed,
      suppressionReason: contacts.suppressionReason,
      isErased: contacts.isErased,
      sourceProvider: contacts.sourceProvider,
      companyId: contacts.companyId,
      companyName: companies.name,
    })
    .from(contacts)
    .leftJoin(companies, eq(contacts.companyId, companies.id))
    .where(and(...where))
    .orderBy(desc(contacts.createdAt))
    .limit(300);

  const unverified = rows.filter((r) => r.status === "unverified" && r.email && !r.isErased);

  return (
    <>
      <PageHeader
        eyebrow="Lead generation"
        title="Contact Database"
        description="Business contacts you hold. Everything here is personal data: verification state, suppression and erasure are shown on every row."
        actions={<LinkButton href="/enrichment" variant="primary">Enrich contacts</LinkButton>}
      />

      <Card>
        <form className="mb-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="q" className="mb-1 block text-[12px] font-semibold text-muted">
              Search
            </label>
            <input id="q" name="q" defaultValue={params.q ?? ""} className={inputClass} placeholder="Name, email or job title" />
          </div>
          <div>
            <label htmlFor="status" className="mb-1 block text-[12px] font-semibold text-muted">
              Email status
            </label>
            <select id="status" name="status" defaultValue={params.status ?? ""} className={`${inputClass} pr-7`}>
              <option value="">Any</option>
              {["valid", "catch_all", "risky", "invalid", "unverified"].map((s) => (
                <option key={s} value={s}>
                  {humanise(s)}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonClass()}>
            Apply
          </button>
          {(params.q || params.status) && (
            <Link href="/contacts" className={buttonClass("ghost")}>
              Clear
            </Link>
          )}
        </form>

        {!rows.length ? (
          <Empty title="No contacts match" detail="Import a CSV under Enrichment, or run a Lead Finder search that asks for decision-makers." />
        ) : (
          <form action={verifyContactsAction}>
            {unverified.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-sunken px-3 py-2">
                <p className="text-[12.5px]">
                  <strong>{unverified.length}</strong> address{unverified.length === 1 ? "" : "es"} have never been
                  verified. A local syntax and policy check is free; a paid mailbox check runs only if a verification
                  provider is connected.
                </p>
                <button type="submit" className={buttonClass()}>
                  Verify unverified
                </button>
              </div>
            )}
            {unverified.map((c) => (
              <input key={c.id} type="hidden" name="contactId" value={c.id} />
            ))}

            <TableWrap>
              <thead>
                <tr>
                  <Th>Contact</Th>
                  <Th>Company</Th>
                  <Th>Email</Th>
                  <Th>Phone</Th>
                  <Th>Source</Th>
                  <Th align="right">State</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="align-top">
                    <Td>
                      <div className="font-medium">
                        {row.isErased ? (
                          <span className="text-faint italic">Erased on request</span>
                        ) : (
                          [row.firstName, row.lastName].filter(Boolean).join(" ") || "Unnamed"
                        )}
                      </div>
                      {!row.isErased && row.jobTitle ? (
                        <div className="text-[11.5px] text-muted">{row.jobTitle}</div>
                      ) : null}
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        <Badge tone="neutral">{humanise(row.seniority)}</Badge>
                        <Badge tone="neutral">{humanise(row.department)}</Badge>
                      </div>
                    </Td>
                    <Td>
                      {row.companyId ? (
                        <Link href={`/companies/${row.companyId}`} className="hover:text-accent hover:underline">
                          {row.companyName}
                        </Link>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </Td>
                    <Td>
                      {row.isErased ? (
                        <span className="text-faint">—</span>
                      ) : (
                        <>
                          <div className="font-mono text-[11.5px]">{row.email ?? "—"}</div>
                          {row.email ? (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              <Badge tone={VERIFICATION_TONE[row.status] ?? "neutral"}>{humanise(row.status)}</Badge>
                              {row.verifiedAt ? (
                                <span className="text-[11px] text-faint">
                                  {row.verificationProvider} · {formatDate(row.verifiedAt)}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </>
                      )}
                    </Td>
                    <Td className="font-mono text-[11.5px]">{row.isErased ? "—" : (row.phone ?? "—")}</Td>
                    <Td>
                      <Badge tone={row.sourceProvider === "sample_dataset" ? "caution" : "neutral"}>
                        {row.sourceProvider ?? "unknown"}
                      </Badge>
                    </Td>
                    <Td align="right">
                      {row.isErased ? (
                        <Badge tone="critical">Erased</Badge>
                      ) : row.isSuppressed ? (
                        <Badge tone="critical" title={row.suppressionReason ?? undefined}>
                          Suppressed
                        </Badge>
                      ) : (
                        <Badge tone="positive">Contactable</Badge>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </form>
        )}
      </Card>

      <div className="mt-4">
        <Card>
          <h2 className="text-[15px] font-semibold">Suppress an address</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            A suppressed address is blocked from every campaign, permanently. There is no override: the check runs
            immediately before each send.
          </p>
          <form action={suppressAddressAction} className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1">
              <label htmlFor="suppress-email" className="mb-1 block text-[12px] font-semibold text-muted">
                Email address
              </label>
              <input id="suppress-email" name="email" type="email" required className={inputClass} placeholder="someone@example.com" />
            </div>
            <div>
              <label htmlFor="suppress-reason" className="mb-1 block text-[12px] font-semibold text-muted">
                Reason
              </label>
              <select id="suppress-reason" name="reason" className={`${inputClass} pr-7`}>
                <option value="manual">Added by hand</option>
                <option value="do_not_contact">Do not contact</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="complained">Complained</option>
                <option value="hard_bounced">Hard bounced</option>
              </select>
            </div>
            <button type="submit" className={buttonClass("danger")}>
              Suppress
            </button>
          </form>
        </Card>
      </div>
    </>
  );
}
