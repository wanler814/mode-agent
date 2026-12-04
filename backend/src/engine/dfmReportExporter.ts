import { NODE_ORDER, type WorkflowSession } from "@mold-agent/shared";

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates an editable OEM-template DFM & Three-Party Review Report (HTML or Markdown).
 * Supports inline editing (contenteditable) in browser for direct OEM DRE communication and PDF printing.
 */
export function generateOemDfmReport(session: WorkflowSession, format: "html" | "md" = "html"): string {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const allRisks = NODE_ORDER.flatMap((id) => session.nodes[id].risks);
  const majorAlerts = allRisks.filter((r) => r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK");
  const minorIssues = allRisks.filter((r) => r.alertTier !== "EMAIL_TODAY" && r.severity !== "BLOCK");

  if (format === "md") {
    const md: string[] = [
      `# 主机厂注塑模具 DFM 可行性与三方评审报告（可编辑版）`,
      ``,
      `- **工单编号**：${session.sessionId}`,
      `- **零件名称**：${n1?.partName ?? session.title}`,
      `- **材料牌号**：${n1?.materialKey ?? session.partSpec.material ?? "待补全"}`,
      `- **外挂目标平台**：${session.cadPlugin}`,
      `- **生成时间**：${new Date().toLocaleString("zh-CN")}`,
      ``,
      `## 一、 三次三方评审进度（备料 → 粗加工 → 结构确认）`,
      ...session.reviewMilestones.map(
        (m) => `- **${m.orderNo}. ${m.title}**（${m.status}）：${m.summary}`
      ),
      ``,
      `## 二、 风险分级汇总（大问题当天邮件报警 / 小问题并入评审）`,
      `### 🔴 大问题（当天/次日邮件发研发与主机厂 DRE）`,
      ...(majorAlerts.length > 0
        ? majorAlerts.map((r) => `- **[${r.code}] ${r.title}**：${r.detail} → 建议：${r.recommendedAction}`)
        : [`- 当前无阻断级大问题。`]),
      ``,
      `### 🟡 小问题（并入节点评审会沟通）`,
      ...(minorIssues.length > 0
        ? minorIssues.map((r) => `- **[${r.code}] ${r.title}**：${r.detail}`)
        : [`- 当前无遗留警告项。`]),
      ``,
    ];

    if (n1) {
      md.push(
        `## 三、 01 成型与分型分模（含各向异性放缩与分模故障诊断）`,
        `- 产品尺寸：${n1.dimensionsMm.length} × ${n1.dimensionsMm.width} × ${n1.dimensionsMm.height} mm`,
        `- 型腔放缩尺寸：${n1.cavityScaling.cavityLengthMm} × ${n1.cavityScaling.cavityWidthMm} × ${n1.cavityScaling.cavityHeightMm} mm（流动 ${n1.cavityScaling.flowShrinkagePct}% / 垂直 ${n1.cavityScaling.transverseShrinkagePct}%）`,
        `- 公差链：整车 ±${n1.precisionControl.productToleranceMm}mm → 模具 CNC 1/3 公差 ±${n1.precisionControl.moldCncToleranceMm}mm（${n1.precisionControl.dinGrade}）`,
        `- 模仁料块（单边 +${n1.formingParting.coreCavityBlockMm.stockMarginMm}mm）：${n1.formingParting.coreCavityBlockMm.length} × ${n1.formingParting.coreCavityBlockMm.width} × ${n1.formingParting.coreCavityBlockMm.height} mm → 模架 ${n1.formingParting.moldBaseModel}`,
        `- 分模 AI 排错（替代人工二分法）：${n1.formingParting.partingFaults.map((f) => `${f.zoneName}(${f.status})`).join("；") || "无故障点"}`,
        ``
      );
    }
    if (n2) {
      md.push(
        `## 四、 02 抽芯系统`,
        ...n2.mechanisms.map(
          (m) => `- ${m.undercutName}（${m.mechanismLabel} × ${m.quantity}）：行程 ${m.strokeMm}mm，头部 W${m.headWidthMm}×H${m.headHeightMm}mm`
        ),
        ``
      );
    }
    if (n3) {
      md.push(
        `## 五、 03 顶出系统`,
        `- 全模共用唯一顶出距离：**${n3.sharedEjectionStrokeMm} mm**（上限 ${n3.maxStrokeLimitMm}mm）`,
        `- 主力顶杆：Ø${n3.pinDiameterMm}mm；${n3.resetAndLimit.safetyInterlock}`,
        ``
      );
    }
    if (n4) {
      md.push(
        `## 六、 04 冷却系统`,
        `- 管径分级：${n4.sizeTierLabel}；主水路 Ø${n4.cooling.channelDiameterMm}mm，距产品 ${n4.cooling.wallDistanceMm}mm，间距 ${n4.cooling.pitchMm}mm，${n4.cooling.loopCount} 回路`,
        `- 随形斜水路：${n4.inclinedChannels.length} 组（均配置斜孔平底沉台防钻偏）`,
        ``
      );
    }
    if (n5) {
      md.push(
        `## 七、 05 浇注系统（外部供应商接口）`,
        `- ${n5.externalBoundaryNote}`,
        `- 假体占位：${n5.dummyBodyPlaceholderSpec}；推荐进胶点数：${n5.minGateCount} 点`,
        ``
      );
    }
    if (n6) {
      md.push(
        `## 八、 06 排气收尾与主钢料 BOM`,
        `- 先避空后排气：距产品 ${n6.partingRelief.offsetFromPartMm}mm 切 ${n6.partingRelief.cutDepthMm}mm → 一级微缝 ${n6.venting.primaryDepthSi[0]}–${n6.venting.primaryDepthSi[1]} 丝 → 二级间距 ${n6.venting.secondaryPitchMm[0]}–${n6.venting.secondaryPitchMm[1]}mm`,
        `- 主模仁钢材：${n6.coreCavitySteel} (HRC ${n6.steelHrc})，预估重 ${n6.estimatedSteelWeightKg}kg，BOM 共 ${n6.bomItems.length} 项。`,
        ``
      );
    }
    return md.join("\n");
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>主机厂 DFM 可行性与三方评审报告 - ${escHtml(n1?.partName ?? session.title)}</title>
<style>
  body { font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 24px; line-height: 1.55; }
  .sheet { max-width: 980px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 28px 34px; box-shadow: 0 2px 10px rgba(15,23,42,.05); }
  .toolbar { display: flex; justify-content: space-between; align-items: center; background: #eff6ff; border: 1px solid #bfdbfe; padding: 10px 16px; border-radius: 8px; margin-bottom: 18px; font-size: 13px; color: #1e3a8a; }
  .btn { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: 600; }
  h1 { font-size: 22px; margin: 0 0 6px; color: #0f172a; }
  h2 { font-size: 15px; margin: 22px 0 8px; padding-left: 10px; border-left: 4px solid #2563eb; color: #1e293b; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 10px; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; color: #334155; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .b-red { background: #fee2e2; color: #b91c1c; }
  .b-amber { background: #fef3c7; color: #b45309; }
  .b-green { background: #dcfce7; color: #15803d; }
  [contenteditable="true"] { outline: none; border-radius: 4px; }
  [contenteditable="true"]:hover { background: #f8fafc; box-shadow: inset 0 0 0 1px #cbd5e1; }
  @media print { .toolbar { display: none; } body { background: #fff; padding: 0; } .sheet { border: none; box-shadow: none; } }
</style>
</head>
<body>
<div class="sheet">
  <div class="toolbar">
    <span>📝 <strong>主机厂可编辑模板</strong>：点击正文任意表格或意见栏即可直接修改文字，确认后点击右侧打印/另存为 PDF 提交 DRE 评审。</span>
    <button class="btn" onclick="window.print()">打印 / 导出 PDF</button>
  </div>
  <h1 contenteditable="true">主机厂注塑模具 DFM 可行性与三方评审报告</h1>
  <div style="font-size:12px;color:#475569;margin-bottom:14px;">
    工单：<strong>${escHtml(session.sessionId)}</strong> · 零件：<strong>${escHtml(n1?.partName ?? session.title)}</strong> · 材料：<strong>${escHtml(n1?.materialKey ?? session.partSpec.material ?? "-")}</strong> · 外挂平台：<strong>${escHtml(session.cadPlugin)}</strong>
  </div>

  <h2>一、三次三方评审进度（备料 → 粗加工 → 结构确认）</h2>
  <table>
    <thead><tr><th>阶段</th><th>评审里程碑</th><th>触发条件</th><th>状态</th><th>评审结论（可编辑）</th></tr></thead>
    <tbody>
      ${session.reviewMilestones
        .map(
          (m) => `<tr>
        <td>#${m.orderNo}</td>
        <td><strong>${escHtml(m.title)}</strong></td>
        <td>${escHtml(m.triggerGate)}</td>
        <td><span class="badge ${m.status === "READY" || m.status === "SIGNED_OFF" ? "b-green" : "b-amber"}">${m.status === "READY" ? "已就绪可评审" : m.status === "SIGNED_OFF" ? "已签发" : "待前置完成"}</span></td>
        <td contenteditable="true">${escHtml(m.summary)}</td>
      </tr>`
        )
        .join("")}
    </tbody>
  </table>

  <h2>二、风险分级清单（大问题当天/次日邮件报警 vs 小问题并入评审）</h2>
  <table>
    <thead><tr><th>报警级别</th><th>所属系统</th><th>风险项</th><th>工程说明与对策（可编辑）</th></tr></thead>
    <tbody>
      ${
        allRisks.length > 0
          ? allRisks
              .map(
                (r) => `<tr>
            <td><span class="badge ${r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK" ? "b-red" : "b-amber"}">${r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK" ? "🔴 大问题·当天邮件报警" : "🟡 小问题·并入评审"}</span></td>
            <td>${escHtml(r.nodeId.toUpperCase())}</td>
            <td><strong>${escHtml(r.title)}</strong></td>
            <td contenteditable="true">${escHtml(r.detail)}<br/><em>对策：${escHtml(r.recommendedAction)}</em></td>
          </tr>`
              )
              .join("")
          : `<tr><td colspan="4" contenteditable="true">✅ 当前已完成节点未检出阻断级红线风险，可按计划推进三方评审。</td></tr>`
      }
    </tbody>
  </table>

  <h2>三、六大模具系统核心工程参数汇总</h2>
  <table>
    <thead><tr><th>系统</th><th>关键确定性参数与 AI 排错结果</th><th>工程师审签备注（可编辑）</th></tr></thead>
    <tbody>
      <tr><td><strong>01 成型与分型分模</strong></td><td>${
        n1
          ? `放缩 ${n1.cavityScaling.cavityLengthMm}×${n1.cavityScaling.cavityWidthMm}×${n1.cavityScaling.cavityHeightMm}mm；公差 ±${n1.precisionControl.productToleranceMm}→±${n1.precisionControl.moldCncToleranceMm}mm；料块+50mm ${n1.formingParting.coreCavityBlockMm.length}×${n1.formingParting.coreCavityBlockMm.width}mm；分模故障 ${n1.formingParting.partingFaults.filter((f) => f.status === "OPEN").length}/${n1.formingParting.partingFaults.length} 待修；模架 ${escHtml(n1.formingParting.moldBaseModel)}`
          : "待执行"
      }</td><td contenteditable="true">确认开模方向 Z 轴及斜率分色，核准分型面补孔方式。</td></tr>
      <tr><td><strong>02 抽芯系统</strong></td><td>${
        n2
          ? `共 ${n2.mechanisms.length} 类 / ${n2.mechanisms.reduce((s, m) => s + m.quantity, 0)} 处抽芯；头部人工确认、后端 90% ${n2.cadPlugin} 派生 ${n2.cadPluginPayload?.derivedParts.length ?? 0} 项`
          : "待执行"
      }</td><td contenteditable="true">抽芯坐标轴锁定，核准斜顶头尺寸与滑块封胶面。</td></tr>
      <tr><td><strong>03 顶出系统</strong></td><td>${
        n3
          ? `全模共用顶出距离 ${n3.sharedEjectionStrokeMm}mm (≤160mm)；主力顶杆 Ø${n3.pinDiameterMm}mm；顶块 ${n3.ejectorBlocks.length} 组；回针+弹簧+未复位禁止合模`
          : "待执行"
      }</td><td contenteditable="true">复核各斜顶独立倾角 ≤12° 及包紧区顶块位置。</td></tr>
      <tr><td><strong>04 冷却系统</strong></td><td>${
        n4
          ? `${escHtml(n4.sizeTierLabel)}；Ø${n4.cooling.channelDiameterMm}mm，距产品 ${n4.cooling.wallDistanceMm}mm，间距 ${n4.cooling.pitchMm}mm，${n4.cooling.loopCount} 回路，${n4.inclinedChannels.length} 组斜水路（均含斜孔沉台）`
          : "待执行"
      }</td><td contenteditable="true">确认避让热流道假体与抽芯滑块，可进入 ② 粗加工评审。</td></tr>
      <tr><td><strong>05 浇注外部接口</strong></td><td>${
        n5
          ? `外部热流道主导；${n5.minGateCount} 点进胶；${escHtml(n5.dummyBodyPlaceholderSpec)}`
          : "待执行"
      }</td><td contenteditable="true">核对热流道供应商切体 3D 与温控走线接口。</td></tr>
      <tr><td><strong>06 排气收尾与 BOM</strong></td><td>${
        n6
          ? `先分型面避空（${n6.partingRelief.offsetFromPartMm}mm 切 ${n6.partingRelief.cutDepthMm}mm）后一级排气 ${n6.venting.primaryDepthSi[0]}–${n6.venting.primaryDepthSi[1]} 丝；钢料 ${n6.coreCavitySteel} (HRC ${n6.steelHrc})；BOM ${n6.bomItems.length} 项`
          : "待执行"
      }</td><td contenteditable="true">确认排气末位与外围件刻字，签发 ③ 结构确认评审。</td></tr>
    </tbody>
  </table>
</div>
</body>
</html>`;
}
