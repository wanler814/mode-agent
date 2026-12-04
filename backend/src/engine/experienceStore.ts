import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LearnedCaseItem, LearnedPolicyPatch, NodeId } from "@mold-agent/shared";
import type { MaterialRule } from "./rulesLoader.js";

interface LearnedCasesFile {
  version: string;
  description: string;
  cases: LearnedCaseItem[];
  customMaterials: Record<string, MaterialRule>;
}

function resolveLearnedPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../knowledge_base/learned_cases.json"),
    path.resolve(process.cwd(), "knowledge_base/learned_cases.json"),
    path.resolve(process.cwd(), "../knowledge_base/learned_cases.json"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function readStore(): LearnedCasesFile {
  const p = resolveLearnedPath();
  if (!fs.existsSync(p)) {
    return { version: "1.0.0", description: "Dynamic learned cases", cases: [], customMaterials: {} };
  }
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8")) as LearnedCasesFile;
  } catch {
    return { version: "1.0.0", description: "Dynamic learned cases", cases: [], customMaterials: {} };
  }
}

function writeStore(data: LearnedCasesFile): void {
  const p = resolveLearnedPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, p);
}

export function listLearnedCases(): {
  cases: LearnedCaseItem[];
  customMaterials: Record<string, MaterialRule>;
} {
  const data = readStore();
  return { cases: data.cases, customMaterials: data.customMaterials ?? {} };
}

export function getCustomMaterials(): Record<string, MaterialRule> {
  return readStore().customMaterials ?? {};
}

export function retrieveRelevantCases(
  queryText: string,
  nodeId?: NodeId,
  limit = 2
): Array<LearnedCaseItem & { score: number }> {
  const { cases } = readStore();
  const qLower = queryText.toLowerCase();

  const scored = cases
    .map((item) => {
      let score = 0;
      for (const kw of item.keywords) {
        if (kw && qLower.includes(kw.toLowerCase())) {
          score += kw.length >= 3 ? 3 : 2;
        }
      }
      if (nodeId && item.nodeId === nodeId && score > 0) {
        score += 2;
      }
      return { ...item, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit);
}

export function saveLearnedCase(input: {
  title: string;
  keywords: string[];
  nodeId: NodeId;
  scenarioType: LearnedCaseItem["scenarioType"];
  engineeringJudgment: string;
  approver?: string;
  graduated?: boolean;
  policyPatch?: LearnedPolicyPatch;
  calibratedMaterial?: LearnedCaseItem["calibratedMaterial"];
}): LearnedCaseItem {
  const data = readStore();
  const item: LearnedCaseItem = {
    id: `learned-${crypto.randomUUID().slice(0, 8)}`,
    title: input.title.trim(),
    keywords: input.keywords.filter(Boolean),
    nodeId: input.nodeId,
    scenarioType: input.scenarioType,
    engineeringJudgment: input.engineeringJudgment.trim(),
    graduated: input.graduated ?? true,
    policyPatch: input.policyPatch,
    calibratedMaterial: input.calibratedMaterial,
    approver: input.approver?.trim() || "主责模具工程师",
    createdAt: new Date().toISOString(),
  };

  data.cases.unshift(item);

  if (input.calibratedMaterial) {
    const cm = input.calibratedMaterial;
    const key = cm.key.trim().toUpperCase();
    data.customMaterials = data.customMaterials ?? {};
    data.customMaterials[key] = {
      name: `${key}（工程师标定入库材料）`,
      shrinkage_pct: cm.shrinkagePct,
      shrinkage_flow_pct: cm.shrinkagePct[0],
      shrinkage_transverse_pct: cm.shrinkagePct[1],
      recommended_wall_mm: [Math.max(1.2, cm.minWallMm + 0.4), Math.min(3.5, cm.maxWallMm - 0.5)],
      min_wall_mm: cm.minWallMm,
      max_wall_mm: cm.maxWallMm,
      base_draft_deg: cm.baseDraftDeg,
      max_flow_ratio: cm.maxFlowRatio,
      vent_depth_mm: cm.ventDepthMm,
      vent_depth_si: [
        Math.round(cm.ventDepthMm[0] * 1000) / 10,
        Math.round(cm.ventDepthMm[1] * 1000) / 10,
      ],
      corrosive: /PVC|POM|FR|阻燃/i.test(key),
      abrasive_gf: /GF|玻纤/i.test(key),
      expensive_resin: true,
    };
  }

  writeStore(data);
  return item;
}

export function resolveLearnedPolicyForQuery(queryText: string): {
  mergedPatch: LearnedPolicyPatch;
  matchedCases: LearnedCaseItem[];
} {
  const { cases } = readStore();
  const qLower = queryText.toLowerCase();

  // Only apply engineer-graduated cases that carry executable policyPatch rules
  const matched: LearnedCaseItem[] = [];
  const mergedPatch: LearnedPolicyPatch = {};

  for (const item of cases) {
    if (!item.graduated || !item.policyPatch) continue;
    const hitCount = item.keywords.filter(
      (kw) => kw && qLower.includes(kw.toLowerCase())
    ).length;
    if (hitCount >= 1) {
      matched.push(item);
      // Newest learned policy wins (cases are unshifted newest-first)
      if (mergedPatch.defaultCadPlugin === undefined && item.policyPatch.defaultCadPlugin) {
        mergedPatch.defaultCadPlugin = item.policyPatch.defaultCadPlugin;
      }
      if (
        mergedPatch.forceHydraulicSlider === undefined &&
        item.policyPatch.forceHydraulicSlider !== undefined
      ) {
        mergedPatch.forceHydraulicSlider = item.policyPatch.forceHydraulicSlider;
      }
      if (mergedPatch.ventSiOverride === undefined && item.policyPatch.ventSiOverride) {
        mergedPatch.ventSiOverride = item.policyPatch.ventSiOverride;
      }
      if (
        mergedPatch.extraCoolingWells === undefined &&
        item.policyPatch.extraCoolingWells !== undefined
      ) {
        mergedPatch.extraCoolingWells = item.policyPatch.extraCoolingWells;
      }
      if (
        mergedPatch.safeClearanceOverrideMm === undefined &&
        item.policyPatch.safeClearanceOverrideMm !== undefined
      ) {
        mergedPatch.safeClearanceOverrideMm = item.policyPatch.safeClearanceOverrideMm;
      }
      if (mergedPatch.runnerTypeOverride === undefined && item.policyPatch.runnerTypeOverride) {
        mergedPatch.runnerTypeOverride = item.policyPatch.runnerTypeOverride;
      }
      if (
        mergedPatch.waivedDraftMinDeg === undefined &&
        item.policyPatch.waivedDraftMinDeg !== undefined
      ) {
        mergedPatch.waivedDraftMinDeg = item.policyPatch.waivedDraftMinDeg;
      }
      if (
        mergedPatch.waivedLifterMinHeadMm === undefined &&
        item.policyPatch.waivedLifterMinHeadMm !== undefined
      ) {
        mergedPatch.waivedLifterMinHeadMm = item.policyPatch.waivedLifterMinHeadMm;
      }
    }
  }

  return { mergedPatch, matchedCases: matched };
}

export function exportSftTrainingJsonl(): string {
  const { cases } = readStore();
  const lines = cases.map((c) => {
    const record = {
      messages: [
        {
          role: "system",
          content:
            "你是 MoldAgent Studio 注塑模具专家智能体（对标 CATIA Knowledgeware 与 UG 维特外挂），基于确定性规则与企业试模经验输出工程决策。",
        },
        {
          role: "user",
          content: `场景分类：${c.scenarioType} | 目标节点：${c.nodeId} | 关键词：${c.keywords.join("、")}。请给出「${c.title}」的模具工程判断与工艺对策。`,
        },
        {
          role: "assistant",
          content: JSON.stringify(
            {
              nodeId: c.nodeId,
              scenarioType: c.scenarioType,
              engineeringJudgment: c.engineeringJudgment,
              calibratedMaterial: c.calibratedMaterial ?? null,
              verifiedBy: c.approver,
            },
            null,
            0
          ),
        },
      ],
      metadata: {
        caseId: c.id,
        createdAt: c.createdAt,
        source: "MoldAgent-Studio-HITL-Continual-Learning",
      },
    };
    return JSON.stringify(record);
  });
  return lines.join("\n") + "\n";
}
