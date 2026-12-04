import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkflowSession } from "@mold-agent/shared";
import { createApp } from "../src/server.js";

const LEARNED_KB_PATH = path.resolve(process.cwd(), "../knowledge_base/learned_cases.json");

describe("V4.0 Express REST API End-to-End, Step-by-Step, Exporters & Continual Learning Suite", () => {
  let server: http.Server;
  let baseUrl: string;
  let learnedKbBackup: string | null = null;

  beforeAll(async () => {
    if (fs.existsSync(LEARNED_KB_PATH)) {
      learnedKbBackup = fs.readFileSync(LEARNED_KB_PATH, "utf-8");
    }
    const app = createApp({ persistToDisk: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (learnedKbBackup !== null) {
      fs.writeFileSync(LEARNED_KB_PATH, learnedKbBackup, "utf-8");
    }
  });

  it("serves health, presets, 6-system session, CSV BOM, CAD payload, NX Open (.py), and OEM DFM HTML/MD reports", async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    expect(health.status).toBe("ok");

    const presetsRes = await fetch(`${baseUrl}/api/presets`).then((r) => r.json());
    expect(presetsRes.presets).toHaveLength(7);
    expect(presetsRes.presets[0].id).toBe("preset-cowl-grille-flagship");

    const createdRes = await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-standard-pass", executionMode: "auto" }),
    });
    expect(createdRes.status).toBe(201);
    const { session } = (await createdRes.json()) as { session: WorkflowSession };
    expect(session.nodes.node6.status).toBe("COMPLETED");

    // Verify CSV export
    const csvRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/export/csv`);
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("序号");
    expect(csvText).toContain("维特 VTE 外挂派生");

    // Verify CAD plugin payload export
    const cadRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/export/cad-payload`);
    expect(cadRes.status).toBe(200);
    const cadJson = await cadRes.json();
    expect(cadJson.cadPlugin).toBe("VTE");
    expect(cadJson.corePullPayload.derivedParts.length).toBeGreaterThan(0);
    expect(cadJson.coolingPayload.derivedParts.length).toBeGreaterThan(0);

    // Verify real NX Open Python (.py) macro export
    const nxRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/export/nx-open`);
    expect(nxRes.status).toBe(200);
    const nxPy = await nxRes.text();
    expect(nxPy).toContain("import NXOpen");
    expect(nxPy).toContain("SplitBodyBuilder");
    expect(nxPy).toContain("06.1 Relief FIRST");

    // Verify editable OEM DFM HTML & Markdown report exports
    const dfmHtmlRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/export/dfm-html`);
    expect(dfmHtmlRes.status).toBe(200);
    const dfmHtml = await dfmHtmlRes.text();
    expect(dfmHtml).toContain('contenteditable="true"');
    expect(dfmHtml).toContain("备料评审");

    const dfmMdRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/export/dfm-md`);
    expect(dfmMdRes.status).toBe(200);
    expect(await dfmMdRes.text()).toContain("主机厂注塑模具 DFM 可行性与三方评审报告");
  });

  it("V4.0 Step-by-Step Progression, AI Parting Fault Fix & Snapshot Rollback via API", async () => {
    const created = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presetId: "preset-cowl-grille-flagship",
        deferRun: true,
        executionMode: "step",
      }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    // Step 1: Run in step mode -> MUST stop right after Node 1 (Nodes 2..6 strictly PENDING!)
    await fetch(`${baseUrl}/api/sessions/${created.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "run", executionMode: "step" }),
    }).then((r) => r.text());

    let state = (await fetch(`${baseUrl}/api/sessions/${created.session.sessionId}`).then((r) =>
      r.json()
    )) as { session: WorkflowSession };
    expect(state.session.nodes.node1.status).toBe("COMPLETED");
    expect(state.session.nodes.node2.status).toBe("PENDING");
    expect(state.session.nodes.node1.deliverable!.formingParting.splitBodyStatus).toBe("FAULT_DETECTED");

    // Local UG AI Command: Fix all parting faults on Node 1 -> MUST NOT sneak into Node 2!
    const fixedRes = (await fetch(`${baseUrl}/api/sessions/${created.session.sessionId}/nodes/node1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { fixAllPartingFaults: true } }),
    }).then((r) => r.json())) as { session: WorkflowSession };
    expect(fixedRes.session.nodes.node1.deliverable!.formingParting.splitBodyStatus).toBe("SPLIT_READY");
    expect(fixedRes.session.nodes.node2.status).toBe("PENDING");

    // Step 2: Advance to Node 2 -> unlocks ① 备料评审 while Nodes 3..6 remain PENDING!
    await fetch(`${baseUrl}/api/sessions/${created.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "advance", executionMode: "step" }),
    }).then((r) => r.text());

    state = (await fetch(`${baseUrl}/api/sessions/${created.session.sessionId}`).then((r) =>
      r.json()
    )) as { session: WorkflowSession };
    expect(state.session.nodes.node2.status).toBe("COMPLETED");
    expect(state.session.nodes.node3.status).toBe("PENDING");
    expect(state.session.reviewMilestones[0].status).toBe("READY");

    // Roll back to snapshot #0 (before parting fault fix and before Node 2!)
    const snap0 = state.session.snapshots[0];
    const rolledRes = (await fetch(`${baseUrl}/api/sessions/${created.session.sessionId}/rollback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ snapshotId: snap0.id }),
    }).then((r) => r.json())) as { session: WorkflowSession };
    expect(rolledRes.session.nodes.node1.deliverable!.formingParting.splitBodyStatus).toBe("FAULT_DETECTED");
    expect(rolledRes.session.nodes.node2.status).toBe("PENDING");
  }, 15000);

  it("Regression #1: invalid physical override (maxWall < minWall) yields recoverable form instead of approval deadlock", async () => {
    const { session } = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-standard-pass", executionMode: "auto" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    const badPatchRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/nodes/node1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { maxWallMm: 1.5 } }),
    });
    expect(badPatchRes.status).toBe(200);
    const blocked = (await badPatchRes.json()) as { session: WorkflowSession };
    expect(blocked.session.nodes.node1.status).toBe("BLOCKED");
    expect(blocked.session.pendingInterrupt?.type).toBe("MISSING_FIELDS");

    const recoveredRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/fill-missing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: { minWallMm: 2.0, nominalWallMm: 2.2, maxWallMm: 2.4, draftAngleDeg: 1.5 },
      }),
    });
    expect(recoveredRes.status).toBe(200);
    const recovered = (await recoveredRes.json()) as { session: WorkflowSession };
    expect(recovered.session.pendingInterrupt).toBeNull();
    expect(recovered.session.nodes.node1.status).toBe("COMPLETED");
    expect(recovered.session.nodes.node6.status).toBe("COMPLETED");
  });

  it("Regression #2: overriding Node 5 annualVolume cascades expectedLifeShots -> H13 while locking Nodes 1..4", async () => {
    const { session } = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-standard-pass", executionMode: "auto" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    expect(session.nodes.node6.deliverable!.coreCavitySteel).toBe("P20");
    const n4Rev = session.nodes.node4.revision;

    const patchRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/nodes/node5`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { annualVolume: 500000 } }),
    });
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as { session: WorkflowSession };
    expect(updated.session.nodes.node4.revision).toBe(n4Rev);
    expect(updated.session.nodes.node5.deliverable!.expectedLifeShots).toBe(1000000);
    expect(updated.session.nodes.node6.deliverable!.coreCavitySteel).toBe("H13");
  });

  it("Regression #3 & #4: blocks unlisted resins like PMMA, validates HTTP 400 on 0 cavityCount & Node 4 clearance redline", async () => {
    const { session } = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-standard-pass", executionMode: "auto" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    const msgRes = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "开发一款车灯透明罩，材料 PMMA，尺寸 200x100x30mm，壁厚 2.5mm",
      }),
    });
    const msgJson = await msgRes.json();
    expect(msgJson.guardTriggered).toBe("UNKNOWN_MATERIAL");

    const badCavity = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/nodes/node5`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { cavityCount: 0 } }),
    });
    expect(badCavity.status).toBe(400);
    expect((await badCavity.json()).error).toContain("型腔穴数");

    const unsafeCool = await fetch(`${baseUrl}/api/sessions/${session.sessionId}/nodes/node4`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { safeClearanceMm: 5 } }),
    });
    expect(unsafeCool.status).toBe(200);
    const coolJson = (await unsafeCool.json()) as { session: WorkflowSession };
    expect(coolJson.session.nodes.node4.status).toBe("AWAITING_APPROVAL");
    expect(coolJson.session.pendingInterrupt?.nodeId).toBe("node4");
  });

  it("supports live web-UI LLM API config hot-update and offline reset", async () => {
    const initial = await fetch(`${baseUrl}/api/llm-config`).then((r) => r.json());
    expect(initial.config.mode).toBe("local_fallback");

    const saved = await fetch(`${baseUrl}/api/llm-config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: "https://api.deepseek.com/v1/",
        model: "deepseek-chat",
        apiKey: "sk-test1234567890",
      }),
    }).then((r) => r.json());
    expect(saved.config.mode).toBe("live_llm");
    expect(saved.config.maskedKey).toBe("sk-t****7890");

    const cleared = await fetch(`${baseUrl}/api/llm-config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clear: true }),
    }).then((r) => r.json());
    expect(cleared.config.mode).toBe("local_fallback");
  });

  it("V3.1: auto-distills structured experience drafts from session override diffs and raw trial-molding documents", async () => {
    const { session } = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-cowl-grille-flagship", executionMode: "auto" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    await fetch(`${baseUrl}/api/sessions/${session.sessionId}/nodes/node2`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patch: { cadPlugin: "CATIA_CAA" } }),
    });

    const sessDistillRes = await fetch(`${baseUrl}/api/learned-cases/distill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "session", sessionId: session.sessionId }),
    });
    expect(sessDistillRes.status).toBe(200);
    const { draft: sessDraft } = await sessDistillRes.json();
    expect(sessDraft.nodeId).toBe("node2");
    expect(sessDraft.engineeringJudgment).toContain("汽车前窗盖");

    const docDistillRes = await fetch(`${baseUrl}/api/learned-cases/distill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "document",
        rawText:
          "T0 试模发现汽车前窗盖右侧翼子板卡口末端出现困气烧焦，原因是分型线一级排气仅 1.2 丝偏窄。整改对策：将末端一级排气扩至 2.5 丝并增加二级引气槽 0.8mm，T1 试模烧焦彻底消除。",
      }),
    });
    expect(docDistillRes.status).toBe(200);
    const { draft: docDraft } = await docDistillRes.json();
    expect(docDraft.nodeId).toBe("node6");
    expect(docDraft.engineeringJudgment).toContain("2.5 丝");
  });

  it("V3.2 Behavioral Continual Learning on V4 6-System Pipeline: 1st MuCell pauses (56%) -> engineer teaches -> 2nd MuCell graduates (92% GREEN) & Policy Patch auto-applies 2.5 丝 venting at System 06", async () => {
    const mucellPrompt =
      "开发轻量化汽车前窗盖，PP+EPDM-TD20，1460x260x85mm，壁厚 2.6mm，拔模 3度，加强筋厚 1.3mm，加强筋高 6.5mm，内圆角 R1.5mm，年产 45万件，采用物理微发泡 MuCell 减重工艺";

    // Run #1: Must pause at System 02 AWAITING_APPROVAL (low confidence 56%)
    const s1 = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "微发泡首次测试", executionMode: "auto" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    const run1Sse = await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "message", content: mucellPrompt, executionMode: "auto" }),
    }).then((r) => r.text());
    expect(run1Sse).toContain('"status":"AWAITING_APPROVAL"');
    expect(run1Sse).toContain("56");

    // Engineer approves & saves to KB (with embedded vent 2.5 丝 policy rule!)
    await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "approve",
        executionMode: "auto",
        approval: {
          nodeId: "node2",
          decision: "APPROVE_WITH_NOTE",
          approver: "李总工",
          note: "微发泡 MuCell 模具型腔需增设密封反压，并将前窗盖末端一级排气扩至 2.5 丝防气痕，已验证量产可行。",
          saveToKb: true,
        },
      }),
    }).then((r) => r.text());

    // Run #2 (brand-new session!): Must GRADUATE at 92% GREEN without pausing AND auto-apply ventSiOverride 2.5-3.0 丝 on System 06!
    const s2 = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "微发泡第二次验证", executionMode: "auto" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    const run2Sse = await fetch(`${baseUrl}/api/sessions/${s2.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "message", content: mucellPrompt, executionMode: "auto" }),
    }).then((r) => r.text());

    const reloadedS2 = (await fetch(`${baseUrl}/api/sessions/${s2.session.sessionId}`).then((r) =>
      r.json()
    )) as { session: WorkflowSession };

    expect(run2Sse).not.toContain('"status":"AWAITING_APPROVAL"');
    expect(reloadedS2.session.nodes.node2.status).toBe("COMPLETED");
    expect(reloadedS2.session.nodes.node2.confidencePct).toBe(92);
    expect(reloadedS2.session.nodes.node6.status).toBe("COMPLETED");
    expect(reloadedS2.session.nodes.node6.deliverable!.venting.primaryDepthSi[0]).toBe(2.5);
    expect(
      reloadedS2.session.appliedLearnedPolicies.some((p) => p.kind === "GRADUATED_PROCESS")
    ).toBe(true);
    expect(
      reloadedS2.session.appliedLearnedPolicies.some((p) => p.kind === "POLICY_AUTO_PATCH")
    ).toBe(true);
  }, 15000);

  it("V4.2: Progressive Live BOM at Node 1->2, manual parting repair config/undo, and Expert Override & Teach AI waiver", async () => {
    const suvPrompt =
      "开发一款宽体新能源 SUV 汽车前风窗通风盖板：材料 PP-TD20，尺寸 1580x295x110mm，公称壁厚 2.5mm，咬花深 0.035mm，拔模斜度 3.5度，加强筋厚 1.25mm，加强筋高 6.0mm，内圆角 R1.4mm，面差 ±0.25mm，年产 32万件";

    const s1 = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "SUV前窗盖V4.2测试", executionMode: "step" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "message", content: suvPrompt, executionMode: "step" }),
    }).then((r) => r.text());

    let state = (await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}`).then((r) =>
      r.json()
    )) as { session: WorkflowSession };

    // 1. Progressive Live BOM already populated at Node 1 (3 items: Cavity, Core, Mold Base)!
    expect(state.session.liveBomItems.length).toBe(3);
    const csvNode1 = await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}/export/csv`);
    expect(csvNode1.status).toBe(200);
    expect(await csvNode1.text()).toContain("定模型腔仁");

    // 2. Manual parting fault method/tolerance override + fix + undo
    const firstFault = state.session.nodes.node1.deliverable!.formingParting.partingFaults[0];
    const cfgRes = (await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}/nodes/node1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patch: {
          updatePartingFaultConfig: {
            faultId: firstFault.id,
            method: "拉伸曲面重构",
            toleranceMm: 0.005,
          },
          fixPartingFaultId: firstFault.id,
        },
      }),
    }).then((r) => r.json())) as { session: WorkflowSession };
    const updatedFault = cfgRes.session.nodes.node1.deliverable!.formingParting.partingFaults[0];
    expect(updatedFault.status).toBe("FIXED");
    expect(updatedFault.repairMethod).toBe("拉伸曲面重构");
    expect(updatedFault.sewToleranceMm).toBe(0.005);
    expect(updatedFault.modifiedSummary).toContain("0.005mm");

    // 3. Expert Override & Teach AI: draft 3.5° (<4.25° warning) overruled by expert -> turns PASS & teaches KB!
    expect(
      cfgRes.session.nodes.node1.formulaTraces.find((f) => f.id === "n1_draft_angle")?.status
    ).toBe("WARN");

    const ovrRes = (await fetch(`${baseUrl}/api/sessions/${s1.session.sessionId}/override-rule`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nodeId: "node1",
        ruleCode: "n1_draft_angle",
        ruleTitle: "拔模斜度（含咬花皮纹与深腔修正）",
        rationale: "本厂激光蚀纹+镜面抛光助脱模，PP-TD20 3.5° 实测不拉伤",
        approver: "王总工",
        saveToKb: true,
      }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    expect(ovrRes.session.lastRecalcDiff?.verdict).toBe("PASS");
    expect(ovrRes.session.expertRuleOverrides).toHaveLength(1);
    expect(
      ovrRes.session.nodes.node1.formulaTraces.find((f) => f.id === "n1_draft_angle")?.status
    ).toBe("PASS");

    // 4. Brand-new session with same PP-TD20 3.5° SUV cowl grille -> AI learned the waiver and auto-passes GREEN!
    const s2 = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "SUV前窗盖二次学习验证", executionMode: "step" }),
    }).then((r) => r.json())) as { session: WorkflowSession };

    await fetch(`${baseUrl}/api/sessions/${s2.session.sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "message", content: suvPrompt, executionMode: "step" }),
    }).then((r) => r.text());

    const reloadedS2 = (await fetch(`${baseUrl}/api/sessions/${s2.session.sessionId}`).then((r) =>
      r.json()
    )) as { session: WorkflowSession };
    expect(
      reloadedS2.session.nodes.node1.formulaTraces.find((f) => f.id === "n1_draft_angle")?.status
    ).toBe("PASS");
    expect(
      reloadedS2.session.appliedLearnedPolicies.some((p) => p.summary.includes("拔模特例"))
    ).toBe(true);
  }, 15000);

  it("V5.0 CATIA V5 Bridge: probes local status, exports .CATScript/.catvbs, and writes stage/full 8-module sync scripts gracefully", async () => {
    // 1. Local CATIA status endpoint
    const statusRes = await fetch(`${baseUrl}/api/catia/status`);
    expect(statusRes.status).toBe(200);
    const statusData = (await statusRes.json()) as {
      status: { platform: string; installed: boolean; running: boolean; comReady: boolean; message: string };
    };
    expect(typeof statusData.status.comReady).toBe("boolean");
    expect(statusData.status.message.length).toBeGreaterThan(5);

    // 2. Create flagship cowl grille session (all 6 nodes ready)
    const created = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-cowl-grille-flagship" }),
    }).then((r) => r.json())) as { session: WorkflowSession };
    const sid = created.session.sessionId;

    // 3. Export native .CATScript (both parametric 01_Part_CowlGrille AND external .stp import)
    const catScriptDefaultRes = await fetch(`${baseUrl}/api/sessions/${sid}/export/catscript?scope=all`);
    expect(catScriptDefaultRes.status).toBe(200);
    const catScriptDefault = await catScriptDefaultRes.text();
    expect(catScriptDefault).toContain("Sub CATMain()");
    expect(catScriptDefault).toContain("01_Part_CowlGrille");
    expect(catScriptDefault).toContain("08_Peripherals_Venting");
    expect(catScriptDefault).toContain("ActiveWindow.ActiveViewer.Reframe");

    const catScriptStepRes = await fetch(
      `${baseUrl}/api/sessions/${sid}/export/catscript?scope=all&stepFilePath=C:%5CModels%5CCowl.stp`
    );
    expect(catScriptStepRes.status).toBe(200);
    const catScriptStep = await catScriptStepRes.text();
    expect(catScriptStep).toContain("AddComponentsFromFiles");
    expect(catScriptStep).toContain("C:\\Models\\Cowl.stp");

    // 4. Export standalone .catvbs (UTF-16LE BOM + CATIA.Application COM bootstrap)
    const catVbsRes = await fetch(`${baseUrl}/api/sessions/${sid}/export/catvbs?scope=stage&maxNodeId=node2`);
    expect(catVbsRes.status).toBe(200);
    const vbsBuf = Buffer.from(await catVbsRes.arrayBuffer());
    expect(vbsBuf[0]).toBe(0xff);
    expect(vbsBuf[1]).toBe(0xfe);
    const vbsText = vbsBuf.subarray(2).toString("utf16le");
    expect(vbsText).toContain('GetObject(, "CATIA.Application")');
    expect(vbsText).toContain("04_CorePull_Sliders_Lifters");
    expect(vbsText).not.toContain("08_Peripherals_Venting");

    // 5. POST /api/sessions/:id/catia/sync writes scripts to outputDir cleanly (graceful when CATIA absent)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "moldagent-catia-test-"));
    try {
      const syncRes = await fetch(`${baseUrl}/api/sessions/${sid}/catia/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "all", outputDir: tmpDir }),
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as {
        result: {
          ok: boolean;
          status: string;
          includedModules: string[];
          catvbsPath: string;
          catScriptPath: string;
        };
      };
      expect(syncJson.result.includedModules).toHaveLength(8);
      expect(fs.existsSync(syncJson.result.catvbsPath)).toBe(true);
      expect(fs.existsSync(syncJson.result.catScriptPath)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 15000);

  it("V5.1 FreeCAD 1.1 Bridge: probes local FreeCAD, exports .FCMacro, and compiles real B-Rep .FCStd + .STEP with Boolean Cut", async () => {
    const statusRes = await fetch(`${baseUrl}/api/freecad/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: { installed: boolean; cmdPath: string | null; guiPath: string | null; version: string | null };
    };
    expect(typeof statusJson.status.installed).toBe("boolean");

    const created = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-cowl-grille-flagship" }),
    }).then((r) => r.json())) as { session: WorkflowSession };
    const sid = created.session.sessionId;

    // 1. Download .FCMacro script (curved cowl grille loft + unified App::Part assembly)
    const macroRes = await fetch(
      `${baseUrl}/api/sessions/${sid}/export/fcmacro?scope=all&assemblyMode=open_showcase`
    );
    expect(macroRes.status).toBe(200);
    const macroText = await macroRes.text();
    expect(macroText).toContain("import FreeCAD as App");
    expect(macroText).toContain("Part.makeLoft");
    expect(macroText).toContain("CowlGrille_Mold_TotalAssembly");
    expect(macroText).toContain("cav_raw.cut(part_solid)");
    expect(macroText).toContain("Mold_08_ReliefAndPeripherals");

    // 2. Run headless sync (actually executes local FreeCAD 1.1 Python kernel when installed!)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "moldagent-freecad-test-"));
    try {
      const syncRes = await fetch(`${baseUrl}/api/sessions/${sid}/freecad/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "all",
          assemblyMode: "open_showcase",
          openInGui: false,
          outputDir: tmpDir,
        }),
      });
      expect(syncRes.status).toBe(200);
      const syncJson = (await syncRes.json()) as {
        result: {
          ok: boolean;
          builtModel: boolean;
          status: string;
          assemblyMode: string;
          includedModules: string[];
          macroPath: string;
          fcstdPath: string | null;
          fcstdSizeKb: number | null;
          stepPath: string | null;
          stepSizeKb: number | null;
          stdout: string;
        };
      };
      expect(syncJson.result.assemblyMode).toBe("open_showcase");
      expect(syncJson.result.includedModules.length).toBeGreaterThanOrEqual(8);
      expect(fs.existsSync(syncJson.result.macroPath)).toBe(true);

      if (statusJson.status.cmdPath) {
        expect(syncJson.result.ok).toBe(true);
        expect(syncJson.result.builtModel).toBe(true);
        expect(syncJson.result.status).toBe("BUILT_ONLY");
        expect(syncJson.result.fcstdPath && fs.existsSync(syncJson.result.fcstdPath)).toBe(true);
        expect((syncJson.result.fcstdSizeKb ?? 0) > 5).toBe(true);
        expect(syncJson.result.stepPath && fs.existsSync(syncJson.result.stepPath)).toBe(true);
        expect((syncJson.result.stepSizeKb ?? 0) > 5).toBe(true);
        const stepContent = fs.readFileSync(syncJson.result.stepPath!, "utf8");
        expect(stepContent.slice(0, 200)).toContain("ISO-10303-21;");
        expect(stepContent).toContain("01_CowlGrille_");
        expect(syncJson.result.stdout).toContain("Sculpted curved Automotive Front Cowl Grille built cleanly");
        expect(syncJson.result.stdout).toContain("Real OpenCASCADE Boolean Cut (Part.cut) succeeded");
        expect(syncJson.result.stdout).toContain("Exported zero-mojibake ASCII AP214 STEP");
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);

  it("V6.0 Bidirectional FreeCAD <-> AI Review Loop: pulls edited params from FreeCAD, flags BLOCK redline in 3D overlay, and updates session meta for Web auto-sync", async () => {
    const created = (await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-cowl-grille-flagship" }),
    }).then((r) => r.json())) as { session: WorkflowSession };
    const sid = created.session.sessionId;
    const initialUpdatedAt = created.session.updatedAt;

    // 1. Live HTTP script endpoint (remote FreeCAD plugin pull)
    const liveScriptRes = await fetch(
      `${baseUrl}/api/sessions/${sid}/freecad/live-script?scope=all&assemblyMode=open_showcase`
    );
    expect(liveScriptRes.status).toBe(200);
    const liveScript = await liveScriptRes.text();
    expect(liveScript).toContain("MoldAgent_ServerUrl");
    expect(liveScript).toContain("MoldParamsSheet");

    // 2. Simulate engineer changing EjectStroke to 185mm (>160mm -> WARN amber) in FreeCAD Spreadsheet
    const warnRes = await fetch(`${baseUrl}/api/sessions/${sid}/freecad/pull-back`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sharedEjectMm: 185,
        stockMargin: 50,
        assemblyMode: "open_showcase",
      }),
    });
    expect(warnRes.status).toBe(200);
    const warnJson = (await warnRes.json()) as {
      result: {
        ok: boolean;
        verdict: string;
        violatedObjects: Record<string, string>;
        updatedScript: string;
        sessionUpdatedAt: string;
      };
      session: WorkflowSession;
    };
    expect(warnJson.result.ok).toBe(true);
    expect(warnJson.result.verdict).toBe("WARN");
    expect(warnJson.result.violatedObjects["Mold_05_EjectionSystem"]).toBe("WARN");
    expect(warnJson.result.updatedScript).toContain("Dim_00_AIReviewVerdict");
    expect(warnJson.session.nodes.node3.deliverable?.sharedEjectionStrokeMm).toBe(185);

    // 3. Simulate engineer setting EjectStroke to 20mm (lifter angle atan(7.5/20)=20.5° > 12° redline -> BLOCK red!)
    const badRes = await fetch(`${baseUrl}/api/sessions/${sid}/freecad/pull-back`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sharedEjectMm: 20,
        assemblyMode: "open_showcase",
      }),
    });
    expect(badRes.status).toBe(200);
    const badJson = (await badRes.json()) as {
      result: {
        ok: boolean;
        verdict: string;
        violatedObjects: Record<string, string>;
        updatedScript: string;
      };
      session: WorkflowSession;
    };
    expect(badJson.result.verdict).toBe("BLOCK");
    expect(badJson.result.violatedObjects["Mold_05_EjectionSystem"]).toBe("BLOCK");

    // 4. Lightweight /meta endpoint reflects fresh updatedAt for Web auto-sync
    const metaRes = await fetch(`${baseUrl}/api/sessions/${sid}/meta`);
    expect(metaRes.status).toBe(200);
    const metaJson = (await metaRes.json()) as { updatedAt: string; verdict: string };
    expect(metaJson.updatedAt).not.toBe(initialUpdatedAt);
    expect(metaJson.verdict).toBe("BLOCK");

    // 5. Engineer corrects EjectStroke back to 120mm in FreeCAD -> Node 3 alert clears!
    const fixedRes = await fetch(`${baseUrl}/api/sessions/${sid}/freecad/pull-back`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sharedEjectMm: 120,
        assemblyMode: "open_showcase",
      }),
    });
    expect(fixedRes.status).toBe(200);
    const fixedJson = (await fixedRes.json()) as {
      result: { violatedObjects: Record<string, string> };
      session: WorkflowSession;
    };
    expect(fixedJson.result.violatedObjects["Mold_05_EjectionSystem"]).toBeUndefined();
    expect(fixedJson.session.nodes.node3.deliverable?.sharedEjectionStrokeMm).toBe(120);

    // 6. Distributable FreeCAD Addon ZIP endpoint returns valid PK ZIP containing package.xml
    const zipRes = await fetch(`${baseUrl}/api/freecad/addon-zip`);
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toContain("application/zip");
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    expect(zipBuf[0]).toBe(0x50); // 'P'
    expect(zipBuf[1]).toBe(0x4b); // 'K'
    expect(zipBuf.toString("latin1")).toContain("MoldAgentBridge/package.xml");
    expect(zipBuf.toString("latin1")).toContain("install-freecad-addon.ps1");
  }, 15000);

  it("V7.0: 3-tier industrial precision (TG4/TG6/TG8), freeform/concave-convex compensation & 3 distinct automotive structural parts", async () => {
    // 1. Tier A: 激光雷达光学定位支架 (±0.04mm / DIN TG4 / PBT+30%GF)
    const tierARes = await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-lidar-optical-precision" }),
    });
    expect(tierARes.status).toBe(201);
    const tierA = (await tierARes.json()) as { session: WorkflowSession };
    const pcA = tierA.session.nodes.node1.deliverable!.precisionControl;
    expect(pcA.precisionTier).toBe("ULTRA_PRECISION");
    expect(pcA.productToleranceMm).toBe(0.04);
    expect(pcA.cncStepoverMm).toBe(0.04);
    expect(pcA.reversePreCamberMm).toBeGreaterThan(0);
    expect(pcA.freeformCompensationNote).toContain("5 轴");
    expect(pcA.concaveConvexControlNote).toContain("慢走丝");

    // 2. Tier B: 汽车前窗盖 (±0.20mm / DIN TG6)
    const tierBRes = await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-cowl-grille-flagship" }),
    });
    expect(tierBRes.status).toBe(201);
    const tierB = (await tierBRes.json()) as { session: WorkflowSession };
    const pcB = tierB.session.nodes.node1.deliverable!.precisionControl;
    expect(pcB.precisionTier).toBe("CLASS_A_SURFACE");
    expect(pcB.cncStepoverMm).toBe(0.12);

    // 3. Tier C: 动力电池包线束结构支架 (±0.45mm / DIN TG8 / PA66+30%GF)
    const tierCRes = await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-battery-bracket-structural" }),
    });
    expect(tierCRes.status).toBe(201);
    const tierC = (await tierCRes.json()) as { session: WorkflowSession };
    const pcC = tierC.session.nodes.node1.deliverable!.precisionControl;
    expect(pcC.precisionTier).toBe("GENERAL_STRUCTURAL");
    expect(pcC.cncStepoverMm).toBe(0.28);

    // 4. Verify FreeCAD macro generates distinct geometry builders for all 3 parts
    const macroA = await (
      await fetch(`${baseUrl}/api/sessions/${tierA.session.sessionId}/export/fcmacro`)
    ).text();
    const macroC = await (
      await fetch(`${baseUrl}/api/sessions/${tierC.session.sessionId}/export/fcmacro`)
    ).text();
    expect(macroA).toContain("precision_optical_bracket");
    expect(macroC).toContain("industrial_structural_bracket");
  }, 15000);

  it("V7.0: 4-Agent adversarial self-evolution & post-delivery natural-language refinement self-loop", async () => {
    const createRes = await fetch(`${baseUrl}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "preset-cowl-grille-flagship" }),
    });
    expect(createRes.status).toBe(201);
    const { session } = (await createRes.json()) as { session: WorkflowSession };
    const sid = session.sessionId;

    // 1. Trigger post-delivery natural-language refinement self-loop with explicit Chinese engineering improvements
    const refineRes = await fetch(`${baseUrl}/api/sessions/${sid}/refine`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "提高精度至精密级 ±0.04mm，把拔模加大到 4.5 度，滑块切换液压油缸，并修复分模缝隙",
        autoOptimize: true,
        saveEvolutionToKb: false,
      }),
    });
    expect(refineRes.status).toBe(200);
    const refined = (await refineRes.json()) as {
      session: WorkflowSession;
      iteration: {
        versionNo: number;
        scoreBefore: number;
        scoreAfter: number;
        verdict: string;
      };
      evolution: {
        generation: number;
        initialScore: number;
        finalScore: number;
        messages: Array<{ agentRole: string }>;
      };
    };

    expect(refined.iteration.versionNo).toBe(1);
    expect(refined.iteration.scoreAfter).toBeGreaterThanOrEqual(refined.iteration.scoreBefore);
    expect(refined.session.nodes.node1.deliverable?.draftAngleDeg).toBe(4.5);
    expect(refined.session.nodes.node1.deliverable?.precisionControl.precisionTier).toBe("ULTRA_PRECISION");
    expect(
      refined.session.nodes.node2.deliverable?.mechanisms.some((m) => m.driveType === "HYDRAULIC_CYLINDER")
    ).toBe(true);
    expect(
      refined.session.nodes.node1.deliverable?.formingParting.partingFaults.every((f) => f.status === "FIXED")
    ).toBe(true);

    // Verify all 4 explicit Agent roles participated in the evolution loop
    const roles = new Set(refined.evolution.messages.map((m) => m.agentRole));
    expect(roles.has("DESIGNER")).toBe(true);
    expect(roles.has("REVIEWER")).toBe(true);
    expect(roles.has("OPTIMIZER")).toBe(true);
    expect(roles.has("EVOLUTION")).toBe(true);

    // 2. Trigger standalone multi-agent evolution endpoint -> increments generation to Gen 2
    const evolveRes = await fetch(`${baseUrl}/api/sessions/${sid}/multi-agent-evolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoOptimize: true, saveEvolutionToKb: false }),
    });
    expect(evolveRes.status).toBe(200);
    const evolved = (await evolveRes.json()) as {
      session: WorkflowSession;
      evolution: { generation: number; finalScore: number };
    };
    expect(evolved.evolution.generation).toBe(2);
    expect(evolved.evolution.finalScore).toBeGreaterThanOrEqual(88);
  }, 15000);
});
