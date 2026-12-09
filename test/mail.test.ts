import { describe, expect, it } from "vitest";
import type { Application } from "../src/applications.ts";
import { candidatesFor, companyKey, decide, existingApplication, stepKey, unfinishedJob, verifyLink } from "../src/mail.ts";

// Newest first, like loadApplications().
const app = (id: string, company: string, title: string, status: Application["status"] = "applied") =>
  ({ id, company, title, status, date: "2026-10-13" }) as Application;

describe("existingApplication", () => {
  const apps = [
    app("stripe-new", "Stripe", "Software Engineer, New Grad"),
    app("assembly", "AssemblyAI", "Software Engineer, Agent Experience (new grads ok)"),
    app("verily", "Verily Health", "Software Engineer, Technical Lead", "interviewing"),
    app("remarcable", "Remarcable", "Full Stack Software Engineer", "interviewing"),
    app("remarcable-old", "Remarcable, Inc.", "(role not stated)", "rejected"),
    app("stripe-backend", "Stripe", "Backend Engineer, Payments & Risk"),
  ];

  it("joins the company's entry when the email gives no role", () => {
    expect(existingApplication(apps, "Verily", "")?.id).toBe("verily");
    expect(existingApplication(apps, "Remarcable, Inc.", "")?.id).toBe("remarcable");
  });
  it("matches a role that's worded a little differently", () => {
    expect(existingApplication(apps, "AssemblyAI", "Software Engineer, Agent Experience")?.id).toBe("assembly");
  });
  it("keeps a different role at the same company apart", () => {
    expect(existingApplication(apps, "AssemblyAI", "Finance Engineer")).toBeUndefined();
    expect(existingApplication(apps, "Teifi Digital", "")).toBeUndefined();
  });
});

describe("candidatesFor", () => {
  it("puts applications the email names ahead of the newest ones", () => {
    const newest = Array.from({ length: 100 }, (_, i) => app(`n${i}`, `Company ${i}`, "Engineer"));
    const picked = candidatesFor([...newest, app("teifi", "Teifi Digital", "Business Analyst")], "scheduling@ats.rippling.com Screening Interview, Teifi Digital");
    expect(picked[0]?.id).toBe("teifi");
    expect(picked).toHaveLength(60);
  });
  it("needs the whole company name, not a fragment of a word", () => {
    expect(candidatesFor([app("box", "Box", "Engineer")], "check your inbox")[0]?.id).toBe("box");
    expect(candidatesFor([...Array.from({ length: 60 }, (_, i) => app(`n${i}`, `Co ${i}`, "Eng")), app("box", "Box", "Engineer")], "check your inbox").map((a) => a.id)).not.toContain("box");
    expect(companyKey("Remarcable, Inc.")).toBe("remarcable");
  });
});

describe("decide", () => {
  const acme = { company: "Acme" };
  it("puts every next step on the board, sure or not", () => {
    expect(decide({ kind: "next_step", confidence: 0.55 }, acme)).toBe("next step, on jh board, tracker Acme -> responded");
  });
  it("only hides mail (rejections, receipts) on a confident verdict", () => {
    expect(decide({ kind: "rejection", confidence: 0.6 }, acme)).toBe("");
    expect(decide({ kind: "rejection", confidence: 0.9 }, acme)).toBe("marked read, tracker Acme -> rejected");
    expect(decide({ kind: "job_other", confidence: 1 }, acme)).toBe("");
  });
});

describe("unfinishedJob", () => {
  const rows = [
    { url: "kpmg", company: "KPMG Canada", title: "Consultant, Banking Technology", note: null },
    { url: "prac", company: "Plymouth Rock Assurance", title: "Artificial Intelligence Engineer", note: null },
    { url: "prac-sr", company: "Plymouth Rock Assurance", title: "Sr. Artificial Intelligence Engineer", note: null },
    { url: "pictor", company: "Pictor Labs", title: "Senior Software Engineer", note: "BLOCKED(US work authorization required)" },
  ];
  it("finds the failed job an incomplete email names, by title and company", () => {
    expect(unfinishedJob(rows, "Your application is incomplete for job: Consultant, Banking Technology. Sent by KPMG")?.url).toBe("kpmg");
  });
  it("prefers the longer title at the same company", () => {
    expect(unfinishedJob(rows, "Plymouth Rock Assurance: more information needed for Sr. Artificial Intelligence Engineer")?.url).toBe("prac-sr");
  });
  it("never retries a job that was blocked on purpose, and needs the company too", () => {
    expect(unfinishedJob(rows, "Thanks for starting your application for Senior Software Engineer at PICTOR LABS")).toBeUndefined();
    expect(unfinishedJob(rows, "Your Artificial Intelligence Engineer application at Acme is incomplete")).toBeUndefined();
  });
});

describe("stepKey", () => {
  it("treats an ATS reminder resend as the same next step", () => {
    expect(stepKey("Reminder - Your next step with Push: Complete your video interview")).toBe(stepKey("Your next step with Push: Complete your video interview"));
    expect(stepKey("Re: Fwd: Interview")).toBe(stepKey("Interview"));
  });
});

describe("verifyLink", () => {
  it("finds a 'click here to verify' link and skips footer links", () => {
    const html = `<p><a href="https://e.example/unsubscribe?u=1">Unsubscribe</a> to stop verification reminders</p>
      <p>Please click <a href="https://u1.ct.sendgrid.net/ls/click?upn=a&amp;b=2">here</a> to verify your email address.</p>`;
    expect(verifyLink(html)).toBe("https://u1.ct.sendgrid.net/ls/click?upn=a&b=2");
  });
  it("finds nothing in a code email", () => {
    expect(verifyLink(`<p>Your code is 123456.</p><p><a href="https://careers.example.com">Careers</a></p>`)).toBeUndefined();
  });
});
