import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { loadBank, normalize, remember, saveBank } from "./answers.ts";
import { apply } from "./apply.ts";
import { ask } from "./browser.ts";
import { listResumes, paths, resumePath } from "./config.ts";
import { all, exec, kvGet, kvSet } from "./db.ts";
import { checkFit } from "./fit.ts";
import { jevClient } from "./jev.ts";
import { llm } from "./llm.ts";
import { mailLogin } from "./mailbox.ts";
import { isScheduled } from "./nightly.ts";
import { listPending, resolvePending } from "./pending.ts";
import { EEO } from "./planner.ts";
import { profile, ruleAnswer } from "./profile.ts";
import { defaultLogin } from "./secrets.ts";
import { DEFAULTS, settings } from "./settings.ts";
import { listSites } from "./sites.ts";
import { discover, type Posting } from "./sources/index.ts";

// Onboarding, in the order SETUP.md walks it:
//   jh roles             what your searches find right now; `jh roles queue` keeps them
//   jh questions collect dry-runs a few queued roles, so every question those forms ask is on file
//   jh context           an interview: the questions every application asks, then the ones those
//                        forms asked, then the write model folds it all (and your resume) into context.md
//   jh context check     what forms ask that context.md doesn't answer yet
//   jh init              the checklist: what's done, what's next

const now = () => new Date().toISOString();

/** Postings your searches find now (settings sources, searches, locations), filtered and new to you. */
export async function findRoles(opts: { queue: boolean; headless?: boolean; cdp?: string }): Promise<Posting[]> {
  const s = settings();
  console.log(`Searching ${s.sources.join(", ")} for ${s.searches.map((q) => `"${q}"`).join(", ")} in ${s.locations.join(", ")} (last ${s.maxAgeHours}h)...`);
  const postings = await discover({ headless: opts.headless, cdp: opts.cdp });
  for (const p of postings) console.log(`  ${p.title.slice(0, 60).padEnd(60)} ${p.company.slice(0, 28).padEnd(28)} ${p.location.slice(0, 30)}\n    ${p.url}`);
  console.log(`\n${postings.length} new posting${postings.length === 1 ? "" : "s"}.`);
  if (!postings.length) {
    console.log("Nothing new. Widen it: jh set searches \"software engineer | backend engineer\", jh set maxAgeHours 72, jh set locations \"Canada | Remote\"");
    return postings;
  }
  if (!opts.queue) {
    console.log("Not the right roles? Change searches, locations or skipTitleWords (jh settings). Right roles? jh roles queue");
    return postings;
  }
  // With Jev, each one is fit-checked first, like the runner. Without, they're queued unchecked.
  let queued = 0;
  for (const p of postings) {
    const fit = jevClient() ? await checkFit({ url: p.url, title: p.title, company: p.company, location: p.location, description: p.description ?? "" }, s.resume).catch(() => undefined) : undefined;
    if (fit && (fit.verdict === "skip" || (fit.verdict === "maybe" && s.minFit === "apply"))) continue;
    exec([`INSERT OR IGNORE INTO job_queue (url, title, company, location, source, fit_verdict, fit_score, status, added_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`, [p.url, p.title, p.company, p.location, p.source, fit?.verdict ?? "new", fit?.score ?? 0, now(), now()]]);
    queued++;
  }
  console.log(`Queued ${queued}${jevClient() ? ` (Jev skipped ${postings.length - queued})` : ""}. Next: jh questions collect`);
  return postings;
}

/**
 * Dry-runs the best `count` queued roles: every form is filled and nothing is submitted, and each
 * question it couldn't answer is filed (jh questions). The jobs stay queued for later.
 */
export async function collectQuestions(count: number, browser: { headless: boolean; cdp?: string }) {
  const rows = all<{ url: string; company: string; title: string }>("SELECT url, company, title FROM job_queue WHERE status = 'queued' ORDER BY fit_score DESC, added_at LIMIT ?", count);
  if (!rows.length) throw new Error("Queue is empty. Run jh roles queue first, or dry-run any posting: jh apply <url> --submit dry");
  const before = listPending().length;
  for (const [i, r] of rows.entries()) {
    console.log(`\n=== ${i + 1}/${rows.length} ${r.company} | ${r.title} (dry run, nothing is submitted)`);
    await apply({ url: r.url, resume: settings().resume, submit: "dry", browser, fit: false }).catch((e: Error) => console.log(`  failed: ${e.message.split("\n")[0]}`));
  }
  const found = listPending().length - before;
  console.log(`\n${found} new question${found === 1 ? "" : "s"} on file (${openQuestions().length} unanswered in total). Next: jh context`);
}

/** Questions forms asked that nothing answers yet: pending ones first, then every site's catalog. */
export function openQuestions(): { key: string; label: string; options: string[]; asked: string }[] {
  const bank = loadBank();
  const open = new Map<string, { key: string; label: string; options: string[]; asked: string }>();
  for (const p of listPending()) if (!bank[p.key]) open.set(p.key, { key: p.key, label: p.label, options: p.options, asked: p.company || p.url });
  for (const s of listSites()) {
    for (const [key, q] of Object.entries(s.questions)) {
      if (open.has(key) || bank[key] || EEO.test(key) || safeRule(key)) continue;
      open.set(key, { key, label: q.label, options: q.options, asked: s.site });
    }
  }
  return [...open.values()];
}

const safeRule = (key: string) => {
  try {
    return ruleAnswer(key);
  } catch {
    return undefined;
  }
};

/**
 * What nearly every application asks, beyond profile.json. Answers are kept (kv context-interview),
 * so a second `jh context` only asks what's new or skipped. Long answers are better than short ones.
 */
export const CORE_QUESTIONS: { key: string; ask: string }[] = [
  { key: "target", ask: "What roles do you want? Titles, level (new grad, intermediate, senior), and anything you won't take." },
  { key: "why", ask: "Why are you looking now, and what do you want from your next job?" },
  { key: "authorization", ask: "Work authorization, in full: citizenship or visa, which countries you can work in, whether you'll ever need sponsorship, and when." },
  { key: "location", ask: "Where will you work? Your city, remote / hybrid / in office, and where you'd relocate (or never)." },
  { key: "salary", ask: "Salary you'd ask for, and the lowest you'd take. Currency too." },
  { key: "start", ask: "When can you start? Notice period, school end date, anything that limits it." },
  { key: "years", ask: "Years of experience in total, and with each main skill (e.g. TypeScript 3, React 3, Python 2, AWS 1)." },
  { key: "experience", ask: "Your jobs, newest first: company, title, dates, what you built, for whom, with what, and numbers you're happy to repeat." },
  { key: "projects", ask: "Projects you're proud of: what it is, who used it, your part, the stack, a result." },
  { key: "hardest", ask: "The hardest technical problem you've solved. What was broken, what you tried, what worked." },
  { key: "team", ask: "A time you led, mentored, or worked through a disagreement on a team." },
  { key: "failure", ask: "A mistake or failure, and what you changed after it." },
  { key: "strengths", ask: "What you're best at, and what you're still getting better at." },
  { key: "interests", ask: "Industries or products you care about and why (helps \"Why us?\")." },
  { key: "extras", ask: "Anything else forms should know: languages, certifications, clearances, awards, volunteering, a portfolio link." },
  { key: "never", ask: "Anything the harness must never say or claim about you?" },
];

/** The interview, then context.md rewritten from it. `ask` is injectable for tests. */
export async function contextInterview(opts: { ask?: (q: string) => Promise<string>; redo?: boolean } = {}) {
  const prompt = opts.ask ?? ask;
  const saved = opts.redo ? {} : (kvGet<Record<string, string>>("context-interview") ?? {});
  const todo = CORE_QUESTIONS.filter((q) => !saved[q.key]);
  console.log(`Part 1: ${todo.length} question${todo.length === 1 ? "" : "s"} every application asks. Write as much as you can: details make better answers.
Enter skips one, q moves on.${Object.keys(saved).length ? ` (${Object.keys(saved).length} already answered, jh context --redo starts over.)` : ""}`);
  for (const q of todo) {
    const reply = (await prompt(`\n${q.ask}\n>`)).trim();
    if (reply === "q") break;
    if (!reply) continue;
    saved[q.key] = reply;
    kvSet("context-interview", saved);
  }

  const open = openQuestions().slice(0, 40);
  const bank = loadBank();
  const formAnswers: { question: string; answer: string }[] = [];
  if (open.length) {
    console.log(`\nPart 2: ${open.length} question${open.length === 1 ? "" : "s"} real forms asked that nothing answers yet. Each answer is also saved for every form after. Enter skips, q moves on.`);
    for (const q of open) {
      const reply = (await prompt(`\n${q.label}${q.options.length ? `\n  options: ${q.options.slice(0, 12).join(" / ")}` : ""}\n  (asked by ${q.asked})\n>`)).trim();
      if (reply === "q") break;
      if (!reply) continue;
      remember(bank, q.label, reply, "you");
      saveBank(bank);
      resolvePending(q.key);
      formAnswers.push({ question: q.label, answer: reply });
    }
  } else console.log("\nPart 2: no form questions on file yet (jh questions collect gathers them). Skipping.");

  if (!Object.keys(saved).length && !formAnswers.length) return console.log("\nNothing answered, context.md left as it is.");
  console.log("\nPart 3: writing context.md from your answers, your resume and what's there now...");
  await writeContext(saved, formAnswers);
}

const ContextDoc = z.object({ markdown: z.string().describe("The whole new context.md") });

/** Folds interview answers, form answers and the resume into context.md. The old file is kept as context.md.bak. */
export async function writeContext(interview: Record<string, string>, formAnswers: { question: string; answer: string }[]) {
  const current = existsSync(paths.context) ? readFileSync(paths.context, "utf8") : "";
  const resume = resumeOrEmpty();
  let facts = "";
  try {
    const p = profile();
    facts = `${p.firstName} ${p.lastName}, ${p.address.city}, ${p.address.country}. ${p.workAuthorization.summary}`;
  } catch {}
  const { markdown } = await llm({
    role: "write",
    purpose: "context interview",
    schema: ContextDoc,
    prompt: `Rewrite this person's context.md: the file a job application bot reads to answer every free-text question about them.

Rules:
- Only facts from the material below. Never invent, round up, or embellish. If something is unknown, leave it out.
- Keep every true fact already in the current file, unless an answer below replaces it.
- Use these sections, in this order, as "## " headings: Target roles, Work authorization, Location, Salary, Availability, Education, Experience (one "### Title, Company (dates)" per job, bullets), Projects (same), Skills (with years where known), Experience in numbers, Stories (hardest problem, teamwork, failure, strengths), Interests, Languages, Never say. Skip a section with nothing to put in it.
- First person, plain and specific. Bullets over paragraphs. Keep their wording where it's good.
- Drop template placeholder text (Jane Doe, Acme Corp examples, instructions).

${facts ? `Profile: ${facts}\n` : ""}
Interview answers:
${CORE_QUESTIONS.filter((q) => interview[q.key]).map((q) => `Q: ${q.ask}\nA: ${interview[q.key]}`).join("\n\n") || "(none)"}

Answers to questions real application forms asked:
${formAnswers.map((f) => `Q: ${f.question}\nA: ${f.answer}`).join("\n") || "(none)"}

Resume text:
${resume || "(no resume text)"}

Current context.md:
${current || "(empty)"}`,
  });
  if (current) copyFileSync(paths.context, `${paths.context}.bak`);
  writeFileSync(paths.context, markdown.trim() + "\n");
  console.log(`Wrote ${paths.context} (${markdown.split("\n").length} lines${current ? `, the old one is context.md.bak` : ""}). Read it over, fix anything off, then: jh context check`);
}

function resumeOrEmpty(): string {
  const id = listResumes().includes(settings().resume) ? settings().resume : listResumes()[0];
  if (!id) return "";
  try {
    return execFileSync("pdftotext", ["-layout", resumePath(id), "-"], { encoding: "utf8" }).replace(/[ \t]+/g, " ").slice(0, 12_000);
  } catch {
    return "";
  }
}

const Check = z.object({
  score: z.number().describe("0 to 100: how much of what applications ask this file answers"),
  gaps: z.array(z.object({ question: z.string(), missing: z.string().describe("What fact is missing to answer it") })),
  thin: z.array(z.string()).describe("Sections that exist but are too vague to answer from"),
});

/** The write model reads context.md against the questions forms asked and lists what it can't answer. */
export async function checkContext() {
  if (!existsSync(paths.context)) throw new Error("No context.md yet. Run jh init, then jh context");
  const asked = [...new Set([...openQuestions().map((q) => q.label), ...Object.values(loadBank()).map((b) => b.question), ...CORE_QUESTIONS.map((q) => q.ask)])].slice(0, 120);
  const r = await llm({
    role: "write",
    purpose: "context check",
    schema: Check,
    prompt: `A job application bot answers free-text questions only from this person's context.md. Check it against questions applications ask.
List each question it can't answer from the file (gaps), sections too vague to answer from (thin), and a score.

Questions:
${asked.map((q) => `- ${q}`).join("\n")}

context.md:
${readFileSync(paths.context, "utf8")}`,
  });
  console.log(`context.md covers about ${Math.round(r.score)}% of what forms ask.`);
  if (r.thin.length) console.log(`\nToo vague:\n${r.thin.map((t) => `  - ${t}`).join("\n")}`);
  if (r.gaps.length) console.log(`\nCan't answer yet:\n${r.gaps.slice(0, 25).map((g) => `  - ${g.question}\n      needs: ${g.missing}`).join("\n")}`);
  console.log(`\nAdd the missing facts to ${paths.context} by hand, or run jh context again.`);
  return r;
}

type Step = { done: boolean; what: string; next: string };

/** Where setup stands, in SETUP.md's order. Every check reads local state only. */
export function setupSteps(has: (cmd: string) => boolean): Step[] {
  const count = (sql: string) => all<{ n: number }>(sql)[0]?.n ?? 0;
  const profileOk = (() => {
    try {
      return profile().email !== "jane@example.com";
    } catch {
      return false;
    }
  })();
  const template = readFileSync(`${paths.templates}/context.example.md`, "utf8");
  const context = existsSync(paths.context) ? readFileSync(paths.context, "utf8") : "";
  const s = settings();
  return [
    { done: has("claude") || has("codex") || has("opencode") || !!process.env.ANTHROPIC_API_KEY || !!process.env.OPENAI_API_KEY, what: "a model: Claude Code or Codex logged in, or an API key", next: "SETUP.md step 2" },
    { done: profileOk, what: "profile.json filled in", next: `edit ${paths.profile}` },
    { done: listResumes().length > 0, what: "a resume PDF", next: `copy it to ${paths.resumes}/resume.pdf` },
    { done: JSON.stringify(s.searches) !== JSON.stringify(DEFAULTS.searches) || JSON.stringify(s.locations) !== JSON.stringify(DEFAULTS.locations), what: "your searches and locations", next: 'jh set searches "backend engineer | full stack engineer" && jh set locations "Canada | Remote"' },
    { done: count("SELECT count(*) AS n FROM job_queue") > 0, what: "roles found", next: "jh roles, then jh roles queue" },
    { done: count("SELECT count(*) AS n FROM site_questions") > 0 || count("SELECT count(*) AS n FROM pending_questions") > 0, what: "questions collected from real forms", next: "jh questions collect" },
    { done: !!context && context !== template, what: "context.md written", next: "jh context, then jh context check" },
    { done: !!defaultLogin(), what: "a default login for new site accounts", next: "jh login default" },
    { done: !!mailLogin(), what: "a job mailbox", next: "make one (docs/mail.md), then jh mail login" },
    { done: count("SELECT count(*) AS n FROM applications") > 0, what: "a first application", next: "jh next (review mode: it stops at Submit)" },
    { done: isScheduled(), what: "the nightly mail pass and board email", next: "jh set digestTo you@everyday.example && jh schedule install 20:30" },
  ];
}
