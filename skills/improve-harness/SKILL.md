---
name: improve-harness
description: Make job-harness (jh) apply better by working through what failed. Use when the user says "why did these fail", "improve the harness", "fix failing jobs", "jh failures", or asks why applications on a platform don't go through.
---

# Improve the harness

One failure at a time: find the cause, fix the smallest thing that removes it, prove the fix with a
dry run. Never submit an application while doing this.

## 1. See what fails

```bash
jh failures            # last 14 days: sent % by platform, failures by reason, latest examples
jh failures 30 lever   # one platform or reason, further back
jh doctor              # rule out the machinery first: models, Chrome, resume, mailbox
```

Start with the biggest bucket that is a real job failure. "model or usage limit" and "browser" are
infrastructure: run `jh doctor`, fix that, and requeue (`jh sql --write` to set those rows back to
`queued`). Don't change form code for them.

## 2. Look at one

Each example prints its run folder (`~/.jh/runs/<date>-<company>-<id>/`):

- `answers.md`: every question, the answer, and where it came from (rule, bank, jev, model)
- `step-NN.png` and `step-NN.html`: each page after filling, typed values baked into the HTML
- `00-posting.png`: the posting

No run folder (it failed before filling)? Reproduce it: `jh apply <url> --submit dry`. A dry run
can't click Submit.

## 3. Fix the right layer

| Cause | Fix |
| --- | --- |
| A wrong or empty answer the person knows | `~/.jh/context.md`, or `jh answer "<question>" "<answer>"`. Ask the user for the fact; never invent it |
| The same question every time on a site | `jh answer` once: the bank reuses it word for word |
| Not eligible, and it shouldn't have applied | `jh set skipTitleWords ...` / `skipCompanies`, or the fact in context.md so the fit check sees it |
| A field the filler can't see or fill (iframe, custom dropdown, upload) | `src/fields.ts`, `src/dom.ts`, `src/apply.ts`. Add a fixture under `test/fixtures` and a test |
| Submit not found, or clicked the wrong button | `src/buttons.ts` |
| Login or account wall | `src/login.ts`, or tell the user to `jh open <url>` once |

Read `platforms/<site>/README.md` first: known failures and what already didn't work are there.

## 4. Prove it

```bash
jh apply <url> --submit dry     # the same job, after the fix
pnpm test                       # when code changed
```

Compare the new `answers.md` and step screenshots with the old run. Then add one line to
`platforms/<site>/README.md`: what failed, why, what fixed it.

## Rules

- Never submit (`--submit auto`, or `s` at the prompt) while debugging. Dry runs only.
- Never put a fact in context.md the user didn't give you.
- One cause per change, with a test when it's code.
