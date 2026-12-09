# Making it better

Every failure is either missing information, a site the filler handles badly, or the machinery
(model limits, the browser). The loop is the same for all three: see it, look at one, fix the
right layer, prove it with a dry run.

## 1. See what fails

```bash
jh failures
```

```
Last 14 days, by platform:

  platform              jobs  sent  failed  check  sent %
  greenhouse              41    29       9      3  71%
  workday                 18     7       9      2  39%
  lever                    9     2       7      0  22%

Why 30 didn't go through:

    11  needs your answer      jh answer, then jh context check for the gaps behind them
     7  captcha                review mode with a visible browser, and solve it by hand
     5  login or verification  jh open <url> and sign in once, or jh login set <host>
     4  stuck validation       open the run folder: a field shows a value the site didn't take
     3  model or usage limit   infrastructure, not the job: jh doctor, then requeue
```

Then it lists the latest examples with their notes, URLs and run folders. `jh failures 30 workday`
narrows it to one platform or reason.

`jh doctor` checks the machinery: Node, Chrome, profile.json, that your resume PDF has readable
text, context.md, one live call to each model, the job mailbox, and the nightly schedule. Run it
first whenever many jobs fail at once.

## 2. Look at one

Every application gets a run folder under `~/.jh/runs/`:

- `answers.md`: each question, the answer, and where it came from: `rule` (profile.json), `bank`
  (your saved answers), `jev`, or `model` (context.md)
- `step-01.png`, `step-01.html`, ...: each page after filling
- `00-posting.png`: the posting

Reproduce any failure safely with `jh apply <url> --submit dry`. A dry run fills everything and
can't click Submit.

## 3. Fix the right layer

| What you see | Fix |
| --- | --- |
| Empty or wrong answers about you | Add the fact to `context.md` (`jh context` asks for what's missing), or `jh answer "<question>" "<answer>"` |
| Questions you'll see on every form | `jh questions`, then `jh answer`. Each answer is reused word for word |
| Applying to jobs you can't take | `jh set skipTitleWords "..."`, `jh set skipCompanies "..."`, or the fact in context.md so the fit check sees it |
| Captchas | Review mode with the browser visible. Solve it, then `s` |
| Account walls | `jh login default` for new accounts, or `jh open <url>` to sign in once |
| A field the filler can't handle, on one platform | A real bug. See `platforms/<site>/README.md`, then the code (below) |

## 4. Prove it

Run the same job dry again and compare `answers.md` and the screenshots. When it's right, apply
for real in review mode.

## Fixing the code with an agent

`skills/improve-harness/SKILL.md` gives Claude Code or Codex this whole loop: read `jh failures`,
open the run folders, pick the layer, fix it, prove it with a dry run, and note it in
`platforms/<site>/README.md`. Copy the folder into `~/.claude/skills/` or `~/.codex/skills/`,
open the repo, and say "work through jh failures". It never submits while debugging and never
invents facts about you.

If you fix a platform bug, a PR is welcome. [AGENTS.md](../AGENTS.md) has the code layout, and
[failures.md](failures.md) has what a 2,250-attempt run taught.
