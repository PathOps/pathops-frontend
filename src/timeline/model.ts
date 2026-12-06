import type { BuildDetail, DeliveryDetail, DeliveryStep, DeploymentStepDetail, FluxExecution, StepRecord, TaskRunRecord, TektonExecution } from "../api/types";
import { executorName } from "../components/execution";
import { stepTitle } from "../components/ui";
import { breakdown, type Breakdown, type Child, type Interval } from "./intervals";

// The Delivery Timeline's model: the Delivery's step tree as the Tenant CP
// returns it, walked as it is (no step type is special), each step with
// its Execution and what the engine reported under it: PipelineRun,
// TaskRuns, Tekton Steps. Every interval is a recorded timestamp pair; a
// node without one has no interval. A node only runs on to now while the
// Delivery runs.

export type Kind = "DELIVERY" | "STEP" | "EXECUTION" | "PIPELINE_RUN" | "TASK_RUN" | "TEKTON_STEP";

export const kindName: Record<Kind, string> = {
  DELIVERY: "Delivery",
  STEP: "Step",
  EXECUTION: "Execution",
  PIPELINE_RUN: "PipelineRun",
  TASK_RUN: "TaskRun",
  TEKTON_STEP: "Tekton Step",
};

export interface TNode {
  // id is stable across reloads: its place in the tree, by names.
  id: string;
  name: string;
  kind: Kind;
  status: string;
  // start and end as recorded (ms); end null while it runs or when it was
  // not recorded.
  start: number | null;
  end: number | null;
  // running: it runs now (the Delivery runs, it has not ended): its bar
  // runs on to now.
  running: boolean;
  // wholeSeconds: its engine reports whole seconds (Tekton).
  wholeSeconds: boolean;
  // color is its Delivery leaf step's (a palette index); null above them.
  color: number | null;
  // link is its existing detail page (a step's: its Build, Deployment or
  // the step's page; what is below a step is on that page).
  link?: { to: string; label: string };
  // notes are other recorded facts for its tooltip.
  notes: string[];
  children: TNode[];
  // childrenState: what is below it is still being read, or could not be.
  childrenState: "COMPLETE" | "LOADING" | "UNAVAILABLE";
}

// Sources are what the Timeline reads: the run and the details of its
// steps, as the Steps tab reads them (a Build by id, a Deployment's step by
// "<deploymentId>/<type>"). A detail missing is still loading, unless its
// key is in unavailable.
export interface Sources {
  appId: string;
  run: DeliveryDetail;
  builds: Record<string, BuildDetail>;
  steps: Record<string, DeploymentStepDetail>;
  unavailable: Set<string>;
}

const at = (s: string | null | undefined): number | null => (s ? Date.parse(s) : null);
const active = (status: string | undefined) => status === "RUNNING" || status === "PENDING";

// stepKey is the key of a Deployment's step detail in Sources.steps.
export const stepKey = (deploymentId: string, type: string) => `${deploymentId}/${type}`;

const byPosition = (xs: DeliveryStep[]) => [...xs].sort((a, b) => a.position - b.position);

// leaves are the Delivery's leaf steps (steps without steps of their own),
// in order: what the Delivery's own breakdown is over.
export function leaves(steps: DeliveryStep[]): DeliveryStep[] {
  return byPosition(steps).flatMap((s) => (s.steps && s.steps.length > 0 ? leaves(s.steps) : [s]));
}

// tektonStepStatus is a Tekton Step's state as a status.
function tektonStepStatus(s: StepRecord): string {
  if (s.state === "running") return "RUNNING";
  if (s.state === "waiting") return "PENDING";
  if (s.state === "terminated") {
    if (s.exitCode === 0) return "SUCCEEDED";
    return /cancel/i.test(s.reason ?? "") ? "CANCELLED" : "FAILED";
  }
  return s.state ? s.state.toUpperCase() : "UNKNOWN";
}

interface Ctx {
  live: boolean;
  color: number | null;
}

function tektonSteps(id: string, tr: TaskRunRecord, c: Ctx): TNode[] {
  return tr.steps.map((s) => {
    const status = tektonStepStatus(s);
    return {
      id: `${id}/step:${s.name}`,
      name: s.name,
      kind: "TEKTON_STEP",
      status,
      start: at(s.startedAt),
      end: at(s.finishedAt),
      running: c.live && active(status) && !s.finishedAt,
      wholeSeconds: true,
      color: c.color,
      notes: [s.exitCode !== null ? `Exit code ${s.exitCode}` : "", s.reason ? `Reason ${s.reason}` : ""].filter(Boolean),
      children: [],
      childrenState: "COMPLETE",
    };
  });
}

function taskRuns(id: string, x: TektonExecution, c: Ctx): TNode[] {
  return x.taskRuns.map((tr) => {
    const nid = `${id}/tr:${tr.pipelineTask}`;
    const status = tr.observedAt ? (tr.status ?? "UNKNOWN") : "NOT_OBSERVED";
    return {
      id: nid,
      name: tr.pipelineTask,
      kind: "TASK_RUN",
      status,
      start: at(tr.startedAt),
      end: at(tr.completedAt),
      running: c.live && active(tr.status) && !tr.completedAt,
      wholeSeconds: true,
      color: c.color,
      notes: [`TaskRun ${tr.name}`, tr.observedAt ? "" : "Named by its PipelineRun, never read"].filter(Boolean),
      children: tektonSteps(nid, tr, c),
      childrenState: "COMPLETE",
    };
  });
}

function execution(id: string, x: TektonExecution | FluxExecution, c: Ctx): TNode {
  const nid = `${id}/exec`;
  const base = { kind: "EXECUTION" as const, name: `Execution ${executorName(x.executor)}`, status: x.status, color: c.color, id: nid };
  if (x.executor === "TEKTON") {
    const t = x as TektonExecution;
    const pr: TNode = {
      id: `${nid}/pr`,
      name: `PipelineRun ${t.pipelineRun.name}`,
      kind: "PIPELINE_RUN",
      status: t.status,
      start: at(t.startedAt),
      end: at(t.completedAt),
      running: c.live && active(t.status) && !t.completedAt,
      wholeSeconds: true,
      color: c.color,
      notes: [`Namespace ${t.pipelineRun.namespace}`],
      children: taskRuns(`${nid}/pr`, t, c),
      childrenState: "COMPLETE",
    };
    return {
      ...base,
      // The Execution is PathOps': from when PathOps created it to when it
      // recorded its end; its PipelineRun is Tekton's own interval.
      start: at(t.createdAt),
      end: at(t.completedAt),
      running: c.live && active(t.status) && !t.completedAt,
      wholeSeconds: false,
      notes: [t.triggeredAt ? `Triggered ${t.triggeredAt}` : "", t.startedAt ? `PipelineRun started ${t.startedAt}` : ""].filter(Boolean),
      children: [pr],
      childrenState: "COMPLETE",
    };
  }
  const f = x as FluxExecution;
  return {
    ...base,
    start: at(f.startedAt),
    end: at(f.completedAt),
    running: c.live && active(f.status) && !f.completedAt,
    wholeSeconds: false,
    notes: [f.selectionRequestedAt ? `Selection requested ${f.selectionRequestedAt}` : "", "Flux reports no intervals below its Execution"].filter(Boolean),
    children: [],
    childrenState: "COMPLETE",
  };
}

// stepNode is one Delivery step and what is below it: its own steps, or
// its Execution from its Build's or its Deployment step's detail.
function stepNode(src: Sources, parentId: string, s: DeliveryStep, colors: Map<DeliveryStep, number>, deploymentId?: string): TNode {
  const id = `${parentId}/${s.type}`;
  const live = src.run.status === "RUNNING" || src.run.status === "PENDING";
  const color = colors.get(s) ?? null;
  const ui = `/applications/${src.appId}`;
  let link: TNode["link"];
  if (s.build) link = { to: `${ui}/builds/${s.build.id}`, label: `Build #${s.build.number}` };
  else if (s.deployment) link = { to: `${ui}/deployments/${s.deployment.id}`, label: `Deployment #${s.deployment.number}` };
  else if (deploymentId && s.startedAt) link = { to: `${ui}/deployments/${deploymentId}/steps/${s.type}`, label: "Details" };

  const node: TNode = {
    id,
    name: stepTitle(s.type),
    kind: "STEP",
    status: s.status,
    start: at(s.startedAt),
    end: at(s.completedAt),
    running: live && active(s.status) && !s.completedAt,
    wholeSeconds: false,
    color,
    link,
    notes: [],
    children: [],
    childrenState: "COMPLETE",
  };
  if (s.steps && s.steps.length > 0) {
    node.children = byPosition(s.steps).map((c) => stepNode(src, id, c, colors, s.deployment?.id));
    return node;
  }
  const ctx: Ctx = { live, color };
  if (s.build) {
    const b = src.builds[s.build.id];
    if (b?.execution) node.children = [execution(id, b.execution, ctx)];
    else if (!b) node.childrenState = src.unavailable.has(s.build.id) ? "UNAVAILABLE" : "LOADING";
  } else if (deploymentId && s.startedAt) {
    const key = stepKey(deploymentId, s.type);
    const d = src.steps[key];
    if (d?.execution) node.children = [execution(id, d.execution, ctx)];
    else if (!d) node.childrenState = src.unavailable.has(key) ? "UNAVAILABLE" : "LOADING";
  }
  return node;
}

// timeline is the Delivery as a tree of timed nodes.
export function timeline(src: Sources): TNode {
  const { run } = src;
  const colors = new Map(leaves(run.steps).map((s, i) => [s, i]));
  const live = run.status === "RUNNING" || run.status === "PENDING";
  return {
    id: "delivery",
    name: `Delivery #${run.number}`,
    kind: "DELIVERY",
    status: run.status,
    start: at(run.startedAt),
    end: at(run.completedAt),
    running: live && !run.completedAt,
    wholeSeconds: false,
    color: null,
    notes: [`Requested ${run.createdAt}`],
    children: byPosition(run.steps).map((s) => stepNode(src, "delivery", s, colors)),
    childrenState: "COMPLETE",
  };
}

// interval is a node's interval now: to now while it runs; null when its
// start or end was not recorded. An end reported before its start (Tekton:
// a Step's start is its entrypoint's, its end the runtime's) is an empty
// interval at its start.
export function interval(n: TNode, now: number): Interval | null {
  if (n.start === null) return null;
  const end = n.end ?? (n.running ? Math.max(now, n.start) : null);
  if (end === null) return null;
  return [n.start, Math.max(end, n.start)];
}

// ran: the node ran (or runs), so its time belongs somewhere: it has a
// recorded timestamp, or its status says it ran (a TaskRun never read
// ran too). A pending or skipped node, or one cancelled before it started,
// took none.
export function ran(n: TNode): boolean {
  return n.start !== null || n.end !== null || ["SUCCEEDED", "RUNNING", "NOT_OBSERVED"].includes(n.status);
}

// nodeBreakdown is a node's elapsed time split among its children: null
// when the node has no interval.
export function nodeBreakdown(n: TNode, now: number): Breakdown | null {
  const iv = interval(n, now);
  if (!iv) return null;
  return breakdown(iv, children(n.children, now));
}

function children(ns: TNode[], now: number): Child[] {
  const titled = ns.filter(ran);
  const dup = (name: string) => titled.filter((c) => c.name === name).length > 1;
  return titled.map((c, i) => ({ key: c.id, label: dup(c.name) ? `${c.name} (${i + 1})` : c.name, interval: interval(c, now) }));
}

// deliveryBreakdown is the Delivery's elapsed time split among its leaf
// steps (never a composite step and its children together, never an
// Execution's own nodes). A leaf named like another (two environments'
// Validate) is named with its parent.
export function deliveryBreakdown(root: TNode, now: number): Breakdown | null {
  const iv = interval(root, now);
  if (!iv) return null;
  const out: { node: TNode; parent: TNode }[] = [];
  const walk = (n: TNode) => n.children.filter((c) => c.kind === "STEP").forEach((c) => (c.children.some((g) => g.kind === "STEP") ? walk(c) : out.push({ node: c, parent: n })));
  walk(root);
  const timed = out.filter(({ node }) => ran(node));
  const dup = (name: string) => timed.filter(({ node }) => node.name === name).length > 1;
  return breakdown(
    iv,
    timed.map(({ node, parent }) => ({
      key: node.id,
      label: dup(node.name) ? `${node.name} (${parent.name})` : node.name,
      interval: interval(node, now),
    })),
  );
}

// find is the node with id under n.
export function find(n: TNode, id: string): TNode | null {
  if (n.id === id) return n;
  for (const c of n.children) {
    const f = find(c, id);
    if (f) return f;
  }
  return null;
}

// walk is every node under n, depth first, in order.
export function walk(n: TNode): TNode[] {
  return [n, ...n.children.flatMap(walk)];
}
