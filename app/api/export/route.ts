import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { companies, contacts, dataPoints, prospectListMembers } from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { auditLog } from "@/lib/db/schema";
import { toCsv } from "@/lib/csv";

/**
 * CSV export.
 *
 * A field whose provenance says it is not exportable is left out and counted
 * in a trailing note, rather than quietly included. That is the difference
 * between honouring a data licence and merely displaying it.
 */
export async function GET(request: Request): Promise<Response> {
  const session = await requireSession();
  if (!can(session, CAPABILITIES.exportData)) {
    return new Response("You do not have permission to export data from this organisation.", { status: 403 });
  }

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") ?? "companies";
  const listId = url.searchParams.get("listId");
  const db = await getDb();
  const org = session.organisationId;

  /* Which fields may not leave, per entity, from their recorded terms. */
  const restrictedByEntity = new Map<string, Set<string>>();
  const withheldProviders = new Set<string>();

  const nonExportable = await db
    .select({ entityId: dataPoints.entityId, field: dataPoints.field, provider: dataPoints.provider })
    .from(dataPoints)
    .where(
      and(
        eq(dataPoints.organisationId, org),
        eq(dataPoints.entityType, kind === "contacts" ? "contact" : "company"),
        sql`(${dataPoints.usageRestrictions} ->> 'exportable') = 'false'`,
      ),
    );

  for (const point of nonExportable) {
    const set = restrictedByEntity.get(point.entityId) ?? new Set<string>();
    set.add(point.field);
    restrictedByEntity.set(point.entityId, set);
    withheldProviders.add(point.provider);
  }

  let rows: Record<string, unknown>[] = [];
  let withheldCount = 0;
  let filename = "export.csv";

  const memberIds = listId
    ? (await db.select().from(prospectListMembers).where(eq(prospectListMembers.listId, listId)))
    : [];

  const redact = (entityId: string, field: string, value: unknown) => {
    if (restrictedByEntity.get(entityId)?.has(field)) {
      withheldCount += 1;
      return "[withheld: provider terms do not permit export]";
    }
    return value ?? "";
  };

  if (kind === "contacts") {
    filename = "contacts.csv";
    const where = [eq(contacts.organisationId, org), eq(contacts.isErased, false)];
    if (listId) {
      const ids = memberIds.map((m) => m.contactId).filter((id): id is string => Boolean(id));
      if (!ids.length) return csvResponse("", filename);
      where.push(inArray(contacts.id, ids));
    }

    const contactRows = await db
      .select({
        contact: contacts,
        companyName: companies.name,
        companyDomain: companies.domain,
      })
      .from(contacts)
      .leftJoin(companies, eq(contacts.companyId, companies.id))
      .where(and(...where))
      .limit(10_000);

    rows = contactRows.map(({ contact, companyName, companyDomain }) => ({
      "First name": redact(contact.id, "firstName", contact.firstName),
      "Last name": redact(contact.id, "lastName", contact.lastName),
      "Job title": redact(contact.id, "jobTitle", contact.jobTitle),
      Department: contact.department,
      Seniority: contact.seniority,
      Email: redact(contact.id, "email", contact.email),
      "Email status": contact.emailVerificationStatus,
      "Email verified": contact.emailVerifiedAt?.toISOString() ?? "",
      Phone: redact(contact.id, "phone", contact.phone),
      LinkedIn: redact(contact.id, "linkedinUrl", contact.linkedinUrl),
      Company: companyName ?? "",
      "Company domain": companyDomain ?? "",
      Suppressed: contact.isSuppressed ? "yes" : "no",
      "Suppression reason": contact.suppressionReason ?? "",
      Source: contact.sourceProvider ?? "",
      "First retrieved": contact.firstRetrievedAt?.toISOString() ?? "",
    }));
  } else {
    filename = "companies.csv";
    const where = [eq(companies.organisationId, org)];
    if (listId) {
      const ids = memberIds.map((m) => m.companyId).filter((id): id is string => Boolean(id));
      if (!ids.length) return csvResponse("", filename);
      where.push(inArray(companies.id, ids));
    }

    const companyRows = await db.select().from(companies).where(and(...where)).limit(10_000);

    rows = companyRows.map((company) => ({
      Name: company.name,
      Website: redact(company.id, "website", company.website),
      Domain: company.domain ?? "",
      Industry: redact(company.id, "industry", company.industry),
      "Sub-industry": company.subIndustry ?? "",
      Employees: redact(company.id, "employeeCount", company.employeeCount),
      "Revenue min": company.revenueMin ?? "",
      "Revenue max": company.revenueMax ?? "",
      Address: company.addressLine1 ?? "",
      City: redact(company.id, "city", company.city),
      Region: company.region ?? "",
      Postcode: redact(company.id, "postcode", company.postcode),
      Country: company.country ?? "",
      Technologies: redact(company.id, "technologies", company.technologies.join("; ")),
      LinkedIn: company.linkedinUrl ?? "",
      Description: redact(company.id, "description", company.description),
      "Enrichment status": company.enrichmentStatus,
      Source: company.sourceProvider ?? "",
      "First retrieved": company.firstRetrievedAt?.toISOString() ?? "",
    }));
  }

  let csv = toCsv(rows);

  if (withheldCount > 0) {
    csv += `\r\n"Note: ${withheldCount} value(s) were withheld because the terms recorded for them (source: ${[...withheldProviders].join(", ")}) do not permit export."\r\n`;
  }

  await db.insert(auditLog).values({
    organisationId: org,
    actorType: "user",
    actorId: session.userId,
    action: "data.exported",
    entityType: kind,
    detail: { rows: rows.length, withheldValues: withheldCount, listId },
  });

  return csvResponse(csv, filename);
}

function csvResponse(body: string, filename: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
