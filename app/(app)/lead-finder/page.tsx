import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { prospectLists } from "@/lib/db/schema";
import { CAPABILITIES, can, requireSession } from "@/lib/services/session";
import { providersFor } from "@/lib/providers/registry";
import { PageHeader } from "@/components/ui";
import { LeadFinder } from "./lead-finder-client";

export default async function LeadFinderPage({
  searchParams,
}: {
  /** Carries a sentence typed on the home screen, so it is not retyped here. */
  searchParams: Promise<{ prompt?: string }>;
}) {
  const { prompt } = await searchParams;
  const session = await requireSession();
  const db = await getDb();

  const lists = await db
    .select({ id: prospectLists.id, name: prospectLists.name })
    .from(prospectLists)
    .where(eq(prospectLists.organisationId, session.organisationId));

  const registry = providersFor(session.organisationId);

  return (
    <>
      <PageHeader
        eyebrow="Lead generation"
        title="Lead Finder"
        description="Describe the businesses you want in plain English. The request is compiled into database filters, run against every connected provider, and the results explain why each company matched — and what could not be checked."
      />
      <LeadFinder
        lists={lists}
        canImport={can(session, CAPABILITIES.purchaseData)}
        hasExternalProvider={registry.hasExternalDataProvider()}
        initialPrompt={prompt}
      />
    </>
  );
}
