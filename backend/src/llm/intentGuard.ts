import type { NovelSituationDraft } from "@mold-agent/shared";
import { getCustomMaterials } from "../engine/experienceStore.js";
import { buildNovelMaterialDraft } from "../engine/novelCaseReasoner.js";
import { listSupportedMaterials } from "../engine/rulesLoader.js";

export interface IntentGuardResult {
  allowed: boolean;
  category: "INJECTION_MOLD" | "OUT_OF_SCOPE" | "HOT_RUNNER_BOUNDARY" | "UNKNOWN_MATERIAL";
  reply?: string;
  badge?: string;
  novelSituation?: NovelSituationDraft;
}

const NON_INJECTION_PATTERNS = [
  /压铸|铝合金模|镁合金|锌合金|冲压模|级进模|落料模|吹塑模|吸塑模|滚塑模|锻造模|砂型铸造|铸铁/,
  /天气|股票|菜谱|写诗|翻译|讲笑话|写一篇小说|帮我算命|情感咨询|旅游攻略/,
];

const HOT_RUNNER_INTERNAL_PATTERN =
  /热流道.*(内部|流道板设计|发热圈|加热棒|热电偶布线|温控电路|喷嘴内部结构)|帮我设计热流道本体/;

const UNKNOWN_RESIN_PATTERN =
  /\b(PEEK|PPSU|LCP|PEI|PTFE|PVDF|PSU|PMMA|PBT|PET|HIPS|GPPS|PA6(?!6)|ASA|PPS|COC|COP|PLA|TPU|TPE|SILICONE)\b|聚醚醚酮|聚四氟乙烯|液晶聚合物|硅胶液态|亚克力|有机玻璃|聚苯乙烯/i;

export function checkIntentGuard(userText: string): IntentGuardResult {
  const text = userText.trim();
  if (!text) {
    return {
      allowed: false,
      category: "OUT_OF_SCOPE",
      badge: "输入为空",
      reply: "请输入注塑塑料件的工程参数（如产品名称、塑料牌号、尺寸、壁厚、拔模、倒扣及年产量），或直接点击上方 4 个工业预设案例启动工作流。",
    };
  }

  // 1. Hot runner internal boundary notice (Enterprise Matrix dark knowledge)
  if (HOT_RUNNER_INTERNAL_PATTERN.test(text)) {
    return {
      allowed: false,
      category: "HOT_RUNNER_BOUNDARY",
      badge: "外协边界拦截",
      reply:
        "【工程边界声明 · 热流道外协分工】根据一线注塑模具开发规范，热流道内部流道板、发热圈与温控电路属于外部专业热流道供应商定制范畴，本智能体严格不越界代设计热流道本体。\n\n在节点 2（浇注规划）中，我可以为你完成冷/热流道选型、进胶口数量与禁忌审查，并自动输出向热流道供应商索取【3D 切体（含避空/安装空间/螺丝孔，供模具侧单次布尔求差）】的标准协作接口单。",
    };
  }

  // 2. Non-injection molding or off-topic out-of-scope refusal
  for (const pattern of NON_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return {
        allowed: false,
        category: "OUT_OF_SCOPE",
        badge: "超纲拒答",
        reply:
          "【能力边界拒答】检测到你的请求超出了「热塑性塑料注塑模具全流程开发」工程范畴（如压铸/冲压/吹塑工艺或非模具闲聊）。为避免跨工艺参数误导，本智能体拒绝编造回答。\n\n本系统专注于注塑模具 5 大开发节点（DFM 合规审查 → 成型工艺与浇注 → 分型面/模架/抽芯与维特·燕秀外挂派生 → 冷却/顶出/排气 → 钢材选型与 BOM 审签），支持牌号：" +
          listSupportedMaterials().join("、") +
          "。",
      };
    }
  }

  // 3. Unknown resin explicit refusal + Low-Confidence Novel Case Draft (unless already learned by engineer!)
  const unknownMatch = text.match(UNKNOWN_RESIN_PATTERN);
  if (unknownMatch) {
    const matKey = unknownMatch[0].trim().toUpperCase();
    // Allow TPE/TPU when mentioned as secondary overmold soft seal lip alongside a known primary resin
    const isSecondaryOvermoldSoftLip =
      /^(TPE|TPU)$/.test(matKey) &&
      /包胶|双色|密封唇|软硬胶/.test(text) &&
      /(PP\+EPDM|PP-TD20|PA66|PC\+ABS|\bABS\b|\bPC\b|\bPP\b)/i.test(text);
    const customMats = getCustomMaterials();
    if (!isSecondaryOvermoldSoftLip && !customMats[matKey]) {
      const draft = buildNovelMaterialDraft(matKey);
      return {
        allowed: false,
        category: "UNKNOWN_MATERIAL",
        badge: `新材料推演 (${draft.confidencePct}%)`,
        novelSituation: draft,
        reply: `【工业新情况 · 未收录材料低置信度推演 (${draft.confidencePct}%)】检测到库外材料「${matKey}」。\n• 类比基线：${draft.analogBaseline}\n• 初步工程判断：${draft.draftJudgment}\n\n为严守工业确定性红线，系统拒绝直接凭估算值跑完下游计算。你可以在下方「新材料专家标定卡」核定物性并一键沉淀至企业经验库——标定后再次输入「${matKey}」即可全自动确定性运行！`,
      };
    }
  }

  return { allowed: true, category: "INJECTION_MOLD" };
}
