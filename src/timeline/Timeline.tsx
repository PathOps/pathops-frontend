import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { BuildDetail, DeliveryDetail, DeploymentStepDetail } from "../api/types";
import { running, useResource } from "../api/useResource";
import { Status, humanize } from "../components/ui";
import { resource } from "../live/topics";
import { appPath } from "../pages/BuildPage";
import { offset, percent, span, ticks, type Breakdown as BreakdownData } from "./intervals";
import { deliveryBreakdown, find, interval, kindName, nodeBreakdown, stepKey, timeline, walk, type TNode } from "./model";

// The Delivery's Timeline (its tab): a waterfall of the Delivery, its
// steps and what each engine reported below them, on one time axis; the
// Delivery's Duration Breakdown over its leaf steps; and a selected node's
// own breakdown over its children. It reads what the Steps tab reads (the
// run, each Build, each Deployment step), live the same way.

// BuildSource reads a Build as the Steps tab does: live with its
// invalidations, again every few seconds while it runs.
function BuildSource({ appId, id, onData }: { appId: string; id: string; onData: (key: string, d: BuildDetail | null) => void }) {
  const r = useResource<BuildDetail>(appPath(appId, `/builds/${encodeURIComponent(id)}`), {
    live: resource("BUILD_CHANGED", id),
    pollWhile: (d) => running(d.status),
  });
  useEffect(() => {
    if (r.data) onData(id, r.data);
    else if (r.error) onData(id, null);
  }, [r.data, r.error, id, onData]);
  return null;
}

// StepSource reads a Deployment's step as the Steps tab does: live with
// the run, again every few seconds while it runs.
function StepSource({
  appId,
  runId,
  deploymentId,
  type,
  onData,
}: {
  appId: string;
  runId: string;
  deploymentId: string;
  type: string;
  onData: (key: string, d: DeploymentStepDetail | null) => void;
}) {
  const r = useResource<DeploymentStepDetail>(appPath(appId, `/deployments/${encodeURIComponent(deploymentId)}/steps/${encodeURIComponent(type)}`), {
    live: resource("DELIVERY_CHANGED", runId),
    pollWhile: (d) => running(d.status),
  });
  const key = stepKey(deploymentId, type);
  useEffect(() => {
    if (r.data) onData(key, r.data);
    else if (r.error) onData(key, null);
  }, [r.data, r.error, key, onData]);
  return null;
}

// useNow is the time, every second while live.
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  return now;
}

const statusKind = (status: string, running: boolean): string => {
  if (running) return "running";
  if (status === "SUCCEEDED") return "ok";
  if (status === "FAILED") return "failed";
  if (status === "CANCELLED") return "cancelled";
  return "other";
};
const statusMark: Record<string, string> = { failed: "✕", cancelled: "⊘", running: "…" };

// tooltip is a node's recorded facts, one per line.
function tooltip(n: TNode, now: number): string {
  const iv = interval(n, now);
  return [
    `${n.name} (${kindName[n.kind]})`,
    `Status: ${humanize(n.status)}`,
    `Start: ${n.start !== null ? new Date(n.start).toISOString() : "not recorded"}`,
    `End: ${n.end !== null ? new Date(n.end).toISOString() : n.running ? "running" : "not recorded"}`,
    `Duration: ${iv ? span(iv[1] - iv[0], n.wholeSeconds) : "—"}`,
    ...n.notes,
    ...(n.wholeSeconds ? ["Tekton reports whole seconds"] : []),
  ].join("\n");
}

// Bar is a node's interval on the axis [d0, d0 + range]: its status in its
// mark and pattern too, never only its color. No interval: what is known.
function Bar({ n, d0, range, now }: { n: TNode; d0: number; range: number; now: number }) {
  const iv = interval(n, now);
  const pos = (t: number) => ((t - d0) / range) * 100;
  if (!iv) {
    const text = n.start !== null ? "end not recorded" : ["PENDING", "SKIPPED"].includes(n.status) ? humanize(n.status) : "interval not available";
    return (
      <>
        {n.start !== null && <span className="tl-start" style={{ left: `${pos(n.start)}%` }} title={tooltip(n, now)} />}
        <span className="tl-none muted" style={n.start !== null ? { left: `calc(${pos(n.start)}% + 8px)` } : undefined}>
          {text}
        </span>
      </>
    );
  }
  const kind = statusKind(n.status, n.running);
  const left = pos(iv[0]);
  const width = pos(iv[1]) - left;
  return (
    <>
      <span
        className={`tl-bar tl-${kind} ${n.color === null ? "tl-neutral" : `tl-c${n.color % 8}`}`}
        style={{ left: `${left}%`, width: `max(${width}%, 2px)` }}
        title={tooltip(n, now)}
        data-testid={`bar-${n.id}`}
      />
      {statusMark[kind] && (
        <span className={`tl-mark tl-mark-${kind}`} style={{ left: `calc(${left + width}% + 3px)` }} aria-hidden="true">
          {statusMark[kind]}
        </span>
      )}
    </>
  );
}

interface Expansion {
  open: (n: TNode, depth: number) => boolean;
  toggle: (n: TNode, depth: number) => void;
}

function Row({
  n,
  depth,
  d0,
  range,
  now,
  exp,
  selected,
  onSelect,
}: {
  n: TNode;
  depth: number;
  d0: number;
  range: number;
  now: number;
  exp: Expansion;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const kids = n.children.length > 0;
  const isOpen = kids && exp.open(n, depth);
  const iv = interval(n, now);
  return (
    <li role="treeitem" aria-label={n.name} aria-level={depth + 1} aria-expanded={kids ? isOpen : undefined} aria-selected={selected === n.id}>
      <div className={`tl-row${selected === n.id ? " tl-selected" : ""}`}>
        <div className="tl-name" style={{ paddingLeft: `${depth * 14}px` }}>
          {kids ? (
            <button type="button" className="tree-toggle tl-toggle" aria-label={`${isOpen ? "Collapse" : "Expand"} ${n.name}`} onClick={() => exp.toggle(n, depth)}>
              {isOpen ? "[-]" : "[+]"}
            </button>
          ) : (
            <span className="tree-toggle tl-toggle" aria-hidden="true" />
          )}
          <button type="button" className="tl-select" aria-pressed={selected === n.id} onClick={() => onSelect(n.id)} title={tooltip(n, now)}>
            {n.name}
          </button>
          {n.link && (
            <Link className="tl-link" to={n.link.to}>
              {n.link.label}
            </Link>
          )}
          {n.childrenState === "LOADING" && <small className="muted"> reading…</small>}
          {n.childrenState === "UNAVAILABLE" && <small className="muted"> Execution not available</small>}
        </div>
        <div className="tl-status">
          <Status status={n.status} label={n.status === "NOT_OBSERVED" ? "Not observed" : undefined} />{" "}
          <span className="tl-dur">{iv ? span(iv[1] - iv[0], n.wholeSeconds) : "—"}</span>
        </div>
        <div className="tl-track">
          <Bar n={n} d0={d0} range={range} now={now} />
        </div>
      </div>
      {isOpen && (
        <ul role="group">
          {n.children.map((c) => (
            <Row key={c.id} n={c} depth={depth + 1} d0={d0} range={range} now={now} exp={exp} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

// Waterfall is the tree on one axis: from the earliest recorded start to
// the latest end (now, while the Delivery runs).
function Waterfall({ root, now, exp, selected, onSelect }: { root: TNode; now: number; exp: Expansion; selected: string | null; onSelect: (id: string) => void }) {
  const ivs = walk(root).flatMap((n) => {
    const iv = interval(n, now);
    return iv ? [iv] : n.start !== null ? [[n.start, n.start] as const] : [];
  });
  const d0 = ivs.length ? Math.min(...ivs.map((x) => x[0])) : now;
  const d1 = ivs.length ? Math.max(...ivs.map((x) => x[1])) : now;
  const range = Math.max(d1 - d0, 1000);
  return (
    <div className="scroll">
      <div className="tl">
        <div className="tl-row tl-axis" aria-hidden="true">
          <div className="tl-name" />
          <div className="tl-status" />
          <div className="tl-track">
            {ticks(range).map((t) => (
              <span key={t} className="tl-tick" style={{ left: `${(t / range) * 100}%` }}>
                {offset(t)}
              </span>
            ))}
          </div>
        </div>
        <ul className="tl-tree" role="tree" aria-label="Delivery timeline">
          <Row n={root} depth={0} d0={d0} range={range} now={now} exp={exp} selected={selected} onSelect={onSelect} />
        </ul>
      </div>
    </div>
  );
}

// partClass is a Part's fill: a child's color (colors[key]), or a pattern
// for time no single child took.
function partClass(kind: string, color: number | null | undefined): string {
  if (kind === "CONCURRENT") return "tl-concurrent";
  if (kind === "UNATTRIBUTED") return "tl-unattributed";
  if (kind === "UNKNOWN") return "tl-unknown";
  return color === null || color === undefined ? "tl-neutral" : `tl-c${color % 8}`;
}

// Breakdown is a stacked bar of how a node's elapsed time was spent and
// the same as a table; the Delivery's and a selected node's alike.
export function Breakdown({ title, b, colors, wholeSeconds = false, running: live = false }: { title: string; b: BreakdownData; colors: Record<string, number | null>; wholeSeconds?: boolean; running?: boolean }) {
  const d = (ms: number) => span(ms, wholeSeconds);
  const unattributed = b.parts.filter((p) => p.kind === "UNATTRIBUTED" || p.kind === "UNKNOWN").reduce((n, p) => n + p.ms, 0);
  const concurrent = b.parts.filter((p) => p.kind === "CONCURRENT").reduce((n, p) => n + p.ms, 0);
  return (
    <section className="tl-breakdown" aria-label={title}>
      <h3>
        {title} <small className="muted">({d(b.elapsed)}{live ? " so far" : ""})</small>
        {b.partial && <small className="tl-partial"> Partial</small>}
      </h3>
      <div className="tl-stack" role="img" aria-label={b.parts.map((p) => `${p.label} ${d(p.ms)}`).join(", ")}>
        {b.parts
          .filter((p) => p.ms > 0)
          .map((p) => (
            <span
              key={p.key}
              className={`tl-part ${partClass(p.kind, colors[p.members[0]])}`}
              style={{ flexGrow: p.ms, flexBasis: 0 }}
              title={`${p.label}: ${d(p.ms)} (${percent(p.ms, b.elapsed)})`}
            />
          ))}
      </div>
      <table aria-label={`${title} parts`} className="tl-parts">
        <thead>
          <tr>
            <th>Part</th>
            <th>Duration</th>
            <th>Share</th>
          </tr>
        </thead>
        <tbody>
          {b.parts.map((p) => (
            <tr key={p.key}>
              <td>
                <span className={`tl-swatch ${partClass(p.kind, colors[p.members[0]])}`} aria-hidden="true" /> {p.label}
              </td>
              <td>{d(p.ms)}</td>
              <td>{percent(p.ms, b.elapsed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="tl-facts">
        <dt>Elapsed</dt>
        <dd>{d(b.elapsed)}</dd>
        <dt>Children covered</dt>
        <dd>{d(b.covered)}</dd>
        <dt>{b.partial ? "Not attributable" : "Unattributed"}</dt>
        <dd>{d(unattributed)}</dd>
        <dt>Concurrent</dt>
        <dd>{d(concurrent)}</dd>
        <dt>Combined duration</dt>
        <dd>{d(b.combined)}</dd>
      </dl>
      {b.partial && <p className="muted">Partial: {b.missing.join(", ")} ran without a recorded start or end; their time is not attributed.</p>}
      {b.outside > 0 && <p className="muted">{d(b.outside)} of its children&apos;s time is recorded outside its interval (the engines&apos; clocks and precision differ) and is not counted.</p>}
    </section>
  );
}

// Selected is the selected node's breakdown over its children.
function Selected({ n, now, colors }: { n: TNode; now: number; colors: Record<string, number | null> }) {
  const b = nodeBreakdown(n, now);
  const title = `Breakdown of ${n.name}`;
  if (!b)
    return (
      <section className="tl-breakdown" aria-label={title}>
        <h3>{title}</h3>
        <p className="muted">No interval recorded: nothing to break down.</p>
      </section>
    );
  if (n.children.length === 0)
    return (
      <section className="tl-breakdown" aria-label={title}>
        <h3>{title}</h3>
        <p>
          {span(b.elapsed, n.wholeSeconds)}, all its own: {n.childrenState === "LOADING" ? "what is below it is still being read." : "PathOps records nothing below it."}
        </p>
      </section>
    );
  // A node's children share its color (one leaf step's): each gets its own.
  const own = new Set(n.children.map((c) => c.color));
  const local = own.size === n.children.length ? colors : Object.fromEntries(n.children.map((c, i) => [c.id, i]));
  return <Breakdown title={title} b={b} colors={local} wholeSeconds={n.wholeSeconds} running={n.running} />;
}

// reads are the details the Timeline reads, as the Steps tab does: each
// step's Build, and each started step of a Deployment.
function reads(steps: DeliveryDetail["steps"], deploymentId?: string): { buildId?: string; deploymentId?: string; type?: string }[] {
  return steps.flatMap((s) => [
    ...(s.build ? [{ buildId: s.build.id }] : !s.steps?.length && deploymentId && s.startedAt ? [{ deploymentId, type: s.type }] : []),
    ...(s.steps ? reads(s.steps, s.deployment?.id) : []),
  ]);
}

// DeliveryTimeline is the Timeline tab: it reads each Build and Deployment
// step of the run and draws the tree they make.
export function DeliveryTimeline({ appId, run }: { appId: string; run: DeliveryDetail }) {
  const [builds, setBuilds] = useState<Record<string, BuildDetail>>({});
  const [steps, setSteps] = useState<Record<string, DeploymentStepDetail>>({});
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const onBuild = useCallback((key: string, d: BuildDetail | null) => {
    if (d) setBuilds((m) => ({ ...m, [key]: d }));
    else setUnavailable((u) => new Set(u).add(key));
  }, []);
  const onStep = useCallback((key: string, d: DeploymentStepDetail | null) => {
    if (d) setSteps((m) => ({ ...m, [key]: d }));
    else setUnavailable((u) => new Set(u).add(key));
  }, []);
  const live = running(run.status);
  const now = useNow(live);
  const root = useMemo(() => timeline({ appId, run, builds, steps, unavailable }), [appId, run, builds, steps, unavailable]);

  // Open: what a person chose; else all (Expand all), none (Collapse
  // all: the Delivery and its steps) or the default (the Delivery, its
  // steps and a Deployment's steps).
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [mode, setMode] = useState<"DEFAULT" | "ALL" | "NONE">("DEFAULT");
  const exp: Expansion = {
    open: (n, depth) => chosen[n.id] ?? (mode === "ALL" ? true : mode === "NONE" ? depth === 0 : n.kind === "DELIVERY" || (n.kind === "STEP" && n.children.some((c) => c.kind === "STEP"))),
    toggle: (n, depth) => setChosen((c) => ({ ...c, [n.id]: !exp.open(n, depth) })),
  };
  const [selected, setSelected] = useState<string | null>(null);
  const sel = selected ? find(root, selected) : null;

  const colors = Object.fromEntries(walk(root).map((n) => [n.id, n.color]));
  const general = deliveryBreakdown(root, now);

  return (
    <section aria-label="Timeline">
      {reads(run.steps).map((r) =>
        r.buildId ? (
          <BuildSource key={`b:${r.buildId}`} appId={appId} id={r.buildId} onData={onBuild} />
        ) : (
          <StepSource key={`s:${r.deploymentId}/${r.type}`} appId={appId} runId={run.id} deploymentId={r.deploymentId!} type={r.type!} onData={onStep} />
        ),
      )}
      <div className="tl-actions">
        <button
          type="button"
          onClick={() => {
            setChosen({});
            setMode("ALL");
          }}
        >
          Expand all
        </button>
        <button
          type="button"
          onClick={() => {
            setChosen({});
            setMode("NONE");
          }}
        >
          Collapse all
        </button>
        <small className="muted">Select a row to break down its time. Tekton reports whole seconds.</small>
      </div>
      <Waterfall root={root} now={now} exp={exp} selected={selected} onSelect={(id) => setSelected(selected === id ? null : id)} />
      {general ? (
        <Breakdown title="Duration breakdown" b={general} colors={colors} running={root.running} />
      ) : (
        <p className="muted">Duration breakdown: the Delivery has not started.</p>
      )}
      {sel && <Selected n={sel} now={now} colors={colors} />}
    </section>
  );
}
