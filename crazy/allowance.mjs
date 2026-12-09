// Burn mode's allowance: how much of a subscription one run may spend, in points of 5-hour usage
// summed over every window the run lives through. An allowance of 60 is "60% of one 5-hour window",
// or 30 in this window and 30 in the next. Each window counts from where it stood when the run first
// saw it (0 after a reset) to its highest reading, so your own use of the account in the meantime
// counts too. A new window starts when its reset time passes or moves by over 30 minutes, or when
// usage drops (it reset). The meter closes HEADROOM points early, since jobs already running finish.
// gate.mjs keeps one meter per account in allowance-<account>.json, so a restarted run keeps its tally.
import { readFileSync, writeFileSync } from "node:fs";

export const HEADROOM = Number(process.env.CRAZY_HEADROOM) || 3;

/** A meter over `total` points. `file` keeps the tally between restarts (omit it in tests). */
export function meter(total, file) {
  let b;
  if (file) try { b = JSON.parse(readFileSync(file, "utf8")); if (b.done) b = undefined; } catch {}
  b ??= { total, spent: 0, windows: [], resets: null, start: null, last: null, done: false, began: new Date().toISOString() };
  b.total = total;
  const used = () => b.spent + Math.max(0, (b.last ?? 0) - (b.start ?? 0));
  const close = () => {
    const u = Math.max(0, (b.last ?? 0) - (b.start ?? 0));
    b.windows.push({ resets: b.resets, from: b.start, to: b.last, used: u });
    Object.assign(b, { spent: b.spent + u, resets: null, start: 0, last: 0 });
  };
  return {
    used,
    state: () => b,
    /** One reading: the window's percent and its reset time (ISO, may be null). True once spent. */
    tick(five, resets, now = Date.now()) {
      if (five == null) return b.done;
      const t = Date.parse(resets ?? "");
      const moved = b.resets && (now >= Date.parse(b.resets) || (t && Math.abs(t - Date.parse(b.resets)) > 30 * 60_000));
      const dropped = b.last != null && five < b.last - 5;
      if (moved || dropped) close();
      if (!b.resets && t) b.resets = resets;
      if (b.start == null) b.start = five;
      b.last = Math.max(b.last ?? 0, five);
      if (used() >= b.total - HEADROOM) b.done = true;
      if (file) writeFileSync(file, JSON.stringify({ ...b, used: used() }, null, 2));
      return b.done;
    },
  };
}
