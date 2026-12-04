import { describe, expect, it } from "vitest";
import { evaluateNode1Dfm } from "../src/engine/node1Dfm.js";
import { extractPartSpecLocally } from "../src/llm/extractor.js";
import { checkIntentGuard } from "../src/llm/intentGuard.js";

describe("30% Unseen Edge Cases, Out-of-Scope Refusal & Zero-Hallucination Guard", () => {
  it("refuses out-of-scope manufacturing processes and off-topic chat", () => {
    const dieCast = checkIntentGuard("帮我设计一套新能源电机铝合金压铸模具");
    expect(dieCast.allowed).toBe(false);
    expect(dieCast.category).toBe("OUT_OF_SCOPE");

    const chat = checkIntentGuard("今天北京天气怎么样，顺便帮我写一首诗");
    expect(chat.allowed).toBe(false);
    expect(chat.category).toBe("OUT_OF_SCOPE");
  });

  it("enforces hot runner external supplier boundary when asked to design internal hot runner", () => {
    const hr = checkIntentGuard("帮我设计一下热流道内部的流道板和发热圈温控电路");
    expect(hr.allowed).toBe(false);
    expect(hr.category).toBe("HOT_RUNNER_BOUNDARY");
    expect(hr.reply).toContain("3D 切体");
  });

  it("blocks unknown materials (PEEK / LCP) without fabricating shrinkage or flow ratios", () => {
    const guard = checkIntentGuard("开发一款航空连接器，材料用 PEEK，尺寸 80x40x20mm，壁厚 2mm");
    expect(guard.allowed).toBe(false);
    expect(guard.category).toBe("UNKNOWN_MATERIAL");

    const directEval = evaluateNode1Dfm({
      partName: "特种支架",
      material: "PPSU",
      dimensionsMm: { length: 100, width: 60, height: 20 },
      nominalWallMm: 2.0,
      minWallMm: 1.8,
      maxWallMm: 2.2,
      draftAngleDeg: 1.5,
      ribThicknessMm: 1.0,
      ribHeightMm: 4.0,
      innerFilletMm: 1.0,
      annualVolume: 50000,
    });
    expect(directEval.unknownMaterialError).toContain("PPSU");
    expect(directEval.deliverable).toBeNull();
  });

  it("rejects physically impossible inputs (negative wall, min > max, extreme 50mm wall)", () => {
    const res = evaluateNode1Dfm({
      partName: "异常件",
      material: "ABS",
      dimensionsMm: { length: 120, width: 80, height: -10 },
      nominalWallMm: 2.5,
      minWallMm: 4.0,
      maxWallMm: 2.0,
      draftAngleDeg: -1,
      ribThicknessMm: 1,
      ribHeightMm: 4,
      innerFilletMm: 1,
      annualVolume: 10000,
    });
    expect(res.invalidInputErrors.length).toBeGreaterThanOrEqual(3);
    expect(res.deliverable).toBeNull();
  });

  it("extracts only explicitly stated fields locally without inventing missing fields", () => {
    const partial = extractPartSpecLocally(
      "产品名称：车灯支架，材料 PA66+30%GF，尺寸 240x120x45mm，壁厚 2.2-2.8mm，年产 40万件"
    );
    expect(partial.partName).toBe("车灯支架");
    expect(partial.material).toBe("PA66+30%GF");
    expect(partial.dimensionsMm).toEqual({ length: 240, width: 120, height: 45 });
    expect(partial.minWallMm).toBe(2.2);
    expect(partial.maxWallMm).toBe(2.8);
    expect(partial.annualVolume).toBe(400000);
    // Unmentioned fields MUST stay undefined (zero hallucination!)
    expect(partial.draftAngleDeg).toBeUndefined();
    expect(partial.ribThicknessMm).toBeUndefined();
    expect(partial.innerFilletMm).toBeUndefined();

    // Verify natural-language automotive cowl grille extraction (material, tolerance, 16 doghouses, CATIA)
    const cowlNl = extractPartSpecLocally(
      "开发汽车前窗盖，材料 PP+EPDM-TD20，1460x260x85mm，壁厚 2.6mm，面差 ±0.20mm，底部 16个狗窝，对标 CATIA"
    );
    expect(cowlNl.productCategory).toBe("automotive_cowl_grille");
    expect(cowlNl.material).toBe("PP+EPDM-TD20");
    expect(cowlNl.targetToleranceMm).toBe(0.2);
    expect(cowlNl.cadPlugin).toBe("CATIA_CAA");
    expect(cowlNl.undercuts?.[0].quantity).toBe(16);
  });
});
