import type {
  CadPluginPayload,
  CadPluginTarget,
  CorePullMechanismPlan,
  FormulaTrace,
  MoldStandard,
  Node1DfmDeliverable,
  Node2CorePullDeliverable,
  PartSpec,
  RiskItem,
  SystemSubStep,
} from "@mold-agent/shared";
import { deriveCorePullPluginPackage } from "./cadPluginDeriver.js";
import { loadMoldRules } from "./rulesLoader.js";

export interface Node2CorePullOverride {
  moldStandard?: MoldStandard;
  cadPlugin?: CadPluginTarget;
  forceHydraulicSlider?: boolean;
  sliderHeadWidthMm?: number;
  sliderAngleDeg?: number;
  lifterHeadWidthMm?: number;
}

export interface Node2CorePullEvaluationResult {
  deliverable: Node2CorePullDeliverable;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function evaluateNode2CorePull(
  spec: PartSpec,
  node1: Node1DfmDeliverable,
  override?: Node2CorePullOverride
): Node2CorePullEvaluationResult {
  const rules = loadMoldRules();
  const cfg = rules.node3_parting_corepull;
  const formulaTraces: FormulaTrace[] = [];
  const risks: RiskItem[] = [];

  const moldStandard: MoldStandard =
    override?.moldStandard ?? node1.formingParting.moldStandard ?? spec.moldStandard ?? "LKM";
  const cadPlugin: CadPluginTarget = override?.cadPlugin ?? spec.cadPlugin ?? "VTE";

  const mechanisms: CorePullMechanismPlan[] = [];
  const undercuts = spec.undercuts ?? [];
  const minLifterHeadMm = cfg.lifter.min_head_size_mm ?? 40;

  for (const uc of undercuts) {
    const unitQty = Math.max(1, uc.quantity ?? 1);
    const isLifter = uc.location === "doghouse" || (uc.location === "inner" && uc.depthMm <= 12);

    if (isLifter) {
      // Customer chart 02.5: 倒扣长度 + 3mm 安全距离 (e.g. 20mm -> 23mm)
      const strokeMm = round2(uc.depthMm + cfg.lifter.safety_margin_mm);
      // Preliminary angle targeting <= 12° (exact shared stroke angle computed in System 03 Ejection)
      const estimatedEject = Math.min(160, Math.max(45, Math.round(node1.dimensionsMm.height * 0.85 + 25)));
      const rawAngle = (Math.atan(strokeMm / estimatedEject) * 180) / Math.PI;
      const angleDeg = round2(Math.max(5, Math.min(12, rawAngle)));
      const headW = Math.round(override?.lifterHeadWidthMm ?? uc.headWidthMm ?? Math.max(40, uc.depthMm * 3.5));
      const headH = Math.round(uc.headHeightMm ?? Math.max(20, uc.depthMm * 2.5));
      const lifterMin40MmOk = headW >= minLifterHeadMm;

      let clusterCheck: string | undefined;
      let clusterRisk: string | undefined;
      if (unitQty > 1) {
        const minSpace = uc.minSpacingMm ?? 65;
        const requiredSpace = round2(headW + strokeMm * 2 + 12);
        const safe = minSpace >= requiredSpace;
        clusterCheck = `集群阵列共 ${unitQty} 组 · 相邻最小间距 ${minSpace}mm vs 运动包络需求 ${requiredSpace}mm（${
          safe ? "无干涉通过" : "间距偏紧需交错"
        }）`;
        if (!safe) {
          clusterRisk = `高密度斜顶集群相邻间距 ${minSpace}mm < 需求 ${requiredSpace}mm，存在运动干涉风险。`;
        }
      }

      if (!lifterMin40MmOk) {
        risks.push({
          code: `LIFTER_HEAD_BELOW_40_${uc.id}`,
          nodeId: "node2",
          severity: "WARN",
          alertTier: "REVIEW_MEETING",
          title: `斜顶头部尺寸提示：${uc.name} (W${headW}mm < 40mm 经验下限)`,
          detail: `细化规范 02.4 指出 40mm 是斜顶头的稳定最小包络参考尺寸；当前头部 W${headW}mm（常见于密集狗窝区），拆结构头部时须工程师人工核对强度并做防烧死氮化。`,
          recommendedAction: "人工确认狗窝微缩斜顶头强度或合拼相邻斜顶至 ≥40mm，后端杆/导套/滑座继续由 AI 派生。",
        });
      }

      const riskWarning = clusterRisk;
      mechanisms.push({
        undercutId: uc.id,
        undercutName: uc.name,
        location: uc.location,
        depthMm: uc.depthMm,
        quantity: unitQty,
        headWidthMm: headW,
        headHeightMm: headH,
        lifterMin40MmOk,
        mechanismType: "LIFTER",
        mechanismLabel: unitQty > 1 ? `斜顶集群（共 ${unitQty} 组狗窝/内扣）` : "斜顶（内侧/狗窝倒扣）",
        driveType: "EJECTOR_PLATE",
        strokeMm,
        angleDeg,
        wrapBodyNote: "Step 02.3 [人机协作]：使用 UG「替换面」做包裹体将倒扣区完整包络",
        humanHeadConfirmNote: `Step 02.4 [人工确认头部]：替换面贴倒扣面切分头部（当前 W${headW}×H${headH}mm，规范最小参考 40mm），确认后锁死抽芯坐标轴`,
        enterpriseRefNote: `斜顶行程 S = ${uc.depthMm} + ${cfg.lifter.safety_margin_mm} = ${strokeMm}mm；后端 90%（求差、工艺圆角、杆/青铜导套/T型滑座）由 ${cadPlugin} 自动派生。`,
        clusterInterferenceCheck: clusterCheck,
        interlockRequired: false,
        riskWarning,
      });

      formulaTraces.push({
        id: `n2_lifter_${uc.id}`,
        label: `斜顶抽芯（${uc.name}${unitQty > 1 ? ` × ${unitQty}组` : ""}）`,
        formula: `S = ${uc.depthMm} + ${cfg.lifter.safety_margin_mm} = ${strokeMm}mm；初算 β ≈ ${angleDeg}° (最终按系统 03 全模共用顶距精算)`,
        computedValue: `行程 ${strokeMm}mm · 初算 β=${angleDeg}° · 头部 W${headW}mm`,
        threshold: `安全距离 +3mm；倾角 ≤ 12°；斜顶头参考最小 40mm`,
        status: !lifterMin40MmOk || Boolean(clusterRisk) ? "WARN" : "PASS",
        sourceRef: "rules_config.json#node3_parting_corepull.lifter",
      });
    } else {
      const strokeMm = round2(uc.depthMm + cfg.slider.safety_margin_mm);
      const useHydraulic =
        override?.forceHydraulicSlider === true ||
        strokeMm > cfg.slider.hydraulic_cylinder_threshold_stroke_mm;
      const angleDeg = override?.sliderAngleDeg ?? cfg.slider.angle_pin_default_deg;
      const wedgeLockAngleDeg = round2(angleDeg + cfg.slider.wedge_lock_extra_deg);
      const requiredOpenStrokeMm = round2(strokeMm / Math.tan((angleDeg * Math.PI) / 180));
      const headW = Math.round(override?.sliderHeadWidthMm ?? uc.headWidthMm ?? Math.max(40, uc.depthMm * 3.2));
      const headH = Math.round(uc.headHeightMm ?? Math.max(24, uc.depthMm * 1.8));

      let riskWarning: string | undefined;
      if (!useHydraulic && angleDeg > cfg.slider.angle_pin_max_deg) {
        riskWarning = `斜导柱倾角 ${angleDeg}° 超过红线 25°，易弯曲折断，必须改用液压油缸抽芯。`;
        risks.push({
          code: `SLIDER_ANGLE_BLOCK_${uc.id}`,
          nodeId: "node2",
          severity: "BLOCK",
          alertTier: "EMAIL_TODAY",
          title: `斜导柱倾角超红线：${uc.name} (${angleDeg}° > 25°)` ,
          detail: riskWarning,
          recommendedAction: "将斜导柱倾角回调至 ≤ 22° 或勾选强制切换液压油缸驱动。",
          suggestedPatch: { forceHydraulicSlider: true },
        });
      }

      mechanisms.push({
        undercutId: uc.id,
        undercutName: uc.name,
        location: uc.location,
        depthMm: uc.depthMm,
        quantity: unitQty,
        headWidthMm: headW,
        headHeightMm: headH,
        lifterMin40MmOk: true,
        mechanismType: "SLIDER",
        mechanismLabel: useHydraulic
          ? `油缸驱动滑块${unitQty > 1 ? ` × ${unitQty} 组` : ""}`
          : `斜导柱滑块${unitQty > 1 ? ` × ${unitQty} 组` : ""}`,
        driveType: useHydraulic ? "HYDRAULIC_CYLINDER" : "ANGLE_PIN",
        strokeMm,
        angleDeg,
        wedgeLockAngleDeg,
        requiredOpenStrokeMm: useHydraulic ? undefined : requiredOpenStrokeMm,
        wrapBodyNote: "Step 02.3 [人机协作]：替换面包裹侧向倒扣区，确认侧抽坐标轴后全程锁定",
        humanHeadConfirmNote: `Step 02.4 [人工确认头部]：滑块头部 W${headW}×H${headH}mm 确认封胶面后，后端 90% 由外挂自动派生`,
        enterpriseRefNote: useHydraulic
          ? `抽芯距 ${strokeMm}mm（含 +3mm 安全距离）采用油缸抽芯 + 行程开关，严格满足先抽芯后顶出联锁。`
          : `行程 S = ${uc.depthMm} + 3 = ${strokeMm}mm；斜导柱 α = ${angleDeg}°，锁紧铲鸡 θ = ${wedgeLockAngleDeg}° (α+2°) 防咬死。`,
        interlockRequired: true,
        riskWarning,
      });

      formulaTraces.push({
        id: `n2_slider_${uc.id}`,
        label: `滑块侧抽芯（${uc.name}${unitQty > 1 ? ` × ${unitQty}组` : ""}）`,
        formula: useHydraulic
          ? `S = ${uc.depthMm} + 3 = ${strokeMm}mm → 液压油缸驱动 + 微动开关`
          : `S = ${uc.depthMm} + 3 = ${strokeMm}mm；α=${angleDeg}°，θ=α+2°=${wedgeLockAngleDeg}°，最小开模距 ${requiredOpenStrokeMm}mm`,
        computedValue: `行程 ${strokeMm}mm · ${useHydraulic ? "油缸驱动" : `斜导柱 ${angleDeg}° / 铲鸡 ${wedgeLockAngleDeg}°`}`,
        threshold: `安全距离 +3mm；斜导柱 α ≤ 25°；锁紧角 θ = α + 2°；油缸阈值 > 45mm`,
        status: riskWarning ? "BLOCK" : "PASS",
        sourceRef: "rules_config.json#node3_parting_corepull.slider",
      });
    }
  }

  const cadPluginPayload: CadPluginPayload | null = deriveCorePullPluginPackage(
    cadPlugin,
    mechanisms,
    node1.formingParting.spiClass
  );

  const totalInstances = mechanisms.reduce((s, m) => s + m.quantity, 0);

  const subSteps: SystemSubStep[] = [
    {
      stepNo: "02.1",
      title: "倒扣识别",
      role: "HUMAN_AI",
      summary: `斜率分析 <0° 自动标定共 ${mechanisms.length} 类 / ${totalInstances} 处倒扣；0° 垂直面已标记需改 3°/5°/7°`,
      ugCommand: "NX.Analysis.DetectUndercuts(angleLt=0)",
    },
    {
      stepNo: "02.2",
      title: "定抽芯方向",
      role: "HUMAN",
      summary: "确认滑块（外侧）与斜顶（内侧/狗窝）不可互换边界；抽芯坐标轴人工锁定后全程不再改",
      ugCommand: "NX.WCS.LockCorePullAxis()",
    },
    {
      stepNo: "02.3",
      title: "做包裹体",
      role: "HUMAN_AI",
      summary: "AI 辅助调用「替换面」创建倒扣包裹体，覆盖全部侧抽/斜顶区域",
      ugCommand: "NX.Features.ReplaceFaceBuilder(wrapUndercuts=True)",
    },
    {
      stepNo: "02.4",
      title: "拆结构头部",
      role: "HUMAN_AI",
      summary: "替换面贴到倒扣面切分头部（斜顶头稳定参考 ≥40mm）；头部由工程师确认，后端 90% 交 AI",
      ugCommand: "NX.Mold.SplitCorePullHead(minLifterHead=40)",
    },
    {
      stepNo: "02.5",
      title: "算抽芯距离",
      role: "HUMAN_AI",
      summary: `按「倒扣长度 + 3mm 安全距离」计算全部机构行程（最大行程 ${Math.max(0, ...mechanisms.map((m) => m.strokeMm))}mm）`,
      ugCommand: "MoldAgent.CalcCorePullStroke(safetyMargin=3.0)",
    },
    {
      stepNo: "02.6",
      title: "顶距与角度联动",
      role: "HUMAN_AI",
      summary: "遵循斜顶杆 ≤12°、全模共用顶出距离 ≤160mm（将在 03 顶出系统统一反算精确角度）",
      ugCommand: "MoldAgent.PreviewLifterAngle(maxAngle=12, maxEject=160)",
    },
    {
      stepNo: "02.7",
      title: "求差 · 圆角 · 调标准件库",
      role: "AI_AUTO",
      summary: `与型芯自动求差留空间、尖角导工艺圆角，并调用 ${cadPlugin} 自动派生 ${cadPluginPayload?.derivedParts.length ?? 0} 项滑座/导套/斜导柱/压条标准件`,
      ugCommand: `${cadPlugin}.CorePull.SubtractFilletAndDeriveAll()`,
    },
  ];

  return {
    deliverable: {
      partingStrategy: `基于 01 成型分模闭环结果，对 ${mechanisms.length} 类共 ${totalInstances} 处倒扣实施滑块/斜顶分组侧抽，准备触发 ① 备料评审。`,
      partingHumanConfirmNote: "滑块与斜顶不可互换；所有倒扣头部封胶面须人工确认，确认后后端 90% 标准件与模板开框由外挂一键派生。",
      axisLockedNote: "各抽芯方向矢量已按局部缺口坐标轴锁定，后续冷却与顶出设计须严格避让此包络体。",
      humanAiDivisionNote: "头部靠工程师把关（替换面包裹 + 拆头部确认），后端 90%（求差、工艺圆角、杆/青铜导套/滑座/压条/耐磨块/铲鸡）由 AI + 维特外挂全自动完成。",
      spiClass: node1.formingParting.spiClass,
      spiDescription: node1.formingParting.spiDescription,
      moldStandard,
      moldBaseType: node1.formingParting.moldBaseType,
      moldBaseModel: node1.formingParting.moldBaseModel,
      estimatedBaseSizeMm: node1.formingParting.estimatedBaseSizeMm,
      mechanisms,
      cadPlugin,
      cadPluginPayload,
      subSteps,
    },
    formulaTraces,
    risks,
  };
}
