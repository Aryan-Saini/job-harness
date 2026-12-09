---
name: job-mail
description: The job hunt's email as a to-do list, through the jh CLI. Use when the user says "check my job emails", "any job updates", "what interviews do I have", "what do I need to reply to", "where does X stand", "I did X" or "mark X done".
---

# Job mail

`jh` (job-harness) reads the job mailbox, keeps the tracker current and lists what needs the user.
Everything is local: `~/.jh/jh.db`.

## Check

```bash
jh mail       # read new job email: tracker updates, verify links, next steps
jh board      # YOUR MOVE, CALLS COMING UP, WAITING ON THEM
```

Report in this order, short:

1. **Your move**: each company, what they asked (reply, schedule, task) and any DUE date. Soonest deadline first.
2. **Calls coming up**: time and company, with the join link.
3. **Loose**: next steps not tied to a job (`jh loose`), if any.

Rejections and "thanks for applying" are not worth reporting.

`jh show <company>` prints one job in full: answers, history, notes and the email thread, with
each email's text in the database (`jh sql` over `mail_events.body` when the user wants the exact wording).

## The user did something

When the user says they did a step (a test, a form, a reply, a booking), run right away:

```bash
jh done <company> "<what they said>"
```

Only `jh done` closes the ask. `jh note` and `jh status` leave it open, and the board keeps listing it.

## Never on your own

- Never `jh done` unless the user said they did it.
- Never reply to an email, and never book or move a call. Draft it and hand it over.
- Never `jh dismiss` or `jh link` without saying which thread and why.

## Other commands

```bash
jh note <company> "<fact>" --by <agent>   # e.g. --by claude
jh link <thread> <company>                # put a loose thread on a job
jh tracker [status|words]                 # every application
jh status <company> <status> [note]       # interviewing, offer, withdrawn...
```
