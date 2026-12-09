import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { HOME, listResumes, models, paths, resumePath, type ModelRole } from "./config.ts";
import { all } from "./db.ts";
import { llm, specFor } from "./llm.ts";
import { mailLogin, testLogin } from "./mailbox.ts";
import { isScheduled } from "./nightly.ts";
import { profile } from "./profile.ts";
import { siteKey } from "./sites.ts";

// Seeing what fails, so it can get better: `jh failures` sorts every failed or unconfirmed job by
// platform and by reason (the same buckets as docs/failures.md), with the fix for each and the run
// folders to look at. `jh doctor` checks the machinery: models, Chrome, resume, mailbox, schedule.
// docs/improving.md is the loop; skills/improve-harness hands it to a coding agent.

/** Reason buckets, first match wins, with what usually fixes each. */
export const REASONS: { reason: string; match: RegExp; fix: string }[] = [
  { reason: "needs your answer", match: /required fields left|jh questions|pending|needs (your|the applicant)/i, fix: "jh answer, then jh context check for the gaps behind them" },
  { reason: "captcha", match: /captcha|turnstile|bot check|are you human/i, fix: "review mode with a visible browser, and solve it by hand" },
  { reason: "linkedin daily limit", match: /easy apply limit|daily limit|limit reached/i, fix: "LinkedIn's own cap: stop for the day" },
  { reason: "model or usage limit", match: /usage limit|rate.?limit|429|exited \d|timed? ?out|overloaded|api error|failed: Error/i, fix: "infrastructure, not the job: jh doctor, then requeue" },
  { reason: "not eligible", match: /sponsor|authori[sz]ation|citizen|clearance|french|bilingual|enrol|co-?op|student|relocat|us[- ]only|years of experience/i, fix: "often a correct skip: add the words to skipTitleWords, or the facts to context.md" },
  { reason: "login or verification", match: /log ?in|sign ?in|account|verif|password|sso|2fa|one-time|code/i, fix: "jh open <url> and sign in once, or jh login set <host>" },
  { reason: "upload", match: /upload|attachment|resume file|cv file/i, fix: "check the resume PDF opens (jh doctor); some sites need a .docx" },
  { reason: "iframe or popup", match: /iframe|frame|popup|new window/i, fix: "a platform bug: see platforms/<site>, then fix src/dom.ts or src/fields.ts" },
  { reason: "posting closed", match: /closed|no longer|not found|404|expired|filled/i, fix: "nothing to fix" },
  { reason: "stuck validation", match: /required|validation|invalid|didn't go through|no confirmation/i, fix: "open the run folder: a field shows a value the site didn't take" },
  { reason: "browser", match: /browser|target closed|crash|navigation|net::/i, fix: "infrastructure: rerun; jh doctor if it repeats" },
];

export const reasonOf = (note: string | null): string => REASONS.find((r) => r.match.test(note ?? ""))?.reason ?? "other";

type Failed = { url: string; company: string; title: string; status: string; note: string | null; updated_at: string; run: string | null };

/** Failed and unconfirmed jobs in the last `days`, by platform and reason, newest first. */
export function failureReport(days: number) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = all<Failed>(
    `SELECT q.url, q.company, q.title, q.status, q.note, q.updated_at, (SELECT run FROM applications a WHERE a.url = q.url AND a.run <> '' LIMIT 1) AS run
     FROM job_queue q WHERE q.updated_at > ? AND q.status IN ('failed', 'check', 'done') ORDER BY q.updated_at DESC`, since,
  );
  const platform = new Map<string, { done: number; failed: number; check: number }>();
  for (const r of rows) {
    const site = safeSite(r.url);
    const p = platform.get(site) ?? { done: 0, failed: 0, check: 0 };
    p[r.status as "done" | "failed" | "check"]++;
    platform.set(site, p);
  }
  const failed = rows.filter((r) => r.status !== "done").map((r) => ({ ...r, site: safeSite(r.url), reason: r.status === "check" ? "stuck validation" : reasonOf(r.note) }));
  const reasons = new Map<string, number>();
  for (const f of failed) reasons.set(f.reason, (reasons.get(f.reason) ?? 0) + 1);
  return {
    platforms: [...platform].map(([site, p]) => ({ site, ...p, total: p.done + p.failed + p.check })).sort((a, b) => b.total - a.total),
    reasons: [...reasons].sort((a, b) => b[1] - a[1]),
    failed,
  };
}

const safeSite = (url: string) => {
  try {
    return siteKey(url);
  } catch {
    return "unknown";
  }
};

/** Prints the report. `filter` narrows the examples to a reason or platform. */
export function printFailures(days: number, filter?: string) {
  const r = failureReport(days);
  if (!r.platforms.length) return console.log(`Nothing finished in the last ${days} days. jh next or jh run first.`);
  console.log(`Last ${days} days, by platform:\n`);
  console.log(`  ${"platform".padEnd(20)} ${"jobs".padStart(5)} ${"sent".padStart(5)} ${"failed".padStart(7)} ${"check".padStart(6)}  sent %`);
  for (const p of r.platforms) console.log(`  ${p.site.padEnd(20)} ${String(p.total).padStart(5)} ${String(p.done).padStart(5)} ${String(p.failed).padStart(7)} ${String(p.check).padStart(6)}  ${Math.round((p.done / p.total) * 100)}%`);
  if (!r.failed.length) return console.log("\nNo failures.");
  console.log(`\nWhy ${r.failed.length} didn't go through:\n`);
  for (const [reason, n] of r.reasons) console.log(`  ${String(n).padStart(4)}  ${reason.padEnd(22)} ${REASONS.find((x) => x.reason === reason)?.fix ?? "open the run folder and read the note"}`);
  const shown = r.failed.filter((f) => !filter || `${f.reason} ${f.site}`.includes(filter.toLowerCase())).slice(0, 12);
  console.log(`\n${filter ? `"${filter}"` : "Latest"}:`);
  for (const f of shown) {
    console.log(`\n  ${f.company} | ${f.title}  [${f.site}, ${f.reason}]\n    ${(f.note ?? "").slice(0, 220)}\n    ${f.url}`);
    if (f.run) console.log(`    run folder: ${join(paths.runs, f.run)}`);
  }
  console.log(`\nReproduce one without submitting: jh apply <url> --submit dry. The loop for fixing them: docs/improving.md`);
}

type Check = { ok: boolean | null; what: string; detail: string };

/** Checks the machinery and prints ok / FAIL / skip for each. `live` also calls each model once. */
export async function doctor({ live = true } = {}) {
  const checks: Check[] = [];
  const add = (ok: boolean | null, what: string, detail = "") => {
    checks.push({ ok, what, detail });
    console.log(`  ${ok === null ? "skip" : ok ? "ok  " : "FAIL"}  ${what}${detail ? `  ${detail}` : ""}`);
  };
  const major = Number(process.versions.node.split(".")[0]);
  add(major >= 24, `Node ${process.versions.node}`, major >= 24 ? "" : "needs 24 or newer");
  const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
  add(!!chrome, "Chrome", chrome ?? "not found: install Google Chrome, or npx playwright install chromium");
  try {
    add(profile().email !== "jane@example.com", "profile.json", profile().email === "jane@example.com" ? "still the template" : profile().email);
  } catch (e) {
    add(false, "profile.json", String(e).split("\n")[0]);
  }
  const resume = listResumes()[0];
  if (!resume) add(false, "resume", `no PDF in ${paths.resumes}`);
  else {
    try {
      const text = execFileSync("pdftotext", [resumePath(resume), "-"], { encoding: "utf8" });
      add(text.trim().length > 200, `resume ${resume}.pdf`, text.trim().length > 200 ? `${statSync(resumePath(resume)).size >> 10} KB, text readable` : "no text in it: export it from Word or Docs, not a scan");
    } catch {
      add(null, `resume ${resume}.pdf`, "pdftotext missing, so its text wasn't checked");
    }
  }
  const context = existsSync(paths.context) ? readFileSync(paths.context, "utf8") : "";
  add(context.includes("## Target roles") && context.length > 1500, "context.md", context.length > 1500 ? `${context.split("\n").length} lines` : "short: run jh context");
  for (const role of Object.keys(models) as ModelRole[]) {
    if (!live) {
      add(null, `model ${role} (${specFor(role)})`, "not called (--no-live)");
      continue;
    }
    const started = Date.now();
    const ok = await llm({ role, purpose: "doctor", prompt: 'Reply with ok set to true.', schema: z.object({ ok: z.boolean() }) })
      .then((r) => r.ok, (e: Error) => e.message.split("\n")[0]?.slice(0, 160) ?? "failed");
    add(ok === true, `model ${role} (${specFor(role)})`, ok === true ? `${((Date.now() - started) / 1000).toFixed(1)}s` : String(ok));
  }
  const login = mailLogin();
  if (!login) add(null, "job mailbox", "not set up (jh mail login)");
  else add(await testLogin(login).then(() => true, () => false), `job mailbox ${login.email}`, "");
  const log = join(HOME, "nightly.log");
  const lastRun = existsSync(log) ? readFileSync(log, "utf8").match(/=== (\S+) jh nightly/g)?.at(-1)?.slice(4, 23) : undefined;
  add(isScheduled() ? true : null, "nightly schedule", isScheduled() ? `last ran ${lastRun ?? "never"}` : "not installed (jh schedule install)");
  const stuck = all<{ n: number }>("SELECT count(*) AS n FROM job_queue WHERE status = 'applying' AND claimed_at < ?", new Date(Date.now() - 3_600_000).toISOString())[0]?.n ?? 0;
  add(stuck === 0, "queue", stuck ? `${stuck} job(s) stuck in applying for over an hour: jh run requeues them` : "");
  const bad = checks.filter((c) => c.ok === false).length;
  console.log(bad ? `\n${bad} problem${bad > 1 ? "s" : ""}. SETUP.md has a Troubleshooting section for each.` : "\nAll good.");
  return checks;
}
