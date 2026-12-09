import { describe, expect, it } from "vitest";
import { loadBank, remember, saveBank } from "../src/answers.ts";
import { exec } from "../src/db.ts";
import { openQuestions, setupSteps } from "../src/onboard.ts";

describe("openQuestions", () => {
  it("lists what forms asked minus what the bank, rules and EEO already answer", () => {
    exec(
      ["INSERT OR IGNORE INTO sites (site, hosts, applications, last_used) VALUES ('greenhouse', '[]', 1, '2026-12-01')", []],
      ["INSERT OR REPLACE INTO site_questions (site, key, label, kind, options, seen) VALUES ('greenhouse', 'why do you want to work here', 'Why do you want to work here?', 'textarea', '[]', 1)", []],
      ["INSERT OR REPLACE INTO site_questions (site, key, label, kind, options, seen) VALUES ('greenhouse', 'what is your gender', 'What is your gender?', 'select', '[\"Man\",\"Woman\"]', 1)", []],
      ["INSERT OR REPLACE INTO site_questions (site, key, label, kind, options, seen) VALUES ('greenhouse', 'favourite language', 'Favourite language?', 'text', '[]', 1)", []],
    );
    const bank = loadBank();
    remember(bank, "Favourite language?", "TypeScript", "you");
    saveBank(bank);
    const labels = openQuestions().map((q) => q.label);
    expect(labels).toContain("Why do you want to work here?");
    expect(labels).not.toContain("What is your gender?");
    expect(labels).not.toContain("Favourite language?");
  });
});

describe("setupSteps", () => {
  it("knows the test home has a profile and resume, and points at the next step", () => {
    const steps = setupSteps(() => true);
    expect(steps.find((s) => s.what === "a resume PDF")?.done).toBe(true);
    expect(steps.find((s) => s.what === "a job mailbox")).toMatchObject({ done: false, next: expect.stringContaining("jh mail login") });
  });
});

describe("scheduleFiles", async () => {
  const { scheduleFiles } = await import("../src/nightly.ts");
  const cmd = { node: "/usr/local/bin/node", jh: "/opt/jh/bin/jh.js", path: "/usr/bin:/bin", home: "/home/a/.jh", log: "/home/a/.jh/nightly.log" };
  it("runs jh nightly at the given time on launchd and systemd", () => {
    const [plist] = scheduleFiles("launchd", "20:30", cmd);
    expect(plist).toContain("<key>Hour</key><integer>20</integer><key>Minute</key><integer>30</integer>");
    expect(plist).toContain("<string>nightly</string>");
    const [service, timer] = scheduleFiles("systemd", "7:05", cmd);
    expect(service).toContain('ExecStart="/usr/local/bin/node" "/opt/jh/bin/jh.js" nightly');
    expect(timer).toContain("OnCalendar=*-*-* 07:05:00");
  });
});
