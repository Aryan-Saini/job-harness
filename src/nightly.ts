import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { boardText } from "./board.ts";
import { HARNESS, HOME } from "./config.ts";
import { checkMail } from "./mail.ts";
import { mailLogin, sendMail } from "./mailbox.ts";
import { settings } from "./settings.ts";

// The nightly run: `jh nightly` reads new job email (jh mail), then emails you the board when
// something needs you. `jh schedule install` runs it every day at a set time with the system's own
// scheduler: launchd on macOS, a systemd user timer on Linux. The computer has to be on (asleep is
// fine on macOS: launchd runs a missed job when it wakes).

const LABEL = "com.jobharness.nightly";
const LOG = join(HOME, "nightly.log");

/** The mail pass, then the board by email. Never throws on the email: the pass already did its work. */
export async function nightly() {
  console.log(`\n=== ${new Date().toISOString()} jh nightly`);
  await checkMail({ dry: false });
  await sendDigest();
}

/** Emails the board (subject says what needs you). Skips a quiet night unless digestAlways is on. */
export async function sendDigest({ force = false } = {}) {
  const login = mailLogin();
  if (!login) return console.log("no job mailbox, so no email (jh mail login)");
  const { text, mine, calls } = boardText();
  if (!mine && !calls && !force && !settings().digestAlways) return console.log("nothing needs you tonight, no email sent");
  const to = settings().digestTo || login.email;
  const subject = mine || calls ? `jh: ${[mine && `${mine} need${mine === 1 ? "s" : ""} you`, calls && `${calls} call${calls === 1 ? "" : "s"} coming up`].filter(Boolean).join(", ")}` : "jh: nothing needs you";
  await sendMail(to, subject, `${text}\n\njh board for the same, jh show <company> for a whole thread, jh done <company> "what you did" when you've done it.`, login)
    .then(() => console.log(`board emailed to ${to}`))
    .catch((e: Error) => console.log(`couldn't email the board: ${e.message.split("\n")[0]}`));
}

type Schedule = { kind: "launchd" | "systemd"; files: string[] };

/** Where the schedule's files go on this system. */
function target(): Schedule {
  if (platform() === "darwin") return { kind: "launchd", files: [join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`)] };
  if (platform() === "linux") {
    const dir = join(homedir(), ".config/systemd/user");
    return { kind: "systemd", files: [join(dir, "jh-nightly.service"), join(dir, "jh-nightly.timer")] };
  }
  throw new Error("jh schedule runs on macOS and Linux. On Windows, run jh inside WSL, or add a Task Scheduler task that runs `jh nightly` daily.");
}

/** The launchd plist or systemd units for `HH:MM`. Pure, for tests. */
export function scheduleFiles(kind: Schedule["kind"], at: string, cmd: { node: string; jh: string; path: string; home: string; log: string }): string[] {
  const [hour, minute] = at.split(":").map(Number);
  const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (kind === "launchd") {
    return [`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(cmd.node)}</string><string>${xml(cmd.jh)}</string><string>nightly</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(cmd.path)}</string><key>JH_HOME</key><string>${xml(cmd.home)}</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${hour}</integer><key>Minute</key><integer>${minute}</integer></dict>
  <key>StandardOutPath</key><string>${xml(cmd.log)}</string>
  <key>StandardErrorPath</key><string>${xml(cmd.log)}</string>
</dict>
</plist>
`];
  }
  return [
    `[Unit]
Description=jh nightly: job email pass and board email

[Service]
Type=oneshot
Environment="PATH=${cmd.path}" "JH_HOME=${cmd.home}"
ExecStart="${cmd.node}" "${cmd.jh}" nightly
StandardOutput=append:${cmd.log}
StandardError=append:${cmd.log}
`,
    `[Unit]
Description=Run jh nightly every day

[Timer]
OnCalendar=*-*-* ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00
Persistent=true

[Install]
WantedBy=timers.target
`,
  ];
}

/** Installs (or replaces) the daily schedule at `at` (HH:MM, your local time). */
export function installSchedule(at = "20:30") {
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(at)) throw new Error("Time is HH:MM, 24-hour, e.g. 20:30");
  if (!mailLogin()) console.log("Note: no job mailbox yet (jh mail login), so the nightly run will have nothing to read until you add one.");
  const t = target();
  // PATH as it is now, so the scheduled run finds claude / codex / pdftotext the way this shell does.
  const files = scheduleFiles(t.kind, at, { node: process.execPath, jh: join(HARNESS, "bin/jh.js"), path: process.env.PATH ?? "/usr/bin:/bin", home: HOME, log: LOG });
  for (const [i, f] of t.files.entries()) {
    mkdirSync(join(f, ".."), { recursive: true });
    writeFileSync(f, files[i]!);
  }
  // A schedule that's already loaded is unloaded first, so a new time takes effect.
  if (t.kind === "launchd") run(["launchctl", "unload", t.files[0]!], true);
  run(t.kind === "launchd" ? ["launchctl", "load", t.files[0]!] : ["systemctl", "--user", "daemon-reload"]);
  if (t.kind === "systemd") run(["systemctl", "--user", "enable", "--now", "jh-nightly.timer"]);
  console.log(`jh nightly runs every day at ${at}. Log: ${LOG}\nTry it now: jh nightly. Stop it: jh schedule remove`);
  if (t.kind === "systemd") console.log("To run while you're logged out: loginctl enable-linger $USER");
}

/** Whether `jh schedule install` has run on this machine. */
export function isScheduled(): boolean {
  try {
    return target().files.some(existsSync);
  } catch {
    return false;
  }
}

export function removeSchedule() {
  const t = target();
  if (!t.files.some(existsSync)) return console.log("No schedule installed.");
  if (t.kind === "launchd") run(["launchctl", "unload", t.files[0]!], true);
  else run(["systemctl", "--user", "disable", "--now", "jh-nightly.timer"], true);
  for (const f of t.files) rmSync(f, { force: true });
  if (t.kind === "systemd") run(["systemctl", "--user", "daemon-reload"], true);
  console.log("Removed. jh nightly no longer runs on its own.");
}

export function scheduleStatus() {
  const t = target();
  if (!t.files.some(existsSync)) return console.log("Not scheduled. jh schedule install [HH:MM]");
  console.log(`Scheduled (${t.kind}): ${t.files.join(", ")}\nLog: ${LOG}`);
  if (t.kind === "systemd") run(["systemctl", "--user", "list-timers", "jh-nightly.timer", "--no-pager"], true, true);
}

function run(cmd: string[], quiet = false, show = false) {
  try {
    const out = execFileSync(cmd[0]!, cmd.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (show) console.log(out.trim());
  } catch (e) {
    if (!quiet) throw new Error(`${cmd.join(" ")} failed: ${String((e as { stderr?: string }).stderr ?? e).trim().split("\n")[0]}`);
  }
}
