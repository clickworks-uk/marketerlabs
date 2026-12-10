import { requireSession } from "@/lib/services/session";
import { tick } from "@/lib/outbound/engine";

/**
 * Processes everything currently due.
 *
 * In production this is what a schedule calls every few minutes. It is safe to
 * call at any time: it only acts on prospects whose next send is already due,
 * and every send still passes the full permission check immediately before it
 * goes out.
 */
export async function POST(): Promise<Response> {
  const session = await requireSession();
  const result = await tick(session.organisationId, 50);
  return Response.json(result);
}
