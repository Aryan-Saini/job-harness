import { describe, expect, it } from "vitest";
import { reasonOf } from "../src/failures.ts";

describe("reasonOf", () => {
  it("sorts failure notes into the docs/failures.md buckets", () => {
    expect(reasonOf("not submitted: required fields left (jh questions)")).toBe("needs your answer");
    expect(reasonOf("hCaptcha challenge blocked submit")).toBe("captcha");
    expect(reasonOf("claude:haiku failed: Error: claude exited 1")).toBe("model or usage limit");
    expect(reasonOf("BLOCKED(US work authorization required)")).toBe("not eligible");
    expect(reasonOf("Workday wants you to sign in to an account first")).toBe("login or verification");
    expect(reasonOf("something odd")).toBe("other");
  });
});
