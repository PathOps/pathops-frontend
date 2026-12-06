import type { BuildDetail, DeliveryDetail, DeploymentStepDetail, StepRecord, TaskRunRecord, TektonExecution } from "../api/types";
import { appId, okRev } from "./fixtures";

// A Delivery as testing records one (manual-v #5): Build Application, then
// Deploy Preflight's Update GitOps, Reconcile and a Validate whose two
// Tasks run in parallel. Times are seconds from T0; PathOps' to the
// millisecond, Tekton's whole seconds.

export const T0 = Date.parse("2026-12-05T10:00:00Z");
export const at = (s: number) => new Date(T0 + Math.round(s * 1000)).toISOString();

const tStep = (name: string, from: number, to: number, exitCode = 0): StepRecord => ({
  name,
  state: "terminated",
  reason: exitCode ? "Error" : "Completed",
  exitCode,
  startedAt: at(from),
  finishedAt: at(to),
});

const tTaskRun = (pr: string, task: string, status: string, from: number, to: number | null, steps: StepRecord[]): TaskRunRecord => ({
  name: `${pr}-${task}`,
  pipelineTask: task,
  task,
  status,
  startedAt: at(from),
  completedAt: to === null ? null : at(to),
  observedAt: at(to ?? from),
  results: [],
  refSource: null,
  steps,
});

const tExec = (name: string, ns: string, status: string, created: number, from: number, to: number | null, taskRuns: TaskRunRecord[]): TektonExecution => ({
  executor: "TEKTON",
  status,
  createdAt: at(created),
  startedAt: at(from),
  completedAt: to === null ? null : at(to),
  observedAt: at(to ?? from),
  pipelineRun: { namespace: ns, name },
  triggeredAt: at(created + 0.085),
  results: [],
  refSource: null,
  taskRuns,
});

const step = (position: number, type: string, status: string, from: number | null, to: number | null, extra: Partial<DeliveryDetail["steps"][0]> = {}) => ({
  position,
  type,
  status,
  startedAt: from === null ? null : at(from),
  completedAt: to === null ? null : at(to),
  durationSeconds: from !== null && to !== null ? to - from : null,
  failure: null,
  execution: null,
  ...extra,
});

export const tlRun: DeliveryDetail = {
  id: "run-tl",
  number: 5,
  trigger: "MANUAL_DELIVER",
  requestedBy: { subject: "alice-sub", name: "Alice" },
  activeStep: null,
  cancellation: null,
  sourceRevision: okRev,
  head12: okRev.slice(0, 12),
  status: "SUCCEEDED",
  createdAt: at(-0.2),
  startedAt: at(0),
  completedAt: at(69.2),
  durationSeconds: 69.2,
  failure: null,
  build: { id: "build-tl", number: 5, status: "SUCCEEDED", image: null },
  applicationId: appId,
  triggerId: "t",
  sourceRepository: "alice/manual-v",
  sourceRef: "refs/heads/main",
  steps: [
    step(1, "BUILD_APPLICATION", "SUCCEEDED", 0, 19.2, { build: { id: "build-tl", number: 5, status: "SUCCEEDED", image: null } }),
    step(2, "DEPLOY_PREFLIGHT", "SUCCEEDED", 24.3, 69.2, {
      deployment: { id: "dep-tl", number: 4, environment: "PREFLIGHT", status: "SUCCEEDED" },
      steps: [
        step(1, "UPDATE_GITOPS", "SUCCEEDED", 24.3, 34.4),
        step(2, "RECONCILE", "SUCCEEDED", 34.4, 49.4),
        step(3, "VALIDATE", "SUCCEEDED", 49.4, 69.2),
      ],
    }),
  ],
};

export const tlBuild: BuildDetail = {
  id: "build-tl",
  number: 5,
  applicationId: appId,
  deliveryRunId: "run-tl",
  deliveryNumber: 5,
  sourceRevision: okRev,
  head12: okRev.slice(0, 12),
  status: "SUCCEEDED",
  startedAt: at(0),
  completedAt: at(19.2),
  durationSeconds: 19.2,
  failure: null,
  image: null,
  execution: tExec("build-tl", "manual-v-build", "SUCCEEDED", 0.07, 0, 14, [
    tTaskRun("build-tl", "build-image", "SUCCEEDED", 1, 14, [tStep("checkout", 7, 7), tStep("build", 7, 12), tStep("push", 12, 13)]),
  ]),
};

const detail = (type: string, position: number, from: number, to: number, execution: DeploymentStepDetail["execution"]): DeploymentStepDetail => ({
  position,
  type,
  status: "SUCCEEDED",
  startedAt: at(from),
  completedAt: at(to),
  durationSeconds: to - from,
  failure: null,
  deploymentId: "dep-tl",
  deploymentNumber: 4,
  execution,
});

export const tlUpdate = detail(
  "UPDATE_GITOPS",
  1,
  24.3,
  34.4,
  tExec("update-tl", "manual-v-preflight-update", "SUCCEEDED", 24.4, 25, 34, [
    tTaskRun("update-tl", "update-preflight-gitops", "SUCCEEDED", 25, 34, [tStep("update", 27, 33)]),
  ]),
);

export const tlReconcile = detail("RECONCILE", 2, 34.4, 49.4, {
  executor: "FLUX",
  status: "SUCCEEDED",
  startedAt: at(34.5),
  completedAt: at(49.3),
  observedAt: at(49.3),
  namespace: "manual-v-preflight-deploy",
  selectionRequestedAt: at(34.6),
  gitRepository: null,
  kustomization: null,
});

export const tlValidate = detail(
  "VALIDATE",
  3,
  49.4,
  69.2,
  tExec("validate-tl", "manual-v-preflight-validation", "SUCCEEDED", 49.5, 50, 66, [
    tTaskRun("validate-tl", "acceptance-tests", "SUCCEEDED", 51, 66, [tStep("checkout", 52, 53), tStep("test", 53, 66)]),
    tTaskRun("validate-tl", "curl-check", "SUCCEEDED", 52, 59, [tStep("check", 54, 59)]),
  ]),
);

export const tlTable = (app: string): Record<string, unknown> => ({
  [`${app}/deliveries/run-tl`]: tlRun,
  [`${app}/builds/build-tl`]: tlBuild,
  [`${app}/deployments/dep-tl/steps/UPDATE_GITOPS`]: tlUpdate,
  [`${app}/deployments/dep-tl/steps/RECONCILE`]: tlReconcile,
  [`${app}/deployments/dep-tl/steps/VALIDATE`]: tlValidate,
});
