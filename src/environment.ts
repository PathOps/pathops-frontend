// An environment's state (Preflight now, Production later): whether it can be
// used and reviewed now. It is derived from the read model, never stored, and
// it is not a Deployment's status, though it follows the last one.
import type { DeploymentRef, Iso } from "./api/types";

export type EnvironmentState = "NOT_DEPLOYED" | "DEPLOYING" | "VALIDATING" | "HEALTHY" | "UNSTABLE";

// since is when the environment entered its state (null: never deployed).
export interface EnvironmentStatus {
  state: EnvironmentState;
  since: Iso | null;
}

// deriveEnvironmentStatus is the environment's state from its last Deployment
// (the newest, whatever its status), whose status already includes its
// Validation when it has one (Decision 0072: Validate is a step of the
// Deployment):
//
//   no Deployment                                  Not deployed
//   in progress, reconciled, its Validation runs   Validating  (since the reconciliation ended:
//                                                              the Validation starts then)
//   in progress otherwise                          Deploying   (since it started)
//   failed (its Validation's failure included,     Unstable    (since it ended)
//   even when Flux applied the commit), or
//   cancelled (what runs may be neither the last
//   success nor validated)
//   succeeded (validated, when it has a Validation) Healthy    (since it ended)
export function deriveEnvironmentStatus(last: DeploymentRef | null | undefined): EnvironmentStatus {
  if (!last) return { state: "NOT_DEPLOYED", since: null };
  if (last.status === "FAILED" || last.status === "CANCELLED") return { state: "UNSTABLE", since: last.completedAt ?? last.startedAt };
  if (last.status === "SUCCEEDED") return { state: "HEALTHY", since: last.completedAt };
  const v = last.validation?.status;
  if (v === "RUNNING" || (v === "PENDING" && last.reconcileStatus === "SUCCEEDED")) {
    return { state: "VALIDATING", since: last.reconciledAt ?? last.startedAt };
  }
  return { state: "DEPLOYING", since: last.startedAt };
}

// The environments in the order the UI names them.
export const ENVIRONMENTS = ["PREFLIGHT", "PRODUCTION"] as const;

// deploymentDigest is the digest of the image a Deployment's successful
// reconciliation declared (its reconciledImage, repository:tag@digest), ""
// when none was recorded or it has no digest. Never the Build's image: the
// image built and the image reconciled are different facts (Decision 0071).
export function deploymentDigest(d: DeploymentRef): string {
  const ref = d.reconciledImage ?? "";
  const at = ref.lastIndexOf("@");
  return at < 0 ? "" : ref.slice(at + 1);
}

// imageEnvironments are the environments whose current Deployment (its last
// successful reconciliation) declared this digest, in the UI's order. Only
// the current one counts, never history: an image an environment ran before
// is in none. A promotion reuses the artifact, so one digest may be in both.
export function imageEnvironments(digest: string, current: Partial<Record<string, DeploymentRef | null>>): string[] {
  return ENVIRONMENTS.filter((e) => {
    const d = current[e];
    return d != null && digest !== "" && deploymentDigest(d) === digest;
  });
}
