import type {
  CadPluginPayload,
  CadPluginTarget,
  CorePullMechanismPlan,
  DerivedStandardPart,
} from "@mold-agent/shared";
import { loadMoldRules } from "./rulesLoader.js";

export function deriveCorePullPluginPackage(
  plugin: CadPluginTarget,
  mechanisms: CorePullMechanismPlan[],
  spiClass: string
): CadPluginPayload | null {
  if (mechanisms.length === 0) return null;

  const rules = loadMoldRules();
  const profile = rules.cad_plugin_standards.plugins[plugin];
  const tiers = rules.cad_plugin_standards.slider_size_tiers;
  const prefix = profile.code_prefix;

  const derivedParts: DerivedStandardPart[] = [];
  const hasSlider = mechanisms.some((m) => m.mechanismType === "SLIDER");
  const hasLifter = mechanisms.some((m) => m.mechanismType === "LIFTER");

  for (const mech of mechanisms) {
    const unitQty = Math.max(1, mech.quantity ?? 1);
    if (mech.mechanismType === "SLIDER") {
      const tier =
        tiers.find((t) => mech.headWidthMm <= t.max_head_width_mm) ?? tiers[tiers.length - 1];
      const baseLen = Math.round(mech.headWidthMm * 1.15);
      const baseDepth = Math.round(Math.max(45, mech.strokeMm * 2.2));

      derivedParts.push({
        code: `${prefix}-SLD-BASE-${tier.tier}`,
        name: `滑块座 (${mech.undercutName})`,
        spec: `W${baseLen}×L${baseDepth}×H${Math.round(mech.headHeightMm + 18)}mm`,
        qty: unitQty,
        materialOrNote: `H13/718H 氮化 HRC45 · 适配头部 W${mech.headWidthMm}mm (${unitQty} 组)`,
        pluginCommand: `${plugin}.Slider.CreateBase(headW=${mech.headWidthMm}, stroke=${mech.strokeMm}, qty=${unitQty})`,
        sourceSystem: "core_pull",
      });

      if (mech.driveType === "HYDRAULIC_CYLINDER") {
        const bore = mech.headWidthMm > 80 ? 50 : 40;
        derivedParts.push({
          code: `${prefix}-SLD-HYD-${bore}`,
          name: `抽芯油缸 + 行程微动开关 (${mech.undercutName})`,
          spec: `HOB Ø${bore} × 行程 ${Math.ceil(mech.strokeMm / 10) * 10 + 10}mm (含到位信号)`,
          qty: unitQty,
          materialOrNote: "油缸法兰自动开安装孔 · 强制接入抽芯→顶出联锁信号",
          pluginCommand: `${plugin}.Slider.AttachHydraulic(bore=${bore}, stroke=${mech.strokeMm}, qty=${unitQty}, limitSwitch=true)`,
          sourceSystem: "core_pull",
        });
      } else {
        const pinLen = Math.round(Math.max(90, (mech.requiredOpenStrokeMm ?? 50) * 1.45));
        const pinsPerSlider = mech.headWidthMm >= 100 ? 2 : 1;
        derivedParts.push({
          code: `${prefix}-SLD-PIN-${tier.angle_pin_dia_mm}`,
          name: `斜导柱 (${mech.undercutName})`,
          spec: `Ø${tier.angle_pin_dia_mm} × L${pinLen}mm (倾角 ${mech.angleDeg}° / 避空 +0.5mm)`,
          qty: pinsPerSlider * unitQty,
          materialOrNote: "SKD61 淬硬 HRC52 · 外挂自动在前模打斜孔",
          pluginCommand: `${plugin}.Slider.InsertAnglePin(dia=${tier.angle_pin_dia_mm}, angle=${mech.angleDeg}, qty=${pinsPerSlider * unitQty})`,
          sourceSystem: "core_pull",
        });
      }

      derivedParts.push(
        {
          code: `${prefix}-SLD-PRESS-${tier.tier}`,
          name: `滑块压条 (${mech.undercutName})`,
          spec: `${tier.press_bar_spec} · 配 ${tier.bolt_spec}`,
          qty: 2 * unitQty,
          materialOrNote: "自动在模板铣压条避空槽与螺丝沉头孔",
          pluginCommand: `${plugin}.Slider.InsertPressBars(tier="${tier.tier}", qty=${2 * unitQty})`,
          sourceSystem: "core_pull",
        },
        {
          code: `${prefix}-SLD-WEAR-${tier.tier}`,
          name: `底部/背面耐磨块 (${mech.undercutName})`,
          spec: `${tier.wear_plate_spec} (${spiClass} 配装)`,
          qty: 2 * unitQty,
          materialOrNote: "铜基石墨自润滑 · 自动在滑块与模板开镶嵌槽",
          pluginCommand: `${plugin}.Slider.InsertWearPlates(tier="${tier.tier}", qty=${2 * unitQty})`,
          sourceSystem: "core_pull",
        },
        {
          code: `${prefix}-SLD-WEDGE-${tier.tier}`,
          name: `锁紧铲鸡/楔紧块 (${mech.undercutName})`,
          spec: `${tier.wedge_lock_spec} · 锁紧角 ${mech.wedgeLockAngleDeg ?? mech.angleDeg + 2}°`,
          qty: unitQty,
          materialOrNote: "倾角严格大于斜导柱 2° 防咬死",
          pluginCommand: `${plugin}.Slider.InsertWedgeLock(angle=${mech.wedgeLockAngleDeg ?? mech.angleDeg + 2}, qty=${unitQty})`,
          sourceSystem: "core_pull",
        },
        {
          code: `${prefix}-SLD-STOP-${tier.tier}`,
          name: `限位块与定位波珠 (${mech.undercutName})`,
          spec: tier.stopper_spec,
          qty: unitQty,
          materialOrNote: "保证退位行程止位精度与弹簧预紧",
          pluginCommand: `${plugin}.Slider.InsertStopperAndPlunger(qty=${unitQty})`,
          sourceSystem: "core_pull",
        }
      );
    } else {
      const rodSpec = mech.headWidthMm <= 16 ? "10×12mm" : "14×18mm";
      derivedParts.push(
        {
          code: `${prefix}-LFT-ROD`,
          name: `斜顶杆与斜顶头组合 (${mech.undercutName})`,
          spec: `截面 ${rodSpec} · 倾角 ${mech.angleDeg}° · 防压伤间隙 0.12mm`,
          qty: unitQty,
          materialOrNote: `H13 氮化 HRC48 · 集群共 ${unitQty} 组狗窝/内扣同步派生`,
          pluginCommand: `${plugin}.Lifter.CreateRod(headW=${mech.headWidthMm}, angle=${mech.angleDeg}, qty=${unitQty})`,
          sourceSystem: "core_pull",
        },
        {
          code: `${prefix}-LFT-GUIDE`,
          name: `斜顶青铜导向块 (${mech.undercutName})`,
          spec: `QSn6-6-3 锡青铜耐磨导套 · 倾角 ${mech.angleDeg}°`,
          qty: unitQty,
          materialOrNote: `自动在 B 板批量开 ${unitQty} 处斜导孔及定位槽`,
          pluginCommand: `${plugin}.Lifter.InsertBronzeGuide(angle=${mech.angleDeg}, qty=${unitQty})`,
          sourceSystem: "core_pull",
        },
        {
          code: `${prefix}-LFT-BASE`,
          name: `斜顶座 (${mech.undercutName})`,
          spec: "T 型滑槽斜顶座（固定于顶出板，含滑动耐磨垫）",
          qty: unitQty,
          materialOrNote: `SKD11 · 外挂自动在顶出板批量开 ${unitQty} 处让位槽`,
          pluginCommand: `${plugin}.Lifter.InsertEjectorBase(qty=${unitQty})`,
          sourceSystem: "core_pull",
        }
      );
    }
  }

  const autoActions: string[] = [];
  if (hasSlider) autoActions.push(...profile.slider_actions);
  if (hasLifter) autoActions.push(...profile.lifter_actions);

  const totalInstances = mechanisms.reduce((sum, m) => sum + (m.quantity ?? 1), 0);

  return {
    plugin,
    pluginDisplayName: profile.display_name,
    cadHost: profile.cad_host,
    targetModule: "SLIDER_LIFTER",
    autoActions,
    inputParameters: {
      spiClass,
      mechanismGroupCount: mechanisms.length,
      totalMechanismInstances: totalInstances,
      mechanisms: mechanisms.map((m) => ({
        id: m.undercutId,
        type: m.mechanismType,
        drive: m.driveType,
        quantity: m.quantity ?? 1,
        headWidthMm: m.headWidthMm,
        headHeightMm: m.headHeightMm,
        strokeMm: m.strokeMm,
        angleDeg: m.angleDeg,
        wedgeLockAngleDeg: m.wedgeLockAngleDeg,
      })),
    },
    derivedParts,
    catiaKnowledgeware:
      plugin === "CATIA_CAA"
        ? {
            featureTreeNodes: [
              "PartBody / CCV_Main_PartingSurface (最大轮廓分型面)",
              ...mechanisms.map(
                (m) =>
                  `MTD_CorePull / ${m.mechanismType}_${m.undercutId} × ${m.quantity ?? 1} (PowerCopy 参数阵列)`
              ),
              "DMU_Kinematics / Opening_Ejection_Interference_Check",
            ],
            knowledgewareRules: [
              "Rule_SliderLock: Slider_WedgeTheta == Slider_AngleAlpha + 2deg (防咬死红线)",
              "Check_LifterAngle: Lifter_Beta <= 12deg ? PASS : (Lifter_Beta <= 15deg ? WARN : BLOCK)",
              `Check_ClusterClearance: Total_CorePull_Instances (${totalInstances}) -> DMU_SPA MinClearance >= 12mm`,
            ],
            ftaMbdAnnotations: [
              "FTA_Datum: RPS 3-2-1 定位基准与型腔分型封胶面 ±0.02mm 平面度",
              "FTA_Clearance: 斜顶头合模避空 0.12±0.02mm；滑块导槽 H7/g6 滑配",
            ],
          }
        : undefined,
  };
}

export function deriveCoolingPluginPackage(
  plugin: CadPluginTarget,
  cooling: {
    channelDiameterMm: number;
    wallDistanceMm: number;
    pitchMm: number;
    safeClearanceMm: number;
    loopCount: number;
    deepCavityBaffleRequired: boolean;
    baffleWellCount: number;
    baffleWellDiameterMm: number;
  }
): CadPluginPayload {
  const rules = loadMoldRules();
  const profile = rules.cad_plugin_standards.plugins[plugin];
  const prefix = profile.code_prefix;
  const diaKey = String(cooling.channelDiameterMm);
  const spec =
    rules.cad_plugin_standards.cooling_fittings_by_dia_mm[diaKey] ??
    rules.cad_plugin_standards.cooling_fittings_by_dia_mm["15"];

  const fittingQty = cooling.loopCount * 2;
  const plugQty = cooling.loopCount * 2;
  const oringQty = cooling.loopCount * 2 + (cooling.deepCavityBaffleRequired ? cooling.baffleWellCount * 2 : 0);

  const derivedParts: DerivedStandardPart[] = [
    {
      code: `${prefix}-COOL-FIT-${spec.thread_spec.replace("/", "")}`,
      name: `运水快速水咀接头 (Ø${cooling.channelDiameterMm})`,
      spec: spec.fitting_spec,
      qty: fittingQty,
      materialOrNote: `${cooling.loopCount} 组偶数回路 × 进出 2 口 · 外挂自动攻 ${spec.thread_spec} 牙并沉头`,
      pluginCommand: `${plugin}.Cooling.InsertFittings(dia=${cooling.channelDiameterMm}, thread="${spec.thread_spec}", qty=${fittingQty})`,
      sourceSystem: "cooling",
    },
    {
      code: `${prefix}-COOL-PLUG-${spec.thread_spec.replace("/", "")}`,
      name: `运水工艺止水堵头`,
      spec: spec.plug_spec,
      qty: plugQty,
      materialOrNote: "用于直钻交叉孔封堵 · 禁止弯曲水路",
      pluginCommand: `${plugin}.Cooling.InsertPlugs(thread="${spec.thread_spec}", qty=${plugQty})`,
      sourceSystem: "cooling",
    },
    {
      code: `${prefix}-COOL-ORING-${diaKey.replace(".", "_")}`,
      name: `板间/镶件密封 O 型胶圈`,
      spec: spec.oring_spec,
      qty: oringQty,
      materialOrNote: "耐高温氟橡胶 · 外挂自动切标准胶圈密封槽防漏水",
      pluginCommand: `${plugin}.Cooling.CutORingGrooves(dia=${cooling.channelDiameterMm}, qty=${oringQty})`,
      sourceSystem: "cooling",
    },
  ];

  if (cooling.deepCavityBaffleRequired && cooling.baffleWellCount > 0) {
    const wellSpec = rules.cad_plugin_standards.cooling_fittings_by_dia_mm["18.5"];
    derivedParts.push(
      {
        code: `${prefix}-COOL-BAFFLE-18_5`,
        name: `深区水井黄铜隔水片 (Ø${cooling.baffleWellDiameterMm})`,
        spec: wellSpec.baffle_spec,
        qty: cooling.baffleWellCount,
        materialOrNote: "底面打入 Ø18.5mm 水井配隔水片翻水散热",
        pluginCommand: `${plugin}.Cooling.InsertBaffleWell(dia=${cooling.baffleWellDiameterMm}, qty=${cooling.baffleWellCount})`,
        sourceSystem: "cooling",
      },
      {
        code: `${prefix}-COOL-WELLPLUG-PT12`,
        name: `水井底座密封喉塞`,
        spec: wellSpec.plug_spec,
        qty: cooling.baffleWellCount,
        materialOrNote: "与隔水片配套底面封水",
        pluginCommand: `${plugin}.Cooling.InsertWellPlug(thread="PT1/2", qty=${cooling.baffleWellCount})`,
        sourceSystem: "cooling",
      }
    );
  }

  return {
    plugin,
    pluginDisplayName: profile.display_name,
    cadHost: profile.cad_host,
    targetModule: "COOLING_WATERLINE",
    autoActions: profile.cooling_actions,
    inputParameters: {
      channelDiameterMm: cooling.channelDiameterMm,
      wallDistanceMm: cooling.wallDistanceMm,
      pitchMm: cooling.pitchMm,
      safeClearanceMm: cooling.safeClearanceMm,
      evenLoopCount: cooling.loopCount,
      threadSpec: spec.thread_spec,
      deepCavityBaffleWells: cooling.deepCavityBaffleRequired ? cooling.baffleWellCount : 0,
      straightDrillingOnly: true,
    },
    derivedParts,
    catiaKnowledgeware:
      plugin === "CATIA_CAA"
        ? {
            featureTreeNodes: [
              `MTD_Cooling / StraightChannels_Dia${cooling.channelDiameterMm}mm (${cooling.loopCount} 偶数环路)`,
              cooling.deepCavityBaffleRequired
                ? `MTD_Cooling / DeepBaffleWells_Dia${cooling.baffleWellDiameterMm}mm × ${cooling.baffleWellCount}`
                : "MTD_Cooling / DirectDrilledLoop_FullCoverage",
              "DMU_SpaceAnalysis / Cooling_SafetyWallThickness_Check",
            ],
            knowledgewareRules: [
              `Check_CoolingClearance: MinDist(WaterLine, Pins_Screws_Sliders) >= ${cooling.safeClearanceMm}mm (红线 ≥ 8mm)`,
              `Check_EvenLoops: LoopCount (${cooling.loopCount}) % 2 == 0 (进出水成对强约束)`,
              `Formula_WallPitch: WallDist=${cooling.wallDistanceMm}mm, Pitch=${cooling.pitchMm}mm`,
            ],
            ftaMbdAnnotations: [
              `FTA_Thread: 模具外侧水口统一攻 ${spec.thread_spec} 锥管螺纹 + 沉头护圈`,
              `FTA_ORing: O 型密封槽深 1.85±0.05mm × 宽 3.2±0.05mm（防高压串水）`,
            ],
          }
        : undefined,
  };
}
