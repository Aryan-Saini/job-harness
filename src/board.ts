import { TZ } from "./config.ts";
import { all, exec } from "./db.ts";
import type { CallInfo } from "./mail.ts";
import { steps, type Ask, type StepMail } from "./steps.ts";

// The job board: each application's emails (theirs and yours), the calls they booked and your done
// mark, run through steps.ts. `jh board`, `jh show`, `jh done` and the nightly digest use it.

const LIVE = ["responded", "interviewing", "offer", "rejected", "withdrawn"];

export type BoardMail = StepMail & { thread_id: string | null; sender: string | null };
export type BoardCall = { start: string; title: string; link: string };
export type JobNote = { at: string; author: string; text: string };
export type BoardRow = {
  id: string; company: string; title: string | null; status: string; date: string;
  mail: BoardMail[]; calls: BoardCall[]; doneAt: number | null;
  /** jh notes on the job, oldest first. */
  notes: JobNote[];
} & ReturnType<typeof steps>;

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(",");
/** Two calls this close together are the same call. */
const CLOSE_MS = 20 * 60_000;

/**
 * The calls a job's emails booked, oldest email first: a cancellation removes the call at that time,
 * and a newer time in the same thread moves the call (the old time goes). Pure, for tests.
 */
export function callsFrom(rows: { thread_id: string | null; date: string; call: CallInfo }[]): BoardCall[] {
  const out: (BoardCall & { thread: string | null })[] = [];
  for (const r of [...rows].sort((a, b) => Date.parse(a.date) - Date.parse(b.date))) {
    const start = Date.parse(r.call.start);
    if (!Number.isFinite(start)) continue;
    const near = (c: BoardCall) => Math.abs(Date.parse(c.start) - start) < CLOSE_MS;
    const keep = out.filter((c) => !near(c) && !(r.thread_id && c.thread === r.thread_id && !r.call.cancelled));
    out.splice(0, out.length, ...keep);
    if (!r.call.cancelled) out.push({ start: new Date(start).toISOString(), title: r.call.title, link: r.call.link, thread: r.thread_id });
  }
  return out.map(({ thread: _, ...c }) => c);
}

/** Every application past "applied" (or just `only`), with its open steps, newest activity first. */
export function board(only?: string): BoardRow[] {
  const apps = all<{ id: string; company: string; title: string | null; status: string; date: string }>(
    `SELECT id, coalesce(company, 'Unknown company') AS company, title, status, date FROM applications
     WHERE ${only ? "id = ?" : `status IN (${placeholders(LIVE.length)})`}`, ...(only ? [only] : LIVE),
  );
  if (!apps.length) return [];
  const ids = apps.map((a) => a.id), marks = placeholders(ids.length);
  const mail = all<BoardMail & { application_id: string; call: string | null }>(
    `SELECT id, application_id, thread_id, sender, date, kind, ask, subject, action, deadline, call FROM mail_events
     WHERE application_id IN (${marks}) AND kind IN ('next_step', 'rejection', 'acknowledgement', 'job_other', 'sent')`, ...ids,
  );
  const state = all<{ application_id: string; done_at: string | null }>(`SELECT application_id, done_at FROM conversation_state WHERE application_id IN (${marks})`, ...ids);
  const notes = all<JobNote & { application_id: string }>(`SELECT application_id, at, author, text FROM job_notes WHERE application_id IN (${marks}) ORDER BY at`, ...ids);
  const now = Date.now();
  return apps.map((a) => {
    const own = mail.filter((m) => m.application_id === a.id);
    const calls = callsFrom(own.flatMap((m) => (m.call ? [{ thread_id: m.thread_id, date: m.date, call: JSON.parse(m.call) as CallInfo }] : [])));
    const done = Date.parse(state.find((s) => s.application_id === a.id)?.done_at ?? "");
    const doneAt = Number.isFinite(done) ? done : null;
    return { ...a, mail: own, calls, doneAt, notes: notes.filter((n) => n.application_id === a.id), ...steps({ status: a.status, mail: own, calls, doneAt, now }) };
  }).sort((x, y) => latest(y) - latest(x));
}

const latest = (r: BoardRow) => Math.max(Date.parse(r.date), ...r.mail.map((m) => Date.parse(m.date)).filter(Number.isFinite));

/** You did what they asked: closes every open ask up to now, and notes what you did. */
export function markDone(id: string, note: string) {
  const now = new Date().toISOString();
  exec(
    ["INSERT INTO conversation_state (application_id, done_at) VALUES (?, ?) ON CONFLICT(application_id) DO UPDATE SET done_at = excluded.done_at", [id, now]],
    ["INSERT INTO application_history (application_id, date, status, note) SELECT id, ?, status, ? FROM applications WHERE id = ?", [now.slice(0, 10), `marked done${note ? `: ${note}` : ""}`, id]],
    ...(note ? [["INSERT INTO job_notes (application_id, at, author, text) VALUES (?, ?, 'you', ?)", [id, now, `Done: ${note}`]] as [string, string[]]] : []),
  );
}

/** Adds a dated note to a job. `author` is "you" or the agent writing it (e.g. "claude"). */
export function addNote(id: string, text: string, author: string) {
  exec(["INSERT INTO job_notes (application_id, at, author, text) VALUES (?, ?, ?, ?)", [id, new Date().toISOString(), author, text.trim()]]);
}

/** Next-step emails the mail pass couldn't tie to an application, newest first, minus dismissed threads. */
export function loose(days: number) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  return all<{ id: string; date: string; sender: string; subject: string; thread_id: string; ask: Ask | null }>(
    `SELECT id, date, sender, subject, thread_id, ask FROM mail_events
     WHERE kind = 'next_step' AND application_id IS NULL AND processed_at > ?
       AND thread_id NOT IN (SELECT thread_id FROM mail_dismissed) ORDER BY processed_at DESC`, since,
  );
}

/** Hides loose emails for good: every thread whose id is `query` or whose sender contains it. Returns what it hid. */
export function dismiss(query: string) {
  const hits = loose(90).filter((m) => m.thread_id === query || m.sender.toLowerCase().includes(query.toLowerCase()));
  const threads = [...new Set(hits.map((m) => m.thread_id))];
  const now = new Date().toISOString();
  if (threads.length) exec(...threads.map((t): [string, string[]] => ["INSERT OR IGNORE INTO mail_dismissed (thread_id, at) VALUES (?, ?)", [t, now]]));
  return hits;
}

/** Attaches every email in a thread to an application, so it joins that job's conversation. Returns how many moved. */
export function link(threadId: string, applicationId: string): number {
  const n = all<{ n: number }>("SELECT count(*) AS n FROM mail_events WHERE thread_id = ?", threadId)[0]?.n ?? 0;
  exec(["UPDATE mail_events SET application_id = ? WHERE thread_id = ?", [applicationId, threadId]]);
  return n;
}

/** "Wed Nov 11 2:30 PM" in your time zone. */
export function when(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/,/g, "").replace(":00 ", " ");
}

/** On the board while it's been active in the last three weeks or has a call coming. */
const recent = (r: BoardRow) =>
  !!r.nextCall || Math.max(Date.parse(r.date), ...r.mail.map((m) => Date.parse(m.date)).filter(Number.isFinite)) > Date.now() - 21 * 86_400_000;

/** Open for three weeks with nothing new is usually an old ATS nag: listed apart, never dropped. */
const stale = (r: BoardRow) => r.open.every((o) => Date.parse(o.at) < Date.now() - 21 * 86_400_000);

/**
 * The board as plain text, for `jh board` and the nightly email. `mine` and `calls` are the counts
 * the digest's subject line uses.
 */
export function boardText(): { text: string; mine: number; calls: number } {
  const rows = board();
  const out: string[] = [];
  const note = (r: BoardRow) => {
    const n = r.notes.at(-1);
    if (n) out.push(`    note (${when(n.at)}, ${n.author}${r.notes.length > 1 ? `, ${r.notes.length - 1} more in jh show` : ""}): ${n.text.slice(0, 160)}`);
  };
  const last = all<{ at: string | null }>("SELECT max(processed_at) AS at FROM mail_events")[0]?.at;
  out.push(`mail pass last ran ${when(last) || "never (jh mail)"}`, "");
  const mine = rows.filter((r) => r.stage === "your_move" && !stale(r)).sort((x, y) => (x.deadline ?? "9").localeCompare(y.deadline ?? "9"));
  out.push(`YOUR MOVE (${mine.length})`);
  for (const r of mine) {
    out.push(`- ${r.company} | ${r.title ?? ""} | ${r.status}${r.nextCall ? `  · call ${when(r.nextCall)}` : ""}`, `    ${r.id}`);
    for (const o of r.open) out.push(`    ${o.ask.padEnd(8)} ${o.subject.slice(0, 90)} (${when(o.at)})${o.deadline ? `  DUE ${o.deadline}` : ""}`);
    note(r);
  }
  const calls = rows.filter((r) => r.nextCall && r.stage !== "closed").sort((x, y) => x.nextCall!.localeCompare(y.nextCall!));
  out.push("", `CALLS COMING UP (${calls.length})`);
  for (const r of calls) {
    const call = r.calls.find((c) => c.start === r.nextCall);
    out.push(`- ${when(r.nextCall)}  ${r.company} | ${r.title ?? ""}`, ...(call?.link ? [`    ${call.link}`] : []));
    note(r);
  }
  const waiting = rows.filter((r) => r.stage === "waiting" && recent(r));
  out.push("", `WAITING ON THEM (${waiting.length})`, waiting.map((r) => r.company).join(", ") || "none");
  const old = rows.filter((r) => r.stage === "your_move" && stale(r));
  if (old.length) out.push("", `STALE: open over 3 weeks, nothing new (${old.length}): ${old.map((r) => r.company).join(", ")}`, "  jh show <company> to check, jh done <company> to clear");
  const stray = loose(7).length;
  if (stray) out.push("", `${stray} loose next step${stray > 1 ? "s" : ""} not tied to a job: jh loose`);
  return { text: out.join("\n"), mine: mine.length, calls: calls.length };
}
