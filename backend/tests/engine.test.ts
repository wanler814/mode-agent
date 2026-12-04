import { describe, expect, it } from "vitest";
import { evaluateNode1Dfm } from "../src/engine/node1Dfm.js";
import { evaluateNode2CorePull } from "../src/engine/node2CorePull.js";
import { evaluateNode3Ejection } from "../src/engine/node3Ejection.js";
import { evaluateNode4Cooling } from "../src/engine/node4Cooling.js";
import { evaluateNode5Gating } from "../src/engine/node5Gating.js";
import { evaluateNode6VentingDelivery } from "../src/engine/node6VentingDelivery.js";
import { PRESET_CASES } from "../src/presets/cases.js";

const byId = (id: string) => PRESET_CASES.find((p) => p.id === id)!;

describe("V4.0 Deterministic 6-System Mold Engineering Engines (UG VTE / Yanxiu / CATIA)", () => {
  it("computes Automotive Cowl Grille flagship across all 6 systems: parting fault fix, 16-lifter cluster, shared ejection <=160mm, inclined cooling spotface, 5-nozzle SVG & relief-before-vent", () => {
    const cowl = byId("preset-cowl-grille-flagship").partSpec;
    const n1Res = evaluateNode1Dfm(cowl);
    expect(n1Res.missingFields).toHaveLength(0);
    const n1 = n1Res.deliverable!;

    // System 01: Anisotropic scaling + 1/3 CNC tolerance + parting faults + stock (+50mm)
    expect(n1.cavityScaling.isAnisotropic).toBe(true);
    expect(n1.cavityScaling.cavityLengthMm).toBe(1472.41);
    expect(n1.cavityScaling.cavityWidthMm).toBe(262.73);
    expect(n1.cavityScaling.anisotropicDriftWarningMm).toBe(2.92);
    expect(n1.precisionControl.moldCncToleranceMm).toBe(0.067);
    expect(n1.formingParting.partingFaults.length).toBe(3);
    expect(n1.formingParting.splitBodyStatus).toBe("FAULT_DETECTED");
    expect(n1.formingParting.coreCavityBlockMm.stockMarginMm).toBe(50);

    // Fix all parting faults via AI repair -> SPLIT_READY
    const n1Fixed = evaluateNode1Dfm(cowl, {
      fixedPartingFaultIds: n1.formingParting.partingFaults.map((f) => f.id),
    }).deliverable!;
    expect(n1Fixed.formingParting.splitBodyStatus).toBe("SPLIT_READY");

    // System 02: Core Pull (UG VTE default + CATIA switchable)
    const n2 = evaluateNode2CorePull(cowl, n1Fixed, { cadPlugin: "VTE" }).deliverable;
    expect(n2.cadPlugin).toBe("VTE");
    const lifterRod = n2.cadPluginPayload!.derivedParts.find((p) => p.code.includes("LFT-ROD"));
    const pressBars = n2.cadPluginPayload!.derivedParts.find((p) => p.code.includes("SLD-PRESS"));
    expect(lifterRod?.qty).toBe(16);
    expect(pressBars?.qty).toBe(4);
    expect(n2.mechanisms[1].clusterInterferenceCheck).toContain("16 组");

    // System 03: Ejection (single mold-wide shared stroke <= 160mm, pins >= 12mm, angles <= 12deg)
    const n3 = evaluateNode3Ejection(cowl, n1Fixed, n2).deliverable;
    expect(n3.sharedEjectionStrokeMm).toBeLessThanOrEqual(160);
    expect(n3.pinDiameterMm).toBeGreaterThanOrEqual(12);
    expect(n3.lifterAngleTable[0].within12DegLimit).toBe(true);
    expect(n3.resetAndLimit.safetyInterlock).toContain("未复位");

    // System 04: Cooling (Ø15 upper limit, 2D/3-5D, inclined cooling + counterbore spotfaces)
    const n4 = evaluateNode4Cooling(cowl, n1Fixed, n2, n3).deliverable;
    expect(n4.sizeTier).toBe("LARGE");
    expect(n4.cooling.channelDiameterMm).toBe(15);
    expect(n4.cooling.wallDistanceMm).toBe(25);
    expect(n4.cooling.pitchMm).toBe(60);
    expect(n4.inclinedChannels.length).toBeGreaterThanOrEqual(3);
    expect(n4.inclinedChannels[0].counterboreSpotface).toContain("沉台");

    // System 05: External Gating Interface (dummy body + 5-nozzle SVG)
    const n5 = evaluateNode5Gating(cowl, n1Fixed).deliverable;
    expect(n5.runnerType).toBe("HOT_RUNNER");
    expect(n5.svgSequencePlan?.nozzleCount).toBe(5);
    expect(n5.hotRunnerExternalPackage?.moldSideOperation).toContain("假体");

    // System 06: Relief BEFORE Venting (55mm cut 1mm -> 2-3 si) + H13 steel + full BOM
    const n6 = evaluateNode6VentingDelivery(cowl, n1Fixed, n2, n3, n4, n5).deliverable;
    expect(n6.partingRelief.offsetFromPartMm).toBe(55);
    expect(n6.partingRelief.cutDepthMm).toBe(1.0);
    expect(n6.venting.primaryDepthSi).toEqual([2, 3]);
    expect(n6.venting.secondaryPitchMm).toEqual([30, 50]);
    expect(n6.coreCavitySteel).toBe("H13");
    expect(n6.bomItems.some((b) => b.sourceTag === "维特 VTE 外挂派生")).toBe(true);
  });

  it("computes Node 1 DFM formulas deterministically with textured draft correction and OEM email alert tier", () => {
    const highRiskSpec = byId("preset-high-risk-hitl").partSpec;
    const res = evaluateNode1Dfm(highRiskSpec);

    expect(res.missingFields).toHaveLength(0);
    expect(res.deliverable!.wallUniformityRatio).toBe(2.0);
    expect(res.deliverable!.requiredDraftDeg).toBe(3.0);
    expect(res.deliverable!.overallStatus).toBe("BLOCK");
    expect(res.risks.every((r) => r.alertTier === "EMAIL_TODAY")).toBe(true);
  });

  it("enforces System 05 external hot runner boundary and A-surface gate blacklist", () => {
    const case4 = byId("preset-gf-hotrunner-vte").partSpec;
    const n1 = evaluateNode1Dfm(case4).deliverable!;
    const n5 = evaluateNode5Gating(case4, n1);

    expect(n5.deliverable.runnerType).toBe("HOT_RUNNER");
    expect(n5.deliverable.hotRunnerExternalPackage).toBeDefined();
    expect(n5.risks).toHaveLength(0);

    const badGate = evaluateNode5Gating(case4, n1, { gateLocationHint: "外观 A 面中心直进胶" });
    expect(badGate.deliverable.gateForbiddenViolations.length).toBeGreaterThan(0);
    expect(badGate.risks[0].code).toBe("GATE_ON_APPEARANCE_SURFACE");
  });

  it("supports VTE, YANXIU, and CATIA_CAA plugin switching & tiered cooling diameters (8.5 / 11.5 / 15)", () => {
    const case4 = byId("preset-gf-hotrunner-vte").partSpec;
    const n1 = evaluateNode1Dfm(case4).deliverable!;
    const n2Catia = evaluateNode2CorePull(case4, n1, { cadPlugin: "CATIA_CAA", forceHydraulicSlider: true }).deliverable;
    expect(n2Catia.cadPluginPayload!.catiaKnowledgeware).toBeDefined();
    expect(n2Catia.mechanisms[0].driveType).toBe("HYDRAULIC_CYLINDER");

    const n3 = evaluateNode3Ejection(case4, n1, n2Catia).deliverable;
    const n4Yx = evaluateNode4Cooling(case4, n1, n2Catia, n3, { cadPlugin: "YANXIU", channelDiameterMm: 11.5 }).deliverable;
    expect(n4Yx.cooling.channelDiameterMm).toBe(11.5);
    expect(n4Yx.cadPluginPayload.derivedParts.some((p) => p.spec.includes("PT1/4"))).toBe(true);

    const n5 = evaluateNode5Gating(case4, n1).deliverable;
    const n6 = evaluateNode6VentingDelivery(case4, n1, n2Catia, n3, n4Yx, n5).deliverable;
    expect(n6.coreCavitySteel).toBe("H13");
    expect(n6.bomItems.some((b) => b.sourceTag === "CATIA CAA 参数派生")).toBe(true);
    expect(n6.bomItems.some((b) => b.sourceTag === "燕秀 UG 外挂派生")).toBe(true);
  });

  it("selects S136 for corrosive PVC and small-mold 30mm parting relief + Ø8.5 cooling", () => {
    const base = structuredClone(byId("preset-standard-pass").partSpec);
    base.material = "PVC";
    const n1 = evaluateNode1Dfm(base).deliverable!;
    const n2 = evaluateNode2CorePull(base, n1).deliverable;
    const n3 = evaluateNode3Ejection(base, n1, n2).deliverable;
    const n4 = evaluateNode4Cooling(base, n1, n2, n3).deliverable;
    const n5 = evaluateNode5Gating(base, n1).deliverable;
    const n6 = evaluateNode6VentingDelivery(base, n1, n2, n3, n4, n5).deliverable;

    expect(n4.sizeTier).toBe("SMALL");
    expect(n4.cooling.channelDiameterMm).toBe(8.5);
    expect(n6.partingRelief.offsetFromPartMm).toBe(30);
    expect(n6.coreCavitySteel).toBe("S136");
  });
});
