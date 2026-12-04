import crypto from "node:crypto";
import {
  NODE_ORDER,
  type AppliedLearnedPolicy,
  type LearnedCaseItem,
  type NodeId,
  type ReasoningStep,
  type StateTransitionEdge,
  type WorkflowSession,
} from "@mold-agent/shared";
import { evaluateNode1Dfm } from "../engine/node1Dfm.js";
import { evaluateNode2CorePull } from "../engine/node2CorePull.js";
import { evaluateNode3Ejection } from "../engine/node3Ejection.js";
import { evaluateNode4Cooling } from "../engine/node4Cooling.js";
import { evaluateNode5Gating } from "../engine/node5Gating.js";
import { evaluateNode6VentingDelivery } from "../engine/node6VentingDelivery.js";
import { computeProgressiveBom } from "../engine/progressiveBom.js";
import {
  resolveLearnedPolicyForQuery,
  retrieveRelevantCases,
} from "../engine/experienceStore.js";
import { evaluateNovelSpecialProcess } from "../engine/novelCaseReasoner.js";
import { callOpenAiCompatible, detectLlmMode } from "../llm/adapter.js";
import {
  computeReviewMilestones,
  mergePartSpec,
  recordSnapshot,
  resetDownstreamPending,
} from "./stateMachine.js";

export type StreamEvent =
  | { type: "node_start"; nodeId: NodeId; status: "IN_PROGRESS"; title: string }
  | { type: "trace"; step: ReasoningStep }
  | { type: "transition"; edge: StateTransitionEdge }
  | { type: "session_update"; session: WorkflowSession }
  | { type: "done"; session: WorkflowSession };

function nowIso(): string {
  return new Date().toISOString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function maybeLlmInsight(
  nodeTitle: string,
  facts: string,
  ragHits: LearnedCaseItem[],
  appliedPolicies: AppliedLearnedPolicy[]
): Promise<string | null> {
  if (detectLlmMode() !== "live_llm") return null;
  const ragBlock =
    ragHits.length > 0
      ? `\n\n【本厂历史试模/经验库检索命中】\n${ragHits
          .map((h) => `- [${h.id}] ${h.title}（${h.graduated ? "已毕业规范" : "参考案例"}）：${h.engineeringJudgment}`)
          .join("\n")}`
      : "";
  const policyBlock =
    appliedPolicies.length > 0
      ? `\n\n【本系统已自动生效的经验规则补丁】\n${appliedPolicies
          .map((p) => `- ${p.summary}：${p.detail}`)
          .join("\n")}`
      : "";

  return callOpenAiCompatible(
    "你是资深汽车注塑模具主责总工（精通 UG NX Open、维特 VTE 外挂与 CATIA Knowledgeware）。请结合确定性工具算出的工程事实与注入的【本厂历史试模经验库命中片段】，用 1–2 句凝练专业的中文给出本系统的风险判断与工程权衡建议；若命中厂内教训请明确引用。严禁修改或重算任何数字！",
    `${nodeTitle}\n确定性事实摘要：${facts}${ragBlock}${policyBlock}`,
    false
  );
}

/**
 * V4.0 Live Observable 6-System Streaming State Machine:
 * Supports BOTH:
 * - step mode (default in UI): executes ONE system cleanly, renders its dedicated sheet, saves snapshot, waits for engineer confirmation to advance.
 * - auto mode: streams through all remaining systems continuously (pausing only on HITL / missing fields / novel ungraduated process).
 */
export async function runWorkflowStreaming(
  session: WorkflowSession,
  startNodeId: NodeId,
  emit: (ev: StreamEvent) => void,
  options?: { stepDelayMs?: number; executionMode?: "step" | "auto"; maxNodeIndex?: number }
): Promise<WorkflowSession> {
  const delayMs = options?.stepDelayMs ?? 170;
  const mode = options?.executionMode ?? session.executionMode ?? "auto";
  const startIndex = NODE_ORDER.indexOf(startNodeId);
  const stopIndex =
    options?.maxNodeIndex !== undefined
      ? Math.min(NODE_ORDER.length - 1, options.maxNodeIndex)
      : mode === "step"
        ? startIndex
        : NODE_ORDER.length - 1;

  session.pendingInterrupt = null;
  session.llmMode = detectLlmMode();

  if (startIndex === 0) {
    session.reasoningTrace = [];
    session.transitions = [];
    session.appliedLearnedPolicies = [];
  } else {
    session.appliedLearnedPolicies = (session.appliedLearnedPolicies ?? []).filter(
      (p) => NODE_ORDER.indexOf(p.nodeId) < startIndex
    );
  }

  const queryContext = `${session.partSpec.partName ?? ""} ${session.partSpec.material ?? ""} ${(session.partSpec.specialProcessNotes ?? []).join(" ")} ${(session.partSpec.undercuts ?? []).map((u) => u.name).join(" ")}`;
  const { mergedPatch: learnedPolicyPatch, matchedCases: policyMatchedCases } =
    resolveLearnedPolicyForQuery(queryContext);

  const pushPolicy = (entry: AppliedLearnedPolicy) => {
    session.appliedLearnedPolicies = session.appliedLearnedPolicies ?? [];
    if (!session.appliedLearnedPolicies.some((p) => p.caseId === entry.caseId && p.nodeId === entry.nodeId && p.kind === entry.kind)) {
      session.appliedLearnedPolicies.push(entry);
    }
  };

  const pushStep = (
    nodeId: NodeId,
    phase: ReasoningStep["phase"],
    title: string,
    content: string,
    extra?: { confidencePct?: number; source?: string }
  ) => {
    const step: ReasoningStep = {
      id: crypto.randomUUID(),
      nodeId,
      phase,
      title,
      content,
      confidencePct: extra?.confidencePct,
      source: extra?.source,
      timestamp: nowIso(),
    };
    session.reasoningTrace.push(step);
    emit({ type: "trace", step });
  };

  const pushTransition = (
    from: string,
    to: string,
    condition: string,
    status: StateTransitionEdge["status"]
  ) => {
    const edge: StateTransitionEdge = {
      from,
      to,
      condition,
      status,
      timestamp: nowIso(),
    };
    session.transitions.push(edge);
    emit({ type: "transition", edge });
  };

  for (let i = startIndex; i <= stopIndex; i++) {
    const nodeId = NODE_ORDER[i];
    const nodeState = session.nodes[nodeId];
    const ts = nowIso();

    nodeState.status = "IN_PROGRESS";
    emit({ type: "node_start", nodeId, status: "IN_PROGRESS", title: nodeState.title });
    emit({ type: "session_update", session });
    await sleep(delayMs);

    if (nodeId === "node1") {
      pushStep(
        "node1",
        "THOUGHT",
        "启动 01 成型与分型分模（摆正开模轴 · 斜率分色 · 分模二分法 AI 排错）",
        `解析产品「${session.partSpec.partName ?? "待补全"}」（${session.partSpec.material ?? "待定"}），对齐 +Z 开模轴、校核 DFM 与各向异性放缩，并扫描分型面缝隙/变形故障点。`
      );
      await sleep(delayMs);

      const ragHits = retrieveRelevantCases(queryContext, "node1", 2);
      if (ragHits.length > 0) {
        pushStep(
          "node1",
          "RETRIEVE",
          `企业经验库命中 ${ragHits.length} 条成型/分型历史记录`,
          ragHits.map((h) => `• ${h.title}：${h.engineeringJudgment.slice(0, 72)}...`).join("\n"),
          { source: "learned_cases.json" }
        );
        await sleep(delayMs);
      }

      const n1Ov = session.nodeOverrides.node1 ?? {};
      const effectiveSpec = mergePartSpec(session.partSpec, n1Ov);
      const learnedDraftWaiver = learnedPolicyPatch.waivedDraftMinDeg;
      if (learnedDraftWaiver !== undefined && (effectiveSpec.draftAngleDeg ?? 0) >= learnedDraftWaiver) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.waivedDraftMinDeg !== undefined);
        if (src) {
          pushPolicy({
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node1",
            kind: "POLICY_AUTO_PATCH",
            summary: `✨ 已应用专家教授的厂内拔模特例规范 [#${src.id}]（≥${learnedDraftWaiver}° 放行）`,
            detail: `依据先前专家覆盖记录 [${src.id}]，当前拔模 ${effectiveSpec.draftAngleDeg}° 自动绿灯认可，不再误报。`,
          });
        }
      }
      const res = evaluateNode1Dfm(effectiveSpec, {
        fixedPartingFaultIds: n1Ov.fixedPartingFaultIds,
        partingFaultConfigs: n1Ov.partingFaultConfigs,
        stockMarginMm: n1Ov.stockMarginMm,
        moldStandard: n1Ov.moldStandard,
        moldAxisDir: n1Ov.moldAxisDir,
        holePatchPriority: n1Ov.holePatchPriority,
        waivedDraftMinDeg: learnedDraftWaiver,
      });

      if (res.unknownMaterialError) {
        nodeState.status = "BLOCKED";
        nodeState.confidencePct = 52;
        nodeState.deliverable = null;
        nodeState.formulaTraces = [];
        nodeState.risks = [
          {
            code: "UNKNOWN_MATERIAL",
            nodeId: "node1",
            severity: "BLOCK",
            alertTier: "EMAIL_TODAY",
            title: "未收录塑料牌号（低置信度拦截 · 等待专家标定）",
            detail: res.unknownMaterialError,
            recommendedAction: "请切换已收录牌号，或在左侧新材料专家标定卡录入物性反哺经验库。",
          },
        ];
        nodeState.updatedAt = ts;
        session.pendingInterrupt = {
          type: "MISSING_FIELDS",
          nodeId: "node1",
          title: "未知塑料牌号拦截（防止参数幻觉）",
          description: res.unknownMaterialError,
          missingFields: [
            {
              field: "material",
              label: "切换已收录塑料牌号",
              inputType: "select",
              options: ["PP+EPDM-TD20", "PP-TD20", "ABS", "PP", "PC", "PC+ABS", "PA66", "PA66+30%GF", "POM", "PVC"],
              hint: "请选择权威规则库内已标定收缩率与流长比的牌号",
              suggestedValue: "PC+ABS",
            },
          ],
        };
        pushTransition("NODE1", "BLOCKED_UNKNOWN_MATERIAL", "库外新材料置信度 52% < 75%", "BLOCKED");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      if (res.invalidInputErrors.length > 0) {
        nodeState.status = "BLOCKED";
        nodeState.confidencePct = 0;
        nodeState.deliverable = null;
        nodeState.risks = res.invalidInputErrors.map((msg, idx) => ({
          code: `INVALID_INPUT_${idx}`,
          nodeId: "node1",
          severity: "BLOCK",
          alertTier: "EMAIL_TODAY",
          title: "物理几何输入异常",
          detail: msg,
          recommendedAction: "请修正非法尺寸或壁厚参数后重试。",
        }));
        nodeState.updatedAt = ts;
        session.pendingInterrupt = {
          type: "MISSING_FIELDS",
          nodeId: "node1",
          title: "输入参数物理校验未通过",
          description: res.invalidInputErrors.join(" "),
          missingFields: [
            { field: "nominalWallMm", label: "公称壁厚", unit: "mm", inputType: "number", hint: "常规 1.5–3.5mm", suggestedValue: effectiveSpec.nominalWallMm ?? 2.2 },
            { field: "minWallMm", label: "最小壁厚", unit: "mm", inputType: "number", hint: "必须 ≤ 最大壁厚", suggestedValue: Math.min(effectiveSpec.minWallMm ?? 2.0, effectiveSpec.maxWallMm ?? 2.4) },
            { field: "maxWallMm", label: "最大壁厚", unit: "mm", inputType: "number", hint: "必须 ≥ 最小壁厚", suggestedValue: Math.max(effectiveSpec.minWallMm ?? 2.0, effectiveSpec.maxWallMm ?? 2.4) },
          ],
        };
        pushTransition("NODE1", "BLOCKED_INVALID_INPUT", "物理边界冲突", "BLOCKED");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      if (res.missingFields.length > 0) {
        nodeState.status = "BLOCKED";
        nodeState.confidencePct = 35;
        nodeState.deliverable = null;
        nodeState.updatedAt = ts;
        session.pendingInterrupt = {
          type: "MISSING_FIELDS",
          nodeId: "node1",
          title: `01 成型系统缺少 ${res.missingFields.length} 项核心参数，已挂起等待补全`,
          description: "为严防大模型猜测几何参数导致模具返工，请补全以下缺失字段。",
          missingFields: res.missingFields,
        };
        pushTransition("NODE1", "BLOCKED_MISSING_FIELDS", `缺少 ${res.missingFields.length} 项必需几何字段`, "BLOCKED");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      const d1 = res.deliverable!;
      const openFaults = d1.formingParting.partingFaults.filter((f) => f.status === "OPEN").length;
      pushStep(
        "node1",
        "TOOL_CALL",
        "确定性引擎 + AI 分模排错完成",
        `型腔放缩 ${d1.cavityScaling.cavityLengthMm}×${d1.cavityScaling.cavityWidthMm}mm；料块+50mm=${d1.formingParting.coreCavityBlockMm.length}×${d1.formingParting.coreCavityBlockMm.width}mm；模架 ${d1.formingParting.moldBaseModel}；分模 AI 扫描：${
          openFaults > 0 ? `定位 ${openFaults} 处缝隙/变形（替代人工二分法，支持表单一键修复）` : "分型面闭合无破面"
        }。`,
        { confidencePct: 96, source: "node1Dfm.ts" }
      );

      const llmNote = await maybeLlmInsight(
        "01 成型与分型分模",
        `产品=${d1.partName}, 材料=${d1.materialKey}, 厚薄比=${d1.wallUniformityRatio}, 放缩=${d1.cavityScaling.cavityLengthMm}x${d1.cavityScaling.cavityWidthMm}mm, 待修分模缝隙=${openFaults}处, 模架=${d1.formingParting.moldBaseModel}`,
        ragHits,
        []
      );
      if (llmNote) {
        pushStep("node1", "DECISION", "LLM 专家深度审视（融合厂内历史经验）", llmNote, {
          confidencePct: 94,
          source: "live_llm + RAG",
        });
      }

      session.nodes.node1.deliverable = d1;
      session.nodes.node1.formulaTraces = res.formulaTraces;
      session.nodes.node1.risks = res.risks;
      session.nodes.node1.revision += 1;
      session.nodes.node1.updatedAt = ts;

      const blocking = res.risks.filter((r) => r.severity === "BLOCK");
      if (blocking.length > 0 && !session.approvedNodes.node1) {
        nodeState.status = "AWAITING_APPROVAL";
        nodeState.confidencePct = 68;
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node1",
          title: `01 成型与分型检出 ${blocking.length} 项大问题红线（当天邮件报警级）`,
          description: "检测到壁厚严重不均、拔模不足、加强筋超标或深腔倒扣，请选择整改参数重跑或带备注特批。",
          risks: blocking,
        };
        pushTransition("NODE1", "HITL_APPROVAL", `检出 ${blocking.length} 项红线阻断`, "AWAITING_APPROVAL");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      nodeState.status = "COMPLETED";
      nodeState.confidencePct = 96;
      recordSnapshot(session, "01 成型与分型分模完成", "node1");
      pushTransition(
        "NODE1",
        stopIndex > i ? "NODE2" : "WAIT_STEP_CONFIRM",
        stopIndex > i ? "01 成型分模通过 → 进入 02 抽芯" : "01 成型分模表单已生成 · 等待工程师审阅推进至 02 抽芯",
        "TAKEN"
      );
      session.reviewMilestones = computeReviewMilestones(session);
      session.liveBomItems = computeProgressiveBom(session);
      emit({ type: "session_update", session });
      await sleep(delayMs);
    } else if (nodeId === "node2") {
      pushStep(
        "node2",
        "THOUGHT",
        "启动 02 抽芯系统（包裹体 · 头部≥40mm人工把关 · 后端90%外挂派生）",
        "识别 <0° 倒扣并锁死抽芯坐标轴，同时扫描特种新工艺（如微发泡 MuCell / TPE 二次包胶）是否已从企业经验库毕业。"
      );
      await sleep(delayMs);

      const ragHits = retrieveRelevantCases(queryContext, "node2", 3);
      if (ragHits.length > 0) {
        pushStep(
          "node2",
          "RETRIEVE",
          `经验库命中 ${ragHits.length} 条抽芯/特种工艺经验`,
          ragHits.map((h) => `• [${h.id}] ${h.title}${h.graduated ? "（✨已毕业）" : ""}：${h.engineeringJudgment.slice(0, 72)}...`).join("\n"),
          { source: "learned_cases.json" }
        );
        await sleep(delayMs);
      }

      const n1 = session.nodes.node1.deliverable!;
      const n2NodePolicies: AppliedLearnedPolicy[] = [];
      const effectiveN2Override = { ...(session.nodeOverrides.node2 ?? {}) };

      if (effectiveN2Override.cadPlugin === undefined && learnedPolicyPatch.defaultCadPlugin) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.defaultCadPlugin);
        effectiveN2Override.cadPlugin = learnedPolicyPatch.defaultCadPlugin;
        if (src) {
          const entry: AppliedLearnedPolicy = {
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node2",
            kind: "POLICY_AUTO_PATCH",
            summary: `外挂平台已依历史经验自动切换为 ${learnedPolicyPatch.defaultCadPlugin}`,
            detail: `依据企业经验 [${src.id}]，下次同类零件自动套用更优外挂标准件配置。`,
          };
          pushPolicy(entry);
          n2NodePolicies.push(entry);
        }
      }
      if (effectiveN2Override.forceHydraulicSlider === undefined && learnedPolicyPatch.forceHydraulicSlider) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.forceHydraulicSlider);
        effectiveN2Override.forceHydraulicSlider = true;
        if (src) {
          const entry: AppliedLearnedPolicy = {
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node2",
            kind: "POLICY_AUTO_PATCH",
            summary: "滑块驱动已依历史经验自动升级为液压油缸",
            detail: `依据企业经验 [${src.id}]，已自动启用油缸驱动防卡滞。`,
          };
          pushPolicy(entry);
          n2NodePolicies.push(entry);
        }
      }

      const res = evaluateNode2CorePull(session.partSpec, n1, effectiveN2Override);
      const d2 = res.deliverable;
      session.cadPlugin = d2.cadPlugin;
      const totalInst = d2.mechanisms.reduce((s, m) => s + m.quantity, 0);

      pushStep(
        "node2",
        "TOOL_CALL",
        "抽芯机构计算与后端 90% 外挂标准件派生完成",
        `共规划 ${d2.mechanisms.length} 类 / ${totalInst} 处抽芯机构；头部由工程师把关，后端 90% 由 ${d2.cadPlugin} 自动派生 ${d2.cadPluginPayload?.derivedParts.length ?? 0} 项标准件。`,
        { confidencePct: 95, source: "node2CorePull.ts + cadPluginDeriver.ts" }
      );

      // Check novel special process (MuCell / TPE overmold / RHCM) graduation!
      const novelRes = evaluateNovelSpecialProcess(session.partSpec);
      const isGraduatedProcess = Boolean(novelRes.graduatedCase);
      if (novelRes.graduatedCase) {
        const gCase = novelRes.graduatedCase;
        session.novelSituation = null;
        const gradEntry: AppliedLearnedPolicy = {
          caseId: gCase.id,
          caseTitle: gCase.title,
          nodeId: "node2",
          kind: "GRADUATED_PROCESS",
          summary: `✨ 已毕业应用学到的企业经验 [#${gCase.id}]：${gCase.title}`,
          detail: `历史专家「${gCase.approver}」已确认规范：${gCase.engineeringJudgment}`,
        };
        pushPolicy(gradEntry);
        n2NodePolicies.push(gradEntry);
        pushStep(
          "node2",
          "DECISION",
          `✨ 特种工艺已从企业经验库毕业（置信度 92% 绿灯直通）`,
          `已自动采纳专家对策 [${gCase.id}]：${gCase.title}，不再重复挂起打扰工程师！`,
          { confidencePct: 92, source: `learned_cases.json#${gCase.id} (Graduated)` }
        );
      } else if (novelRes.draft) {
        session.novelSituation = novelRes.draft;
        pushStep(
          "node2",
          "DECISION",
          `识别到特种工艺「${novelRes.draft.label}」（置信度 ${novelRes.draft.confidencePct}% · 请教专家）`,
          novelRes.draft.draftJudgment,
          { confidencePct: novelRes.draft.confidencePct, source: "novelCaseReasoner.ts" }
        );
        if (!session.approvedNodes.node2) {
          res.risks.push({
            code: "NOVEL_SPECIAL_PROCESS",
            nodeId: "node2",
            severity: "BLOCK",
            alertTier: "EMAIL_TODAY",
            title: `首次遇到工业特种工艺：${novelRes.draft.label}（置信度 ${novelRes.draft.confidencePct}%）`,
            detail: novelRes.draft.draftJudgment,
            recommendedAction: "请审阅 AI 推演草案并填写工艺对策（如排气/密封反压要求）；勾选入库后下次将自动毕业升至 92% 绿灯直通。",
          });
        }
      }

      const llmNote = await maybeLlmInsight(
        "02 抽芯系统",
        `共 ${d2.mechanisms.length} 类 / ${totalInst} 处倒扣, 外挂=${d2.cadPlugin}, 派生件=${d2.cadPluginPayload?.derivedParts.length ?? 0} 项`,
        ragHits,
        n2NodePolicies
      );
      if (llmNote) {
        pushStep("node2", "DECISION", "LLM 专家深度审视（融合厂内历史经验）", llmNote, {
          confidencePct: 93,
          source: "live_llm + RAG",
        });
      }

      session.nodes.node2.deliverable = d2;
      session.nodes.node2.formulaTraces = res.formulaTraces;
      session.nodes.node2.risks = res.risks;
      session.nodes.node2.revision += 1;
      session.nodes.node2.updatedAt = ts;

      const blocking = res.risks.filter((r) => r.severity === "BLOCK");
      if (blocking.length > 0 && !session.approvedNodes.node2) {
        nodeState.status = "AWAITING_APPROVAL";
        nodeState.confidencePct = novelRes.draft ? novelRes.draft.confidencePct : 72;
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node2",
          title: novelRes.draft
            ? `02 抽芯与特种工艺「${novelRes.draft.label}」待专家确认（置信度 ${novelRes.draft.confidencePct}%）`
            : `02 抽芯系统检出 ${blocking.length} 项机构红线`,
          description: novelRes.draft
            ? "首次遇到该特种工艺，系统已给出工程推演草案。请确认并沉淀至企业经验库，下次将自动 92% 绿灯毕业。"
            : "请整改抽芯机构参数或审签放行。",
          risks: blocking,
        };
        pushTransition("NODE2", "HITL_APPROVAL", novelRes.draft ? "特种新工艺首次请教专家" : "抽芯红线待审批", "AWAITING_APPROVAL");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      nodeState.status = "COMPLETED";
      nodeState.confidencePct = isGraduatedProcess ? 92 : 95;
      recordSnapshot(session, "02 抽芯系统完成（可发起 ① 备料评审）", "node2");
      pushTransition(
        "NODE2",
        stopIndex > i ? "NODE3" : "WAIT_STEP_CONFIRM",
        stopIndex > i ? "02 抽芯定型（① 备料评审就绪）→ 进入 03 顶出" : "02 抽芯表单已生成（① 备料评审就绪）· 等待推进至 03 顶出",
        "TAKEN"
      );
      session.reviewMilestones = computeReviewMilestones(session);
      session.liveBomItems = computeProgressiveBom(session);
      emit({ type: "session_update", session });
      await sleep(delayMs);
    } else if (nodeId === "node3") {
      pushStep(
        "node3",
        "THOUGHT",
        "启动 03 顶出系统（全模共用唯一顶出距离 ≤160mm · 各斜顶反算角度 ≤12°）",
        "依据 02 抽芯最大行程反算全模唯一共用顶出距离，核验 Ø12/16 主力顶杆、斜顶周圈 +5mm 余量及回针复位安全联锁。"
      );
      await sleep(delayMs);

      const n1 = session.nodes.node1.deliverable!;
      const n2 = session.nodes.node2.deliverable!;
      const res = evaluateNode3Ejection(session.partSpec, n1, n2, session.nodeOverrides.node3);
      const d3 = res.deliverable;

      pushStep(
        "node3",
        "TOOL_CALL",
        "全模共用顶距与斜顶角度反算表生成完成",
        `${d3.sharedRuleFormula}；主力顶杆 Ø${d3.pinDiameterMm}mm；顶块初稿 ${d3.ejectorBlocks.length} 组；强制接入未复位禁止合模联锁。`,
        { confidencePct: 95, source: "node3Ejection.ts" }
      );

      session.nodes.node3.deliverable = d3;
      session.nodes.node3.formulaTraces = res.formulaTraces;
      session.nodes.node3.risks = res.risks;
      session.nodes.node3.revision += 1;
      session.nodes.node3.updatedAt = ts;

      const blocking = res.risks.filter((r) => r.severity === "BLOCK");
      if (blocking.length > 0 && !session.approvedNodes.node3) {
        nodeState.status = "AWAITING_APPROVAL";
        nodeState.confidencePct = 70;
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node3",
          title: `03 顶出系统检出 ${blocking.length} 项共用顶距/杆径红线`,
          description: "请调整全模共用顶出距离或顶杆直径后重算，或签字特批。",
          risks: blocking,
        };
        pushTransition("NODE3", "HITL_APPROVAL", "顶出角度/杆径超限", "AWAITING_APPROVAL");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      nodeState.status = "COMPLETED";
      nodeState.confidencePct = 95;
      recordSnapshot(session, "03 顶出系统完成", "node3");
      pushTransition(
        "NODE3",
        stopIndex > i ? "NODE4" : "WAIT_STEP_CONFIRM",
        stopIndex > i ? "抽芯与顶出均定型 → 一次排到位 04 冷却水路" : "03 顶出表单已生成 · 等待推进至 04 冷却",
        "TAKEN"
      );
      session.reviewMilestones = computeReviewMilestones(session);
      session.liveBomItems = computeProgressiveBom(session);
      emit({ type: "session_update", session });
      await sleep(delayMs);
    } else if (nodeId === "node4") {
      pushStep(
        "node4",
        "THOUGHT",
        "启动 04 冷却系统（8.5/11.5/15 管径分级 · 随形斜水路 + 斜孔沉台）",
        "在抽芯与顶出定型后一次排到位：避让热流道假体与机构包络，为斜面水路自动生成防偏平底沉台并检索历史试模水路经验。"
      );
      await sleep(delayMs);

      const ragHits = retrieveRelevantCases(queryContext, "node4", 2);
      if (ragHits.length > 0) {
        pushStep(
          "node4",
          "RETRIEVE",
          `经验库命中 ${ragHits.length} 条冷却与翘曲收敛实录`,
          ragHits.map((h) => `• [${h.id}] ${h.title}：${h.engineeringJudgment.slice(0, 72)}...`).join("\n"),
          { source: "learned_cases.json" }
        );
        await sleep(delayMs);
      }

      const n1 = session.nodes.node1.deliverable!;
      const n2 = session.nodes.node2.deliverable!;
      const n3 = session.nodes.node3.deliverable!;
      const n4Policies: AppliedLearnedPolicy[] = [];
      const learnedCooling: { extraCoolingWells?: number; safeClearanceOverrideMm?: number } = {};

      if (learnedPolicyPatch.extraCoolingWells && learnedPolicyPatch.extraCoolingWells > 0) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.extraCoolingWells);
        learnedCooling.extraCoolingWells = learnedPolicyPatch.extraCoolingWells;
        if (src) {
          const entry: AppliedLearnedPolicy = {
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node4",
            kind: "POLICY_AUTO_PATCH",
            summary: `自动追加 +${learnedPolicyPatch.extraCoolingWells} 支 Ø18.5 深区隔水井`,
            detail: `依据 T0 试模经验 [${src.id}] 自动加强两端冷却防翘曲。`,
          };
          pushPolicy(entry);
          n4Policies.push(entry);
        }
      }
      if (learnedPolicyPatch.safeClearanceOverrideMm && session.nodeOverrides.node4?.safeClearanceMm === undefined) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.safeClearanceOverrideMm);
        learnedCooling.safeClearanceOverrideMm = learnedPolicyPatch.safeClearanceOverrideMm;
        if (src) {
          const entry: AppliedLearnedPolicy = {
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node4",
            kind: "POLICY_AUTO_PATCH",
            summary: `水路安全避让距离已依历史经验自动抬升至 ${learnedPolicyPatch.safeClearanceOverrideMm}mm`,
            detail: `依据企业经验 [${src.id}] 自动加大避让余量防钻穿。`,
          };
          pushPolicy(entry);
          n4Policies.push(entry);
        }
      }

      const res = evaluateNode4Cooling(session.partSpec, n1, n2, n3, session.nodeOverrides.node4, learnedCooling);
      const d4 = res.deliverable;
      session.cadPlugin = d4.cadPlugin;

      pushStep(
        "node4",
        "TOOL_CALL",
        "冷却水路、随形斜水路沉台与外挂配件派生完成",
        `${d4.sizeTierLabel} · Ø${d4.cooling.channelDiameterMm}mm · 距胶 ${d4.cooling.wallDistanceMm}mm (2D) · 间距 ${d4.cooling.pitchMm}mm (3–5D) · ${d4.cooling.loopCount} 回路 · ${d4.inclinedChannels.length} 组随形斜水路（均配置防偏沉台）。`,
        { confidencePct: 95, source: "node4Cooling.ts" }
      );

      const llmNote = await maybeLlmInsight(
        "04 冷却系统",
        `管径=Ø${d4.cooling.channelDiameterMm}mm, 回路=${d4.cooling.loopCount}, 斜水路=${d4.inclinedChannels.length}组, 安全距=${d4.cooling.safeClearanceMm}mm`,
        ragHits,
        n4Policies
      );
      if (llmNote) {
        pushStep("node4", "DECISION", "LLM 专家深度审视（融合厂内历史经验）", llmNote, {
          confidencePct: 93,
          source: "live_llm + RAG",
        });
      }

      session.nodes.node4.deliverable = d4;
      session.nodes.node4.formulaTraces = res.formulaTraces;
      session.nodes.node4.risks = res.risks;
      session.nodes.node4.revision += 1;
      session.nodes.node4.updatedAt = ts;

      const blocking = res.risks.filter((r) => r.severity === "BLOCK");
      if (blocking.length > 0 && !session.approvedNodes.node4) {
        nodeState.status = "AWAITING_APPROVAL";
        nodeState.confidencePct = 70;
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node4",
          title: `04 冷却系统检出 ${blocking.length} 项安全避让红线`,
          description: "运水安全避让距离不足 8mm，请整改后重算。",
          risks: blocking,
        };
        pushTransition("NODE4", "HITL_APPROVAL", "运水安全距离不足", "AWAITING_APPROVAL");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      nodeState.status = "COMPLETED";
      nodeState.confidencePct = 95;
      recordSnapshot(session, "04 冷却系统完成（可发起 ② 粗加工评审）", "node4");
      pushTransition(
        "NODE4",
        stopIndex > i ? "NODE5" : "WAIT_STEP_CONFIRM",
        stopIndex > i ? "水路排完（② 粗加工评审就绪）→ 进入 05 浇注外部接口" : "04 冷却表单已生成（② 粗加工评审就绪）· 等待推进至 05 浇注接口",
        "TAKEN"
      );
      session.reviewMilestones = computeReviewMilestones(session);
      session.liveBomItems = computeProgressiveBom(session);
      emit({ type: "session_update", session });
      await sleep(delayMs);
    } else if (nodeId === "node5") {
      pushStep(
        "node5",
        "THOUGHT",
        "启动 05 浇注系统（外部供应商接口边界 · 假体占位与切体求差）",
        "核验外部热流道供应商假体避空、浇口位置避开 A 面与顶出区、切体布尔求差清单及 SVG 阀针时序/温控走线接口。"
      );
      await sleep(delayMs);

      const n1 = session.nodes.node1.deliverable!;
      const effectiveN5Ov = { ...(session.nodeOverrides.node5 ?? {}) };
      const n5Policies: AppliedLearnedPolicy[] = [];
      if (effectiveN5Ov.runnerType === undefined && learnedPolicyPatch.runnerTypeOverride) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.runnerTypeOverride);
        effectiveN5Ov.runnerType = learnedPolicyPatch.runnerTypeOverride;
        if (src) {
          const entry: AppliedLearnedPolicy = {
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node5",
            kind: "POLICY_AUTO_PATCH",
            summary: `浇注接口形式已依历史经验自动应用 ${learnedPolicyPatch.runnerTypeOverride}`,
            detail: `依据企业经验 [${src.id}] 自动套用热流道/浇注配置。`,
          };
          pushPolicy(entry);
          n5Policies.push(entry);
        }
      }

      const res = evaluateNode5Gating(session.partSpec, n1, effectiveN5Ov);
      const d5 = res.deliverable;

      pushStep(
        "node5",
        "TOOL_CALL",
        "外部热流道切体求差与接口校核完成",
        `${d5.runnerLabel} · ${d5.minGateCount} 点进胶 · ${d5.dummyBodyPlaceholderSpec}。`,
        { confidencePct: 96, source: "node5Gating.ts" }
      );

      session.nodes.node5.deliverable = d5;
      session.nodes.node5.formulaTraces = res.formulaTraces;
      session.nodes.node5.risks = res.risks;
      session.nodes.node5.revision += 1;
      session.nodes.node5.updatedAt = ts;

      const blocking = res.risks.filter((r) => r.severity === "BLOCK");
      if (blocking.length > 0 && !session.approvedNodes.node5) {
        nodeState.status = "AWAITING_APPROVAL";
        nodeState.confidencePct = 68;
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node5",
          title: `05 浇注接口检出 ${blocking.length} 项进胶点位红线`,
          description: "检测到外观 A 面进胶冲突，请调整浇口点位后重算。",
          risks: blocking,
        };
        pushTransition("NODE5", "HITL_APPROVAL", "外观 A 面进胶红线", "AWAITING_APPROVAL");
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      nodeState.status = "COMPLETED";
      nodeState.confidencePct = 96;
      recordSnapshot(session, "05 浇注外部接口校核完成", "node5");
      pushTransition(
        "NODE5",
        stopIndex > i ? "NODE6" : "WAIT_STEP_CONFIRM",
        stopIndex > i ? "外部热流道接口闭环 → 进入 06 排气收尾与交付" : "05 浇注接口表单已生成 · 等待推进至 06 排气收尾",
        "TAKEN"
      );
      session.reviewMilestones = computeReviewMilestones(session);
      session.liveBomItems = computeProgressiveBom(session);
      emit({ type: "session_update", session });
      await sleep(delayMs);
    } else if (nodeId === "node6") {
      pushStep(
        "node6",
        "THOUGHT",
        "启动 06 排气收尾与钢材 BOM 交付（严格遵循：先分型面避空 → 后一/二级排气）",
        "前置生成 30/55mm 分型面 1mm 避空，再匹配一级微缝排气（检索厂内试模经验自动修正）、二级导气槽、外围件刻字及全套钢材 BOM。"
      );
      await sleep(delayMs);

      const ragHits = retrieveRelevantCases(queryContext, "node6", 2);
      const n6Policies: AppliedLearnedPolicy[] = [];
      const learnedVent: { ventSiOverride?: [number, number] } = {};

      if (learnedPolicyPatch.ventSiOverride && session.nodeOverrides.node6?.primaryVentSiLow === undefined) {
        const src = policyMatchedCases.find((c) => c.policyPatch?.ventSiOverride);
        learnedVent.ventSiOverride = learnedPolicyPatch.ventSiOverride;
        if (src) {
          const entry: AppliedLearnedPolicy = {
            caseId: src.id,
            caseTitle: src.title,
            nodeId: "node6",
            kind: "POLICY_AUTO_PATCH",
            summary: `✨ 经验驱动参数自修正已生效 [#${src.id}]：一级排气自动优化为 ${learnedPolicyPatch.ventSiOverride[0]}–${learnedPolicyPatch.ventSiOverride[1]} 丝`,
            detail: `相比初始默认 2–3 丝，已依据历史试模经验 [${src.id}] 自动放宽防困气烧焦。`,
          };
          pushPolicy(entry);
          n6Policies.push(entry);
          pushStep("node6", "DECISION", entry.summary, entry.detail, {
            confidencePct: 95,
            source: `PolicyLearning#${src.id}`,
          });
        }
      }

      const n1 = session.nodes.node1.deliverable!;
      const n2 = session.nodes.node2.deliverable!;
      const n3 = session.nodes.node3.deliverable!;
      const n4 = session.nodes.node4.deliverable!;
      const n5 = session.nodes.node5.deliverable!;

      const res = evaluateNode6VentingDelivery(
        session.partSpec,
        n1,
        n2,
        n3,
        n4,
        n5,
        session.nodeOverrides.node6,
        learnedVent
      );
      const d6 = res.deliverable;

      pushStep(
        "node6",
        "TOOL_CALL",
        "先避空后排气 + 外围件 + 钢材 BOM 交付包生成完成",
        `先避空(${d6.partingRelief.offsetFromPartMm}mm 切 ${d6.partingRelief.cutDepthMm}mm) → 一级排气 ${d6.venting.primaryDepthSi[0]}–${d6.venting.primaryDepthSi[1]} 丝 → 二级间距 ${d6.venting.secondaryPitchMm[0]}–${d6.venting.secondaryPitchMm[1]}mm；主钢料 ${d6.coreCavitySteel} · 完整 BOM ${d6.bomItems.length} 项。`,
        { confidencePct: 97, source: "node6VentingDelivery.ts" }
      );

      const llmNote = await maybeLlmInsight(
        "06 排气收尾与钢材 BOM 交付",
        `避空=${d6.partingRelief.offsetFromPartMm}mm切${d6.partingRelief.cutDepthMm}mm, 一级排气=${d6.venting.primaryDepthSi.join("-")}丝, 钢材=${d6.coreCavitySteel}, BOM=${d6.bomItems.length}项`,
        ragHits,
        n6Policies
      );
      if (llmNote) {
        pushStep("node6", "DECISION", "LLM 总工最终交付审签意见（融合厂内经验）", llmNote, {
          confidencePct: 96,
          source: "live_llm + RAG",
        });
      }

      session.nodes.node6.deliverable = d6;
      session.nodes.node6.formulaTraces = res.formulaTraces;
      session.nodes.node6.risks = res.risks;
      session.nodes.node6.revision += 1;
      session.nodes.node6.updatedAt = ts;

      const blocking = res.risks.filter((r) => r.severity === "BLOCK");
      if (blocking.length > 0 && !session.approvedNodes.node6) {
        nodeState.status = "AWAITING_APPROVAL";
        nodeState.confidencePct = 70;
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node6",
          title: `06 钢材选型检出 ${blocking.length} 项磨蚀红线`,
          description: "请修正模仁钢材牌号以匹配玻纤/镜面工艺。",
          risks: blocking,
        };
        pushTransition("NODE6", "HITL_APPROVAL", "钢材与塑料磨蚀冲突", "AWAITING_APPROVAL");
        session.reviewMilestones = computeReviewMilestones(session);
        emit({ type: "session_update", session });
        emit({ type: "done", session });
        return session;
      }

      nodeState.status = "COMPLETED";
      nodeState.confidencePct = 97;
      recordSnapshot(session, "06 排气收尾与全套交付定案（③ 结构确认评审就绪）", "node6");
      pushTransition("NODE6", "END_DELIVERED", "6 大系统全部闭环 · ③ 结构确认评审就绪，可导出 NX Open (.py) 与主机厂 DFM 报告", "TAKEN");
      session.reviewMilestones = computeReviewMilestones(session);
      session.liveBomItems = computeProgressiveBom(session);
      emit({ type: "session_update", session });
    }
  }

  session.reviewMilestones = computeReviewMilestones(session);
  session.liveBomItems = computeProgressiveBom(session);
  emit({ type: "done", session });
  return session;
}
