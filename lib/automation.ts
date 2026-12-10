import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { AUTOMATION_EVENTS, automationEvents, automationSubscriptions } from "@/lib/db/schema";

export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];

/**
 * The Automation Centre bridge.
 *
 * Lead Intelligence raises events; other Marketer Labs departments and external
 * webhooks subscribe to them. Events are written to an outbox first and
 * delivered afterwards, so a failing webhook neither loses the event nor fails
 * the operation that raised it.
 */
export async function raiseAutomationEvent(
  organisationId: string,
  event: AutomationEvent,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const db = await getDb();
    const inserted = await db
      .insert(automationEvents)
      .values({ organisationId, event, payload })
      .returning({ id: automationEvents.id });

    const subscriptions = await db
      .select()
      .from(automationSubscriptions)
      .where(
        and(
          eq(automationSubscriptions.organisationId, organisationId),
          eq(automationSubscriptions.event, event),
          eq(automationSubscriptions.isActive, true),
        ),
      );

    let delivered = 0;
    let lastError: string | undefined;

    for (const subscription of subscriptions) {
      if (subscription.target !== "webhook") {
        // Internal departments read the outbox directly; recording the
        // subscription as satisfied is the whole delivery step.
        delivered += 1;
        continue;
      }
      if (!subscription.webhookUrl) continue;
      try {
        const response = await fetch(subscription.webhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ event, organisationId, payload, at: new Date().toISOString() }),
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) delivered += 1;
        else lastError = `${subscription.name}: HTTP ${response.status}`;
      } catch (error) {
        lastError = `${subscription.name}: ${error instanceof Error ? error.message : String(error)}`;
      }
    }

    if (inserted[0]) {
      await db
        .update(automationEvents)
        .set({ deliveredCount: delivered, lastError })
        .where(eq(automationEvents.id, inserted[0].id));
    }
  } catch (error) {
    // Raising an event must never break the business operation that caused it.
    console.warn("[automation] failed to raise event", event, error);
  }
}
