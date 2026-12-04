import { describe, expect, it } from "vitest";
import { PRESET_CASES } from "../src/presets/cases.js";
import { applyNodeOverrideAndRecalculate } from "../src/workflow/incrementalRecalc.js";
import {
  applyMissingFieldsAndResume,
  createInitialSession,
  recordSnapshot,
  resolvePendingApproval,
  rollbackToSnapshot,
  runWorkflowFrom,
} from "../src/workflow/stateMachine.js";

const byId = (id: string) => PRESET_CASES.find((p) => p.id === id)!;

describe("V4.0 6-System State Machine, Step Frontier Recalc, Rollback & Three-Party Reviews", () => {
  it("runs Case 1 straight through all 6 systems cleanly and unlocks all 3 OEM review milestones", () => {
    const c1 = byId("preset-standard-pass");
    const session = createInitialSession({
      title: c1.title,
      partSpec: structuredClone(c1.partSpec),
      llmMode: "local_fallback",
      executionMode: "auto",
    });
    runWorkflowFrom(session, "node1");

    expect(session.pendingInterrupt).toBeNull();
    expect(session.nodes.node1.status).toBe("COMPLETED");
    expect(session.nodes.node2.status).toBe("COMPLETED");
    expect(session.nodes.node3.status).toBe("COMPLETED");
    expect(session.nodes.node4.status).toBe("COMPLETED");
    expect(session.nodes.node5.status).toBe("COMPLETED");
    expect(session.nodes.node6.status).toBe("COMPLETED");
    expect(session.nodes.node6.deliverable!.coreCavitySteel).toBe("P20");
    expect(session.reviewMilestones.map((m) => m.status)).toEqual([
      "SIGNED_OFF",
      "SIGNED_OFF",
      "READY",
    ]);
  });

  it("blocks Case 2 on missing fields without hallucinating and resumes cleanly after form submit", () => {
    const c2 = byId("preset-missing-fields");
    const session = createInitialSession({
      title: c2.title,
      partSpec: structuredClone(c2.partSpec),
      llmMode: "local_fallback",
      executionMode: "auto",
    });
    runWorkflowFrom(session, "node1");

    expect(session.nodes.node1.status).toBe("BLOCKED");
    expect(session.pendingInterrupt?.type).toBe("MISSING_FIELDS");
    expect(session.nodes.node2.status).toBe("PENDING");

    applyMissingFieldsAndResume(session, {
      draftAngleDeg: 2.5,
      ribThicknessMm: 1.2,
      ribHeightMm: 6.0,
      innerFilletMm: 1.2,
      annualVolume: 180000,
    });

    expect(session.pendingInterrupt).toBeNull();
    expect(session.nodes.node1.status).toBe("COMPLETED");
    expect(session.nodes.node6.status).toBe("COMPLETED");
  });

  it("pauses Case 3 at Node 1 & Node 5 AWAITING_APPROVAL, supports modify-and-rerun and approve-with-note", () => {
    const c3 = byId("preset-high-risk-hitl");
    const session = createInitialSession({
      title: c3.title,
      partSpec: structuredClone(c3.partSpec),
      llmMode: "local_fallback",
      executionMode: "auto",
    });
    runWorkflowFrom(session, "node1");

    expect(session.nodes.node1.status).toBe("AWAITING_APPROVAL");
    resolvePendingApproval(session, {
      nodeId: "node1",
      decision: "APPROVE_WITH_NOTE",
      approver: "张总工",
      note: "已与主机厂 DRE 评审保留深倒扣，批准推进",
    });

    // Should advance through 02, 03, 04 and pause at 05 on A-surface gate violation!
    expect(session.nodes.node1.status).toBe("COMPLETED");
    expect(session.nodes.node4.status).toBe("COMPLETED");
    expect(session.nodes.node5.status).toBe("AWAITING_APPROVAL");

    resolvePendingApproval(session, {
      nodeId: "node5",
      decision: "MODIFY_AND_RERUN",
      approver: "张总工",
      note: "改为非外观背面针阀隐蔽进胶",
      patch: { gateLocationHint: "非外观背面厚壁区针阀进胶" },
    });

    expect(session.nodes.node5.status).toBe("COMPLETED");
    expect(session.nodes.node6.status).toBe("COMPLETED");
    expect(session.approvalHistory).toHaveLength(2);
  });

  it("enforces strict frontier boundary during step-by-step recalc AND supports snapshot rollback", () => {
    const cowl = byId("preset-cowl-grille-flagship");
    const session = createInitialSession({
      title: cowl.title,
      partSpec: structuredClone(cowl.partSpec),
      llmMode: "local_fallback",
      executionMode: "step",
    });

    // Execute ONLY up to Node 3 (index 2) — Nodes 4, 5, 6 remain PENDING!
    runWorkflowFrom(session, "node1", { maxNodeIndex: 2 });
    recordSnapshot(session, "03 顶出初版快照", "node3");
    expect(session.nodes.node3.status).toBe("COMPLETED");
    expect(session.nodes.node4.status).toBe("PENDING");
    expect(session.nodes.node6.status).toBe("PENDING");

    // Edit Node 1 (fix all parting faults): MUST recalc ONLY node1..node3 and NEVER sneak into node4..node6!
    applyNodeOverrideAndRecalculate(session, "node1", { fixAllPartingFaults: true });
    expect(session.nodes.node1.deliverable!.formingParting.splitBodyStatus).toBe("SPLIT_READY");
    expect(session.lastRecalcDiff!.recalculatedNodes).toEqual(["node1", "node2", "node3"]);
    expect(session.nodes.node4.status).toBe("PENDING");
    expect(session.nodes.node5.status).toBe("PENDING");
    expect(session.nodes.node6.status).toBe("PENDING");

    // Edit Node 2 CAD plugin -> CATIA_CAA: locks node1, recalculates node2..node3 only!
    applyNodeOverrideAndRecalculate(session, "node2", { cadPlugin: "CATIA_CAA" });
    expect(session.lastRecalcDiff!.preservedNodes).toEqual(["node1"]);
    expect(session.lastRecalcDiff!.recalculatedNodes).toEqual(["node2", "node3"]);
    expect(session.nodes.node2.deliverable!.cadPlugin).toBe("CATIA_CAA");

    // Roll back to first snapshot -> restores VTE & unfixed parting faults!
    const firstSnap = session.snapshots[0];
    rollbackToSnapshot(session, firstSnap.id);
    expect(session.nodes.node2.deliverable!.cadPlugin).toBe("VTE");
    expect(session.nodes.node1.deliverable!.formingParting.splitBodyStatus).toBe("FAULT_DETECTED");
    expect(session.nodes.node4.status).toBe("PENDING");
  });
});
