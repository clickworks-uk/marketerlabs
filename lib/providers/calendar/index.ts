import { config } from "@/lib/config";
import { asString, pick, providerFetch } from "../http";
import type { BusyPeriod, CalendarProvider } from "../types";

/**
 * Google Calendar adapter.
 *
 * Reading free/busy and writing an event are separate operations behind
 * separate grants (`canReadBusy`, `canCreateEvents` on the connection record):
 * being able to see when someone is free does not imply permission to put
 * something on their calendar.
 */
export class GoogleCalendarProvider implements CalendarProvider {
  readonly id = "google";
  readonly name = "Google Calendar";
  readonly requiredCredentials = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];

  constructor(
    private readonly clientId?: string,
    private readonly resolveAccessToken?: (credentialRef: string) => Promise<string>,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.clientId && this.resolveAccessToken);
  }

  async getBusy(credentialRef: string, from: Date, to: Date): Promise<BusyPeriod[]> {
    if (!this.resolveAccessToken) throw new Error("Google Calendar is not connected.");
    const accessToken = await this.resolveAccessToken(credentialRef);
    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      "https://www.googleapis.com/calendar/v3/freeBusy",
      {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        body: { timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: "primary" }] },
      },
    );
    const busy = pick(payload, "calendars.primary.busy");
    return Array.isArray(busy)
      ? busy.map((b) => ({
          start: new Date(asString(pick(b, "start")) ?? from),
          end: new Date(asString(pick(b, "end")) ?? from),
        }))
      : [];
  }

  async createEvent(
    credentialRef: string,
    event: { title: string; start: Date; end: Date; attendees: string[]; description?: string; location?: string },
  ): Promise<{ eventId: string }> {
    if (!this.resolveAccessToken) throw new Error("Google Calendar is not connected.");
    const accessToken = await this.resolveAccessToken(credentialRef);
    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all",
      {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        body: {
          summary: event.title,
          description: event.description,
          location: event.location,
          start: { dateTime: event.start.toISOString() },
          end: { dateTime: event.end.toISOString() },
          attendees: event.attendees.map((email) => ({ email })),
        },
      },
    );
    const id = asString(pick(payload, "id"));
    if (!id) throw new Error("Google Calendar did not return an event id.");
    return { eventId: id };
  }
}

/** Microsoft 365 calendar adapter, via Graph. */
export class MicrosoftCalendarProvider implements CalendarProvider {
  readonly id = "microsoft";
  readonly name = "Microsoft 365 Calendar";
  readonly requiredCredentials = ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"];

  constructor(
    private readonly clientId?: string,
    private readonly resolveAccessToken?: (credentialRef: string) => Promise<string>,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.clientId && this.resolveAccessToken);
  }

  async getBusy(credentialRef: string, from: Date, to: Date): Promise<BusyPeriod[]> {
    if (!this.resolveAccessToken) throw new Error("Microsoft Calendar is not connected.");
    const accessToken = await this.resolveAccessToken(credentialRef);
    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      "https://graph.microsoft.com/v1.0/me/calendar/getSchedule",
      {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        body: {
          schedules: ["me"],
          startTime: { dateTime: from.toISOString(), timeZone: "UTC" },
          endTime: { dateTime: to.toISOString(), timeZone: "UTC" },
          availabilityViewInterval: 30,
        },
      },
    );
    const items = pick(payload, "value.0.scheduleItems");
    return Array.isArray(items)
      ? items.map((item) => ({
          start: new Date(asString(pick(item, "start.dateTime")) ?? from),
          end: new Date(asString(pick(item, "end.dateTime")) ?? from),
        }))
      : [];
  }

  async createEvent(
    credentialRef: string,
    event: { title: string; start: Date; end: Date; attendees: string[]; description?: string; location?: string },
  ): Promise<{ eventId: string }> {
    if (!this.resolveAccessToken) throw new Error("Microsoft Calendar is not connected.");
    const accessToken = await this.resolveAccessToken(credentialRef);
    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      "https://graph.microsoft.com/v1.0/me/events",
      {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        body: {
          subject: event.title,
          body: { contentType: "Text", content: event.description ?? "" },
          location: event.location ? { displayName: event.location } : undefined,
          start: { dateTime: event.start.toISOString(), timeZone: "UTC" },
          end: { dateTime: event.end.toISOString(), timeZone: "UTC" },
          attendees: event.attendees.map((email) => ({
            emailAddress: { address: email },
            type: "required",
          })),
        },
      },
    );
    const id = asString(pick(payload, "id"));
    if (!id) throw new Error("Microsoft Graph did not return an event id.");
    return { eventId: id };
  }
}

export function resolveCalendarProvider(providerId: string): CalendarProvider | undefined {
  switch (providerId) {
    case "google":
      return new GoogleCalendarProvider(config.providers.googleClientId);
    case "microsoft":
      return new MicrosoftCalendarProvider(config.providers.microsoftClientId);
    default:
      return undefined;
  }
}
