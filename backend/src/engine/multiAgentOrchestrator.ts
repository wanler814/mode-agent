import crypto from "node:crypto";
import {
  NODE_ORDER,
  type MultiAgentEvolutionState,
  type MultiAgentMessage,
  type NodeId,
  type RefinementIteration,
  type RiskLevel,
  type WorkflowSession,
} from "@mold-agent/shared";
import { listLearnedCases, saveLearnedCase } from "./experienceStore.js";
import { applyNodeOverrideAndRecalculate } from "../workflow/incrementalRecalc.js";
import { createChatMessage, recordSnapshot, runWorkflowFrom } from "../workflow/stateMachine.js";

function nowIso(): string {
  return new Date().toISOString();
}

export interface SessionAuditReport {
  score: number;
  verdict: RiskLevel;
  blockCount: number;
  warnCount: number;
  openPartingFaults: number;
  findings: string[];
}

/**
 * Deterministic 0-100 engineering maturity audit used by ReviewerAgent
 * across all 6 mold systems (DFM/Parting -> CorePull -> Ejection -> Cooling -> Gating -> Venting/BOM).
 */
export function evaluateSessionMaturityScore(session: WorkflowSession): SessionAuditReport {
  const findings: string[] = [];
  let blockCount = 0;
  let warnCount = 0;
  let missingNodes = 0;

  for (const nodeId of NODE_ORDER) {
    const node = session.nodes[nodeId];
    if (!node.deliverable) {
      missingNodes += 1;
      findings.push(`[${node.shortTitle}] 尚未生成工程交付件`);
      continue;
    }
    for (const r of node.risks) {
      if (r.severity === "BLOCK") {
        blockCount += 1;
        findings.push(`[${node.shortTitle} · BLOCK] ${r.title}：${r.detail}`);
      } else if (r.severity === "WARN") {
        warnCount += 1;
        findings.push(`[${node.shortTitle} · WARN] ${r.title}`);
      }
    }
    for (const ft of node.formulaTraces) {
      if (ft.status === "BLOCK") {
        blockCount += 1;
        findings.push(`[${node.shortTitle} · 校核超限] ${ft.label} (${ft.computedValue})`);
      } else if (ft.status === "WARN") {
        warnCount += 1;
        findings.push(`[${node.shortTitle} · 临界告警] ${ft.label} (${ft.computedValue})`);
      }
    }
  }

  const openPartingFaults =
    session.nodes.node1.deliverable?.formingParting.partingFaults.filter((f) => f.status === "OPEN").length ?? 0;
  if (openPartingFaults > 0) {
    findings.push(`[01 成型分型 · 分模缝隙] 仍有 ${openPartingFaults} 处曲面分模破孔/缝隙未闭合`);
  }

  const rawScore = 100 - blockCount * 15 - warnCount * 6 - openPartingFaults * 5 - missingNodes * 10;
  const score = Math.max(20, Math.min(100, rawScore));
  const verdict: RiskLevel = blockCount > 0 ? "BLOCK" : warnCount > 0 || openPartingFaults > 0 ? "WARN" : "PASS";

  return {
    score,
    verdict,
    blockCount,
    warnCount,
    openPartingFaults,
    findings: findings.slice(0, 10),
  };
}

interface AutoRemediationPlan {
  nodeId: NodeId;
  patch: Record<string, unknown>;
  description: string;
}

function buildOptimizerRemediations(session: WorkflowSession): AutoRemediationPlan[] {
  const plans: AutoRemediationPlan[] = [];
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n6 = session.nodes.node6.deliverable;

  // Node 1 remediations: parting faults, draft angle, stock margin
  if (n1) {
    const n1Patch: Record<string, unknown> = {};
    const n1Descs: string[] = [];
    const openFaults = n1.formingParting.partingFaults.filter((f) => f.status === "OPEN");
    if (openFaults.length > 0) {
      n1Patch.fixAllPartingFaults = true;
      n1Descs.push(`一键缝合修复 ${openFaults.length} 处分型面破孔`);
    }
    if (n1.draftAngleDeg < n1.requiredDraftDeg) {
      const targetDraft = Math.ceil(n1.requiredDraftDeg * 2) / 2;
      n1Patch.draftAngleDeg = targetDraft;
      n1Descs.push(`拔模斜度 ${n1.draftAngleDeg}° → ${targetDraft}°`);
    }
    if (n1.formingParting.coreCavityBlockMm.stockMarginMm < 50) {
      n1Patch.stockMarginMm = 50;
      n1Descs.push(`模仁料块单边余量补足至 50mm`);
    }
    if (Object.keys(n1Patch).length > 0) {
      plans.push({ nodeId: "node1", patch: n1Patch, description: `01 成型分型：${n1Descs.join("；")}` });
    }
  }

  // Node 2 remediations: slider angle > 22° -> hydraulic, lifter head < 40mm
  if (n2) {
    const n2Patch: Record<string, unknown> = {};
    const n2Descs: string[] = [];
    const sliderRisk = session.nodes.node2.risks.some(
      (r) => (r.severity === "BLOCK" || r.severity === "WARN") && /油缸|斜导柱|倾角/.test(r.title + r.detail)
    );
    const badSlider = n2.mechanisms.find(
      (m) => m.mechanismType === "SLIDER" && m.driveType === "ANGLE_PIN" && (m.angleDeg > 22 || sliderRisk)
    );
    if (badSlider) {
      n2Patch.forceHydraulicSlider = true;
      n2Descs.push("侧抽滑块由斜导柱切换为液压油缸驱动");
    }
    const narrowLifter = n2.mechanisms.find((m) => m.mechanismType === "LIFTER" && m.headWidthMm < 40);
    if (narrowLifter && session.nodes.node2.risks.some((r) => /斜顶|40mm/.test(r.title + r.detail))) {
      n2Patch.lifterHeadWidthMm = 40;
      n2Descs.push(`斜顶头部宽度 ${narrowLifter.headWidthMm}mm → 40mm`);
    }
    if (Object.keys(n2Patch).length > 0) {
      plans.push({ nodeId: "node2", patch: n2Patch, description: `02 抽芯系统：${n2Descs.join("；")}` });
    }
  }

  // Node 3 remediations: ejection stroke out of bounds, thin ejector pins
  if (n3) {
    const n3Patch: Record<string, unknown> = {};
    const n3Descs: string[] = [];
    const hasLifterBlock = session.nodes.node3.risks.some(
      (r) => r.severity === "BLOCK" && /斜顶|倾角|行程/.test(r.title + r.detail)
    );
    if (n3.sharedEjectionStrokeMm > n3.maxStrokeLimitMm) {
      const clamped = Math.min(150, n3.maxStrokeLimitMm);
      n3Patch.sharedEjectionStrokeMm = clamped;
      n3Descs.push(`共用顶距 ${n3.sharedEjectionStrokeMm}mm → ${clamped}mm（回归安全限位）`);
    } else if (hasLifterBlock && n3.sharedEjectionStrokeMm < 90) {
      const raised = Math.min(n3.maxStrokeLimitMm, 110);
      n3Patch.sharedEjectionStrokeMm = raised;
      n3Descs.push(`共用顶距 ${n3.sharedEjectionStrokeMm}mm → ${raised}mm（消除斜顶卡死风险）`);
    }
    if (n3.pinDiameterMm < 12 && session.nodes.node3.risks.some((r) => /顶杆|细长|失稳/.test(r.title + r.detail))) {
      n3Patch.pinDiameterMm = 12;
      n3Descs.push(`主力顶杆 Ø${n3.pinDiameterMm}mm → Ø12mm`);
    }
    if (Object.keys(n3Patch).length > 0) {
      plans.push({ nodeId: "node3", patch: n3Patch, description: `03 顶出系统：${n3Descs.join("；")}` });
    }
  }

  // Node 4 remediations: water channel safe clearance < 8mm
  if (n4 && n4.cooling.safeClearanceMm < 8) {
    plans.push({
      nodeId: "node4",
      patch: { safeClearanceMm: 8 },
      description: `04 冷却系统：水路避让距离 ${n4.cooling.safeClearanceMm}mm → 8mm`,
    });
  }

  // Node 6 remediations: parting relief width too narrow
  if (n6 && n6.partingRelief.offsetFromPartMm < 35 && session.nodes.node6.risks.length > 0) {
    plans.push({
      nodeId: "node6",
      patch: { partingReliefOffsetMm: 45 },
      description: `06 排气交付：分型面封胶避空宽 ${n6.partingRelief.offsetFromPartMm}mm → 45mm`,
    });
  }

  return plans;
}

/**
 * Explicit 4-Agent Backend Collaboration & Self-Evolution Loop:
 *   Round 1: DesignerAgent (design summary) -> ReviewerAgent (independent audit + 0-100 score)
 *   Round 2: OptimizerAgent (auto-remediation patches) -> ReviewerAgent (re-audit convergence)
 *   Final  : EvolutionAgent (optional PolicyPatch distillation to learned_cases.json & Gen N+1)
 */
export function runMultiAgentSelfEvolution(
  session: WorkflowSession,
  opts?: {
    userDirective?: string;
    autoOptimize?: boolean;
    saveEvolutionToKb?: boolean;
  }
): MultiAgentEvolutionState {
  if (!session.nodes.node6.deliverable) {
    runWorkflowFrom(session, "node1");
  }

  const messages: MultiAgentMessage[] = [];
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  // --- Round 1: DesignerAgent ---
  const designerFindings: string[] = [];
  if (n1) {
    designerFindings.push(
      `制品「${n1.partName}」(${n1.materialKey}) · ${n1.precisionControl.precisionTierLabel} · 模仁料块 ${n1.formingParting.coreCavityBlockMm.length}×${n1.formingParting.coreCavityBlockMm.width}×${n1.formingParting.coreCavityBlockMm.height}mm`
    );
    designerFindings.push(
      `曲面/凹凸精度策略：${n1.precisionControl.cncMachiningStrategy} · 反变形预补偿 ${n1.precisionControl.reversePreCamberMm}mm`
    );
  }
  if (n2 && n3) {
    designerFindings.push(
      `抽芯机构 ${n2.mechanisms.length} 类 · 全模共用顶距 ${n3.sharedEjectionStrokeMm}mm (Ø${n3.pinDiameterMm}顶杆)`
    );
  }
  if (n4 && n5 && n6) {
    designerFindings.push(
      `冷却 Ø${n4.cooling.channelDiameterMm}mm (${n4.cooling.loopCount}回路) · ${n5.runnerLabel}(${n5.minGateCount}点) · 钢材 ${n6.coreCavitySteel} · BOM ${n6.bomItems.length}项`
    );
  }

  messages.push({
    id: `ma-${crypto.randomUUID().slice(0, 6)}`,
    round: 1,
    agentRole: "DESIGNER",
    agentLabel: "🎨 设计 Agent (DesignerAgent)",
    actionTitle: opts?.userDirective ? "响应改进指令 · 生成新一版模具设计方案" : "汇总 6 大系统参数化模具设计基线",
    summary: opts?.userDirective
      ? `已围绕「${opts.userDirective}」完成全链重算，提交至审查 Agent 进行独立工程体检。`
      : "已完成 01 成型分模至 06 排气交付的全套模具参数化建模与 BOM 推导，提交至审查 Agent 独立审计。",
    findings: designerFindings,
    timestamp: nowIso(),
  });

  // --- Round 1: ReviewerAgent ---
  const initialAudit = evaluateSessionMaturityScore(session);
  messages.push({
    id: `ma-${crypto.randomUUID().slice(0, 6)}`,
    round: 1,
    agentRole: "REVIEWER",
    agentLabel: "🔍 审查 Agent (ReviewerAgent)",
    actionTitle: `独立体检评分 ${initialAudit.score}/100（${initialAudit.verdict}）`,
    summary:
      initialAudit.findings.length > 0
        ? `共检出 ${initialAudit.blockCount} 项红牌阻断、${initialAudit.warnCount} 项黄牌告警及 ${initialAudit.openPartingFaults} 处未闭分模缝隙，已打回给优化 Agent 自动寻优整改。`
        : "全套 6 大系统物理约束与精度链均一次性通过零告警审计。",
    findings:
      initialAudit.findings.length > 0
        ? initialAudit.findings
        : ["全部 6 大系统物理校核项均为 PASS，无分模缝隙与机构干涉风险。"],
    scoreAfter: initialAudit.score,
    timestamp: nowIso(),
  });

  // --- Round 2: OptimizerAgent + ReviewerAgent Re-Audit ---
  const shouldAutoOptimize = opts?.autoOptimize !== false;
  const remediations = shouldAutoOptimize ? buildOptimizerRemediations(session) : [];
  const appliedDescs: string[] = [];

  if (remediations.length > 0) {
    for (const plan of remediations) {
      applyNodeOverrideAndRecalculate(session, plan.nodeId, plan.patch);
      appliedDescs.push(plan.description);
    }
    messages.push({
      id: `ma-${crypto.randomUUID().slice(0, 6)}`,
      round: 2,
      agentRole: "OPTIMIZER",
      agentLabel: "🛠️ 优化 Agent (OptimizerAgent)",
      actionTitle: `自动执行 ${appliedDescs.length} 项跨节点自愈整改`,
      summary: "基于审查 Agent 提出的物理违例清单，按 01→06 上下游因果链自动下发整改补丁并触发增量重算。",
      findings: appliedDescs,
      appliedPatchSummary: appliedDescs.join(" | "),
      timestamp: nowIso(),
    });
  } else {
    messages.push({
      id: `ma-${crypto.randomUUID().slice(0, 6)}`,
      round: 2,
      agentRole: "OPTIMIZER",
      agentLabel: "🛠️ 优化 Agent (OptimizerAgent)",
      actionTitle: shouldAutoOptimize ? "当前方案已处于帕累托最优窗口" : "保持用户手动参数（跳过自动覆盖）",
      summary: shouldAutoOptimize
        ? "未发现需要强制改参的物理阻断或分模缝隙，确认精度分级、CNC 步距与反变形补偿链匹配。"
        : "按指令保留用户指定的全部手动参数，直接进入终审复核与经验归档。",
      findings: n1
        ? [
            `精度等级确认：${n1.precisionControl.precisionTierLabel}`,
            `曲面精加工步距 ${n1.precisionControl.cncStepoverMm}mm · 凹凸面反变形补偿 ${n1.precisionControl.reversePreCamberMm}mm`,
          ]
        : ["参数完整性校验通过。"],
      timestamp: nowIso(),
    });
  }

  const finalAudit = evaluateSessionMaturityScore(session);
  const converged = finalAudit.score >= 88 && finalAudit.blockCount === 0;
  messages.push({
    id: `ma-${crypto.randomUUID().slice(0, 6)}`,
    round: 2,
    agentRole: "REVIEWER",
    agentLabel: "🔍 审查 Agent (ReviewerAgent)",
    actionTitle: `复审收敛评分 ${initialAudit.score} → ${finalAudit.score}/100（${converged ? "已收敛放行" : "待人工复核"}）`,
    summary:
      finalAudit.score > initialAudit.score
        ? `经优化 Agent 整改后，工程成熟度由 ${initialAudit.score} 分跃升至 ${finalAudit.score} 分（+${finalAudit.score - initialAudit.score} 分），${converged ? "满足主机厂交付放行标准" : "残留少量人工确认项"}。`
        : `复审评分维持 ${finalAudit.score}/100（${finalAudit.verdict}），结构与公差链保持一致。`,
    findings:
      finalAudit.findings.length > 0
        ? finalAudit.findings
        : ["复审零红牌、零分模缝隙，6 大系统全部处于可制造收敛态。"],
    scoreAfter: finalAudit.score,
    timestamp: nowIso(),
  });

  // --- Final: EvolutionAgent ---
  let savedCaseTitle: string | null = null;
  if (opts?.saveEvolutionToKb && appliedDescs.length > 0 && finalAudit.score > initialAudit.score) {
    const partLabel = session.nodes.node1.deliverable?.partName ?? session.title;
    const matKey = session.nodes.node1.deliverable?.materialKey ?? session.partSpec.material ?? "通用工程塑料";
    const saved = saveLearnedCase({
      title: `多Agent自愈进化：${partLabel}（${initialAudit.score}→${finalAudit.score}分）`,
      keywords: [partLabel, matKey, "多Agent自进化", "自动整改"].filter(Boolean),
      nodeId: remediations[0]?.nodeId ?? "node1",
      scenarioType: "TRIAL_EXPERIENCE",
      engineeringJudgment: `【EvolutionAgent 自动提炼】经 Designer↔Reviewer↔Optimizer 对抗收敛（${initialAudit.score}→${finalAudit.score}分），固化策略：${appliedDescs.join("；")}`,
      graduated: true,
      policyPatch: {
        ...(remediations.some((r) => r.patch.forceHydraulicSlider === true) ? { forceHydraulicSlider: true } : {}),
        ...(remediations.some((r) => r.patch.safeClearanceMm === 8) ? { safeClearanceOverrideMm: 8 } : {}),
      },
      approver: "EvolutionAgent (自动蒸馏)",
    });
    savedCaseTitle = saved.title;
  }

  const kbSnapshot = listLearnedCases();
  const kbCount = kbSnapshot.cases.length;
  const nextGen = (session.multiAgentEvolution?.generation ?? 0) + 1;

  messages.push({
    id: `ma-${crypto.randomUUID().slice(0, 6)}`,
    round: 2,
    agentRole: "EVOLUTION",
    agentLabel: "🧬 进化 Agent (EvolutionAgent)",
    actionTitle: `进化代数 Gen ${nextGen} · 累计沉淀规则 ${kbCount} 条`,
    summary: savedCaseTitle
      ? `已将本轮对抗收敛策略自动蒸馏为结构化 PolicyPatch 写入企业经验库「${savedCaseTitle}」，后续同类结构件首轮设计即直接免疫同类缺陷。`
      : `已完成本轮多 Agent 博弈指标归档（Gen ${nextGen} · ${initialAudit.score} → ${finalAudit.score} 分），当前经验库共挂载 ${kbCount} 条可复用策略。`,
    findings: [
      `当前进化代数：Gen ${nextGen}`,
      `博弈收敛曲线：初审 ${initialAudit.score} 分 → 终审 ${finalAudit.score} 分`,
      `企业动态知识库规则数：${kbCount} 条（支持 SFT JSONL 导出）`,
    ],
    scoreAfter: finalAudit.score,
    timestamp: nowIso(),
  });

  const evolutionState: MultiAgentEvolutionState = {
    generation: nextGen,
    initialScore: initialAudit.score,
    finalScore: finalAudit.score,
    converged,
    roundsRun: 2,
    evolvedRuleCount: kbCount,
    messages,
    lastRunAt: nowIso(),
  };

  session.multiAgentEvolution = evolutionState;
  session.updatedAt = nowIso();
  return evolutionState;
}

interface ParsedRefinementIntent {
  patches: Partial<Record<NodeId, Record<string, unknown>>>;
  intentNotes: string[];
  wantsAutoOptimize: boolean;
}

/**
 * Deterministic natural-language parser for post-delivery refinement instructions in Chinese/English.
 * Maps free-form improvement requests ("提高精度至精密级 ±0.04mm，滑块换液压油缸，拔模改到 4.5 度")
 * directly into structured node overrides across nodes 1-6.
 */
export function parseNaturalRefinementInstruction(instruction: string): ParsedRefinementIntent {
  const text = instruction.trim();
  const patches: Partial<Record<NodeId, Record<string, unknown>>> = {};
  const intentNotes: string[] = [];
  let wantsAutoOptimize = /自动优化|自愈|降风险|消除告警|修复全部|自检|优化方案|自动整改/.test(text);

  const ensureNode = (id: NodeId) => {
    if (!patches[id]) patches[id] = {};
    return patches[id]!;
  };

  // 1) Precision tier / tolerance
  const tolMatch = text.match(/(?:公差|精度)[^0-9±]*±?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/i);
  if (tolMatch) {
    const tol = Number(tolMatch[1]);
    if (Number.isFinite(tol) && tol > 0 && tol <= 2.0) {
      ensureNode("node1").targetToleranceMm = tol;
      intentNotes.push(`目标公差调整为 ±${tol}mm（联动重算精度分级与 CNC/反变形策略）`);
    }
  } else if (/精密级|光学级|精密光学|TG4|超高精度|提高精度|提升精度/.test(text)) {
    ensureNode("node1").targetToleranceMm = 0.04;
    intentNotes.push("精度分级升级至 Tier A 精密光学级 (±0.04mm / DIN TG4 · 5轴0.04mm步距)");
  } else if (/A级曲面|外饰级|TG6/.test(text)) {
    ensureNode("node1").targetToleranceMm = 0.2;
    intentNotes.push("精度分级设定为 Tier B A 级曲面外饰级 (±0.20mm / DIN TG6)");
  } else if (/通用结构|普通级|降本|TG8/.test(text)) {
    ensureNode("node1").targetToleranceMm = 0.45;
    intentNotes.push("精度分级切换至 Tier C 通用工业结构级 (±0.45mm / DIN TG8 降本优先)");
  }

  // 2) Draft angle
  const draftMatch = text.match(/拔模[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:°|度)?/);
  if (draftMatch) {
    const d = Number(draftMatch[1]);
    if (Number.isFinite(d) && d >= 0 && d <= 20) {
      ensureNode("node1").draftAngleDeg = d;
      intentNotes.push(`设计拔模斜度调整为 ${d}°`);
    }
  }

  // 3) Wall thickness
  const wallMatch = text.match(/(?:公称)?壁厚[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (wallMatch) {
    const w = Number(wallMatch[1]);
    if (Number.isFinite(w) && w >= 0.6 && w <= 12) {
      ensureNode("node1").nominalWallMm = w;
      intentNotes.push(`公称壁厚调整为 ${w}mm`);
    }
  }

  // 4) Stock margin
  const marginMatch = text.match(/(?:料块|余量|单边余量)[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (marginMatch) {
    const m = Number(marginMatch[1]);
    if (Number.isFinite(m) && m >= 20 && m <= 150) {
      ensureNode("node1").stockMarginMm = m;
      intentNotes.push(`模仁料块单边余量调整为 ${m}mm`);
    }
  }

  // 5) Fix parting faults
  if (/修复分模|分模缝隙|分型面闭合|补孔|自动缝合/.test(text)) {
    ensureNode("node1").fixAllPartingFaults = true;
    intentNotes.push("一键修复全部分型面破孔与缝隙");
  }

  // 6) Slider hydraulic vs angle pin & slider angle
  if (/液压油缸|油缸滑块|液压抽芯|换油缸/.test(text)) {
    ensureNode("node2").forceHydraulicSlider = true;
    intentNotes.push("外侧滑块切换为液压油缸驱动");
  } else if (/斜导柱(?:滑块|抽芯)?/.test(text)) {
    ensureNode("node2").forceHydraulicSlider = false;
    const angMatch = text.match(/斜导柱[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:°|度)?/);
    if (angMatch) {
      const a = Number(angMatch[1]);
      if (Number.isFinite(a) && a >= 10 && a <= 25) {
        ensureNode("node2").sliderAngleDeg = a;
        intentNotes.push(`斜导柱倾角设定为 ${a}°`);
      }
    } else {
      intentNotes.push("滑块驱动切换回斜导柱方式");
    }
  }

  // 7) Ejection stroke & pin diameter
  const strokeMatch = text.match(/(?:共用)?顶(?:出距离|距|出行程)[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (strokeMatch) {
    const s = Number(strokeMatch[1]);
    if (Number.isFinite(s) && s >= 15 && s <= 250) {
      ensureNode("node3").sharedEjectionStrokeMm = s;
      intentNotes.push(`全模共用顶距调整为 ${s}mm`);
    }
  }
  const pinMatch = text.match(/顶(?:杆|针)(?:直径)?[^0-9]*[ØøΦφ]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (pinMatch) {
    const p = Number(pinMatch[1]);
    if (Number.isFinite(p) && p >= 4 && p <= 32) {
      ensureNode("node3").pinDiameterMm = p;
      intentNotes.push(`主力顶杆直径调整为 Ø${p}mm`);
    }
  }

  // 8) Cooling diameter, clearance, warpage/conformal cooling
  const coolMatch = text.match(/(?:水路|运水|管径)[^0-9]*[ØøΦφ]?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (coolMatch) {
    const c = Number(coolMatch[1]);
    if (Number.isFinite(c) && c >= 6 && c <= 24) {
      ensureNode("node4").channelDiameterMm = c;
      intentNotes.push(`冷却水路管径调整为 Ø${c}mm`);
    }
  }
  const clrMatch = text.match(/避让(?:距离)?[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (clrMatch) {
    const cl = Number(clrMatch[1]);
    if (Number.isFinite(cl) && cl >= 4 && cl <= 30) {
      ensureNode("node4").safeClearanceMm = cl;
      intentNotes.push(`冷却水路安全避让距离调整为 ${cl}mm`);
    }
  }
  if (/降低翘曲|抑制变形|随形水路|加强冷却|优化冷却/.test(text)) {
    ensureNode("node4").enableInclinedCooling = true;
    ensureNode("node4").safeClearanceMm = 10;
    intentNotes.push("启用斜向随形冷却水路并将安全避让提升至 10mm 以抑制翘曲");
  }

  // 9) Gating runner type & cavity count
  if (/半热流道/.test(text)) {
    ensureNode("node5").runnerType = "SEMI_HOT_RUNNER";
    intentNotes.push("浇注系统切换为半热流道");
  } else if (/热流道/.test(text)) {
    ensureNode("node5").runnerType = "HOT_RUNNER";
    intentNotes.push("浇注系统切换为热流道");
  } else if (/冷流道/.test(text)) {
    ensureNode("node5").runnerType = "COLD_RUNNER";
    intentNotes.push("浇注系统切换为冷流道");
  }
  const cavMatch = text.match(/1\s*出\s*(\d+)|(\d+)\s*穴/);
  if (cavMatch) {
    const cav = Number(cavMatch[1] ?? cavMatch[2]);
    if (Number.isFinite(cav) && cav >= 1 && cav <= 16) {
      ensureNode("node5").cavityCount = cav;
      intentNotes.push(`型腔穴数调整为 1 出 ${cav}`);
    }
  }

  // 10) Relief width & mold steel
  const reliefMatch = text.match(/(?:封胶|避空)(?:宽|宽度)?[^0-9]*([0-9]+(?:\.[0-9]+)?)\s*(?:mm|毫米)?/);
  if (reliefMatch) {
    const rf = Number(reliefMatch[1]);
    if (Number.isFinite(rf) && rf >= 20 && rf <= 120) {
      ensureNode("node6").partingReliefOffsetMm = rf;
      intentNotes.push(`分型面封胶避空宽调整为 ${rf}mm`);
    }
  }
  const steelMatch = text.match(/\b(H13|S136|718H|P20)\b/i);
  if (steelMatch) {
    const steel = steelMatch[1].toUpperCase() as "H13" | "S136" | "718H" | "P20";
    ensureNode("node6").coreCavitySteel = steel;
    intentNotes.push(`模仁主钢材升级/切换为 ${steel}`);
  }

  // Fallback: if user gave a general improvement sentence without explicit numbers, trigger 4-Agent auto-optimize!
  if (Object.keys(patches).length === 0) {
    wantsAutoOptimize = true;
    intentNotes.push(`将「${text.slice(0, 48)}」交由 4-Agent 对抗审查与优化引擎自动寻优`);
  }

  return { patches, intentNotes, wantsAutoOptimize };
}

/**
 * Post-Delivery Natural-Language Self-Loop (终审自然语言改进自循环):
 * Accepts a user's improvement request after Node 06 delivery, applies parsed parameter patches,
 * runs the 4-Agent Review/Optimize/Evolution loop, records v(N) iteration diff & snapshot,
 * and returns the updated session ready for 1-click FreeCAD re-sync.
 */
export function runPostDeliveryRefinementLoop(
  session: WorkflowSession,
  instruction: string,
  opts?: {
    autoOptimize?: boolean;
    saveEvolutionToKb?: boolean;
  }
): {
  session: WorkflowSession;
  iteration: RefinementIteration;
  evolution: MultiAgentEvolutionState;
} {
  if (!session.nodes.node6.deliverable) {
    runWorkflowFrom(session, "node1");
  }

  const beforeAudit = evaluateSessionMaturityScore(session);
  const parsed = parseNaturalRefinementInstruction(instruction);
  const changedSummary: string[] = [...parsed.intentNotes];

  let triggeredNodeId: NodeId = "node1";
  let foundFirstNode = false;
  for (const nodeId of NODE_ORDER) {
    const patch = parsed.patches[nodeId];
    if (patch && Object.keys(patch).length > 0) {
      if (!foundFirstNode) {
        triggeredNodeId = nodeId;
        foundFirstNode = true;
      }
      applyNodeOverrideAndRecalculate(session, nodeId, patch);
    }
  }

  const shouldAutoOpt = opts?.autoOptimize ?? parsed.wantsAutoOptimize;
  const evolution = runMultiAgentSelfEvolution(session, {
    userDirective: instruction,
    autoOptimize: shouldAutoOpt,
    saveEvolutionToKb: opts?.saveEvolutionToKb ?? true,
  });

  const afterAudit = evaluateSessionMaturityScore(session);
  const optMsg = evolution.messages.find((m) => m.agentRole === "OPTIMIZER" && m.appliedPatchSummary);
  if (optMsg?.appliedPatchSummary) {
    changedSummary.push(`OptimizerAgent 自愈：${optMsg.appliedPatchSummary}`);
  }

  const versionNo = (session.refinementHistory?.length ?? 0) + 1;
  const iteration: RefinementIteration = {
    versionNo,
    timestamp: nowIso(),
    userInstruction: instruction.trim(),
    parsedIntentSummary: parsed.intentNotes.join("；"),
    scoreBefore: beforeAudit.score,
    scoreAfter: afterAudit.score,
    verdict: afterAudit.verdict,
    changedSummary,
    triggeredNodeId,
  };

  session.refinementHistory = [...(session.refinementHistory ?? []), iteration];

  session.messages.push(
    createChatMessage("user", `【终审自循环 v${versionNo}】${instruction.trim()}`, `自循环 v${versionNo}`)
  );
  session.messages.push(
    createChatMessage(
      "assistant",
      `**🔄 终审改进自循环 v${versionNo} 已闭环收敛（评分 ${beforeAudit.score} → ${afterAudit.score}/100 · ${afterAudit.verdict}）**\n` +
        `• **指令解析与生效项**：${changedSummary.join("；")}\n` +
        `• **4-Agent 进化轨迹**：Gen ${evolution.generation}（设计 → 审查 → 优化 → 进化），可在右上角「模型推演与架构抽屉 → 多 Agent 进化」查看完整对话，或点击顶部 FreeCAD 按钮同步刷新 3D 实体。`,
      `自循环 v${versionNo} · Gen ${evolution.generation}`,
      afterAudit.verdict
    )
  );

  recordSnapshot(session, `终审自循环 v${versionNo} (${beforeAudit.score}→${afterAudit.score}分)`, triggeredNodeId);
  session.updatedAt = nowIso();

  return { session, iteration, evolution };
}
