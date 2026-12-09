# jh

A CLI that applies to jobs for you, on your own computer, with the Claude or Codex subscription
you already pay for (or an Anthropic or OpenAI API key). It fills LinkedIn Easy Apply, Greenhouse,
Lever, Ashby, Workday and plain company forms, stops at Submit so you can check every answer, and
reads the email that comes back so you know which interviews and assessments need you.

By default nothing is submitted until you press `s`. It only submits on its own when you tell it
to: auto mode, or burn mode.

Heads up: I pulled this out of my own job hunt, so expect rough edges and sites it chokes on.
Issues and PRs are welcome.

## What it does

| Part | What you get |
| --- | --- |
| **Onboarding** | `jh init` prints a checklist. `jh roles` shows what your searches find, `jh questions collect` dry-runs a few of those forms to see what they ask, and `jh context` interviews you and writes `context.md` from your answers and resume |
| **Applying** | Review mode (it fills, you press Submit), auto mode, or the runner that finds, fit-checks and queues postings while you're away |
| **Burn mode** | Many agents working your whole queue at once on spare subscription usage, each form checked by a stronger model before it's sent. With an allowance it stops at the budget you set ([docs/burn.md](docs/burn.md)) |
| **Job email** | A separate mailbox for applications. `jh mail` reads it, keeps the tracker current and opens verify links. `jh board` lists only what needs you |
| **Every night** | `jh schedule install` runs the mail pass daily and emails you the board |
| **Getting better** | `jh failures` shows what didn't go through by platform and reason, `jh doctor` checks the machinery, and [docs/improving.md](docs/improving.md) is the loop for fixing it |

## Models

Pick one when you set up. Each kind of call has its own role, so cheap work goes to cheap models:

| Role | Does | Default |
| --- | --- | --- |
| `fill` | Short answers, option picks, sorting email | `claude:haiku` |
| `write` | "Why us?", stories, writing context.md | `claude:sonnet` |
| `review` | Checks every answer before Submit | `claude:sonnet` |

- **Subscription** (`claude:`, `codex:`): runs through the Claude Code or Codex CLI you're logged
  into. Flat cost. Required for burn mode.
- **API key** (`anthropic:`, `openai:`): set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, billed per token.

```bash
jh apply <url> --model fill=anthropic:claude-haiku-5-5 --model write=claude:sonnet
```

Specs, costs and which mode uses what: [docs/models.md](docs/models.md).

## Modes

| Mode | Submits | Command |
| --- | --- | --- |
| Dry run | never | `jh apply <url> --submit dry` |
| Review (default) | when you press `s` | `jh apply <url>`, `jh next` |
| Auto | when every check passes | `jh apply <url> --submit auto`, `jh set submit auto` |
| Runner | only in auto | `jh run` |
| Burn | after a checker model passes each form | `node crazy/crazy.mjs <minutes> [max]` |
| Burn with allowance | same, until the budget is spent | `CRAZY_ALLOWANCE=60 node crazy/crazy.mjs 480` |

The allowance is in points of 5-hour usage per account: `60` is 60% of one window, summed across
windows. [docs/modes.md](docs/modes.md) covers every mode, [docs/burn.md](docs/burn.md) the burn
limits.

## Quick start

You need Node 24+, Google Chrome, and one of: [Claude Code](https://claude.com/claude-code)
(`claude`) or [Codex](https://github.com/openai/codex) (`codex`) logged in, or `ANTHROPIC_API_KEY`
/ `OPENAI_API_KEY` set ([SETUP.md](SETUP.md#2-pick-how-models-run)).

```bash
npm install -g job-harness   # install
jh init                      # creates ~/.jh and prints a checklist with the next step
jh roles                     # see what your searches find; jh roles queue keeps them
jh questions collect         # dry-run a few of those forms to collect what they ask
jh context                   # an interview that writes context.md from your answers + resume
jh next                      # apply to the best one: it fills, then stops at Submit for you
```

[SETUP.md](SETUP.md) walks every step with a check at the end of each, including the job
mailbox (step 10) and the nightly run (step 13).

## Docs

- [SETUP.md](SETUP.md): step by step from nothing to your first application, plus troubleshooting
- [docs/models.md](docs/models.md): roles, model specs, subscription vs API key, what it costs
- [docs/burn.md](docs/burn.md): burn mode (many agents spending spare subscription usage) and
  burn mode with an allowance
- [docs/modes.md](docs/modes.md): every way to run it (single apply, batch, the runner, review
  and dry runs) and what each one does before it submits
- [docs/context.md](docs/context.md): how to write `context.md`, the file every free-text answer
  comes from
- [docs/mail.md](docs/mail.md): a job-only mailbox, the mail pass that keeps the tracker current,
  and `jh board` for the emails that need you
- [platforms/](platforms/): per-site notes for Greenhouse, Workday, Ashby, Lever, LinkedIn and
  others, with success rates and known failures
- [docs/improving.md](docs/improving.md): `jh failures`, `jh doctor`, and the loop for making it
  apply better (with a skill that hands the loop to a coding agent)
- [docs/failures.md](docs/failures.md): what went wrong in a 2,250-attempt overnight run
- [AGENTS.md](AGENTS.md): for coding agents working on this repo

## Commands

```bash
jh apply <url>                  # fill it, stop at Submit, ask you
jh apply <url> --submit dry     # fill only, never submit
jh apply <url> --submit auto    # submit if every required field got filled and the review passed
jh batch urls.txt               # one URL per line
jh questions && jh answer       # questions it couldn't answer; each answer is reused after
jh tracker                      # every application, newest first
jh mail && jh board             # read job email, then see what needs you
jh done <company> "what you did"  # close the open ask
jh run                          # find postings, fit-check, queue (and apply, in auto mode)
jh failures && jh doctor        # what didn't go through, and whether the machinery is fine
jh schedule install 20:30       # mail pass + board email every night
jh settings                     # every toggle
```

`jh` with no arguments prints every command. Once a day `jh` checks npm for a newer version and
prints one line if there is one. `JH_NO_UPDATE_CHECK=1` turns that off.

## Development

```bash
git clone https://github.com/Aryan-Saini/job-harness && cd job-harness
pnpm install
pnpm jh <command>  # run from source
pnpm test          # unit and browser tests against local fixtures, no model calls
pnpm typecheck
```

## License

MIT
