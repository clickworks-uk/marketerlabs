/**
 * Checks the reply classifier's rules against realistic messages.
 *
 * Run with `npx tsx scripts/check-classifier.ts`. These are the rules alone,
 * with no model involved, because opt-outs and bounces are decided by rules
 * and must never depend on a model being reachable.
 */
import { classifyReplyDeterministically } from "@/lib/ai/replies";

const CASES: [string, string][] = [
  // Opt-outs — getting any of these wrong is the worst failure in the system.
  ["Please remove me from your list.", "unsubscribe"],
  ["Unsubscribe.", "unsubscribe"],
  ["Take me off your mailing list please.", "unsubscribe"],
  ["Do not contact me again.", "unsubscribe"],
  ["Stop emailing me.", "unsubscribe"],
  ["Please delete my data under GDPR.", "unsubscribe"],
  ["I'd like to exercise my right to be forgotten.", "unsubscribe"],
  ["Not interested, and please remove me from your list.", "unsubscribe"],

  // Bounces
  ["Mail delivery failed: returning message to sender", "bounce"],
  ["550 5.1.1 The email account that you tried to reach does not exist.", "bounce"],
  ["Delivery Status Notification (Failure)", "bounce"],
  ["Your message could not be delivered: recipient rejected", "bounce"],

  // Out of office
  ["I am out of the office until 14 January with limited access to email.", "out_of_office"],
  ["Automatic reply: Annual leave", "out_of_office"],
  ["I'm on holiday and returning on the 3rd.", "out_of_office"],

  // Declines
  ["Not interested, thanks.", "not_interested"],
  ["No thanks, we're all set.", "not_interested"],
  ["We already have an agency.", "not_interested"],
  ["Thanks but we're happy with our current provider.", "not_interested"],

  // Meeting requests
  ["Thanks - happy to have a quick call next week, send some times.", "meeting_requested"],
  ["Happy to chat. When are you free?", "meeting_requested"],
  ["Let's set up a call.", "meeting_requested"],
  ["Can we jump on a quick call this week?", "meeting_requested"],
  ["Sure, here's my Calendly.", "meeting_requested"],
  ["Send me some times and I'll get it in the diary.", "meeting_requested"],
  ["What does your diary look like on Thursday?", "meeting_requested"],

  // Booked
  ["That's now in my diary, see you then.", "meeting_booked"],
  ["Invite accepted, speak Tuesday.", "meeting_booked"],

  // Interest
  ["Sounds interesting, tell me more.", "interested"],
  ["How much would something like that cost?", "interested"],
  ["Please send over more information.", "interested"],

  // Deferrals
  ["Not the right time, try me again in the new year.", "follow_up_required"],
  ["I've forwarded this to our marketing manager.", "follow_up_required"],
  ["You want to speak to my colleague about this.", "follow_up_required"],
];

let passed = 0;
const failures: string[] = [];

for (const [message, expected] of CASES) {
  const result = classifyReplyDeterministically(message);
  if (result.category === expected) passed += 1;
  else failures.push(`  "${message}"\n      expected ${expected}, got ${result.category} — ${result.reason}`);
}

/* Opt-outs must suppress; nothing else may. */
const optOut = classifyReplyDeterministically("Please remove me from your list.");
if (!optOut.suppress) failures.push("  An opt-out did not set suppress=true.");
if (!optOut.stopSequence) failures.push("  An opt-out did not stop the sequence.");

const decline = classifyReplyDeterministically("Not interested, thanks.");
if (decline.suppress) failures.push("  A plain decline wrongly set suppress=true — that is the user's decision, not ours.");

const ooo = classifyReplyDeterministically("I am out of the office until Monday.");
if (ooo.stopSequence) failures.push("  An out-of-office wrongly stopped the sequence rather than pausing it.");

console.log(`${passed}/${CASES.length} messages classified correctly.`);
if (failures.length) {
  console.log(`\n${failures.length} failure(s):`);
  failures.forEach((f) => console.log(f));
  process.exit(1);
}
console.log("Opt-out, decline and out-of-office behaviours are all correct.");
