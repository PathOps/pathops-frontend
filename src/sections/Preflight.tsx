import type { EnvironmentSummary } from "../api/types";
import {
  Ago,
  Copy,
  DeploymentLink,
  ExternalLink,
  Fact,
  Facts,
  Head12,
  Revision,
  RunLink,
  Short,
  Status,
  ValidationResult,
  operationName,
} from "../components/ui";
import { deriveEnvironmentStatus } from "../environment";

// Preflight: how the environment is now, not how it was deployed (that is
// the Deployments, Images and Delivery tabs' and a Deployment's page).
//
//   Status            the environment's derived state (deriveEnvironmentStatus)
//   Last Deployment   its last Deployment, whatever its status: a delivery's
//                     Source commit or a reconciliation's GitOps commit
//   Last successfully reconciled image
//                     the image app that the GitOps commit of its last
//                     successful reconciliation declares (Decision 0071),
//                     deliver or reconcile preflight alike: recorded when that
//                     reconciliation succeeded, never the last image built,
//                     never an earlier reconciliation's when this one has
//                     none, and not an observation of the running Pods
//   Reconciled commit the GitOps commit of that reconciliation, its Delivery
//                     and when it ended
//   Validation        the last Deployment's Validation (Decision 0072): Passed,
//                     Failed, Running, Pending, Cancelled, "Not configured"
//                     without one; never a count. A failed one leaves the
//                     reconciled image above as it is: Flux applied it
//   Default Route     the default Route's Preflight hostname, a link to the
//                     deployed app (Decision 0067)
export function Preflight({ appId, env }: { appId: string; env: EnvironmentSummary }) {
  const status = deriveEnvironmentStatus(env.last);
  const last = env.last;
  const current = env.current;
  // A later Deployment that did not reconcile successfully (failed,
  // cancelled or still running): what runs may differ from the record.
  const later = last && current && last.id !== current.id ? last : null;
  return (
    <>
      <h2>Preflight</h2>
      <Facts label="Preflight environment">
        <Fact label="Status">
          <Status status={status.state} />
        </Fact>
        <Fact label="Last Deployment">
          {last ? (
            <>
              <DeploymentLink appId={appId} id={last.id} number={last.number} /> {operationName(last.trigger)}{" "}
              <Revision trigger={last.trigger} source={last.sourceRevision} head12={last.head12} gitops={last.targetRevision} />{" "}
              <Status status={last.status} />
            </>
          ) : (
            <span className="muted">—</span>
          )}
        </Fact>
        <Fact label="Last successfully reconciled image">
          {current?.reconciledImage ? (
            <Copy text={current.reconciledImage}>
              <Short text={current.reconciledImage} />
            </Copy>
          ) : (
            <span className="muted">{current ? "Not available" : "—"}</span>
          )}
        </Fact>
        <Fact label="Reconciled commit">
          {current?.targetRevision ? (
            <>
              <span className="muted">GitOps </span>
              <Head12 revision={current.targetRevision} />
              {" — Delivery "}
              <RunLink appId={appId} id={current.deliveryRunId} number={current.deliveryNumber} /> {operationName(current.trigger)}
            </>
          ) : (
            <span className="muted">—</span>
          )}
        </Fact>
        <Fact label="Last reconciled">
          <Ago at={current?.reconciledAt} relative />
        </Fact>
        <Fact label="Validation">
          {last?.validation ? (
            <>
              <ValidationResult validation={last.validation} /> — Deployment{" "}
              <DeploymentLink appId={appId} id={last.id} number={last.number} />
            </>
          ) : (
            <span className="muted">{last ? "Not configured" : "—"}</span>
          )}
        </Fact>
        {env.route && (
          <Fact label="Default Route">
            <ExternalLink href={env.route.url}>{env.route.hostname}</ExternalLink>
          </Fact>
        )}
      </Facts>
      <p className="muted">
        The reconciled image is the image <code>app</code> that the reconciled GitOps commit declares (its kustomization.yaml), recorded when
        Flux reconciled it successfully; it is not read from the running Pods.
        {later && (
          <>
            {" "}
            Deployment #{later.number} did not reconcile successfully ({later.status.toLowerCase()}): what runs now may differ.
          </>
        )}
        {last && !later && last.validation?.status === "FAILED" && (
          <> Its Validation failed: Flux applied the commit all the same (nothing is rolled back).</>
        )}
      </p>
    </>
  );
}
