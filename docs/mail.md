# Job email and the board

Applying makes a lot of email: receipts, rejections, verification codes, "finish your
application" nags, and every so often an interview invite. `jh mail` reads all of it, keeps the
tracker up to date, and pulls out the few emails that need you. `jh board` lists them.

## Use a fresh mailbox

Make a new email address that only applications use, for example `firstname.lastname.jobs@gmail.com`.

- Your real inbox stays clean. Hundreds of receipts land in the job mailbox, not yours.
- The harness can open "verify your email" links and mark receipts read without touching your
  own mail.
- If a site leaks or spams the address, nothing important is on it.

Put the new address in `profile.json` as `email`, and use it for `jh login default`, so every form
and every site account uses it.

### Gmail

1. Create the account at [accounts.google.com](https://accounts.google.com/signup).
2. Turn on 2-Step Verification (Google account, Security). App passwords need it.
3. Make an app password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
   Name it `jh`. Google shows 16 letters once. Copy them.
4. `jh mail login`, give the address and paste the app password. It signs in once to check, then
   saves it in `~/.jh/jh.db`.

IMAP is on by default for new Gmail accounts. iCloud, Yahoo and Fastmail work the same way with
their own app passwords. Any other provider works too: `jh mail login` asks for its IMAP and SMTP
servers.

The app password only opens that one mailbox, and you can revoke it from the same page anytime.

## What `jh mail` does

Every email since the last run goes to the `fill` model, which says what it is and which
application it's about. Then plain code decides:

| Email | What happens |
| --- | --- |
| "Thanks for applying" | tracker confirms the application, email marked read |
| Rejection | tracker set to rejected, email marked read |
| Next step: interview, assessment, questions, scheduling, an offer | tracker set to responded, email left unread, shows on `jh board` with any deadline and call time |
| Verification code, "confirm your email" | the verify link is opened, email marked read |
| "Your application is unfinished" | the failed job it's about goes back in the queue, once |
| Job alerts, newsletters, anything else | left alone |

Rejections and receipts are only marked read when the model is sure (80%+). A possible next step
always goes on the board, since missing one costs more than a false alarm.

Your replies from the job mailbox's sent folder join their job, so the board knows you answered.
Emails for jobs the tracker doesn't have (ones you applied to by hand) get a tracker entry of their own.

```bash
jh mail dry          # read and sort, change nothing, print what it would do
jh mail              # the real pass
jh mail --days 30    # look further back the first time
```

Each email is handled once. If a step fails (the network drops mid-run), the next run retries it once.

## The board

```bash
jh board
```

```
YOUR MOVE (2)
- Acme | Software Engineer | responded
    task     Next steps: coding assessment (Mon Dec 7 9:12 AM)  DUE 2026-12-11
- Globex | Backend Engineer | responded
    reply    Quick question about your availability (Tue Dec 8 2:40 PM)

CALLS COMING UP (1)
- Thu Dec 10 1:30 PM  Initech | Platform Engineer
    https://meet.google.com/abc-defg-hij

WAITING ON THEM (4)
Hooli, Pied Piper, Umbrella, Soylent
```

The rule for when something leaves "your move":

| Ask | Done when |
| --- | --- |
| reply | you send an email after it, or `jh done` |
| schedule | you reply, a call after it is booked, or `jh done` |
| task (assessment, form, video) | they confirm you finished, they move you to the next round, or `jh done`. Your reply alone doesn't count: "I'll do it Friday" is a reply too |

```bash
jh done acme "did the HackerRank"   # closes every open ask for Acme up to now
jh note acme "recruiter is Sam, prefers mornings"
jh show acme                        # answers, history, notes and the whole email thread
jh loose                            # next steps it couldn't tie to a job
jh link <thread> acme               # put one on a job
jh dismiss <thread>                 # hide it for good
```

A new ask after `jh done` opens the job again. An ATS sending the same reminder again doesn't.

## Every night

```bash
jh set digestTo you@everyday.example
jh schedule install 20:30
```

`jh nightly` runs the mail pass, then emails the board to `digestTo` from the job mailbox when
something needs you. SETUP.md step 13 has the details.

## Agents

The board is plain text on purpose, so a coding agent (Claude Code, Codex) can run the pass and
read it to you. `skills/job-mail/SKILL.md` in this repo is a ready skill for that: copy the folder
into `~/.claude/skills/` or `~/.codex/skills/`. It tells the agent never to run `jh done` on its
own, never reply to an email and never book a call. Those stay yours.
