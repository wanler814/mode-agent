import { NODE_ORDER, type NodeId, type WorkflowSession } from "@mold-agent/shared";

export interface CatiaMacroOptions {
  /** "all" builds all 8 modules using current/default params; "stage" builds strictly up to maxNodeId */
  scope: "stage" | "all";
  maxNodeId?: NodeId;
  /** Optional local .stp/.igs/.CATPart file path to import as 01_Part instead of parametric proxy solid */
  stepFilePath?: string;
  /** Optional output folder where MoldAssembly.CATProduct will be saved */
  outputDir?: string;
  /** True for standalone .catvbs run via cscript.exe (adds GetObject/CreateObject bootstrap); false for CATIA internal .CATScript */
  standaloneVbs?: boolean;
}

function vbsEsc(s: string): string {
  return s.replace(/"/g, '""').replace(/\r?\n/g, " ");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Generates an executable CATIA V5 Automation Script (.CATScript / .catvbs) that creates a
 * full 8-module color-coded, semi-transparent 3D Mold Assembly (CATProduct) directly driven
 * by MoldAgent Studio's live deterministic engineering deliverables + Knowledgeware Parameters!
 */
export function generateCatiaV5AssemblyScript(
  session: WorkflowSession,
  opts: CatiaMacroOptions
): { script: string; includedModules: string[]; parameterSummary: Record<string, string | number> } {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const maxIdx =
    opts.scope === "all"
      ? 5
      : Math.max(
          0,
          NODE_ORDER.indexOf(opts.maxNodeId ?? "node1")
        );

  const partName = n1?.partName ?? session.partSpec.partName ?? session.title;
  const partL = round1(n1?.cavityScaling.cavityLengthMm ?? session.partSpec.dimensionsMm?.length ?? 1460);
  const partW = round1(n1?.cavityScaling.cavityWidthMm ?? session.partSpec.dimensionsMm?.width ?? 260);
  const partH = round1(n1?.cavityScaling.cavityHeightMm ?? session.partSpec.dimensionsMm?.height ?? 85);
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
  const baffleWellCount = n4?.cooling.baffleWellCount ?? 4;

  const gateCount = Math.min(8, Math.max(1, n5?.minGateCount ?? 5));
  const isHotRunner = (n5?.runnerType ?? "HOT_RUNNER") !== "COLD_RUNNER";

  const reliefOffsetMm = round1(n6?.partingRelief.offsetFromPartMm ?? 55);
  const ventSiLow = n6?.venting.primaryDepthSi[0] ?? 2;
  const steelGrade = n6?.coreCavitySteel ?? "H13";

  const includedModules: string[] = [];
  const stepPath = opts.stepFilePath?.trim() ?? "";
  const outDir = opts.outputDir?.trim() ?? "";

  const lines: string[] = [];

  if (opts.standaloneVbs) {
    lines.push(
      `' ==========================================================================`,
      `' MoldAgent Studio V5.0 - CATIA V5 Local COM Live 3D Mold Assembly Builder`,
      `' Session : ${vbsEsc(session.sessionId)} | Part: ${vbsEsc(partName)}`,
      `' Scope   : ${opts.scope === "all" ? "Full 8-Module 3D Assembly" : `Progressive up to ${NODE_ORDER[maxIdx].toUpperCase()}`}`,
      `' Run via : cscript.exe //Nologo <file>.catvbs  (or double-click on Windows)`,
      `' ==========================================================================`,
      `Option Explicit`,
      `Dim CATIA`,
      `On Error Resume Next`,
      `Set CATIA = GetObject(, "CATIA.Application")`,
      `If Err.Number <> 0 Or CATIA Is Nothing Then`,
      `    Err.Clear`,
      `    Set CATIA = CreateObject("CATIA.Application")`,
      `    If Err.Number <> 0 Or CATIA Is Nothing Then`,
      `        WScript.StdErr.WriteLine "CATIA_NOT_FOUND: Cannot connect to CATIA.Application COM server."`,
      `        WScript.Quit 2`,
      `    End If`,
      `    CATIA.Visible = True`,
      `End If`,
      `On Error GoTo 0`,
      `Call CATMain()`,
      `WScript.Echo "CATIA_BUILD_OK"`,
      ``
    );
  } else {
    lines.push(
      `' ==========================================================================`,
      `' MoldAgent Studio V5.0 - CATIA V5 Native .CATScript 3D Mold Assembly Macro`,
      `' Session : ${vbsEsc(session.sessionId)} | Part: ${vbsEsc(partName)}`,
      `' Usage   : In CATIA V5 -> Tools -> Macro -> Macros -> Select & Run`,
      `' ==========================================================================`,
      ``
    );
  }

  lines.push(
    `Sub CATMain()`,
    `    On Error Resume Next`,
    `    CATIA.DisplayFileAlerts = False`,
    `    Dim prodDoc, rootProd, products`,
    `    Set prodDoc = CATIA.Documents.Add("Product")`,
    `    Set rootProd = prodDoc.Product`,
    `    rootProd.PartNumber = "MoldAssembly_${vbsEsc(session.sessionId)}"`,
    `    rootProd.DescriptionRef = "${vbsEsc(partName)} | ${moldStd} | Steel ${steelGrade}"`,
    `    Set products = rootProd.Products`,
    ``,
    `    ' --- Inject Knowledgeware Global Parameters into CATProduct ---`,
    `    Dim rootParams`,
    `    Set rootParams = rootProd.Parameters`,
    `    Call AddRealParam(rootParams, "Part_Cavity_L_mm", ${partL})`,
    `    Call AddRealParam(rootParams, "Part_Cavity_W_mm", ${partW})`,
    `    Call AddRealParam(rootParams, "Part_Cavity_H_mm", ${partH})`,
    `    Call AddRealParam(rootParams, "Stock_Margin_mm", ${stockMargin})`,
    `    Call AddRealParam(rootParams, "CoreBlock_L_mm", ${blockL})`,
    `    Call AddRealParam(rootParams, "CoreBlock_W_mm", ${blockW})`,
    `    Call AddRealParam(rootParams, "Shared_Eject_Stroke_mm", ${sharedEjectMm})`,
    `    Call AddRealParam(rootParams, "Cooling_Dia_mm", ${coolDiaMm})`,
    `    Call AddRealParam(rootParams, "Parting_Relief_Offset_mm", ${reliefOffsetMm})`,
    `    Call AddRealParam(rootParams, "Primary_Vent_Si", ${ventSiLow})`,
    ``
  );

  // MODULE 1: 01_Part_CowlGrille (always included from Node 1+)
  includedModules.push("01_Part_CowlGrille (塑件型腔放缩实体)");
  if (stepPath) {
    lines.push(
      `    ' [Module 1] Import Real Customer STEP/CATPart Workpiece`,
      `    Dim extFiles(0)`,
      `    extFiles(0) = "${vbsEsc(stepPath)}"`,
      `    products.AddComponentsFromFiles extFiles, "All"`,
      ``
    );
  } else {
    lines.push(
      `    ' [Module 1] 01_Part_CowlGrille (Parametric Anisotropic Scaled Workpiece)`,
      `    Call BuildBoxPart(products, "01_Part_CowlGrille", ${-round1(partL / 2)}, ${-round1(partW / 2)}, ${round1(partL / 2)}, ${round1(partW / 2)}, 0, ${partH}, 37, 99, 235, 220)`,
      ``
    );
  }

  // MODULE 2: 02_Cavity_Core_Inserts (+50mm stock + parting relief)
  includedModules.push("02_Cavity_Core_Inserts (定/动模仁料块+分型面避空)");
  const halfBlockH = round1(blockH * 0.55);
  lines.push(
    `    ' [Module 2] 02_Cavity_Core_Inserts (Upper Cavity & Lower Core Blocks +${stockMargin}mm)`,
    `    Call BuildBoxPart(products, "02A_Cavity_Insert_${steelGrade}", ${-round1(blockL / 2)}, ${-round1(blockW / 2)}, ${round1(blockL / 2)}, ${round1(blockW / 2)}, ${round1(partH * 0.35)}, ${round1(partH * 0.35 + halfBlockH)}, 148, 163, 184, 110)`,
    `    Call BuildBoxPart(products, "02B_Core_Insert_${steelGrade}", ${-round1(blockL / 2)}, ${-round1(blockW / 2)}, ${round1(blockL / 2)}, ${round1(blockW / 2)}, ${-halfBlockH}, ${round1(partH * 0.35)}, 100, 116, 139, 130)`,
    ``
  );

  // MODULE 3: 03_MoldBase_Plates (HASCO / LKM / DME plates)
  includedModules.push(`03_MoldBase_Plates (${moldStd} ${baseW}×${baseL} 模架整套)`);
  const plateTopZ = round1(partH * 0.35 + halfBlockH);
  const plateBotZ = -halfBlockH;
  lines.push(
    `    ' [Module 3] 03_MoldBase_Plates (${moldStd} Standard Mold Base Plates)`,
    `    Call BuildBoxPart(products, "03A_TopClampPlate_${moldStd}", ${-round1(baseL / 2)}, ${-round1(baseW / 2)}, ${round1(baseL / 2)}, ${round1(baseW / 2)}, ${plateTopZ + 20}, ${plateTopZ + 65}, 71, 85, 105, 95)`,
    `    Call BuildBoxPart(products, "03B_SupportPlate_B", ${-round1(baseL / 2)}, ${-round1(baseW / 2)}, ${round1(baseL / 2)}, ${round1(baseW / 2)}, ${plateBotZ - 65}, ${plateBotZ - 10}, 71, 85, 105, 110)`,
    `    Call BuildBoxPart(products, "03C_BottomClampPlate", ${-round1(baseL / 2)}, ${-round1(baseW / 2)}, ${round1(baseL / 2)}, ${round1(baseW / 2)}, ${plateBotZ - 235}, ${plateBotZ - 190}, 51, 65, 85, 160)`,
    ``
  );

  // MODULE 4: 04_CorePull_Sliders_Lifters (Node 2+)
  if (maxIdx >= 1) {
    includedModules.push(
      `04_CorePull_Sliders_Lifters (左右滑块${sliderIsHyd ? "+油缸" : "+斜导柱"} + ${lifterQty}组狗窝斜顶)`
    );
    const sXLeft1 = -round1(partL / 2 + sliderHeadW + 20);
    const sXLeft2 = -round1(partL / 2 + 12);
    const sXRight1 = round1(partL / 2 + 12);
    const sXRight2 = round1(partL / 2 + sliderHeadW + 20);
    lines.push(
      `    ' [Module 4] 04_CorePull_Sliders_Lifters (Sliders, ${sliderIsHyd ? "Hydraulic Cylinders" : "Angle Pins"} & ${lifterQty}x Lifter Array)`,
      `    Call BuildBoxPart(products, "04A_Slider_Left_W${sliderHeadW}", ${sXLeft1}, ${-round1(sliderHeadW / 2)}, ${sXLeft2}, ${round1(sliderHeadW / 2)}, 0, ${sliderHeadH}, 245, 158, 11, 240)`,
      `    Call BuildBoxPart(products, "04B_Slider_Right_W${sliderHeadW}", ${sXRight1}, ${-round1(sliderHeadW / 2)}, ${sXRight2}, ${round1(sliderHeadW / 2)}, 0, ${sliderHeadH}, 245, 158, 11, 240)`
    );
    if (sliderIsHyd) {
      lines.push(
        `    Call BuildBoxPart(products, "04C_HydraulicCyl_Left_S${sliderStroke}", ${sXLeft1 - 95}, -28, ${sXLeft1 - 8}, 28, 6, ${round1(sliderHeadH - 6)}, 14, 165, 233, 255)`,
        `    Call BuildBoxPart(products, "04D_HydraulicCyl_Right_S${sliderStroke}", ${sXRight2 + 8}, -28, ${sXRight2 + 95}, 28, 6, ${round1(sliderHeadH - 6)}, 14, 165, 233, 255)`
      );
    }
    if (lifterQty > 0) {
      lines.push(
        `    Call BuildLifterArrayPart(products, "04E_DoghouseLifters_x${lifterQty}", ${lifterQty}, ${round1(partL * 0.82)}, ${round1(-partW * 0.32)}, ${lifterHeadW}, ${plateBotZ - 140}, 8)`
      );
    }
    lines.push(``);
  }

  // MODULE 5: 05_Ejection_System (Node 3+)
  if (maxIdx >= 2) {
    includedModules.push(`05_Ejection_System (共用顶距 ${sharedEjectMm}mm · Ø${pinDiaMm} 顶杆 + 顶出板)`);
    lines.push(
      `    ' [Module 5] 05_Ejection_System (Shared Stroke ${sharedEjectMm}mm, Ejector Plate & Ø${pinDiaMm} Pins)`,
      `    Call BuildBoxPart(products, "05A_EjectorPlate_H${sharedEjectMm}", ${-round1(blockL * 0.44)}, ${-round1(blockW * 0.42)}, ${round1(blockL * 0.44)}, ${round1(blockW * 0.42)}, ${plateBotZ - 165}, ${plateBotZ - 125}, 16, 185, 129, 210)`,
      `    Call BuildPinArrayPart(products, "05B_EjectorPins_D${pinDiaMm}", 6, ${round1(partL * 0.78)}, ${round1(pinDiaMm / 2)}, ${plateBotZ - 125}, 0)`,
      ``
    );
  }

  // MODULE 6: 06_Cooling_Waterlines (Node 4+)
  if (maxIdx >= 3) {
    includedModules.push(
      `06_Cooling_Waterlines (Ø${coolDiaMm}mm · ${coolLoops}回路${hasInclined ? "+随形斜水路" : ""}+水井×${baffleWellCount})`
    );
    lines.push(
      `    ' [Module 6] 06_Cooling_Waterlines (Ø${coolDiaMm}mm, 2D=${coolWallDistMm}mm, Pitch=${coolPitchMm}mm)`,
      `    Call BuildCoolingPart(products, "06_Cooling_D${coolDiaMm}_L${coolLoops}", ${Math.min(6, Math.max(2, Math.ceil(coolLoops / 2)))}, ${round1(blockL * 0.9)}, ${round1(partW * 0.85)}, ${round1(coolDiaMm / 2)}, ${round1(-coolWallDistMm)}, ${round1(partH + coolWallDistMm)})`,
      ``
    );
  }

  // MODULE 7: 07_HotRunner_Dummy (Node 5+)
  if (maxIdx >= 4 && isHotRunner) {
    includedModules.push(`07_HotRunner_Dummy (外部供应商 ${gateCount} 嘴热流道假体占位)`);
    lines.push(
      `    ' [Module 7] 07_HotRunner_Dummy (External Supplier ${gateCount}-Nozzle Dummy Body)`,
      `    Call BuildBoxPart(products, "07A_HotRunnerManifold_Dummy", ${-round1(partL * 0.42)}, -45, ${round1(partL * 0.42)}, 45, ${plateTopZ + 70}, ${plateTopZ + 125}, 249, 115, 22, 230)`,
      `    Call BuildPinArrayPart(products, "07B_HotNozzles_x${gateCount}", ${gateCount}, ${round1(partL * 0.72)}, 14, ${partH}, ${plateTopZ + 70})`,
      ``
    );
  }

  // MODULE 8: 08_Peripherals_Venting (Node 6+)
  if (maxIdx >= 5) {
    includedModules.push(`08_Peripherals_Venting (先避空 ${reliefOffsetMm}mm + 吊环/外围件)`);
    lines.push(
      `    ' [Module 8] 08_Peripherals_Venting (Relief Offset ${reliefOffsetMm}mm, Eye Bolts & Limit Switch)`,
      `    Call BuildBoxPart(products, "08A_EyeBolts_M30_Set", ${-round1(baseL / 2 - 40)}, ${round1(baseW / 2 - 20)}, ${-round1(baseL / 2 - 90)}, ${round1(baseW / 2 + 25)}, ${plateTopZ + 25}, ${plateTopZ + 60}, 234, 179, 8, 255)`,
      ``
    );
  }

  if (outDir) {
    lines.push(
      `    ' Save assembled CATProduct to workspace export folder`,
      `    prodDoc.SaveAs "${vbsEsc(outDir)}\\MoldAssembly_${vbsEsc(session.sessionId)}.CATProduct"`
    );
  }

  lines.push(
    `    ' Reframe 3D Viewport & Show Shaded With Edges`,
    `    CATIA.ActiveWindow.ActiveViewer.Reframe`,
    `    CATIA.DisplayFileAlerts = True`,
    `End Sub`,
    ``,
    `' ---------------- Reusable Parametric Geometry Builders ----------------`,
    `Sub AddRealParam(params, pName, pVal)`,
    `    On Error Resume Next`,
    `    Dim p`,
    `    Set p = params.CreateReal(pName, pVal)`,
    `End Sub`,
    ``,
    `Sub BuildBoxPart(products, partName, x1, y1, x2, y2, z1, z2, r, g, b, opacity)`,
    `    On Error Resume Next`,
    `    Dim comp, partDoc, part, bodies, body, sketches, sketch, factory2D, shapeFactory, pad, sel, vis`,
    `    Set comp = products.AddNewComponent("Part", partName)`,
    `    Set partDoc = comp.ReferenceProduct.Parent`,
    `    Set part = partDoc.Part`,
    `    Set body = part.MainBody`,
    `    Set sketches = body.Sketches`,
    `    Set sketch = sketches.Add(part.OriginElements.PlaneXY)`,
    `    Set factory2D = sketch.OpenEdition()`,
    `    factory2D.CreateLine x1, y1, x2, y1`,
    `    factory2D.CreateLine x2, y1, x2, y2`,
    `    factory2D.CreateLine x2, y2, x1, y2`,
    `    factory2D.CreateLine x1, y2, x1, y1`,
    `    sketch.CloseEdition`,
    `    Set shapeFactory = part.ShapeFactory`,
    `    Set pad = shapeFactory.AddNewPad(sketch, z2)`,
    `    If z1 <> 0 Then`,
    `        pad.SecondLimit.Dimension.Value = -z1`,
    `    End If`,
    `    part.Update`,
    `    Set sel = CATIA.ActiveDocument.Selection`,
    `    sel.Clear`,
    `    sel.Add body`,
    `    Set vis = sel.VisProperties`,
    `    vis.SetRealColor r, g, b, 1`,
    `    vis.SetRealOpacity opacity, 1`,
    `    sel.Clear`,
    `End Sub`,
    ``,
    `Sub BuildLifterArrayPart(products, partName, qty, spanX, posY, headW, zBot, zTop)`,
    `    On Error Resume Next`,
    `    Dim comp, partDoc, part, body, sketch, factory2D, shapeFactory, pad, sel, vis, i, xC, hw`,
    `    Set comp = products.AddNewComponent("Part", partName)`,
    `    Set partDoc = comp.ReferenceProduct.Parent`,
    `    Set part = partDoc.Part`,
    `    Set body = part.MainBody`,
    `    hw = headW / 2`,
    `    For i = 0 To qty - 1`,
    `        If qty > 1 Then`,
    `            xC = -spanX / 2 + (spanX * i) / (qty - 1)`,
    `        Else`,
    `            xC = 0`,
    `        End If`,
    `        Set sketch = body.Sketches.Add(part.OriginElements.PlaneXY)`,
    `        Set factory2D = sketch.OpenEdition()`,
    `        factory2D.CreateLine xC - hw, posY - hw, xC + hw, posY - hw`,
    `        factory2D.CreateLine xC + hw, posY - hw, xC + hw, posY + hw`,
    `        factory2D.CreateLine xC + hw, posY + hw, xC - hw, posY + hw`,
    `        factory2D.CreateLine xC - hw, posY + hw, xC - hw, posY - hw`,
    `        sketch.CloseEdition`,
    `        Set shapeFactory = part.ShapeFactory`,
    `        Set pad = shapeFactory.AddNewPad(sketch, zTop)`,
    `        pad.SecondLimit.Dimension.Value = -zBot`,
    `    Next`,
    `    part.Update`,
    `    Set sel = CATIA.ActiveDocument.Selection`,
    `    sel.Clear`,
    `    sel.Add body`,
    `    Set vis = sel.VisProperties`,
    `    vis.SetRealColor 20, 184, 166, 1`,
    `    vis.SetRealOpacity 240, 1`,
    `    sel.Clear`,
    `End Sub`,
    ``,
    `Sub BuildPinArrayPart(products, partName, qty, spanX, rad, zBot, zTop)`,
    `    On Error Resume Next`,
    `    Dim comp, partDoc, part, body, sketch, factory2D, shapeFactory, pad, sel, vis, i, xC`,
    `    Set comp = products.AddNewComponent("Part", partName)`,
    `    Set partDoc = comp.ReferenceProduct.Parent`,
    `    Set part = partDoc.Part`,
    `    Set body = part.MainBody`,
    `    For i = 0 To qty - 1`,
    `        If qty > 1 Then`,
    `            xC = -spanX / 2 + (spanX * i) / (qty - 1)`,
    `        Else`,
    `            xC = 0`,
    `        End If`,
    `        Set sketch = body.Sketches.Add(part.OriginElements.PlaneXY)`,
    `        Set factory2D = sketch.OpenEdition()`,
    `        factory2D.CreateClosedCircle xC, 0, rad`,
    `        sketch.CloseEdition`,
    `        Set shapeFactory = part.ShapeFactory`,
    `        Set pad = shapeFactory.AddNewPad(sketch, zTop)`,
    `        pad.SecondLimit.Dimension.Value = -zBot`,
    `    Next`,
    `    part.Update`,
    `    Set sel = CATIA.ActiveDocument.Selection`,
    `    sel.Clear`,
    `    sel.Add body`,
    `    Set vis = sel.VisProperties`,
    `    vis.SetRealColor 56, 189, 248, 1`,
    `    vis.SetRealOpacity 245, 1`,
    `    sel.Clear`,
    `End Sub`,
    ``,
    `Sub BuildCoolingPart(products, partName, lineCount, lenX, spanY, rad, zCore, zCav)`,
    `    On Error Resume Next`,
    `    Dim comp, partDoc, part, body, sketch, factory2D, shapeFactory, pad, sel, vis, i, yC`,
    `    Set comp = products.AddNewComponent("Part", partName)`,
    `    Set partDoc = comp.ReferenceProduct.Parent`,
    `    Set part = partDoc.Part`,
    `    Set body = part.MainBody`,
    `    For i = 0 To lineCount - 1`,
    `        If lineCount > 1 Then`,
    `            yC = -spanY / 2 + (spanY * i) / (lineCount - 1)`,
    `        Else`,
    `            yC = 0`,
    `        End If`,
    `        Set sketch = body.Sketches.Add(part.OriginElements.PlaneYZ)`,
    `        Set factory2D = sketch.OpenEdition()`,
    `        factory2D.CreateClosedCircle yC, zCore, rad`,
    `        factory2D.CreateClosedCircle yC, zCav, rad`,
    `        sketch.CloseEdition`,
    `        Set shapeFactory = part.ShapeFactory`,
    `        Set pad = shapeFactory.AddNewPad(sketch, lenX / 2)`,
    `        pad.SecondLimit.Dimension.Value = lenX / 2`,
    `    Next`,
    `    part.Update`,
    `    Set sel = CATIA.ActiveDocument.Selection`,
    `    sel.Clear`,
    `    sel.Add body`,
    `    Set vis = sel.VisProperties`,
    `    vis.SetRealColor 6, 182, 212, 1`,
    `    vis.SetRealOpacity 250, 1`,
    `    sel.Clear`,
    `End Sub`,
    ``
  );

  return {
    script: lines.join("\r\n"),
    includedModules,
    parameterSummary: {
      partName,
      cavityDimensionsMm: `${partL} × ${partW} × ${partH}`,
      insertBlockMm: `${blockL} × ${blockW} × ${blockH}`,
      moldBase: `${moldStd} ${baseW}×${baseL}`,
      sliders: sliderMech ? `W${sliderHeadW} (${sliderIsHyd ? "油缸" : "斜导柱"})` : "无",
      lifters: `${lifterQty} 组`,
      sharedEjectionMm: sharedEjectMm,
      coolingDiaMm: coolDiaMm,
      gateCount,
      steelGrade,
    },
  };
}
