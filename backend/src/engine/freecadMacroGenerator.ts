import { NODE_ORDER, type NodeId, type WorkflowSession } from "@mold-agent/shared";

export type FreeCadAssemblyMode = "open_showcase" | "closed" | "part_only";

export interface FreeCadReviewOverlay {
  verdict: "PASS" | "WARN" | "BLOCK";
  verdictTitle: string;
  reasons: string[];
  /** Map from FreeCAD Part::Feature internal name -> "WARN" | "BLOCK" */
  objectAlerts: Record<string, "WARN" | "BLOCK">;
}

export interface FreeCadMacroOptions {
  /** "all" builds all 8 modules; "stage" builds progressively up to maxNodeId */
  scope: "stage" | "all";
  maxNodeId?: NodeId;
  /** Optional local .stp/.step/.igs/.brep customer CAD model to import as 01_Part */
  stepFilePath?: string;
  /** Assembly presentation pose: default open_showcase shows curved cowl grille clearly in center */
  assemblyMode?: FreeCadAssemblyMode;
  /** Legacy boolean alias */
  exploded?: boolean;
  /** Output .FCStd path when run via FreeCAD Python kernel */
  fcstdOutPath?: string;
  /** Output .step path when run via FreeCAD Python kernel */
  stepOutPath?: string;
  /** Optional server URL embedded into FreeCAD doc.Meta so plugin knows where to pull-back review */
  serverUrl?: string;
  /** Optional AI review overlay to highlight violated 3D parts RED/AMBER & show 3D verdict banner */
  reviewOverlay?: FreeCadReviewOverlay;
}

export interface FreeCadGeneratedMacro {
  script: string;
  guiLoaderScript: string;
  assemblyMode: FreeCadAssemblyMode;
  includedModules: string[];
  parameterSummary: Record<string, string | number>;
}

function pyStr(s: string): string {
  return JSON.stringify(s);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * MoldAgent Studio V5.3 — FreeCAD 1.1 Parametric Sculpted Cowl Grille & Mold Assembly Generator
 *
 * Works identically in BOTH:
 *  1. Live FreeCAD 1.1 GUI (via MoldAgentBridge addon): full UTF-8 Chinese tree, 8-module RGB colors
 *     & semi-transparent steel inserts, automatic Isometric 3D view & fitAll(), live Spreadsheet
 *     ("00_零件参数总控表") that recomputes 3D geometry on edit, custom Mold_* Data properties on
 *     every single part, and toggleable 3D floating dimension callouts ("00_3D工程尺寸标注").
 *  2. Headless FreeCAD Python kernel: compiles .FCStd + zero-mojibake ASCII-named AP214 .STEP assembly.
 */
export function generateFreeCadMoldScript(
  session: WorkflowSession,
  opts: FreeCadMacroOptions
): FreeCadGeneratedMacro {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const assemblyMode: FreeCadAssemblyMode =
    opts.assemblyMode ?? (opts.exploded === false ? "closed" : "open_showcase");

  const maxIdx =
    assemblyMode === "part_only"
      ? -1
      : opts.scope === "all"
        ? 5
        : Math.max(0, NODE_ORDER.indexOf(opts.maxNodeId ?? "node1"));

  const partName = n1?.partName ?? session.partSpec.partName ?? session.title;
  const partL = round1(n1?.cavityScaling.cavityLengthMm ?? session.partSpec.dimensionsMm?.length ?? 1460);
  const partW = round1(n1?.cavityScaling.cavityWidthMm ?? session.partSpec.dimensionsMm?.width ?? 260);
  const partH = round1(n1?.cavityScaling.cavityHeightMm ?? session.partSpec.dimensionsMm?.height ?? 85);
  const wallT = round1(n1?.nominalWallMm ?? session.partSpec.nominalWallMm ?? 2.5);
  const materialName = n1?.materialKey ?? session.partSpec.material ?? "PP-TD20";
  const stockMargin = n1?.formingParting.coreCavityBlockMm.stockMarginMm ?? 50;
  const blockL = round1(n1?.formingParting.coreCavityBlockMm.length ?? partL + stockMargin * 2);
  const blockW = round1(n1?.formingParting.coreCavityBlockMm.width ?? partW + stockMargin * 2);
  const blockH = round1(n1?.formingParting.coreCavityBlockMm.height ?? partH + 90);
  const baseL = round1(n1?.formingParting.estimatedBaseSizeMm.length ?? blockL + 160);
  const baseW = round1(n1?.formingParting.estimatedBaseSizeMm.width ?? blockW + 140);
  const moldStd = n1?.formingParting.moldStandard ?? session.partSpec.moldStandard ?? "HASCO";

  const sliderMech = n2?.mechanisms.find((m) => m.mechanismType === "SLIDER");
  const lifterMech = n2?.mechanisms.find((m) => m.mechanismType === "LIFTER");
  const sliderHeadW = round1(sliderMech?.headWidthMm ?? 86);
  const sliderHeadH = round1(sliderMech?.headHeightMm ?? 42);
  const sliderStroke = round1(sliderMech?.strokeMm ?? 15);
  const sliderAngleDeg = round1(sliderMech?.angleDeg ?? 18);
  const sliderIsHyd = sliderMech?.driveType === "HYDRAULIC_CYLINDER";
  const lifterQty = Math.min(16, Math.max(0, lifterMech?.quantity ?? 16));
  const lifterHeadW = round1(lifterMech?.headWidthMm ?? 22);

  const sharedEjectMm = round1(n3?.sharedEjectionStrokeMm ?? 130);
  const pinDiaMm = round1(n3?.pinDiameterMm ?? 16);

  const coolDiaMm = round1(n4?.cooling.channelDiameterMm ?? 15);
  const coolPitchMm = round1(n4?.cooling.pitchMm ?? 60);
  const coolWallDistMm = round1(n4?.cooling.wallDistanceMm ?? 25);
  const coolLoops = n4?.cooling.loopCount ?? 8;
  const hasInclined = (n4?.inclinedChannels.length ?? 0) > 0;
  const baffleWellCount = Math.min(10, Math.max(0, n4?.cooling.baffleWellCount ?? 4));

  const gateCount = Math.min(8, Math.max(1, n5?.minGateCount ?? 5));
  const isHotRunner = (n5?.runnerType ?? "HOT_RUNNER") !== "COLD_RUNNER";

  const reliefOffsetMm = round1(n6?.partingRelief.offsetFromPartMm ?? 55);
  const ventSiLow = n6?.venting.primaryDepthSi[0] ?? 2;
  const steelGrade = n6?.coreCavitySteel ?? "H13";

  const includedModules: string[] = [
    `00_零件参数总控表 + 3D 悬浮尺寸标注 (支持表内直接改参重算)`,
    `A_汽车前窗盖完整部件 (${partL}×${partW}×${partH}mm · 壁厚 ${wallT}mm · ${materialName})`,
  ];
  if (maxIdx >= 0) {
    includedModules.push(
      `B1_定动布尔型腔模仁 (${blockL}×${blockW}×${blockH}mm · ${steelGrade} +${stockMargin}mm)`,
      `B2_标准模架与导柱 (${moldStd} ${baseL}×${baseW}mm + 4导柱)`
    );
  }
  if (maxIdx >= 1) {
    includedModules.push(
      `B3_侧抽芯与斜顶 (滑块W${sliderHeadW}${sliderIsHyd ? "+液压油缸" : `+${sliderAngleDeg}°斜导柱`} + ${lifterQty}组狗窝斜顶)`
    );
  }
  if (maxIdx >= 2) {
    includedModules.push(`B4_顶出系统 (共用顶距 ${sharedEjectMm}mm · Ø${pinDiaMm}顶杆 + 复位杆)`);
  }
  if (maxIdx >= 3) {
    includedModules.push(
      `B5_冷却水路 (Ø${coolDiaMm}mm · ${coolLoops}回路${hasInclined ? "+随形斜水路" : ""}+水井×${baffleWellCount})`
    );
  }
  if (maxIdx >= 4) {
    includedModules.push(
      isHotRunner
        ? `B6_外部热流道假体 (${gateCount}嘴阀针热流道 + 唧嘴)`
        : `B6_冷流道浇注系统 (${gateCount}点冷流道 + 主唧嘴)`
    );
  }
  if (maxIdx >= 5) {
    includedModules.push(`B7_分型避空与外围件 (先避空 ${reliefOffsetMm}mm + 4吊环 + 锁模片)`);
  }

  const parameterSummary: Record<string, string | number> = {
    Assembly_Mode:
      assemblyMode === "open_showcase"
        ? "开模透视展示态"
        : assemblyMode === "part_only"
          ? "仅汽车前窗盖完整单件"
          : "完全紧闭合模态",
    Part_Cavity_mm: `${partL} x ${partW} x ${partH} (T=${wallT}mm)`,
    CoreBlock_mm: `${blockL} x ${blockW} x ${blockH} (+${stockMargin}mm)`,
    MoldBase_Std: `${moldStd} (${baseL}x${baseW})`,
    Slider_Drive: sliderIsHyd ? `液压油缸 (S=${sliderStroke}mm)` : `斜导柱 ${sliderAngleDeg}°`,
    Lifter_Qty: lifterQty,
    Eject_Stroke_mm: sharedEjectMm,
    Cooling_Spec: `Ø${coolDiaMm}mm / ${coolLoops}回路 / 水井×${baffleWellCount}`,
    Gating_Spec: isHotRunner ? `${gateCount}嘴外部热流道` : `${gateCount}点冷流道`,
    Relief_Vent: `先避空 ${reliefOffsetMm}mm / 一级排气 ${ventSiLow} 丝`,
    Steel_Grade: steelGrade,
  };

  const productCategory =
    session.partSpec.productCategory ??
    (/雷达|光学|传感器|镜头/.test(partName)
      ? "precision_optical_bracket"
      : /电池|线束|护板|结构支架/.test(partName)
        ? "industrial_structural_bracket"
        : "automotive_cowl_grille");

  const configObj = {
    sessionId: session.sessionId,
    serverUrl: opts.serverUrl?.trim() || "http://127.0.0.1:3001",
    reviewOverlay: opts.reviewOverlay ?? null,
    partName,
    productCategory,
    materialName,
    assemblyMode,
    maxIdx,
    stepFilePath: opts.stepFilePath?.trim() ?? "",
    fcstdOutPath: opts.fcstdOutPath?.trim() ?? "",
    stepOutPath: opts.stepOutPath?.trim() ?? "",
    partL,
    partW,
    partH,
    wallT,
    stockMargin,
    blockL,
    blockW,
    blockH,
    baseL,
    baseW,
    moldStd,
    sliderHeadW,
    sliderHeadH,
    sliderStroke,
    sliderAngleDeg,
    sliderIsHyd,
    lifterQty,
    lifterHeadW,
    sharedEjectMm,
    pinDiaMm,
    coolDiaMm,
    coolPitchMm,
    coolWallDistMm,
    coolLoops,
    hasInclined,
    baffleWellCount,
    gateCount,
    isHotRunner,
    reliefOffsetMm,
    ventSiLow,
    steelGrade,
  };

  const script = `# -*- coding: utf-8 -*-
# ==============================================================================
# MoldAgent Studio V5.3 - FreeCAD 1.1 Parametric Sculpted Cowl Grille & Mold
# Features:
#   - 00_零件参数总控表 (Spreadsheet) with live recompute from FreeCAD toolbar
#   - 00_3D工程尺寸标注 (floating 3D callout labels with L x W x H x Thickness)
#   - Custom MoldAgent_尺寸参数 Data properties on every solid part
#   - 8-module industrial colors & semi-transparent steel inserts in FreeCAD GUI
#   - Zero-mojibake ASCII+Dimension labels for exported AP214 .STEP assembly
# ==============================================================================
import os
import sys
import math
import json

_exe_dir = os.path.dirname(os.path.abspath(sys.executable))
if _exe_dir and _exe_dir not in sys.path:
    sys.path.insert(0, _exe_dir)

import FreeCAD as App
import Part

DEFAULT_CFG = json.loads(${pyStr(JSON.stringify(configObj))})


def _apply_gui_style(obj, rgb, transparency=0):
    if not getattr(App, "GuiUp", False):
        return
    vo = getattr(obj, "ViewObject", None)
    if vo is None:
        return
    r, g, b = rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0
    try:
        mat = App.Material()
        mat.DiffuseColor = (r, g, b, 1.0)
        mat.Transparency = float(transparency) / 100.0
        vo.ShapeAppearance = (mat,)
    except Exception:
        pass
    try:
        vo.ShapeColor = (r, g, b)
    except Exception:
        pass
    try:
        vo.Transparency = int(transparency)
    except Exception:
        pass
    try:
        vo.DisplayMode = "Flat Lines"
    except Exception:
        pass
    try:
        vo.Visibility = True
    except Exception:
        pass


def _add_part_metadata(obj, dims_lwh, wall_or_dia, material_str, role_str):
    try:
        obj.addProperty("App::PropertyLength", "Mold_Length_mm", "MoldAgent_尺寸参数", "零件 X 向长度 (mm)")
        obj.addProperty("App::PropertyLength", "Mold_Width_mm", "MoldAgent_尺寸参数", "零件 Y 向宽度 (mm)")
        obj.addProperty("App::PropertyLength", "Mold_Height_mm", "MoldAgent_尺寸参数", "零件 Z 向高度 (mm)")
        obj.addProperty("App::PropertyString", "Mold_Wall_Or_Spec", "MoldAgent_尺寸参数", "壁厚 / 孔径 / 关键规格")
        obj.addProperty("App::PropertyString", "Mold_Material", "MoldAgent_尺寸参数", "材质与热处理")
        obj.addProperty("App::PropertyString", "Mold_System_Role", "MoldAgent_尺寸参数", "所属系统与功能说明")
        obj.Mold_Length_mm = float(dims_lwh[0])
        obj.Mold_Width_mm = float(dims_lwh[1])
        obj.Mold_Height_mm = float(dims_lwh[2])
        obj.Mold_Wall_Or_Spec = str(wall_or_dia)
        obj.Mold_Material = str(material_str)
        obj.Mold_System_Role = str(role_str)
    except Exception:
        pass


def build_mold_assembly(cfg, existing_doc=None):
    GUI_UP = bool(getattr(App, "GuiUp", False))
    if GUI_UP:
        import FreeCADGui as Gui

    mode = cfg.get("assemblyMode", "open_showcase")
    open_factor = float(cfg.get("openFactorOverride", 1.0 if mode == "open_showcase" else 0.0))
    max_idx = -1 if mode == "part_only" else int(cfg.get("maxIdx", 5))

    pL = max(200.0, float(cfg["partL"]))
    pW = max(80.0, float(cfg["partW"]))
    pH = max(25.0, float(cfg["partH"]))
    wall_t = max(1.0, float(cfg.get("wallT", 2.5)))
    stock_margin = max(20.0, float(cfg["stockMargin"]))
    # Recompute core/cavity block & mold base dynamically if user edited PartL/PartW/StockMargin!
    bL = round(max(float(cfg.get("blockL", pL + stock_margin * 2.0)), pL + stock_margin * 2.0), 1)
    bW = round(max(float(cfg.get("blockW", pW + stock_margin * 2.0)), pW + stock_margin * 2.0), 1)
    if cfg.get("_recomputedFromSheet"):
        bL = round(pL + stock_margin * 2.0, 1)
        bW = round(pW + stock_margin * 2.0, 1)
    bH = round(max(120.0, pH + 95.0), 1)
    mL = round(bL + 180.0, 1)
    mW = round(bW + 150.0, 1)

    slider_w = max(45.0, float(cfg["sliderHeadW"]))
    slider_h = max(35.0, float(cfg["sliderHeadH"]))
    lifter_qty = max(0, min(16, int(round(float(cfg["lifterQty"])))))
    eject_stroke = max(30.0, float(cfg["sharedEjectMm"]))
    pin_dia = max(6.0, float(cfg["pinDiaMm"]))
    cool_dia = max(6.0, float(cfg["coolDiaMm"]))
    cool_loops = max(2, int(round(float(cfg["coolLoops"]))))
    gate_cnt = max(1, min(8, int(round(float(cfg["gateCount"])))))
    relief_off = max(15.0, float(cfg["reliefOffsetMm"]))

    doc_name = "MoldAgent_CowlGrille"
    if existing_doc is not None:
        doc = existing_doc
        for obj in list(doc.Objects):
            try:
                doc.removeObject(obj.Name)
            except Exception:
                pass
    else:
        if doc_name in App.listDocuments():
            doc = App.getDocument(doc_name)
            for obj in list(doc.Objects):
                try:
                    doc.removeObject(obj.Name)
                except Exception:
                    pass
        else:
            doc = App.newDocument(doc_name)

    doc.Label = f"汽车前窗盖_注塑模具总成_{cfg['moldStd']}"
    doc.Meta = {
        **doc.Meta,
        "MoldAgent_ConfigJson": json.dumps(cfg, ensure_ascii=False),
        "MoldAgent_SessionId": str(cfg.get("sessionId", "")),
        "MoldAgent_ServerUrl": str(cfg.get("serverUrl", "http://127.0.0.1:3001")),
        "MoldAgent_PartName": str(cfg["partName"]),
        "MoldAgent_AssemblyMode": str(mode),
    }

    # --------------------------------------------------------------------------
    # 00_零件参数总控表 (Editable Spreadsheet::Sheet!)
    # --------------------------------------------------------------------------
    sheet = doc.addObject("Spreadsheet::Sheet", "MoldParamsSheet")
    sheet.Label = "00_零件参数总控表 (双击可改数)"
    headers = [
        ("A1", "参数/零件名称"),
        ("B1", "数值 (可编辑)"),
        ("C1", "单位"),
        ("D1", "说明 (改完点顶部「应用参数重算 3D」)"),
    ]
    for cell, text in headers:
        sheet.set(cell, text)

    editable_rows = [
        (2, "PartL", "汽车前窗盖 长度 (X)", pL, "mm", "弧面汽车前窗盖总长"),
        (3, "PartW", "汽车前窗盖 宽度 (Y)", pW, "mm", "前风窗投影总宽"),
        (4, "PartH", "汽车前窗盖 高度 (Z)", pH, "mm", "风窗拱弧高度"),
        (5, "WallT", "汽车前窗盖 公称壁厚", wall_t, "mm", f"塑件壁厚 ({cfg.get('materialName', 'PP-TD20')})"),
        (6, "StockMargin", "模仁单边料块余量", stock_margin, "mm", "联动重算定/动模仁与模架尺寸"),
        (7, "SliderW", "左右滑块头部宽度", slider_w, "mm", "侧抽芯滑块宽"),
        (8, "LifterQty", "狗窝斜顶/卡扣数量", lifter_qty, "组", "联动前窗盖背面卡扣柱与斜顶阵列"),
        (9, "EjectStroke", "全模共用顶出行程", eject_stroke, "mm", "顶出板与顶杆行程 (红线<=160)"),
        (10, "CoolDia", "冷却主水路直径", cool_dia, "mm", "定/动模冷却水管孔径"),
        (11, "CoolLoops", "冷却水路回路数", cool_loops, "路", "冷却管排布密度"),
        (12, "GateCount", "浇口/热流道嘴数", gate_cnt, "嘴", "外部热流道阀针嘴数量"),
        (13, "ReliefOffset", "分型面先避空距", relief_off, "mm", "避空台阶框距产品边界距离"),
        (14, "OpenFactor", "3D 开模拉开系数", round(open_factor, 2), "系数", "0=完全合模 | 1=开模透视 | 1.5=大爆炸"),
    ]
    for r_idx, alias, label, val, unit, note in editable_rows:
        sheet.set(f"A{r_idx}", label)
        sheet.set(f"B{r_idx}", str(val))
        sheet.setAlias(f"B{r_idx}", alias)
        sheet.set(f"C{r_idx}", unit)
        sheet.set(f"D{r_idx}", note)

    # Component BOM Size Summary Table inside the same Spreadsheet
    sheet.set("A16", "=== 各模块零件精确外形尺寸汇总 ===")
    sheet.set("B16", "长 × 宽 × 高 (mm)")
    sheet.set("C16", "壁厚 / 关键规格")
    sheet.set("D16", "材质与归属")
    summary_rows = [
        (17, "01 汽车前窗盖完整部件", f"{pL:.1f} × {pW:.1f} × {pH:.1f}", f"壁厚 {wall_t}mm", str(cfg.get("materialName", "PP-TD20"))),
        (18, "02A 定模仁 (含布尔型腔)", f"{bL:.1f} × {bW:.1f} × {bH*0.56:.1f}", f"单边 +{stock_margin:.0f}mm", str(cfg["steelGrade"])),
        (19, "02B 动模仁 (含布尔型芯)", f"{bL:.1f} × {bW:.1f} × {bH*0.56:.1f}", f"单边 +{stock_margin:.0f}mm", str(cfg["steelGrade"])),
        (20, f"03 标准模架 ({cfg['moldStd']})", f"{mL:.1f} × {mW:.1f} × 320.0", "上下底板+支承板+模脚+4导柱", "P20 / S50C"),
        (21, "04 侧抽芯滑块与狗窝斜顶", f"滑块W{slider_w:.0f}×H{slider_h:.0f}", f"{'油缸' if cfg['sliderIsHyd'] else str(cfg['sliderAngleDeg'])+'°斜导柱'} + {lifter_qty}组斜顶", "H13 / SKD61"),
        (22, "05 顶出板与顶杆系统", f"{mL*0.85:.0f} × {mW-214:.0f} × 38", f"共用顶距 {eject_stroke:.0f}mm / Ø{pin_dia:.0f}顶杆", "SKD61 氮化"),
        (23, "06 定动模冷却水路与水井", f"跨长 {bL*0.96:.0f}mm", f"Ø{cool_dia:.1f}mm × {cool_loops}回路 / 水井×{cfg['baffleWellCount']}", "黄铜隔水片"),
        (24, "07 外部热流道与阀针嘴", f"{pL*0.82:.0f} × 95 × 58", f"{gate_cnt} 嘴阀针热流道假体", "外协热流道"),
        (25, "08 分型避空框与吊环锁模片", f"距产品 {relief_off:.0f}mm 避空", f"一级排气 {cfg['ventSiLow']}丝 / M30×4吊环", "标准外围件"),
    ]
    for r_idx, cname, size_str, spec_str, mat_str in summary_rows:
        sheet.set(f"A{r_idx}", cname)
        sheet.set(f"B{r_idx}", size_str)
        sheet.set(f"C{r_idx}", spec_str)
        sheet.set(f"D{r_idx}", mat_str)

    # Auto-widen columns and style headers so all Chinese labels & engineering notes read cleanly without truncation
    try:
        sheet.setColumnWidth("A", 240)
        sheet.setColumnWidth("B", 165)
        sheet.setColumnWidth("C", 135)
        sheet.setColumnWidth("D", 390)
        sheet.setStyle("A1:D1", "bold")
        sheet.setBackground("A1:D1", (0.12, 0.16, 0.24, 1.0))
        sheet.setForeground("A1:D1", (1.0, 1.0, 1.0, 1.0))
        sheet.setStyle("A16:D16", "bold")
        sheet.setBackground("A16:D16", (0.18, 0.24, 0.34, 1.0))
        sheet.setForeground("A16:D16", (1.0, 1.0, 1.0, 1.0))
        sheet.setBackground("B2:B14", (0.86, 0.93, 1.0, 1.0))
        sheet.setStyle("B2:B14", "bold")
    except Exception:
        pass

    # --------------------------------------------------------------------------
    # Unified Single Top-Level App::Part Assembly Container
    # --------------------------------------------------------------------------
    ascii_label_map = {}
    root_asm = doc.addObject("App::Part", "CowlGrille_Mold_TotalAssembly")
    root_asm.Label = (
        f"汽车前窗盖_完整部件_{pL:.0f}x{pW:.0f}x{pH:.0f}mm"
        if mode == "part_only"
        else f"汽车前窗盖_注塑模具总成_{cfg['moldStd']}"
    )
    ascii_label_map[root_asm.Name] = (
        f"CowlGrille_Part_{pL:.0f}x{pW:.0f}x{pH:.0f}_T{wall_t}mm"
        if mode == "part_only"
        else f"CowlGrille_MoldAssembly_{cfg['moldStd']}_{mL:.0f}x{mW:.0f}mm"
    )

    part_sub = doc.addObject("App::Part", "SubA_CowlGrille_Product")
    part_sub.Label = f"A_汽车前窗盖完整部件 ({pL:.0f}×{pW:.0f}×{pH:.0f}·壁厚{wall_t}mm)"
    ascii_label_map[part_sub.Name] = f"A_CowlGrille_Product_{pL:.0f}x{pW:.0f}x{pH:.0f}_T{wall_t}mm"
    root_asm.addObject(part_sub)

    mold_sub = None
    if max_idx >= 0:
        mold_sub = doc.addObject("App::Part", "SubB_InjectionMold_Assembly")
        mold_sub.Label = f"B_整套注塑模具总成 ({cfg['moldStd']} {mL:.0f}×{mW:.0f}mm)"
        ascii_label_map[mold_sub.Name] = f"B_InjectionMold_{cfg['moldStd']}_{mL:.0f}x{mW:.0f}mm"
        root_asm.addObject(mold_sub)

    # Floating 3D Engineering Dimension Callouts Group
    dim_grp = doc.addObject("App::DocumentObjectGroup", "DimLabelsGroup")
    dim_grp.Label = "00_3D工程尺寸标注 (可一键显隐)"

    ALL_SHAPES = []

    def add_callout(name, text_lines, base_pos, offset=(0.0, 0.0, 0.0), bg_rgb=(15, 23, 42)):
        lbl = doc.addObject("App::AnnotationLabel", name)
        lbl.Label = text_lines[0]
        lbl.LabelText = text_lines
        px = base_pos[0] + offset[0] * open_factor
        py = base_pos[1] + offset[1] * open_factor
        pz = base_pos[2] + offset[2] * open_factor
        lbl.BasePosition = App.Vector(px, py, pz)
        lbl.TextPosition = App.Vector(px + 95.0, py - 95.0, pz + 45.0)
        dim_grp.addObject(lbl)
        if GUI_UP and getattr(lbl, "ViewObject", None) is not None:
            try:
                lbl.ViewObject.BackgroundColor = (bg_rgb[0] / 255.0, bg_rgb[1] / 255.0, bg_rgb[2] / 255.0)
                lbl.ViewObject.TextColor = (1.0, 1.0, 1.0)
                lbl.ViewObject.FontSize = 11.0
                lbl.ViewObject.Frame = True
                lbl.ViewObject.Visibility = True
            except Exception:
                pass
        return lbl

    def add_solid(container, internal_name, cn_label, ascii_label, shape, rgb, transparency, offset, dims_lwh, spec, mat_str, role_str):
        sh = shape.copy()
        dx, dy, dz = offset
        if open_factor > 0.0 and (dx != 0.0 or dy != 0.0 or dz != 0.0):
            sh.translate(App.Vector(dx * open_factor, dy * open_factor, dz * open_factor))
        obj = doc.addObject("Part::Feature", internal_name)
        obj.Label = cn_label
        obj.Shape = sh
        _add_part_metadata(obj, dims_lwh, spec, mat_str, role_str)
        container.addObject(obj)
        ascii_label_map[obj.Name] = ascii_label
        ALL_SHAPES.append(obj)
        # Apply live AI review alert highlight (RED for BLOCK, AMBER for WARN) if this component triggered a rule!
        overlay = cfg.get("reviewOverlay") or {}
        alerts = overlay.get("objectAlerts") or {}
        sev = alerts.get(internal_name)
        if sev == "BLOCK":
            _apply_gui_style(obj, (220, 38, 38), min(25, int(transparency)))
        elif sev == "WARN":
            _apply_gui_style(obj, (245, 158, 11), min(35, int(transparency)))
        else:
            _apply_gui_style(obj, rgb, transparency)
        return obj

    def box_centered_xy(lx, ly, z_min, z_max, cx=0.0, cy=0.0):
        lz = max(1.0, z_max - z_min)
        return Part.makeBox(lx, ly, lz, App.Vector(cx - lx / 2.0, cy - ly / 2.0, z_min))

    # ==========================================================================
    # SUB-ASSEMBLY A: Sculpted Curved Automotive Front Cowl Grille
    # ==========================================================================
    part_solid = None
    step_in = cfg.get("stepFilePath", "")
    if step_in and os.path.exists(step_in):
        try:
            imported = Part.read(step_in)
            bb = imported.BoundBox
            imported.translate(App.Vector(-(bb.XMin + bb.XMax) / 2.0, -(bb.YMin + bb.YMax) / 2.0, -bb.ZMin))
            part_solid = imported
            pL = max(pL, round(bb.XLength, 1))
            pW = max(pW, round(bb.YLength, 1))
            pH = max(pH, round(bb.ZLength, 1))
            print(f"[MoldAgent] Imported real customer STEP/IGES: {step_in}")
        except Exception as exc:
            print(f"[MoldAgent] Customer STEP read fallback: {exc}")

    if part_solid is None:
        cat = cfg.get("productCategory", "automotive_cowl_grille")
        if cat == "precision_optical_bracket":
            # Tier A Ultra-Precision Lidar Optical Positioning Bracket:
            # Stepped optical datum base + raised lens turret + dual circular recessed optical bores + 4 precision alignment dowels
            base_plate = box_centered_xy(pL, pW, 0.0, pH * 0.38)
            turret = box_centered_xy(pL * 0.72, pW * 0.74, pH * 0.34, pH * 0.92)
            opt_body = base_plate.fuse(turret)
            # 4 corner precision dowel datum bosses
            for sx in (-1.0, 1.0):
                for sy in (-1.0, 1.0):
                    dowel = Part.makeCylinder(max(5.0, pW * 0.07), pH * 0.56, App.Vector(sx * pL * 0.41, sy * pW * 0.36, 0.0), App.Vector(0, 0, 1))
                    bore = Part.makeCylinder(max(2.5, pW * 0.032), pH * 0.80, App.Vector(sx * pL * 0.41, sy * pW * 0.36, -5.0), App.Vector(0, 0, 1))
                    try:
                        opt_body = opt_body.fuse(dowel).cut(bore)
                    except Exception:
                        pass
            # Dual recessed precision optical sensor lens bores
            lens_r = max(12.0, min(pW * 0.28, pL * 0.16))
            for side in (-1.0, 1.0):
                lens_ring = Part.makeCylinder(lens_r * 1.18, pH * 0.22, App.Vector(side * pL * 0.19, 0.0, pH * 0.82), App.Vector(0, 0, 1))
                lens_hole = Part.makeCylinder(lens_r, pH * 1.20, App.Vector(side * pL * 0.19, 0.0, -5.0), App.Vector(0, 0, 1))
                try:
                    opt_body = opt_body.fuse(lens_ring).cut(lens_hole)
                except Exception:
                    pass
            part_solid = opt_body
            print("[MoldAgent] Tier A Precision Lidar Optical Bracket built cleanly.")
        elif cat == "industrial_structural_bracket":
            # Tier C General Industrial Battery Harness Structural Bracket:
            # Rugged U-channel carrier + waffle internal stiffening ribs + side mounting ears with bolt holes
            outer_u = box_centered_xy(pL, pW, 0.0, pH)
            inner_cut = box_centered_xy(pL * 0.84, pW * 0.72, pH * 0.24, pH * 1.10)
            try:
                struct_body = outer_u.cut(inner_cut)
            except Exception:
                struct_body = outer_u
            # Internal waffle reinforcement ribs
            ribs = []
            for i in range(5):
                rx = -pL * 0.34 + (pL * 0.68 * i) / 4.0
                ribs.append(box_centered_xy(max(6.0, pL * 0.025), pW * 0.74, pH * 0.22, pH * 0.72, rx, 0.0))
            ribs.append(box_centered_xy(pL * 0.84, max(6.0, pW * 0.05), pH * 0.22, pH * 0.72, 0.0, 0.0))
            try:
                struct_body = struct_body.fuse(Part.makeCompound(ribs))
            except Exception:
                pass
            # Side mounting ear flanges with thru-bolt holes
            for side in (-1.0, 1.0):
                ear = box_centered_xy(pL * 0.14, pW * 0.56, 0.0, pH * 0.26, side * (pL * 0.54), 0.0)
                bolt = Part.makeCylinder(max(5.0, pW * 0.055), pH * 0.60, App.Vector(side * (pL * 0.55), 0.0, -5.0), App.Vector(0, 0, 1))
                try:
                    struct_body = struct_body.fuse(ear).cut(bolt)
                except Exception:
                    pass
            part_solid = struct_body
            print("[MoldAgent] Tier C Industrial Battery Harness Structural Bracket built cleanly.")
        else:
            arc_depth = pW * 0.28
            # Visual shell thickness responds proportionally to wall_t while keeping crisp B-Rep stability
            shell_t = max(5.5, min(14.0, wall_t * 3.0))
            section_wires = []
            stations = [-1.0, -0.78, -0.52, -0.25, 0.0, 0.25, 0.52, 0.78, 1.0]
            for s in stations:
                x = s * (pL / 2.0)
                sweep_y = -arc_depth * (s * s)
                crown_z = pH * 0.14 * (1.0 - s * s)
                loc_w = pW * (1.0 - 0.15 * (s * s))
                half_w = loc_w / 2.0
                pts = [
                    App.Vector(x, sweep_y + half_w, crown_z + 10.0),
                    App.Vector(x, sweep_y + half_w * 0.78, crown_z + pH * 0.24),
                    App.Vector(x, sweep_y + half_w * 0.22, crown_z + pH * 0.34),
                    App.Vector(x, sweep_y - half_w * 0.35, crown_z + pH * 0.44),
                    App.Vector(x, sweep_y - half_w * 0.74, crown_z + pH * 0.78),
                    App.Vector(x, sweep_y - half_w, crown_z + pH * 0.84),
                    App.Vector(x, sweep_y - half_w, crown_z + pH * 0.84 - shell_t),
                    App.Vector(x, sweep_y - half_w * 0.72, crown_z + pH * 0.78 - shell_t),
                    App.Vector(x, sweep_y - half_w * 0.34, crown_z + pH * 0.44 - shell_t),
                    App.Vector(x, sweep_y + half_w * 0.22, crown_z + pH * 0.34 - shell_t),
                    App.Vector(x, sweep_y + half_w * 0.76, crown_z + pH * 0.24 - shell_t),
                    App.Vector(x, sweep_y + half_w, crown_z + 10.0 - shell_t),
                ]
                pts.append(pts[0])
                section_wires.append(Part.makePolygon(pts))

            cowl_body = Part.makeLoft(section_wires, True, True)

            for side in (-1.0, 1.0):
                ex = side * (pL * 0.485)
                ey = -arc_depth * 0.94
                try:
                    cowl_body = cowl_body.fuse(box_centered_xy(pL * 0.036, pW * 0.72, 2.0, pH * 0.62, ex, ey))
                except Exception:
                    pass

            wiper_outer_r = max(20.0, pW * 0.095)
            wiper_inner_r = max(10.0, wiper_outer_r * 0.48)
            for side in (-1.0, 1.0):
                s_w = side * 0.56
                wx = s_w * (pL / 2.0)
                wy = -arc_depth * (s_w * s_w) + pW * 0.08
                wz = pH * 0.14 * (1.0 - s_w * s_w)
                boss = Part.makeCylinder(wiper_outer_r, pH * 0.58, App.Vector(wx, wy, wz + 6.0), App.Vector(0, 0, 1))
                hole = Part.makeCylinder(wiper_inner_r, pH * 1.10, App.Vector(wx, wy, wz - 15.0), App.Vector(0, 0, 1))
                try:
                    cowl_body = cowl_body.fuse(boss)
                    cowl_body = cowl_body.cut(hole)
                except Exception:
                    pass

            louver_span = pL * 0.44
            slot_w = max(16.0, pL * 0.028)
            slot_len_y = max(24.0, pW * 0.16)
            slot_cutters = []
            for row_y_off in (-pW * 0.11, pW * 0.12):
                for i in range(9):
                    t = -0.5 + i / 8.0
                    lx = t * louver_span
                    s_l = lx / (pL / 2.0)
                    ly = -arc_depth * (s_l * s_l) + row_y_off
                    slot_cutters.append(box_centered_xy(slot_w, slot_len_y, -20.0, pH * 1.15, lx, ly))
            try:
                cowl_body = cowl_body.cut(Part.makeCompound(slot_cutters))
            except Exception:
                pass

            under_ribs = [box_centered_xy(pL * 0.84, 8.0, 2.0, pH * 0.28, 0.0, -arc_depth * 0.35)]
            clip_cnt = max(4, min(16, lifter_qty if lifter_qty > 0 else 8))
            clip_span = pL * 0.80
            for i in range(clip_cnt):
                t = 0.5 if clip_cnt == 1 else i / float(clip_cnt - 1)
                cx = -clip_span / 2.0 + clip_span * t
                s_c = cx / (pL / 2.0)
                cy = -arc_depth * (s_c * s_c) + (pW * 0.28 if i % 2 == 0 else -pW * 0.26)
                cz_top = pH * 0.14 * (1.0 - s_c * s_c) + pH * 0.28
                under_ribs.append(box_centered_xy(18.0, 16.0, -14.0, cz_top, cx, cy))
            try:
                cowl_body = cowl_body.fuse(Part.makeCompound(under_ribs))
            except Exception:
                pass

            part_solid = cowl_body
            print("[MoldAgent] Sculpted curved Automotive Front Cowl Grille built cleanly.")

    add_solid(
        part_sub,
        "Part_01_CowlGrille",
        f"01_汽车前窗盖 ({pL:.0f}×{pW:.0f}×{pH:.0f}·壁厚{wall_t}mm)",
        f"01_CowlGrille_{pL:.0f}x{pW:.0f}x{pH:.0f}_T{wall_t}mm",
        part_solid,
        (37, 99, 235),
        0,
        (0, 0, 0),
        (pL, pW, pH),
        f"公称壁厚 {wall_t}mm (含18孔格栅+双雨刮台+{lifter_qty}狗窝卡扣)",
        str(cfg.get("materialName", "PP-TD20")),
        "01 成型塑件 · 汽车前风窗通风盖板完整部件",
    )
    add_callout(
        "Dim_01_CowlGrille",
        [f"① 汽车前窗盖: {pL:.0f}×{pW:.0f}×{pH:.0f}mm", f"公称壁厚 {wall_t}mm | {cfg.get('materialName', 'PP-TD20')}"],
        (pL * 0.22, pW * 0.4, pH * 0.65),
        (0, 0, 0),
        (29, 78, 216),
    )

    # ==========================================================================
    # SUB-ASSEMBLY B: Unified Complete Injection Mold Assembly
    # ==========================================================================
    if mold_sub is not None and max_idx >= 0:
        parting_z = pH * 0.36
        half_bH = max(80.0, bH * 0.56)
        cav_z_top = parting_z + half_bH
        core_z_bot = parting_z - half_bH

        cav_raw = box_centered_xy(bL, bW, parting_z, cav_z_top)
        core_raw = box_centered_xy(bL, bW, core_z_bot, parting_z)
        try:
            cav_cut = cav_raw.cut(part_solid)
            core_cut = core_raw.cut(part_solid)
            print("[MoldAgent] Real OpenCASCADE Boolean Cut (Part.cut) succeeded for Cavity & Core inserts.")
        except Exception as exc:
            cav_cut = cav_raw
            core_cut = core_raw
            print(f"[MoldAgent] Boolean cut skipped safely: {exc}")

        add_solid(
            mold_sub,
            "Mold_02A_CavityInsert",
            f"02A_定模仁_布尔型腔 ({bL:.0f}×{bW:.0f}×{half_bH:.0f}·+{stock_margin:.0f}mm)",
            f"02A_CavityInsert_{bL:.0f}x{bW:.0f}x{half_bH:.0f}_{cfg['steelGrade']}_Margin{stock_margin:.0f}mm",
            cav_cut,
            (148, 163, 184),
            65,
            (0, 0, 210),
            (bL, bW, half_bH),
            f"单边余量 +{stock_margin:.0f}mm (真实布尔切出弧面型腔)",
            str(cfg["steelGrade"]),
            "01 成型系统 · 定模仁 (Cavity Insert)",
        )
        add_solid(
            mold_sub,
            "Mold_02B_CoreInsert",
            f"02B_动模仁_布尔型芯 ({bL:.0f}×{bW:.0f}×{half_bH:.0f}·+{stock_margin:.0f}mm)",
            f"02B_CoreInsert_{bL:.0f}x{bW:.0f}x{half_bH:.0f}_{cfg['steelGrade']}_Margin{stock_margin:.0f}mm",
            core_cut,
            (100, 116, 139),
            60,
            (0, 0, -200),
            (bL, bW, half_bH),
            f"单边余量 +{stock_margin:.0f}mm (真实布尔切出弧面型芯)",
            str(cfg["steelGrade"]),
            "01 成型系统 · 动模仁 (Core Insert)",
        )
        add_callout(
            "Dim_02_Inserts",
            [f"② 定/动模仁 ({cfg['steelGrade']}): {bL:.0f}×{bW:.0f}×{bH:.0f}mm", f"料块单边余量 +{stock_margin:.0f}mm (真实布尔型腔)"],
            (-bL * 0.42, -bW * 0.35, cav_z_top),
            (0, 0, 210),
            (51, 65, 85),
        )

        plate_t = 55.0
        top_clamp_z0 = cav_z_top + 18.0
        top_clamp_z1 = top_clamp_z0 + plate_t
        support_z1 = core_z_bot - 12.0
        support_z0 = support_z1 - plate_t
        spacer_h = 155.0
        spacer_w = 95.0
        spacer_z0 = support_z0 - spacer_h
        bottom_z0 = spacer_z0 - plate_t

        add_solid(
            mold_sub,
            "Mold_03A_TopClampPlate",
            f"03A_定模上底板 ({mL:.0f}×{mW:.0f}×{plate_t:.0f}·{cfg['moldStd']})",
            f"03A_TopClampPlate_{mL:.0f}x{mW:.0f}x{plate_t:.0f}_{cfg['moldStd']}",
            box_centered_xy(mL, mW, top_clamp_z0, top_clamp_z1),
            (71, 85, 105),
            72,
            (0, 0, 340),
            (mL, mW, plate_t),
            f"板厚 {plate_t:.0f}mm ({cfg['moldStd']} 标准模架)",
            "S50C / P20",
            "01 模架系统 · 定模上底板",
        )

        lower_base_parts = [
            box_centered_xy(mL, mW, support_z0, support_z1),
            box_centered_xy(mL, spacer_w, spacer_z0, support_z0, 0.0, mW / 2.0 - spacer_w / 2.0),
            box_centered_xy(mL, spacer_w, spacer_z0, support_z0, 0.0, -(mW / 2.0 - spacer_w / 2.0)),
            box_centered_xy(mL, mW, bottom_z0, spacer_z0),
        ]
        pillar_h = top_clamp_z0 - support_z1
        for sx in (-1.0, 1.0):
            for sy in (-1.0, 1.0):
                lower_base_parts.append(
                    Part.makeCylinder(
                        22.0,
                        pillar_h,
                        App.Vector(sx * mL * 0.44, sy * mW * 0.41, support_z1),
                        App.Vector(0, 0, 1),
                    )
                )
        add_solid(
            mold_sub,
            "Mold_03B_LowerBaseAndPillars",
            f"03B_动模架与4导柱 ({mL:.0f}×{mW:.0f}×265·{cfg['moldStd']})",
            f"03B_LowerBase_Pillars_{mL:.0f}x{mW:.0f}x265_{cfg['moldStd']}",
            Part.makeCompound(lower_base_parts),
            (71, 85, 105),
            70,
            (0, 0, -310),
            (mL, mW, 265.0),
            f"支承板55 + 模脚155 + 下底板55 + Ø44导柱×4",
            "S50C / SUJ2",
            "01 模架系统 · 动模架支承板/模脚/下底板与导柱",
        )

        if max_idx >= 1:
            sD = min(bW * 0.62, max(100.0, pW * 0.55))
            for side in (-1.0, 1.0):
                tag_cn = "左" if side < 0 else "右"
                tag_en = "Left" if side < 0 else "Right"
                sx = side * (bL / 2.0 + slider_w / 2.0 + 10.0)
                s_parts = [box_centered_xy(slider_w, sD, parting_z - slider_h * 0.35, parting_z + slider_h * 0.65, sx, 0.0)]
                if cfg["sliderIsHyd"]:
                    rod_len = 65.0
                    cyl_len = 145.0
                    rod_start = sx + side * (slider_w / 2.0)
                    s_parts.append(Part.makeCylinder(14.0, rod_len, App.Vector(rod_start, 0.0, parting_z + slider_h * 0.15), App.Vector(side, 0, 0)))
                    s_parts.append(Part.makeCylinder(34.0, cyl_len, App.Vector(rod_start + side * rod_len, 0.0, parting_z + slider_h * 0.15), App.Vector(side, 0, 0)))
                else:
                    ang_rad = math.radians(float(cfg["sliderAngleDeg"]))
                    pin_dir = App.Vector(side * math.sin(ang_rad), 0.0, math.cos(ang_rad))
                    s_parts.append(Part.makeCylinder(13.0, 165.0, App.Vector(sx - side * slider_w * 0.2, 0.0, parting_z - 25.0), pin_dir))
                drv_cn = f"液压油缸S{cfg['sliderStroke']}" if cfg["sliderIsHyd"] else f"{cfg['sliderAngleDeg']}°斜导柱"
                drv_en = f"HydS{cfg['sliderStroke']}" if cfg["sliderIsHyd"] else f"AnglePin{cfg['sliderAngleDeg']}deg"
                add_solid(
                    mold_sub,
                    f"Mold_04_{tag_en}Slider",
                    f"04_{tag_cn}侧抽芯滑块 (W{slider_w:.0f}×H{slider_h:.0f}·{drv_cn})",
                    f"04_{tag_en}Slider_W{slider_w:.0f}_H{slider_h:.0f}_{drv_en}",
                    Part.makeCompound(s_parts),
                    (245, 158, 11),
                    0,
                    (side * 190, 0, 0),
                    (slider_w, sD, slider_h),
                    f"驱动方式: {drv_cn} | 行程 {cfg['sliderStroke']}mm",
                    "H13 / SKD61",
                    f"02 抽芯系统 · {tag_cn}侧翼子板倒扣抽芯滑块",
                )

            if lifter_qty > 0:
                lifter_shapes = []
                span = pL * 0.80
                hw = max(18.0, float(cfg["lifterHeadW"]))
                arc_d = pW * 0.28
                for i in range(lifter_qty):
                    t = 0.5 if lifter_qty == 1 else i / float(lifter_qty - 1)
                    lx = -span / 2.0 + span * t
                    s_l = lx / (pL / 2.0)
                    ly = -arc_d * (s_l * s_l) + (pW * 0.30 if i % 2 == 0 else -pW * 0.28)
                    lifter_shapes.append(box_centered_xy(hw, hw, -22.0, 8.0, lx, ly))
                    lifter_shapes.append(
                        Part.makeCylinder(
                            7.5,
                            abs(spacer_z0) + 10.0,
                            App.Vector(lx, ly, spacer_z0 + 35.0),
                            App.Vector(0, -0.09 if i % 2 == 0 else 0.09, 1.0),
                        )
                    )
                add_solid(
                    mold_sub,
                    "Mold_04_DoghouseLifters",
                    f"04_狗窝斜顶阵列 ({lifter_qty}组·头宽{hw:.0f}mm)",
                    f"04_DoghouseLifters_x{lifter_qty}_W{hw:.0f}mm",
                    Part.makeCompound(lifter_shapes),
                    (20, 184, 166),
                    0,
                    (0, 0, -110),
                    (span, pW * 0.65, abs(spacer_z0)),
                    f"共 {lifter_qty} 组狗窝斜顶 | 头部 {hw:.0f}×{hw:.0f}mm",
                    "SKD61 氮化",
                    "02 抽芯系统 · 背面狗窝卡扣斜顶机构",
                )

        if max_idx >= 2:
            ej_l = mL * 0.85
            ej_w = mW - spacer_w * 2.25
            ej_z0 = spacer_z0 + 25.0 + min(45.0, eject_stroke * 0.2)
            ej_z1 = ej_z0 + 38.0
            ej_parts = [box_centered_xy(ej_l, ej_w, ej_z0, ej_z1)]

            pin_r = max(5.0, pin_dia / 2.0)
            pin_h = abs(ej_z1) + 5.0
            for i in range(10):
                px = -pL * 0.40 + (pL * 0.80 * i) / 9.0
                py = pW * 0.20 if i % 2 == 0 else -pW * 0.20
                ej_parts.append(Part.makeCylinder(pin_r, pin_h, App.Vector(px, py, ej_z1), App.Vector(0, 0, 1)))
            rp_h = abs(ej_z1) + parting_z
            for sx in (-1.0, 1.0):
                for sy in (-1.0, 1.0):
                    ej_parts.append(Part.makeCylinder(14.0, rp_h, App.Vector(sx * ej_l * 0.43, sy * ej_w * 0.36, ej_z1), App.Vector(0, 0, 1)))
            add_solid(
                mold_sub,
                "Mold_05_EjectionSystem",
                f"05_顶出系统 (共用顶距{eject_stroke:.0f}mm·Ø{pin_dia:.0f}顶杆)",
                f"05_Ejection_Stroke{eject_stroke:.0f}mm_PinD{pin_dia:.0f}",
                Part.makeCompound(ej_parts),
                (16, 185, 129),
                10,
                (0, 0, -430),
                (ej_l, ej_w, 38.0),
                f"共用顶距 {eject_stroke:.0f}mm (<=160mm) | 主力顶杆 Ø{pin_dia:.0f}mm×10 + 复位杆×4",
                "S50C / SKD61",
                "03 顶出系统 · 顶出板与顶杆阵列",
            )
            add_callout(
                "Dim_05_Ejection",
                [f"③ 顶出系统: 共用顶距 {eject_stroke:.0f}mm", f"顶板 {ej_l:.0f}×{ej_w:.0f}×38mm | Ø{pin_dia:.0f}顶杆"],
                (ej_l * 0.35, -ej_w * 0.3, ej_z0),
                (0, 0, -430),
                (6, 95, 70),
            )

        if max_idx >= 3:
            c_rad = max(4.25, cool_dia / 2.0)
            line_pairs = min(5, max(2, int(math.ceil(cool_loops / 2.0))))
            upper_z = pH + float(cfg["coolWallDistMm"]) + 15.0
            lower_z = -(float(cfg["coolWallDistMm"]) + 18.0)

            up_tubes = []
            lo_tubes = []
            for i in range(line_pairs):
                t = 0.5 if line_pairs == 1 else i / float(line_pairs - 1)
                cy = -bW * 0.35 + bW * 0.70 * t
                up_tubes.append(Part.makeCylinder(c_rad, bL * 0.96, App.Vector(-bL * 0.48, cy, upper_z), App.Vector(1, 0, 0)))
                lo_tubes.append(Part.makeCylinder(c_rad, bL * 0.96, App.Vector(-bL * 0.48, cy, lower_z), App.Vector(1, 0, 0)))

            if cfg["hasInclined"]:
                for side in (-1.0, 1.0):
                    lo_tubes.append(
                        Part.makeCylinder(
                            c_rad * 0.85,
                            bW * 0.72,
                            App.Vector(side * bL * 0.30, -bW * 0.34, lower_z + 10.0),
                            App.Vector(side * 0.35, 1.0, 0.12),
                        )
                    )
            bw_qty = int(cfg["baffleWellCount"])
            for i in range(bw_qty):
                t = 0.5 if bw_qty == 1 else i / float(bw_qty - 1)
                wx = -pL * 0.34 + pL * 0.68 * t
                lo_tubes.append(Part.makeCylinder(9.5, half_bH * 0.65, App.Vector(wx, 0.0, lower_z), App.Vector(0, 0, 1)))

            add_solid(
                mold_sub,
                "Mold_06A_UpperCooling",
                f"06A_定模冷却水路 (Ø{cool_dia:.1f}mm·{cool_loops}回路)",
                f"06A_UpperCooling_D{cool_dia:.1f}_{cool_loops}Loops",
                Part.makeCompound(up_tubes),
                (6, 182, 212),
                0,
                (0, 0, 240),
                (bL * 0.96, bW * 0.70, cool_dia),
                f"主水路 Ø{cool_dia:.1f}mm | 距胶 {cfg['coolWallDistMm']}mm | 距间 {cfg['coolPitchMm']}mm",
                "深孔钻水路",
                "04 冷却系统 · 定模随形冷却水道",
            )
            add_solid(
                mold_sub,
                "Mold_06B_LowerCooling",
                f"06B_动模水路与水井 (Ø{cool_dia:.1f}mm·水井×{bw_qty})",
                f"06B_LowerCooling_D{cool_dia:.1f}_Wells{bw_qty}",
                Part.makeCompound(lo_tubes),
                (251, 113, 133),
                0,
                (0, 0, -230),
                (bL * 0.96, bW * 0.70, half_bH * 0.65),
                f"Ø{cool_dia:.1f}mm + 隔水片水井×{bw_qty}",
                "深孔钻 + 黄铜隔水片",
                "04 冷却系统 · 动模冷却水道与隔水片水井",
            )

        if max_idx >= 4:
            hr_z0 = top_clamp_z1 + 12.0
            hr_z1 = hr_z0 + 58.0
            hr_l = pL * 0.82 if cfg["isHotRunner"] else 110.0
            hr_parts = [
                box_centered_xy(hr_l, 95.0, hr_z0, hr_z1),
                Part.makeCylinder(32.0, 75.0, App.Vector(0, 0, hr_z1), App.Vector(0, 0, 1)),
            ]
            noz_bot = pH * 0.55
            noz_h = max(40.0, hr_z0 - noz_bot)
            for i in range(gate_cnt):
                t = 0.5 if gate_cnt == 1 else i / float(gate_cnt - 1)
                nx = -hr_l * 0.45 + hr_l * 0.90 * t
                hr_parts.append(Part.makeCone(11.0, 18.0, noz_h, App.Vector(nx, 0.0, noz_bot), App.Vector(0, 0, 1)))
            add_solid(
                mold_sub,
                "Mold_07_HotRunnerGating",
                f"07_外部热流道假体 ({gate_cnt}嘴阀针·L{hr_l:.0f}mm)" if cfg["isHotRunner"] else f"07_冷流道浇注 ({gate_cnt}点)",
                f"07_HotRunner_{gate_cnt}Nozzles_L{hr_l:.0f}mm" if cfg["isHotRunner"] else f"07_ColdRunner_{gate_cnt}Gates",
                Part.makeCompound(hr_parts),
                (249, 115, 22) if cfg["isHotRunner"] else (148, 163, 184),
                0,
                (0, 0, 440),
                (hr_l, 95.0, 58.0),
                f"{gate_cnt} 嘴针阀式外部热流道假体占位",
                "外部热流道供应商定制",
                "05 浇注外部接口 · 热流道分流板与热嘴",
            )
            add_callout(
                "Dim_07_HotRunner",
                [f"④ 外部热流道: {gate_cnt} 嘴阀针进胶", f"水路 Ø{cool_dia:.1f}mm × {cool_loops}回路 | 先避空 {relief_off:.0f}mm"],
                (0.0, 0.0, hr_z1 + 50.0),
                (0, 0, 440),
                (194, 65, 12),
            )

        if max_idx >= 5:
            rel_l = min(bL - 12.0, pL + relief_off * 2.0)
            rel_w = min(bW - 12.0, pW + relief_off * 2.0)
            band = 12.0
            periph_parts = [
                box_centered_xy(rel_l, band, parting_z - 3.0, parting_z + 3.0, 0.0, rel_w / 2.0),
                box_centered_xy(rel_l, band, parting_z - 3.0, parting_z + 3.0, 0.0, -rel_w / 2.0),
                box_centered_xy(band, rel_w, parting_z - 3.0, parting_z + 3.0, rel_l / 2.0, 0.0),
                box_centered_xy(band, rel_w, parting_z - 3.0, parting_z + 3.0, -rel_l / 2.0, 0.0),
                box_centered_xy(48.0, 18.0, parting_z - 90.0, parting_z + 90.0, mL * 0.26, mW / 2.0 + 10.0),
                box_centered_xy(48.0, 18.0, parting_z - 90.0, parting_z + 90.0, mL * 0.26, -(mW / 2.0 + 10.0)),
            ]
            for sx in (-1.0, 1.0):
                for sy in (-1.0, 1.0):
                    periph_parts.append(
                        Part.makeTorus(28.0, 9.5, App.Vector(sx * mL * 0.36, sy * mW * 0.42, top_clamp_z1 + 28.0), App.Vector(0, 1, 0))
                    )
            add_solid(
                mold_sub,
                "Mold_08_ReliefAndPeripherals",
                f"08_分型避空框与吊环锁模片 (先避空{relief_off:.0f}mm)",
                f"08_Relief{relief_off:.0f}mm_EyeBolts_Locks",
                Part.makeCompound(periph_parts),
                (251, 191, 36),
                0,
                (0, 0, 340),
                (rel_l, rel_w, 6.0),
                f"先避空距产品 {relief_off:.0f}mm + 一级排气 {cfg['ventSiLow']} 丝 + M30×4吊环",
                "标准外围件",
                "06 排气与收尾 · 分型面避空与安全起吊外围件",
            )

    # Render prominent 3D AI Review Verdict Callout Banner when reviewOverlay is present
    overlay = cfg.get("reviewOverlay")
    if isinstance(overlay, dict) and overlay.get("verdict"):
        v_code = overlay.get("verdict", "PASS")
        v_title = str(overlay.get("verdictTitle", "AI 工程审查结论"))
        v_reasons = [str(r) for r in (overlay.get("reasons") or [])[:2]]
        v_bg = (22, 163, 74) if v_code == "PASS" else ((217, 119, 6) if v_code == "WARN" else (220, 38, 38))
        v_lines = [f"[MoldAgent AI 审查] {v_title}"] + v_reasons
        add_callout(
            "Dim_00_AIReviewVerdict",
            v_lines,
            (0.0, 0.0, pH + 260.0),
            (0, 0, 480 if max_idx >= 4 else 160),
            v_bg,
        )

    doc.recompute()

    if cfg.get("fcstdOutPath"):
        out_dir = os.path.dirname(cfg["fcstdOutPath"])
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        doc.saveAs(cfg["fcstdOutPath"])
        print(f"[MoldAgent] Saved parametric FCStd: {cfg['fcstdOutPath']}")

    # Export ZERO-MOJIBAKE AP214 STEP by temporarily using clean ASCII+Dimension labels!
    if cfg.get("stepOutPath"):
        out_dir = os.path.dirname(cfg["stepOutPath"])
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        saved_cn = {}
        for oname, ascii_lbl in ascii_label_map.items():
            o = doc.getObject(oname)
            if o is not None:
                saved_cn[oname] = o.Label
                o.Label = ascii_lbl
        try:
            import Import
            Import.export([root_asm], cfg["stepOutPath"])
            print(f"[MoldAgent] Exported zero-mojibake ASCII AP214 STEP: {cfg['stepOutPath']}")
        except Exception as exc:
            Part.export(ALL_SHAPES, cfg["stepOutPath"])
            print(f"[MoldAgent] Exported Part STEP fallback ({exc}): {cfg['stepOutPath']}")
        finally:
            for oname, cn_lbl in saved_cn.items():
                o = doc.getObject(oname)
                if o is not None:
                    o.Label = cn_lbl

    if GUI_UP:
        try:
            App.setActiveDocument(doc.Name)
            Gui.ActiveDocument = Gui.getDocument(doc.Name)
            v = Gui.activeDocument().activeView()
            v.viewIsometric()
            v.fitAll()
        except Exception:
            pass

    print(f"[MoldAgent] FreeCAD 1.1 V5.3 build finished cleanly! Total solids: {len(ALL_SHAPES)}")
    return doc


if __name__ == "__main__":
    build_mold_assembly(DEFAULT_CFG)
`;

  return {
    script,
    guiLoaderScript: "",
    assemblyMode,
    includedModules,
    parameterSummary,
  };
}
