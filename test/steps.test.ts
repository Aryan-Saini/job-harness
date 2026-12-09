import { describe, expect, it } from "vitest";
import { steps, type StepMail } from "../src/steps.ts";
import { callsFrom } from "../src/board.ts";

const day = (d: number, h = 12) => `2026-11-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00.000Z`;
const ask = (id: string, date: string, a: StepMail["ask"], subject = id, extra: Partial<StepMail> = {}): StepMail =>
  ({ id, date, kind: "next_step", ask: a, subject, ...extra });
const sent = (id: string, date: string): StepMail => ({ id, date, kind: "sent", ask: null, subject: `Re: ${id}` });
const now = Date.parse(day(8));
const run = (mail: StepMail[], extra: { calls?: { start: string }[]; doneAt?: number | null; status?: string } = {}) =>
  steps({ status: extra.status ?? "responded", mail, calls: extra.calls ?? [], doneAt: extra.doneAt ?? null, now });

describe("steps", () => {
  it("a reply ask closes when he replies after it, not before", () => {
    expect(run([ask("q", day(3), "reply"), sent("q", day(4))]).stage).toBe("waiting");
    expect(run([sent("q", day(2)), ask("q", day(3), "reply")]).stage).toBe("your_move");
  });

  it("a task stays open after his reply, and closes on their completion email or the next round", () => {
    expect(run([ask("test", day(3), "task"), sent("test", day(4))]).open.map((o) => o.mailId)).toEqual(["test"]);
    expect(run([ask("test", day(3), "task"), ask("got it", day(5), "completed")]).stage).toBe("waiting");
    expect(run([ask("test", day(3), "task"), ask("pick a time", day(6), "schedule")]).open.map((o) => o.mailId)).toEqual(["pick a time"]);
  });

  it("a task and its scheduling notice sent together don't close each other", () => {
    expect(run([ask("test", day(3, 10), "task"), ask("book after", day(3, 10), "schedule", "book")]).open).toHaveLength(2);
  });

  it("a schedule ask closes once a call after it is on the calendar", () => {
    const mail = [ask("book", day(3), "schedule")];
    expect(run(mail, { calls: [{ start: day(10) }] }).stage).toBe("scheduled");
    expect(run(mail, { calls: [{ start: day(2) }] }).stage).toBe("your_move");
  });

  it("done covers asks before it; a new ask after it reopens; an ATS resend after it doesn't", () => {
    const doneAt = Date.parse(day(5));
    expect(run([ask("test", day(3), "task")], { doneAt }).stage).toBe("waiting");
    expect(run([ask("test", day(3), "task"), ask("round 2", day(6), "reply")], { doneAt }).open.map((o) => o.mailId)).toEqual(["round 2"]);
    expect(run([ask("test", day(3), "task"), ask("test again", day(6), "task", "test", { action: "repeat of a next step already pushed" })], { doneAt }).stage).toBe("waiting");
  });

  it("invites, completions and FYIs never need you", () => {
    expect(run([ask("inv", day(3), "booked"), ask("thanks", day(4), "info"), ask("done", day(4), "completed")]).stage).toBe("waiting");
    // Untyped (classified before asks existed): an invite subject is a booked call.
    expect(run([ask("inv", day(3), null, "Invitation: Interview with X @ Wed")]).stage).toBe("waiting");
  });

  it("reminders of one ask are one open step, and the soonest deadline leads", () => {
    const r = run([ask("a", day(3), "task", "Complete your assessment", { deadline: "2026-11-12" }), ask("b", day(5), "task", "Reminder: Complete your assessment"), ask("c", day(4), "reply", "Questions", { deadline: "2026-11-10" })]);
    expect(r.open.map((o) => o.mailId).sort()).toEqual(["b", "c"]);
    expect(r.deadline).toBe("2026-11-10");
  });

  it("rejected or withdrawn closes it whatever is open", () => {
    expect(run([ask("test", day(3), "task")], { status: "rejected" }).stage).toBe("closed");
  });
});

describe("callsFrom", () => {
  const call = (start: string, cancelled = false) => ({ start, end: "", title: "Interview", link: "", cancelled });
  const row = (thread: string, date: string, c: ReturnType<typeof call>) => ({ thread_id: thread, date, call: c });

  it("keeps one call per time, however many emails confirm it", () => {
    expect(callsFrom([row("t1", day(3), call(day(11))), row("t2", day(4), call(day(11)))])).toHaveLength(1);
  });

  it("a newer time in the same thread moves the call", () => {
    expect(callsFrom([row("t1", day(3), call(day(11))), row("t1", day(4), call(day(12)))]).map((c) => c.start)).toEqual([day(12)]);
  });

  it("a cancellation removes the call at that time only", () => {
    const calls = callsFrom([row("t1", day(3), call(day(11))), row("t2", day(3), call(day(13))), row("t1", day(5), call(day(11), true))]);
    expect(calls.map((c) => c.start)).toEqual([day(13)]);
  });
});
