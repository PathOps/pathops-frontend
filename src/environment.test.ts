import { describe, expect, it } from "vitest";
import type { DeploymentRef } from "./api/types";
import { deriveEnvironmentStatus, imageEnvironments } from "./environment";
import * as f from "./test/fixtures";

const A = "sha256:" + "a".repeat(64);
const B = "sha256:" + "b".repeat(64);
const dep = (over: Partial<DeploymentRef>): DeploymentRef => ({ ...f.deployment, ...over });
const ref = (digest: string) => `zot-test.example/apps/${f.appId}:aaaaaaaaaaaa@${digest}`;

describe("deriveEnvironmentStatus", () => {
  it("Not deployed without a Deployment", () => {
    expect(deriveEnvironmentStatus(null)).toEqual({ state: "NOT_DEPLOYED", since: null });
    expect(deriveEnvironmentStatus(undefined)).toEqual({ state: "NOT_DEPLOYED", since: null });
  });

  it("Deploying while the last Deployment is in progress, since it started", () => {
    expect(deriveEnvironmentStatus(dep({ status: "IN_PROGRESS", completedAt: null }))).toEqual({ state: "DEPLOYING", since: f.deployment.startedAt });
  });

  it("Unstable when the last Deployment failed, since it ended", () => {
    expect(deriveEnvironmentStatus(dep({ status: "FAILED" }))).toEqual({ state: "UNSTABLE", since: f.deployment.completedAt });
  });

  it("Healthy when the last Deployment succeeded, since it ended (validated, when it has a Validation)", () => {
    expect(deriveEnvironmentStatus(dep({}))).toEqual({ state: "HEALTHY", since: f.deployment.completedAt });
    expect(deriveEnvironmentStatus(dep({ validation: { status: "SUCCEEDED", number: 1 } }))).toEqual({
      state: "HEALTHY",
      since: f.deployment.completedAt,
    });
  });

  // Decision 0072: Validate is a step of the Deployment, whose status includes it.
  it("Validating while its Validation runs, since the reconciliation ended (the Validation starts then)", () => {
    const running = { status: "IN_PROGRESS", completedAt: null, reconcileStatus: "SUCCEEDED" };
    expect(deriveEnvironmentStatus(dep({ ...running, validation: { status: "RUNNING", number: 1 } }))).toEqual({
      state: "VALIDATING",
      since: f.deployment.reconciledAt,
    });
    expect(deriveEnvironmentStatus(dep({ ...running, validation: { status: "PENDING", number: 1 } })).state).toBe("VALIDATING");
    // Not reconciled yet: still deploying, its Validation pending.
    expect(
      deriveEnvironmentStatus(dep({ status: "IN_PROGRESS", completedAt: null, reconcileStatus: "RUNNING", validation: { status: "PENDING", number: null } })),
    ).toEqual({ state: "DEPLOYING", since: f.deployment.startedAt });
  });

  it("Unstable when its Validation failed, though Flux applied the commit (no rollback)", () => {
    const d = dep({ status: "FAILED", reconcileStatus: "SUCCEEDED", validation: { status: "FAILED", number: 1 } });
    expect(deriveEnvironmentStatus(d)).toEqual({ state: "UNSTABLE", since: f.deployment.completedAt });
    expect(d.reconciledImage).toBeTruthy();
  });

  it("Unstable when the last Deployment was cancelled, since it ended (during its Validation too: never Deploying)", () => {
    expect(deriveEnvironmentStatus(dep({ status: "CANCELLED" }))).toEqual({ state: "UNSTABLE", since: f.deployment.completedAt });
    const d = dep({ status: "CANCELLED", reconcileStatus: "SUCCEEDED", validation: { status: "CANCELLED", number: 1 } });
    expect(deriveEnvironmentStatus(d)).toEqual({ state: "UNSTABLE", since: f.deployment.completedAt });
  });

  it("a deployment the environment does not know as terminal is still deploying", () => {
    expect(deriveEnvironmentStatus(dep({ status: "PENDING", completedAt: null })).state).toBe("DEPLOYING");
  });
});

describe("imageEnvironments", () => {
  // The digest is the reconciled image's (Decision 0071), never the Build's.
  const a = dep({ id: "dep-1", reconciledImage: ref(A) });
  const b = dep({ id: "dep-2", number: 2, reconciledImage: ref(B) });

  it("— (none) for an image no environment runs now", () => {
    expect(imageEnvironments(A, {})).toEqual([]);
    expect(imageEnvironments(A, { PREFLIGHT: null, PRODUCTION: null })).toEqual([]);
  });

  it("Preflight, Production, or both for the same artifact (a promotion reuses it)", () => {
    expect(imageEnvironments(B, { PREFLIGHT: b })).toEqual(["PREFLIGHT"]);
    expect(imageEnvironments(B, { PRODUCTION: b })).toEqual(["PRODUCTION"]);
    expect(imageEnvironments(B, { PRODUCTION: b, PREFLIGHT: b })).toEqual(["PREFLIGHT", "PRODUCTION"]);
  });

  it("only the current Deployment counts, never history: #1 ran A, #2 runs B in Preflight", () => {
    const current = { PREFLIGHT: b };
    expect(imageEnvironments(A, current)).toEqual([]);
    expect(imageEnvironments(B, current)).toEqual(["PREFLIGHT"]);
    expect(a.reconciledImage).toContain(A);
  });

  it("is the reconciled image's digest, never the Build's: a reconciliation without a recorded image runs none", () => {
    const built = { repository: "r", revision: "t", digest: A, reference: "r:t", pinnedReference: `r@${A}` };
    expect(imageEnvironments(A, { PREFLIGHT: dep({ image: built, imageReference: ref(A), reconciledImage: ref(B) }) })).toEqual([]);
    expect(imageEnvironments(A, { PREFLIGHT: dep({ image: built, imageReference: ref(A), reconciledImage: undefined }) })).toEqual([]);
    // A reconciliation has no Build: its environment is its reconciled image's.
    expect(imageEnvironments(f.reconciliation.reconciledImage!.split("@")[1], { PREFLIGHT: f.reconciliation })).toEqual(["PREFLIGHT"]);
    expect(imageEnvironments(B, { PREFLIGHT: f.reconciliation })).toEqual([]);
  });
});
