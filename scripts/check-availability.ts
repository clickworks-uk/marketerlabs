/**
 * Checks the time-zone arithmetic behind booking links.
 *
 * A booking system that is an hour out twice a year wastes real people's
 * time, so the daylight-saving boundaries are checked explicitly rather than
 * assumed.
 */
import { zonedDateParts, zonedTimeToInstant } from "@/lib/services/availability";

const failures: string[] = [];
let passed = 0;

function expectInstant(
  label: string,
  args: [number, number, number, number, number, string],
  expectedIso: string,
) {
  const actual = zonedTimeToInstant(...args).toISOString();
  if (actual === expectedIso) passed += 1;
  else failures.push(`  ${label}: expected ${expectedIso}, got ${actual}`);
}

/* London in winter is UTC+0. */
expectInstant("London 09:30 in January", [2026, 1, 15, 9, 30, "Europe/London"], "2026-01-15T09:30:00.000Z");

/* London in summer is UTC+1, so 09:30 local is 08:30 UTC. */
expectInstant("London 09:30 in July", [2026, 7, 15, 9, 30, "Europe/London"], "2026-07-15T08:30:00.000Z");

/* The day the clocks go forward: 29 March 2026 at 01:00 UTC. */
expectInstant("London 00:30 on the spring-forward day", [2026, 3, 29, 0, 30, "Europe/London"], "2026-03-29T00:30:00.000Z");
expectInstant("London 09:30 on the spring-forward day", [2026, 3, 29, 9, 30, "Europe/London"], "2026-03-29T08:30:00.000Z");

/* The day the clocks go back: 25 October 2026. */
expectInstant("London 09:30 on the fall-back day", [2026, 10, 25, 9, 30, "Europe/London"], "2026-10-25T09:30:00.000Z");

/* A zone with a half-hour offset, to catch arithmetic that assumes whole hours. */
expectInstant("Kolkata 09:30", [2026, 1, 15, 9, 30, "Asia/Kolkata"], "2026-01-15T04:00:00.000Z");

/* A zone behind UTC. */
expectInstant("New York 09:30 in January", [2026, 1, 15, 9, 30, "America/New_York"], "2026-01-15T14:30:00.000Z");

/* Round trip: the instant must report the wall-clock date it was built from. */
const roundTrips: [number, number, number, string][] = [
  [2026, 3, 29, "Europe/London"],
  [2026, 10, 25, "Europe/London"],
  [2026, 7, 4, "America/New_York"],
  [2026, 12, 31, "Asia/Kolkata"],
];
for (const [year, month, day, zone] of roundTrips) {
  const instant = zonedTimeToInstant(year, month, day, 14, 0, zone);
  const parts = zonedDateParts(instant, zone);
  if (parts.year === year && parts.month === month && parts.day === day) passed += 1;
  else failures.push(`  round trip ${year}-${month}-${day} ${zone}: came back as ${parts.year}-${parts.month}-${parts.day}`);
}

/* Weekday must be computed in the zone, not the server's. */
const newYearInstant = zonedTimeToInstant(2026, 1, 1, 12, 0, "Europe/London");
if (zonedDateParts(newYearInstant, "Europe/London").weekday === 4) passed += 1;
else failures.push("  1 January 2026 should be a Thursday in London");

/* Late evening in London is already the next day in Sydney — the check that
   catches code using the server's own date for a remote viewer. */
const lateEvening = zonedTimeToInstant(2026, 6, 15, 23, 30, "Europe/London");
if (zonedDateParts(lateEvening, "Australia/Sydney").day === 16) passed += 1;
else failures.push("  23:30 on 15 June in London should be the 16th in Sydney");

const total = passed + failures.length;
console.log(`${passed}/${total} time-zone cases correct.`);
if (failures.length) {
  console.log(`\n${failures.length} failure(s):`);
  failures.forEach((f) => console.log(f));
  process.exit(1);
}
console.log("Wall-clock windows resolve correctly across daylight-saving boundaries,");
console.log("half-hour zones and zones either side of UTC.");
