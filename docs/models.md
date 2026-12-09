# Models

`jh` never ships its own model. It uses one you already have: a Claude or Codex subscription
through their CLIs, or an Anthropic or OpenAI API key.

## Roles

Each call has a role, and each role has its own model, so cheap work goes to cheap models:

| Role | Does | Default |
| --- | --- | --- |
| `fill` | Short answers: map fields to facts, pick options, sort job email | `claude:haiku` |
| `write` | Free text: "Why us?", project stories, cover letter boxes, writing context.md | `claude:sonnet` |
| `review` | Reads every answer before Submit and blocks a wrong or invented one | `claude:sonnet` |

Jev (optional, [typesafe.ai](https://typesafe.ai)) makes the fastest calls: the fit check, picking
dropdown options, matching a reworded question to one you've answered. Without it, `fill` does those.

## Model specs

`<provider>:<model>[:<effort>]`

| Provider | Uses | Billed | Examples |
| --- | --- | --- | --- |
| `claude` | the Claude Code CLI you're logged into | your Claude subscription | `claude:haiku`, `claude:sonnet`, `claude:opus:medium` |
| `codex` | the Codex CLI you're logged into | your ChatGPT subscription | `codex:gpt-6.1-sol:low` |
| `opencode` | the opencode CLI | whatever opencode is set up with | `opencode:openrouter/z-ai/glm-5.3-flash:high` |
| `anthropic` | the Anthropic API, `ANTHROPIC_API_KEY` | per token | `anthropic:claude-haiku-5-5`, `anthropic:claude-sonnet-5-5:medium` |
| `openai` | the OpenAI API, `OPENAI_API_KEY` | per token | `openai:gpt-6.2-sol:low` |

Effort (`low` to `max`) trades speed for care. Leave it off for `fill`. `low` or `medium` is
plenty for `write` and `review`.

Set them per run, per shell, or for good:

```bash
jh apply <url> --model fill=claude:sonnet          # this run
export JH_MODEL_WRITE=anthropic:claude-sonnet-5-5   # this shell (JH_MODEL_FILL, _WRITE, _REVIEW)
jh models                                          # what's in use
```

Defaults live in `src/config.ts` (`models`).

## Subscription or API key?

| | Subscription (`claude`, `codex`) | API key (`anthropic`, `openai`) |
| --- | --- | --- |
| Cost | Flat. Already paid | Per token |
| Limits | A 5-hour window and a weekly cap | Your account's rate limits |
| Setup | Log in to the CLI once | Set one environment variable |
| Burn mode | Yes | No ([burn.md](burn.md)) |
| Good for | Most people. Review mode and the runner fit easily in a Pro plan | No subscription, or a server where you can't log a CLI in |

Both can mix: `fill` on a cheap API model, `write` and `review` on your subscription.

## What it costs

`jh usage` shows tokens and cost by model, purpose and run. Run it after a few applications to
see your own numbers, since they vary a lot by site. A Workday form with six pages costs several
times a one-page Greenhouse form. For subscriptions it shows the list price as a guide to how much
of your window it used.

Ways to spend less:

- Answer `jh questions` once. Bank answers cost nothing on every later form.
- A fuller context.md means fewer retries and fewer "I couldn't answer this" rounds.
- Jev handles option picks and the fit check faster and cheaper than a general model.
- Keep `review` on. It costs one call per application, and a bad answer costs more than that.

## Which mode uses what

| Mode | Models |
| --- | --- |
| `jh apply`, `jh next`, `jh run` | `fill`, `write`, `review` (above) |
| `jh mail` | `fill` for each email |
| `jh context`, `jh context check` | `write` |
| Burn mode | Its own: Haiku or Luna fill, Opus or Sol check, through the CLIs ([burn.md](burn.md)) |
