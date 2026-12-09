# Setup

A guided walkthrough from nothing to your first submitted application (see the roles, collect
the questions their forms ask, write context.md from them, then apply), then troubleshooting
and answers to common questions. Do the steps in order. Each one ends with a check so you know
it worked.

If you're a coding agent helping someone set this up, read this file, [AGENTS.md](AGENTS.md)
and [docs/context.md](docs/context.md), then use the file map at the bottom to find the code
behind any answer.

## 1. Install

You need:

- **Node 24 or newer** (`node -v`). It uses the built-in `node:sqlite`, so older Node won't run it.
- **Google Chrome**, or run `npx playwright install chromium` for the bundled browser. Real Chrome
  gets fewer bot checks.
- **pdftotext** (`brew install poppler` or `apt install poppler-utils`), only for the fit check.

Then pick one:

```bash
npm install -g job-harness       # the published CLI
```

```bash
git clone https://github.com/Aryan-Saini/job-harness && cd job-harness
pnpm install
pnpm jh --help                   # from source; use `pnpm jh` wherever this file says `jh`
```

Check: `jh` with no arguments prints the list of commands.

## 2. Pick how models run

Either a subscription you already pay for, or an API key.

**Subscription (no API key).** Calls go through a CLI you're logged into:

- [Claude Code](https://claude.com/claude-code): run `claude` once and follow the login.
- [Codex](https://github.com/openai/codex): run `codex` once and follow the login.

Check: `claude -p "say ok"` (or `codex exec "say ok"`) prints a reply without asking you to log in.

**API key (billed per token).** Set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` and use the
`anthropic:` or `openai:` providers:

```bash
export ANTHROPIC_API_KEY=sk-ant-...
jh apply <url> --model fill=anthropic:claude-haiku-5-5 --model write=anthropic:claude-sonnet-5-5 --model review=anthropic:claude-sonnet-5-5
```

The defaults use Claude: `fill` (short answers) is `claude:haiku`, `write` (free text) and
`review` (the check before Submit) are `claude:sonnet`. If you only have Codex, pass all three
roles on each run, or change the defaults in `src/config.ts`:

```bash
jh apply <url> --model fill=codex:gpt-6.1-sol:low --model write=codex:gpt-6.1-sol --model review=codex:gpt-6.1-sol
```

`JH_MODEL_FILL`, `JH_MODEL_WRITE` and `JH_MODEL_REVIEW` set them from the environment. `jh models` shows
what's in use.

## 3. Run `jh init`

```bash
jh init
```

It creates `~/.jh` with a `profile.json`, a `context.md` and an empty `resumes/` folder, then
prints a checklist of every step below with what's done and the exact command for the next one.
Run it again any time to see where you are. It never overwrites files you've already filled in.
`JH_HOME` moves the folder somewhere else.

Check: `ls ~/.jh` shows `profile.json`, `context.md` and `resumes/`.

## 4. Fill in profile.json

`~/.jh/profile.json` holds the hard facts every form asks. These are answered by plain rules,
no model involved, so they come out the same every time:

| Field | Notes |
| --- | --- |
| `firstName`, `lastName`, `pronouns` | As you want them on forms |
| `email` | Goes on every form and every new site account. Use the job mailbox from step 10 |
| `phone` | One format, e.g. `555-123-4567` |
| `linkedin`, `github`, `website` | Full URLs. `website` falls back to `github` |
| `address` | `region` is the province or state written out ("Ontario", "California") |
| `education` | Your main degree. `end` is your graduation or expected graduation |
| `workAuthorization.authorizedIn` | Countries you can work in **without** sponsorship. Everywhere else is answered as "needs sponsorship" |
| `workAuthorization.summary` | One line, e.g. "Canadian citizen. Would need sponsorship for the US." |
| `yearsExperience` | A number. Forms that ask for total years get this |
| `salary` | What to say when a posting gives no range. When it gives one, the midpoint is used |
| `eeo` | `"decline"` picks "prefer not to say" on every demographic question. Or answer in plain words: `{ "gender": "Woman", "veteran": "Not a veteran" }` |

Check: `jh init` marks step 2 done. A typo in profile.json fails with the exact field that's wrong.

## 5. Add your resume

Copy your resume PDF to `~/.jh/resumes/resume.pdf`. That's the default. Every other PDF in the
folder becomes a resume id: `backend.pdf` is `--resume backend`. `jh set resume backend` makes
it the default.

Check: `jh resumes` lists it with a `*` next to the default.

## 6. See the roles

Tell it what to look for, then look at what that finds before anything gets filled:

```bash
jh set searches "backend engineer | full stack engineer"
jh set locations "Canada | Remote"
jh set maxAgeHours 72          # postings from the last 3 days (default 24)
jh roles                       # what those searches find right now, nothing saved
```

Not the right roles? Change the searches, add words to `skipTitleWords` or companies to
`skipCompanies` (`jh settings` lists every toggle), and run `jh roles` again. When the list looks
like jobs you'd actually apply to:

```bash
jh roles queue                 # keeps them in the queue (fit-checked first if you have Jev)
jh queue                       # see them
```

LinkedIn is the default source and needs no login for searching. `jh set sources "linkedin | jobright"`
adds Jobright (log in with `jh open https://jobright.ai` first).

Check: `jh queue` lists roles you want.

## 7. Logins

```bash
jh login default     # the email + password it uses when a site makes you create an account
jh open              # opens the harness's own Chrome; log in to LinkedIn by hand, once
```

Use the job mailbox address from step 10 for `jh login default` (make the mailbox first if you
can). The harness uses its own Chrome profile (`~/.jh/chrome-profile`), separate from your normal
Chrome, so logins stick between runs. `jh open <url>` works for any other site (Workday tenants,
SSO, job boards). `jh login set <host>` saves a different login for one site.

Check: `jh login list` shows your default login. `jh open` shows you logged in to LinkedIn.

## 8. Collect the questions

Every company asks its own questions. Before you write context.md, find out what yours ask:

```bash
jh questions collect          # dry-runs the 5 best queued roles; nothing is submitted
jh questions collect 10       # more forms, more questions
jh questions                  # what it couldn't answer
```

Each dry run opens the form in the harness's Chrome, fills what it can and never clicks Submit
(step 11 explains how that's enforced). Every question it couldn't answer is saved. The roles
stay queued for later.

Check: `jh questions` lists questions. Expect plenty at first: context.md is still the template.

## 9. Write context.md

`~/.jh/context.md` is everything profile.json doesn't cover: your experience, projects, skills,
target roles, stories, and how you write. The models answer every free-text question ("Why us?",
"Tell us about a project", "How many years with React?") from this file and nothing else.

The fastest way to a good one is the interview:

```bash
jh context
```

1. **Questions every application asks**: target roles, work authorization in full, location,
   salary, start date, years per skill, every job and project, your hardest problem, a team story,
   a failure, strengths. Write as much as you can. A paragraph beats a line, and details make
   better answers. Enter skips one; your answers are kept, so the next `jh context` only asks
   what's left (`--redo` starts over).
2. **Questions the forms from step 8 asked**: each answer also goes in the answer bank, so every
   later form that asks gets it word for word.
3. **The write model folds it all together** with your resume and what's already in the file,
   and writes a new context.md. It only uses what you gave it and never invents anything. The
   old file is kept as `context.md.bak`.

Then read it over, fix anything that's off, and check it:

```bash
jh context check              # what forms ask that context.md still can't answer, with a score
```

Add what it lists, by hand or with another `jh context`. **[docs/context.md](docs/context.md)**
has every section, why forms need it, and examples. Two rules matter most:

- Keep the `## Target roles` heading. The fit check reads that section by name.
- Write facts. If something isn't written down, the field stays empty for you. It is never
  made up.

Check: `jh context check` scores 80 or more, and nothing it lists is something forms ask often.

## 10. A job mailbox

Make a fresh email address only for applications, for example `jane.doe.jobs@gmail.com`, and
connect it:

```bash
jh mail login                 # the address and an app password (never your real password)
jh mail dry                   # sort what's there, change nothing
```

From then on, `jh mail` reads every receipt, rejection, verification code and interview invite.
It keeps the tracker current and opens "verify your email" links, and `jh board` lists only the
emails that need you. Gmail steps, what each email does, and the board rules are in
**[docs/mail.md](docs/mail.md)**. Step 13 runs it every night for you.

Check: `jh mail dry` lists the emails in the mailbox without errors.

## 11. First dry run

`jh questions collect` already dry-ran a few forms. Now look closely at what one did. Pick a
real posting you'd apply to anyway. Greenhouse and Workday forms are the most reliable place to
start (see [platforms/](platforms/)).

```bash
jh apply <job url> --submit dry
```

A dry run fills every page and never clicks Submit. It can't: every click in a dry run goes
through a lock that refuses any button that would send the form. It will still create a site
account when a site needs one (Workday does), since an account isn't an application. When it
finishes, look at what it did:

```bash
ls ~/.jh/runs/                     # one folder per run: <date>-<company>
```

- `answers.md`: every question, the answer that went in, and where it came from
  (`rule`, `bank`, `jev` or `model`)
- `step-01.png`, `step-01.html`, ...: each page after filling. The HTML has the typed values
  baked in, so you can see exactly what it saw and filled
- `00-posting.png`: the posting as it was

Read `answers.md` closely. A wrong answer here almost always means a missing or vague fact in
`context.md` or `profile.json`. Fix the file, then run the dry run again.

## 12. First real application

```bash
jh next                       # the best queued role, in review mode
jh apply <job url>            # or any posting
```

This is review mode, the default. It fills everything, runs the review model over every
answer, prints the model's answers and anything still empty, and stops at Submit:

- `s` submits.
- `r` rescans the page. Use it after you fix something in the browser window.
- `q` quits without submitting.

If you change an answer in the browser before submitting, your version goes into the answer
bank and is reused on every later form.

A required question that nothing could answer is saved when you don't submit:

```bash
jh questions        # what's waiting on you
jh answer           # answer them one at a time; each answer is reused on every later form
jh answer "Are you willing to work weekends?" "Yes"     # or pre-answer one
```

`jh answer` prints the `jh apply` lines to re-run the jobs that were waiting.

Check: `jh tracker` shows the application. `jh show <company>` shows every answer that went in.

Do a few days in review mode before you try `--submit auto`. [docs/modes.md](docs/modes.md)
covers auto, the runner, and burn mode.

## 13. Every night

```bash
jh set digestTo you@everyday.example    # where the board email goes (your normal inbox)
jh schedule install 20:30               # every day at 8:30 PM your time
jh nightly                              # run it once now to see it work
```

Every night it runs `jh mail`, then emails you the board from the job mailbox when something
needs you: replies owed, assessments due, calls coming up. The subject says how many, e.g.
`jh: 2 need you, 1 call coming up`. A quiet night sends nothing (`jh set digestAlways on` to get
one anyway). `jh digest` sends it right now.

It uses launchd on macOS and a systemd user timer on Linux. The computer has to be on at that
time, or on macOS asleep, since launchd runs a missed job when it wakes. On Windows, run jh in WSL.

- `jh schedule status` shows what's installed. The log is `~/.jh/nightly.log`.
- `jh schedule remove` stops it.

**Using an agent instead?** Copy `skills/job-mail` from this repo into `~/.claude/skills/` (Claude
Code) or `~/.codex/skills/` (Codex). Then "check my job emails" runs the pass and reads you the
board, and "I did the Acme assessment" runs `jh done`. The skill tells the agent never to reply to
an email, book a call or mark something done on its own.

Check: `jh schedule status` says scheduled, and `jh nightly` ends with "board emailed" or
"nothing needs you tonight".

## 14. Optional extras

**Jev (recommended).** [Jev](https://typesafe.ai) makes the fast typed calls: the fit check
(APPLY / MAYBE / SKIP), picking dropdown and radio options, and matching a reworded question to
one you've already answered. Put a key in `~/.jh/typesafe.key` or set `TYPESAFE_API_KEY`.
Without one, the fit check is skipped and the fill model handles everything else, which is
slower but works.

**Leave it running.** `jh run` finds new postings, fit-checks them and queues the good ones.
See [docs/modes.md](docs/modes.md#the-runner-jh-run).

**Mobile app and website (coming soon).** The author's own setup has a Next.js dashboard and an
Expo phone app on top of the same database: charts, the queue, the tracker, answering pending
questions, and a swipe deck to approve filled applications from your phone. Neither is in this
repo yet and there is no hosted version, since both read your local database. See
[docs/modes.md](docs/modes.md#coming-soon).

## Updating

```bash
npm install -g job-harness@latest     # npm
git pull && pnpm install              # from source
```

Your `~/.jh` stays put. Once a day `jh` checks npm in the background and prints one line on
stderr when a newer version is out. It never slows down or fails a command, and offline it says
nothing. `JH_NO_UPDATE_CHECK=1` turns it off.

## Troubleshooting

Start with `jh doctor`: it checks every piece below in one go. `jh failures` shows what didn't go
through and why, and [docs/improving.md](docs/improving.md) is the loop for fixing it.

These come from real failures, most of them from a 2,250-attempt overnight run. The full
numbers are in [docs/failures.md](docs/failures.md).

**The model call fails or returns nothing.** Run `claude -p "say ok"` (or `codex exec "say ok"`)
yourself. If that asks you to log in, log in. If it says you hit a usage limit, wait for your
window to reset or switch providers with `--model`. Several failures in a row within seconds
are almost always this, not the form. Re-run the job, don't give up on it.

**A field shows a value but the form still says it's required.** React forms (Greenhouse,
Ashby, LinkedIn) keep their own state. A value set the wrong way shows on screen but never
registers. In review mode, fix the field by hand in the browser (open the dropdown and click
the option), then press `r`. If errors stay after that, reload the page and fill it again.
Site-specific fixes are in [platforms/](platforms/).

**A form submitted before the review.** Pressing Enter inside some forms (Greenhouse) submits
them. When you fix fields by hand, click options with the mouse.

**It says I'm ineligible, or skips student / co-op / new grad roles.** The fit check and the
review read `profile.json` and `context.md`. Check your graduation date, enrollment status and
`workAuthorization`. Titles in `skipTitleWords` (intern, co-op, staff, manager...) are skipped
by the runner: `jh settings` shows them, `jh set skipTitleWords "..."` changes them.

**It asked about sponsorship and answered wrong.** `workAuthorization.authorizedIn` lists the
countries you can work in without sponsorship. Every other country is answered as "needs
sponsorship". Check that list first.

**Years of experience came out wrong.** Total years come from `yearsExperience`. Years with one
tool are estimated from `context.md`, and a tool that isn't mentioned gets 0. Write dates on
every job and project. A "5+ years" line in a posting is not a reason to skip a job you want.

**LinkedIn says you reached today's Easy Apply limit.** Stop for the day. Retrying doesn't
help. `jh set maxPerDay <n>` keeps the runner under it.

**It got stuck on a login, account or email verification.** Captchas, 2FA and email
verification always stop and wait for you. Do it in the browser window, then press enter in the
terminal. Set `jh login default` before the first run so account creation has a password.
Google or Microsoft sign-in popups need you: log in once with `jh open <url>`.

**A captcha appeared after Submit.** Lever and others show hCaptcha after you click Submit. Solve
it in the browser. It usually submits by itself. Real Chrome gets fewer of these than the
bundled Chromium.

**The form is in another language.** Free text is answered in the question's language. If you
can't work in that language, skip the job: an answer you can't back up in an interview doesn't
help you.

**The resume didn't upload.** Only PDFs in `~/.jh/resumes` are used. Check `jh resumes`.

**The form is in an iframe or a popup.** It reads every frame on the page. iCIMS and some company
sites embed the form from another host. If it finds no fields, open the iframe's own URL with
`jh apply <that url>`. See [platforms/icims](platforms/icims/README.md).

**The browser won't start.** Only one process can use `~/.jh/chrome-profile` at a time. Close
the other `jh` (or the window `jh open` left open). No Chrome installed: `npx playwright install
chromium`.

**It says it already applied.** It refuses to apply to the same posting twice without asking.
`jh tracker` lists every application, `jh show <company>` shows one in full.

**A site just doesn't work.** Run it with `--submit dry` and look at
`~/.jh/runs/<date>-<company>/`. Open an issue with the site name and what you saw (leave your
personal data out), or apply by hand.

## Questions

**Does it cost money?** On a Claude or Codex subscription, no extra bill: calls count against
its usage limits. With an API key (`anthropic:`, `openai:`), every call is billed per token.
`jh usage` shows tokens per model and per application. Jev bills per token, and it's cheap.
opencode (OpenRouter) bills per token too if you pick it.

**Which models does it use?** See step 2. A model spec looks like
`<claude|codex|opencode|anthropic|openai>:<model>[:<effort>]`. Effort for `anthropic` and
`openai` is one of `low`, `medium`, `high`, `xhigh`, `max`.

**Where's my data?** All of it is in `~/.jh` (`JH_HOME` moves it): `jh.db` (tracker, answer bank,
settings, site logins), `runs/`, `chrome-profile/`. Site passwords are stored in plain text in
`jh.db`, so keep that folder private and out of any cloud sync you share.

**How do I look at the database?** `jh sql` reads one statement from stdin and prints a table.
It's read-only unless you pass `--write` (`--json` for raw rows):

```bash
jh sql <<'SQL'
select date, status, company, title from applications order by date desc limit 20
SQL
```

**It got an answer wrong.** Fix it in the browser before submitting; your version goes into the
answer bank. Or `jh answer "<question>" "<answer>"` / `jh forget "<question>"`. If a fact is
wrong across many forms, fix `profile.json` or `context.md`.

**Can I run it without a window?** `--headless` works, but anything that needs a human (login,
captcha, an empty required field in review mode) fails instead of waiting.

**Is auto-submit safe?** It only submits when every required field is filled, something was
actually filled this run, and the review model found no problems. It unticks newsletter and
follow-company boxes, then checks the page after clicking Submit. A submit with no confirmation
page lands in `jh queue check` instead of counting as done. Read a site's terms before you
point auto mode at it.

## File map

| File | Does |
| --- | --- |
| `src/cli.ts` | Every `jh` command, help text, `jh init` |
| `src/onboard.ts` | `jh roles`, `jh questions collect`, the `jh context` interview and check, the `jh init` checklist |
| `src/config.ts` | Paths under `~/.jh`, default models, Jev thresholds, resume lookup |
| `src/settings.ts` | The toggles (`jh settings`) and their defaults |
| `src/profile.ts` | Loads `profile.json`; the rules that answer name/email/address/school/start date with no model |
| `src/apply.ts` | One application end to end: open, get to the form, fill each page, review, submit |
| `src/planner.ts` | Picks each field's answer: rule, bank, EEO, Jev, then the model. The model prompts live here |
| `src/fields.ts`, `src/dom.ts` | Reads a page's form fields and fills them |
| `src/buttons.ts`, `src/drylock.ts` | Finds Apply / Next / Submit; dry runs can't click Submit |
| `src/linkedin.ts`, `src/login.ts` | LinkedIn Easy Apply, site sign-in and account creation |
| `src/jev.ts`, `src/jevfill.ts`, `src/fit.ts` | Jev calls, option picking, the fit verdict and its weights |
| `src/llm.ts` | Runs `claude` / `codex` / `opencode` as subprocesses, or calls the Anthropic / OpenAI API with a key |
| `src/review.ts` | The pre-submit check |
| `src/runner.ts`, `src/sources/` | `jh run`: finding postings (LinkedIn, Jobright, Tsenta), queueing, claiming |
| `src/db.ts` | The SQLite schema and queries |
| `src/answers.ts`, `src/pending.ts`, `src/sites.ts` | Answer bank, unanswered questions, per-site question catalog |
| `src/applications.ts`, `src/fitlog.ts`, `src/usage.ts` | Tracker, fit-check log, token usage |
| `src/mailbox.ts`, `src/mail.ts` | The job mailbox over IMAP; `jh mail` sorts each email and updates the tracker |
| `src/board.ts`, `src/steps.ts` | `jh board`: which asks are still yours, calls coming up, done marks and notes |
| `src/failures.ts` | `jh failures` (by platform and reason) and `jh doctor` |
| `skills/improve-harness/` | A skill for Claude Code or Codex: work through `jh failures`, fix, prove with a dry run |
| `src/nightly.ts` | `jh nightly`, the board email, `jh schedule` (launchd / systemd) |
| `skills/job-mail/` | A skill for Claude Code or Codex: run the pass, read the board, `jh done` when you say so |
| `src/update.ts` | The once-a-day "newer version on npm" line |
| `templates/` | What `jh init` copies into `~/.jh` |
| `test/` | `pnpm test`: unit tests and browser tests against `test/fixtures`, no model calls |
