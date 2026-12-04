import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import { z } from "zod";
import {
  CadPluginTargetSchema,
  NODE_ORDER,
  NodeIdSchema,
  PartSpecSchema,
  type NodeId,
  type WorkflowSession,
} from "@mold-agent/shared";
import { generateOemDfmReport } from "./engine/dfmReportExporter.js";
import { generateNxOpenPythonScript } from "./engine/nxOpenExporter.js";
import { detectLocalCatiaStatus, syncSessionToLocalCatia } from "./engine/catiaBridge.js";
import { generateCatiaV5AssemblyScript } from "./engine/catiaMacroGenerator.js";
import {
  applyFreeCadPullBackAndReview,
  buildFreeCadAddonZipBuffer,
  detectLocalFreeCadStatus,
  syncSessionToLocalFreeCad,
} from "./engine/freecadBridge.js";
import { generateFreeCadMoldScript } from "./engine/freecadMacroGenerator.js";
import {
  runMultiAgentSelfEvolution,
  runPostDeliveryRefinementLoop,
} from "./engine/multiAgentOrchestrator.js";
import {
  distillExperienceFromDocument,
  distillExperienceFromSession,
  extractPolicyPatchFromText,
} from "./engine/experienceDistiller.js";
import {
  exportSftTrainingJsonl,
  listLearnedCases,
  saveLearnedCase,
} from "./engine/experienceStore.js";
import {
  detectLlmMode,
  getLlmPublicStatus,
  setRuntimeLlmConfig,
  testLlmConnection,
} from "./llm/adapter.js";
import { buildAssistantSummary, extractPartSpecWithDualTrack } from "./llm/extractor.js";
import { checkIntentGuard } from "./llm/intentGuard.js";
import { PRESET_CASES } from "./presets/cases.js";
import { applyNodeOverrideAndRecalculate } from "./workflow/incrementalRecalc.js";
import {
  applyExpertRuleOverride,
  applyMissingFieldsAndResume,
  createChatMessage,
  createInitialSession,
  mergePartSpec,
  resolvePendingApproval,
  rollbackToSnapshot,
  runWorkflowFrom,
} from "./workflow/stateMachine.js";
import { runWorkflowStreaming } from "./workflow/streamRunner.js";
import { SessionStore } from "./workflow/store.js";

export function createApp(options?: { persistToDisk?: boolean }) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  const store = new SessionStore({ persistToDisk: options?.persistToDisk ?? true });

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "mold-agent-studio-backend",
      llmMode: detectLlmMode(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/llm-config", (_req, res) => {
    res.json({ config: getLlmPublicStatus() });
  });

  app.put("/api/llm-config", (req, res) => {
    const parsed = z
      .object({
        apiKey: z.string().optional(),
        baseUrl: z.string().optional(),
        model: z.string().optional(),
        clear: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "API 配置参数格式无效" });
      return;
    }
    try {
      const config = setRuntimeLlmConfig(parsed.data);
      res.json({ config });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "保存 API 配置失败" });
    }
  });

  app.post("/api/llm-config/test", async (req, res) => {
    const parsed = z
      .object({
        apiKey: z.string().optional(),
        baseUrl: z.string().optional(),
        model: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "测试参数格式无效" });
      return;
    }
    const result = await testLlmConnection(parsed.data);
    res.json(result);
  });

  app.get("/api/presets", (_req, res) => {
    res.json({ presets: PRESET_CASES });
  });

  // Dynamic Enterprise Experience KB & SFT Fine-Tuning Dataset Export
  app.get("/api/learned-cases", (_req, res) => {
    res.json(listLearnedCases());
  });

  app.post("/api/learned-cases", (req, res) => {
    const parsed = z
      .object({
        title: z.string().min(2),
        keywords: z.array(z.string()).default([]),
        nodeId: NodeIdSchema.default("node1"),
        scenarioType: z.enum(["SPECIAL_PROCESS", "CUSTOM_MATERIAL", "TRIAL_EXPERIENCE"]),
        engineeringJudgment: z.string().min(4),
        approver: z.string().optional(),
        sessionId: z.string().optional(),
        graduated: z.boolean().optional(),
        policyPatch: z
          .object({
            defaultCadPlugin: CadPluginTargetSchema.optional(),
            forceHydraulicSlider: z.boolean().optional(),
            ventSiOverride: z.tuple([z.number(), z.number()]).optional(),
            extraCoolingWells: z.number().int().min(0).optional(),
            safeClearanceOverrideMm: z.number().positive().optional(),
            runnerTypeOverride: z
              .enum(["COLD_RUNNER", "SEMI_HOT_RUNNER", "HOT_RUNNER"])
              .optional(),
          })
          .optional(),
        calibratedMaterial: z
          .object({
            key: z.string().min(1),
            shrinkagePct: z.tuple([z.number(), z.number()]),
            minWallMm: z.number().positive(),
            maxWallMm: z.number().positive(),
            baseDraftDeg: z.number().min(0),
            maxFlowRatio: z.number().positive(),
            ventDepthMm: z.tuple([z.number(), z.number()]),
          })
          .optional(),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "经验入库参数格式无效" });
      return;
    }

    const autoPatch =
      parsed.data.policyPatch ?? extractPolicyPatchFromText(parsed.data.engineeringJudgment);
    const saved = saveLearnedCase({
      ...parsed.data,
      graduated: parsed.data.graduated ?? true,
      policyPatch: autoPatch,
    });
    if (parsed.data.sessionId) {
      const sess = store.get(parsed.data.sessionId);
      if (sess) {
        sess.novelSituation = null;
        sess.messages.push(
          createChatMessage(
            "system",
            `【经验沉淀 · Agent 已进化】已将「${saved.title}」写入企业动态经验库 (learned_cases.json)${
              saved.calibratedMaterial
                ? ` 并动态注册新材料 ${saved.calibratedMaterial.key}`
                : ""
            }。下次遇到同类工况或材料时 Agent 将自动检索调用。`,
            "持续学习"
          )
        );
        store.save(sess);
      }
    }
    res.status(201).json({ item: saved, ...listLearnedCases() });
  });

  app.get("/api/learned-cases/export-sft", (_req, res) => {
    const jsonl = exportSftTrainingJsonl();
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="mold-agent-sft-dataset.jsonl"');
    res.send(jsonl);
  });

  // AI Auto-Distill Experience Draft from Session Diff/Approval OR Raw Trial/Tech Document
  app.post("/api/learned-cases/distill", async (req, res) => {
    const parsed = z
      .object({
        sourceType: z.enum(["session", "document"]),
        sessionId: z.string().optional(),
        rawText: z.string().optional(),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      res.status(400).json({ error: "提炼请求参数无效" });
      return;
    }

    try {
      if (parsed.data.sourceType === "session") {
        if (!parsed.data.sessionId) {
          res.status(400).json({ error: "请提供需要提炼经验的工单 sessionId" });
          return;
        }
        const session = store.get(parsed.data.sessionId);
        if (!session) {
          res.status(404).json({ error: "未找到对应工单，无法提炼改参记录" });
          return;
        }
        const draft = await distillExperienceFromSession(session);
        res.json({ draft });
        return;
      }

      const rawText = parsed.data.rawText ?? "";
      const draft = await distillExperienceFromDocument(rawText);
      res.json({ draft });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "经验提炼失败" });
    }
  });

  app.get("/api/sessions", (_req, res) => {
    res.json({ sessions: store.list() });
  });

  app.post("/api/sessions", async (req, res) => {
    try {
      const bodySchema = z.object({
        presetId: z.string().optional(),
        title: z.string().optional(),
        cadPlugin: CadPluginTargetSchema.optional(),
        partSpec: PartSpecSchema.optional(),
        deferRun: z.boolean().optional(),
      });
      const body = bodySchema.parse(req.body ?? {});

      let session: WorkflowSession;
      if (body.presetId) {
        const preset = PRESET_CASES.find((p) => p.id === body.presetId);
        if (!preset) {
          res.status(404).json({ error: `Preset not found: ${body.presetId}` });
          return;
        }
        session = createInitialSession({
          title: preset.title,
          partSpec: structuredClone(preset.partSpec),
          llmMode: detectLlmMode(),
          cadPlugin: body.cadPlugin ?? preset.partSpec.cadPlugin ?? "VTE",
          executionMode: (req.body?.executionMode as "step" | "auto" | undefined) ?? "auto",
        });
        session.messages.push(createChatMessage("user", preset.userPrompt, preset.badge));
        if (preset.id === "preset-gf-hotrunner-vte") {
          session.nodeOverrides.node2 = { forceHydraulicSlider: true };
        }
        if (!body.deferRun) {
          runWorkflowFrom(session, "node1");
          const reply = await buildAssistantSummary(session);
          session.messages.push(createChatMessage("assistant", reply, "确定性引擎"));
        }
      } else {
        session = createInitialSession({
          title: body.title ?? "新建模具开发工单",
          partSpec: body.partSpec,
          llmMode: detectLlmMode(),
          cadPlugin: body.cadPlugin ?? "VTE",
          executionMode: (req.body?.executionMode as "step" | "auto" | undefined) ?? "auto",
        });
        session.messages.push(
          createChatMessage(
            "assistant",
            "欢迎使用 MoldAgent Studio V4.0（UG 平台 AI 注塑模具外挂协同工作台）。输入客户自然语言需求或点击上方工业预设，将按「01成型分型 → 02抽芯 → 03顶出 → 04冷却 → 05浇注接口 → 06排气交付」逐系统生成独立工程表单，并支持分模二分法排错、步骤回溯及 NX Open (.py) 与主机厂 DFM 报告导出。",
            "系统就绪"
          )
        );
        if (body.partSpec && Object.keys(body.partSpec).length > 0) {
          runWorkflowFrom(session, "node1");
        }
      }

      store.save(session);
      res.status(201).json({ session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid request" });
    }
  });

  app.get("/api/sessions/:id", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    res.json({ session });
  });

  app.post("/api/sessions/:id/message", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    const parsed = z.object({ content: z.string() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing message content" });
      return;
    }

    const userText = parsed.data.content.trim();
    session.messages.push(createChatMessage("user", userText));

    // 1. Intent & Edge-case boundary guard
    const guard = checkIntentGuard(userText);
    if (!guard.allowed) {
      session.novelSituation = guard.novelSituation ?? null;
      session.messages.push(createChatMessage("assistant", guard.reply!, guard.badge));
      store.save(session);
      res.json({ session, guardTriggered: guard.category });
      return;
    }
    session.novelSituation = null;

    // 2. Extract parameters (dual-track: zero-hallucination local + optional LLM)
    const { extracted, usedLiveLlm } = await extractPartSpecWithDualTrack(userText);
    session.llmMode = usedLiveLlm ? "live_llm" : detectLlmMode();
    if (extracted.cadPlugin) {
      session.cadPlugin = extracted.cadPlugin;
    }
    if (extracted.partName || extracted.material) {
      // Starting/changing product spec via chat clears stale manual node overrides
      session.nodeOverrides = {};
    }
    session.partSpec = mergePartSpec(session.partSpec, extracted);
    session.approvedNodes = {};
    session.lastRecalcDiff = null;

    runWorkflowFrom(session, "node1");
    const reply = await buildAssistantSummary(session);
    session.messages.push(
      createChatMessage("assistant", reply, usedLiveLlm ? "LLM+确定性引擎" : "确定性引擎")
    );

    store.save(session);
    res.json({ session });
  });

  app.post("/api/sessions/:id/fill-missing", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z.object({ fields: z.record(z.unknown()) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid fields payload" });
      return;
    }

    applyMissingFieldsAndResume(session, parsed.data.fields);
    const reply = await buildAssistantSummary(session);
    session.messages.push(createChatMessage("assistant", reply, "恢复执行"));

    store.save(session);
    res.json({ session });
  });

  app.post("/api/sessions/:id/approve", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        nodeId: NodeIdSchema,
        decision: z.enum(["APPROVE_WITH_NOTE", "MODIFY_AND_RERUN"]),
        approver: z.string().optional(),
        note: z.string().min(1, "请填写工程审批/变更说明"),
        patch: z.record(z.unknown()).optional(),
        saveToKb: z.boolean().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid approval request" });
      return;
    }

    if (parsed.data.saveToKb) {
      const n1 = session.nodes.node1.deliverable;
      saveLearnedCase({
        title: `${n1?.partName ?? session.title} · ${parsed.data.nodeId.toUpperCase()} 专家审定经验`,
        keywords: [
          n1?.partName ?? session.title,
          n1?.materialKey ?? session.partSpec.material ?? "",
          ...(session.partSpec.specialProcessNotes ?? []),
          parsed.data.nodeId,
        ].filter(Boolean),
        nodeId: parsed.data.nodeId,
        scenarioType: session.novelSituation ? "SPECIAL_PROCESS" : "TRIAL_EXPERIENCE",
        engineeringJudgment: parsed.data.note,
        approver: parsed.data.approver,
      });
    }
    session.novelSituation = null;

    resolvePendingApproval(session, parsed.data);
    const reply = await buildAssistantSummary(session);
    session.messages.push(createChatMessage("assistant", reply, "审批回执"));

    store.save(session);
    res.json({ session });
  });

  // SSE Live Streaming State Machine Endpoint (observable IN_PROGRESS + ReAct trace + transitions)
  app.post("/api/sessions/:id/stream", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    const bodyParsed = z
      .object({
        action: z
          .enum(["run", "advance", "run_remaining", "message", "fill_missing", "approve"])
          .default("run"),
        executionMode: z.enum(["step", "auto"]).optional(),
        startNodeId: NodeIdSchema.optional(),
        content: z.string().optional(),
        fields: z.record(z.unknown()).optional(),
        approval: z
          .object({
            nodeId: NodeIdSchema,
            decision: z.enum(["APPROVE_WITH_NOTE", "MODIFY_AND_RERUN"]),
            approver: z.string().optional(),
            note: z.string().min(1),
            patch: z.record(z.unknown()).optional(),
            saveToKb: z.boolean().optional(),
          })
          .optional(),
      })
      .safeParse(req.body ?? {});

    if (!bodyParsed.success) {
      res.status(400).json({ error: "无效的流式执行请求参数" });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const { action, content, fields, approval, executionMode } = bodyParsed.data;
      if (executionMode) {
        session.executionMode = executionMode;
      }
      const nextPendingNode: NodeId =
        NODE_ORDER.find((nid) => session.nodes[nid].status === "PENDING") ?? "node6";
      let startFrom: NodeId = bodyParsed.data.startNodeId ?? "node1";
      let effectiveMode: "step" | "auto" = executionMode ?? session.executionMode ?? "auto";

      if (action === "advance") {
        startFrom = bodyParsed.data.startNodeId ?? nextPendingNode;
        effectiveMode = "step";
      } else if (action === "run_remaining") {
        startFrom = bodyParsed.data.startNodeId ?? nextPendingNode;
        effectiveMode = "auto";
      } else if (action === "message") {
        const userText = (content ?? "").trim();
        session.messages.push(createChatMessage("user", userText));
        const guard = checkIntentGuard(userText);
        if (!guard.allowed) {
          session.novelSituation = guard.novelSituation ?? null;
          session.messages.push(createChatMessage("assistant", guard.reply!, guard.badge));
          store.save(session);
          sendEvent({ type: "done", session, guardTriggered: guard.category });
          res.end();
          return;
        }
        session.novelSituation = null;
        const { extracted, usedLiveLlm } = await extractPartSpecWithDualTrack(userText);
        session.llmMode = usedLiveLlm ? "live_llm" : detectLlmMode();
        if (extracted.cadPlugin) session.cadPlugin = extracted.cadPlugin;
        if (extracted.partName || extracted.material) session.nodeOverrides = {};
        session.partSpec = mergePartSpec(session.partSpec, extracted);
        session.approvedNodes = {};
        session.lastRecalcDiff = null;
        startFrom = "node1";
      } else if (action === "fill_missing" && fields) {
        const patch: Record<string, unknown> = {};
        const dims: Record<string, number> = { ...(session.partSpec.dimensionsMm ?? {}) };
        for (const [k, v] of Object.entries(fields)) {
          if (v === "" || v === undefined || v === null) continue;
          if (k === "dimensionsMm.length") dims.length = Number(v);
          else if (k === "dimensionsMm.width") dims.width = Number(v);
          else if (k === "dimensionsMm.height") dims.height = Number(v);
          else if (
            [
              "nominalWallMm",
              "minWallMm",
              "maxWallMm",
              "draftAngleDeg",
              "ribThicknessMm",
              "ribHeightMm",
              "innerFilletMm",
              "annualVolume",
              "expectedLifeShots",
              "cavityCount",
              "textureDepthMm",
              "gfPercent",
              "targetToleranceMm",
            ].includes(k)
          ) {
            patch[k] = Number(v);
          } else {
            patch[k] = v;
          }
        }
        if (Object.keys(dims).length > 0) patch.dimensionsMm = dims;
        session.partSpec = mergePartSpec(session.partSpec, patch);
        session.nodeOverrides.node1 = undefined;
        session.approvedNodes = {};
        session.novelSituation = null;
        session.messages.push(
          createChatMessage(
            "user",
            `已通过表单补全工程参数：${Object.entries(fields)
              .map(([k, v]) => `${k}=${v}`)
              .join("，")}`,
            "表单补全"
          )
        );
        startFrom = "node1";
      } else if (action === "approve" && approval) {
        if (approval.saveToKb) {
          const n1 = session.nodes.node1.deliverable;
          const specialNotes = session.partSpec.specialProcessNotes ?? [];
          saveLearnedCase({
            title:
              specialNotes.length > 0
                ? `${n1?.partName ?? session.title} · ${specialNotes.join("+")}（已毕业规范）`
                : `${n1?.partName ?? session.title} · ${approval.nodeId.toUpperCase()} 专家审定经验`,
            keywords: [
              n1?.partName ?? session.title,
              n1?.materialKey ?? session.partSpec.material ?? "",
              ...specialNotes,
              ...(specialNotes.some((s) => /TPE|包胶/.test(s)) ? ["TPE", "包胶", "密封唇"] : []),
              ...(specialNotes.some((s) => /微发泡|MuCell/.test(s)) ? ["微发泡", "MuCell"] : []),
              approval.nodeId,
            ].filter(Boolean),
            nodeId: approval.nodeId,
            scenarioType:
              specialNotes.length > 0 || session.novelSituation
                ? "SPECIAL_PROCESS"
                : "TRIAL_EXPERIENCE",
            engineeringJudgment: approval.note,
            graduated: true,
            policyPatch: extractPolicyPatchFromText(approval.note),
            approver: approval.approver,
          });
        }
        session.novelSituation = null;
        session.approvalHistory.push({
          id: `${Date.now()}`,
          nodeId: approval.nodeId,
          decision: approval.decision,
          approver: approval.approver?.trim() || "主责模具工程师",
          note: approval.note,
          appliedPatch: approval.patch,
          timestamp: new Date().toISOString(),
        });
        if (approval.decision === "APPROVE_WITH_NOTE") {
          session.approvedNodes[approval.nodeId] = true;
          session.messages.push(
            createChatMessage(
              "system",
              `【人工审批放行】${approval.approver ?? "主责工程师"} 签核 ${approval.nodeId.toUpperCase()}（${approval.note}）${approval.saveToKb ? " · 已同步沉淀至企业经验库" : ""}`,
              "特批放行"
            )
          );
        } else {
          if (approval.patch) {
            if (approval.nodeId === "node1") {
              session.partSpec = mergePartSpec(session.partSpec, approval.patch);
              session.nodeOverrides.node1 = undefined;
            } else {
              session.nodeOverrides[approval.nodeId] = {
                ...(session.nodeOverrides[approval.nodeId] ?? {}),
                ...approval.patch,
              } as never;
            }
          }
          session.approvedNodes[approval.nodeId] = false;
          session.messages.push(
            createChatMessage(
              "system",
              `【结构变更打回重算】已应用整改参数（${approval.note}），从 ${approval.nodeId.toUpperCase()} 重新执行状态机。`,
              "整改打回"
            )
          );
        }
        startFrom = approval.nodeId;
      }

      await runWorkflowStreaming(
        session,
        startFrom,
        (ev) => {
          if (ev.type !== "done") {
            sendEvent(ev);
          }
        },
        { executionMode: effectiveMode }
      );

      const reply = await buildAssistantSummary(session);
      session.messages.push(
        createChatMessage(
          "assistant",
          reply,
          session.llmMode === "live_llm" ? "LLM+确定性流式引擎" : "ReAct 流式引擎"
        )
      );
      store.save(session);
      sendEvent({ type: "done", session });
    } catch (err) {
      sendEvent({
        type: "error",
        error: err instanceof Error ? err.message : "流式状态机执行异常",
      });
    } finally {
      res.end();
    }
  });

  app.patch("/api/sessions/:id/nodes/:nodeId", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const nodeParsed = NodeIdSchema.safeParse(req.params.nodeId);
    if (!nodeParsed.success) {
      res.status(400).json({ error: `Invalid nodeId: ${req.params.nodeId}` });
      return;
    }
    const bodyParsed = z.object({ patch: z.record(z.unknown()) }).safeParse(req.body);
    if (!bodyParsed.success) {
      res.status(400).json({ error: "Missing patch object" });
      return;
    }

    try {
      applyNodeOverrideAndRecalculate(session, nodeParsed.data, bodyParsed.data.patch);
      store.save(session);
      res.json({ session, diff: session.lastRecalcDiff });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "参数修改校验失败" });
    }
  });

  app.post("/api/sessions/:id/rollback", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z.object({ snapshotId: z.string().min(1) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "请提供有效的 snapshotId" });
      return;
    }
    try {
      rollbackToSnapshot(session, parsed.data.snapshotId);
      store.save(session);
      res.json({ session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "快照回溯失败" });
    }
  });

  app.post("/api/sessions/:id/override-rule", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        nodeId: NodeIdSchema,
        ruleCode: z.string().optional(),
        ruleTitle: z.string().optional(),
        rationale: z.string().min(2, "请简述一条工程实测依据"),
        approver: z.string().optional(),
        saveToKb: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "专家覆盖参数无效" });
      return;
    }
    try {
      applyExpertRuleOverride(session, parsed.data);
      store.save(session);
      res.json({ session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "专家规则覆盖失败" });
    }
  });

  app.get("/api/freecad/status", (_req, res) => {
    const status = detectLocalFreeCadStatus();
    res.json({ status });
  });

  app.get("/api/freecad/addon-zip", (_req, res) => {
    const zipBuf = buildFreeCadAddonZipBuffer();
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="MoldAgentBridge-FreeCAD-Addon.zip"'
    );
    res.send(zipBuf);
  });

  app.get("/api/sessions/:id/meta", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    res.json({
      sessionId: session.sessionId,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
      verdict: session.lastRecalcDiff?.verdict ?? null,
    });
  });

  app.get("/api/sessions/:id/freecad/live-script", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const scope = req.query.scope === "stage" ? "stage" : "all";
    const rawMode = typeof req.query.assemblyMode === "string" ? req.query.assemblyMode : "open_showcase";
    const assemblyMode =
      rawMode === "closed" || rawMode === "part_only" || rawMode === "open_showcase"
        ? rawMode
        : "open_showcase";
    const serverUrl = `${req.protocol}://${req.get("host") ?? "127.0.0.1:3001"}`;
    const generated = generateFreeCadMoldScript(session, {
      scope,
      assemblyMode,
      serverUrl,
    });
    res.setHeader("Content-Type", "text/x-python; charset=utf-8");
    res.send(generated.script);
  });

  app.post("/api/sessions/:id/freecad/pull-back", (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        partL: z.number().positive().optional(),
        partW: z.number().positive().optional(),
        partH: z.number().positive().optional(),
        wallT: z.number().positive().optional(),
        stockMargin: z.number().positive().optional(),
        sliderHeadW: z.number().positive().optional(),
        lifterQty: z.number().min(0).max(24).optional(),
        sharedEjectMm: z.number().positive().optional(),
        coolDiaMm: z.number().positive().optional(),
        coolLoops: z.number().positive().optional(),
        gateCount: z.number().min(1).max(16).optional(),
        reliefOffsetMm: z.number().positive().optional(),
        assemblyMode: z.enum(["open_showcase", "closed", "part_only"]).optional(),
        openFactorOverride: z.number().min(0).max(2.5).optional(),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      res.status(400).json({ error: "FreeCAD 回传参数格式无效，请检查表格内是否为正数" });
      return;
    }

    try {
      const serverUrl = `${req.protocol}://${req.get("host") ?? "127.0.0.1:3001"}`;
      const result = applyFreeCadPullBackAndReview(session, {
        ...parsed.data,
        serverUrl,
      });
      store.save(session);
      res.json({ result, session });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "FreeCAD 回传审查重算失败",
      });
    }
  });

  app.post("/api/sessions/:id/freecad/sync", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        scope: z.enum(["stage", "all"]).default("all"),
        maxNodeId: NodeIdSchema.optional(),
        stepFilePath: z.string().optional(),
        assemblyMode: z.enum(["open_showcase", "closed", "part_only"]).optional(),
        exploded: z.boolean().optional(),
        openInGui: z.boolean().optional(),
        outputDir: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid FreeCAD sync request parameters" });
      return;
    }
    try {
      const serverUrl = `${req.protocol}://${req.get("host") ?? "127.0.0.1:3001"}`;
      const result = await syncSessionToLocalFreeCad(session, {
        ...parsed.data,
        serverUrl,
      });
      res.json({ result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "FreeCAD 3D 装配构建失败",
      });
    }
  });

  app.get("/api/catia/status", async (_req, res) => {
    const status = await detectLocalCatiaStatus();
    res.json({ status });
  });

  app.post("/api/sessions/:id/catia/sync", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        scope: z.enum(["stage", "all"]).default("all"),
        maxNodeId: NodeIdSchema.optional(),
        stepFilePath: z.string().optional(),
        outputDir: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid CATIA sync request parameters" });
      return;
    }
    try {
      const result = await syncSessionToLocalCatia(session, parsed.data);
      res.json({ result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "CATIA V5 同步构建失败",
      });
    }
  });

  app.get("/api/sessions/:id/export/:format", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const format = req.params.format.toLowerCase();

    if (format === "fcmacro") {
      const scope = req.query.scope === "stage" ? "stage" : "all";
      const rawMaxNode = typeof req.query.maxNodeId === "string" ? req.query.maxNodeId : undefined;
      const maxNodeId =
        rawMaxNode && NODE_ORDER.includes(rawMaxNode as NodeId)
          ? (rawMaxNode as NodeId)
          : undefined;
      const stepFilePath =
        typeof req.query.stepFilePath === "string" ? req.query.stepFilePath : undefined;
      const rawMode = typeof req.query.assemblyMode === "string" ? req.query.assemblyMode : undefined;
      const assemblyMode =
        rawMode === "closed" || rawMode === "part_only" || rawMode === "open_showcase"
          ? rawMode
          : req.query.exploded === "0"
            ? "closed"
            : "open_showcase";

      const generated = generateFreeCadMoldScript(session, {
        scope,
        maxNodeId,
        stepFilePath,
        assemblyMode,
      });
      res.setHeader("Content-Type", "text/x-python; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${session.sessionId}-cowl-grille-freecad.FCMacro"`
      );
      res.send(generated.script);
      return;
    }

    if (format === "fcstd" || format === "step") {
      const scope = req.query.scope === "stage" ? "stage" : "all";
      const rawMaxNode = typeof req.query.maxNodeId === "string" ? req.query.maxNodeId : undefined;
      const maxNodeId =
        rawMaxNode && NODE_ORDER.includes(rawMaxNode as NodeId)
          ? (rawMaxNode as NodeId)
          : undefined;
      const stepFilePath =
        typeof req.query.stepFilePath === "string" ? req.query.stepFilePath : undefined;
      const rawMode = typeof req.query.assemblyMode === "string" ? req.query.assemblyMode : undefined;
      const assemblyMode =
        rawMode === "closed" || rawMode === "part_only" || rawMode === "open_showcase"
          ? rawMode
          : req.query.exploded === "0"
            ? "closed"
            : "open_showcase";

      const built = await syncSessionToLocalFreeCad(session, {
        scope,
        maxNodeId,
        stepFilePath,
        assemblyMode,
        openInGui: false,
      });
      const filePath = format === "fcstd" ? built.fcstdPath : built.stepPath;
      if (!filePath) {
        res.status(503).json({
          error: built.error ?? built.message ?? "本机未检测到 FreeCAD 内核，无法直接编译导出实体文件",
        });
        return;
      }
      const ext = format === "fcstd" ? "FCStd" : "step";
      res.download(filePath, `${session.sessionId}-cowl-grille-${assemblyMode}.${ext}`);
      return;
    }

    if (format === "catscript" || format === "catvbs") {
      const scope = req.query.scope === "stage" ? "stage" : "all";
      const rawMaxNode = typeof req.query.maxNodeId === "string" ? req.query.maxNodeId : undefined;
      const maxNodeId =
        rawMaxNode && NODE_ORDER.includes(rawMaxNode as NodeId)
          ? (rawMaxNode as NodeId)
          : undefined;
      const stepFilePath =
        typeof req.query.stepFilePath === "string" ? req.query.stepFilePath : undefined;

      const generated = generateCatiaV5AssemblyScript(session, {
        scope,
        maxNodeId,
        stepFilePath,
        standaloneVbs: format === "catvbs",
      });

      const ext = format === "catvbs" ? "catvbs" : "CATScript";
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${session.sessionId}-catia-v5-mold.${ext}"`
      );
      if (format === "catvbs") {
        // UTF-16LE with BOM ensures Windows cscript.exe handles Unicode part names cleanly
        const crlf = generated.script.replace(/\r?\n/g, "\r\n");
        const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(crlf, "utf16le")]);
        res.setHeader("Content-Type", "application/octet-stream");
        res.send(buf);
      } else {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.send(generated.script.replace(/\r?\n/g, "\r\n"));
      }
      return;
    }

    if (format === "nx-open") {
      const pyScript = generateNxOpenPythonScript(session);
      res.setHeader("Content-Type", "text/x-python; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${session.sessionId}-ug-nxopen-plugin.py"`
      );
      res.send(pyScript);
      return;
    }

    if (format === "dfm-html" || format === "dfm-md") {
      const fmt = format === "dfm-md" ? "md" : "html";
      const report = generateOemDfmReport(session, fmt);
      res.setHeader(
        "Content-Type",
        fmt === "md" ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8"
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${session.sessionId}-oem-dfm-report.${fmt}"`
      );
      res.send(report);
      return;
    }

    if (format === "csv") {
      const bom =
        session.nodes.node6.deliverable?.bomItems ?? session.liveBomItems ?? [];
      const header = ["序号", "零件名称", "所属系统", "数量", "材质与硬度", "规格备注", "来源归属"];
      const escapeCsv = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
      const rows = [
        header.map(escapeCsv).join(","),
        ...bom.map((b) =>
          [b.itemNo, b.partName, b.system, b.qty, b.materialAndHardness, b.specNote, b.sourceTag]
            .map(escapeCsv)
            .join(",")
        ),
      ];
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${session.sessionId}-mold-bom.csv"`
      );
      res.send("\uFEFF" + rows.join("\r\n"));
      return;
    }

    if (format === "cad-payload") {
      const payload = {
        sessionId: session.sessionId,
        partName: session.nodes.node1.deliverable?.partName ?? session.title,
        cadPlugin: session.cadPlugin,
        exportedAt: new Date().toISOString(),
        corePullPayload: session.nodes.node2.deliverable?.cadPluginPayload ?? null,
        coolingPayload: session.nodes.node4.deliverable?.cadPluginPayload ?? null,
      };
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${session.sessionId}-${session.cadPlugin.toLowerCase()}-cad-payload.json"`
      );
      res.send(JSON.stringify(payload, null, 2));
      return;
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${session.sessionId}-engineering-report.json"`
    );
    res.send(JSON.stringify(session, null, 2));
  });

  // V7.0: Post-Delivery Natural-Language Refinement Self-Loop (终审自然语言改进自循环 · 真双轨 LLM + 确定性引擎)
  app.post("/api/sessions/:id/refine", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        instruction: z.string().min(2, "请输入改进需求描述"),
        autoOptimize: z.boolean().optional(),
        saveEvolutionToKb: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "改进请求参数无效" });
      return;
    }
    try {
      const result = await runPostDeliveryRefinementLoop(session, parsed.data.instruction, {
        autoOptimize: parsed.data.autoOptimize,
        saveEvolutionToKb: parsed.data.saveEvolutionToKb,
      });
      store.save(result.session);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "自循环重算失败" });
    }
  });

  // V7.0: Explicit 4-Agent Adversarial Review, Auto-Heal & Self-Evolution (真双轨 LLM + 确定性引擎)
  app.post("/api/sessions/:id/multi-agent-evolve", async (req, res) => {
    const session = store.get(req.params.id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }
    const parsed = z
      .object({
        autoOptimize: z.boolean().optional(),
        saveEvolutionToKb: z.boolean().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "多 Agent 进化参数无效" });
      return;
    }
    try {
      const evolution = await runMultiAgentSelfEvolution(session, {
        autoOptimize: parsed.data.autoOptimize ?? true,
        saveEvolutionToKb: parsed.data.saveEvolutionToKb ?? true,
      });
      const engineBadge =
        evolution.poweredBy === "live_llm"
          ? `Live LLM (${evolution.modelName ?? "API"})`
          : "离线确定性引擎";
      session.messages.push(
        createChatMessage(
          "system",
          `**🤖 多 Agent 对抗审查与自进化完成（Gen ${evolution.generation} · 评分 ${evolution.initialScore} → ${evolution.finalScore}/100 · ${engineBadge}）**\n` +
            `• 设计 Agent → 审查 Agent → 优化 Agent → 进化 Agent 已完成 2 轮收敛博弈，当前经验库共沉淀 **${evolution.evolvedRuleCount}** 条工程策略。`,
          `4-Agent · Gen ${evolution.generation}`,
          evolution.converged ? "PASS" : "WARN"
        )
      );
      store.save(session);
      res.json({ session, evolution });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "多 Agent 进化执行失败" });
    }
  });

  // Production / Docker SPA static serving when frontend/dist exists
  const __srvDir = path.dirname(fileURLToPath(import.meta.url));
  const frontendDistDir = path.resolve(__srvDir, "../../frontend/dist");
  if (process.env.NODE_ENV === "production" && fs.existsSync(frontendDistDir)) {
    app.use(express.static(frontendDistDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDistDir, "index.html"));
    });
  }

  return app;
}

const isMainEntry =
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));

if (isMainEntry) {
  const port = Number(process.env.PORT ?? 3001);
  const app = createApp({ persistToDisk: true });
  app.listen(port, "127.0.0.1", () => {
    console.log(
      `[MoldAgent Studio] Backend listening on http://127.0.0.1:${port} (LLM mode: ${detectLlmMode()})`
    );
  });
}
