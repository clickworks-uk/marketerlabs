/**
 * Checks the two credit rules that matter commercially:
 *   1. A failed or empty retrieval is never charged.
 *   2. Reserved-but-unspent credits come back.
 *
 * Runs against the configured database and leaves the balance as it found it.
 */
import { balanceFor, charge, estimate, grant, release, reserve, InsufficientCreditsError } from "@/lib/credits";
import { requireSession } from "@/lib/services/session";

async function main() {
  const session = await requireSession();
  const org = session.organisationId;
  const failures: string[] = [];
  const opening = await balanceFor(org);

  /* 1. An estimate must be produced before anything is spent. */
  const quote = await estimate(org, [
    { operation: "verified_email_retrieval", quantity: 10 },
    { operation: "ai_research", quantity: 2 },
  ]);
  if (quote.total !== 10 * 2 + 2 * 4) {
    failures.push(`estimate: expected 28 credits for 10 emails + 2 research, got ${quote.total}`);
  }

  /* 2. Reserving holds credits without debiting them. */
  const { reservationId } = await reserve({
    organisationId: org,
    amount: quote.total,
    description: "check-credits: reservation",
  });
  const reserved = await balanceFor(org);
  if (reserved.balance !== opening.balance) {
    failures.push(`reserving must not debit: balance moved ${opening.balance} -> ${reserved.balance}`);
  }
  if (reserved.reserved !== opening.reserved + quote.total) {
    failures.push(`reserved counter: expected ${opening.reserved + quote.total}, got ${reserved.reserved}`);
  }

  /* 3. Charging nothing costs nothing — the "not found" path. */
  const nothing = await charge({
    organisationId: org,
    delivered: [],
    description: "check-credits: provider returned nothing",
  });
  if (nothing.charged !== 0) failures.push(`an empty delivery charged ${nothing.charged} credits`);

  const zeroQuantity = await charge({
    organisationId: org,
    delivered: [{ operation: "verified_email_retrieval", quantity: 0 }],
    description: "check-credits: zero units delivered",
  });
  if (zeroQuantity.charged !== 0) failures.push(`a zero-quantity delivery charged ${zeroQuantity.charged} credits`);

  const afterFailures = await balanceFor(org);
  if (afterFailures.balance !== opening.balance) {
    failures.push(`failed retrievals changed the balance: ${opening.balance} -> ${afterFailures.balance}`);
  }

  /* 4. Partial delivery charges only for what arrived. */
  const partial = await charge({
    organisationId: org,
    delivered: [{ operation: "verified_email_retrieval", quantity: 3 }],
    description: "check-credits: 3 of 10 delivered",
  });
  if (partial.charged !== 6) failures.push(`partial delivery: expected 6 credits for 3 emails, got ${partial.charged}`);

  /* 5. Releasing returns the whole reservation, not the spent part. */
  await release({ organisationId: org, reservationId, amount: quote.total });
  const afterRelease = await balanceFor(org);
  if (afterRelease.reserved !== opening.reserved) {
    failures.push(`release: reserved should return to ${opening.reserved}, got ${afterRelease.reserved}`);
  }

  /* 6. A double release must not go negative and hand out free credits. */
  await release({ organisationId: org, reservationId, amount: quote.total });
  const afterDouble = await balanceFor(org);
  if (afterDouble.reserved < 0) failures.push(`a double release drove the reserved counter to ${afterDouble.reserved}`);

  /* 7. An over-large reservation is refused before any work begins. */
  let refused = false;
  try {
    await reserve({ organisationId: org, amount: afterDouble.balance + 1_000_000, description: "check-credits: too big" });
  } catch (error) {
    refused = error instanceof InsufficientCreditsError;
  }
  if (!refused) failures.push("an unaffordable reservation was not refused");

  /* Put the balance back. */
  await grant({ organisationId: org, amount: partial.charged, description: "check-credits: restoring balance" });
  const closing = await balanceFor(org);
  if (closing.balance !== opening.balance) {
    failures.push(`balance not restored: ${opening.balance} -> ${closing.balance}`);
  }

  if (failures.length) {
    console.log(`${failures.length} failure(s):`);
    failures.forEach((f) => console.log("  " + f));
    process.exit(1);
  }
  console.log("Credit rules hold: estimates quote correctly, reservations do not debit,");
  console.log("failed and empty retrievals are never charged, partial delivery charges only");
  console.log("for what arrived, releases cannot go negative, and overspend is refused up front.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
