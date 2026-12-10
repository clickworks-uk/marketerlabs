import { config } from "@/lib/config";
import { asString, pick, providerFetch } from "../http";
import type { InboundEmail, OutboundEmail, SendResult, SendingProvider } from "../types";

/**
 * Rehearsal provider. Used whenever MARKETERLABS_LIVE_SENDING is not enabled.
 *
 * Everything upstream behaves identically — the message is rendered, scheduled,
 * recorded, counted against the mailbox's daily limit and shown in the UI — but
 * nothing is transmitted. This is what stops a half-configured installation
 * mailing real people, and it is deliberately the default.
 */
export class RehearsalSendingProvider implements SendingProvider {
  readonly id = "rehearsal";
  readonly name = "Rehearsal (nothing is transmitted)";
  readonly requiredCredentials: string[] = [];

  isConfigured(): boolean {
    return true;
  }

  async send(): Promise<SendResult> {
    return {
      accepted: true,
      providerMessageId: `rehearsal-${crypto.randomUUID()}`,
      rehearsal: true,
    };
  }
}

/** Resend adapter. */
export class ResendProvider implements SendingProvider {
  readonly id = "resend";
  readonly name = "Resend";
  readonly requiredCredentials = ["RESEND_API_KEY"];
  readonly providerDailyLimit = undefined;

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async send(email: OutboundEmail): Promise<SendResult> {
    if (!this.isConfigured()) return { accepted: false, error: "Resend is not configured." };
    try {
      const payload = await providerFetch<Record<string, unknown>>(this.id, "https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${this.apiKey}` },
        body: {
          from: `${email.fromName} <${email.from}>`,
          to: [email.to],
          reply_to: email.replyTo,
          subject: email.subject,
          text: email.text,
          html: email.html,
          headers: {
            ...email.headers,
            ...(email.listUnsubscribeUrl
              ? {
                  "List-Unsubscribe": `<${email.listUnsubscribeUrl}>`,
                  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                }
              : {}),
          },
        },
      });
      return { accepted: true, providerMessageId: asString(pick(payload, "id")) };
    } catch (error) {
      return { accepted: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

/** SendGrid adapter. */
export class SendGridProvider implements SendingProvider {
  readonly id = "sendgrid";
  readonly name = "SendGrid";
  readonly requiredCredentials = ["SENDGRID_API_KEY"];

  constructor(private readonly apiKey?: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async send(email: OutboundEmail): Promise<SendResult> {
    if (!this.isConfigured()) return { accepted: false, error: "SendGrid is not configured." };
    try {
      await providerFetch(this.id, "https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: { authorization: `Bearer ${this.apiKey}` },
        body: {
          personalizations: [{ to: [{ email: email.to }] }],
          from: { email: email.from, name: email.fromName },
          reply_to: email.replyTo ? { email: email.replyTo } : undefined,
          subject: email.subject,
          content: [
            { type: "text/plain", value: email.text },
            ...(email.html ? [{ type: "text/html", value: email.html }] : []),
          ],
          headers: email.listUnsubscribeUrl
            ? {
                "List-Unsubscribe": `<${email.listUnsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              }
            : email.headers,
          // Click/open tracking is left off: open rate is not treated as a
          // measure of success here, and tracking pixels add a privacy cost
          // for no analytical gain.
          tracking_settings: { click_tracking: { enable: false }, open_tracking: { enable: false } },
        },
      });
      return { accepted: true };
    } catch (error) {
      return { accepted: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

/**
 * Google Workspace (Gmail API) adapter.
 *
 * Sends as the connected user through Gmail, which is the right route for cold
 * outbound from a real mailbox: the mail carries that mailbox's reputation and
 * threading, and replies land in it naturally. Requires an OAuth access token
 * resolved from the stored credential reference.
 */
export class GmailProvider implements SendingProvider {
  readonly id = "google";
  readonly name = "Google Workspace (Gmail)";
  readonly requiredCredentials = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  /** Workspace accounts cap external recipients per day; stay well inside it. */
  readonly providerDailyLimit = 500;

  constructor(
    private readonly clientId?: string,
    private readonly resolveAccessToken?: (credentialRef: string) => Promise<string>,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.clientId && this.resolveAccessToken);
  }

  /** Builds an RFC 5322 message and base64url-encodes it for the Gmail API. */
  private buildRaw(email: OutboundEmail): string {
    const headers = [
      `From: ${email.fromName} <${email.from}>`,
      `To: ${email.to}`,
      email.replyTo ? `Reply-To: ${email.replyTo}` : undefined,
      `Subject: ${email.subject}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      email.listUnsubscribeUrl ? `List-Unsubscribe: <${email.listUnsubscribeUrl}>` : undefined,
      email.listUnsubscribeUrl ? "List-Unsubscribe-Post: List-Unsubscribe=One-Click" : undefined,
      ...Object.entries(email.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    ].filter(Boolean);

    const message = `${headers.join("\r\n")}\r\n\r\n${email.text}`;
    return Buffer.from(message, "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  async send(email: OutboundEmail, credentialRef?: string): Promise<SendResult> {
    if (!this.isConfigured() || !credentialRef || !this.resolveAccessToken) {
      return { accepted: false, error: "Gmail mailbox is not connected." };
    }
    try {
      const accessToken = await this.resolveAccessToken(credentialRef);
      const payload = await providerFetch<Record<string, unknown>>(
        this.id,
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        {
          method: "POST",
          headers: { authorization: `Bearer ${accessToken}` },
          body: { raw: this.buildRaw(email) },
        },
      );
      return { accepted: true, providerMessageId: asString(pick(payload, "id")) };
    } catch (error) {
      return { accepted: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async fetchReplies(credentialRef: string, since: Date): Promise<InboundEmail[]> {
    if (!this.resolveAccessToken) return [];
    const accessToken = await this.resolveAccessToken(credentialRef);
    const after = Math.floor(since.getTime() / 1000);
    const list = await providerFetch<Record<string, unknown>>(
      this.id,
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(`is:inbox after:${after}`)}&maxResults=50`,
      { headers: { authorization: `Bearer ${accessToken}` } },
    );

    const ids = Array.isArray(list.messages)
      ? list.messages.map((m) => asString(pick(m, "id"))).filter((v): v is string => Boolean(v))
      : [];

    const replies: InboundEmail[] = [];
    for (const id of ids) {
      const full = await providerFetch<Record<string, unknown>>(
        this.id,
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`,
        { headers: { authorization: `Bearer ${accessToken}` } },
      );
      const headerList = (pick(full, "payload.headers") ?? []) as { name?: string; value?: string }[];
      const header = (name: string) =>
        headerList.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value;
      const bodyData = asString(pick(full, "payload.body.data", "payload.parts.0.body.data"));
      const text = bodyData
        ? Buffer.from(bodyData.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")
        : (asString(pick(full, "snippet")) ?? "");

      replies.push({
        providerMessageId: id,
        from: header("From") ?? "",
        to: header("To") ?? "",
        subject: header("Subject"),
        text,
        receivedAt: new Date(Number(asString(pick(full, "internalDate")) ?? Date.now())),
        inReplyTo: header("In-Reply-To"),
      });
    }
    return replies;
  }
}

/** Microsoft 365 (Graph) adapter. */
export class MicrosoftGraphProvider implements SendingProvider {
  readonly id = "microsoft";
  readonly name = "Microsoft 365 (Outlook)";
  readonly requiredCredentials = ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"];
  readonly providerDailyLimit = 10_000;

  constructor(
    private readonly clientId?: string,
    private readonly resolveAccessToken?: (credentialRef: string) => Promise<string>,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.clientId && this.resolveAccessToken);
  }

  async send(email: OutboundEmail, credentialRef?: string): Promise<SendResult> {
    if (!this.isConfigured() || !credentialRef || !this.resolveAccessToken) {
      return { accepted: false, error: "Microsoft mailbox is not connected." };
    }
    try {
      const accessToken = await this.resolveAccessToken(credentialRef);
      await providerFetch(this.id, "https://graph.microsoft.com/v1.0/me/sendMail", {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        body: {
          message: {
            subject: email.subject,
            body: { contentType: "Text", content: email.text },
            toRecipients: [{ emailAddress: { address: email.to } }],
            replyTo: email.replyTo ? [{ emailAddress: { address: email.replyTo } }] : undefined,
            internetMessageHeaders: email.listUnsubscribeUrl
              ? [{ name: "List-Unsubscribe", value: `<${email.listUnsubscribeUrl}>` }]
              : undefined,
          },
          saveToSentItems: true,
        },
      });
      return { accepted: true };
    } catch (error) {
      return { accepted: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async fetchReplies(credentialRef: string, since: Date): Promise<InboundEmail[]> {
    if (!this.resolveAccessToken) return [];
    const accessToken = await this.resolveAccessToken(credentialRef);
    const payload = await providerFetch<Record<string, unknown>>(
      this.id,
      `https://graph.microsoft.com/v1.0/me/messages?$filter=receivedDateTime ge ${since.toISOString()}&$top=50&$select=id,from,toRecipients,subject,bodyPreview,receivedDateTime,internetMessageId`,
      { headers: { authorization: `Bearer ${accessToken}` } },
    );
    const rows = Array.isArray(payload.value) ? payload.value : [];
    return rows.map((row) => ({
      providerMessageId: asString(pick(row, "id")) ?? crypto.randomUUID(),
      from: asString(pick(row, "from.emailAddress.address")) ?? "",
      to: asString(pick(row, "toRecipients.0.emailAddress.address")) ?? "",
      subject: asString(pick(row, "subject")),
      text: asString(pick(row, "bodyPreview")) ?? "",
      receivedAt: new Date(asString(pick(row, "receivedDateTime")) ?? Date.now()),
    }));
  }
}

/**
 * Chooses the provider for a mailbox. Live sending must be switched on
 * explicitly; until it is, every mailbox resolves to the rehearsal provider
 * regardless of how well configured it otherwise is.
 */
export function resolveSendingProvider(providerId: string): SendingProvider {
  if (!config.liveSending) return new RehearsalSendingProvider();

  switch (providerId) {
    case "resend":
      return new ResendProvider(config.providers.resend);
    case "sendgrid":
      return new SendGridProvider(config.providers.sendgrid);
    case "google":
      return new GmailProvider(config.providers.googleClientId);
    case "microsoft":
      return new MicrosoftGraphProvider(config.providers.microsoftClientId);
    default:
      return new RehearsalSendingProvider();
  }
}
