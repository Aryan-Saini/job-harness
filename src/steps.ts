// Which of a job's asks are still open, from its emails, your replies, its calls and your done mark.
// Pure: no db, no imports, so `jh board`, `jh show` and the nightly digest compute it the same way.
//
// The rule: a step is only done when you say so (jh done), or when you did the thing it asked.
//   reply     done by your email after it, or your done mark
//   schedule  done by your email after it, a call that starts after it (booked), or your done mark
//   task      done by their email confirming you finished it ("completed"), by them moving you on
//             (a scheduling ask or booked call that comes after it), or your done mark.
//             Your reply alone isn't enough: "I'll do it Friday" is a reply too.
// A done mark covers every ask before it. A new ask after it reopens the job, except an ATS
// resend of an ask you already marked done (the mail pass logs those as "repeat ...").

/** What a next-step email wants from you (the mail pass reads it). */
export type Ask = "reply" | "schedule" | "task" | "booked" | "completed" | "info";
export const ASKS: Ask[] = ["reply", "schedule", "task", "booked", "completed", "info"];
/** Asks that need you to do something. */
const ACTIONABLE = new Set<Ask>(["reply", "schedule", "task"]);

export type StepMail = {
  id: string;
  /** ISO or RFC 2822, anything Date.parse reads. */
  date: string;
  kind: string;
  ask: Ask | null;
  subject: string | null;
  /** The mail pass's action; "repeat ..." marks an ATS resend of an ask already pushed. */
  action?: string | null;
  /** Due date the email states (YYYY-MM-DD or ISO), when it states one. */
  deadline?: string | null;
};
export type StepCall = { start: string };
export type Stage = "your_move" | "scheduled" | "waiting" | "closed";
export type OpenStep = { mailId: string; ask: Ask; subject: string; at: string; deadline: string | null };

/** Calendar invites and their updates: next steps by kind, but the call they book is the step, not a request of you. */
export const INVITE = /^(updated invitation|invitation|accepted|declined|canceled event|cancelled event)\b/i;

/** An email's ask, falling back for emails classified before asks were typed: invites booked something, the rest want a reply. */
export function askOf(m: Pick<StepMail, "ask" | "subject">): Ask {
  return m.ask ?? (INVITE.test(m.subject ?? "") ? "booked" : "reply");
}

const at = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
const HOUR = 3_600_000;

/**
 * The open asks and stage for one application. `doneAt` is your latest done mark (ms), `now` the
 * current time (ms). Rejected and withdrawn applications are closed whatever is open.
 */
export function steps(input: { status: string; mail: StepMail[]; calls: StepCall[]; doneAt: number | null; now: number }) {
  const { mail, calls, doneAt, now } = input;
  const sent = mail.filter((m) => m.kind === "sent").map((m) => at(m.date));
  const completions = mail.filter((m) => m.kind === "next_step" && m.ask === "completed").map((m) => at(m.date));
  // The next round (a time to book, or a booked call) means they have what the task asked for.
  // An hour's gap, since one ATS sends the task and its scheduling notice together.
  const movedOn = mail.filter((m) => m.kind === "next_step" && (m.ask === "schedule" || m.ask === "booked")).map((m) => at(m.date) - HOUR);
  const callStarts = calls.map((c) => at(c.start));
  const done = doneAt ?? -Infinity;
  const after = (times: number[], t: number) => times.some((x) => x > t);

  const open: OpenStep[] = [];
  for (const m of mail) {
    if (m.kind !== "next_step") continue;
    const ask = askOf(m);
    if (!ACTIONABLE.has(ask)) continue;
    const t = at(m.date);
    // A resend after your done mark is the same ask you already handled, not a new one.
    if (t <= done || (m.action?.startsWith("repeat") && done > -Infinity)) continue;
    const handled = ask === "reply" ? after(sent, t)
      : ask === "schedule" ? after(sent, t) || after(callStarts, t)
      : after(completions, t) || after(movedOn, t);
    if (!handled) open.push({ mailId: m.id, ask, subject: m.subject ?? "", at: new Date(t || 0).toISOString(), deadline: m.deadline ?? null });
  }
  // One line per kind of ask: three reminders for the same assessment are one thing to do.
  const latest = new Map<string, OpenStep>();
  for (const s of open.sort((x, y) => at(x.at) - at(y.at))) latest.set(`${s.ask} ${s.subject.replace(/^(re|fwd?|reminder)\s*:\s*/gi, "").toLowerCase()}`, s);
  const openSteps = [...latest.values()];

  const nextCall = calls.map((c) => c.start).filter((s) => at(s) > now).sort()[0] ?? null;
  const stage: Stage = input.status === "rejected" || input.status === "withdrawn" ? "closed"
    : openSteps.length ? "your_move" : nextCall ? "scheduled" : "waiting";
  const deadlines = openSteps.map((s) => s.deadline).filter((d): d is string => !!d).sort();
  return { stage, open: openSteps, nextCall, deadline: deadlines[0] ?? null };
}
