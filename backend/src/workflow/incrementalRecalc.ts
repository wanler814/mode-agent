import {
  NODE_ORDER,
  type CadPluginTarget,
  type DiffChange,
  type NodeId,
  type NodeOverrides,
  type PartSpec,
  type RiskLevel,
  type WorkflowSession,
} from "@mold-agent/shared";
import {
  createChatMessage,
  getExecutedFrontierIndex,
  mergePartSpec,
  recordSnapshot,
  runWorkflowFrom,
} from "./stateMachine.js";

interface SnapshotSummary {
  node1WallRatio?: string;
  node1Draft?: string;
  node1Parting?: string;
  node2Plugin?: string;
  node2Mech?: string;
  node3Eject?: string;
  node4Cooling?: string;
  node4Plugin?: string;
  node5Runner?: string;
  node5Gates?: string;
  node6ReliefVent?: string;
  node6Steel?: string;
  node6BomCount?: string;
}

function captureSummary(session: WorkflowSession): SnapshotSummary {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const pluginName = (p: "VTE" | "YANXIU" | "CATIA_CAA") =>
    p === "VTE" ? "维特 VTE" : p === "YANXIU" ? "燕秀 UG" : "CATIA CAA";

  const openFaults = n1?.formingParting.partingFaults.filter((f) => f.status === "OPEN").length ?? 0;

  return {
    node1WallRatio: n1 ? `${n1.wallUniformityRatio.toFixed(2)}:1 (${n1.nominalWallMm}mm)` : undefined,
    node1Draft: n1 ? `${n1.draftAngleDeg}° / 需≥${n1.requiredDraftDeg}°` : undefined,
    node1Parting: n1
      ? openFaults > 0
        ? `分模 ${openFaults} 处缝隙待修 | 料块+${n1.formingParting.coreCavityBlockMm.stockMarginMm}mm`
        : `拆分体闭合就绪 | ${n1.formingParting.moldBaseModel}`
      : undefined,
    node2Plugin: n2 ? pluginName(n2.cadPlugin) : undefined,
    node2Mech: n2
      ? n2.mechanisms.map((m) => `${m.undercutName}:${m.mechanismLabel}(W${m.headWidthMm})`).join("; ") || "直开模"
      : undefined,
    node3Eject: n3
      ? `共用顶距 ${n3.sharedEjectionStrokeMm}mm | Ø${n3.pinDiameterMm}顶杆 | ${n3.ejectionLabel}`
      : undefined,
    node4Cooling: n4
      ? `Ø${n4.cooling.channelDiameterMm}mm · 间距${n4.cooling.pitchMm}mm · ${n4.cooling.loopCount}回路 · ${n4.inclinedChannels.length}斜水路`
      : undefined,
    node4Plugin: n4 ? pluginName(n4.cadPlugin) : undefined,
    node5Runner: n5?.runnerLabel,
    node5Gates: n5 ? `${n5.minGateCount} 点 / 1出${n5.cavityCount}` : undefined,
    node6ReliefVent: n6
      ? `避空${n6.partingRelief.offsetFromPartMm}mm切${n6.partingRelief.cutDepthMm}mm → 一级${n6.venting.primaryDepthSi[0]}–${n6.venting.primaryDepthSi[1]}丝`
      : undefined,
    node6Steel: n6 ? `${n6.coreCavitySteel} (HRC ${n6.steelHrc})` : undefined,
    node6BomCount: n6 ? `${n6.bomItems.length} 项` : undefined,
  };
}

function assertPositiveFinite(
  patch: Record<string, unknown>,
  keys: Array<[string, string]>
): void {
  for (const [key, label] of keys) {
    if (patch[key] !== undefined) {
      const n = Number(patch[key]);
      if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`参数「${label}」必须为大于 0 的有效数值，当前输入无效。`);
      }
      patch[key] = n;
    }
  }
}

export function applyNodeOverrideAndRecalculate(
  session: WorkflowSession,
  nodeId: NodeId,
  rawPatch: Record<string, unknown>
): WorkflowSession {
  const patch = { ...rawPatch };
  assertPositiveFinite(patch, [
    ["nominalWallMm", "公称壁厚"],
    ["minWallMm", "最小壁厚"],
    ["maxWallMm", "最大壁厚"],
    ["stockMarginMm", "模仁料块单边余量"],
    ["sliderHeadWidthMm", "滑块头部宽度"],
    ["sliderAngleDeg", "斜导柱倾角"],
    ["lifterHeadWidthMm", "斜顶头部宽度"],
    ["sharedEjectionStrokeMm", "全模共用顶出距离"],
    ["pinDiameterMm", "主力顶杆直径"],
    ["channelDiameterMm", "冷却水路管径"],
    ["safeClearanceMm", "安全避让距离"],
    ["cavityCount", "型腔穴数"],
    ["annualVolume", "年产量"],
    ["partingReliefOffsetMm", "分型面封胶宽"],
    ["primaryVentSiLow", "一级排气深度(丝)"],
  ]);
  if (patch.draftAngleDeg !== undefined) {
    const d = Number(patch.draftAngleDeg);
    if (!Number.isFinite(d) || d < 0) {
      throw new Error("参数「设计拔模斜度」必须为 ≥ 0 的有效数值。");
    }
    patch.draftAngleDeg = d;
  }

  const targetIdx = NODE_ORDER.indexOf(nodeId);
  // Strict frontier boundary: ONLY recalculate up through already-executed nodes! Never sneak ahead!
  const currentFrontier = getExecutedFrontierIndex(session);
  const maxRecalcIdx = Math.max(targetIdx, currentFrontier);

  const before = captureSummary(session);
  const preservedNodes = NODE_ORDER.slice(0, targetIdx);
  const recalculatedNodes = NODE_ORDER.slice(targetIdx, maxRecalcIdx + 1);

  for (const nid of recalculatedNodes) {
    session.approvedNodes[nid] = false;
  }

  if (nodeId === "node1") {
    const existingFixed = new Set(session.nodeOverrides.node1?.fixedPartingFaultIds ?? []);
    const existingConfigs = { ...(session.nodeOverrides.node1?.partingFaultConfigs ?? {}) };

    if (patch.fixAllPartingFaults === true) {
      const allIds = session.nodes.node1.deliverable?.formingParting.partingFaults.map((f) => f.id) ?? [];
      for (const fid of allIds) existingFixed.add(fid);
      delete patch.fixAllPartingFaults;
      patch.fixedPartingFaultIds = Array.from(existingFixed);
    } else if (typeof patch.fixPartingFaultId === "string") {
      existingFixed.add(patch.fixPartingFaultId);
      delete patch.fixPartingFaultId;
      patch.fixedPartingFaultIds = Array.from(existingFixed);
    } else if (typeof patch.unfixPartingFaultId === "string") {
      existingFixed.delete(patch.unfixPartingFaultId);
      delete patch.unfixPartingFaultId;
      patch.fixedPartingFaultIds = Array.from(existingFixed);
    }

    if (patch.updatePartingFaultConfig && typeof patch.updatePartingFaultConfig === "object") {
      const cfg = patch.updatePartingFaultConfig as {
        faultId: string;
        method: "扩大面缝合" | "拉伸曲面重构" | "桥接补孔";
        toleranceMm: number;
      };
      if (cfg.faultId) {
        existingConfigs[cfg.faultId] = { method: cfg.method, toleranceMm: Number(cfg.toleranceMm) || 0.01 };
      }
      delete patch.updatePartingFaultConfig;
      patch.partingFaultConfigs = existingConfigs;
    }

    const cleanPatch = patch as Partial<PartSpec> & {
      fixedPartingFaultIds?: string[];
      partingFaultConfigs?: Record<string, { method: "扩大面缝合" | "拉伸曲面重构" | "桥接补孔"; toleranceMm: number }>;
      stockMarginMm?: number;
      moldStandard?: "LKM" | "HASCO" | "DME";
      moldAxisDir?: "+Z" | "-Z";
      holePatchPriority?: "扩大面优先" | "拉伸面优先";
    };
    session.partSpec = mergePartSpec(session.partSpec, cleanPatch);
    session.nodeOverrides.node1 = {
      ...(session.nodeOverrides.node1 ?? {}),
      ...cleanPatch,
    };
  } else if (nodeId === "node2") {
    session.nodeOverrides.node2 = {
      ...(session.nodeOverrides.node2 ?? {}),
      ...(patch as NodeOverrides["node2"]),
    };
    if (patch.cadPlugin) {
      session.cadPlugin = patch.cadPlugin as CadPluginTarget;
      session.partSpec.cadPlugin = patch.cadPlugin as CadPluginTarget;
      session.nodeOverrides.node4 = {
        ...(session.nodeOverrides.node4 ?? {}),
        cadPlugin: patch.cadPlugin as CadPluginTarget,
      };
    }
  } else if (nodeId === "node3") {
    session.nodeOverrides.node3 = {
      ...(session.nodeOverrides.node3 ?? {}),
      ...(patch as NodeOverrides["node3"]),
    };
  } else if (nodeId === "node4") {
    session.nodeOverrides.node4 = {
      ...(session.nodeOverrides.node4 ?? {}),
      ...(patch as NodeOverrides["node4"]),
    };
    if (patch.cadPlugin) {
      session.cadPlugin = patch.cadPlugin as CadPluginTarget;
      session.partSpec.cadPlugin = patch.cadPlugin as CadPluginTarget;
    }
  } else if (nodeId === "node5") {
    session.nodeOverrides.node5 = {
      ...(session.nodeOverrides.node5 ?? {}),
      ...(patch as NodeOverrides["node5"]),
    };
  } else if (nodeId === "node6") {
    session.nodeOverrides.node6 = {
      ...(session.nodeOverrides.node6 ?? {}),
      ...(patch as NodeOverrides["node6"]),
    };
  }

  runWorkflowFrom(session, nodeId, { maxNodeIndex: maxRecalcIdx });
  const after = captureSummary(session);

  const pairs: Array<{ key: keyof SnapshotSummary; nodeId: NodeId; label: string }> = [
    { key: "node1WallRatio", nodeId: "node1", label: "壁厚均匀度" },
    { key: "node1Draft", nodeId: "node1", label: "拔模斜度" },
    { key: "node1Parting", nodeId: "node1", label: "分型分模与模架" },
    { key: "node2Plugin", nodeId: "node2", label: "外挂目标平台" },
    { key: "node2Mech", nodeId: "node2", label: "抽芯机构方案" },
    { key: "node3Eject", nodeId: "node3", label: "共用顶距与顶出" },
    { key: "node4Cooling", nodeId: "node4", label: "冷却水路与斜水路" },
    { key: "node4Plugin", nodeId: "node4", label: "水路外挂平台" },
    { key: "node5Runner", nodeId: "node5", label: "热流道/浇注形式" },
    { key: "node5Gates", nodeId: "node5", label: "浇口点数与穴数" },
    { key: "node6ReliefVent", nodeId: "node6", label: "分型避空与排气" },
    { key: "node6Steel", nodeId: "node6", label: "主模仁钢材" },
    { key: "node6BomCount", nodeId: "node6", label: "BOM 明细项数" },
  ];

  const changes: DiffChange[] = [];
  for (const p of pairs) {
    const b = before[p.key];
    const a = after[p.key];
    if (b !== a && (b !== undefined || a !== undefined)) {
      changes.push({
        nodeId: p.nodeId,
        fieldLabel: p.label,
        before: b ?? "待生成",
        after: a ?? "已挂起待审",
      });
    }
  }

  // Compute explicit engineering feasibility verdict (PASS / WARN / BLOCK)
  const recalcStates = recalculatedNodes.map((nid) => session.nodes[nid]);
  const blockingRisks = recalcStates.flatMap((st) => st.risks.filter((r) => r.severity === "BLOCK"));
  const warningRisks = recalcStates.flatMap((st) => st.risks.filter((r) => r.severity === "WARN"));
  const warnTraces = recalcStates.flatMap((st) => st.formulaTraces.filter((f) => f.status === "WARN"));
  const hasBlockedNode = recalcStates.some(
    (st) => st.status === "BLOCKED" || st.status === "AWAITING_APPROVAL"
  );

  let verdict: RiskLevel = "PASS";
  let verdictTitle = "✅ 改参可行通过（全部确定性规则与下游联动合规）";
  const verdictReasons: string[] = [];

  if (hasBlockedNode || blockingRisks.length > 0) {
    verdict = "BLOCK";
    verdictTitle = `❌ 改参不可行（触发 ${Math.max(1, blockingRisks.length)} 项工程红线，已挂起等待整改或审批）`;
    for (const r of blockingRisks.slice(0, 3)) {
      verdictReasons.push(`${r.title}：${r.recommendedAction}`);
    }
    if (verdictReasons.length === 0 && session.pendingInterrupt) {
      verdictReasons.push(session.pendingInterrupt.description);
    }
  } else if (warningRisks.length > 0 || warnTraces.length > 0) {
    verdict = "WARN";
    const warnCount = warningRisks.length || warnTraces.length;
    verdictTitle = `⚠️ 改参基本可用，但有 ${warnCount} 项工程警示需关注`;
    for (const r of warningRisks.slice(0, 2)) {
      verdictReasons.push(`${r.title} — ${r.recommendedAction}`);
    }
    if (verdictReasons.length === 0) {
      for (const t of warnTraces.slice(0, 2)) {
        verdictReasons.push(`${t.label}：当前 ${t.computedValue}（规范：${t.threshold}）`);
      }
    }
  } else {
    verdictReasons.push(
      `已重算 ${recalculatedNodes.length} 个阶段（上游 ${preservedNodes.length} 个阶段锁定不变），所有壁厚、斜度、顶距、避让及钢材校验均合规通过。`
    );
  }

  const nodeDisplay = session.nodes[nodeId].title;
  const changeDigestLines =
    changes.length > 0
      ? changes.slice(0, 4).map((c) => `• **${c.fieldLabel}**：${c.before} → **${c.after}**`)
      : [`• **${nodeDisplay}** 局部参数已按新值重新校核（核心派生结果无异常偏移）。`];

  const chatBody = [
    `**${verdictTitle}**`,
    ...changeDigestLines,
    ...(verdict !== "PASS" && verdictReasons.length > 0
      ? ["", ...verdictReasons.map((reason) => `📌 **判定依据**：${reason}`)]
      : [`💡 **结论**：当前修改**可以直接采用**并继续推进后续设计。`]),
  ].join("\n");

  const badgeLabel =
    verdict === "PASS"
      ? "改参可行 · 通过"
      : verdict === "WARN"
        ? "改参可用 · 有警示"
        : "改参不可行 · 红线拦截";

  session.lastRecalcDiff = {
    triggeredNodeId: nodeId,
    triggeredAt: new Date().toISOString(),
    verdict,
    verdictTitle,
    verdictReasons,
    summary: verdictTitle,
    preservedNodes,
    recalculatedNodes,
    changes,
  };

  recordSnapshot(session, `${nodeId.toUpperCase()} 局部改参 (${changes[0]?.fieldLabel ?? "参数更新"})`, nodeId);

  session.messages.push(createChatMessage("system", chatBody, badgeLabel, verdict));

  return session;
}
