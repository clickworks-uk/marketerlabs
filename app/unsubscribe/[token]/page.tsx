import { processUnsubscribe } from "@/app/actions";

export const dynamic = "force-dynamic";

/**
 * One-click unsubscribe.
 *
 * Deliberately requires no account, no login and no confirmation step: a
 * recipient who wants to be left alone should be left alone on the first
 * click, which is also what RFC 8058 one-click unsubscribe expects.
 */
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const result = await processUnsubscribe(token);

  return (
    <main className="mx-auto flex min-h-full max-w-[56ch] flex-col justify-center px-5 py-16">
      <div className="rounded-panel border border-line bg-raised p-6 shadow-[var(--shadow-card)]">
        <h1 className="font-display text-[22px] font-normal tracking-[0.015em]">
          {result.ok ? "You have been removed" : "That link did not work"}
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">{result.message}</p>

        {result.ok ? (
          <p className="mt-4 text-[13px] leading-relaxed text-muted">
            Your address has been added to a permanent suppression list. Every sequence you were in has been stopped,
            and the sender cannot contact you again through this platform.
          </p>
        ) : (
          <p className="mt-4 text-[13px] leading-relaxed text-muted">
            If you have already used this link, you are already removed. If you would like your details deleted
            entirely, reply to the message you received and ask — that request must be honoured.
          </p>
        )}
      </div>
    </main>
  );
}
