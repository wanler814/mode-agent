import type { BomLineItem, WorkflowSession } from "@mold-agent/shared";

function sourceTagForPlugin(p: "VTE" | "YANXIU" | "CATIA_CAA"): BomLineItem["sourceTag"] {
  return p === "VTE"
    ? "维特 VTE 外挂派生"
    : p === "YANXIU"
      ? "燕秀 UG 外挂派生"
      : "CATIA CAA 参数派生";
}

/**
 * Computes the real-time progressive BOM across whichever systems (01..06) have generated deliverables so far.
 * Enables every single node to show immediate BOM additions and live parameter-change impacts!
 */
export function computeProgressiveBom(session: WorkflowSession): BomLineItem[] {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  // If Node 6 is already completed, its authoritative BOM already includes all 6 systems!
  if (n6) {
    return n6.bomItems;
  }

  const bom: BomLineItem[] = [];
  let itemNo = 1;

  // System 01: Core/Cavity Insert Blocks + Mold Base
  if (n1) {
    const block = n1.formingParting.coreCavityBlockMm;
    const isHighLife =
      (session.partSpec.expectedLifeShots ?? (session.partSpec.annualVolume ?? 150000) * 2) >= 500000 ||
      (session.partSpec.gfPercent ?? 0) > 0;
    const provisionalSteel = isHighLife ? "H13 (初选·待06终审)" : "P20/718H (初选·待06终审)";

    bom.push(
      {
        itemNo: itemNo++,
        partName: "定模型腔仁 (Cavity Insert)",
        system: "01 成型与分型",
        qty: 1,
        materialAndHardness: provisionalSteel,
        specNote: `料块 ${block.length}×${block.width}×${Math.round(block.height * 0.55)}mm (单边+${block.stockMarginMm}mm · CNC ±${n1.precisionControl.moldCncToleranceMm}mm)`,
        sourceTag: "主体钢料",
      },
      {
        itemNo: itemNo++,
        partName: "动模型芯仁 (Core Insert)",
        system: "01 成型与分型",
        qty: 1,
        materialAndHardness: provisionalSteel,
        specNote: `料块 ${block.length}×${block.width}×${Math.round(block.height * 0.55)}mm (${n1.formingParting.splitBodyStatus === "SPLIT_READY" ? "拆分体闭合就绪" : "分型缝隙待修"})`,
        sourceTag: "主体钢料",
      },
      {
        itemNo: itemNo++,
        partName: `标准模架整套 (${n1.formingParting.moldBaseModel})`,
        system: "01 成型与分型",
        qty: 1,
        materialAndHardness: "S50C / P20 模架钢 (含热流道板/上底板/模脚/顶针板)",
        specNote: `${n1.formingParting.spiClass} · 外形 ${n1.formingParting.estimatedBaseSizeMm.width}×${n1.formingParting.estimatedBaseSizeMm.length}mm`,
        sourceTag: "模架/标准件",
      }
    );
  }

  // System 02: Core Pull Derived Standard Parts
  if (n2?.cadPluginPayload) {
    const tag = sourceTagForPlugin(n2.cadPlugin);
    for (const part of n2.cadPluginPayload.derivedParts) {
      bom.push({
        itemNo: itemNo++,
        partName: part.name,
        system: "02 抽芯系统",
        qty: part.qty,
        materialAndHardness: part.materialOrNote,
        specNote: `${part.code} | ${part.spec}`,
        sourceTag: tag,
      });
    }
  }

  // System 03: Ejection Pins, Blocks & Return Reset Assembly
  if (n3 && n1) {
    bom.push(
      {
        itemNo: itemNo++,
        partName: `顶出主力顶杆与复位组件 (Ø${n3.pinDiameterMm}mm)`,
        system: "03 顶出系统",
        qty: Math.max(12, Math.round(n1.dimensionsMm.length / 60)),
        materialAndHardness: "SKD61 氮化顶杆 + 4 支回针 + 矩形弹簧",
        specNote: `全模共用顶出距离 ${n3.sharedEjectionStrokeMm}mm + 顶块 ${n3.ejectorBlocks.length} 组`,
        sourceTag: "模架/标准件",
      },
      {
        itemNo: itemNo++,
        partName: "顶出板与未复位安全限位开关",
        system: "03 顶出系统",
        qty: 1,
        materialAndHardness: n3.ejectorPlateSpec,
        specNote: n3.resetAndLimit.returnPinSpec,
        sourceTag: "模架/标准件",
      }
    );
  }

  // System 04: Cooling Derived Standard Parts & Inclined Baffles
  if (n4) {
    const tag = sourceTagForPlugin(n4.cadPlugin);
    for (const part of n4.cadPluginPayload.derivedParts) {
      bom.push({
        itemNo: itemNo++,
        partName: part.name,
        system: "04 冷却系统",
        qty: part.qty,
        materialAndHardness: part.materialOrNote,
        specNote: `${part.code} | ${part.spec}`,
        sourceTag: tag,
      });
    }
  }

  // System 05: External Hot Runner Supplier Package
  if (n5?.hotRunnerExternalPackage) {
    bom.push({
      itemNo: itemNo++,
      partName: `外部供应商热流道系统 (${n5.hotRunnerExternalPackage.nozzleCount} 嘴)`,
      system: "05 浇注外部接口",
      qty: 1,
      materialAndHardness: "外部热流道供应商整套定制交付",
      specNote: `${n5.hotRunnerExternalPackage.tempZoneSpec} | 模具侧仅切体求差与接口校核`,
      sourceTag: "外协定制",
    });
  }

  return bom;
}
