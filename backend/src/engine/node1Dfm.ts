import type {
  FormingPartingSpec,
  FormulaTrace,
  MissingFieldSpec,
  MoldStandard,
  Node1DfmDeliverable,
  PartingFaultItem,
  PartingRepairMethod,
  PartSpec,
  RiskItem,
  RiskLevel,
  SystemSubStep,
} from "@mold-agent/shared";
import { listSupportedMaterials, loadMoldRules, resolveMaterialRule } from "./rulesLoader.js";

export interface Node1EvaluationResult {
  missingFields: MissingFieldSpec[];
  unknownMaterialError?: string;
  invalidInputErrors: string[];
  deliverable: Node1DfmDeliverable | null;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
}

export interface Node1OverrideOptions {
  fixedPartingFaultIds?: string[];
  partingFaultConfigs?: Record<string, { method: PartingRepairMethod; toleranceMm: number }>;
  stockMarginMm?: number;
  moldStandard?: MoldStandard;
  moldAxisDir?: "+Z" | "-Z";
  holePatchPriority?: "扩大面优先" | "拉伸面优先";
  waivedDraftMinDeg?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundUpTo50(n: number): number {
  return Math.ceil(n / 50) * 50;
}

export function evaluateNode1Dfm(
  spec: PartSpec,
  overrideOpts?: Node1OverrideOptions
): Node1EvaluationResult {
  const rules = loadMoldRules();
  const missingFields: MissingFieldSpec[] = [];
  const invalidInputErrors: string[] = [];

  if (!spec.partName || !spec.partName.trim()) {
    missingFields.push({
      field: "partName",
      label: "产品名称",
      inputType: "text",
      hint: "例如：汽车中控饰板、家电控制面板外框",
      suggestedValue: "智能硬件外壳",
    });
  }
  if (!spec.material || !spec.material.trim()) {
    missingFields.push({
      field: "material",
      label: "塑料牌号",
      inputType: "select",
      options: listSupportedMaterials(),
      hint: "请选择已收录的热塑性塑料牌号",
      suggestedValue: "PC+ABS",
    });
  }
  if (spec.dimensionsMm?.length === undefined) {
    missingFields.push({
      field: "dimensionsMm.length",
      label: "产品外包络长度 L",
      unit: "mm",
      inputType: "number",
      hint: "请输入产品最大长度 (mm)",
      suggestedValue: 180,
    });
  }
  if (spec.dimensionsMm?.width === undefined) {
    missingFields.push({
      field: "dimensionsMm.width",
      label: "产品外包络宽度 W",
      unit: "mm",
      inputType: "number",
      hint: "请输入产品最大宽度 (mm)",
      suggestedValue: 120,
    });
  }
  if (spec.dimensionsMm?.height === undefined) {
    missingFields.push({
      field: "dimensionsMm.height",
      label: "产品外包络高度 H",
      unit: "mm",
      inputType: "number",
      hint: "请输入产品开模方向高度 (mm)",
      suggestedValue: 32,
    });
  }
  if (spec.nominalWallMm === undefined) {
    missingFields.push({
      field: "nominalWallMm",
      label: "公称壁厚",
      unit: "mm",
      inputType: "number",
      hint: "常规热塑性塑料推荐 1.5–3.0mm",
      suggestedValue: 2.2,
    });
  }
  if (spec.minWallMm === undefined) {
    missingFields.push({
      field: "minWallMm",
      label: "最小壁厚",
      unit: "mm",
      inputType: "number",
      hint: "用于壁厚下限与均匀度校核",
      suggestedValue: 2.0,
    });
  }
  if (spec.maxWallMm === undefined) {
    missingFields.push({
      field: "maxWallMm",
      label: "最大壁厚",
      unit: "mm",
      inputType: "number",
      hint: "用于缩痕与厚薄比校核",
      suggestedValue: 2.4,
    });
  }
  if (spec.draftAngleDeg === undefined) {
    missingFields.push({
      field: "draftAngleDeg",
      label: "设计拔模斜度",
      unit: "°",
      inputType: "number",
      hint: "光面常规 1.0°–1.5°，咬花皮纹面通常 ≥ 2.0°–3.0°",
      suggestedValue: 1.5,
    });
  }
  if (spec.ribThicknessMm === undefined) {
    missingFields.push({
      field: "ribThicknessMm",
      label: "加强筋根部厚度",
      unit: "mm",
      inputType: "number",
      hint: "推荐为主壁厚的 40%–60%（无加强筋填 0）",
      suggestedValue: 1.1,
    });
  }
  if (spec.ribHeightMm === undefined) {
    missingFields.push({
      field: "ribHeightMm",
      label: "加强筋高度",
      unit: "mm",
      inputType: "number",
      hint: "推荐 ≤ 3.0 倍公称壁厚（无加强筋填 0）",
      suggestedValue: 5.5,
    });
  }
  if (spec.innerFilletMm === undefined) {
    missingFields.push({
      field: "innerFilletMm",
      label: "转角内圆角半径 R_in",
      unit: "mm",
      inputType: "number",
      hint: "防应力集中，推荐 ≥ 0.5 倍公称壁厚",
      suggestedValue: 1.2,
    });
  }
  if (spec.annualVolume === undefined) {
    missingFields.push({
      field: "annualVolume",
      label: "预计年产量",
      unit: "件/年",
      inputType: "number",
      hint: "用于冷/热流道选型与 SPI 模具寿命分级",
      suggestedValue: 150000,
    });
  }

  // Check unknown material even if some fields are missing
  let resolvedMat = null;
  if (spec.material && spec.material.trim()) {
    resolvedMat = resolveMaterialRule(spec.material, spec.gfPercent);
    if (!resolvedMat) {
      return {
        missingFields: [],
        unknownMaterialError: `材料 "${spec.material}" 暂未收录于当前权威规则库（已收录：${listSupportedMaterials().join(" / ")}）。为防止工程参数幻觉，系统拒绝估算其收缩率、流长比与排气溢边值，请切换已收录牌号或由资深工艺师先补录材料规范。`,
        invalidInputErrors: [],
        deliverable: null,
        formulaTraces: [],
        risks: [],
      };
    }
  }

  if (missingFields.length > 0) {
    return {
      missingFields,
      invalidInputErrors: [],
      deliverable: null,
      formulaTraces: [],
      risks: [],
    };
  }

  // Physical validity guard (Edge Cases)
  const L = spec.dimensionsMm!.length!;
  const W = spec.dimensionsMm!.width!;
  const H = spec.dimensionsMm!.height!;
  const tNom = spec.nominalWallMm!;
  const tMin = spec.minWallMm!;
  const tMax = spec.maxWallMm!;
  const draft = spec.draftAngleDeg!;
  const ribT = spec.ribThicknessMm!;
  const ribH = spec.ribHeightMm!;
  const fillet = spec.innerFilletMm!;
  const textureDepth = spec.textureDepthMm ?? (spec.surfaceFinish === "textured" ? 0.025 : 0);

  if (L <= 0 || W <= 0 || H <= 0) {
    invalidInputErrors.push("产品外包络尺寸 L/W/H 必须严格大于 0 mm。");
  }
  if (L > 2500 || W > 2500 || H > 1200) {
    invalidInputErrors.push("产品尺寸超出常规注塑模具包络上限（> 2500mm），请核实单位是否为 mm。");
  }
  if (tNom <= 0 || tMin <= 0 || tMax <= 0) {
    invalidInputErrors.push("公称/最小/最大壁厚必须严格大于 0 mm。");
  }
  if (tMin > tMax) {
    invalidInputErrors.push(`最小壁厚 (${tMin}mm) 不得大于最大壁厚 (${tMax}mm)，请修正几何参数。`);
  }
  if (tMax > 15) {
    invalidInputErrors.push(`最大壁厚 (${tMax}mm) 严重超出常规热塑性注塑工艺上限（≤ 15mm），疑似数据录入异常。`);
  }
  if (draft < 0 || ribT < 0 || ribH < 0 || fillet < 0) {
    invalidInputErrors.push("拔模斜度、加强筋尺寸及圆角半径均不可为负数。");
  }
  if (spec.annualVolume! <= 0) {
    invalidInputErrors.push("预计年产量必须大于 0 件/年。");
  }

  if (invalidInputErrors.length > 0) {
    return {
      missingFields: [],
      invalidInputErrors,
      deliverable: null,
      formulaTraces: [],
      risks: [],
    };
  }

  const matKey = resolvedMat!.key;
  const mat = resolvedMat!.rule;
  const dfm = rules.node1_dfm;
  const formulaTraces: FormulaTrace[] = [];
  const risks: RiskItem[] = [];
  const recommendations: string[] = [];

  // 1. Min/Max wall check
  const wallRangeStatus: RiskLevel =
    tMin < mat.min_wall_mm || tMax > Math.max(4.5, mat.max_wall_mm + 0.5)
      ? "BLOCK"
      : tMax > mat.max_wall_mm
        ? "WARN"
        : "PASS";
  formulaTraces.push({
    id: "n1_wall_bounds",
    label: "壁厚上下限校验",
    formula: `min=${tMin}mm, nominal=${tNom}mm, max=${tMax}mm (${matKey})`,
    computedValue: `${tMin}–${tMax} mm`,
    threshold: `下限 ≥ ${mat.min_wall_mm}mm；推荐 ${mat.recommended_wall_mm[0]}–${mat.recommended_wall_mm[1]}mm；上限 ≤ ${mat.max_wall_mm}mm`,
    status: wallRangeStatus,
    sourceRef: `rules_config.json#materials.${matKey}`,
  });
  if (tMin < mat.min_wall_mm) {
    risks.push({
      code: "WALL_BELOW_MIN",
      nodeId: "node1",
      severity: "BLOCK",
      title: `局部壁厚低于 ${matKey} 最小成型下限`,
      detail: `当前最小壁厚 ${tMin}mm < 规范下限 ${mat.min_wall_mm}mm，极易引发短射/缺料。`,
      recommendedAction: `建议将最小壁厚加厚至 ${mat.min_wall_mm}mm 以上。`,
      suggestedPatch: { minWallMm: mat.min_wall_mm },
    });
  }
  if (tMax > Math.max(4.5, mat.max_wall_mm + 0.5)) {
    risks.push({
      code: "WALL_ABOVE_LIMIT",
      nodeId: "node1",
      severity: "BLOCK",
      title: "最大壁厚超标（严重缩痕与冷却失衡风险）",
      detail: `当前最大壁厚 ${tMax}mm 超过红线 4.5mm，将导致内部缩孔与成型周期急剧拉长。`,
      recommendedAction: `建议局部偷肉/挖空，使最大壁厚 ≤ ${mat.recommended_wall_mm[1]}mm。`,
      suggestedPatch: { maxWallMm: mat.recommended_wall_mm[1] },
    });
  }

  // 2. Wall uniformity ratio
  const wallRatio = round2(tMax / tMin);
  const uniformityStatus: RiskLevel =
    wallRatio > dfm.wall_uniformity_ratio_block
      ? "BLOCK"
      : wallRatio > dfm.wall_uniformity_ratio_ideal
        ? "WARN"
        : "PASS";
  formulaTraces.push({
    id: "n1_wall_ratio",
    label: "壁厚均匀度（厚薄比）",
    formula: `max_wall / min_wall = ${tMax} / ${tMin}`,
    computedValue: `${wallRatio.toFixed(2)} : 1`,
    threshold: `理想 ≤ ${dfm.wall_uniformity_ratio_ideal}；阻断红线 ≤ ${dfm.wall_uniformity_ratio_block}`,
    status: uniformityStatus,
    sourceRef: "rules_config.json#node1_dfm.wall_uniformity_ratio_block",
  });
  if (uniformityStatus === "BLOCK") {
    const safeMax = round2(tMin * 1.25);
    risks.push({
      code: "WALL_UNIFORMITY_BLOCK",
      nodeId: "node1",
      severity: "BLOCK",
      title: `壁厚严重不均（厚薄比 ${wallRatio.toFixed(2)} > 1.50）`,
      detail: `最大壁厚 ${tMax}mm 与最小壁厚 ${tMin}mm 差值过大，冷却收缩差异会造成严重翘曲变形与表面缩痕。`,
      recommendedAction: `建议与结构工程师协商对厚壁区偷肉，将最大壁厚控制在 ${safeMax}mm 以内。`,
      suggestedPatch: { maxWallMm: safeMax },
    });
    recommendations.push(`壁厚比 ${wallRatio.toFixed(2)} 超红线，建议厚壁区偷肉至 ≤ ${safeMax}mm。`);
  } else if (uniformityStatus === "WARN") {
    recommendations.push(`厚薄比 ${wallRatio.toFixed(2)} 略高于 1.25，过渡区请采用 ≥ 3:1 斜坡平滑过渡。`);
  }

  // 3. Draft angle with texture + deep cavity compensation
  const textureSteps =
    textureDepth > 0 ? Math.ceil(textureDepth / dfm.texture_depth_step_mm) : 0;
  const deepCavityExtra = H > 50 ? Math.floor((H - 50) / 25) * 0.5 : 0;
  const requiredDraft = round2(
    mat.base_draft_deg +
      textureSteps * dfm.texture_extra_draft_deg_per_step +
      deepCavityExtra
  );
  const draftGap = round2(requiredDraft - draft);
  const draftWaived =
    overrideOpts?.waivedDraftMinDeg !== undefined && draft >= overrideOpts.waivedDraftMinDeg;
  const draftStatus: RiskLevel = draftWaived
    ? "PASS"
    : draftGap >= 1.0
      ? "BLOCK"
      : draftGap > 0
        ? "WARN"
        : "PASS";
  formulaTraces.push({
    id: "n1_draft_angle",
    label: "拔模斜度（含咬花皮纹与深腔修正）",
    formula: `base(${mat.base_draft_deg}°) + ceil(${textureDepth}/0.025)×1.0° + deep(${deepCavityExtra}°)`,
    computedValue: `设计 ${draft}° / 需求 ≥ ${requiredDraft}°`,
    threshold: `设计拔模角 ≥ ${requiredDraft}°（缺口 ≥ 1.0° 阻断）`,
    status: draftStatus,
    sourceRef: "rules_config.json#node1_dfm.texture_extra_draft_deg_per_step",
  });
  if (draftStatus === "BLOCK") {
    risks.push({
      code: "DRAFT_INSUFFICIENT_BLOCK",
      nodeId: "node1",
      severity: "BLOCK",
      title: `拔模斜度严重不足（缺口 ${draftGap.toFixed(2)}°）`,
      detail: `当前拔模斜度 ${draft}°，考虑 ${matKey} 与皮纹深度 ${textureDepth}mm 后至少需要 ${requiredDraft}°，强行开模必然导致皮纹拉白/拉伤。`,
      recommendedAction: `建议将拔模斜度加大至 ${requiredDraft}° 以上。`,
      suggestedPatch: { draftAngleDeg: requiredDraft },
    });
    recommendations.push(`咬花/深腔件需将拔模斜度提升至 ≥ ${requiredDraft}°。`);
  } else if (draftStatus === "WARN") {
    recommendations.push(`建议微调拔模斜度至 ${requiredDraft}° 以提升脱模余量。`);
  }

  // 4. Rib ratio & height
  const ribRatio = ribT > 0 ? round2(ribT / tNom) : 0;
  const ribRatioStatus: RiskLevel =
    ribT === 0
      ? "PASS"
      : ribRatio > dfm.rib_thickness_ratio_block
        ? "BLOCK"
        : ribRatio > dfm.rib_thickness_ratio_range[1] || ribRatio < dfm.rib_thickness_ratio_range[0]
          ? "WARN"
          : "PASS";
  formulaTraces.push({
    id: "n1_rib_ratio",
    label: "加强筋厚度比例（防背面缩痕）",
    formula: ribT > 0 ? `rib_thickness / nominal_wall = ${ribT} / ${tNom}` : "无加强筋 (0)",
    computedValue: ribT > 0 ? `${(ribRatio * 100).toFixed(1)}%` : "N/A",
    threshold: `合规 40%–60%；阻断红线 > 70%`,
    status: ribRatioStatus,
    sourceRef: "rules_config.json#node1_dfm.rib_thickness_ratio_range",
  });
  if (ribRatioStatus === "BLOCK") {
    const idealRib = round2(tNom * 0.55);
    risks.push({
      code: "RIB_RATIO_BLOCK",
      nodeId: "node1",
      severity: "BLOCK",
      title: `加强筋过厚（占比 ${(ribRatio * 100).toFixed(1)}% > 70%）`,
      detail: `筋根部厚度 ${ribT}mm 相对主壁厚 ${tNom}mm 过厚，外观背面必然出现明显缩印。`,
      recommendedAction: `建议将筋厚减薄至 ${idealRib}mm（约 55% 主壁厚）。`,
      suggestedPatch: { ribThicknessMm: idealRib },
    });
  }

  const maxRibHeight = round2(tNom * dfm.rib_height_max_multiple);
  const ribHeightStatus: RiskLevel = ribH > maxRibHeight ? "WARN" : "PASS";
  formulaTraces.push({
    id: "n1_rib_height",
    label: "加强筋高度上限校验",
    formula: `rib_height (${ribH}mm) vs 3.0 × nominal_wall (${maxRibHeight}mm)`,
    computedValue: `${ribH} mm`,
    threshold: `≤ ${maxRibHeight} mm (3.0T)`,
    status: ribHeightStatus,
    sourceRef: "rules_config.json#node1_dfm.rib_height_max_multiple",
  });
  if (ribHeightStatus === "WARN") {
    recommendations.push(`加强筋高度 ${ribH}mm 超出 3T (${maxRibHeight}mm)，建议改为多条低筋防困气。`);
  }

  // 5. Inner fillet
  const minFillet = round2(tNom * dfm.inner_fillet_min_multiple);
  const filletStatus: RiskLevel = fillet < minFillet ? "WARN" : "PASS";
  formulaTraces.push({
    id: "n1_inner_fillet",
    label: "内圆角防应力集中校验",
    formula: `inner_fillet (${fillet}mm) vs 0.5 × nominal_wall (${minFillet}mm)`,
    computedValue: `R${fillet} mm`,
    threshold: `≥ R${minFillet} mm（推荐外圆角 R_out = R${round2(fillet + tNom)}mm）`,
    status: filletStatus,
    sourceRef: "rules_config.json#node1_dfm.inner_fillet_min_multiple",
  });
  if (filletStatus === "WARN") {
    recommendations.push(`内圆角 R${fillet} 偏小，建议放大至 ≥ R${minFillet} 消除应力集中。`);
  }

  // 6. Deep undercut check
  const undercuts = spec.undercuts ?? [];
  const deepUndercuts = undercuts.filter(
    (u) => u.depthMm > dfm.deep_undercut_block_mm || (u.location === "inner" && u.isDeepCavity)
  );
  const undercutStatus: RiskLevel = deepUndercuts.length > 0 ? "BLOCK" : "PASS";
  formulaTraces.push({
    id: "n1_deep_undercut",
    label: "深腔/大深度倒扣结构评估",
    formula: `共检出 ${undercuts.length} 处倒扣；超 ${dfm.deep_undercut_block_mm}mm 或深腔内扣 ${deepUndercuts.length} 处`,
    computedValue: deepUndercuts.length > 0 ? `${deepUndercuts.length} 处高风险倒扣` : `${undercuts.length} 处常规倒扣`,
    threshold: `常规倒扣 ≤ ${dfm.deep_undercut_block_mm}mm；深腔内扣须结构变更协商`,
    status: undercutStatus,
    sourceRef: "rules_config.json#node1_dfm.deep_undercut_block_mm",
  });
  for (const u of deepUndercuts) {
    risks.push({
      code: `DEEP_UNDERCUT_${u.id}`,
      nodeId: "node1",
      severity: "BLOCK",
      title: `存在高风险深倒扣：${u.name} (${u.depthMm}mm)`,
      detail: `倒扣位于${u.location === "inner" ? "内侧深腔" : "外侧大行程区"}，深度 ${u.depthMm}mm，将显著抬高抽芯模具成本与干涉风险。`,
      recommendedAction: "建议与客户协商改为贯通碰穿结构，或签字确认批准复杂抽芯/油缸方案继续向下游执行。",
    });
  }

  // 7. Anisotropic Cavity Scaling & OEM Precision Tolerance Chain (CATIA Knowledgeware / FTA benchmark)
  const prec = rules.precision_tolerance_standards;
  const isAnisotropic =
    mat.shrinkage_flow_pct !== undefined &&
    mat.shrinkage_transverse_pct !== undefined &&
    mat.shrinkage_flow_pct !== mat.shrinkage_transverse_pct;
  const avgShrink = round2((mat.shrinkage_pct[0] + mat.shrinkage_pct[1]) / 2);
  const flowShrinkagePct = mat.shrinkage_flow_pct ?? avgShrink;
  const transverseShrinkagePct = mat.shrinkage_transverse_pct ?? avgShrink;

  const cavityLengthMm = round2(L * (1 + flowShrinkagePct / 100));
  const cavityWidthMm = round2(W * (1 + transverseShrinkagePct / 100));
  const cavityHeightMm = round2(H * (1 + ((flowShrinkagePct + transverseShrinkagePct) / 2) / 100));
  const anisotropicDriftWarningMm = round2((L * Math.abs(transverseShrinkagePct - flowShrinkagePct)) / 100);

  const cavityScaling = {
    isAnisotropic,
    flowShrinkagePct,
    transverseShrinkagePct,
    cavityLengthMm,
    cavityWidthMm,
    cavityHeightMm,
    anisotropicDriftWarningMm,
    note: isAnisotropic
      ? `【各向异性非等比例放缩】${matKey} 流动向 (${flowShrinkagePct}%) 与垂直向 (${transverseShrinkagePct}%) 收缩存在差异：若按等比例误放，长度 ${L}mm 处末端将产生约 ${anisotropicDriftWarningMm}mm 装配超差！`
      : `均质近似放缩：按 ${matKey} 中值收缩率 ${avgShrink}% 进行型腔放大。`,
  };

  formulaTraces.push({
    id: "n1_anisotropic_cavity_scaling",
    label: "型腔收缩率反算与建模加工尺寸（对标 CATIA 参数放缩）",
    formula: `L_cav = ${L}×(1+${flowShrinkagePct}%) = ${cavityLengthMm}mm；W_cav = ${W}×(1+${transverseShrinkagePct}%) = ${cavityWidthMm}mm；H_cav = ${cavityHeightMm}mm`,
    computedValue: `${cavityLengthMm} × ${cavityWidthMm} × ${cavityHeightMm} mm`,
    threshold: isAnisotropic
      ? `非等比例各向异性放缩（规避 ${anisotropicDriftWarningMm}mm 长件末端超差）`
      : `常规等比例放缩 (${mat.shrinkage_pct[0]}–${mat.shrinkage_pct[1]}%)`,
    status: "PASS",
    sourceRef: `rules_config.json#materials.${matKey}.shrinkage_pct`,
  });

  const isCowlGrille =
    spec.productCategory === "automotive_cowl_grille" ||
    /前窗盖|前风窗|雨刮盖板|通风盖板/.test(spec.partName ?? "");
  const isOpticalBracket =
    spec.productCategory === "precision_optical_bracket" ||
    /雷达|光学|传感器|镜头/.test(spec.partName ?? "");
  const isStructuralBracket =
    spec.productCategory === "industrial_structural_bracket" ||
    /电池|线束|护板|结构支架/.test(spec.partName ?? "");

  const productToleranceMm =
    spec.targetToleranceMm ??
    (isOpticalBracket ? 0.04 : isCowlGrille ? 0.2 : isStructuralBracket ? 0.45 : prec.default_oem_gap_flush_mm);
  const moldCncToleranceMm = Math.round(productToleranceMm * prec.mold_tolerance_fraction * 1000) / 1000;

  const precisionTier =
    productToleranceMm <= 0.08
      ? ("ULTRA_PRECISION" as const)
      : productToleranceMm <= 0.28
        ? ("CLASS_A_SURFACE" as const)
        : ("GENERAL_STRUCTURAL" as const);

  const precisionTierLabel =
    precisionTier === "ULTRA_PRECISION"
      ? "Tier A · 精密光学/传感器级 (DIN 16742 TG4)"
      : precisionTier === "CLASS_A_SURFACE"
        ? "Tier B · 汽车 A 级曲面外饰级 (DIN 16742 TG6)"
        : "Tier C · 通用工业结构级 (DIN 16742 TG8)";

  const cncStepoverMm =
    precisionTier === "ULTRA_PRECISION" ? 0.04 : precisionTier === "CLASS_A_SURFACE" ? 0.12 : 0.28;
  const reversePreCamberMm =
    precisionTier === "ULTRA_PRECISION"
      ? round2(Math.max(0.03, anisotropicDriftWarningMm * 0.55))
      : precisionTier === "CLASS_A_SURFACE"
        ? round2(Math.max(0.18, anisotropicDriftWarningMm * 0.25))
        : 0;

  const cncMachiningStrategy =
    precisionTier === "ULTRA_PRECISION"
      ? `5 轴联动高速精铣 (球刀步距 ${cncStepoverMm}mm) + 精密慢走丝 WEDM 镶件 + 镜面电火花清角`
      : precisionTier === "CLASS_A_SURFACE"
        ? `3+2 轴高速精铣 (球刀步距 ${cncStepoverMm}mm) + 关键卡口放电清角 + 激光精密蚀纹`
        : `标准 3 轴高速 CNC (步距 ${cncStepoverMm}mm) + 常规直钻水路（优先成本与成型节拍）`;

  const freeformCompensationNote =
    precisionTier === "ULTRA_PRECISION"
      ? `曲面/光学面精度提升：启用「反向预变形曲面补偿 (+${reversePreCamberMm}mm)」+ 曲率自适应密步距 5 轴精铣（残余峰高 ≤ 0.8μm）+ 模内型腔压力传感器闭环保压，消除自由曲面微翘曲。`
      : precisionTier === "CLASS_A_SURFACE"
        ? `大跨度曲面精度提升：非等比例各向异性放缩 + 翼子板两端反变形预拱 (+${reversePreCamberMm}mm) + 随形冷却控温 + 顺序阀末端补压，将长件面差收敛至 ±${productToleranceMm}mm。`
        : `常规结构面：采用标准收缩补偿免复杂反变形修模，重点保障安装孔距与整体装配平面度满足 ±${productToleranceMm}mm。`;

  const concaveConvexControlNote =
    precisionTier === "ULTRA_PRECISION"
      ? `凹凸面/阶梯定位面控制：精密凹槽与光学凸台全部拆分为独立慢走丝精磨镶件（配模间隙 ≤ 0.005mm），加强筋根部严格 ≤ 0.45t 杜绝背面缩痕与应力双折射。`
      : precisionTier === "CLASS_A_SURFACE"
        ? `凹凸面/狗窝结构控制：内凹狗窝区配独立隔水片水井定向降温，筋厚 ≤ 0.55t 防止正面 A 面缩印，分型面先避空后开 2–3 丝微缝杜绝凹凸转角困气烧焦。`
        : `凹凸面/网格加强筋控制：适度保留加强筋刚性（≤ 0.65t），深凹区布置均衡顶杆防顶白变形，优先采用 P20/718H 经济钢材降本提效。`;

  const precisionControl = {
    productToleranceMm,
    moldCncToleranceMm,
    dinGrade:
      precisionTier === "ULTRA_PRECISION"
        ? "DIN 16742 TG4（精密级）"
        : precisionTier === "CLASS_A_SURFACE"
          ? prec.din_16742_grade
          : "DIN 16742 TG8（通用工业结构级）",
    precisionTier,
    precisionTierLabel,
    cncMachiningStrategy,
    cncStepoverMm,
    reversePreCamberMm,
    freeformCompensationNote,
    concaveConvexControlNote,
    surfaceContinuity:
      precisionTier === "ULTRA_PRECISION"
        ? "G3 光学曲率平滑连续（SPI A-1 镜面）"
        : isCowlGrille || spec.surfaceFinish === "textured" || spec.surfaceFinish === "mirror"
          ? prec.class_a_continuity
          : "G1 相切连续（常规结构件）",
    rpsDatumScheme: isCowlGrille
      ? prec.rps_datum_scheme
      : precisionTier === "ULTRA_PRECISION"
        ? "精密双圆锥定位销 + 光学基准平面（重复定位精度 ≤ ±0.008mm）"
        : "3-2-1 常规装配基准（主定位销孔 + 主分型基准面）",
    cmmTrialLoopNote:
      precisionTier === "ULTRA_PRECISION"
        ? `T0/T1 必须执行三坐标 CMM 100% 关键孔位与曲面点云全检，针对光学安装面（±${productToleranceMm}mm）实施迭代精磨修镶件。`
        : precisionTier === "CLASS_A_SURFACE"
          ? `T0 首件须执行白光扫描 + CMM 三坐标全尺寸检测，针对与前挡玻璃/翼子板配合面（±${productToleranceMm}mm）实施 T1 省模二次修正。`
          : `首件采用标准检具 + 关键装配孔距抽检（±${productToleranceMm}mm），快速转量产。`,
  };

  formulaTraces.push({
    id: "n1_precision_tolerance_chain",
    label: "整车配合精度 → 模具 CNC 制造公差 1/3 分配与曲面/凹凸面补偿",
    formula: `等级=${precisionTierLabel}；T_mold = ±${productToleranceMm}×1/3 = ±${moldCncToleranceMm}mm；步距=${cncStepoverMm}mm；反变形预补偿=+${reversePreCamberMm}mm`,
    computedValue: `产品 ±${productToleranceMm}mm → 模具 ±${moldCncToleranceMm}mm · 步距 ${cncStepoverMm}mm`,
    threshold: `模具制造公差 ≤ 产品公差 1/3 (${precisionControl.dinGrade})`,
    status: "PASS",
    sourceRef: "rules_config.json#precision_tolerance_standards",
  });

  const totalUndercutInstances = undercuts.reduce((sum, u) => sum + (u.quantity ?? 1), 0);

  // 8. 01 成型与分型分模系统核心计算（细化图 01.1 ~ 01.7 + 分模缝隙/变形二分法 AI 排错）
  const stockMarginMm = overrideOpts?.stockMarginMm ?? dfm.parting_stock_margin_mm ?? 50;
  const fixedSet = new Set(overrideOpts?.fixedPartingFaultIds ?? []);
  const coreBlockL = roundUpTo50(cavityLengthMm + stockMarginMm * 2);
  const coreBlockW = roundUpTo50(cavityWidthMm + stockMarginMm * 2);
  const coreBlockH = Math.ceil((cavityHeightMm + 90) / 10) * 10;

  // SPI class & mold base sizing (must finalize core/cavity insert size BEFORE calling mold base!)
  const expectedLifeShots = spec.expectedLifeShots ?? Math.round((spec.annualVolume ?? 150000) * 2);
  const spiRule =
    rules.node3_parting_corepull.spi_classes.find((s) => expectedLifeShots >= s.min_shots) ??
    rules.node3_parting_corepull.spi_classes[rules.node3_parting_corepull.spi_classes.length - 1];
  const moldStandard: MoldStandard = overrideOpts?.moldStandard ?? spec.moldStandard ?? "LKM";
  const moldBaseType: "TWO_PLATE" | "THREE_PLATE" = "TWO_PLATE";
  const baseL = roundUpTo50(coreBlockL + 160);
  const baseW = roundUpTo50(coreBlockW + 140);
  const moldBaseModel = `${moldStandard} ${baseW}×${baseL} 两板模架 (含热流道板/上底板/模脚/顶针板)`;

  // AI Parting/Split-Body Fault Diagnosis (replaces manual binary-search troubleshooting!)
  const cfgMap = overrideOpts?.partingFaultConfigs ?? {};
  const mkFault = (
    id: string,
    zoneName: string,
    faultType: PartingFaultItem["faultType"],
    faultLabel: string,
    beforeMetric: string,
    traditionalBisectHours: number,
    defaultMethod: PartingRepairMethod,
    defaultTol: number,
    aiFixCommand: string,
    viewportCoords: { x: number; y: number }
  ): PartingFaultItem => {
    const custom = cfgMap[id];
    const repairMethod = custom?.method ?? defaultMethod;
    const sewToleranceMm = custom?.toleranceMm ?? defaultTol;
    const residualMm = Math.round(Math.max(0.002, sewToleranceMm * 0.4) * 1000) / 1000;
    const afterMetric =
      faultType === "CONTOUR_BREAK"
        ? `全部断档孔洞已封口（残余缝隙 ${residualMm}mm ≤ ${sewToleranceMm}mm）`
        : `残余缝隙 ${residualMm}mm ≤ 公差 ${sewToleranceMm}mm（实体闭合无片体泄漏）`;
    const modifiedSummary = `采用「${repairMethod}」(缝合公差 ${sewToleranceMm}mm)：${beforeMetric} → ${afterMetric}，预计替代人工二分法节省 ${traditionalBisectHours}h`;

    return {
      id,
      zoneName,
      faultType,
      faultLabel,
      errorValueText: `${beforeMetric} · 传统二分法约耗时 ${traditionalBisectHours}h`,
      traditionalBisectHours,
      aiFixCommand,
      repairMethod,
      sewToleranceMm,
      beforeMetric,
      afterMetric,
      modifiedSummary,
      status: fixedSet.has(id) ? "FIXED" : "OPEN",
      viewportCoords,
    };
  };

  const rawFaults: PartingFaultItem[] = isCowlGrille
    ? [
        mkFault(
          "pf-cowl-wiper-gap",
          "左侧雨刮主轴安装孔边缘分型线",
          "SURFACE_GAP",
          "曲面缝隙 (0.038mm > 0.01mm)",
          "边缘缝隙 Gap = 0.038mm",
          2.5,
          "扩大面缝合",
          0.01,
          "NX.Parting.EnlargeAndSew(tol=0.01, region='WiperBoss_L')",
          { x: 26, y: 42 }
        ),
        mkFault(
          "pf-cowl-fender-deform",
          "右侧翼子板翻边小 R 角过渡区",
          "SURFACE_SELF_INTERSECT",
          "曲面自交变形（扩大面扭曲）",
          "R 角局部自交变形 0.065mm",
          3.0,
          "拉伸曲面重构",
          0.01,
          "NX.Parting.RebuildByExtrude(region='FenderCorner_R', dir='PullAxis')",
          { x: 84, y: 54 }
        ),
        mkFault(
          "pf-cowl-grille-break",
          "中央进风格栅镂空轮廓断档处",
          "CONTOUR_BREAK",
          "最大轮廓线断档 / 14 处孔洞未封口",
          "14 处进风栅格孔未闭合断档",
          1.5,
          "桥接补孔",
          0.01,
          "NX.Parting.BatchPatchHoles(method='Enlarge_Then_Extrude', count=14)",
          { x: 52, y: 48 }
        ),
      ]
    : L >= 250 || undercuts.length >= 2
      ? [
          mkFault(
            "pf-gen-corner-gap",
            "外周圆角分型线转折处",
            "SURFACE_GAP",
            "局部微小缝隙 (0.024mm)",
            "圆角转折缝隙 Gap = 0.024mm",
            1.5,
            "拉伸曲面重构",
            0.01,
            "NX.Parting.ExtrudeAndSew(tol=0.01, region='OuterCorner')",
            { x: 72, y: 46 }
          ),
        ]
      : [];

  const openFaultCount = rawFaults.filter((f) => f.status === "OPEN").length;
  const splitBodyStatus: "FAULT_DETECTED" | "SPLIT_READY" =
    openFaultCount > 0 ? "FAULT_DETECTED" : "SPLIT_READY";

  const axisDir = overrideOpts?.moldAxisDir ?? "+Z";
  const patchPri = overrideOpts?.holePatchPriority ?? "扩大面优先";

  const formingParting: FormingPartingSpec = {
    moldAxisAlignment: {
      zAxisVector: `${axisDir} 主开模轴已按产品红线对齐 (WCS=ABS · ${patchPri})`,
      xyLayoutNote:
        isCowlGrille
          ? "XY 沿长边对称摆正排位，两端翼子板留足滑块包络，料块最省料"
          : "建包围方体对齐 Z 轴，XY 居中对称排位（省料与重心平衡）",
      draftColorBands: [
        { label: "皮纹 / 高光外观面", minDeg: dfm.slope_texture_gloss_min_deg ?? 7, colorHex: "#059669", rule: "≥ 7° 绿灯安全（防拉白）" },
        { label: "保险杠 / 窄面特征", minDeg: dfm.slope_bumper_narrow_min_deg ?? 3, colorHex: "#2563eb", rule: "≥ 3° 蓝灯合格" },
        { label: "非外观内壁面", minDeg: dfm.slope_non_appearance_min_deg ?? 1, colorHex: "#0891b2", rule: "≥ 1° 常规脱模" },
        { label: "0° 垂直面（易拉毛）", minDeg: 0, colorHex: "#d97706", rule: "0° 报警，须改 3°/5°/7° 并与研发确认" },
        { label: "< 0° 倒扣区", minDeg: -1, colorHex: "#dc2626", rule: "红区自动移交 02 抽芯系统" },
      ],
    },
    maxContour: {
      contourLoops: isCowlGrille ? 4 : Math.max(1, undercuts.length + 1),
      breakPointCount: isCowlGrille ? 3 : undercuts.length,
      holePatchList: isCowlGrille
        ? [
            { feature: "中央进风栅格规则通孔群", method: "扩大面", count: 14 },
            { feature: "雨刮主轴孔与喷水嘴阶梯圆孔", method: "扩大面", count: 4 },
            { feature: "翼子板尖角与曲面翻边断档口", method: "拉伸补面", count: 2 },
          ]
        : [
            { feature: "主体平坦装配孔洞", method: "扩大面", count: Math.max(2, undercuts.length + 1) },
            { feature: "圆角/尖角/曲面断档区", method: "拉伸补面", count: Math.max(1, undercuts.length) },
          ],
    },
    partingFaults: rawFaults,
    splitBodyStatus,
    coreCavityBlockMm: {
      length: coreBlockL,
      width: coreBlockW,
      height: coreBlockH,
      stockMarginMm,
    },
    spiClass: spiRule.class,
    spiDescription: spiRule.desc,
    moldStandard,
    moldBaseType,
    moldBaseModel,
    estimatedBaseSizeMm: { length: baseL, width: baseW },
  };

  formulaTraces.push({
    id: "n1_parting_stock_and_split",
    label: "分型面补孔、二分法缝隙诊断与料块+50mm拆分体（细化图 01.4–01.7）",
    formula: `料块 = 型腔放缩尺寸 + 2×${stockMarginMm}mm = ${coreBlockL}×${coreBlockW}×${coreBlockH}mm → 调取 ${moldBaseModel}`,
    computedValue:
      openFaultCount > 0
        ? `检出 ${openFaultCount} 处分模缝隙/变形（AI 定位替代二分法，可省 ${rawFaults.reduce((s, f) => s + f.traditionalBisectHours, 0).toFixed(1)}h）`
        : `分型面全部缝合闭合 · 拆分体上/下模就绪 (${coreBlockL}×${coreBlockW}mm)`,
    threshold: `料块单边 ≥ +50mm；分型面缝隙 ≤ 0.01mm；先定仁尺寸再调模架`,
    status: openFaultCount > 0 ? "WARN" : "PASS",
    sourceRef: "rules_config.json#node1_dfm.parting_stock_margin_mm",
  });

  // Tag every risk with OEM alert tier (大问题当天/次日邮件报警 vs 小问题并入评审)
  for (const r of risks) {
    if (!r.alertTier) {
      r.alertTier = r.severity === "BLOCK" ? "EMAIL_TODAY" : "REVIEW_MEETING";
    }
  }

  const subSteps: SystemSubStep[] = [
    {
      stepNo: "01.1",
      title: "摆正开模方向",
      role: "HUMAN",
      summary: "按产品红线建方体对 Z 轴，XY 对称摆正省料排位",
      ugCommand: "NX.WCS.AlignToMoldOpeningAxis(axis='Z')",
    },
    {
      stepNo: "01.2",
      title: "脱模斜度与 DFM 分析",
      role: "HUMAN",
      summary: `斜率分色（皮纹/高光≥7°、窄面≥3°、非外观≥1°）+ 壁厚比 ${wallRatio.toFixed(2)}:1 + 各向异性放缩`,
      ugCommand: "NX.Analysis.SlopeColorCheck(bands=[7,3,1,0])",
    },
    {
      stepNo: "01.3",
      title: "找最大轮廓线",
      role: "HUMAN",
      summary: `提取 A 面变色棱线 ${formingParting.maxContour.contourLoops} 条轮廓，识别 ${formingParting.maxContour.breakPointCount} 处断档（断档即需出结构）`,
      ugCommand: "NX.Parting.ExtractMaxContourAndBreaks()",
    },
    {
      stepNo: "01.4",
      title: "拉分型面与补孔",
      role: "HUMAN",
      summary: "优先「扩大面」，圆角/尖角/曲面用「拉伸补面」；所有孔洞自动归集补面清单",
      ugCommand: "NX.Parting.CreatePartingAndPatchHoles()",
    },
    {
      stepNo: "01.5",
      title: "分模与二分法 AI 排错",
      role: "HUMAN_AI",
      summary:
        openFaultCount > 0
          ? `料块单边 +${stockMarginMm}mm；AI 精准定位 ${openFaultCount} 处缝隙/变形（替代人工二分法），支持一键修复重切`
          : `料块单边 +${stockMarginMm}mm，分型面已闭合，拆分体成功切出上/下模仁`,
      ugCommand: "MoldAgent.DiagnoseAndFixSplitBody(stockMargin=50)",
    },
    {
      stepNo: "01.6",
      title: "定型腔型芯仁尺寸",
      role: "HUMAN_AI",
      summary: `按结构与经验值锁定模仁 ${coreBlockL}×${coreBlockW}×${coreBlockH}mm（先定仁尺寸再调模架）`,
      ugCommand: `NX.Mold.SetInsertBlock(${coreBlockL}, ${coreBlockW}, ${coreBlockH})`,
    },
    {
      stepNo: "01.7",
      title: "一键生成维特模架",
      role: "AI_AUTO",
      summary: `自动调用 ${moldStandard} 模架 ${baseW}×${baseL}（含热流道板/上底板/模脚/顶针板整套）`,
      ugCommand: `VTE.MoldBase.Generate("${moldStandard}", ${baseW}, ${baseL})`,
    },
  ];

  const overallStatus: RiskLevel = risks.some((r) => r.severity === "BLOCK")
    ? "BLOCK"
    : formulaTraces.some((f) => f.status === "WARN")
      ? "WARN"
      : "PASS";

  if (recommendations.length === 0) {
    recommendations.push(
      openFaultCount > 0
        ? `DFM 几何参数合规；建议在当前表单点击「一键 AI 修复分模缝隙并重切」消除 ${openFaultCount} 处破面后进入 02 抽芯系统。`
        : "各项 DFM 几何比例、各向异性放缩与分模拆分体均合规就绪，可推进至 02 抽芯系统。"
    );
  }

  return {
    missingFields: [],
    invalidInputErrors: [],
    deliverable: {
      partName: spec.partName!.trim(),
      materialKey: matKey,
      materialDisplayName: mat.name,
      shrinkagePct: mat.shrinkage_pct,
      dimensionsMm: { length: L, width: W, height: H },
      nominalWallMm: tNom,
      minWallMm: tMin,
      maxWallMm: tMax,
      wallUniformityRatio: wallRatio,
      draftAngleDeg: draft,
      requiredDraftDeg: requiredDraft,
      ribThicknessMm: ribT,
      ribRatio,
      ribHeightMm: ribH,
      innerFilletMm: fillet,
      undercutCount: totalUndercutInstances,
      cavityScaling,
      precisionControl,
      formingParting,
      overallStatus,
      recommendations,
      subSteps,
    },
    formulaTraces,
    risks,
  };
}
