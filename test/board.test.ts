import { describe, expect, it } from "vitest";
import { recordApplication } from "../src/applications.ts";
import { board, link, loose, markDone } from "../src/board.ts";
import { exec } from "../src/db.ts";

const mail = (id: string, appId: string | null, kind: string, date: string, extra: { ask?: string; call?: object; thread?: string } = {}) =>
  exec([`INSERT INTO mail_events (id, thread_id, date, sender, subject, kind, confidence, application_id, action, processed_at, ask, call)
    VALUES (?, ?, ?, 'Recruiter <r@acme.example>', ?, ?, 1, ?, '', ?, ?, ?)`,
    [id, extra.thread ?? id, date, `subject ${id}`, kind, appId, new Date().toISOString(), extra.ask ?? null, extra.call ? JSON.stringify(extra.call) : null]]);

describe("board", () => {
  it("shows an ask as your move until you reply or mark it done", () => {
    const app = recordApplication({ job: { url: "https://jobs.example.com/board-1", company: "Boardco", title: "Engineer", location: "", description: "" }, site: "greenhouse", status: "responded", resume: "resume" });
    mail("b1", app.id, "next_step", new Date(Date.now() - 3_600_000).toISOString(), { ask: "task" });
    expect(board(app.id)[0]?.stage).toBe("your_move");
    markDone(app.id, "did the assessment");
    const after = board(app.id)[0]!;
    expect(after.stage).toBe("waiting");
    expect(after.notes.at(-1)?.text).toBe("Done: did the assessment");
  });

  it("a booked call shows as scheduled, and a loose thread can be linked to a job", () => {
    const app = recordApplication({ job: { url: "https://jobs.example.com/board-2", company: "Callco", title: "Engineer", location: "", description: "" }, site: "lever", status: "responded", resume: "resume" });
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString();
    mail("c1", null, "next_step", new Date().toISOString(), { ask: "booked", thread: "loose-thread", call: { start, end: "", title: "Intro", link: "https://meet.example/x", cancelled: false } });
    expect(loose(7).map((m) => m.thread_id)).toContain("loose-thread");
    expect(link("loose-thread", app.id)).toBe(1);
    expect(board(app.id)[0]).toMatchObject({ stage: "scheduled", nextCall: start });
  });
});
