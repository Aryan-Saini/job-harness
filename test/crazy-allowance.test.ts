import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { meter } from "../crazy/allowance.mjs";

describe("allowance meter", () => {
  const h = (n: number) => Date.parse("2026-12-08T00:00:00Z") + n * 3_600_000;
  const at = (n: number) => new Date(h(n)).toISOString();

  it("counts from where the window stood when the run started", () => {
    const m = meter(30);
    m.tick(40, at(3), h(0));
    m.tick(55, at(3), h(1));
    expect(m.used()).toBe(15);
  });

  it("sums across windows and closes a few points early", () => {
    const m = meter(30);
    m.tick(50, at(2), h(0));
    m.tick(65, at(2), h(1));      // 15 in the first window
    expect(m.tick(5, at(7), h(3))).toBe(false); // reset: a new window from 0
    expect(m.tick(13, at(7), h(4))).toBe(true); // 15 + 13 = 28 >= 30 - 3
    expect(m.used()).toBe(28);
  });
});
