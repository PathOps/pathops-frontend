// Interval arithmetic for the Delivery Timeline: pure functions over
// half-open intervals [start, end) in milliseconds. Nothing here invents a
// timestamp: a child without an interval is reported as missing, never
// placed.

export type Interval = readonly [number, number];

// union merges intervals that overlap or touch, in time order.
export function union(xs: readonly Interval[]): Interval[] {
  const sorted = xs.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export const length = (xs: readonly Interval[]): number => xs.reduce((n, [a, b]) => n + Math.max(0, b - a), 0);

// clip is x within p, or null when they do not overlap.
export function clip(x: Interval, p: Interval): Interval | null {
  const a = Math.max(x[0], p[0]);
  const b = Math.min(x[1], p[1]);
  return b > a ? [a, b] : null;
}

// A child of a breakdown: its interval, or null when it ran but its start or
// end was not recorded (missing). A child that never ran (pending, skipped)
// is left out by the caller.
export interface Child {
  key: string;
  label: string;
  interval: Interval | null;
}

// A Part is a share of the parent's elapsed time:
//   CHILD         only that child was active;
//   CONCURRENT    two or more children were active (members, in order);
//   UNATTRIBUTED  no child was active;
//   UNKNOWN       no child with an interval was active while some child
//                 has none: that time may be theirs, it is not attributed.
export interface Part {
  key: string;
  label: string;
  kind: "CHILD" | "CONCURRENT" | "UNATTRIBUTED" | "UNKNOWN";
  ms: number;
  members: string[];
}

export interface Breakdown {
  elapsed: number;
  // covered is the union of the children's intervals within the parent.
  covered: number;
  // combined is the sum of the children's own durations: above elapsed
  // when they overlap.
  combined: number;
  // outside is the children's time reported outside the parent's interval
  // (the engines' clocks and precision differ): not part of any Part.
  outside: number;
  parts: Part[];
  // missing are the children that ran without a recorded interval.
  missing: string[];
  partial: boolean;
}

// breakdown splits the parent's elapsed time into exclusive parts: each
// instant counts once, for the one child active then, for the set of
// children active together, or for no child. The parts sum to elapsed.
export function breakdown(parent: Interval, children: readonly Child[]): Breakdown {
  const elapsed = Math.max(0, parent[1] - parent[0]);
  const missing = children.filter((c) => !c.interval).map((c) => c.label);
  const timed = children
    .filter((c) => c.interval)
    .map((c) => ({ ...c, own: Math.max(0, c.interval![1] - c.interval![0]), in: clip(c.interval!, parent) }));
  const combined = timed.reduce((n, c) => n + c.own, 0);
  const inside = timed.reduce((n, c) => n + (c.in ? c.in[1] - c.in[0] : 0), 0);
  const covered = length(union(timed.flatMap((c) => (c.in ? [c.in] : []))));

  const cuts = new Set<number>([parent[0], parent[1]]);
  for (const c of timed) if (c.in) cuts.add(c.in[0]).add(c.in[1]);
  const points = [...cuts].filter((t) => t >= parent[0] && t <= parent[1]).sort((a, b) => a - b);

  const parts = new Map<string, Part>();
  const add = (key: string, p: Omit<Part, "ms" | "key">, ms: number) => {
    const prev = parts.get(key);
    if (prev) prev.ms += ms;
    else parts.set(key, { key, ms, ...p });
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const active = timed.filter((c) => c.in && c.in[0] <= a && c.in[1] >= b);
    if (active.length === 1) add(`child:${active[0].key}`, { label: active[0].label, kind: "CHILD", members: [active[0].key] }, b - a);
    else if (active.length > 1) {
      const members = active.map((c) => c.key);
      add(`concurrent:${members.join("+")}`, { label: `Concurrent: ${active.map((c) => c.label).join(" + ")}`, kind: "CONCURRENT", members }, b - a);
    } else if (missing.length > 0) add("unknown", { label: "Not attributable (children without timestamps)", kind: "UNKNOWN", members: [] }, b - a);
    else add("unattributed", { label: "Unattributed", kind: "UNATTRIBUTED", members: [] }, b - a);
  }
  return { elapsed, covered, combined, outside: combined - inside, parts: [...parts.values()], missing, partial: missing.length > 0 };
}

// ticks are evenly spaced, round instants (offsets from the domain's start)
// for an axis of span ms: about count of them, at 1-2-5 steps or minutes
// and hours.
export function ticks(span: number, count = 6): number[] {
  if (span <= 0) return [0];
  const steps = [100, 200, 500, 1e3, 2e3, 5e3, 1e4, 15e3, 3e4, 6e4, 12e4, 3e5, 6e5, 9e5, 18e5, 36e5, 72e5, 144e5, 216e5, 432e5, 864e5];
  const step = steps.find((s) => s >= span / count) ?? Math.ceil(span / count / 864e5) * 864e5;
  const out: number[] = [];
  for (let t = 0; t <= span + 1e-9; t += step) out.push(t);
  return out;
}

// offset is an axis label: 0s, 500ms, 30s, 1m, 1m30s, 1h, 1h05m.
export function offset(ms: number): string {
  if (ms === 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${Number.isInteger(s) ? s : s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rs = Math.round(s - m * 60);
  if (m < 60) return rs ? `${m}m${String(rs).padStart(2, "0")}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m - h * 60;
  return rm ? `${h}h${String(rm).padStart(2, "0")}m` : `${h}h`;
}

// span is a duration as read: 0.3s, 12.4s, 1m 09s, 1h 02m; whole seconds
// for what an engine reports to the second (Tekton).
export function span(ms: number, wholeSeconds = false): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return wholeSeconds ? `${Math.round(s)}s` : `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(Math.round(s - m * 60)).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m - h * 60).padStart(2, "0")}m`;
}

// percent of whole, one decimal; 0 when whole is 0.
export const percent = (part: number, whole: number): string => `${whole > 0 ? ((part / whole) * 100).toFixed(1) : "0.0"}%`;
