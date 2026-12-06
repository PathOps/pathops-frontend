import { describe, expect, it } from "vitest";
import type { DeliveryDetail } from "../api/types";
import { appId } from "../test/fixtures";
import { T0, at, tlBuild, tlReconcile, tlRun, tlUpdate, tlValidate } from "../test/timeline";
import { deliveryBreakdown, find, interval, leaves, nodeBreakdown, stepKey, timeline, walk, type Sources } from "./model";

const full = (run: DeliveryDetail = tlRun): Sources => ({
  appId,
  run,
  builds: { "build-tl": tlBuild },
  steps: { [stepKey("dep-tl", "UPDATE_GITOPS")]: tlUpdate, [stepKey("dep-tl", "RECONCILE")]: tlReconcile, [stepKey("dep-tl", "VALIDATE")]: tlValidate },
  unavailable: new Set(),
});
const sum = (b: { parts: { ms: number }[] }) => b.parts.reduce((n, p) => n + p.ms, 0);

describe("timeline model", () => {
  it("walks the read model: steps, Execution, PipelineRun, TaskRuns and Tekton Steps; Build and Deployment as links only", () => {
    const root = timeline(full());
    expect(root.children.map((c) => c.name)).toEqual(["Build Application", "Deploy Preflight"]);
    const build = root.children[0];
    expect(build.link).toEqual({ to: `/applications/${appId}/builds/build-tl`, label: "Build #5" });
    expect(root.children[1].link).toEqual({ to: `/applications/${appId}/deployments/dep-tl`, label: "Deployment #4" });
    expect(walk(build).map((n) => `${n.kind} ${n.name}`)).toEqual([
      "STEP Build Application",
      "EXECUTION Execution Tekton",
      "PIPELINE_RUN PipelineRun build-tl",
      "TASK_RUN build-image",
      "TEKTON_STEP checkout",
      "TEKTON_STEP build",
      "TEKTON_STEP push",
    ]);
    const validate = find(root, "delivery/DEPLOY_PREFLIGHT/VALIDATE")!;
    expect(validate.link?.to).toBe(`/applications/${appId}/deployments/dep-tl/steps/VALIDATE`);
    expect(find(root, "delivery/DEPLOY_PREFLIGHT/RECONCILE/exec")!.children).toEqual([]);
  });

  it("an Execution is PathOps' interval (created to completed); its PipelineRun is Tekton's (started to completed)", () => {
    const root = timeline(full());
    const exec = find(root, "delivery/BUILD_APPLICATION/exec")!;
    expect([exec.start! - T0, exec.end! - T0]).toEqual([70, 14000]);
    const pr = exec.children[0];
    expect([pr.start! - T0, pr.end! - T0, pr.wholeSeconds]).toEqual([0, 14000, true]);
  });

  it("the Delivery's breakdown is over its leaf steps, never Deploy Preflight with its children; it sums to its elapsed", () => {
    const root = timeline(full());
    expect(leaves(tlRun.steps).map((s) => s.type)).toEqual(["BUILD_APPLICATION", "UPDATE_GITOPS", "RECONCILE", "VALIDATE"]);
    const b = deliveryBreakdown(root, 0)!;
    expect(b.parts.map((p) => [p.label, p.ms])).toEqual([
      ["Build Application", 19200],
      ["Unattributed", 5100],
      ["Update GitOps", 10100],
      ["Reconcile", 15000],
      ["Validate", 19800],
    ]);
    expect(sum(b)).toBe(69200);
  });

  it("a node's breakdown is over its children: a Validation's parallel Tasks concurrent once", () => {
    const pr = find(timeline(full()), "delivery/DEPLOY_PREFLIGHT/VALIDATE/exec/pr")!;
    const b = nodeBreakdown(pr, 0)!;
    expect(b.parts.map((p) => [p.label, p.ms])).toEqual([
      ["Unattributed", 1000],
      ["acceptance-tests", 8000],
      ["Concurrent: acceptance-tests + curl-check", 7000],
    ]);
    expect(b.combined).toBe(22000);
    expect(sum(b)).toBe(16000);
  });

  it("colors each leaf step and what is below it alike; nothing above them", () => {
    const root = timeline(full());
    expect(root.color).toBeNull();
    expect(find(root, "delivery/DEPLOY_PREFLIGHT")!.color).toBeNull();
    expect(walk(find(root, "delivery/DEPLOY_PREFLIGHT/VALIDATE")!).every((n) => n.color === 3)).toBe(true);
  });

  it("details not read yet are loading; unreadable ones unavailable; neither invents children", () => {
    const loading = timeline({ ...full(), builds: {} });
    expect(loading.children[0]).toMatchObject({ children: [], childrenState: "LOADING" });
    const gone = timeline({ ...full(), builds: {}, unavailable: new Set(["build-tl"]) });
    expect(gone.children[0].childrenState).toBe("UNAVAILABLE");
  });

  it("a running Delivery's running nodes run on to now; a finished one's never do", () => {
    const run: DeliveryDetail = {
      ...tlRun,
      status: "RUNNING",
      completedAt: null,
      steps: [tlRun.steps[0], { ...tlRun.steps[1], status: "RUNNING", completedAt: null, steps: [{ ...tlRun.steps[1].steps![0], status: "RUNNING", completedAt: null }, { ...tlRun.steps[1].steps![1], status: "PENDING", startedAt: null, completedAt: null }] }],
    };
    const now = T0 + 30000;
    const root = timeline({ ...full(run), steps: {} });
    expect(interval(root, now)).toEqual([T0, now]);
    const update = find(root, "delivery/DEPLOY_PREFLIGHT/UPDATE_GITOPS")!;
    expect(interval(update, now)).toEqual([T0 + 24300, now]);
    const b = deliveryBreakdown(root, now)!;
    expect(b.parts.map((p) => p.label)).toEqual(["Build Application", "Unattributed", "Update GitOps"]);
    expect(sum(b)).toBe(30000);

    // Cancelled: what was running has no recorded end and never runs on.
    const cancelled = timeline({ ...full({ ...run, status: "CANCELLED" }), steps: {} });
    expect(interval(find(cancelled, "delivery/DEPLOY_PREFLIGHT/UPDATE_GITOPS")!, now)).toBeNull();
    expect(deliveryBreakdown(cancelled, now)).toBeNull();
  });

  it("a step that ran without a recorded end makes its parent's breakdown partial; pending and skipped ones take no time", () => {
    const run: DeliveryDetail = {
      ...tlRun,
      status: "FAILED",
      steps: [tlRun.steps[0], { ...tlRun.steps[1], status: "FAILED", steps: [{ ...tlRun.steps[1].steps![0], status: "SUCCEEDED", completedAt: null }, { ...tlRun.steps[1].steps![1], status: "SKIPPED", startedAt: null, completedAt: null }] }],
    };
    const b = deliveryBreakdown(timeline({ ...full(run), steps: {} }), 0)!;
    expect(b.partial).toBe(true);
    expect(b.missing).toEqual(["Update GitOps"]);
    expect(b.parts.map((p) => p.kind)).toEqual(["CHILD", "UNKNOWN"]);
    expect(sum(b)).toBe(69200);
  });

  it("renders steps it does not know (another environment) the same way; same-named leaves are told apart", () => {
    const prod = { ...tlRun.steps[1], position: 3, type: "DEPLOY_PRODUCTION", startedAt: at(70), completedAt: at(80), deployment: { id: "dep-p", number: 1, environment: "PRODUCTION", status: "SUCCEEDED" }, steps: [{ ...tlRun.steps[1].steps![2], startedAt: at(70), completedAt: at(80) }] };
    const run = { ...tlRun, completedAt: at(80), steps: [...tlRun.steps, prod] };
    const root = timeline(full(run));
    expect(root.children.map((c) => c.name)).toEqual(["Build Application", "Deploy Preflight", "Deploy Production"]);
    expect(find(root, "delivery/DEPLOY_PRODUCTION/VALIDATE")!.color).toBe(4);
    expect(deliveryBreakdown(root, 0)!.parts.map((p) => p.label)).toContain("Validate (Deploy Production)");
  });

  it("a Tekton Step's state is its status; an end before its start is an empty interval", () => {
    const b = structuredClone(tlBuild);
    b.execution!.taskRuns[0].steps = [
      { name: "a", state: "terminated", reason: "Error", exitCode: 2, startedAt: at(5), finishedAt: at(4) },
      { name: "b", state: "running", exitCode: null, startedAt: at(5), finishedAt: null },
      { name: "c", state: "waiting", exitCode: null, startedAt: null, finishedAt: null },
    ];
    const tr = find(timeline({ ...full(), builds: { "build-tl": b } }), "delivery/BUILD_APPLICATION/exec/pr/tr:build-image")!;
    expect(tr.children.map((s) => s.status)).toEqual(["FAILED", "RUNNING", "PENDING"]);
    expect(interval(tr.children[0], 0)).toEqual([T0 + 5000, T0 + 5000]);
  });
});
