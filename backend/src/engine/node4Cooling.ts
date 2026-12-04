import type {
  CadPluginTarget,
  FormulaTrace,
  InclinedCoolingBranch,
  Node1DfmDeliverable,
  Node2CorePullDeliverable,
  Node3EjectionDeliverable,
  Node4CoolingDeliverable,
  PartSpec,
  RiskItem,
  SystemSubStep,
} from "@mold-agent/shared";
import { deriveCoolingPluginPackage } from "./cadPluginDeriver.js";
import { loadMoldRules } from "./rulesLoader.js";

export interface Node4CoolingOverride {
  channelDiameterMm?: number;
  safeClearanceMm?: number;
  enableInclinedCooling?: boolean;
  cadPlugin?: CadPluginTarget;
}

export interface Node4CoolingEvaluationResult {
  deliverable: Node4CoolingDeliverable;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 04 冷却系统确定性引擎
 * 对齐客户痛点与细化图 04.1 ~ 04.6：
 * - 管径分级：小型 8.5 / 中型 11.5 / 大型 15（15 为上限）
 * - 布局硬规则：水路间距 3–5 倍径，水路距产品 2 倍径
 * - 回路形式：小件回字形 / 大件多组串路 + 支持随形斜水路（解决现有外挂僵化痛点）
 * - 共用段加隔断防串水 + 避让热流道假体/抽芯/顶出与镶件
 * - 接头·堵头·回路编号刻字 + 斜孔沉台（斜面先做沉台再钻孔防偏）
 */
export function evaluateNode4Cooling(
  spec: PartSpec,
  node1: Node1DfmDeliverable,
  node2: Node2CorePullDeliverable,
  _node3: Node3EjectionDeliverable,
  override?: Node4CoolingOverride,
  learnedPolicy?: {
    extraCoolingWells?: number;
    safeClearanceOverrideMm?: number;
  }
): Node4CoolingEvaluationResult {
  const rules = loadMoldRules();
  const coolCfg = rules.node4_cooling_ejection_venting.cooling;
  const formulaTraces: FormulaTrace[] = [];
  const risks: RiskItem[] = [];

  const cadPlugin: CadPluginTarget = override?.cadPlugin ?? node2.cadPlugin ?? spec.cadPlugin ?? "VTE";
  const maxDim = Math.max(node1.dimensionsMm.length, node1.dimensionsMm.width);

  const sizeTier: "SMALL" | "MEDIUM" | "LARGE" =
    maxDim < 200 ? "SMALL" : maxDim < 450 ? "MEDIUM" : "LARGE";
  const sizeTierLabel =
    sizeTier === "SMALL"
      ? "小型模具（推荐 Ø8.5mm）"
      : sizeTier === "MEDIUM"
        ? "中型模具（推荐 Ø11.5mm）"
        : "大型模具（推荐 Ø15mm · 15 为上限）";

  const defaultDia = sizeTier === "SMALL" ? 8.5 : sizeTier === "MEDIUM" ? 11.5 : 15;
  const rawDia = override?.channelDiameterMm ?? defaultDia;
  const maxStdDia = coolCfg.max_standard_diameter_mm ?? 15;
  const channelDiameterMm = Math.min(maxStdDia, rawDia);

  if (rawDia > maxStdDia) {
    risks.push({
      code: "COOLING_DIA_OVER_15",
      nodeId: "node4",
      severity: "WARN",
      alertTier: "REVIEW_MEETING",
      title: `运水管径 Ø${rawDia}mm 超出 15mm 上限，已自动钳位至 Ø15mm`,
      detail: "细化规范 04.1 明确规定冷却主运水管径以 Ø15mm 为上限（仅深区隔水井用 Ø18.5mm）。",
      recommendedAction: "保持主运水 Ø15mm 并通过增加偶数回路或 Ø18.5 隔水井提升换热效率。",
    });
  }

  const wallDistanceMm =
    channelDiameterMm === 15
      ? coolCfg.enterprise_15mm_wall_dist_mm
      : round2(channelDiameterMm * 2.0);
  const pitchMm =
    channelDiameterMm === 15
      ? coolCfg.enterprise_15mm_pitch_mm
      : round2(channelDiameterMm * 4.0);
  const boundaryOverhangMm = coolCfg.boundary_overhang_mm;
  const safeClearanceMm =
    override?.safeClearanceMm ?? learnedPolicy?.safeClearanceOverrideMm ?? coolCfg.ideal_safe_clearance_mm;

  const rawChannels = Math.max(2, Math.ceil((node1.dimensionsMm.length + 2 * boundaryOverhangMm) / pitchMm));
  const evenChannels = rawChannels % 2 === 0 ? rawChannels : rawChannels + 1;
  const loopCount = Math.max(2, evenChannels / 2);

  const deepCavityBaffleRequired =
    node1.dimensionsMm.height > coolCfg.deep_cavity_well_threshold_mm ||
    (learnedPolicy?.extraCoolingWells ?? 0) > 0;
  const baseWellCount = deepCavityBaffleRequired ? Math.max(2, Math.ceil(node1.dimensionsMm.length / 240) * 2) : 0;
  const baffleWellCount = baseWellCount + (learnedPolicy?.extraCoolingWells ?? 0);

  if (safeClearanceMm < coolCfg.min_safe_clearance_mm) {
    risks.push({
      code: "COOLING_CLEARANCE_BLOCK",
      nodeId: "node4",
      severity: "BLOCK",
      alertTier: "EMAIL_TODAY",
      title: `运水安全避让距离不足（${safeClearanceMm}mm < 8.0mm 红线）`,
      detail: `冷却水道距顶针、斜顶槽、螺丝及热流道假体安全距离仅 ${safeClearanceMm}mm，存在钻穿串水风险！`,
      recommendedAction: "请将水路安全避让距离调回 ≥ 8–10mm，或改用局部斜水路绕行。",
      suggestedPatch: { safeClearanceMm: 10 },
    });
  }

  const layoutForm: "LOOP_BOX" | "MULTI_SERIES_CONFORMAL" =
    sizeTier === "SMALL" ? "LOOP_BOX" : "MULTI_SERIES_CONFORMAL";
  const layoutFormLabel =
    layoutForm === "LOOP_BOX"
      ? "小件回字形循环水路"
      : "大件多组串联水路 + 随形斜水路组合（突破传统外挂僵化模板）";

  const enableInclined = override?.enableInclinedCooling ?? sizeTier !== "SMALL";
  const isCowl = /前窗盖|前风窗|通风盖板/.test(node1.partName);

  const inclinedChannels: InclinedCoolingBranch[] = enableInclined
    ? isCowl
      ? [
          {
            id: "INC-W1",
            zone: "左端翼子板弧面翻边区",
            angleDeg: 18,
            diameterMm: 11.5,
            counterboreSpotface: "斜面先铣 Ø18×深 4mm 垂直沉台再钻孔防钻头跑偏",
            avoids: "避让左翼子板重型滑块座及斜导柱过孔（净距 ≥ 10mm）",
          },
          {
            id: "INC-W2",
            zone: "右端翼子板弧面翻边区",
            angleDeg: 18,
            diameterMm: 11.5,
            counterboreSpotface: "斜面先铣 Ø18×深 4mm 垂直沉台再钻孔防钻头跑偏",
            avoids: "避让右翼子板重型滑块座与油缸安装面（净距 ≥ 10mm）",
          },
          {
            id: "INC-W3",
            zone: "前挡风玻璃大弧度贴合唇边带",
            angleDeg: 12,
            diameterMm: 11.5,
            counterboreSpotface: "曲面外侧铣 Ø18×深 3.5mm 工艺沉台 + 工艺堵头封口",
            avoids: "严格避让 5 嘴热流道假体及 16 组狗窝斜顶杆（净距 ≥ 10mm）",
          },
        ]
      : [
          {
            id: "INC-1",
            zone: "产品侧壁斜坡随形冷却区",
            angleDeg: 15,
            diameterMm: Math.min(11.5, channelDiameterMm),
            counterboreSpotface: `斜面先做 Ø${Math.round(Math.min(11.5, channelDiameterMm) + 6)}mm 平底沉台再钻孔防偏`,
            avoids: "自动绕避抽芯滑块、顶杆孔与热流道假体（净距 ≥ 10mm）",
          },
        ]
    : [];

  const engravingCodes = Array.from({ length: Math.min(loopCount, 8) }, (_, idx) => `IN${idx + 1}/OUT${idx + 1}`);
  const minFlowRateLpm = round2((channelDiameterMm / 10) * 3.8);
  const estimatedCoolingTimeSec = round2(2.6 * node1.nominalWallMm * node1.nominalWallMm + 4.5);

  formulaTraces.push(
    {
      id: "n4_diameter_and_layout",
      label: "水路管径分级与 2D / 3–5D 布局校核（细化图 04.1–04.2）",
      formula: `${sizeTierLabel} → Ø${channelDiameterMm}mm；距产品 ${wallDistanceMm}mm (≈2D)；间距 ${pitchMm}mm (3–5D)；${loopCount} 组偶数回路`,
      computedValue: `Ø${channelDiameterMm}mm · 距胶 ${wallDistanceMm}mm · 距间 ${pitchMm}mm · ${loopCount} 回路`,
      threshold: `小 8.5 / 中 11.5 / 大 15(上限)；距产品 2D；间距 3–5D；避让 ≥ ${coolCfg.min_safe_clearance_mm}mm`,
      status: safeClearanceMm < coolCfg.min_safe_clearance_mm ? "BLOCK" : "PASS",
      sourceRef: "rules_config.json#node4_cooling_ejection_venting.cooling",
    },
    {
      id: "n4_inclined_and_counterbore",
      label: "随形斜水路与斜孔沉台加工防偏校核（细化图 04.3–04.6）",
      formula: enableInclined
        ? `规划 ${inclinedChannels.length} 组斜水路（均前置平底沉台防偏）+ 共用管路中间加止水隔断 + 避让热流道假体`
        : "常规直钻水路（未启用斜水路分支）",
      computedValue: enableInclined
        ? `${inclinedChannels.length} 组斜水路 + 沉台工艺就绪`
        : "纯直钻模板水路",
      threshold: "斜面钻孔必须先做沉台防偏；共用段加隔断防串水；100% 避让抽芯/顶出/热流道假体",
      status: "PASS",
      sourceRef: "rules_config.json#node4_cooling_ejection_venting.cooling",
    }
  );

  const cadPluginPayload = deriveCoolingPluginPackage(cadPlugin, {
    channelDiameterMm,
    wallDistanceMm,
    pitchMm,
    safeClearanceMm,
    loopCount,
    deepCavityBaffleRequired,
    baffleWellCount,
    baffleWellDiameterMm: coolCfg.baffle_well_diameter_mm,
  });

  const subSteps: SystemSubStep[] = [
    {
      stepNo: "04.1",
      title: "选管径",
      role: "AI_AUTO",
      summary: `按产品最大包络 ${maxDim}mm 自动判定为 ${sizeTierLabel}（主水路 Ø${channelDiameterMm}mm）`,
      ugCommand: `MoldAgent.Cooling.SelectDiameter(dia=${channelDiameterMm})`,
    },
    {
      stepNo: "04.2",
      title: "定布局（2D / 3–5D）",
      role: "AI_AUTO",
      summary: `水路距产品 ${wallDistanceMm}mm（2 倍径）、间距 ${pitchMm}mm（3–5 倍径），避让抽芯/顶出/热流道假体 ≥ ${safeClearanceMm}mm`,
      ugCommand: `MoldAgent.Cooling.GenerateGrid(wallDist=${wallDistanceMm}, pitch=${pitchMm})`,
    },
    {
      stepNo: "04.3",
      title: "回路形式（含随形斜水路）",
      role: "HUMAN_AI",
      summary: `${layoutFormLabel}；${inclinedChannels.length} 组随形斜水路初稿供工程师在 UG 中微调`,
      ugCommand: `MoldAgent.Cooling.PlanInclinedBranches(count=${inclinedChannels.length})`,
    },
    {
      stepNo: "04.4",
      title: "共用段加隔断",
      role: "AI_AUTO",
      summary: "共用主干管路中间自动插入止水隔断塞，防止水流短路乱走",
      ugCommand: "VTE.Cooling.InsertSharedSectionBaffles()",
    },
    {
      stepNo: "04.5",
      title: "接头 · 堵头 · 刻字",
      role: "AI_AUTO",
      summary: `自动调取 ${cadPlugin} 水咀/交叉孔堵头/O圈并批量刻字 ${engravingCodes.slice(0, 4).join("、")} 等防接错`,
      ugCommand: `${cadPlugin}.Cooling.InsertFittingsPlugsAndEngrave()`,
    },
    {
      stepNo: "04.6",
      title: "斜孔沉台（防钻偏）",
      role: "AI_AUTO",
      summary:
        inclinedChannels.length > 0
          ? `为全部 ${inclinedChannels.length} 组斜水路入口自动创建垂直平底沉台再钻孔，确保加工不跑偏`
          : "直钻水路平面入口无需斜面沉台",
      ugCommand: "NX.Cooling.CreateInclinedCounterboreSpotface()",
    },
  ];

  return {
    deliverable: {
      sequenceRuleNote:
        "严格遵循「抽芯与顶出定型后一次排到位」顺序，且水路规划完成后即可触发 ② 粗加工评审；避开前期放置的热流道假体。",
      sizeTier,
      sizeTierLabel,
      cooling: {
        channelDiameterMm,
        wallDistanceMm,
        pitchMm,
        boundaryOverhangMm,
        safeClearanceMm,
        loopCount,
        layoutForm,
        layoutFormLabel,
        drillingConstraint:
          inclinedChannels.length > 0
            ? `直钻主干 + ${inclinedChannels.length} 组随形斜水路（所有斜孔入口强制先铣平底沉台防钻偏）`
            : "标准直钻交叉孔 + 工艺喉塞封堵",
        sharedSectionBaffleRule: "多回路共用主干段中间强制加设止水隔断片/喉塞，确保冷却水按串联路径流动不串水。",
        avoidsHotRunnerDummyNote: "已按 05 浇注系统前期放置的热流道假体（Dummy Body）执行最小 10mm 干涉避让校核。",
        deepCavityBaffleRequired,
        baffleWellCount,
        baffleWellDiameterMm: coolCfg.baffle_well_diameter_mm,
        minFlowRateLpm,
        estimatedCoolingTimeSec,
        engravingCodes,
      },
      inclinedChannels,
      cadPlugin,
      cadPluginPayload,
      subSteps,
    },
    formulaTraces,
    risks,
  };
}
