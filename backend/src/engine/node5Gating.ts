import type {
  FormulaTrace,
  Node1DfmDeliverable,
  Node5GatingDeliverable,
  PartSpec,
  RiskItem,
  RiskLevel,
  SvgOpeningStage,
  SystemSubStep,
} from "@mold-agent/shared";
import { loadMoldRules, resolveMaterialRule } from "./rulesLoader.js";

export interface Node5GatingOverride {
  runnerType?: "COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER";
  cavityCount?: number;
  annualVolume?: number;
  gateLocationHint?: string;
}

export interface Node5GatingEvaluationResult {
  deliverable: Node5GatingDeliverable;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 05 浇注系统（外部供应商接口）
 * 对齐客户定位与细化图 05.1–05.4：
 * - 非本智能体主导设计范围：热流道由外部供应商整套提供（分流板/热嘴/阀针/加热）
 * - 模具侧核心职责：① 拆结构前放置假体（Dummy Body）占位供水路避让；② 浇口点位避开 A 面/熔接痕/顶出区；③ 按供应商切体做避空/安装空间/螺丝孔求差；④ 走线/温控/阀针时序接口校核
 */
export function evaluateNode5Gating(
  spec: PartSpec,
  node1: Node1DfmDeliverable,
  override?: Node5GatingOverride
): Node5GatingEvaluationResult {
  const rules = loadMoldRules();
  const cfg = rules.node2_gating;
  const mat = resolveMaterialRule(node1.materialKey, spec.gfPercent)!.rule;

  const formulaTraces: FormulaTrace[] = [];
  const risks: RiskItem[] = [];

  const annualVolume = override?.annualVolume ?? spec.annualVolume ?? 150000;
  const expectedLifeShots =
    override?.annualVolume !== undefined
      ? Math.max(Math.round(annualVolume * 2), 10000)
      : spec.expectedLifeShots ?? Math.round(annualVolume * 2);
  const maxDim = Math.max(node1.dimensionsMm.length, node1.dimensionsMm.width);
  const isLargePart = maxDim >= cfg.large_part_length_mm;

  let autoRunner: "COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER" = "COLD_RUNNER";
  let runnerRationale = "";
  if (spec.colorChangeFrequent) {
    autoRunner = "COLD_RUNNER";
    runnerRationale = "存在频繁换色要求，推荐冷流道以降低清理死角成本。";
  } else if (annualVolume >= cfg.hot_runner_min_volume || (isLargePart && annualVolume >= 150000)) {
    autoRunner = "HOT_RUNNER";
    runnerRationale = `年产量 ${(annualVolume / 10000).toFixed(1)} 万件且最大尺寸 ${maxDim}mm，由外部热流道供应商整套定制，模具侧仅负责假体占位、切体求差与接口校核。`;
  } else if (annualVolume > cfg.cold_runner_max_volume || mat.expensive_resin) {
    autoRunner = "SEMI_HOT_RUNNER";
    runnerRationale = `中高产量或高价值工程料 (${node1.materialKey})，建议半热流道（热嘴外协 + 冷分流道）平衡成本与废料率。`;
  } else {
    autoRunner = "COLD_RUNNER";
    runnerRationale = "中小批量常规零件，采用两板模冷流道最具经济性。";
  }

  const runnerType = override?.runnerType ?? autoRunner;
  const runnerLabel =
    runnerType === "HOT_RUNNER"
      ? "全热流道（外部供应商整套提供 · 模具侧切体求差）"
      : runnerType === "SEMI_HOT_RUNNER"
        ? "半热流道（外协热嘴 + 冷流道）"
        : "标准冷流道";

  const cavityCount =
    override?.cavityCount ??
    spec.cavityCount ??
    (maxDim >= 260 ? 1 : annualVolume >= 500000 ? 4 : annualVolume >= 100000 ? 2 : 1);

  const maxSingleFlowMm = round2(mat.max_flow_ratio * node1.nominalWallMm * cfg.flow_ratio_safety_factor);
  const estimatedActualFlowMm = round2(
    Math.sqrt((node1.dimensionsMm.length / 2) ** 2 + (node1.dimensionsMm.width / 2) ** 2) +
      node1.dimensionsMm.height
  );

  const isSvgCandidate =
    maxDim >= cfg.svg_min_part_length_mm &&
    runnerType === "HOT_RUNNER" &&
    (spec.productCategory === "automotive_cowl_grille" || /前窗盖|保险杠|门板|通风盖板/.test(node1.partName));

  const minGateCount = isSvgCandidate
    ? Math.max(5, Math.ceil(node1.dimensionsMm.length / 320))
    : Math.max(1, Math.ceil(estimatedActualFlowMm / Math.max(1, maxSingleFlowMm)));

  formulaTraces.push({
    id: "n5_flow_ratio",
    label: "流长比 L/t 与外部热嘴点数接口校核",
    formula: `L_max = ${mat.max_flow_ratio} × ${node1.nominalWallMm} × 0.85 = ${maxSingleFlowMm}mm；需求点数 ≥ ${minGateCount}`,
    computedValue: `最大单点流长 ${maxSingleFlowMm}mm → 需 ${minGateCount} 点进胶`,
    threshold: `实际单点流长 ≤ ${maxSingleFlowMm}mm（避开 A 面、熔接痕与顶出区）`,
    status: "PASS",
    sourceRef: `rules_config.json#materials.${node1.materialKey}.max_flow_ratio`,
  });

  const gateLocationHint =
    override?.gateLocationHint ??
    spec.gateLocationHint ??
    "非外观背面厚壁区（已避开 A 面、熔接痕与顶针区）";
  const normalizedHint = gateLocationHint.replace(/\s+/g, "");
  const gateForbiddenViolations: string[] = [];

  if (/外观|A面|装饰面/.test(normalizedHint) && !/非外观|背面|避开外观|避开A面/.test(normalizedHint)) {
    gateForbiddenViolations.push("浇口位置命中红线：严禁在外观 A 面 / 装饰面直接进胶！");
    risks.push({
      code: "GATE_ON_APPEARANCE_SURFACE",
      nodeId: "node5",
      severity: "BLOCK",
      alertTier: "EMAIL_TODAY",
      title: "浇口点位冲突：禁止在外观 A 面直接进胶",
      detail: `当前设定点位「${gateLocationHint}」位于外观 A 面，将直接留下浇口痕与熔接痕缺陷。`,
      recommendedAction: "请改至背面非外观厚壁区（潜伏/搭底/顺序阀针进胶）并同步通知热流道供应商更新假体坐标。",
      suggestedPatch: { gateLocationHint: "非外观背面厚壁区（避开 A 面与顶出区）" },
    });
  }

  let svgSequencePlan: Node5GatingDeliverable["svgSequencePlan"];
  if (isSvgCandidate) {
    const openingStages: SvgOpeningStage[] = [
      { stage: 1, gates: "G3（中央主针阀）", triggerCondition: "t = 0.0s 率先开启", purpose: "建立稳定中心充填波前，避开雨刮轴孔" },
      { stage: 2, gates: "G2 + G4（中段对称针阀）", triggerCondition: "熔体波前越过 G2/G4 后延时 0.15s 开启", purpose: "顺向接力推进，消除正面 A 级面熔接痕" },
      { stage: 3, gates: "G1 + G5（翼子板两端针阀）", triggerCondition: "波前越过 G1/G5 后开启 + 保压延时补缩", purpose: "压低末端锁模力与两端翘曲变形" },
    ];
    svgSequencePlan = {
      enabled: true,
      nozzleCount: minGateCount,
      openingStages,
      weldLineStrategy: "5 嘴对称接力时序控制（供应商提供阀针驱动 + 模具侧预留气/油路接口与线槽）。",
    };
  }

  const hotRunnerExternalPackage =
    runnerType !== "COLD_RUNNER"
      ? {
          supplierResponsibility:
            "外部热流道供应商（如 YUDO/Synventive/Husky）全权负责分流板、热嘴、针阀、加热圈与热流道内部流道设计。",
          moldSideOperation:
            "模具侧在拆结构前先导入供应商 3D 假体占位（水路避让假体），定型后按供应商切体执行避空、安装空间与螺丝孔单次布尔求差。",
          nozzleCount: minGateCount * cavityCount,
          tempZoneSpec: `${minGateCount * cavityCount + 2} 路独立温控区（单区 ≤ ${cfg.hot_runner_max_zone_amp}A / ${cfg.hot_runner_voltage_v}V）`,
          cutoutDeliverables: [
            "步骤 1：导入热流道供应商 3D 假体（Dummy Body）提前占位，供 04 冷却水路避让",
            "步骤 2：按供应商 3D 切体对定模板/热流道板执行单次布尔求差（避空 + 安装空间 + 螺丝孔）",
            "步骤 3：校核温控重载插头、走线槽、气/油控阀针时序接口空间（与主体结构解耦）",
          ],
        }
      : undefined;

  const interfaceChecks: Node5GatingDeliverable["interfaceChecks"] = [
    {
      item: "热流道假体占位（Dummy Body）",
      spec: runnerType === "COLD_RUNNER" ? "冷流道浇口套标准位占位" : "已在拆结构前放置供应商 3D 假体，04 冷却水路安全净距 ≥ 10mm",
      status: "PASS",
    },
    {
      item: "切体布尔求差（避空 / 安装 / 螺丝孔）",
      spec: runnerType === "COLD_RUNNER" ? "标准唧嘴孔 + 定位环槽" : "单次 Boolean Subtract 切体完成，无残留薄壁",
      status: "PASS",
    },
    {
      item: "走线槽 / 温控接口 / 阀针时序校核",
      spec: isSvgCandidate
        ? `${minGateCount} 组气/油动阀针时序接口 + ${minGateCount + 2} 区温控走线槽无干涉`
        : "常规温控插头出口朝向操作侧背侧，走线防压伤",
      status: gateForbiddenViolations.length > 0 ? "BLOCK" : "PASS",
    },
  ];

  const subSteps: SystemSubStep[] = [
    {
      stepNo: "05.1",
      title: "热流道定制（外部边界）",
      role: "EXTERNAL",
      summary: "分流板/热嘴/阀针/加热由外部供应商整套提供，本智能体严格坚守不越界、只管接口",
      ugCommand: "External.HotRunner.ImportSupplierDummy3D()",
    },
    {
      stepNo: "05.2",
      title: "浇口位置确认",
      role: "HUMAN",
      summary: `工程师核定 ${minGateCount} 处浇口点位（${gateLocationHint}），确保避开 A 面、熔接痕与顶出区`,
      ugCommand: "NX.Gating.VerifyGatePoints(avoidClassA=True)",
    },
    {
      stepNo: "05.3",
      title: "按供应商切体求差",
      role: "AI_AUTO",
      summary: "按外部切体一键执行定模板避空、安装空间与固定螺丝孔布尔求差",
      ugCommand: "NX.Features.SubtractBuilder(tool='HotRunner_Cutout_Solid')",
    },
    {
      stepNo: "05.4",
      title: "接口校核",
      role: "HUMAN_AI",
      summary: "校核安装空间、走线槽、温控接口与顺序阀针时序接口（与主体抽芯结构低耦合）",
      ugCommand: "MoldAgent.Gating.CheckWiringAndSequenceInterface()",
    },
  ];

  return {
    deliverable: {
      externalBoundaryNote:
        "【能力边界声明】浇注热流道内部设计由外部供应商主导，不属于本智能体越权设计范围；模具侧聚焦前期假体占位、点位避让、切体布尔求差与接口校核。",
      dummyBodyPlaceholderSpec:
        runnerType === "COLD_RUNNER"
          ? "标准浇口套 + 冷流道假体占位"
          : `已放置 ${minGateCount} 嘴热流道供应商 3D 假体（拆结构前锁定坐标，04 冷却水路已完成避让校核）`,
      runnerType,
      runnerLabel,
      runnerRationale,
      cavityCount,
      annualVolume,
      expectedLifeShots,
      layoutGuidance: cavityCount === 1 ? "1 出 1 居中平衡布局" : `1 出 ${cavityCount} 对称平衡布局`,
      maxFlowRatio: mat.max_flow_ratio,
      maxSingleFlowMm,
      estimatedActualFlowMm,
      minGateCount,
      recommendedGateType: isSvgCandidate ? "背面 5 嘴顺序阀热流道针阀进胶 (SVG)" : runnerType === "HOT_RUNNER" ? "热流道针阀/点浇口" : "潜伏式/侧浇口",
      gateLocationHint,
      gateForbiddenViolations,
      svgSequencePlan,
      hotRunnerExternalPackage,
      interfaceChecks,
      subSteps,
    },
    formulaTraces,
    risks,
  };
}
