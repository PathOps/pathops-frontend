import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DeliveryDetail } from "../api/types";
import * as f from "../test/fixtures";
import { fakeApi, renderAt } from "../test/render";
import { at, tlBuild, tlRun, tlTable } from "../test/timeline";

const app = `/api/v1/applications/${f.appId}`;
const page = (q = "?tab=timeline") => `/applications/${f.appId}/deliveries/run-tl${q}`;
const rows = (t: HTMLElement) => within(t).getAllByRole("treeitem").map((r) => r.getAttribute("aria-label"));
const timeline = () => screen.findByRole("tree", { name: "Delivery timeline" });
const parts = (name: string) =>
  within(screen.getByRole("table", { name: `${name} parts` }))
    .getAllByRole("row")
    .slice(1)
    .map((r) => Array.from(r.querySelectorAll("td")).map((c) => c.textContent!.trim()));

describe("Delivery tabs", () => {
  it("Steps by default; Timeline by its tab, in the URL; back to Steps", async () => {
    renderAt(page(""), fakeApi(tlTable(app)));
    const tabs = await screen.findByRole("navigation", { name: "Delivery views" });
    expect(within(tabs).getByRole("link", { name: "Steps" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("tree", { name: "Delivery tree" })).toBeInTheDocument();
    await userEvent.click(within(tabs).getByRole("link", { name: "Timeline" }));
    expect(await timeline()).toBeInTheDocument();
    expect(within(tabs).getByRole("link", { name: "Timeline" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("tree", { name: "Delivery tree" })).not.toBeInTheDocument();
    await userEvent.click(within(tabs).getByRole("link", { name: "Steps" }));
    expect(await screen.findByRole("tree", { name: "Delivery tree" })).toBeInTheDocument();
  });
});

describe("Delivery Timeline", () => {
  it("starts with the Delivery, its steps and Deploy Preflight's; Build and Deployment as links", async () => {
    renderAt(page(), fakeApi(tlTable(app)));
    const t = await timeline();
    await waitFor(() => expect(within(t).queryByText("reading…")).not.toBeInTheDocument());
    expect(rows(t)).toEqual(["Delivery #5", "Build Application", "Deploy Preflight", "Update GitOps", "Reconcile", "Validate"]);
    expect(within(t).getByRole("link", { name: "Build #5" })).toHaveAttribute("href", `/applications/${f.appId}/builds/build-tl`);
    expect(within(t).getByRole("link", { name: "Deployment #4" })).toHaveAttribute("href", `/applications/${f.appId}/deployments/dep-tl`);
    expect(within(t).getAllByRole("link", { name: "Details" })[2]).toHaveAttribute("href", `/applications/${f.appId}/deployments/dep-tl/steps/VALIDATE`);
  });

  it("Expand all reaches the Tekton Steps; Collapse all leaves the Delivery's steps; a node toggles on its own", async () => {
    renderAt(page(), fakeApi(tlTable(app)));
    const t = await timeline();
    await waitFor(() => expect(within(t).queryByText("reading…")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(rows(t)).toEqual([
      "Delivery #5",
      "Build Application",
      "Execution Tekton",
      "PipelineRun build-tl",
      "build-image",
      "checkout",
      "build",
      "push",
      "Deploy Preflight",
      "Update GitOps",
      "Execution Tekton",
      "PipelineRun update-tl",
      "update-preflight-gitops",
      "update",
      "Reconcile",
      "Execution Flux",
      "Validate",
      "Execution Tekton",
      "PipelineRun validate-tl",
      "acceptance-tests",
      "checkout",
      "test",
      "curl-check",
      "check",
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(rows(t)).toEqual(["Delivery #5", "Build Application", "Deploy Preflight"]);
    await userEvent.click(within(t).getByRole("button", { name: "Expand Build Application" }));
    expect(rows(t)).toEqual(["Delivery #5", "Build Application", "Execution Tekton", "Deploy Preflight"]);
  });

  it("each bar is its recorded interval on one axis; its tooltip the recorded facts", async () => {
    renderAt(page(), fakeApi(tlTable(app)));
    await timeline();
    const bar = await screen.findByTestId("bar-delivery/DEPLOY_PREFLIGHT/VALIDATE");
    // 49.4 s to 69.2 s of 69.2 s.
    expect(parseFloat(bar.style.left)).toBeCloseTo(71.387, 2);
    expect(bar.style.width).toMatch(/^max\(28\.61/);
    expect(bar.getAttribute("title")).toContain(`Start: ${at(49.4)}`);
    expect(bar.getAttribute("title")).toContain("Duration: 19.8s");
    expect(screen.getByTestId("bar-delivery").style.width).toMatch(/^max\(100%/);
  });

  it("the Duration breakdown is over the leaf steps and sums to the Delivery's duration", async () => {
    renderAt(page(), fakeApi(tlTable(app)));
    await screen.findByRole("region", { name: "Duration breakdown" });
    expect(parts("Duration breakdown")).toEqual([
      ["Build Application", "19.2s", "27.7%"],
      ["Unattributed", "5.1s", "7.4%"],
      ["Update GitOps", "10.1s", "14.6%"],
      ["Reconcile", "15.0s", "21.7%"],
      ["Validate", "19.8s", "28.6%"],
    ]);
    expect(screen.queryByText("Partial")).not.toBeInTheDocument();
  });

  it("selecting a node breaks down its time over its children: parallel Tasks concurrent once", async () => {
    renderAt(page(), fakeApi(tlTable(app)));
    const t = await timeline();
    await waitFor(() => expect(within(t).queryByText("reading…")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
    await userEvent.click(within(t).getByRole("button", { name: "PipelineRun validate-tl" }));
    const sel = screen.getByRole("region", { name: "Breakdown of PipelineRun validate-tl" });
    expect(parts("Breakdown of PipelineRun validate-tl")).toEqual([
      ["Unattributed", "1s", "6.3%"],
      ["acceptance-tests", "8s", "50.0%"],
      ["Concurrent: acceptance-tests + curl-check", "7s", "43.8%"],
    ]);
    expect(within(sel).getByText("Combined duration").nextElementSibling).toHaveTextContent("22s");
    expect(within(sel).getByText("Elapsed").nextElementSibling).toHaveTextContent("16s");
    // A leaf: all its own.
    await userEvent.click(within(t).getAllByRole("button", { name: "check" })[0]);
    expect(screen.getByRole("region", { name: "Breakdown of check" })).toHaveTextContent("5s, all its own");
  });

  it("keeps what is open and selected when a running run is read again, and draws what it reads", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const start = new Date(Date.now() - 40000).toISOString();
      const deploy = { ...tlRun.steps[1], status: "RUNNING", startedAt: start, completedAt: null };
      const runningRun: DeliveryDetail = {
        ...tlRun,
        status: "RUNNING",
        startedAt: start,
        completedAt: null,
        steps: [tlRun.steps[0], { ...deploy, steps: [{ ...deploy.steps![0], status: "RUNNING", startedAt: start, completedAt: null }, { ...deploy.steps![1], status: "PENDING", startedAt: null, completedAt: null }] }],
      };
      const table = { ...tlTable(app), [`${app}/deliveries/run-tl`]: runningRun };
      renderAt(page(), fakeApi(table));
      const t = await timeline();
      await waitFor(() => expect(within(t).queryByText("reading…")).not.toBeInTheDocument());
      await user.click(within(t).getByRole("button", { name: "Expand Build Application" }));
      await user.click(within(t).getByRole("button", { name: "Update GitOps" }));
      const before = rows(t);
      expect(within(t).getByText("Pending", { selector: ".tl-none" })).toBeInTheDocument();
      // Reconcile starts: the next read (every 5 s while it runs) draws it.
      table[`${app}/deliveries/run-tl`] = {
        ...runningRun,
        steps: [tlRun.steps[0], { ...runningRun.steps[1], steps: [{ ...runningRun.steps[1].steps![0], status: "SUCCEEDED", completedAt: new Date().toISOString() }, { ...deploy.steps![1], status: "RUNNING", startedAt: new Date().toISOString(), completedAt: null }] }],
      };
      await act(() => vi.advanceTimersByTimeAsync(5100));
      await waitFor(() => expect(within(t).queryByText("Pending", { selector: ".tl-none" })).not.toBeInTheDocument());
      expect(rows(t)).toEqual(before);
      expect(screen.getByTestId("bar-delivery/DEPLOY_PREFLIGHT/RECONCILE")).toHaveClass("tl-running");
      expect(screen.getByRole("region", { name: "Breakdown of Update GitOps" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failed and a cancelled Delivery: their marks, not only colors; skipped steps take no time", async () => {
    const failedBuild = structuredClone(tlBuild);
    failedBuild.status = "FAILED";
    failedBuild.execution!.status = "FAILED";
    failedBuild.execution!.taskRuns[0].status = "FAILED";
    failedBuild.execution!.taskRuns[0].steps[1] = { ...failedBuild.execution!.taskRuns[0].steps[1], exitCode: 1, reason: "Error" };
    const failed: DeliveryDetail = {
      ...tlRun,
      status: "FAILED",
      completedAt: at(19.2),
      steps: [{ ...tlRun.steps[0], status: "FAILED" }, { ...tlRun.steps[1], status: "SKIPPED", startedAt: null, completedAt: null, steps: [] }],
    };
    renderAt(page(), fakeApi({ ...tlTable(app), [`${app}/deliveries/run-tl`]: failed, [`${app}/builds/build-tl`]: failedBuild }));
    const t = await timeline();
    await waitFor(() => expect(within(t).queryByText("reading…")).not.toBeInTheDocument());
    expect(screen.getByTestId("bar-delivery/BUILD_APPLICATION")).toHaveClass("tl-failed");
    expect(within(t).getByText("Skipped", { selector: ".tl-none" })).toBeInTheDocument();
    expect(parts("Duration breakdown")).toEqual([["Build Application", "19.2s", "100.0%"]]);
    await userEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.getByTestId("bar-delivery/BUILD_APPLICATION/exec/pr/tr:build-image/step:build")).toHaveClass("tl-failed");
  });

  it("a cancelled step whose end PathOps never recorded has no bar: its start only", async () => {
    const cancelled: DeliveryDetail = {
      ...tlRun,
      status: "CANCELLED",
      steps: [tlRun.steps[0], { ...tlRun.steps[1], status: "CANCELLED", steps: [{ ...tlRun.steps[1].steps![0], status: "CANCELLED", completedAt: null }] }],
    };
    renderAt(page(), fakeApi({ ...tlTable(app), [`${app}/deliveries/run-tl`]: cancelled }));
    const t = await timeline();
    expect(await within(t).findByText("end not recorded")).toBeInTheDocument();
    expect(screen.getByTestId("bar-delivery/DEPLOY_PREFLIGHT")).toHaveClass("tl-cancelled");
    expect(screen.getByRole("region", { name: "Duration breakdown" })).toHaveTextContent("Partial");
  });

  it("a running Delivery runs on to now, its breakdown so far", async () => {
    const running: DeliveryDetail = {
      ...tlRun,
      status: "RUNNING",
      startedAt: new Date(Date.now() - 30000).toISOString(),
      completedAt: null,
      steps: [{ ...tlRun.steps[0], status: "RUNNING", startedAt: new Date(Date.now() - 30000).toISOString(), completedAt: null, build: { ...tlRun.steps[0].build!, status: "RUNNING" } }, { ...tlRun.steps[1], status: "PENDING", startedAt: null, completedAt: null }],
    };
    renderAt(page(), fakeApi({ ...tlTable(app), [`${app}/deliveries/run-tl`]: running, [`${app}/builds/build-tl`]: { ...tlBuild, status: "RUNNING" } }));
    await timeline();
    expect(screen.getByTestId("bar-delivery/BUILD_APPLICATION")).toHaveClass("tl-running");
    expect(screen.getByRole("region", { name: "Duration breakdown" })).toHaveTextContent("so far");
    expect(parts("Duration breakdown").map((p) => p[0])).toEqual(["Build Application"]);
  });
});
