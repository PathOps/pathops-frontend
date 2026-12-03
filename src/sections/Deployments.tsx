import type { DeploymentRef, Paged } from "../api/types";
import { useResource, type Resource } from "../api/useResource";
import {
  DeploymentLink,
  Duration,
  EnvironmentLabel,
  Head12,
  Loaded,
  Pager,
  RunLink,
  Status,
  StepStatus,
  Time,
  ValidationResult,
  operationName,
  usePageCursor,
  withCursor,
} from "../components/ui";
import { applicationList } from "../live/topics";

// Deployments: 10 per page, newest first, every environment (Decision 0064
// §12). Live like Builds: a Deployment's change is its delivery run's
// (DELIVERY_CHANGED); the newest page also shows new ones, an older page only
// its own rows' changes. # links the Deployment's page. Status is the
// Deployment's own (In progress, Succeeded, Failed), never its environment's;
// Update GitOps, Reconcile and Validation are its steps' (Decision 0072: a
// Validation can fail after a successful Reconcile).
export function Deployments({ appId }: { appId: string }) {
  const cursor = usePageCursor();
  const r: Resource<Paged & { deployments: DeploymentRef[] }> = useResource(
    withCursor(`/api/v1/applications/${appId}/deployments`, cursor),
    {
      live: (e) =>
        applicationList("DELIVERY_CHANGED", appId, !r.data?.previousCursor, r.data?.deployments.map((x) => x.deliveryRunId) ?? [])(e),
    },
  );
  return (
    <>
      <h2>Deployments</h2>
      <p className="muted">
        Each deployment has Flux reconcile one GitOps commit in one environment: a delivery&apos;s, after its build and GitOps update, or a
        reconcile preflight&apos;s, as the GitOps repository holds it.
      </p>
      <Loaded resource={r} empty={(d) => d.deployments.length === 0}>
        {(d) => (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Operation</th>
                  <th>GitOps commit</th>
                  <th>Environment</th>
                  <th>Status</th>
                  <th>Update GitOps</th>
                  <th>Reconcile</th>
                  <th>Validation</th>
                  <th>Started</th>
                  <th>Duration</th>
                  <th>Delivery</th>
                </tr>
              </thead>
              <tbody>
                {d.deployments.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <DeploymentLink appId={appId} id={x.id} number={x.number} />
                    </td>
                    <td>{operationName(x.trigger)}</td>
                    <td>{x.targetRevision ? <Head12 revision={x.targetRevision} /> : <span className="muted">—</span>}</td>
                    <td>
                      <EnvironmentLabel environment={x.environment} />
                    </td>
                    <td>
                      <Status status={x.status} />
                    </td>
                    <td>
                      <StepStatus status={x.updateGitopsStatus} />
                    </td>
                    <td>
                      <StepStatus status={x.reconcileStatus} />
                    </td>
                    <td>
                      <ValidationResult validation={x.validation} />
                    </td>
                    <td>
                      <Time at={x.startedAt} />
                    </td>
                    <td>
                      <Duration seconds={x.durationSeconds} />
                    </td>
                    <td>
                      <RunLink appId={appId} id={x.deliveryRunId} number={x.deliveryNumber} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager label="Deployment pages" newer={d.previousCursor} older={d.nextCursor} />
          </div>
        )}
      </Loaded>
    </>
  );
}
