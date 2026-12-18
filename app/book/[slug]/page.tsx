import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { availableSlots, bookingProfileBySlug } from "@/lib/services/availability";
import { BookingForm } from "./booking-client";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const profile = await bookingProfileBySlug(slug);
  return {
    title: profile ? `Book ${profile.name} with ${profile.organisationName}` : "Booking link",
    // A booking link is personal and should not be indexed.
    robots: { index: false, follow: false },
  };
}

/**
 * The public booking page.
 *
 * No login, no navigation, no mention of the platform behind it: this is the
 * only screen a prospect ever sees, and it should read as the sender's own.
 */
export default async function BookPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await bookingProfileBySlug(slug);
  if (!profile) notFound();

  const { days, checkedAgainstCalendar, timezone } = await availableSlots({ profileId: profile.id });

  return (
    <main className="mx-auto max-w-[62ch] px-5 py-10 sm:py-16">
      <header className="mb-6">
        <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-accent">{profile.organisationName}</p>
        <h1 className="mt-1 font-display text-[26px] leading-tight font-normal tracking-[0.015em]">{profile.name}</h1>
        <p className="mt-1.5 text-[14px] text-muted">
          {profile.durationMinutes} minutes with {profile.hostName ?? profile.organisationName}.
        </p>
      </header>

      {!profile.isActive ? (
        <div className="rounded-panel border border-line bg-raised p-6">
          <h2 className="font-display text-[17px] font-normal tracking-[0.015em]">This booking link is paused</h2>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
            Reply to the email you received and {profile.hostName ?? "the sender"} will arrange a time with you
            directly.
          </p>
        </div>
      ) : (
        <BookingForm
          slug={slug}
          days={days}
          timezone={timezone}
          durationMinutes={profile.durationMinutes}
          hostName={profile.hostName}
          organisationName={profile.organisationName}
          checkedAgainstCalendar={checkedAgainstCalendar}
        />
      )}
    </main>
  );
}
