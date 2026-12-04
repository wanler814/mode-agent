import type { NovelSituationDraft, PartSpec } from "@mold-agent/shared";
import { retrieveRelevantCases } from "./experienceStore.js";

const ANALOG_MATERIAL_MAP: Record<
  string,
  {
    analog: string;
    shrinkageLow: number;
    shrinkageHigh: number;
    maxFlowRatio: number;
    baseDraftDeg: number;
    ventDepthMm: number;
    judgment: string;
  }
> = {
  PMMA: {
    analog: "PC（高透明光学非晶塑料）",
    shrinkageLow: 0.4,
    shrinkageHigh: 0.7,
    maxFlowRatio: 115,
    baseDraftDeg: 1.0,
    ventDepthMm: 0.03,
    judgment:
      "PMMA（亚克力）为高透光脆性非晶料，熔体粘度较高、内应力敏感且对模仁镜面抛光（SPI A1/S136）要求极高。建议类比 PC 工艺窗口：收缩率暂按 0.4%–0.7%、流长比 115:1、进胶采用大截面扇形/潜伏浇口降剪切，模仁选 S136。",
  },
  ASA: {
    analog: "ABS（汽车外饰耐候苯乙烯类）",
    shrinkageLow: 0.4,
    shrinkageHigh: 0.7,
    maxFlowRatio: 135,
    baseDraftDeg: 1.0,
    ventDepthMm: 0.025,
    judgment:
      "ASA 具备优异耐紫外线老化性，常用于汽车免喷涂前窗盖/后视镜壳。物性极接近 ABS，但熔体粘度略高、热稳定性稍敏感：收缩率可参考 0.4%–0.7%、流长比按 135:1 保守评估，浇口避免过小以防剪切发黄。",
  },
  PA6: {
    analog: "PA66（结晶型聚酰胺）",
    shrinkageLow: 1.0,
    shrinkageHigh: 1.8,
    maxFlowRatio: 190,
    baseDraftDeg: 1.25,
    ventDepthMm: 0.02,
    judgment:
      "PA6 与 PA66 同属结晶型尼龙，流动性好、易溢边，一级排气需严控在 1.5–2.0 丝（0.015–0.020mm）以内，建议类比 PA66 标定收缩率 1.0%–1.8% 并充分干燥原料。",
  },
  PBT: {
    analog: "PA66 / POM（半结晶工程料）",
    shrinkageLow: 1.4,
    shrinkageHigh: 2.0,
    maxFlowRatio: 150,
    baseDraftDeg: 1.25,
    ventDepthMm: 0.02,
    judgment:
      "PBT 为半结晶工程塑料，未加纤时收缩率大且各向异性明显，易翘曲；建议收缩率暂按 1.4%–2.0%，冷却水路严格对称布置防止端面变形。",
  },
  PEEK: {
    analog: "超高温特种热塑性塑料（需 170–200℃ 油温机 + H13 淬硬钢）",
    shrinkageLow: 1.2,
    shrinkageHigh: 1.5,
    maxFlowRatio: 90,
    baseDraftDeg: 1.5,
    ventDepthMm: 0.025,
    judgment:
      "PEEK 属 380℃ 超高温特种塑料，绝不能套用常规水冷模具：必须配置高温油温机/电加热棒（模温 170–200℃）、模架加隔热板、模仁强制 H13/S136 全淬硬并留足热膨胀间隙。",
  },
};

export function buildNovelMaterialDraft(rawMaterial: string): NovelSituationDraft {
  const key = rawMaterial.trim().toUpperCase();
  const matched = ANALOG_MATERIAL_MAP[key];
  const learned = retrieveRelevantCases(rawMaterial);

  if (matched) {
    return {
      category: "NOVEL_MATERIAL",
      label: `未收录新材料推理草案：${key}`,
      confidencePct: learned.length > 0 ? 74 : 58,
      analogBaseline: matched.analog,
      draftJudgment: matched.judgment,
      assumptions: [
        `未在静态主库查到 ${key}，已按高分子族系类比「${matched.analog}」推演初步工艺窗口`,
        "为严守工业零幻觉红线，需资深工艺师核定收缩率/流长比后方可进入确定性计算，标定后将永久沉淀至企业经验库",
      ],
      suggestedCalibration: {
        materialKey: key,
        shrinkageLow: matched.shrinkageLow,
        shrinkageHigh: matched.shrinkageHigh,
        maxFlowRatio: matched.maxFlowRatio,
        baseDraftDeg: matched.baseDraftDeg,
        ventDepthMm: matched.ventDepthMm,
      },
    };
  }

  return {
    category: "NOVEL_MATERIAL",
    label: `未知特种材料：${key}`,
    confidencePct: 42,
    analogBaseline: "暂缺精确同族物性基准（需先查阅供应商 TDS 物性表）",
    draftJudgment: `检测到库外新牌号「${key}」。基于工程保守原则，系统仅给出通用热塑性工程料参考起步值（收缩率 0.6%–1.0%，流长比 120:1，一级排气 2.5 丝），强烈建议按原料商 TDS 物性表完成下方专家标定后再沉淀入库。`,
    assumptions: [
      "当前为低置信度保守估算（42%），未验证腐蚀性与玻纤含量",
      "标定并沉淀至企业经验库后，下次遇到该材料将直接以高置信度确定性执行",
    ],
    suggestedCalibration: {
      materialKey: key,
      shrinkageLow: 0.6,
      shrinkageHigh: 1.0,
      maxFlowRatio: 120,
      baseDraftDeg: 1.25,
      ventDepthMm: 0.025,
    },
  };
}

export function detectSpecialProcesses(text: string): string[] {
  const found: string[] = [];
  if (/双色|二次包胶|包胶|TPE|TPV|软硬胶|密封唇/i.test(text)) {
    found.push("双色/TPE软硬胶二次包胶密封唇");
  }
  if (/微发泡|MuCell|发泡减重/i.test(text)) {
    found.push("物理微发泡减重工艺 (MuCell)");
  }
  if (/急冷急热|RHCM|高光无痕|蒸汽模温/i.test(text)) {
    found.push("急冷急热高光无痕成型 (RHCM)");
  }
  if (/气辅|气体辅助/i.test(text)) {
    found.push("气体辅助注塑成型 (GAIM)");
  }
  return found;
}

export function evaluateNovelSpecialProcess(spec: PartSpec): {
  draft: NovelSituationDraft | null;
  graduatedCase: { id: string; title: string; engineeringJudgment: string; approver: string } | null;
} {
  const notes = spec.specialProcessNotes ?? [];
  if (notes.length === 0) return { draft: null, graduatedCase: null };

  // Match strictly on special process terms (avoid cross-matching TPE overmold just because partName is "前窗盖")
  const processQuery = notes.join(" ");
  const hits = retrieveRelevantCases(processQuery, "node2", 5).filter(
    (h) => h.scenarioType === "SPECIAL_PROCESS"
  );

  // Check if an engineer-graduated special process case matches! (Graduation Mechanism!)
  const graduatedHit = hits.find((h) => h.graduated === true && h.scenarioType === "SPECIAL_PROCESS");
  if (graduatedHit) {
    return {
      draft: null,
      graduatedCase: {
        id: graduatedHit.id,
        title: graduatedHit.title,
        engineeringJudgment: graduatedHit.engineeringJudgment,
        approver: graduatedHit.approver,
      },
    };
  }

  const topHit = hits[0];
  if (topHit) {
    return {
      draft: {
        category: "SPECIAL_PROCESS",
        label: `识别到特种新工艺：${notes.join(" + ")}`,
        confidencePct: 76,
        analogBaseline: `命中种子参考案例「${topHit.title}」（尚未经本厂专家毕业签核）`,
        draftJudgment: topHit.engineeringJudgment,
        assumptions: [
          `已检索到参考案例 [${topHit.id}]，但尚未由本厂工程师确认毕业`,
          "确认并勾选「沉淀至企业经验库」后该特种工艺将自动【毕业】：下次再遇同类工艺置信度直达 92% 并自动绿灯应用！",
        ],
      },
      graduatedCase: null,
    };
  }

  return {
    draft: {
      category: "SPECIAL_PROCESS",
      label: `首次遇到特种新工艺：${notes.join(" + ")}`,
      confidencePct: 56,
      analogBaseline: "静态规则库暂无专用公式，基于注塑第一性原理推演初步对策",
      draftJudgment: `检测到超出常规单色注塑的新工艺诉求【${notes.join("、")}】：建议在标准 5 节点方案基础上，额外评估模具热平衡分区、专用进气/密封接口及试模工艺窗口，并由主责工程师确认后沉淀毕业。`,
      assumptions: [
        "当前经验库未检索到同类毕业案例（置信度 56%），已自动挂起等待人工专家审定",
        "审定并勾选「沉淀至企业经验库」后，该工艺立即【毕业】——下次再遇同类工艺直接 92% 置信度自动套用并绿灯放行！",
      ],
    },
    graduatedCase: null,
  };
}
