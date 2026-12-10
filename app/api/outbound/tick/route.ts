import { handleSchedule } from "@vercel/schedules";
import { tickAllOrganisations } from "@/lib/outbound/engine";

/**
 * The outbound send engine's scheduled entry point.
 *
 * A private schedule function rather than a public route: only Vercel's
 * scheduler can invoke it, so there is no shared secret to store, check and
 * rotate, and no URL for anyone else to find.
 *
 * Safe to run at any cadence. It only acts on prospects whose next send is
 * already due, and every message still passes the full permission check —
 * suppression, data-use terms, geography, mailbox health, sending window —
 * immediately before it goes out, never from a queue built earlier.
 */
export const POST = handleSchedule(async (metadata) => {
  const result = await tickAllOrganisations(50);

  console.log(
    `[outbound] ${metadata.name} run ${metadata.executionId}: ` +
      `${result.organisations} organisation(s), ${result.processed} due, ${result.sent} sent` +
      `${result.rehearsal ? " (rehearsal mode — nothing transmitted)" : ""}`,
  );
});
