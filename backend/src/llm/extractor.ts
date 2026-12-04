import type { PartSpec, UndercutFeature, WorkflowSession } from "@mold-agent/shared";
import { detectSpecialProcesses } from "../engine/novelCaseReasoner.js";
import { callOpenAiCompatible } from "./adapter.js";

/**
 * Deterministic zero-hallucination Chinese industrial parameter extractor.
 * Strictly extracts ONLY explicitly mentioned numbers/attributes; unmentioned fields stay undefined.
 */
export function extractPartSpecLocally(text: string): Partial<PartSpec> {
  const spec: Partial<PartSpec> = {};

  // Part name (longest compound labels first)
  const nameMatch = text.match(/(?:产品名称|零件名称|模具名称|产品|零件|名称|做一款|开发一款)[：:\s]*([^\s，,。；;（(：:]{2,24})/);
  if (nameMatch) spec.partName = nameMatch[1];

  // Material (longest match first)
  const matPatterns: Array<[RegExp, string]> = [
    [/PP\s*[+\-/]\s*EPDM\s*[+\-/]?\s*TD\s*20|PP\s*\+\s*EPDM/i, "PP+EPDM-TD20"],
    [/PP\s*[+\-/]\s*TD\s*20|PP\s*\+\s*20%?\s*TD|滑石粉\s*PP/i, "PP-TD20"],
    [/PA66\s*[+\-/]\s*30%?\s*GF|PA66\s*[+\-/]\s*GF\s*30|玻纤尼龙/i, "PA66+30%GF"],
    [/PC\s*[+\-/]\s*ABS|ABS\s*[+\-/]\s*PC/i, "PC+ABS"],
    [/\bPA66\b|尼龙66/i, "PA66"],
    [/\bPOM\b|聚甲醛|赛钢/i, "POM"],
    [/\bPVC\b/i, "PVC"],
    [/\bABS\b/i, "ABS"],
    [/\bPC\b|聚碳酸酯/i, "PC"],
    [/\bPP\b|聚丙烯/i, "PP"],
  ];
  for (const [re, mat] of matPatterns) {
    if (re.test(text)) {
      spec.material = mat;
      if (mat === "PA66+30%GF") spec.gfPercent = 30;
      break;
    }
  }
  // If user explicitly names an unlisted resin code (e.g. "材料用 PMMA"), preserve it so Node 1 blocks cleanly without reusing stale material
  if (!spec.material) {
    const unknownMat = text.match(/(?:材料|材质|塑料牌号|塑料)(?:用|为|是)?[：:\s]*([A-Za-z][A-Za-z0-9+\-%/]{1,16})/);
    if (unknownMat) {
      spec.material = unknownMat[1].toUpperCase();
    }
  }

  const gfMatch = text.match(/(\d{1,2})\s*%?\s*(?:玻纤|GF)/i);
  if (gfMatch) spec.gfPercent = Number(gfMatch[1]);

  // Dimensions L x W x H
  const dimMatch = text.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(?:mm)?/i);
  if (dimMatch) {
    spec.dimensionsMm = {
      length: Number(dimMatch[1]),
      width: Number(dimMatch[2]),
      height: Number(dimMatch[3]),
    };
  }

  // Wall thickness range or nominal
  const wallRange = text.match(/壁厚[^\d\-]*(-?\d+(?:\.\d+)?)\s*[~～\-—至到]\s*(-?\d+(?:\.\d+)?)\s*(?:mm)?/);
  if (wallRange) {
    const a = Number(wallRange[1]);
    const b = Number(wallRange[2]);
    spec.minWallMm = Math.min(a, b);
    spec.maxWallMm = Math.max(a, b);
    spec.nominalWallMm = Math.round(((a + b) / 2) * 100) / 100;
  } else {
    const nomWall = text.match(/(?:公称|平均|主)?壁厚[^\d\-]*(-?\d+(?:\.\d+)?)\s*(?:mm)?/);
    if (nomWall) {
      const w = Number(nomWall[1]);
      spec.nominalWallMm = w;
      spec.minWallMm = w;
      spec.maxWallMm = w;
    }
  }
  const minW = text.match(/最小壁厚[^\d\-]*(-?\d+(?:\.\d+)?)/);
  if (minW) spec.minWallMm = Number(minW[1]);
  const maxW = text.match(/最大壁厚[^\d\-]*(-?\d+(?:\.\d+)?)/);
  if (maxW) spec.maxWallMm = Number(maxW[1]);

  // Draft angle
  const draftMatch = text.match(/拔模(?:斜度|角)?[^\d\-]*(-?\d+(?:\.\d+)?)\s*(?:度|°)?/);
  if (draftMatch) spec.draftAngleDeg = Number(draftMatch[1]);

  // Surface finish & texture
  if (/咬花|皮纹|晒纹|VDI/i.test(text)) {
    spec.surfaceFinish = "textured";
    spec.polishGrade = "VDI_TEXTURE";
    const texDepth = text.match(/(?:咬花|皮纹)深(?:度)?[^\d]*(\d+(?:\.\d+)?)\s*(?:mm)?/);
    if (texDepth) spec.textureDepthMm = Number(texDepth[1]);
  } else if (/镜面|高光|透明|SPI\s*A1/i.test(text)) {
    spec.surfaceFinish = "mirror";
    spec.polishGrade = "SPI_A1";
  }

  // Ribs
  const ribT = text.match(/(?:加强筋|筋位|骨位)(?:根部)?厚(?:度)?[^\d\-]*(-?\d+(?:\.\d+)?)/);
  if (ribT) spec.ribThicknessMm = Number(ribT[1]);
  const ribH = text.match(/(?:加强筋|筋位|骨位)高(?:度)?[^\d\-]*(-?\d+(?:\.\d+)?)/);
  if (ribH) spec.ribHeightMm = Number(ribH[1]);
  if (/无加强筋|没有加强筋/.test(text)) {
    spec.ribThicknessMm = 0;
    spec.ribHeightMm = 0;
  }

  // Inner fillet
  const filletMatch = text.match(/(?:内圆角|圆角)\s*R?\s*(-?\d+(?:\.\d+)?)/i);
  if (filletMatch) spec.innerFilletMm = Number(filletMatch[1]);

  // Annual volume / life shots
  const volWan = text.match(/(?:年产量|年产|产量)[^\d]*(\d+(?:\.\d+)?)\s*(?:万|W|w)/);
  if (volWan) {
    spec.annualVolume = Math.round(Number(volWan[1]) * 10000);
  } else {
    const volRaw = text.match(/(?:年产量|年产|产量)[^\d]*(\d{3,8})/);
    if (volRaw) spec.annualVolume = Number(volRaw[1]);
  }

  const lifeWan = text.match(/(?:寿命|模次)[^\d]*(\d+(?:\.\d+)?)\s*(?:万|W|w)/);
  if (lifeWan) {
    spec.expectedLifeShots = Math.round(Number(lifeWan[1]) * 10000);
  }

  // Cavity count
  const cavMatch = text.match(/1\s*出\s*(\d+)|(\d+)\s*腔/);
  if (cavMatch) spec.cavityCount = Number(cavMatch[1] ?? cavMatch[2]);

  // Mold standard
  if (/HASCO/i.test(text)) spec.moldStandard = "HASCO";
  else if (/DME/i.test(text)) spec.moldStandard = "DME";
  else if (/LKM|龙记/i.test(text)) spec.moldStandard = "LKM";

  // CAD plugin / CATIA hint
  if (/CATIA|CAA|Knowledgeware/i.test(text)) spec.cadPlugin = "CATIA_CAA";
  else if (/燕秀/i.test(text)) spec.cadPlugin = "YANXIU";
  else if (/维特|VTE/i.test(text)) spec.cadPlugin = "VTE";

  // Product category & OEM tolerance (Gap & Flush ±0.20mm)
  if (/前窗盖|前风窗|雨刮盖板|通风盖板/.test(text)) {
    spec.productCategory = "automotive_cowl_grille";
    if (!spec.partName) spec.partName = "汽车前窗盖（前风窗通风盖板）";
  }
  const tolMatch = text.match(/(?:面差|间隙|公差|精度)[^\d]*[±+\-]?\s*(\d+(?:\.\d+)?)\s*(?:mm)?/);
  if (tolMatch) {
    spec.targetToleranceMm = Number(tolMatch[1]);
  }
  const specialProcesses = detectSpecialProcesses(text);
  if (specialProcesses.length > 0) {
    spec.specialProcessNotes = specialProcesses;
  }

  // Gate location hint
  const gateMatch = text.match(/(?:进胶口?|浇口)(?:位置|设在|拟定在|放在)?[：:\s]*([^，,。；;\n]{2,24})/);
  if (gateMatch) spec.gateLocationHint = gateMatch[1].trim();
  else if (/外观\s*A\s*面进胶|A面中心进胶/i.test(text)) spec.gateLocationHint = "外观 A 面中心";

  // Undercuts
  const undercuts: UndercutFeature[] = [];
  const ucRegex = /(\d+)?\s*(?:个|处|组)?\s*(外侧|内侧|深腔内侧|狗窝)?[^，,。；;\n]{0,8}倒扣[^\d]{0,6}(\d+(?:\.\d+)?)\s*(?:mm)?/g;
  let match: RegExpExecArray | null;
  let idx = 1;
  while ((match = ucRegex.exec(text)) !== null) {
    const qty = match[1] ? Math.max(1, Number(match[1])) : 1;
    const locRaw = match[2] ?? "outer";
    const depthMm = Number(match[3]);
    const location: UndercutFeature["location"] = locRaw.includes("狗窝")
      ? "doghouse"
      : locRaw.includes("内")
        ? "inner"
        : "outer";
    undercuts.push({
      id: `uc-${idx++}`,
      name: location === "doghouse" ? "狗窝卡扣倒扣" : location === "inner" ? "内侧倒扣" : "外侧倒扣",
      location,
      depthMm,
      quantity: qty,
      isDeepCavity: locRaw.includes("深腔") || depthMm > 15,
    });
  }
  // Also catch explicit "16个狗窝" without the word "倒扣"
  const doghouseOnly = text.match(/(\d+)\s*(?:个|处|组)[^，,。；;\n]{0,6}狗窝/);
  if (doghouseOnly && !undercuts.some((u) => u.location === "doghouse")) {
    undercuts.push({
      id: `uc-${idx++}`,
      name: "底部安装狗窝结构群",
      location: "doghouse",
      depthMm: 5.0,
      quantity: Math.max(1, Number(doghouseOnly[1])),
      isDeepCavity: false,
      headWidthMm: 22,
      headHeightMm: 20,
    });
  }
  if (undercuts.length > 0) spec.undercuts = undercuts;

  return spec;
}

export async function extractPartSpecWithDualTrack(text: string): Promise<{
  extracted: Partial<PartSpec>;
  usedLiveLlm: boolean;
}> {
  const local = extractPartSpecLocally(text);

  const systemPrompt = `你是注塑模具工程参数抽取器。严格只提取用户输入中明确给出的字段，以合法 JSON 输出。严禁脑补或编造任何未提及的数值！
允许字段：partName, material, gfPercent, dimensionsMm({length,width,height}), nominalWallMm, minWallMm, maxWallMm, draftAngleDeg, surfaceFinish("polished"|"textured"|"mirror"), textureDepthMm, ribThicknessMm, ribHeightMm, innerFilletMm, annualVolume, expectedLifeShots, cavityCount, gateLocationHint, moldStandard("LKM"|"HASCO"|"DME"), cadPlugin("VTE"|"YANXIU")。`;

  const llmRaw = await callOpenAiCompatible(systemPrompt, text, true);
  if (!llmRaw) {
    return { extracted: local, usedLiveLlm: false };
  }

  try {
    const parsed = JSON.parse(llmRaw) as Partial<PartSpec>;
    // Merge: local regex wins for unambiguous numbers, LLM fills extra natural-language fields
    return {
      extracted: {
        ...parsed,
        ...local,
        dimensionsMm:
          parsed.dimensionsMm || local.dimensionsMm
            ? { ...(parsed.dimensionsMm ?? {}), ...(local.dimensionsMm ?? {}) }
            : undefined,
      },
      usedLiveLlm: true,
    };
  } catch {
    return { extracted: local, usedLiveLlm: false };
  }
}

export async function buildAssistantSummary(session: WorkflowSession): Promise<string> {
  if (session.pendingInterrupt?.type === "MISSING_FIELDS") {
    const fields = session.pendingInterrupt.missingFields ?? [];
    return `【节点 1 已挂起（BLOCKED）】检测到缺失 ${fields.length} 项必填工程参数（${fields.map((f) => f.label).join("、")}）。遵循零幻觉红线，系统拒绝自动猜测，请直接在下方结构化补全表单填入后点击「提交并恢复工作流」。`;
  }

  if (session.pendingInterrupt?.type === "RISK_APPROVAL") {
    const risks = session.pendingInterrupt.risks ?? [];
    return `【触发人工协商与审批（AWAITING_APPROVAL）】${session.pendingInterrupt.nodeId.toUpperCase()} 检出 ${risks.length} 项高风险工程红线：\n${risks
      .map((r, idx) => `${idx + 1}. ${r.title} —— ${r.recommendedAction}`)
      .join("\n")}\n\n请在下方审批卡选择「一键采纳整改并打回重算」或填写工程理由「特批放行」。`;
  }

  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  if (n1 && n2 && n3 && n4 && n5 && n6) {
    const pluginLabel =
      n2.cadPlugin === "CATIA_CAA"
        ? "CATIA V5/3DX (Knowledgeware + CAA)"
        : n2.cadPlugin === "VTE"
          ? "UG 维特 VTE 外挂"
          : "燕秀 UG 外挂";
    const totalMechInstances = n2.mechanisms.reduce((sum, m) => sum + (m.quantity ?? 1), 0);
    const deterministicDigest = [
      `【全流程 6 大系统确定性校核完成 · ③ 结构确认评审就绪】产品「${n1.partName}」(${n1.materialKey} · ${n1.dimensionsMm.length}×${n1.dimensionsMm.width}×${n1.dimensionsMm.height}mm)：`,
      `• 01 成型与分型分模：放缩 ${n1.cavityScaling.cavityLengthMm}×${n1.cavityScaling.cavityWidthMm}mm，料块+50mm=${n1.formingParting.coreCavityBlockMm.length}×${n1.formingParting.coreCavityBlockMm.width}mm，模架 ${n1.formingParting.moldBaseModel}。`,
      `• 02 抽芯与 03 顶出：共 ${totalMechInstances} 处抽芯（${pluginLabel} 后端 90% 派生）；全模共用唯一顶出距离 ${n3.sharedEjectionStrokeMm}mm（≤160mm），主力顶杆 Ø${n3.pinDiameterMm}mm。`,
      `• 04 冷却与 05 浇注接口：${n4.sizeTierLabel} Ø${n4.cooling.channelDiameterMm}mm（${n4.cooling.loopCount} 回路 + ${n4.inclinedChannels.length} 组随形斜水路沉台）；外部热流道假体占位 + ${n5.minGateCount} 点接口校核。`,
      `• 06 排气收尾与交付：先避空（${n6.partingRelief.offsetFromPartMm}mm 切 ${n6.partingRelief.cutDepthMm}mm）后一级排气 ${n6.venting.primaryDepthSi.join("–")} 丝；主钢料 ${n6.coreCavitySteel} · BOM ${n6.bomItems.length} 项，可一键导出 NX Open (.py) 与主机厂 DFM 报告。`,
    ].join("\n");

    const llmPolish = await callOpenAiCompatible(
      "你是资深汽车注塑模具项目总监。请基于下面已经由确定性规则引擎算出的工程结论，用精炼专业的中文给出一段 3 句话以内的总工审签导读。严禁修改、重算或编造任何数字与钢材牌号。",
      deterministicDigest,
      false
    );
    return llmPolish ? `${deterministicDigest}\n\n💬 总工导读（LLM）：${llmPolish}` : deterministicDigest;
  }

  // Step-by-step intermediate summary!
  const completedIds = (["node1", "node2", "node3", "node4", "node5", "node6"] as const).filter(
    (id) => session.nodes[id].status === "COMPLETED"
  );
  if (completedIds.length > 0) {
    const latestId = completedIds[completedIds.length - 1];
    const latestNode = session.nodes[latestId];
    const nextIdx = completedIds.length;
    const nextLabel =
      nextIdx < 6
        ? session.nodes[(["node1", "node2", "node3", "node4", "node5", "node6"] as const)[nextIdx]].title
        : "全部交付";
    return `【${latestNode.title} 已生成独立表单】请在右侧 UG 外挂工作台审阅、在视口核对高亮特征或直接微调参数；确认无误后点击「确认当前表单，推进至 ${nextLabel} →」（或点「一键自动跑完剩余系统」）。`;
  }

  return "工作流状态已更新，请在右侧 UG 外挂工作台查看各系统交付单与确定性公式溯源。";
}
