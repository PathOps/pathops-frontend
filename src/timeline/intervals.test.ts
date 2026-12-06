import { describe, expect, it } from "vitest";
import { breakdown, clip, length, offset, percent, span, ticks, union } from "./intervals";

const sum = (b: ReturnType<typeof breakdown>) => b.parts.reduce((n, p) => n + p.ms, 0);

describe("union", () => {
  it("merges overlapping, contained and touching intervals; keeps disjoint ones apart", () => {
    expect(union([[0, 10], [5, 15]])).toEqual([[0, 15]]);
    expect(union([[0, 20], [5, 10]])).toEqual([[0, 20]]);
    expect(union([[0, 10], [10, 20]])).toEqual([[0, 20]]);
    expect(union([[30, 40], [0, 10]])).toEqual([[0, 10], [30, 40]]);
    expect(length(union([[0, 10], [5, 15], [30, 40]]))).toBe(25);
  });
  it("drops empty intervals", () => {
    expect(union([[5, 5], [7, 3]])).toEqual([]);
  });
  it("clips to a parent, null when outside", () => {
    expect(clip([-5, 5], [0, 10])).toEqual([0, 5]);
    expect(clip([20, 30], [0, 10])).toBeNull();
  });
});

describe("breakdown", () => {
  it("sequential children with gaps: each its time, the gaps unattributed; parts sum to elapsed", () => {
    const b = breakdown([0, 100], [
      { key: "a", label: "A", interval: [0, 30] },
      { key: "b", label: "B", interval: [40, 90] },
    ]);
    expect(b.parts.map((p) => [p.label, p.ms])).toEqual([
      ["A", 30],
      ["Unattributed", 20],
      ["B", 50],
    ]);
    expect(sum(b)).toBe(b.elapsed);
    expect(b).toMatchObject({ elapsed: 100, covered: 80, combined: 80, outside: 0, partial: false });
  });

  it("parallel children: the overlap counts once, as concurrent; combined exceeds elapsed", () => {
    // A Validation's PipelineRun (16 s): acceptance-tests 1-16, curl-check 2-9.
    const b = breakdown([0, 16000], [
      { key: "a", label: "acceptance-tests", interval: [1000, 16000] },
      { key: "c", label: "curl-check", interval: [2000, 9000] },
    ]);
    expect(b.parts.map((p) => [p.kind, p.label, p.ms])).toEqual([
      ["UNATTRIBUTED", "Unattributed", 1000],
      ["CHILD", "acceptance-tests", 8000],
      ["CONCURRENT", "Concurrent: acceptance-tests + curl-check", 7000],
    ]);
    expect(b.parts[2].members).toEqual(["a", "c"]);
    expect(sum(b)).toBe(16000);
    expect(b.covered).toBe(15000);
    expect(b.combined).toBe(22000);
  });

  it("sub-second intervals", () => {
    const b = breakdown([0, 900], [{ key: "a", label: "A", interval: [100, 400] }]);
    expect(b.parts.map((p) => [p.label, p.ms])).toEqual([
      ["Unattributed", 600],
      ["A", 300],
    ]);
    expect(sum(b)).toBe(900);
  });

  it("a child reported outside its parent (clocks, precision): only its time inside counts; the rest is outside", () => {
    // Tekton's whole-second start precedes PathOps' millisecond one.
    const b = breakdown([5070, 19000], [{ key: "pr", label: "PipelineRun", interval: [5000, 19000] }]);
    expect(b.parts).toHaveLength(1);
    expect(b.parts[0].ms).toBe(13930);
    expect(b.outside).toBe(70);
    expect(sum(b)).toBe(b.elapsed);
  });

  it("a child without timestamps: partial, its possible time not attributable, never placed", () => {
    const b = breakdown([0, 100], [
      { key: "a", label: "A", interval: [0, 40] },
      { key: "b", label: "B", interval: null },
    ]);
    expect(b.partial).toBe(true);
    expect(b.missing).toEqual(["B"]);
    expect(b.parts.map((p) => [p.kind, p.ms])).toEqual([
      ["CHILD", 40],
      ["UNKNOWN", 60],
    ]);
  });

  it("no children: all unattributed; an empty parent: no parts", () => {
    expect(breakdown([0, 50], []).parts).toEqual([{ key: "unattributed", label: "Unattributed", kind: "UNATTRIBUTED", ms: 50, members: [] }]);
    expect(breakdown([10, 10], []).parts).toEqual([]);
  });
});

describe("axis and text", () => {
  it("ticks are round steps covering the span", () => {
    expect(ticks(69200)).toEqual([0, 15000, 30000, 45000, 60000]);
    expect(ticks(4000)).toEqual([0, 1000, 2000, 3000, 4000]);
    expect(ticks(3 * 3600e3)).toEqual([0, 1800e3, 3600e3, 5400e3, 7200e3, 9000e3, 10800e3]);
  });
  it("offsets and spans read as durations", () => {
    expect([0, 500, 15000, 60000, 90000, 3600e3, 3900e3].map(offset)).toEqual(["0s", "500ms", "15s", "1m", "1m30s", "1h", "1h05m"]);
    expect(span(342)).toBe("0.3s");
    expect(span(69200)).toBe("1m 09s");
    expect(span(14000, true)).toBe("14s");
    expect(span(3720e3)).toBe("1h 02m");
    expect(percent(1, 3)).toBe("33.3%");
    expect(percent(1, 0)).toBe("0.0%");
  });
});
