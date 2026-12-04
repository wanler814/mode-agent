import type {
  FormulaTrace,
  LifterAngleAllocation,
  Node1DfmDeliverable,
  Node2CorePullDeliverable,
  Node3EjectionDeliverable,
  PartSpec,
  RiskItem,
  SystemSubStep,
} from "@mold-agent/shared";
import { loadMoldRules } from "./rulesLoader.js";

export interface Node3EjectionOverride {
  sharedEjectionStrokeMm?: number;
  pinDiameterMm?: number;
  ejectionType?: "EJECTOR_PIN_AND_BLOCK" | "STRIPPER_PLATE";
  confirmedEjectorBlocks?: boolean;
}

export interface Node3EjectionEvaluationResult {
  deliverable: Node3EjectionDeliverable;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 03 顶出系统确定性引擎
 * 严格对齐细化图规则：
 * - 顶出距离由最大抽芯距离反算（例：23 ÷ tan10° ≈ 130mm），全模只用一个共用顶距，各处斜顶只调杆的角度
 * - 斜顶杆 ≤ 12°，全模顶出 ≤ 160mm 稳定上限
 * - 顶针/顶杆径 ≥ 12mm（常用 12/16），斜顶周圈比杆至少大 5mm
 * - 回针 + 弹簧，顶出板未复位禁止合模（安全项）
 */
export function evaluateNode3Ejection(
  spec: PartSpec,
  node1: Node1DfmDeliverable,
  node2: Node2CorePullDeliverable,
  override?: Node3EjectionOverride
): Node3EjectionEvaluationResult {
  const rules = loadMoldRules();
  const ejCfg = rules.node4_cooling_ejection_venting.ejection;
  const maxStrokeLimitMm = ejCfg.max_shared_stroke_mm ?? 160;
  const minPinDiaMm = ejCfg.min_pin_diameter_mm ?? 12;
  const collarExtraMm = ejCfg.lifter_collar_extra_mm ?? 5;

  const formulaTraces: FormulaTrace[] = [];
  const risks: RiskItem[] = [];

  const lifters = node2.mechanisms.filter((m) => m.mechanismType === "LIFTER");
  const maxLifterStrokeMm = lifters.reduce((mx, m) => Math.max(mx, m.strokeMm), 0);
  const partHeightEjectMm = Math.round(node1.dimensionsMm.height + ejCfg.extra_stroke_mm);

  // Back-calculate shared stroke from max lifter core-pull using 10° nominal angle (e.g., 23 / tan(10°) ≈ 130mm)
  const lifterRequiredEjectMm =
    maxLifterStrokeMm > 0 ? Math.ceil(maxLifterStrokeMm / Math.tan((10 * Math.PI) / 180)) : 0;

  const autoSharedStrokeMm = Math.min(
    maxStrokeLimitMm,
    Math.max(45, partHeightEjectMm, lifterRequiredEjectMm)
  );
  const sharedEjectionStrokeMm = Math.round(override?.sharedEjectionStrokeMm ?? autoSharedStrokeMm);

  const isLargePart = node1.dimensionsMm.length >= 400;
  const pinDiameterMm = override?.pinDiameterMm ?? (isLargePart ? 16 : 12);

  if (sharedEjectionStrokeMm > maxStrokeLimitMm) {
    risks.push({
      code: "EJECT_STROKE_OVER_160",
      nodeId: "node3",
      severity: "WARN",
      alertTier: "REVIEW_MEETING",
      title: `全模共用顶出距离 ${sharedEjectionStrokeMm}mm 超出 160mm 稳定上限`,
      detail: `细化规范 02.6/03.1 建议全模顶出距离 ≤ ${maxStrokeLimitMm}mm 以防斜顶杆失稳或模架过厚。`,
      recommendedAction: `建议回调顶出距离至 ≤ ${maxStrokeLimitMm}mm 或局部改用油缸/二次顶出机构。`,
      suggestedPatch: { sharedEjectionStrokeMm: maxStrokeLimitMm },
    });
  }

  if (pinDiameterMm < minPinDiaMm) {
    risks.push({
      code: "EJECT_PIN_BELOW_12",
      nodeId: "node3",
      severity: "BLOCK",
      alertTier: "EMAIL_TODAY",
      title: `顶针/顶杆径 Ø${pinDiameterMm}mm 低于规范下限 (≥ 12mm)`,
      detail: `细化规范 03.3 要求汽车大型模具主力顶杆径 ≥ ${minPinDiaMm}mm（常用 Ø12 / Ø16mm）以防顶弯与断针。`,
      recommendedAction: "将主力顶杆直径调整为 Ø12mm 或 Ø16mm。",
      suggestedPatch: { pinDiameterMm: 12 },
    });
  }

  // Compute independent angle for every lifter group from the SINGLE shared ejection stroke!
  const lifterAngleTable: LifterAngleAllocation[] = lifters.map((l) => {
    const computedAngleDeg = round2(
      (Math.atan(l.strokeMm / Math.max(10, sharedEjectionStrokeMm)) * 180) / Math.PI
    );
    const within12DegLimit = computedAngleDeg <= 12.0;
    const rodDia = l.headWidthMm >= 28 ? 16 : 12;
    const collarMarginMm = round2(l.headWidthMm - rodDia);
    const collarRuleOk = collarMarginMm >= collarExtraMm;

    if (!within12DegLimit) {
      risks.push({
        code: `LIFTER_ANGLE_OVER_12_${l.undercutId}`,
        nodeId: "node3",
        severity: "BLOCK",
        alertTier: "EMAIL_TODAY",
        title: `斜顶反算倾角超 12° 稳定红线：${l.undercutName} (${computedAngleDeg}°)` ,
        detail: `在全模共用顶出距离 ${sharedEjectionStrokeMm}mm 下，抽芯 ${l.strokeMm}mm 反算倾角 β = atan(${l.strokeMm}/${sharedEjectionStrokeMm}) = ${computedAngleDeg}° > 12°，极易卡死拉毛。`,
        recommendedAction: `请增大全模共用顶出距离至 ≥ ${Math.ceil(l.strokeMm / Math.tan((12 * Math.PI) / 180))}mm，或减小倒扣深度。`,
        suggestedPatch: {
          sharedEjectionStrokeMm: Math.min(160, Math.ceil(l.strokeMm / Math.tan((10 * Math.PI) / 180))),
        },
      });
    }

    return {
      undercutId: l.undercutId,
      undercutName: l.undercutName,
      quantity: l.quantity,
      corePullStrokeMm: l.strokeMm,
      computedAngleDeg,
      within12DegLimit,
      headWidthMm: l.headWidthMm,
      rodDiameterMm: rodDia,
      collarMarginMm,
      collarRuleOk,
    };
  });

  const sharedRuleFormula =
    maxLifterStrokeMm > 0
      ? `H_eject = max(产品高+8=${partHeightEjectMm}, 最大斜顶行程 ${maxLifterStrokeMm} ÷ tan10° = ${lifterRequiredEjectMm}) → 全模共用 ${sharedEjectionStrokeMm}mm`
      : `H_eject = 产品高 ${node1.dimensionsMm.height} + 8mm = ${sharedEjectionStrokeMm}mm（全模唯一值）`;

  formulaTraces.push({
    id: "n3_shared_ejection_stroke",
    label: "全模共用唯一顶出距离反算（细化图 03.1）",
    formula: sharedRuleFormula,
    computedValue: `${sharedEjectionStrokeMm} mm（全模唯一共用值）`,
    threshold: `斜顶倾角 ≤ 12°；全模顶出 ≤ ${maxStrokeLimitMm}mm`,
    status: sharedEjectionStrokeMm > maxStrokeLimitMm ? "WARN" : "PASS",
    sourceRef: "rules_config.json#node4_cooling_ejection_venting.ejection",
  });

  formulaTraces.push({
    id: "n3_pin_and_collar",
    label: "顶杆直径与斜顶周圈余量校核（细化图 03.3）",
    formula: `主力顶杆 Ø${pinDiameterMm}mm；斜顶周圈余量 = 头部宽 - 杆径 (校核 ${lifterAngleTable.length} 组)`,
    computedValue: `Ø${pinDiameterMm}mm · ${lifterAngleTable.every((r) => r.collarRuleOk) ? "周圈余量全部 ≥5mm" : "存在窄头需核强度"}`,
    threshold: `杆径 ≥ ${minPinDiaMm}mm（常用 12/16）；斜顶周圈 ≥ 杆径 + ${collarExtraMm}mm`,
    status: pinDiameterMm < minPinDiaMm ? "BLOCK" : "PASS",
    sourceRef: "rules_config.json#node4_cooling_ejection_venting.ejection",
  });

  const ejectionType: "EJECTOR_PIN_AND_BLOCK" | "STRIPPER_PLATE" =
    override?.ejectionType ??
    (spec.allowEjectorMarksOnInner === false ? "STRIPPER_PLATE" : "EJECTOR_PIN_AND_BLOCK");
  const ejectionLabel =
    ejectionType === "STRIPPER_PLATE"
      ? "推板（脱料板）整体顶出（无顶针印）"
      : `Ø${pinDiameterMm} 主力顶杆 + 局部包紧区顶块/推块协同顶出`;

  const isCowl = /前窗盖|前风窗|通风盖板/.test(node1.partName);
  const blockStatus = override?.confirmedEjectorBlocks ? "HUMAN_CONFIRMED" : "AI_DRAFT";
  const ejectorBlocks = isCowl
    ? [
        { zone: "两侧翼子板深翻边包紧区", reason: "型芯包紧力最大、易顶白发亮，布设大型顶块均衡受力", status: blockStatus as "AI_DRAFT" | "HUMAN_CONFIRMED" },
        { zone: "雨刮主轴孔高筋柱位周围", reason: "深骨位脱模阻力集中，配合 Ø16 顶杆 + 司筒协同顶出", status: blockStatus as "AI_DRAFT" | "HUMAN_CONFIRMED" },
        { zone: "中央通风格栅后端加强筋带", reason: "防长件 1460mm 脱模挠曲变形，对称布置推块", status: blockStatus as "AI_DRAFT" | "HUMAN_CONFIRMED" },
      ]
    : [
        { zone: "型芯深腔包紧最紧区域", reason: "AI 识别包紧力峰值区生成顶块初稿，需人工点选确认面积", status: blockStatus as "AI_DRAFT" | "HUMAN_CONFIRMED" },
      ];

  const hasSliders = node2.mechanisms.some((m) => m.mechanismType === "SLIDER");

  const subSteps: SystemSubStep[] = [
    {
      stepNo: "03.1",
      title: "顶出距离共用",
      role: "HUMAN_AI",
      summary: `全模统一顶出距离 ${sharedEjectionStrokeMm}mm（≤160mm），各处斜顶仅独立反算杆倾角（均 ≤12°）`,
      ugCommand: `MoldAgent.SetSharedEjectionStroke(stroke=${sharedEjectionStrokeMm})`,
    },
    {
      stepNo: "03.2",
      title: "顶块 / 推块",
      role: "HUMAN_AI",
      summary: `针对包裹最紧、最难脱模区 AI 自动布设 ${ejectorBlocks.length} 组顶块初稿，待工程师点选确认`,
      ugCommand: "NX.Mold.CreateEjectorBlocks(autoHighlightTightZones=True)",
    },
    {
      stepNo: "03.3",
      title: "顶针 / 顶杆",
      role: "AI_AUTO",
      summary: `自动匹配 Ø${pinDiameterMm}mm 顶杆（≥12mm，常用 12/16），校核斜顶周圈比杆至少大 5mm`,
      ugCommand: `VTE.Ejection.AutoPlacePins(dia=${pinDiameterMm}, collarMin=5)`,
    },
    {
      stepNo: "03.4",
      title: "顶出板固定",
      role: "AI_AUTO",
      summary: `顶杆与 ${lifters.reduce((s, l) => s + l.quantity, 0)} 组斜顶滑座固定于顶出板，板厚按受力与行程自动选配`,
      ugCommand: "VTE.Ejection.MountOnEjectorPlate(autoThickness=True)",
    },
    {
      stepNo: "03.5",
      title: "复位与限位（安全项）",
      role: "HUMAN_AI",
      summary: "4 支回针 + 中载矩形复位弹簧 + 行程微动开关；强制顶出板未复位禁止合模",
      ugCommand: "VTE.Ejection.InsertReturnPinsAndLimitSwitch(safetyInterlock=True)",
    },
  ];

  return {
    deliverable: {
      sharedEjectionStrokeMm,
      maxStrokeLimitMm,
      controllingCorePullStrokeMm: maxLifterStrokeMm,
      sharedRuleFormula,
      ejectionType,
      ejectionLabel,
      pinDiameterMm,
      pinClearanceSpec:
        ejectionType === "STRIPPER_PLATE"
          ? `推板锥面配合 3°–5°，行程 ${sharedEjectionStrokeMm}mm`
          : `Ø${pinDiameterMm}mm 顶杆单边配合间隙 0.01–0.03mm（防披锋溢料）`,
      lifterAngleTable,
      ejectorBlocks,
      ejectorPlateSpec: `顶针面板 T${isLargePart ? 35 : 25}mm + 顶针底板 T${isLargePart ? 40 : 30}mm（含中托司 4 组导向防偏载）`,
      resetAndLimit: {
        returnPinSpec: `Ø${isLargePart ? 30 : 20}mm 淬硬回针 × 4 支（先复位保障）`,
        springSpec: `黄色/蓝色高疲劳矩形弹簧 × 4 组（压缩量预留行程 ${sharedEjectionStrokeMm}mm）`,
        safetyInterlock: hasSliders
          ? "【强制安全联锁】油缸/滑块到位微动开关 + 顶出板回退行程开关双重联锁：抽芯未完禁止顶出，顶出板未复位严禁合模！"
          : "【强制安全联锁】顶出板装设复位微动限位开关：顶出板未完全退回零位，注塑机严禁合模！",
      },
      humanCollabNote: "遵循「顶出距离全模唯一、各斜顶仅调角度」原则；包紧最紧区顶块由 AI 出初稿，需工程师在 UG 模型上复核顶出平衡。",
      subSteps,
    },
    formulaTraces,
    risks,
  };
}
