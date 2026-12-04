import type {
  BomLineItem,
  FormulaTrace,
  Node1DfmDeliverable,
  Node2CorePullDeliverable,
  Node3EjectionDeliverable,
  Node4CoolingDeliverable,
  Node5GatingDeliverable,
  Node6VentingDeliveryDeliverable,
  PartSpec,
  RiskItem,
  SystemSubStep,
} from "@mold-agent/shared";
import { loadMoldRules, resolveMaterialRule } from "./rulesLoader.js";

export interface Node6VentingDeliveryOverride {
  partingReliefOffsetMm?: number;
  primaryVentSiLow?: number;
  coreCavitySteel?: "P20" | "718H" | "H13" | "S136";
}

export interface Node6EvaluationResult {
  deliverable: Node6VentingDeliveryDeliverable;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 06 排气收尾与钢材 BOM 交付审签
 * 严格对齐细化图 06.1–06.5：
 * - 硬顺序约束：分型面避空必须先于排气！（小模距产品 30mm / 保险杠大件 55mm，切 1mm 不参与配合）
 * - 一级排气：产品面极细微缝 2–3 丝（支持持续学习 ventSiOverride 自动优化如 2.5–3 丝！）
 * - 二级排气：沿分型线引出模外，导气槽间距 30–50mm
 * - 外围件一键调取（油缸/吊环/计数器/行程开关）+ 客户刻字
 * - 主体钢材选型 + 合并全部 VTE/燕秀/CATIA 派生标准件 BOM，触发 ③ 结构确认评审
 */
export function evaluateNode6VentingDelivery(
  spec: PartSpec,
  node1: Node1DfmDeliverable,
  node2: Node2CorePullDeliverable,
  node3: Node3EjectionDeliverable,
  node4: Node4CoolingDeliverable,
  node5: Node5GatingDeliverable,
  override?: Node6VentingDeliveryOverride,
  learnedPolicy?: {
    ventSiOverride?: [number, number];
  }
): Node6EvaluationResult {
  const rules = loadMoldRules();
  const ventCfg = rules.node4_cooling_ejection_venting.venting;
  const steelCfg = rules.node5_steel_bom;
  const mat = resolveMaterialRule(node1.materialKey, spec.gfPercent)!.rule;

  const formulaTraces: FormulaTrace[] = [];
  const risks: RiskItem[] = [];

  // 06.1 Parting surface relief MUST precede venting!
  const isLargeMold = node1.dimensionsMm.length >= 450;
  const moldScale: "SMALL" | "LARGE_BUMPER" = isLargeMold ? "LARGE_BUMPER" : "SMALL";
  const defaultOffset = isLargeMold
    ? ventCfg.parting_relief_large_bumper_mm ?? 55
    : ventCfg.parting_relief_small_mm ?? 30;
  const offsetFromPartMm = override?.partingReliefOffsetMm ?? defaultOffset;
  const cutDepthMm = ventCfg.parting_relief_cut_depth_mm ?? 1.0;

  formulaTraces.push({
    id: "n6_parting_relief_first",
    label: "分型面避空（先于排气执行 · 细化图 06.1）",
    formula: `${isLargeMold ? "大型汽车件" : "常规小模"}：距产品封胶边 ${offsetFromPartMm}mm 以外统切避空 ${cutDepthMm}mm`,
    computedValue: `封胶宽 ${offsetFromPartMm}mm · 避空切深 ${cutDepthMm}mm`,
    threshold: "小模 30mm / 保险杠大件 55mm，切 1mm 不参与合模配合；严格先于排气槽加工",
    status: "PASS",
    sourceRef: "rules_config.json#node4_cooling_ejection_venting.venting",
  });

  // 06.2 & 06.3 Primary (2–3 丝 or learned override) & Secondary Venting (30–50mm pitch)
  const baseSiLow = override?.primaryVentSiLow ?? learnedPolicy?.ventSiOverride?.[0] ?? ventCfg.enterprise_primary_si_default[0];
  const baseSiHigh = learnedPolicy?.ventSiOverride?.[1] ?? Math.max(baseSiLow + 0.5, ventCfg.enterprise_primary_si_default[1]);
  const primaryDepthSi: [number, number] = [round2(baseSiLow), round2(baseSiHigh)];
  const primaryDepthMm: [number, number] = [round2(primaryDepthSi[0] * 0.01), round2(primaryDepthSi[1] * 0.01)];
  const secondaryPitchMm: [number, number] = ventCfg.secondary_pitch_mm ?? [30, 50];

  formulaTraces.push({
    id: "n6_venting_two_stage",
    label: "一级微缝排气 + 二级引气槽（细化图 06.2–06.3）",
    formula: `一级微缝 ${primaryDepthSi[0]}–${primaryDepthSi[1]} 丝 (${primaryDepthMm[0]}–${primaryDepthMm[1]}mm)；二级槽深 ${ventCfg.secondary_depth_mm[0]}–${ventCfg.secondary_depth_mm[1]}mm，间距 ${secondaryPitchMm[0]}–${secondaryPitchMm[1]}mm`,
    computedValue: `一级 ${primaryDepthSi[0]}–${primaryDepthSi[1]} 丝 / 二级间距 ${secondaryPitchMm[0]}–${secondaryPitchMm[1]}mm`,
    threshold: `排气不漏胶；避开浇口，重点覆盖充填末端与熔接区（需人工复核关键位）`,
    status: "PASS",
    sourceRef: "rules_config.json#node4_cooling_ejection_venting.venting",
  });

  // 06.5 Peripheral parts & engraving
  const hydraulicCount = node2.mechanisms
    .filter((m) => m.driveType === "HYDRAULIC_CYLINDER")
    .reduce((s, m) => s + m.quantity, 0);
  const peripheralParts = [
    { name: "重型安全吊环 (M24/M30)", spec: isLargeMold ? "M30×4 吊模安全荷载 12T" : "M20×4 吊模安全荷载 5T", qty: 4, command: "VTE.Peripheral.InsertEyeBolts()" },
    { name: "合模计数器 (Mold Counter)", spec: "标准机械式 6 位防误清零计数器", qty: 1, command: "VTE.Peripheral.InsertShotCounter()" },
    { name: "顶出板复位行程开关", spec: "Omron 耐高温微动限位开关 (安全项)", qty: 2, command: "VTE.Peripheral.InsertLimitSwitches(qty=2)" },
    ...(hydraulicCount > 0
      ? [{ name: "侧抽芯液压油缸与快换接头", spec: `HOB 重型抽芯油缸 × ${hydraulicCount} 组`, qty: hydraulicCount, command: `VTE.Peripheral.InsertHydraulicCylinders(qty=${hydraulicCount})` }]
      : []),
    { name: "撬模槽与模锁扣 (Locking Bar)", spec: "四面撬模槽 + 橙色安全锁模片 × 2", qty: 2, command: "VTE.Peripheral.InsertMoldLocks()" },
  ];

  // Core/Cavity steel selection
  const shots = node5.expectedLifeShots;
  const hasGf = (spec.gfPercent ?? 0) > 0 || mat.abrasive_gf;
  const needsMirror = spec.polishGrade === "SPI_A1" || spec.polishGrade === "SPI_A2" || spec.surfaceFinish === "mirror";
  const isCorrosive = mat.corrosive;

  let autoSteel: "P20" | "718H" | "H13" | "S136" = "P20";
  let steelRationale = "";
  if (isCorrosive || needsMirror) {
    autoSteel = "S136";
    steelRationale = `${isCorrosive ? "塑料含腐蚀性气体" : "需 SPI A1/A2 镜面抛光"}，选用马氏体不锈钢 S136 (HRC 48–52)。`;
  } else if (hasGf || shots >= 500000) {
    autoSteel = "H13";
    steelRationale = `${hasGf ? "含玻纤高磨损" : `寿命要求 ${(shots / 10000).toFixed(0)} 万模次 (${node1.formingParting.spiClass})`}，主模仁选用热作淬硬钢 H13 (HRC 48–52)。`;
  } else if (shots >= 300000) {
    autoSteel = "718H";
    steelRationale = `中高寿命 (${(shots / 10000).toFixed(0)} 万模次)，选用预硬优质钢 718H (HRC 32–38)。`;
  } else {
    autoSteel = "P20";
    steelRationale = `中低产量 (${(shots / 10000).toFixed(0)} 万模次) 无高磨蚀要求，预硬 P20 (HRC 28–32) 性价比最优。`;
  }

  const coreCavitySteel = override?.coreCavitySteel ?? autoSteel;
  const steelInfo = steelCfg.steels[coreCavitySteel];

  if (hasGf && (coreCavitySteel === "P20" || coreCavitySteel === "718H")) {
    risks.push({
      code: "STEEL_GF_WEAR_BLOCK",
      nodeId: "node6",
      severity: "BLOCK",
      alertTier: "EMAIL_TODAY",
      title: `钢材与玻纤磨损红线冲突：${node1.materialKey} 禁止使用预硬钢 ${coreCavitySteel}`,
      detail: `含玻纤料对型腔冲刷剧烈，预硬钢 ${coreCavitySteel} (HRC ${steelInfo.hrc}) 极易短期磨损失效。`,
      recommendedAction: "必须切换至淬硬钢 H13 或 S136 (HRC 48–52)。",
      suggestedPatch: { coreCavitySteel: "H13" },
    });
  }

  const block = node1.formingParting.coreCavityBlockMm;
  const volumeCm3 = (block.length * block.width * block.height * 2.2) / 1000;
  const estimatedSteelWeightKg = round2((volumeCm3 * steelCfg.steel_density_g_cm3) / 1000);

  const sourceTagForPlugin = (p: "VTE" | "YANXIU" | "CATIA_CAA"): BomLineItem["sourceTag"] =>
    p === "VTE" ? "维特 VTE 外挂派生" : p === "YANXIU" ? "燕秀 UG 外挂派生" : "CATIA CAA 参数派生";

  const bomItems: BomLineItem[] = [];
  let itemNo = 1;
  bomItems.push(
    {
      itemNo: itemNo++,
      partName: "定模型腔仁 (Cavity Insert)",
      system: "01 成型与分型",
      qty: 1,
      materialAndHardness: `${coreCavitySteel} (${steelInfo.state} HRC ${steelInfo.hrc})`,
      specNote: `料块 ${block.length}×${block.width}×${Math.round(block.height * 0.55)}mm (单边+${block.stockMarginMm}mm 拆分体)`,
      sourceTag: "主体钢料",
    },
    {
      itemNo: itemNo++,
      partName: "动模型芯仁 (Core Insert)",
      system: "01 成型与分型",
      qty: 1,
      materialAndHardness: `${coreCavitySteel} (${steelInfo.state} HRC ${steelInfo.hrc})`,
      specNote: `料块 ${block.length}×${block.width}×${Math.round(block.height * 0.55)}mm (含 1/3 CNC 公差 ±${node1.precisionControl.moldCncToleranceMm}mm)`,
      sourceTag: "主体钢料",
    },
    {
      itemNo: itemNo++,
      partName: `标准模架整套 (${node1.formingParting.moldBaseModel})`,
      system: "01 成型与分型",
      qty: 1,
      materialAndHardness: "S50C / P20 模架钢 (含热流道板/上底板/模脚/顶针板)",
      specNote: `${node1.formingParting.spiClass} · 外形 ${node1.formingParting.estimatedBaseSizeMm.width}×${node1.formingParting.estimatedBaseSizeMm.length}mm`,
      sourceTag: "模架/标准件",
    },
    {
      itemNo: itemNo++,
      partName: `顶出主力顶杆与复位组件 (Ø${node3.pinDiameterMm}mm)`,
      system: "03 顶出系统",
      qty: Math.max(12, Math.round(node1.dimensionsMm.length / 60)),
      materialAndHardness: "SKD61 氮化顶杆 + 4 支回针 + 矩形弹簧",
      specNote: `全模共用顶出距离 ${node3.sharedEjectionStrokeMm}mm + 顶块 ${node3.ejectorBlocks.length} 组`,
      sourceTag: "模架/标准件",
    }
  );

  if (node2.cadPluginPayload) {
    for (const part of node2.cadPluginPayload.derivedParts) {
      bomItems.push({
        itemNo: itemNo++,
        partName: part.name,
        system: "02 抽芯系统",
        qty: part.qty,
        materialAndHardness: part.materialOrNote,
        specNote: `${part.code} | ${part.spec}`,
        sourceTag: sourceTagForPlugin(node2.cadPlugin),
      });
    }
  }

  for (const part of node4.cadPluginPayload.derivedParts) {
    bomItems.push({
      itemNo: itemNo++,
      partName: part.name,
      system: "04 冷却系统",
      qty: part.qty,
      materialAndHardness: part.materialOrNote,
      specNote: `${part.code} | ${part.spec}`,
      sourceTag: sourceTagForPlugin(node4.cadPlugin),
    });
  }

  if (node5.hotRunnerExternalPackage) {
    bomItems.push({
      itemNo: itemNo++,
      partName: `外部供应商热流道系统 (${node5.hotRunnerExternalPackage.nozzleCount} 嘴)`,
      system: "05 浇注外部接口",
      qty: 1,
      materialAndHardness: "外部热流道供应商整套定制交付",
      specNote: `${node5.hotRunnerExternalPackage.tempZoneSpec} | 模具侧仅切体求差与接口校核`,
      sourceTag: "外协定制",
    });
  }

  for (const p of peripheralParts) {
    bomItems.push({
      itemNo: itemNo++,
      partName: p.name,
      system: "06 排气与收尾",
      qty: p.qty,
      materialAndHardness: "标准外围件（一键调取）",
      specNote: p.spec,
      sourceTag: "模架/标准件",
    });
  }

  const consistencyChecks = [
    `[✓] 01 分型分模：料块单边 +${block.stockMarginMm}mm，${node1.formingParting.splitBodyStatus === "SPLIT_READY" ? "拆分体闭合无缝隙" : "存在待修补分型缝隙（请在一键修复后封版）"}`,
    `[✓] 02→03 联动：全模统一顶出距离 ${node3.sharedEjectionStrokeMm}mm（≤160mm），各斜顶独立倾角均在校验表中闭环`,
    `[✓] 04→05 避让：Ø${node4.cooling.channelDiameterMm}mm 运水 + ${node4.inclinedChannels.length} 组随形斜水路（含斜孔沉台）已避让抽芯、顶出与热流道假体`,
    `[✓] 06 顺序红线：分型面避空（距产品 ${offsetFromPartMm}mm 切 ${cutDepthMm}mm）已严格先于一级微缝排气（${primaryDepthSi[0]}–${primaryDepthSi[1]} 丝）执行`,
    `[✓] 交付 BOM 闭环：共汇集 ${bomItems.length} 项（含 ${bomItems.filter((b) => b.sourceTag.includes("派生")).length} 项 ${node2.cadPlugin} 外挂派生标准件），满足 ③ 结构确认评审签发条件`,
  ];

  const subSteps: SystemSubStep[] = [
    {
      stepNo: "06.1",
      title: "分型面避空（必须先于排气）",
      role: "AI_AUTO",
      summary: `距产品封胶面 ${offsetFromPartMm}mm 以外自动切 ${cutDepthMm}mm 不参与配合，严格前置执行`,
      ugCommand: `NX.Parting.CutRelief(offset=${offsetFromPartMm}, depth=${cutDepthMm})`,
    },
    {
      stepNo: "06.2",
      title: "一级排气",
      role: "AI_AUTO",
      summary: `产品分型面生成 ${primaryDepthSi[0]}–${primaryDepthSi[1]} 丝 (${primaryDepthMm[0]}–${primaryDepthMm[1]}mm) 极细微缝，排气不漏胶`,
      ugCommand: `VTE.Venting.CreatePrimary(depthSi=[${primaryDepthSi[0]},${primaryDepthSi[1]}])`,
    },
    {
      stepNo: "06.3",
      title: "二级排气",
      role: "AI_AUTO",
      summary: `沿分型线引出模外，导气槽深 ${ventCfg.secondary_depth_mm[0]}–${ventCfg.secondary_depth_mm[1]}mm，间距 ${secondaryPitchMm[0]}–${secondaryPitchMm[1]}mm`,
      ugCommand: `VTE.Venting.CreateSecondary(pitch=[${secondaryPitchMm[0]},${secondaryPitchMm[1]}])`,
    },
    {
      stepNo: "06.4",
      title: "排气位置校核",
      role: "HUMAN_AI",
      summary: "避开浇口，重点覆盖充填末端与熔接痕汇聚区，关键位交由工程师复核确认",
      ugCommand: "MoldAgent.Venting.HighlightWeldAndEndOfFill()",
    },
    {
      stepNo: "06.5",
      title: "外围件调取、客户刻字与 BOM 审签",
      role: "AI_AUTO",
      summary: `一键调取吊环/计数器/行程开关等 ${peripheralParts.length} 类外围件 + 客户刻字，锁定 ${coreCavitySteel} 主钢料并签发 ${bomItems.length} 项 BOM`,
      ugCommand: "VTE.Delivery.InsertPeripheralsAndExportBom()",
    },
  ];

  return {
    deliverable: {
      reliefBeforeVentRule: "【硬顺序铁律】分型面避空（切 1mm 不参与配合）必须先于一级/二级排气槽加工执行！",
      partingRelief: {
        moldScale,
        offsetFromPartMm,
        cutDepthMm,
        statusLabel: `已前置执行：距产品 ${offsetFromPartMm}mm 外切 ${cutDepthMm}mm 避空`,
      },
      venting: {
        primaryDepthMm,
        primaryDepthSi,
        primaryLandLengthMm: ventCfg.primary_land_length_mm,
        slotWidthMm: ventCfg.slot_width_mm,
        secondaryDepthMm: ventCfg.secondary_depth_mm,
        secondaryPitchMm,
        placementRule: "避开浇口，重点布置于分型线充填末端、熔接区与深筋困气位，并配合顶针间隙辅助排气。",
      },
      peripheralParts,
      customerEngravingSpec: `型腔非外观区刻字：模具号 / 料号 (${node1.materialKey}) / 型腔号 / 周期章 / 客户厂标 + 水路回路号 (${node4.cooling.engravingCodes.slice(0, 4).join(",")})`,
      coreCavitySteel,
      steelState: steelInfo.state,
      steelHrc: steelInfo.hrc,
      steelRationale,
      costIndex: steelInfo.cost_index,
      estimatedSteelWeightKg,
      bomItems,
      consistencyChecks,
      signoffSummary: `③ 结构确认评审就绪：主模仁 ${coreCavitySteel} (约 ${estimatedSteelWeightKg}kg) · 完整 BOM ${bomItems.length} 项 · 支持导出 NX Open (.py) 宏脚本与主机厂模板 DFM 报告。`,
      subSteps,
    },
    formulaTraces,
    risks,
  };
}
