import crypto from "node:crypto";
import {
  NODE_ORDER,
  type ApprovalRecord,
  type CadPluginTarget,
  type ChatMessage,
  type ExpertRuleOverride,
  type NodeId,
  type PartSpec,
  type ReviewMilestoneState,
  type SessionSnapshot,
  type WorkflowSession,
} from "@mold-agent/shared";
import { saveLearnedCase } from "../engine/experienceStore.js";
import { evaluateNode1Dfm } from "../engine/node1Dfm.js";
import { evaluateNode2CorePull } from "../engine/node2CorePull.js";
import { evaluateNode3Ejection } from "../engine/node3Ejection.js";
import { evaluateNode4Cooling } from "../engine/node4Cooling.js";
import { evaluateNode5Gating } from "../engine/node5Gating.js";
import { evaluateNode6VentingDelivery } from "../engine/node6VentingDelivery.js";
import { computeProgressiveBom } from "../engine/progressiveBom.js";

function nowIso(): string {
  return new Date().toISOString();
}

export function createChatMessage(
  role: ChatMessage["role"],
  content: string,
  badge?: string,
  verdict?: ChatMessage["verdict"]
): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    content,
    timestamp: nowIso(),
    badge,
    verdict,
  };
}

export function computeReviewMilestones(session: WorkflowSession): ReviewMilestoneState[] {
  const allRisks = NODE_ORDER.flatMap((id) => session.nodes[id].risks);
  const majorCount = allRisks.filter((r) => r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK").length;
  const minorCount = allRisks.filter((r) => r.alertTier !== "EMAIL_TODAY" && r.severity !== "BLOCK").length;

  const n1Done = session.nodes.node1.status === "COMPLETED";
  const n2Done = session.nodes.node2.status === "COMPLETED";
  const n4Done = session.nodes.node4.status === "COMPLETED";
  const n6Done = session.nodes.node6.status === "COMPLETED";

  const m1Major = [...session.nodes.node1.risks, ...session.nodes.node2.risks].filter(
    (r) => r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK"
  ).length;
  const m1Minor = [...session.nodes.node1.risks, ...session.nodes.node2.risks].filter(
    (r) => r.alertTier !== "EMAIL_TODAY" && r.severity !== "BLOCK"
  ).length;

  const m2Major = [...session.nodes.node3.risks, ...session.nodes.node4.risks].filter(
    (r) => r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK"
  ).length;
  const m2Minor = [...session.nodes.node3.risks, ...session.nodes.node4.risks].filter(
    (r) => r.alertTier !== "EMAIL_TODAY" && r.severity !== "BLOCK"
  ).length;

  return [
    {
      id: "MATERIAL_PREP",
      orderNo: 1,
      title: "① 备料评审",
      triggerGate: "01 分型分模 + 02 抽芯结构拆完即备料",
      requiredNodeId: "node2",
      status: n6Done ? "SIGNED_OFF" : n2Done ? "READY" : "PENDING",
      majorEmailAlertCount: m1Major,
      minorMeetingIssueCount: m1Minor,
      summary: n2Done
        ? `模仁料块 ${session.nodes.node1.deliverable?.formingParting.coreCavityBlockMm.length}×${session.nodes.node1.deliverable?.formingParting.coreCavityBlockMm.width}mm 与 ${session.nodes.node2.deliverable?.mechanisms.length ?? 0} 类抽芯结构已定，可下发钢料与模架备料单。`
        : n1Done
          ? "01 成型分模已完成，推进完成 02 抽芯系统后即可发起备料评审。"
          : "待完成 01 成型分模与 02 抽芯系统。",
    },
    {
      id: "ROUGH_MACHINING",
      orderNo: 2,
      title: "② 粗加工评审",
      triggerGate: "粗加工前，03 顶出与 04 冷却水路排完",
      requiredNodeId: "node4",
      status: n6Done ? "SIGNED_OFF" : n4Done ? "READY" : "PENDING",
      majorEmailAlertCount: m2Major,
      minorMeetingIssueCount: m2Minor,
      summary: n4Done
        ? `共用顶距 ${session.nodes.node3.deliverable?.sharedEjectionStrokeMm}mm + Ø${session.nodes.node4.deliverable?.cooling.channelDiameterMm}mm 运水（含 ${session.nodes.node4.deliverable?.inclinedChannels.length ?? 0} 组斜水路沉台）排布闭环，可启动 CNC 粗加工。`
        : "待 03 顶出与 04 冷却系统排布完成后发起粗加工评审。",
    },
    {
      id: "STRUCTURE_FREEZE",
      orderNo: 3,
      title: "③ 结构确认评审",
      triggerGate: "05 浇注切体 + 06 避空排气与 BOM 全定案",
      requiredNodeId: "node6",
      status: n6Done ? "READY" : "PENDING",
      majorEmailAlertCount: majorCount,
      minorMeetingIssueCount: minorCount,
      summary: n6Done
        ? `整套模具结构定案（${session.nodes.node6.deliverable?.coreCavitySteel} · BOM ${session.nodes.node6.deliverable?.bomItems.length ?? 0} 项），可导出 NX Open (.py) 脚本与主机厂 DFM 报告交付。`
        : "待 05 浇注接口与 06 排气收尾全部完成后签发最终结构定案。",
    },
  ];
}

export function getExecutedFrontierIndex(session: WorkflowSession): number {
  let maxIdx = -1;
  for (let i = 0; i < NODE_ORDER.length; i++) {
    const st = session.nodes[NODE_ORDER[i]];
    if (st.deliverable !== null || st.status === "COMPLETED" || st.status === "AWAITING_APPROVAL" || st.status === "BLOCKED") {
      maxIdx = i;
    }
  }
  return maxIdx;
}

export function recordSnapshot(session: WorkflowSession, label: string, nodeId: NodeId): void {
  const frontier = Math.max(NODE_ORDER.indexOf(nodeId), getExecutedFrontierIndex(session));
  const snap: SessionSnapshot = {
    id: `snap-${crypto.randomUUID().slice(0, 6)}`,
    label,
    nodeId,
    executedUpToIndex: Math.max(0, frontier),
    timestamp: nowIso(),
    partSpec: JSON.parse(JSON.stringify(session.partSpec)) as PartSpec,
    nodeOverrides: JSON.parse(JSON.stringify(session.nodeOverrides)),
    approvedNodes: { ...session.approvedNodes },
  };
  session.snapshots = [...(session.snapshots ?? []), snap].slice(-12);
}

export function createInitialSession(options: {
  title?: string;
  partSpec?: PartSpec;
  llmMode: "live_llm" | "local_fallback";
  cadPlugin?: CadPluginTarget;
  executionMode?: "step" | "auto";
}): WorkflowSession {
  const now = nowIso();
  const cadPlugin = options.cadPlugin ?? options.partSpec?.cadPlugin ?? "VTE";

  const session: WorkflowSession = {
    sessionId: `mold-${crypto.randomUUID().slice(0, 8)}`,
    title: options.title ?? options.partSpec?.partName ?? "新建模具开发工单",
    createdAt: now,
    updatedAt: now,
    llmMode: options.llmMode,
    cadPlugin,
    executionMode: options.executionMode ?? "step",
    partSpec: { ...(options.partSpec ?? {}), cadPlugin },
    nodeOverrides: {},
    approvedNodes: {},
    nodes: {
      node1: {
        nodeId: "node1",
        title: "01 成型与分型分模",
        shortTitle: "01 成型分型",
        status: "PENDING",
        aiTiers: ["HUMAN_AI_COLLAB", "RULE_AUTO", "CAD_PLUGIN_AUTO"],
        roleTags: ["HUMAN", "HUMAN_AI", "AI_AUTO"],
        revision: 0,
        deliverable: null,
        formulaTraces: [],
        risks: [],
        updatedAt: null,
      },
      node2: {
        nodeId: "node2",
        title: "02 抽芯系统",
        shortTitle: "02 抽芯系统",
        status: "PENDING",
        aiTiers: ["HUMAN_AI_COLLAB", "CAD_PLUGIN_AUTO"],
        roleTags: ["HUMAN", "HUMAN_AI", "AI_AUTO"],
        revision: 0,
        deliverable: null,
        formulaTraces: [],
        risks: [],
        updatedAt: null,
      },
      node3: {
        nodeId: "node3",
        title: "03 顶出系统",
        shortTitle: "03 顶出系统",
        status: "PENDING",
        aiTiers: ["HUMAN_AI_COLLAB", "RULE_AUTO"],
        roleTags: ["HUMAN_AI", "AI_AUTO"],
        revision: 0,
        deliverable: null,
        formulaTraces: [],
        risks: [],
        updatedAt: null,
      },
      node4: {
        nodeId: "node4",
        title: "04 冷却系统",
        shortTitle: "04 冷却系统",
        status: "PENDING",
        aiTiers: ["CAD_PLUGIN_AUTO", "HUMAN_AI_COLLAB"],
        roleTags: ["AI_AUTO", "HUMAN_AI"],
        revision: 0,
        deliverable: null,
        formulaTraces: [],
        risks: [],
        updatedAt: null,
      },
      node5: {
        nodeId: "node5",
        title: "05 浇注系统（外部接口）",
        shortTitle: "05 浇注接口",
        status: "PENDING",
        aiTiers: ["HUMAN_OR_EXTERNAL", "RULE_AUTO"],
        roleTags: ["EXTERNAL", "HUMAN", "AI_AUTO", "HUMAN_AI"],
        revision: 0,
        deliverable: null,
        formulaTraces: [],
        risks: [],
        updatedAt: null,
      },
      node6: {
        nodeId: "node6",
        title: "06 排气收尾与交付审签",
        shortTitle: "06 排气交付",
        status: "PENDING",
        aiTiers: ["CAD_PLUGIN_AUTO", "RULE_AUTO"],
        roleTags: ["AI_AUTO", "HUMAN_AI"],
        revision: 0,
        deliverable: null,
        formulaTraces: [],
        risks: [],
        updatedAt: null,
      },
    },
    reviewMilestones: [],
    snapshots: [],
    liveBomItems: [],
    expertRuleOverrides: [],
    pendingInterrupt: null,
    approvalHistory: [],
    lastRecalcDiff: null,
    reasoningTrace: [],
    transitions: [],
    novelSituation: null,
    appliedLearnedPolicies: [],
    multiAgentEvolution: null,
    refinementHistory: [],
    messages: [],
  };
  session.reviewMilestones = computeReviewMilestones(session);
  session.liveBomItems = computeProgressiveBom(session);
  return session;
}

export function resetDownstreamPending(session: WorkflowSession, afterIndex: number): void {
  for (let i = afterIndex + 1; i < NODE_ORDER.length; i++) {
    const id = NODE_ORDER[i];
    const node = session.nodes[id];
    node.status = "PENDING";
    node.deliverable = null;
    node.formulaTraces = [];
    node.risks = [];
    node.confidencePct = undefined;
  }
}

export function mergePartSpec(base: PartSpec, patch: Partial<PartSpec>): PartSpec {
  const merged: PartSpec = {
    ...base,
    ...patch,
    dimensionsMm:
      base.dimensionsMm || patch.dimensionsMm
        ? {
            ...(base.dimensionsMm ?? {}),
            ...(patch.dimensionsMm ?? {}),
          }
        : undefined,
  };
  if (patch.undercuts !== undefined) {
    merged.undercuts = patch.undercuts;
  }
  return merged;
}

export function runWorkflowFrom(
  session: WorkflowSession,
  startNodeId: NodeId,
  options?: { maxNodeIndex?: number }
): WorkflowSession {
  const startIndex = NODE_ORDER.indexOf(startNodeId);
  const maxIndex = Math.min(NODE_ORDER.length - 1, options?.maxNodeIndex ?? NODE_ORDER.length - 1);
  session.pendingInterrupt = null;

  for (let i = startIndex; i <= maxIndex; i++) {
    const nodeId = NODE_ORDER[i];
    const ts = nowIso();

    if (nodeId === "node1") {
      const n1Ov = session.nodeOverrides.node1 ?? {};
      const effectiveSpec = mergePartSpec(session.partSpec, n1Ov);
      const hasDraftWaiver = (session.expertRuleOverrides ?? []).some(
        (o) => o.nodeId === "node1" && /DRAFT|拔模/.test(o.ruleCode + o.ruleTitle)
      );
      const res = evaluateNode1Dfm(effectiveSpec, {
        fixedPartingFaultIds: n1Ov.fixedPartingFaultIds,
        partingFaultConfigs: n1Ov.partingFaultConfigs,
        stockMarginMm: n1Ov.stockMarginMm,
        moldStandard: n1Ov.moldStandard,
        moldAxisDir: n1Ov.moldAxisDir,
        holePatchPriority: n1Ov.holePatchPriority,
        waivedDraftMinDeg: hasDraftWaiver ? effectiveSpec.draftAngleDeg : undefined,
      });

      if (res.unknownMaterialError) {
        session.nodes.node1.status = "BLOCKED";
        session.nodes.node1.deliverable = null;
        session.nodes.node1.formulaTraces = [];
        session.nodes.node1.risks = [
          {
            code: "UNKNOWN_MATERIAL",
            nodeId: "node1",
            severity: "BLOCK",
            alertTier: "EMAIL_TODAY",
            title: "未收录塑料牌号（拒绝幻觉估算）",
            detail: res.unknownMaterialError,
            recommendedAction: "请修改为规则库已收录的牌号，或通过新材料专家标定卡动态注册。",
          },
        ];
        session.nodes.node1.updatedAt = ts;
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
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }

      if (res.invalidInputErrors.length > 0) {
        session.nodes.node1.status = "BLOCKED";
        session.nodes.node1.deliverable = null;
        session.nodes.node1.formulaTraces = [];
        session.nodes.node1.risks = res.invalidInputErrors.map((msg, idx) => ({
          code: `INVALID_INPUT_${idx}`,
          nodeId: "node1",
          severity: "BLOCK",
          alertTier: "EMAIL_TODAY",
          title: "物理几何输入异常（已阻断防误算）",
          detail: msg,
          recommendedAction: "请修正非法尺寸或壁厚参数后重试。",
        }));
        session.nodes.node1.updatedAt = ts;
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
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }

      if (res.missingFields.length > 0) {
        session.nodes.node1.status = "BLOCKED";
        session.nodes.node1.deliverable = null;
        session.nodes.node1.formulaTraces = [];
        session.nodes.node1.risks = [];
        session.nodes.node1.updatedAt = ts;
        session.pendingInterrupt = {
          type: "MISSING_FIELDS",
          nodeId: "node1",
          title: `节点 1 缺少 ${res.missingFields.length} 项核心产品参数，已挂起等待补全`,
          description: "为严防大模型猜测几何参数导致模具返工，请在下方表单补全缺失字段。",
          missingFields: res.missingFields,
        };
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }

      session.nodes.node1.deliverable = res.deliverable;
      session.nodes.node1.formulaTraces = res.formulaTraces;
      session.nodes.node1.risks = res.risks;
      session.nodes.node1.revision += 1;
      session.nodes.node1.updatedAt = ts;

      const blockingRisks = res.risks.filter((r) => r.severity === "BLOCK");
      if (blockingRisks.length > 0 && !session.approvedNodes.node1) {
        session.nodes.node1.status = "AWAITING_APPROVAL";
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node1",
          title: `01 成型与分型检出 ${blockingRisks.length} 项大问题红线（需当天邮件研发或特批）`,
          description: "检测到壁厚严重不均、拔模不足、加强筋超标或深腔倒扣，请选择整改参数重跑或带备注特批。",
          risks: blockingRisks,
        };
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }
      session.nodes.node1.status = "COMPLETED";
    } else if (nodeId === "node2") {
      const n1 = session.nodes.node1.deliverable!;
      const res = evaluateNode2CorePull(session.partSpec, n1, session.nodeOverrides.node2);
      session.cadPlugin = res.deliverable.cadPlugin;
      session.nodes.node2.deliverable = res.deliverable;
      session.nodes.node2.formulaTraces = res.formulaTraces;
      session.nodes.node2.risks = res.risks;
      session.nodes.node2.revision += 1;
      session.nodes.node2.updatedAt = ts;

      const blockingRisks = res.risks.filter((r) => r.severity === "BLOCK");
      if (blockingRisks.length > 0 && !session.approvedNodes.node2) {
        session.nodes.node2.status = "AWAITING_APPROVAL";
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node2",
          title: `02 抽芯系统检出 ${blockingRisks.length} 项机构红线`,
          description: "请整改抽芯机构参数（如切换油缸驱动）或审签放行。",
          risks: blockingRisks,
        };
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }
      session.nodes.node2.status = "COMPLETED";
    } else if (nodeId === "node3") {
      const n1 = session.nodes.node1.deliverable!;
      const n2 = session.nodes.node2.deliverable!;
      const res = evaluateNode3Ejection(session.partSpec, n1, n2, session.nodeOverrides.node3);
      session.nodes.node3.deliverable = res.deliverable;
      session.nodes.node3.formulaTraces = res.formulaTraces;
      session.nodes.node3.risks = res.risks;
      session.nodes.node3.revision += 1;
      session.nodes.node3.updatedAt = ts;

      const blockingRisks = res.risks.filter((r) => r.severity === "BLOCK");
      if (blockingRisks.length > 0 && !session.approvedNodes.node3) {
        session.nodes.node3.status = "AWAITING_APPROVAL";
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node3",
          title: `03 顶出系统检出 ${blockingRisks.length} 项共用顶距/杆径红线`,
          description: "请调整全模共用顶出距离或顶杆直径后重算，或签字特批。",
          risks: blockingRisks,
        };
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }
      session.nodes.node3.status = "COMPLETED";
    } else if (nodeId === "node4") {
      const n1 = session.nodes.node1.deliverable!;
      const n2 = session.nodes.node2.deliverable!;
      const n3 = session.nodes.node3.deliverable!;
      const res = evaluateNode4Cooling(session.partSpec, n1, n2, n3, session.nodeOverrides.node4);
      session.cadPlugin = res.deliverable.cadPlugin;
      session.nodes.node4.deliverable = res.deliverable;
      session.nodes.node4.formulaTraces = res.formulaTraces;
      session.nodes.node4.risks = res.risks;
      session.nodes.node4.revision += 1;
      session.nodes.node4.updatedAt = ts;

      const blockingRisks = res.risks.filter((r) => r.severity === "BLOCK");
      if (blockingRisks.length > 0 && !session.approvedNodes.node4) {
        session.nodes.node4.status = "AWAITING_APPROVAL";
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node4",
          title: `04 冷却系统检出 ${blockingRisks.length} 项水路安全距离红线`,
          description: "运水避让距离低于 8mm 红线，请整改水路避让距离后重算。",
          risks: blockingRisks,
        };
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }
      session.nodes.node4.status = "COMPLETED";
    } else if (nodeId === "node5") {
      const n1 = session.nodes.node1.deliverable!;
      const res = evaluateNode5Gating(session.partSpec, n1, session.nodeOverrides.node5);
      session.nodes.node5.deliverable = res.deliverable;
      session.nodes.node5.formulaTraces = res.formulaTraces;
      session.nodes.node5.risks = res.risks;
      session.nodes.node5.revision += 1;
      session.nodes.node5.updatedAt = ts;

      const blockingRisks = res.risks.filter((r) => r.severity === "BLOCK");
      if (blockingRisks.length > 0 && !session.approvedNodes.node5) {
        session.nodes.node5.status = "AWAITING_APPROVAL";
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node5",
          title: `05 浇注外部接口检出 ${blockingRisks.length} 项进胶点位红线`,
          description: "禁止在外观 A 面进胶，请修改浇口位置或协商确认。",
          risks: blockingRisks,
        };
        resetDownstreamPending(session, i);
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }
      session.nodes.node5.status = "COMPLETED";
    } else if (nodeId === "node6") {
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
        session.nodeOverrides.node6
      );
      session.nodes.node6.deliverable = res.deliverable;
      session.nodes.node6.formulaTraces = res.formulaTraces;
      session.nodes.node6.risks = res.risks;
      session.nodes.node6.revision += 1;
      session.nodes.node6.updatedAt = ts;

      const blockingRisks = res.risks.filter((r) => r.severity === "BLOCK");
      if (blockingRisks.length > 0 && !session.approvedNodes.node6) {
        session.nodes.node6.status = "AWAITING_APPROVAL";
        session.pendingInterrupt = {
          type: "RISK_APPROVAL",
          nodeId: "node6",
          title: `06 排气收尾与钢材检出 ${blockingRisks.length} 项选材红线`,
          description: "请修正主模仁钢材牌号以匹配玻纤/镜面要求。",
          risks: blockingRisks,
        };
        session.reviewMilestones = computeReviewMilestones(session);
        return session;
      }
      session.nodes.node6.status = "COMPLETED";
    }
  }

  session.reviewMilestones = computeReviewMilestones(session);
  session.liveBomItems = computeProgressiveBom(session);
  return session;
}

export function applyMissingFieldsAndResume(
  session: WorkflowSession,
  fields: Record<string, unknown>
): WorkflowSession {
  const patch: Partial<PartSpec> = {};
  const dimPatch: Partial<NonNullable<PartSpec["dimensionsMm"]>> = {};

  for (const [k, rawVal] of Object.entries(fields)) {
    if (rawVal === "" || rawVal === null || rawVal === undefined) continue;
    if (k === "dimensionsMm.length") dimPatch.length = Number(rawVal);
    else if (k === "dimensionsMm.width") dimPatch.width = Number(rawVal);
    else if (k === "dimensionsMm.height") dimPatch.height = Number(rawVal);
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
        "textureDepthMm",
      ].includes(k)
    ) {
      (patch as Record<string, unknown>)[k] = Number(rawVal);
    } else {
      (patch as Record<string, unknown>)[k] = rawVal;
    }
  }
  if (Object.keys(dimPatch).length > 0) {
    patch.dimensionsMm = dimPatch;
  }

  session.partSpec = mergePartSpec(session.partSpec, patch);
  if (session.nodeOverrides.node1) {
    session.nodeOverrides.node1 = {
      fixedPartingFaultIds: session.nodeOverrides.node1.fixedPartingFaultIds,
      stockMarginMm: session.nodeOverrides.node1.stockMarginMm,
      moldStandard: session.nodeOverrides.node1.moldStandard,
    };
  }
  if (patch.partName) {
    session.title = patch.partName;
  }

  session.messages.push(
    createChatMessage("user", `【表单补全缺失参数】${JSON.stringify(fields)}`, "参数补全")
  );
  const maxIdx = session.executionMode === "step" ? 0 : NODE_ORDER.length - 1;
  runWorkflowFrom(session, "node1", { maxNodeIndex: maxIdx });
  recordSnapshot(session, "补全参数并重算 01 成型分模", "node1");
  return session;
}

export function resolvePendingApproval(
  session: WorkflowSession,
  input: {
    nodeId: NodeId;
    decision: "APPROVE_WITH_NOTE" | "MODIFY_AND_RERUN";
    approver?: string;
    note: string;
    patch?: Record<string, unknown>;
  }
): WorkflowSession {
  const approver = input.approver?.trim() || "主责模具工程师";
  const record: ApprovalRecord = {
    id: crypto.randomUUID(),
    nodeId: input.nodeId,
    decision: input.decision,
    approver,
    note: input.note,
    appliedPatch: input.patch,
    timestamp: nowIso(),
  };
  session.approvalHistory.push(record);

  if (input.decision === "APPROVE_WITH_NOTE") {
    session.approvedNodes[input.nodeId] = true;
    session.messages.push(
      createChatMessage(
        "user",
        `【HITL 特批放行 · ${input.nodeId.toUpperCase()}】审签人：${approver}；意见：${input.note}`,
        "人工特批"
      )
    );
  } else {
    session.approvedNodes[input.nodeId] = false;
    if (input.patch && Object.keys(input.patch).length > 0) {
      if (input.nodeId === "node1") {
        session.partSpec = mergePartSpec(session.partSpec, input.patch as Partial<PartSpec>);
      } else if (input.nodeId === "node2") {
        session.nodeOverrides.node2 = { ...(session.nodeOverrides.node2 ?? {}), ...input.patch };
      } else if (input.nodeId === "node3") {
        session.nodeOverrides.node3 = { ...(session.nodeOverrides.node3 ?? {}), ...input.patch };
      } else if (input.nodeId === "node4") {
        session.nodeOverrides.node4 = { ...(session.nodeOverrides.node4 ?? {}), ...input.patch };
      } else if (input.nodeId === "node5") {
        session.nodeOverrides.node5 = { ...(session.nodeOverrides.node5 ?? {}), ...input.patch };
      } else if (input.nodeId === "node6") {
        session.nodeOverrides.node6 = { ...(session.nodeOverrides.node6 ?? {}), ...input.patch };
      }
    }
    session.messages.push(
      createChatMessage(
        "user",
        `【HITL 整改打回 · ${input.nodeId.toUpperCase()}】审签人：${approver}；整改参数：${JSON.stringify(
          input.patch ?? {}
        )}；备注：${input.note}`,
        "整改重跑"
      )
    );
  }

  const targetIdx = NODE_ORDER.indexOf(input.nodeId);
  const maxIdx = session.executionMode === "step" ? targetIdx : NODE_ORDER.length - 1;
  runWorkflowFrom(session, input.nodeId, { maxNodeIndex: maxIdx });
  recordSnapshot(session, `${input.nodeId.toUpperCase()} 人工审签后状态`, input.nodeId);
  return session;
}

export function rollbackToSnapshot(session: WorkflowSession, snapshotId: string): WorkflowSession {
  const snap = (session.snapshots ?? []).find((s) => s.id === snapshotId);
  if (!snap) {
    throw new Error(`未找到历史快照 ${snapshotId}`);
  }
  session.partSpec = JSON.parse(JSON.stringify(snap.partSpec)) as PartSpec;
  session.nodeOverrides = JSON.parse(JSON.stringify(snap.nodeOverrides));
  session.approvedNodes = { ...snap.approvedNodes };
  session.lastRecalcDiff = null;
  resetDownstreamPending(session, snap.executedUpToIndex);
  runWorkflowFrom(session, "node1", { maxNodeIndex: snap.executedUpToIndex });
  session.messages.push(
    createChatMessage(
      "system",
      `【UG 步骤回溯 · Rollback】已回退至快照「${snap.label}」（恢复至 ${NODE_ORDER[snap.executedUpToIndex].toUpperCase()} 边界，后续节点已重置待推进）。`,
      "步骤回溯"
    )
  );
  return session;
}

export function applyExpertRuleOverride(
  session: WorkflowSession,
  input: {
    nodeId: NodeId;
    ruleCode?: string;
    ruleTitle?: string;
    rationale: string;
    approver?: string;
    saveToKb?: boolean;
  }
): WorkflowSession {
  const approver = input.approver?.trim() || "主责模具工程师";
  const ruleCode = input.ruleCode?.trim() || `${input.nodeId.toUpperCase()}_EXPERT_WAIVER`;
  const ruleTitle = input.ruleTitle?.trim() || `${session.nodes[input.nodeId].title} 专家特例覆盖`;

  const entry: ExpertRuleOverride = {
    id: `ovr-${crypto.randomUUID().slice(0, 6)}`,
    nodeId: input.nodeId,
    ruleCode,
    ruleTitle,
    rationale: input.rationale,
    approver,
    savedToKb: Boolean(input.saveToKb),
    createdAt: nowIso(),
  };
  session.expertRuleOverrides = [...(session.expertRuleOverrides ?? []), entry];
  session.approvedNodes[input.nodeId] = true;

  const frontier = Math.max(NODE_ORDER.indexOf(input.nodeId), getExecutedFrontierIndex(session));

  let savedCaseId: string | null = null;
  if (input.saveToKb) {
    const n1 = session.nodes.node1.deliverable;
    const policyPatch: Record<string, unknown> = {};
    if (input.nodeId === "node1" && n1 && /拔模|DRAFT/i.test(`${ruleCode} ${ruleTitle} ${input.rationale}`)) {
      policyPatch.waivedDraftMinDeg = n1.draftAngleDeg;
    }
    if (input.nodeId === "node2" && /斜顶|40mm|LIFTER/i.test(`${ruleCode} ${ruleTitle} ${input.rationale}`)) {
      policyPatch.waivedLifterMinHeadMm = 20;
    }
    const saved = saveLearnedCase({
      title: `专家特例覆盖：${n1?.partName ?? session.title} · ${ruleTitle}`,
      keywords: [
        n1?.partName ?? session.title,
        n1?.materialKey ?? session.partSpec.material ?? "",
        input.nodeId,
        "专家覆盖",
      ].filter(Boolean),
      nodeId: input.nodeId,
      scenarioType: "TRIAL_EXPERIENCE",
      engineeringJudgment: `【专家反驳并教 AI】针对「${ruleTitle}」，${approver}确认实测可行并放行：${input.rationale}`,
      graduated: true,
      policyPatch: Object.keys(policyPatch).length > 0 ? (policyPatch as never) : undefined,
      approver,
    });
    savedCaseId = saved.id;
  }

  runWorkflowFrom(session, input.nodeId, { maxNodeIndex: frontier });
  session.nodes[input.nodeId].risks = session.nodes[input.nodeId].risks.filter(
    (r) => r.code !== ruleCode && r.severity !== "WARN"
  );
  session.nodes[input.nodeId].formulaTraces = session.nodes[input.nodeId].formulaTraces.map((ft) =>
    ft.status === "WARN" || ft.status === "BLOCK"
      ? { ...ft, status: "PASS", threshold: `${ft.threshold}（✨ 专家特例已放行）` }
      : ft
  );
  session.reviewMilestones = computeReviewMilestones(session);
  session.liveBomItems = computeProgressiveBom(session);

  session.lastRecalcDiff = {
    triggeredNodeId: input.nodeId,
    triggeredAt: nowIso(),
    verdict: "PASS",
    verdictTitle: `✨ 专家特批覆盖已生效（${approver} 已确认可行${savedCaseId ? ` · 已反哺经验库 #${savedCaseId}` : ""}）`,
    verdictReasons: [`专家依据：${input.rationale}`],
    summary: `专家特批覆盖已生效：${input.rationale}`,
    preservedNodes: NODE_ORDER.slice(0, NODE_ORDER.indexOf(input.nodeId)),
    recalculatedNodes: NODE_ORDER.slice(NODE_ORDER.indexOf(input.nodeId), frontier + 1),
    changes: [
      {
        nodeId: input.nodeId,
        fieldLabel: "规则裁决状态",
        before: "AI 静态规范告警",
        after: `专家特例放行 (${approver})`,
      },
    ],
  };

  session.messages.push(
    createChatMessage(
      "system",
      `**✨ 专家特批覆盖已生效 · AI 已采纳你的工程判断**\n• **覆盖对象**：${ruleTitle}\n• **专家依据**：${input.rationale}\n${
        savedCaseId
          ? `🧠 **持续学习反哺**：已将此特例写入企业经验库 (**#${savedCaseId}**)，下次遇到同类材料与工艺条件时 AI 将自动认可，不再误报！`
          : `💡 当前工单已解除告警，可继续推进下游设计。`
      }`,
      "专家覆盖 · 已教 AI",
      "PASS"
    )
  );
  recordSnapshot(session, `${input.nodeId.toUpperCase()} 专家特例覆盖 (${approver})`, input.nodeId);
  return session;
}
