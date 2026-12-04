import type {
  LearnedCaseItem,
  LearnedPolicyPatch,
  NodeId,
  WorkflowSession,
} from "@mold-agent/shared";
import { callOpenAiCompatible } from "../llm/adapter.js";

export interface DistilledExperienceDraft {
  title: string;
  keywords: string[];
  nodeId: NodeId;
  scenarioType: LearnedCaseItem["scenarioType"];
  engineeringJudgment: string;
  policyPatch?: LearnedPolicyPatch;
  distilledBy: "live_llm" | "rule_distiller";
  sourceSummary: string;
}

export function extractPolicyPatchFromText(text: string): LearnedPolicyPatch | undefined {
  const patch: LearnedPolicyPatch = {};

  // 1. Primary venting depth in 丝 (e.g. "一级排气扩至 2.5 丝" or "排气从2丝调到2.5丝")
  const ventSiMatch = text.match(/(?:扩至|调到|改为|增至|加大到|控制为|一级排气[^\d]{0,6})(\d+(?:\.\d+)?)\s*丝/);
  if (ventSiMatch) {
    const low = Math.round(Number(ventSiMatch[1]) * 10) / 10;
    if (low >= 1.0 && low <= 5.0) {
      patch.ventSiOverride = [low, Math.round((low + 0.5) * 10) / 10];
    }
  }

  // 2. Extra deep-cavity cooling wells / baffles
  if (/补强.*水井|增设.*水井|增加.*水井|加.*隔水片/.test(text)) {
    const wellCountMatch = text.match(/(?:增设|增加|补强)\s*(\d+)\s*(?:处|个)?[^\n，,。]{0,6}水井/);
    patch.extraCoolingWells = wellCountMatch ? Math.min(8, Math.max(1, Number(wellCountMatch[1]))) : 2;
  }

  // 3. Hydraulic slider upgrade
  if (/滑块.*油缸|切油缸|改用油缸|油缸驱动/.test(text)) {
    patch.forceHydraulicSlider = true;
  }

  // 4. Default CAD plugin preference
  if (/切换.*维特|改用维特|优先.*维特|→\s*维特/.test(text)) {
    patch.defaultCadPlugin = "VTE";
  } else if (/切换.*燕秀|改用燕秀|→\s*燕秀/.test(text)) {
    patch.defaultCadPlugin = "YANXIU";
  } else if (/切换.*CATIA|改用CATIA|→\s*CATIA/i.test(text)) {
    patch.defaultCadPlugin = "CATIA_CAA";
  }

  // 5. Runner type preference
  if (/改为全热流道|切换.*全热流道|→\s*全热流道/.test(text)) {
    patch.runnerTypeOverride = "HOT_RUNNER";
  } else if (/改为常规冷流道|切换.*冷流道|→\s*常规冷流道/.test(text)) {
    patch.runnerTypeOverride = "COLD_RUNNER";
  }

  return Object.keys(patch).length > 0 ? patch : undefined;
}

const VALID_NODES: NodeId[] = ["node1", "node2", "node3", "node4", "node5", "node6"];
const VALID_TYPES: LearnedCaseItem["scenarioType"][] = [
  "SPECIAL_PROCESS",
  "CUSTOM_MATERIAL",
  "TRIAL_EXPERIENCE",
];

function inferNodeFromText(text: string): NodeId {
  if (/排气|丝|避空|钢材|模仁|P20|718H|H13|S136|BOM|氮化|硬度|吊环|刻字/i.test(text)) return "node6";
  if (/流道|浇口|进胶|熔接痕|顺序阀|SVG|切体|假体/i.test(text)) return "node5";
  if (/水路|运水|冷却|水井|隔水片|沉台|翘曲|变形/i.test(text)) return "node4";
  if (/顶针|顶杆|推板|顶块|顶白|顶出|回针|复位/i.test(text)) return "node3";
  if (/滑块|斜顶|狗窝|油缸|斜导柱|铲鸡|压条|耐磨块|烧死|拉伤|包胶|双色|TPE|微发泡/i.test(text)) return "node2";
  return "node1";
}

function inferScenarioType(text: string): LearnedCaseItem["scenarioType"] {
  if (/双色|包胶|TPE|TPV|微发泡|MuCell|急冷急热|RHCM|气辅/i.test(text)) {
    return "SPECIAL_PROCESS";
  }
  if (/新材料|牌号|物性|收缩率标定|ASA|PMMA|PEEK|PA6|PBT/i.test(text)) {
    return "CUSTOM_MATERIAL";
  }
  return "TRIAL_EXPERIENCE";
}

function extractDomainKeywords(text: string): string[] {
  const dict = [
    "汽车前窗盖",
    "前风窗",
    "雨刮盖板",
    "PP+EPDM-TD20",
    "PP-TD20",
    "PA66+30%GF",
    "PC+ABS",
    "ABS",
    "ASA",
    "PMMA",
    "TPE",
    "包胶",
    "顺序阀",
    "热流道",
    "冷流道",
    "熔接痕",
    "翘曲",
    "缩痕",
    "面差",
    "公差",
    "滑块",
    "斜顶",
    "狗窝",
    "油缸",
    "水井",
    "隔水片",
    "冷却水路",
    "排气",
    "顶针",
    "推板",
    "维特 VTE",
    "燕秀 UG",
    "CATIA",
    "H13",
    "S136",
    "718H",
    "P20",
  ];
  const found = dict.filter((k) => text.toLowerCase().includes(k.toLowerCase()));
  return Array.from(new Set(found)).slice(0, 7);
}

async function tryLlmDistill(
  sourceDescription: string,
  contextPayload: string
): Promise<Omit<DistilledExperienceDraft, "distilledBy" | "sourceSummary"> | null> {
  const systemPrompt = `你是资深注塑模具知识工程师（精通汽车外饰件模具、CATIA Knowledgeware 与 UG 维特外挂）。
请将用户提供的「改参/审批记录」或「一线试模/工艺技术文档」提炼为一条高度凝练、可复用于 RAG 检索和 SFT 训练的结构化企业模具经验，严格返回合法 JSON 对象：
{
  "title": "不超过28字的精炼经验标题",
  "keywords": ["关键词1", "关键词2", "关键词3", "关键词4"],
  "nodeId": "node1" | "node2" | "node3" | "node4" | "node5" | "node6",
  "scenarioType": "TRIAL_EXPERIENCE" | "SPECIAL_PROCESS" | "CUSTOM_MATERIAL",
  "engineeringJudgment": "80-160字的可执行工程判断与工艺对策，须保留具体数值、现象与解决措施，禁止编造原文未出现的参数"
}`;

  const raw = await callOpenAiCompatible(
    systemPrompt,
    `来源：${sourceDescription}\n\n原始内容：\n${contextPayload}`,
    true
  );
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<DistilledExperienceDraft>;
    if (!parsed.title || !parsed.engineeringJudgment) return null;
    const nodeId = VALID_NODES.includes(parsed.nodeId as NodeId)
      ? (parsed.nodeId as NodeId)
      : inferNodeFromText(`${parsed.title} ${parsed.engineeringJudgment}`);
    const scenarioType = VALID_TYPES.includes(parsed.scenarioType as LearnedCaseItem["scenarioType"])
      ? (parsed.scenarioType as LearnedCaseItem["scenarioType"])
      : inferScenarioType(`${parsed.title} ${parsed.engineeringJudgment}`);
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
      : extractDomainKeywords(`${parsed.title} ${parsed.engineeringJudgment}`);

    return {
      title: String(parsed.title).trim().slice(0, 48),
      keywords: keywords.length > 0 ? keywords : ["注塑模具", "改参经验"],
      nodeId,
      scenarioType,
      engineeringJudgment: String(parsed.engineeringJudgment).trim(),
    };
  } catch {
    return null;
  }
}

export async function distillExperienceFromSession(
  session: WorkflowSession
): Promise<DistilledExperienceDraft> {
  const n1 = session.nodes.node1.deliverable;
  const partName = n1?.partName ?? session.partSpec.partName ?? session.title;
  const mat = n1?.materialKey ?? session.partSpec.material ?? "常规塑料";
  const diff = session.lastRecalcDiff;
  const approvals = session.approvalHistory;

  const lines: string[] = [
    `产品：${partName}（材料：${mat}）`,
    n1
      ? `尺寸：${n1.dimensionsMm.length}×${n1.dimensionsMm.width}×${n1.dimensionsMm.height}mm，壁厚 ${n1.nominalWallMm}mm，产品公差 ±${n1.precisionControl.productToleranceMm}mm`
      : "",
  ];

  if (diff && diff.changes.length > 0) {
    lines.push(
      `最近局部改参（触发节点 ${diff.triggeredNodeId}）：${diff.changes
        .map((c) => `[${c.nodeId}] ${c.fieldLabel}: ${c.before} -> ${c.after}`)
        .join("；")}`
    );
  }
  if (approvals.length > 0) {
    const latest = approvals[approvals.length - 1];
    lines.push(
      `最近人工审签（${latest.nodeId} / ${latest.decision} / ${latest.approver}）：${latest.note}`
    );
  }
  if (session.partSpec.specialProcessNotes?.length) {
    lines.push(`特种工艺特征：${session.partSpec.specialProcessNotes.join("、")}`);
  }

  const contextPayload = lines.filter(Boolean).join("\n");
  const sessionPolicyPatch: LearnedPolicyPatch = {
    ...(extractPolicyPatchFromText(contextPayload) ?? {}),
  };
  if (session.nodeOverrides.node2?.cadPlugin) {
    sessionPolicyPatch.defaultCadPlugin = session.nodeOverrides.node2.cadPlugin;
  }
  if (session.nodeOverrides.node2?.forceHydraulicSlider) {
    sessionPolicyPatch.forceHydraulicSlider = true;
  }
  if (session.nodeOverrides.node5?.runnerType) {
    sessionPolicyPatch.runnerTypeOverride = session.nodeOverrides.node5.runnerType;
  }
  const finalSessionPatch =
    Object.keys(sessionPolicyPatch).length > 0 ? sessionPolicyPatch : undefined;

  const llmDraft = await tryLlmDistill("工单改参 Diff 与审批轨迹", contextPayload);
  if (llmDraft) {
    return {
      ...llmDraft,
      policyPatch: finalSessionPatch,
      distilledBy: "live_llm",
      sourceSummary: `已由大模型从工单「${partName}」的改参 Diff 与审批记录自动提炼`,
    };
  }

  // Deterministic industrial distiller fallback (zero hallucination, grounded in real diff/approval facts)
  let nodeId: NodeId = diff?.triggeredNodeId ?? approvals[approvals.length - 1]?.nodeId ?? "node1";
  let title = `${partName}（${mat}）参数优化与工程决策经验`;
  const judgmentParts: string[] = [];

  if (diff && diff.changes.length > 0) {
    const firstChange = diff.changes[0];
    title = `${partName} · ${firstChange.fieldLabel}联动调整经验`;
    judgmentParts.push(
      `针对「${partName}」（${mat}），在 ${diff.triggeredNodeId.toUpperCase()} 局部微调后触发了下游 ${diff.recalculatedNodes.length} 个节点联动更新：${diff.changes
        .slice(0, 4)
        .map((c) => `${c.fieldLabel}由「${c.before}」调整为「${c.after}」`)
        .join("；")}。`
    );
  }

  if (approvals.length > 0) {
    const latest = approvals[approvals.length - 1];
    if (!diff || diff.changes.length === 0) {
      nodeId = latest.nodeId;
      title = `${partName} · ${latest.nodeId.toUpperCase()} 风险协商审签经验`;
    }
    judgmentParts.push(
      `在 ${latest.nodeId.toUpperCase()} 人工审签环节，${latest.approver}采用「${
        latest.decision === "MODIFY_AND_RERUN" ? "参数整改打回" : "工程特批放行"
      }」策略，明确意见：${latest.note}。`
    );
  }

  if (judgmentParts.length === 0 && n1) {
    const n2 = session.nodes.node2.deliverable;
    const n3 = session.nodes.node3.deliverable;
    const n6 = session.nodes.node6.deliverable;
    nodeId = n2 ? "node2" : "node1";
    title = `${partName}（${mat}）整套模具标准工程配置经验`;
    judgmentParts.push(
      `「${partName}」（${mat}，${n1.dimensionsMm.length}×${n1.dimensionsMm.width}×${n1.dimensionsMm.height}mm）采用型腔放缩 ${n1.cavityScaling.cavityLengthMm}×${n1.cavityScaling.cavityWidthMm}mm（CNC 公差 ±${n1.precisionControl.moldCncToleranceMm}mm）${
        n2 ? `，${n2.spiClass} · ${n2.moldStandard} 模架与 ${n2.cadPlugin} 抽芯派生` : ""
      }${n3 ? `，全模共用顶距 ${n3.sharedEjectionStrokeMm}mm` : ""}${
        n6 ? `，模仁选材 ${n6.coreCavitySteel} (HRC ${n6.steelHrc})` : ""
      }，可作为同类车型复用基线。`
    );
  }

  const combinedText = `${title} ${judgmentParts.join(" ")} ${contextPayload}`;
  const kws = Array.from(new Set([partName, mat, ...extractDomainKeywords(combinedText)])).slice(
    0,
    7
  );

  return {
    title: title.slice(0, 48),
    keywords: kws.length > 0 ? kws : ["注塑模具", "改参经验"],
    nodeId,
    scenarioType: inferScenarioType(combinedText),
    engineeringJudgment: judgmentParts.join(" "),
    policyPatch: finalSessionPatch,
    distilledBy: "rule_distiller",
    sourceSummary:
      diff && diff.changes.length > 0
        ? `已从本次 ${diff.triggeredNodeId.toUpperCase()} 改参 Diff（${diff.changes.length} 项变更）自动提炼`
        : approvals.length > 0
          ? `已从本次人工审签记录（共 ${approvals.length} 条）自动提炼`
          : `已从当前工单「${partName}」全流程交付配置自动提炼`,
  };
}

export async function distillExperienceFromDocument(
  rawText: string
): Promise<DistilledExperienceDraft> {
  const cleaned = rawText.trim();
  if (cleaned.length < 10) {
    throw new Error("粘贴或上传的试模/工艺文档内容过短（至少需要 10 个字），请补充完整段落。");
  }

  const docPolicyPatch = extractPolicyPatchFromText(cleaned);
  const llmDraft = await tryLlmDistill("试模报告 / 工艺技术文档", cleaned.slice(0, 3500));
  if (llmDraft) {
    return {
      ...llmDraft,
      policyPatch: docPolicyPatch,
      distilledBy: "live_llm",
      sourceSummary: `已由大模型从 ${cleaned.length} 字工艺文档自动提炼为结构化经验草案`,
    };
  }

  // Smart Chinese industrial document distiller fallback
  const sentences = cleaned
    .split(/[。\n！？;；]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const nodeId = inferNodeFromText(cleaned);
  const scenarioType = inferScenarioType(cleaned);
  const keywords = extractDomainKeywords(cleaned);

  // Pick a concise title from first sentence or extracted domain nouns
  const firstLine = sentences[0] ?? cleaned.slice(0, 28);
  const title =
    firstLine.length <= 28
      ? firstLine
      : `${keywords.slice(0, 2).join(" · ") || "试模工艺"}改进经验草案`;

  // Prefer sentences containing cause/action keywords (改善/解决/调整/增加/修改/建议/导致/收敛)
  const highSignal = sentences.filter((s) =>
    /改善|解决|调整|增加|增设|修改|建议|对策|措施|收敛|避免|改用|必须|导致|原因|T0|T1/.test(s)
  );
  const selectedSentences = (highSignal.length >= 2 ? highSignal : sentences).slice(0, 4);
  const engineeringJudgment = selectedSentences.join("；") + "。";

  return {
    title: title.slice(0, 48),
    keywords: keywords.length > 0 ? keywords : ["试模报告", "工艺经验", nodeId],
    nodeId,
    scenarioType,
    engineeringJudgment,
    policyPatch: docPolicyPatch,
    distilledBy: "rule_distiller",
    sourceSummary: `已从 ${cleaned.length} 字试模/技术文档中自动提炼出 ${selectedSentences.length} 条核心工程结论`,
  };
}
