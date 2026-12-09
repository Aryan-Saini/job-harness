import { z } from "zod";
import { normalize } from "./answers.ts";
import { advanceStatus, loadApplications, recordApplication, type Application, type Status } from "./applications.ts";
import { TZ, localDay } from "./config.ts";
import { all, exec, kvGet, kvSet } from "./db.ts";
import { llm } from "./llm.ts";
import { withMailbox, type Mailbox, type Message } from "./mailbox.ts";
import { ASKS, type Ask } from "./steps.ts";
import { setRun } from "./usage.ts";

// The mail pass (`jh mail`): every email that reached the job mailbox since the last run goes to
// the fill model, which says what it is, which application it's about, and for a next step what
// it wants from you, by when, and the call it books. Plain code then decides:
//   acknowledgement ("thanks for applying")   -> tracker confirmed (applied), marked read
//   rejection                                 -> tracker rejected, marked read
//   next step (interview, assessment, reply)  -> tracker responded, left unread, on `jh board`
//   account (codes, verify your email)        -> its verify link is opened, marked read. The agents
//                                                read codes themselves; it's never a next step
//   incomplete ("finish your application")    -> the failed queue job it's about goes back in the
//                                                queue once, marked read
// Each email is handled on its own and logged in mail_events right after, so nothing is handled
// twice. A failure is logged with the steps that finished; the next run retries it once, skipping
// those, then leaves it alone. The watermark only moves when nothing is waiting on a retry.
// Afterwards, your own replies in the sent folder join their job's conversation, which is how
// `jh board` knows you answered.

const LOOKBACK_DAYS = 14;
const MAX_ATTEMPTS = 2;
/** Hiding mail (marking it read, rejecting) needs a confident verdict. */
const T_HIDE = 0.8;
/** Model calls at once. Each is a CLI process on your subscription, so a few, not all. */
const CLASSIFY_AT_ONCE = 4;

type Kind = "acknowledgement" | "rejection" | "next_step" | "account" | "incomplete" | "job_other" | "not_job";
const KINDS = {
  acknowledgement: "An automated receipt: thanks for applying, we received your application. Nothing is asked and no decision is given.",
  rejection: "The application is turned down, or the role is closed or filled.",
  next_step: "It moves an application forward or needs the candidate to act: interview or call invite, scheduling, an assessment or take-home, a recruiter asking questions or for documents, a form to sign, an offer. Not a note that an application is unfinished, and not a request to verify an email address.",
  account: "A candidate-account email: a verification code, one-time password, confirm your email, account created, password reset.",
  incomplete: "An automated note that an application or candidate profile is unfinished or was never submitted.",
  job_other: "About jobs but none of the above: job alerts, recommendations, newsletters, recruiter marketing.",
  not_job: "Not about a job or an application.",
} satisfies Record<Kind, string>;
const ASK_MEANS = {
  reply: "A written answer: questions to answer, confirm interest or details, send documents by email.",
  schedule: "Booking a time: pick a slot, send availability, use a scheduling link. Not booked yet.",
  task: "Something to complete outside email: an assessment, take-home, coding test, video screening, form or signature on a portal.",
  booked: "Confirms a call or interview that is set, moved or cancelled. Nothing else is asked.",
  completed: "Confirms the candidate finished something they asked for: assessment submitted, form received.",
  info: "Nothing is asked: a status update, thanks, a notice that they're reviewing.",
} satisfies Record<Ask, string>;

const Call = z.object({
  start: z.string().describe("ISO 8601 with the UTC offset, e.g. 2026-11-11T13:30:00-08:00"),
  end: z.string().describe("ISO 8601 with the UTC offset; empty if not stated"),
  title: z.string().describe("Short, e.g. 'Interview with Acme'"),
  link: z.string().describe("Video or join link, empty if none"),
  cancelled: z.boolean(),
});
export type CallInfo = z.infer<typeof Call>;
const Verdict = z.object({
  kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]),
  confidence: z.number().describe("0 to 1: how sure you are of kind"),
  application: z.string().describe("The id from applications this email is about, or none"),
  ask: z.enum(ASKS as [Ask, ...Ask[]]),
  deadline: z.string().describe("YYYY-MM-DD it must be done by, empty if none"),
  call: Call.nullable(),
});
type Verdict = z.infer<typeof Verdict>;

export type MailEvent = {
  id: string; uid: number; thread_id: string; date: string; sender: string; subject: string;
  kind: Kind; confidence: number; application_id: string | null; action: string;
  /** Kept for emails tied to a job, so `jh show` and agents can read them. */
  body: string; html: string | null;
  ask: Ask | null; deadline: string | null; call: string | null;
};

/** Runs the pass. `dry` classifies and prints, and touches no mail or tracker. `days` reads further back. */
export async function checkMail(opts: { dry: boolean; days?: number }): Promise<MailEvent[]> {
  setRun(`mail-${localDay()}`);
  const started = new Date().toISOString();
  const last = kvGet<string>("mail-last-run");
  // IMAP searches by day, so a day of overlap; mail_events drops what was already handled.
  const since = new Date(opts.days !== undefined ? Date.now() - opts.days * 86_400_000
    : last ? Date.parse(last) - 86_400_000 : Date.now() - LOOKBACK_DAYS * 86_400_000);

  return withMailbox(async (box) => {
    const { finished, retry } = mailState();
    const ignore = kvGet<string[]>("mail-ignore") ?? [];
    const fresh = (await box.inbox(since))
      .filter((m) => !finished.has(m.id) && m.fromAddress !== box.login.email.toLowerCase())
      .filter((m) => !ignore.some((w) => `${m.from} ${m.subject}`.toLowerCase().includes(w.toLowerCase())))
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const apps = liveApplications();

    const failed = { any: false };
    const events: MailEvent[] = [];
    const verdicts = await pool(fresh, CLASSIFY_AT_ONCE, (m) => classify(m, apps));
    for (const [i, v] of verdicts.entries()) {
      const m = fresh[i]!;
      if (v.ok) events.push(toEvent(m, v.value, apps));
      else {
        console.log(`  couldn't read "${m.subject.slice(0, 60)}": ${String(v.error).split("\n")[0]?.slice(0, 200)}`);
        if (opts.dry) continue;
        const attempts = recordEvent({ ...blank(m), action: "" }, { done: [], error: `classify: ${String(v.error).split("\n")[0]}` }, retry.get(m.id));
        if (attempts < MAX_ATTEMPTS) failed.any = true;
      }
    }
    if (!opts.dry) await adoptUnmatched(events, apps);

    for (const e of events) {
      console.log(`${e.kind.padEnd(15)} ${(e.confidence * 100).toFixed(0).padStart(3)}%  ${e.sender.replace(/<.*>/, "").trim().slice(0, 28).padEnd(28)} ${e.subject.slice(0, 60)}${e.action ? `\n${" ".repeat(21)}-> ${e.action}` : ""}`);
    }
    if (opts.dry) return events;

    for (const e of events) {
      // An ATS resend of a next step you already have stays a repeat, so a done mark still covers it (steps.ts).
      if (e.action.startsWith("next step") && repeats(e)) e.action = e.action.replace("next step, on jh board", "repeat of a next step already on jh board");
      const prior = retry.get(e.id);
      const outcome = await runSteps(steps(e, apps.find((a) => a.id === e.application_id), box), prior?.done ?? []);
      const attempts = recordEvent(e, outcome, prior);
      if (outcome.error) {
        console.log(`  FAILED ${e.subject.slice(0, 60)}: ${outcome.error}${attempts < MAX_ATTEMPTS ? " (retried next run)" : " (giving up)"}`);
        if (attempts < MAX_ATTEMPTS) failed.any = true;
      }
    }
    if (!failed.any && opts.days === undefined) kvSet("mail-last-run", started);
    console.log(`\n${fresh.length} new email${fresh.length === 1 ? "" : "s"}, ${events.filter((e) => e.action).length} acted on`);
    // Failing here loses nothing: the next run reads the same window again.
    await syncSent(box, since).catch((e: unknown) => console.log(`(couldn't read the sent folder: ${String(e).split("\n")[0]?.slice(0, 200)})`));
    return events;
  });
}

/** Applications an email can be about: everything but skipped and drafts, newest first. */
const liveApplications = () => loadApplications().filter((a) => a.status !== "skipped" && a.status !== "draft");

/** How many applications the model chooses between for one email. */
const MAX_CANDIDATES = 60;

/**
 * The applications offered to the model for one email: every one whose company the email names,
 * then the newest, up to MAX_CANDIDATES. `apps` is newest first.
 */
export function candidatesFor(apps: Application[], text: string): Application[] {
  const words = ` ${normalize(text)} `;
  const named = apps.filter((a) => {
    const k = companyKey(a.company);
    return k.length >= 3 && words.includes(` ${k} `);
  });
  return [...new Set([...named, ...apps])].slice(0, MAX_CANDIDATES);
}

/** A company name without suffixes, so "Acme, Inc." and "Acme" compare equal. */
export function companyKey(name: string): string {
  return normalize(name)
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|talent acquisition|careers|recruiting|hiring team)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sameCompany(a: string, b: string): boolean {
  const x = companyKey(a), y = companyKey(b);
  return !!x && !!y && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `));
}

const ROLE_NOT_STATED = "(role not stated)";

/**
 * The tracker entry an unmatched email belongs to: same company, and the same role when the email
 * names one (either title containing the other, or an entry whose role was never known). With no
 * role, that company's newest entry that isn't rejected. `apps` is newest first.
 */
export function existingApplication(apps: Application[], company: string, title: string): Application | undefined {
  const at = apps.filter((a) => sameCompany(a.company, company));
  if (!title) return at.find((a) => a.status !== "rejected") ?? at[0];
  const t = normalize(title);
  return at.find((a) => {
    const u = normalize(a.title);
    return u === t || (u.length > 0 && (u.includes(t) || t.includes(u)));
  }) ?? at.find((a) => !a.title || a.title === ROLE_NOT_STATED);
}

async function classify(m: Message, apps: Application[]): Promise<Verdict> {
  const candidates = candidatesFor(apps, `${m.from} ${m.subject} ${m.text.slice(0, 2000)}`);
  return llm({
    role: "fill",
    purpose: "mail",
    schema: Verdict,
    prompt: `You sort the emails that reach a job seeker's application mailbox. Read this one and answer.

kind, one of:
${Object.entries(KINDS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}
confidence: 0 to 1, how sure you are of kind.

application: which of these applications the email is about, by id. Match on the company (the sender's company, or the ATS sending for it) and the role. "none" if none fits.
${JSON.stringify(candidates.map((a) => ({ id: a.id, company: a.company, title: a.title })))}

ask: what it needs from the candidate, one of:
${Object.entries(ASK_MEANS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}

deadline: the date it must be done by, as YYYY-MM-DD. Turn "within 5 days" into a date from when it arrived. Empty if none.
call: only if it sets, moves or cancels a call or interview at a specific time. start and end as ISO 8601 with the UTC offset of the time zone the email states. If it states none, assume ${TZ}. null when no time is set.

Arrived: ${m.date}
From: ${m.from}
Subject: ${m.subject}

${m.text.slice(0, 6000)}`,
  });
}

function blank(m: Message): MailEvent {
  return { id: m.id, uid: m.uid, thread_id: m.threadId, date: m.date, sender: m.from, subject: m.subject, kind: "job_other", confidence: 0,
    application_id: null, action: "", body: m.text, html: m.html, ask: null, deadline: null, call: null };
}

function toEvent(m: Message, v: Verdict, apps: Application[]): MailEvent {
  const app = apps.find((a) => a.id === v.application);
  const e: MailEvent = { ...blank(m), kind: v.kind, confidence: Math.min(1, Math.max(0, v.confidence)), application_id: app?.id ?? null };
  if (e.kind === "next_step") {
    e.ask = v.ask;
    // Models sometimes answer "" or "none" for empty: only a real date or a readable time counts.
    e.deadline = /^\d{4}-\d{2}-\d{2}$/.test(v.deadline.trim()) ? v.deadline.trim() : null;
    e.call = v.call && Number.isFinite(Date.parse(v.call.start)) ? JSON.stringify(v.call) : null;
  }
  e.action = decide(e, app);
  return e;
}

/** The policy: what will happen to one email ("" = leave it alone). */
export function decide(e: Pick<MailEvent, "kind" | "confidence">, app: Pick<Application, "company"> | undefined): string {
  const tracker = (status: Status) => (app ? `, tracker ${app.company} -> ${status}` : "");
  if (e.kind === "account") return "account email, verify link opened, marked read";
  if (e.kind === "incomplete") return "unfinished application, back in the queue, marked read";
  if (e.kind === "next_step") return `next step, on jh board${tracker("responded")}`;
  if (e.confidence < T_HIDE) return "";
  if (e.kind === "rejection") return `marked read${tracker("rejected")}`;
  if (e.kind === "acknowledgement") return `marked read${app ? `, ${app.company} confirmed` : ""}`;
  return "";
}

const STATUS_FOR: Partial<Record<Kind, Status>> = { acknowledgement: "applied", rejection: "rejected", next_step: "responded" };

/**
 * Job emails no application matched (one you made by hand, before the harness): one model call reads
 * company and role from sender and subject, then each joins that company's entry or becomes a new one.
 * Mutates `events` and `apps` so the normal steps run on the new entry.
 */
async function adoptUnmatched(events: MailEvent[], apps: Application[]) {
  const orphans = events.filter((e) => !e.application_id && e.action && STATUS_FOR[e.kind]);
  if (!orphans.length) return;
  const { items } = await llm({
    role: "fill",
    purpose: "mail tracker",
    schema: z.object({ items: z.array(z.object({ id: z.string(), company: z.string(), title: z.string() })) }),
    prompt: `For each job email below, give the hiring company (not the ATS or job board that sent it) and the job title. Empty title if it isn't stated.
${JSON.stringify(orphans.map((e) => ({ id: e.id, from: e.sender, subject: e.subject })), null, 1)}`,
  }).catch(() => ({ items: [] }));
  for (const item of items) {
    const e = orphans.find((o) => o.id === item.id);
    if (!e || !item.company) continue;
    let app = existingApplication(apps, item.company, item.title);
    if (!app) {
      app = recordApplication({
        job: { url: `mailto:thread/${encodeURIComponent(e.thread_id)}`, company: item.company, title: item.title || ROLE_NOT_STATED, location: "", description: "" },
        site: "email",
        status: "applied",
        resume: "unknown",
        note: `found from email: ${e.subject}`,
      });
      apps.unshift(app);
    }
    e.application_id = app.id;
    e.action = decide(e, app);
  }
}

type Step = { name: string; run: () => unknown };
type Outcome = { done: string[]; error?: string };
type Prior = { attempts: number; done: string[] };

/** Runs the steps not already in `done`, in order, stopping at the first failure. */
export async function runSteps(list: Step[], done: string[]): Promise<Outcome> {
  const finished = [...done];
  for (const step of list) {
    if (finished.includes(step.name)) continue;
    try {
      await step.run();
      finished.push(step.name);
    } catch (error) {
      return { done: finished, error: `${step.name}: ${String(error).split("\n")[0]?.slice(0, 300)}` };
    }
  }
  return { done: finished };
}

/** The actions for one email, most important first. */
function steps(e: MailEvent, app: Application | undefined, box: Mailbox): Step[] {
  const tracker = (status: Status, note: string): Step[] => (app ? [{ name: "tracker", run: () => advanceStatus(app.id, status, note) }] : []);
  const read: Step = { name: "read", run: () => box.markRead(e.uid) };
  if (e.action.startsWith("next step") || e.action.startsWith("repeat")) return tracker("responded", `next step email: ${e.subject}`);
  if (e.action.startsWith("account email")) {
    const link = verifyLink(e.html ?? "");
    return [...(link ? [{ name: "verify", run: () => openLink(link) }] : []), read];
  }
  if (e.action.startsWith("unfinished")) return [{ name: "requeue", run: () => retryUnfinished(e) }, read];
  if (e.action.startsWith("marked read") && e.kind === "rejection") return [...tracker("rejected", `rejection email: ${e.subject}`), read];
  if (e.action.startsWith("marked read")) return [...tracker("applied", "confirmation email received"), read];
  return [];
}

/** A subject without Re:/Fwd:/Reminder prefixes, so an ATS resend compares equal to the original. */
export function stepKey(subject: string): string {
  return normalize(subject.replace(/^\s*((re|fwd?|reminder)\s*[:\-–]\s*)+/i, ""));
}

/** Whether an earlier next step for the same application had the same subject. */
function repeats(e: MailEvent): boolean {
  if (!e.application_id) return false;
  const earlier = all<{ subject: string }>("SELECT subject FROM mail_events WHERE application_id = ? AND id <> ? AND kind = 'next_step'", e.application_id, e.id);
  return earlier.some((r) => stepKey(r.subject) === stepKey(e.subject));
}

/**
 * Which emails are settled (handled, or failed MAX_ATTEMPTS times) and which failed before and
 * get another try, with the steps that already finished.
 */
export function mailState(): { finished: Set<string>; retry: Map<string, Prior> } {
  const rows = all<{ id: string; action: string | null; attempts: number | null; done: string | null }>("SELECT id, action, attempts, done FROM mail_events");
  const finished = new Set<string>();
  const retry = new Map<string, Prior>();
  for (const r of rows) {
    if (r.action?.startsWith("failed") && (r.attempts ?? 1) < MAX_ATTEMPTS) retry.set(r.id, { attempts: r.attempts ?? 1, done: r.done ? r.done.split(",") : [] });
    else finished.add(r.id);
  }
  return { finished, retry };
}

/** Logs one email's outcome right after its actions ran. Returns the attempt count. Only job emails keep their text. */
export function recordEvent(e: MailEvent, outcome: Outcome, prior: Prior | undefined): number {
  const attempts = (prior?.attempts ?? 0) + 1;
  const action = outcome.error ? `failed: ${outcome.error}${outcome.done.length ? ` (done: ${outcome.done.join(", ")})` : ""}` : e.action;
  const keep = e.kind === "next_step" || e.application_id !== null;
  exec([
    `INSERT INTO mail_events (id, thread_id, date, sender, subject, kind, confidence, application_id, action, processed_at, attempts, done, body, ask, deadline, call)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, confidence = excluded.confidence, application_id = excluded.application_id,
       action = excluded.action, processed_at = excluded.processed_at, attempts = excluded.attempts, done = excluded.done,
       body = excluded.body, ask = excluded.ask, deadline = excluded.deadline, call = excluded.call`,
    [e.id, e.thread_id, e.date, e.sender, e.subject, e.kind, e.confidence, e.application_id, action,
      new Date().toISOString(), attempts, outcome.done.join(","), keep ? e.body.slice(0, 20_000) : "", e.ask, e.deadline, e.call],
  ]);
  return attempts;
}

/**
 * Your replies: every sent message that answers a job email (its In-Reply-To or References names
 * one), or goes to an address a job email came from, joins that job as kind "sent".
 */
async function syncSent(box: Mailbox, since: Date) {
  const known = all<{ id: string; sender: string; application_id: string }>(
    "SELECT id, sender, application_id FROM mail_events WHERE application_id IS NOT NULL AND kind <> 'sent'",
  );
  const byId = new Map(known.map((k) => [k.id, k.application_id]));
  const byAddress = new Map(known.map((k) => [addressOf(k.sender), k.application_id]));
  let n = 0;
  for (const m of await box.sent(since)) {
    const app = m.replyTo.map((r) => byId.get(r)).find(Boolean) ?? m.to.map((t) => byAddress.get(t)).find(Boolean);
    if (!app) continue;
    exec([`INSERT OR IGNORE INTO mail_events (id, thread_id, date, sender, subject, kind, confidence, application_id, action, processed_at, body)
      VALUES (?, ?, ?, ?, ?, 'sent', 1, ?, '', ?, ?)`, [m.id, m.threadId, m.date, m.from, m.subject, app, new Date().toISOString(), m.text.slice(0, 20_000)]]);
    n++;
  }
  if (n) console.log(`${n} of your replies matched to jobs`);
}

const addressOf = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();

/**
 * The "verify your email" link in an account email's HTML: the first link whose text, or the words
 * right around it, say verify or confirm. Footer links (unsubscribe, privacy, support) never count.
 */
export function verifyLink(html: string): string | undefined {
  const text = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  for (const m of html.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const [whole, href = "", label = ""] = m;
    if (/unsubscribe|privacy|preferences|support|terms/i.test(`${href} ${text(label)}`)) continue;
    const around = `${text(html.slice(Math.max(0, m.index - 150), m.index)).slice(-60)} ${text(label)} ${text(html.slice(m.index + whole.length, m.index + whole.length + 200)).slice(0, 60)}`;
    if (/verif|confirm/i.test(around)) return href.replace(/&amp;/g, "&");
  }
}

/** Opens a link the way a click would (redirects followed); throws on an error page so the step is retried. */
async function openLink(url: string) {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30_000), headers: { "user-agent": "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130 Safari/537.36" } });
  if (res.status >= 400) throw new Error(`verify link answered ${res.status}`);
}

type Retryable = { url: string; company: string; title: string; note: string | null };

/** Failures that were a decision, not a broken form: not eligible, or already sent. Never retried. */
const DELIBERATE = /checker dropped|authori[sz]ation|sponsor|citizen|green card|clearance|already applied|relocat/i;

/**
 * The failed queue job an "application incomplete" email is about: its title appears in the email,
 * and so does the first word of its company. The longest title wins. Deliberate failures are left alone.
 */
export function unfinishedJob(rows: Retryable[], text: string): Retryable | undefined {
  const words = ` ${normalize(text)} `;
  return rows
    .filter((r) => !DELIBERATE.test(r.note ?? ""))
    .filter((r) => {
      const title = normalize(r.title), company = companyKey(r.company).split(" ")[0] ?? "";
      return title.length >= 8 && company.length >= 3 && words.includes(` ${title} `) && words.includes(` ${company} `);
    })
    .sort((a, b) => b.title.length - a.title.length)[0];
}

/** Puts the job an incomplete email is about back in the queue, once per job (kv mail-retried), so ATS nags can't loop it. */
function retryUnfinished(e: MailEvent) {
  const retried = kvGet<string[]>("mail-retried") ?? [];
  const rows = all<Retryable>("SELECT url, company, title, note FROM job_queue WHERE status IN ('failed', 'check')").filter((r) => !retried.includes(r.url));
  const job = unfinishedJob(rows, `${e.sender} ${e.subject} ${e.body}`);
  if (!job) return console.log(`  no failed job to retry for: ${e.subject.slice(0, 80)}`);
  exec(["UPDATE job_queue SET status = 'queued', claimed_by = NULL, claimed_at = NULL, note = ?, updated_at = ? WHERE url = ?",
    [`the ATS emailed that it's unfinished: ${e.subject.slice(0, 120)}`, new Date().toISOString(), job.url]]);
  kvSet("mail-retried", [...retried, job.url]);
  console.log(`  requeued ${job.company}: ${job.title}`);
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Maps `items` through `fn`, `size` at a time, in order. */
async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<Settled<R>[]> {
  const out: Settled<R>[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) {
      out[i] = await fn(items[i]!).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
    }
  }));
  return out;
}
