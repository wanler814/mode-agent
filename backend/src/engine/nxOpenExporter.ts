import type { WorkflowSession } from "@mold-agent/shared";

/**
 * Compiles live deterministic 6-system mold parameters into an executable
 * Siemens NX Open Python (.py) macro skeleton ready for UG NX Journal / Plugin playback.
 */
export function generateNxOpenPythonScript(session: WorkflowSession): string {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const partName = n1?.partName ?? session.partSpec.partName ?? session.title;
  const mat = n1?.materialKey ?? session.partSpec.material ?? "PP+EPDM-TD20";
  const block = n1?.formingParting.coreCavityBlockMm;
  const faults = n1?.formingParting.partingFaults ?? [];

  const lines: string[] = [
    `# -*- coding: utf-8 -*-`,
    `"""`,
    `MoldAgent Studio V4.0 - Siemens NX (UG) Open Python AI Plugin Journal`,
    `=====================================================================`,
    `Session ID : ${session.sessionId}`,
    `Part Name  : ${partName}`,
    `Material   : ${mat}`,
    `CAD Plugin : ${session.cadPlugin} (Siemens NX Open + VTE/Yanxiu/CATIA Parametric Bridge)`,
    `Generated  : ${new Date().toISOString()}`,
    `Note       : Designed for Human-in-the-Loop playback inside active UG NX .prt work part.`,
    `             Every critical step creates an Undo Mark so engineers can roll back safely.`,
    `"""`,
    ``,
    `import math`,
    `import NXOpen`,
    `import NXOpen.Features`,
    ``,
    `def set_undo_mark(the_session, label: str):`,
    `    return the_session.SetUndoMark(NXOpen.Session.MarkVisibility.Visible, f"MoldAgent::{label}")`,
    ``,
    `def run_mold_agent_pipeline():`,
    `    the_session = NXOpen.Session.GetSession()`,
    `    work_part = the_session.Parts.Work`,
    `    lw = the_session.ListingWindow`,
    `    lw.Open()`,
    `    lw.WriteLine("=== MoldAgent Studio V4.0 UG NX Plugin Execution ===")`,
    `    lw.WriteLine(f"Work Part: {work_part.Name} | Target: ${partName} (${mat})")`,
    ``,
  ];

  // SYSTEM 01: Forming & Parting
  if (n1) {
    lines.push(
      `    # ------------------------------------------------------------------`,
      `    # SYSTEM 01: 成型与分型分模 (Forming, Anisotropic Scaling & SplitBody)`,
      `    # ------------------------------------------------------------------`,
      `    set_undo_mark(the_session, "01_Forming_And_Parting")`,
      `    # 01.1 Align opening axis to +Z & anisotropic shrinkage scaling`,
      `    SHRINK_FLOW_X = ${(1 + n1.cavityScaling.flowShrinkagePct / 100).toFixed(5)}  # ${n1.cavityScaling.flowShrinkagePct}%`,
      `    SHRINK_TRANS_Y = ${(1 + n1.cavityScaling.transverseShrinkagePct / 100).toFixed(5)} # ${n1.cavityScaling.transverseShrinkagePct}%`,
      `    SHRINK_Z = ${(1 + ((n1.cavityScaling.flowShrinkagePct + n1.cavityScaling.transverseShrinkagePct) / 2) / 100).toFixed(5)}`,
      `    lw.WriteLine(f"[01.1] Scaling Cavity: L=${n1.cavityScaling.cavityLengthMm} x W=${n1.cavityScaling.cavityWidthMm} x H=${n1.cavityScaling.cavityHeightMm} mm")`,
      `    lw.WriteLine("[01.2] Slope Color Analysis: Texture>=7deg | Narrow>=3deg | NonApp>=1deg | 0deg=Warn | <0deg=Undercut")`,
      ``
    );

    if (faults.length > 0) {
      lines.push(`    # 01.5 AI Parting Surface Fault Repair (Replaces manual binary-search troubleshooting)`);
      for (const f of faults) {
        lines.push(
          `    # Fault [${f.id}] (${f.status}): ${f.zoneName} -> ${f.faultLabel}`,
          `    lw.WriteLine("[01.5 AI Repair] ${f.aiFixCommand}  # saves ~${f.traditionalBisectHours}h bisect")`
        );
      }
      lines.push(``);
    }

    if (block) {
      lines.push(
        `    # 01.6 Core/Cavity Insert Stock (+${block.stockMarginMm}mm per side) & SplitBody`,
        `    INSERT_L, INSERT_W, INSERT_H = ${block.length}.0, ${block.width}.0, ${block.height}.0`,
        `    lw.WriteLine(f"[01.6] Creating Mold Stock {INSERT_L}x{INSERT_W}x{INSERT_H}mm (+${block.stockMarginMm}mm) -> SplitBodyBuilder()")`,
        `    # 01.7 Call VTE/Standard Mold Base AFTER insert dimensions are locked`,
        `    lw.WriteLine("[01.7 AI Auto] MoldBase: ${n1.formingParting.moldBaseModel} (${n1.formingParting.spiClass})")`,
        ``
      );
    }
  }

  // SYSTEM 02: Core Pull
  if (n2) {
    lines.push(
      `    # ------------------------------------------------------------------`,
      `    # SYSTEM 02: 抽芯系统 (Core Pull: Wrap -> Human Head -> 90% Auto Std Parts)`,
      `    # ------------------------------------------------------------------`,
      `    set_undo_mark(the_session, "02_CorePull_Mechanisms")`,
      `    # Note: Slider & Lifter are non-interchangeable; lock pull axes before deriving backend 90%`,
      `    CORE_PULL_PLAN = [`
    );
    for (const m of n2.mechanisms) {
      lines.push(
        `        {"id": "${m.undercutId}", "name": "${m.undercutName}", "type": "${m.mechanismType}", "drive": "${m.driveType}", "qty": ${m.quantity}, "stroke_mm": ${m.strokeMm}, "angle_deg": ${m.angleDeg}, "head_w": ${m.headWidthMm}},`
      );
    }
    lines.push(
      `    ]`,
      `    for item in CORE_PULL_PLAN:`,
      `        lw.WriteLine(f"[02.7 ${n2.cadPlugin}] Derive {item['type']} x{item['qty']} | stroke={item['stroke_mm']}mm | headW={item['head_w']}mm -> Subtract + Fillet + StdLib")`,
      ``
    );
  }

  // SYSTEM 03: Ejection
  if (n3) {
    lines.push(
      `    # ------------------------------------------------------------------`,
      `    # SYSTEM 03: 顶出系统 (Single Shared Stroke <=160mm, Pin >=12mm, Collar +5mm)`,
      `    # ------------------------------------------------------------------`,
      `    set_undo_mark(the_session, "03_Ejection_SharedStroke")`,
      `    SHARED_EJECT_STROKE = ${n3.sharedEjectionStrokeMm}.0  # Single mold-wide value (<= ${n3.maxStrokeLimitMm}mm)`,
      `    MAIN_PIN_DIA = ${n3.pinDiameterMm}.0  # >= 12mm (12/16mm standard)`,
      `    lw.WriteLine(f"[03.1] Shared Ejection Stroke={SHARED_EJECT_STROKE}mm | Main Pin=D{MAIN_PIN_DIA}mm")`
    );
    for (const row of n3.lifterAngleTable) {
      lines.push(
        `    lw.WriteLine("[03.1 Angle] ${row.undercutName} x${row.quantity}: stroke=${row.corePullStrokeMm}mm -> beta=${row.computedAngleDeg}deg (<=12deg: ${row.within12DegLimit}) | collar=+${row.collarMarginMm}mm")`
      );
    }
    lines.push(
      `    lw.WriteLine("[03.5 Safety] Return Pins x4 + Springs + Ejector Return Limit Switch Interlock")`,
      ``
    );
  }

  // SYSTEM 04: Cooling
  if (n4) {
    lines.push(
      `    # ------------------------------------------------------------------`,
      `    # SYSTEM 04: 冷却系统 (8.5/11.5/15 Tier, 2D/3-5D, Inclined + Counterbore)`,
      `    # ------------------------------------------------------------------`,
      `    set_undo_mark(the_session, "04_Cooling_And_InclinedChannels")`,
      `    COOL_DIA, WALL_DIST, PITCH, LOOPS = ${n4.cooling.channelDiameterMm}, ${n4.cooling.wallDistanceMm}, ${n4.cooling.pitchMm}, ${n4.cooling.loopCount}`,
      `    lw.WriteLine(f"[04.1-04.2] Cooling D{COOL_DIA}mm | Wall={WALL_DIST}mm (2D) | Pitch={PITCH}mm (3-5D) | Loops={LOOPS} | Clearance>={n4.cooling.safeClearanceMm}mm")`
    );
    for (const inc of n4.inclinedChannels) {
      lines.push(
        `    lw.WriteLine("[04.6 Inclined+Spotface] ${inc.id} (${inc.zone}): D${inc.diameterMm} @ ${inc.angleDeg}deg | ${inc.counterboreSpotface}")`
      );
    }
    lines.push(
      `    lw.WriteLine("[04.4-04.5] Insert Shared-Section Baffles + Fittings/Plugs + Engrave: ${n4.cooling.engravingCodes.join(", ")}")`,
      ``
    );
  }

  // SYSTEM 05: Gating External Interface
  if (n5) {
    lines.push(
      `    # ------------------------------------------------------------------`,
      `    # SYSTEM 05: 浇注外部接口 (Supplier Dummy Body + Cutout Boolean Subtract)`,
      `    # ------------------------------------------------------------------`,
      `    set_undo_mark(the_session, "05_Gating_ExternalInterface")`,
      `    lw.WriteLine("[05.1 External] Runner: ${n5.runnerLabel} | Gates=${n5.minGateCount} | Dummy=${n5.dummyBodyPlaceholderSpec}")`,
      `    lw.WriteLine("[05.3 Subtract] Execute Single Boolean Subtract against Supplier HotRunner Cutout Solid")`,
      ``
    );
  }

  // SYSTEM 06: Relief Before Venting & Delivery
  if (n6) {
    lines.push(
      `    # ------------------------------------------------------------------`,
      `    # SYSTEM 06: 排气与收尾 (STRICT ORDER: Parting Relief BEFORE Venting!)`,
      `    # ------------------------------------------------------------------`,
      `    set_undo_mark(the_session, "06_Relief_Venting_Peripherals")`,
      `    # 06.1 Parting Surface Relief FIRST`,
      `    lw.WriteLine("[06.1 Relief FIRST] Offset=${n6.partingRelief.offsetFromPartMm}mm from part edge, cut depth=${n6.partingRelief.cutDepthMm}mm")`,
      `    # 06.2 & 06.3 Primary & Secondary Venting`,
      `    lw.WriteLine("[06.2-06.3 Venting] Primary=${n6.venting.primaryDepthSi[0]}-${n6.venting.primaryDepthSi[1]} si (${n6.venting.primaryDepthMm[0]}-${n6.venting.primaryDepthMm[1]}mm) | Secondary pitch=${n6.venting.secondaryPitchMm[0]}-${n6.venting.secondaryPitchMm[1]}mm")`,
      `    # 06.5 Peripherals & Customer Engraving`,
      `    lw.WriteLine("[06.5 Peripherals] Steel=${n6.coreCavitySteel} (HRC ${n6.steelHrc}) | BOM=${n6.bomItems.length} items | Engraving=${n6.customerEngravingSpec}")`,
      ``
    );
  }

  lines.push(
    `    lw.WriteLine("=== Pipeline Complete. All Undo Marks Created for Engineer Review ===")`,
    ``,
    `if __name__ == "__main__":`,
    `    run_mold_agent_pipeline()`,
    ``
  );

  return lines.join("\n");
}
