# Burn mode

Burn mode (called crazy mode in the code, `crazy/`) turns a Claude or Codex subscription into
applications. Many AI agents work your queue at once, each in its own tab of one Chrome window.
Each one fills a form and stops before Submit. A stronger model checks the form, and only a form
that passes gets submitted.

It's called burn mode because that's what it does to your usage limits. Left alone it runs
until the 5-hour window is nearly gone, waits for the next one, and starts again. **Burn mode with
an allowance** is the same run with a budget: you say how much of the subscription it may spend,
and it stops there.

**It submits for real, with no review by you.** Use it only once review mode (`jh next`) fills
forms the way you want, and `jh context check` scores high. You're responsible for what it sends.
Read [failures.md](failures.md) first.

## The idea

A subscription gives you a usage window that refills every 5 hours, plus a weekly cap. Most of
it goes unused while you sleep. Burn mode spends that unused part on applications:

```
your queue ──> filler agent (cheap model) ──fills a tab──> checker (strong model)
                    ^                                        │ pass │ fix │ drop
                    └───────────── one round of fixes ───────┘      │
                                                              submit (tab unlocked)
```

- **Fillers** are cheap, fast models (Claude Haiku, or Codex's Luna). Each fills one form in its
  own tab and writes a card: every question and the answer it gave.
- **Checkers** are strong models (Claude Opus, or Codex's Sol). One per lane. It reads the card
  and a screenshot against your context.md, then passes it, sends one round of fixes back, or drops it.
- **Lanes** run side by side: 3 by default, each with 4 fillers, so 12 forms in flight.
- **The tab lock.** Agents only touch Chrome through a small local API that refuses Submit
  clicks (and Enter, and scripted clicks) until a checker passed that form. A filler can't send a
  form early by accident.
- **Learning.** An auditor reviews every failure (it went in after all, retry with a hint, or a
  question only you can answer). An hourly fixer turns repeated failures into site tips the
  fillers read before each job.

Claude and Codex share the load. When one runs low, the other fills every slot.

## Spending limits

There are five limits, from coarsest to finest. Use as many as you like. The run stops at
whichever it hits first.

| Limit | Set with | Example | What it bounds |
| --- | --- | --- | --- |
| Time | first argument, minutes | `crazy.mjs 480` | Stop after 8 hours |
| Applications | second argument | `crazy.mjs 480 25` | Stop after 25 submitted |
| Allowance | `CRAZY_ALLOWANCE` | `CRAZY_ALLOWANCE=60` | Points of 5-hour usage this run may spend per account |
| Window cap | `CRAZY_CAP_5H` | `CRAZY_CAP_5H=70` | Never take a 5-hour window past this percent |
| Per call | built in | | Each filler and checker call has a dollar or minute cap, so one stuck job can't eat the window |

### The allowance, explained

The allowance is measured in **points of 5-hour usage**. One point is 1% of one 5-hour window.
Points add up across every window the run lives through:

- `CRAZY_ALLOWANCE=50`: half of one window. Start at 20% used and it stops around 70%.
- `CRAZY_ALLOWANCE=100`: one whole window's worth. That might be 40 points now, then 60 in the next window after it resets.
- `CRAZY_ALLOWANCE=250`: an overnight run across two or three windows.

How it counts:

- Each window counts from where it stood when the run first saw it. If you were already at 30%,
  the first 30 points aren't charged.
- Usage is account-wide. If you use Claude yourself while it runs, that counts too.
- It closes 3 points early (`CRAZY_HEADROOM`), because jobs already running still finish.
- Each account (Claude, and each Codex login) has its own allowance. When an account's is
  spent, that account stops taking jobs. When every account's is spent, the run drains: jobs in
  flight finish and nothing new starts.
- The tally is saved (`~/.jh/crazy/allowance-*.json`), so a restart keeps counting. A finished
  allowance starts over on the next run.

The weekly cap still applies: nothing runs an account past 99% of its week.

### Picking numbers

| You want | Try |
| --- | --- |
| A first taste | `CRAZY_ALLOWANCE=20 node crazy/crazy.mjs 60 5` |
| Overnight, but keep your morning | `CRAZY_ALLOWANCE=150 CRAZY_CAP_5H=80 node crazy/crazy.mjs 480` |
| Everything a spare account has | no allowance, `CRAZY_CAP_5H=90` |
| A hard number of applications | the second argument, e.g. `crazy.mjs 600 40` |

After a run, `jh tracker` shows what went in, and `jh failures` shows what didn't and why.

## Subscription, not API key

Burn mode runs the `claude` and `codex` CLIs, so it spends a subscription you're logged into. It
doesn't use `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. On an API key every agent call would bill per
token, and a night of 12 parallel agents adds up fast. The rest of `jh` works with API keys (see
[models.md](models.md)).

The usage readings come from the same endpoints the Claude and Codex CLIs use to show your
limits. They aren't a public API. If one stops answering, that provider stays closed and
`~/.jh/crazy/gate.log` says why.

## Running it

Four processes: a Chrome just for burn mode, the tab API, the usage gate, and the run.
[crazy/README.md](../crazy/README.md) has the commands, every setting and how to stop it cleanly.
On a Mac, Chrome is:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir="$HOME/.jh/crazy-chrome" --remote-debugging-port=9230 --no-first-run
```

Log in to LinkedIn in that window once. Leave the machine plugged in with sleep off for an
overnight run.

## Before you burn

- Run review mode for a few days. If you'd fix answers by hand there, burn mode will send them unfixed.
- `jh context check` at 80 or more, and `jh answer` everything in `jh questions`.
- Use the job mailbox ([mail.md](mail.md)) as `CRAZY_EMAIL`, so a few hundred confirmation
  emails land there, and `jh mail` sorts them.
- Start with a small allowance and a target, and read every application it sent in `jh tracker`
  before you raise them.
- Sites have their own limits. LinkedIn caps Easy Apply per day, and burn mode pauses LinkedIn
  until midnight when it hits that. Some ATSs captcha heavy users.
