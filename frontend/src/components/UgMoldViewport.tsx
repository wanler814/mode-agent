import { useState } from "react";
import { Box, CheckCircle2, History, Plug, Sparkles } from "lucide-react";
import type { NodeId, WorkflowSession } from "@mold-agent/shared";
import type { CatiaStatusInfo, FreeCadStatusInfo } from "../api/client";
import { UgMold3DViewer } from "./UgMold3DViewer";

interface Props {
  session: WorkflowSession;
  selectedNodeId: NodeId;
  busy: boolean;
  freecadStatus?: FreeCadStatusInfo | null;
  catiaStatus?: CatiaStatusInfo | null;
  onFixAllPartingFaults: () => void;
  onFixSinglePartingFault: (faultId: string) => void;
  onOpenHistoryDrawer: () => void;
  onOpenCatiaDialog?: () => void;
}

export function UgMoldViewport({
  session,
  selectedNodeId,
  busy,
  freecadStatus,
  catiaStatus,
  onFixAllPartingFaults,
  onFixSinglePartingFault,
  onOpenHistoryDrawer,
  onOpenCatiaDialog,
}: Props) {
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const faults = n1?.formingParting.partingFaults ?? [];
  const openFaults = faults.filter((f) => f.status === "OPEN");
  const snapCount = session.snapshots?.length ?? 0;

  // --- Parametric Geometry Computation driven by LIVE engineering parameters ---
  const partL = n1?.dimensionsMm.length ?? 1460;
  const partW = n1?.dimensionsMm.width ?? 260;
  const aspect = Math.max(1.2, Math.min(5.5, partL / Math.max(40, partW)));

  // Part silhouette box inside viewBox 0..720 x 0..225
  const partSvgW = Math.round(Math.min(430, Math.max(240, 210 + aspect * 42)));
  const partSvgH = Math.round(Math.min(92, Math.max(54, partSvgW / (aspect * 0.95))));
  const cx = 365;
  const cy = 112;
  const partX = Math.round(cx - partSvgW / 2);
  const partY = Math.round(cy - partSvgH / 2);

  // Stock margin scales visually with stockMarginMm (30mm..100mm -> 16px..42px)
  const stockMarginMm = n1?.formingParting.coreCavityBlockMm.stockMarginMm ?? 50;
  const stockPadX = Math.round(Math.min(46, Math.max(18, stockMarginMm * 0.56)));
  const stockPadY = Math.round(Math.min(36, Math.max(16, stockMarginMm * 0.44)));
  const stockX = partX - stockPadX;
  const stockY = partY - stockPadY;
  const stockW = partSvgW + stockPadX * 2;
  const stockH = partSvgH + stockPadY * 2;

  const axisDir = session.nodeOverrides.node1?.moldAxisDir ?? "+Z";

  // Node 2 core-pull parametric sizing
  const sliderMech = n2?.mechanisms.find((m) => m.mechanismType === "SLIDER");
  const lifterMech = n2?.mechanisms.find((m) => m.mechanismType === "LIFTER");
  const isHydraulic = sliderMech?.driveType === "HYDRAULIC_CYLINDER";
  const sliderBoxW = Math.round(Math.min(44, Math.max(20, (sliderMech?.headWidthMm ?? 60) * 0.36)));
  const lifterQty = lifterMech?.quantity ?? 0;
  const lifterDisplayCount = Math.min(16, Math.max(0, lifterQty));

  // Node 3 ejection parametric kinematics
  const ejectStrokeMm = n3?.sharedEjectionStrokeMm ?? 130;
  const ejectOver160 = ejectStrokeMm > (n3?.maxStrokeLimitMm ?? 160);
  const maxLifterBeta =
    n3 && n3.lifterAngleTable.length > 0
      ? Math.max(...n3.lifterAngleTable.map((r) => r.computedAngleDeg))
      : 6;
  const betaOver12 = maxLifterBeta > 12;
  const pinDia = n3?.pinDiameterMm ?? 16;
  const pinR = pinDia >= 16 ? 5.2 : 3.8;
  const strokeArrowH = Math.round(Math.min(105, Math.max(36, (ejectStrokeMm / 160) * 90)));

  // Node 4 cooling parametric geometry
  const coolDia = n4?.cooling.channelDiameterMm ?? 15;
  const coolStrokePx = coolDia >= 15 ? 4.2 : coolDia >= 11.5 ? 3.1 : 2.1;
  const coolLinesCount = Math.min(6, Math.max(2, n4 ? Math.ceil(n4.cooling.loopCount / 2) : 2));
  const coolClearance = n4?.cooling.safeClearanceMm ?? 10;
  const coolUnsafe = coolClearance < 8;
  const hasInclined = (n4?.inclinedChannels.length ?? 0) > 0;

  // Node 5 gating parametric geometry
  const cavityCount = n5?.cavityCount ?? 1;
  const gateCount = Math.min(8, Math.max(1, n5?.minGateCount ?? 5));
  const isHotRunner = (n5?.runnerType ?? "HOT_RUNNER") !== "COLD_RUNNER";

  // Node 6 relief-before-vent parametric offset (30mm -> 10px, 55mm -> 22px)
  const reliefOffsetMm = n6?.partingRelief.offsetFromPartMm ?? 55;
  const reliefGapPx = Math.round(Math.min(26, Math.max(8, reliefOffsetMm * 0.36)));
  const ventSiLow = n6?.venting.primaryDepthSi[0] ?? 2;
  const ventStrokeW = Math.min(3.5, Math.max(1.6, ventSiLow * 0.95));

  const pmiSummaryByNode: Record<NodeId, string> = {
    node1: n1
      ? `PMI 实时联动：型腔 ${n1.cavityScaling.cavityLengthMm}×${n1.cavityScaling.cavityWidthMm}mm · 料块单边 +${stockMarginMm}mm · 拔模 ${n1.draftAngleDeg}° · CNC ±${n1.precisionControl.moldCncToleranceMm}mm`
      : "01 成型与分型参数化预览",
    node2: n2
      ? `PMI 实时联动：滑块 W${sliderMech?.headWidthMm ?? "-"}mm (${isHydraulic ? "液压油缸" : `斜导柱 ${sliderMech?.angleDeg ?? 18}°`}) · 斜顶 ×${lifterQty} 组 · 外挂 ${n2.cadPlugin}`
      : "02 抽芯机构参数化预览",
    node3: n3
      ? `PMI 实时联动：全模共用顶距 ${ejectStrokeMm}mm (≤160mm) · 最大斜顶倾角 ${maxLifterBeta}° (≤12°) · 主力顶杆 Ø${pinDia}mm`
      : "03 顶出系统参数化预览",
    node4: n4
      ? `PMI 实时联动：主水路 Ø${coolDia}mm (${n4.cooling.loopCount}回路) · 距胶 ${n4.cooling.wallDistanceMm}mm / 距间 ${n4.cooling.pitchMm}mm · 避让 ${coolClearance}mm · 斜水路 ${n4.inclinedChannels.length} 组`
      : "04 冷却水路参数化预览",
    node5: n5
      ? `PMI 实时联动：1出${cavityCount} · ${gateCount} 点进胶 (${n5.runnerType === "HOT_RUNNER" ? "外部热流道假体" : n5.runnerLabel}) · 最大流长 ${n5.maxSingleFlowMm}mm`
      : "05 浇注外部接口参数化预览",
    node6: n6
      ? `PMI 实时联动：① 先避空 ${reliefOffsetMm}mm 切 ${n6.partingRelief.cutDepthMm}mm → ② 一级排气 ${n6.venting.primaryDepthSi[0]}–${n6.venting.primaryDepthSi[1]} 丝 · 主钢 ${n6.coreCavitySteel}`
      : "06 避空与排气参数化预览",
  };

  return (
    <section
      aria-label="UG 参数化 CAD 实时模型视口"
      className="bg-slate-950 text-slate-100 rounded-xl border border-slate-800 overflow-hidden shadow-xs"
    >
      {/* Top Bar */}
      <div className="px-3.5 py-2 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${n1 ? "bg-emerald-400" : "bg-slate-500"}`}
          />
          <span className="font-semibold text-slate-100 truncate">
            {n1 ? `UG 参数化实时视口 · ${n1.partName}.prt` : "UG 参数化实时视口 · 等待需求导入"}
          </span>
          <span className="hidden md:inline-block px-1.5 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800 text-[10px] font-num">
            {n1 ? "PMI 实时联动" : "待建模"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* 2D PMI Blueprint vs Interactive 3D WebGL Assembly Switcher */}
          <div
            className="inline-flex items-center rounded-md bg-slate-950 border border-slate-700/80 p-0.5 text-[11px]"
            role="group"
            aria-label="切换 2D 尺寸图或 3D 模具装配体"
          >
            <button
              type="button"
              onClick={() => setViewMode("2d")}
              className={`px-2 py-0.5 rounded cursor-pointer font-medium transition ${
                viewMode === "2d"
                  ? "bg-blue-600 text-white"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              2D 尺寸图
            </button>
            <button
              type="button"
              onClick={() => setViewMode("3d")}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer font-medium transition ${
                viewMode === "3d"
                  ? "bg-blue-600 text-white"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Box className="w-3 h-3" aria-hidden="true" />
              3D 装配体
            </button>
          </div>

          {onOpenCatiaDialog && (
            <button
              type="button"
              onClick={onOpenCatiaDialog}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-white font-semibold text-[11px] cursor-pointer transition ${
                freecadStatus?.installed
                  ? "bg-emerald-600 hover:bg-emerald-500"
                  : "bg-indigo-600 hover:bg-indigo-500"
              }`}
              title="直连本机 FreeCAD 1.1 生成真实 B-Rep 8 模块 3D 模具（同时支持 CATIA V5 切换）"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  freecadStatus?.installed || catiaStatus?.comReady
                    ? "bg-emerald-200 animate-pulse"
                    : "bg-amber-300"
                }`}
              />
              <Plug className="w-3 h-3" aria-hidden="true" />
              {freecadStatus?.installed ? "直连本机 FreeCAD" : "直连 3D CAD"}
            </button>
          )}

          {selectedNodeId === "node1" && openFaults.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={onFixAllPartingFaults}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              一键修复 {openFaults.length} 处分模缝隙
            </button>
          )}
          {selectedNodeId === "node1" && faults.length > 0 && openFaults.length === 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-900/60 text-emerald-300 border border-emerald-600/40 text-[11px]">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              分型面已闭合
            </span>
          )}
          <button
            type="button"
            onClick={onOpenHistoryDrawer}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            特征树与回溯 ({snapCount})
          </button>
        </div>
      </div>

      {!n1 ? (
        <div className="relative h-[228px] bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:18px_18px] flex flex-col items-center justify-center text-center px-6 select-none">
          {/* Subtle CAD Coordinate Triad in Bottom-Left */}
          <svg
            viewBox="0 0 80 70"
            className="w-16 h-14 absolute bottom-3 left-4 opacity-55 pointer-events-none"
            aria-hidden="true"
          >
            <g transform="translate(18, 52)">
              <line x1="0" y1="0" x2="0" y2="-30" stroke="#ef4444" strokeWidth="2" />
              <text x="-7" y="-34" fill="#f87171" fontSize="9" fontWeight="bold">+Z</text>
              <line x1="0" y1="0" x2="30" y2="0" stroke="#38bdf8" strokeWidth="2" />
              <text x="34" y="3" fill="#7dd3fc" fontSize="9">X</text>
              <line x1="0" y1="0" x2="14" y2="-11" stroke="#34d399" strokeWidth="1.5" />
              <text x="17" y="-13" fill="#6ee7b7" fontSize="9">Y</text>
            </g>
          </svg>

          <div className="w-10 h-10 rounded-xl bg-slate-900/90 border border-slate-700/80 flex items-center justify-center mb-2.5 text-slate-400">
            <Box className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="text-xs font-semibold text-slate-200">
            CAD 参数化视口已就绪 · 暂无制品几何
          </div>
          <p className="text-[11px] text-slate-400 mt-1 max-w-md leading-relaxed">
            请在左侧输入框粘贴自然语言模具需求，或点击上方工业样板预设，系统完成 01 成型解析后将自动生成 2D PMI 尺寸图与 3D 装配体模型。
          </p>
        </div>
      ) : viewMode === "3d" ? (
        <UgMold3DViewer session={session} selectedNodeId={selectedNodeId} />
      ) : (
      <>
      {/* Parametric Blueprint SVG Canvas */}
      <div className="px-2 py-1.5 bg-[radial-gradient(#1e293b_1px,transparent_1px)] [background-size:18px_18px]">
        <svg
          viewBox="0 0 720 225"
          className="w-full h-[212px] select-none transition-all duration-300"
          role="img"
          aria-label={pmiSummaryByNode[selectedNodeId]}
        >
          <defs>
            <marker id="dim-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
            <marker id="dim-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#fbbf24" />
            </marker>
            <marker id="dim-arrow-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f87171" />
            </marker>
            <marker id="dim-arrow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
            </marker>
          </defs>

          {/* Coordinate Triad */}
          <g transform="translate(26, 186)">
            <line x1="0" y1="0" x2="0" y2={axisDir === "+Z" ? -32 : 24} stroke="#ef4444" strokeWidth="2" />
            <text x="-8" y={axisDir === "+Z" ? -36 : 34} fill="#f87171" fontSize="9.5" fontWeight="bold">
              {axisDir} 开模
            </text>
            <line x1="0" y1="0" x2="30" y2="0" stroke="#38bdf8" strokeWidth="2" />
            <text x="34" y="4" fill="#7dd3fc" fontSize="9.5">X</text>
            <line x1="0" y1="0" x2="15" y2="-12" stroke="#34d399" strokeWidth="1.5" />
            <text x="18" y="-14" fill="#6ee7b7" fontSize="9.5">Y</text>
          </g>

          {/* Parametric Core/Cavity Stock Block (+stockMarginMm) */}
          <rect
            x={stockX}
            y={stockY}
            width={stockW}
            height={stockH}
            rx="8"
            fill={selectedNodeId === "node6" ? "rgba(16, 185, 129, 0.08)" : "rgba(30, 41, 59, 0.44)"}
            stroke={selectedNodeId === "node1" && openFaults.length === 0 ? "#10b981" : "#475569"}
            strokeDasharray="6 4"
            strokeWidth="1.6"
          />

          {/* Top PMI Dimension Line for Cavity Length / Block Length */}
          <g>
            <line
              x1={partX}
              y1="20"
              x2={partX + partSvgW}
              y2="20"
              stroke="#38bdf8"
              strokeWidth="1.2"
              markerStart="url(#dim-arrow)"
              markerEnd="url(#dim-arrow)"
            />
            <line x1={partX} y1="15" x2={partX} y2={partY} stroke="#38bdf8" strokeWidth="0.6" strokeDasharray="2 2" opacity="0.5" />
            <line x1={partX + partSvgW} y1="15" x2={partX + partSvgW} y2={partY} stroke="#38bdf8" strokeWidth="0.6" strokeDasharray="2 2" opacity="0.5" />
            <rect x={cx - 108} y="9" width="216" height="17" rx="4" fill="#0f172a" stroke="#1e40af" strokeWidth="0.8" />
            <text x={cx} y="21" textAnchor="middle" fill="#7dd3fc" fontSize="9.5" fontWeight="bold">
              型腔放缩 L = {n1?.cavityScaling.cavityLengthMm ?? partL} mm · 模仁 {n1?.formingParting.coreCavityBlockMm.length ?? "-"} mm
            </text>
          </g>

          {/* Left PMI Dimension Line for Cavity Width */}
          <g>
            <line
              x1={stockX - 14}
              y1={partY}
              x2={stockX - 14}
              y2={partY + partSvgH}
              stroke="#38bdf8"
              strokeWidth="1.2"
              markerStart="url(#dim-arrow)"
              markerEnd="url(#dim-arrow)"
            />
            <text
              x={stockX - 19}
              y={cy + 3}
              textAnchor="end"
              fill="#7dd3fc"
              fontSize="9.5"
              fontWeight="bold"
            >
              W={n1?.cavityScaling.cavityWidthMm ?? partW}
            </text>
          </g>

          {/* SYSTEM 06 Parametric Relief Frame (scales physically with 30mm vs 55mm!) */}
          {selectedNodeId === "node6" && (
            <g>
              <rect
                x={partX - reliefGapPx}
                y={partY - Math.round(reliefGapPx * 0.72)}
                width={partSvgW + reliefGapPx * 2}
                height={partSvgH + Math.round(reliefGapPx * 1.44)}
                rx="6"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2.4"
                strokeDasharray="7 3"
              />
              {/* Dimension arrow for relief offset */}
              <line
                x1={partX - reliefGapPx}
                y1={cy}
                x2={partX}
                y2={cy}
                stroke="#fbbf24"
                strokeWidth="1.5"
                markerStart="url(#dim-arrow-amber)"
                markerEnd="url(#dim-arrow-amber)"
              />
              <text x={partX - reliefGapPx - 4} y={cy - 12} textAnchor="end" fill="#fbbf24" fontSize="9.5" fontWeight="bold">
                封胶 {reliefOffsetMm}mm
              </text>
              <text x={partX - reliefGapPx - 4} y={cy - 1} textAnchor="end" fill="#fde68a" fontSize="8.5">
                外切 1.0mm
              </text>
              {/* Primary & secondary vent teeth */}
              {Array.from({ length: 7 }, (_, i) => partX + 24 + (i * (partSvgW - 48)) / 6).map((vx) => (
                <g key={vx}>
                  <line x1={vx} y1={partY} x2={vx} y2={partY - Math.round(reliefGapPx * 0.72)} stroke="#34d399" strokeWidth={ventStrokeW} />
                  <line x1={vx} y1={partY + partSvgH} x2={vx} y2={partY + partSvgH + Math.round(reliefGapPx * 0.72)} stroke="#34d399" strokeWidth={ventStrokeW} />
                </g>
              ))}
              <rect x={cx - 175} y="198" width="350" height="19" rx="4" fill="#064e3b" stroke="#10b981" strokeWidth="0.9" />
              <text x={cx} y="211" textAnchor="middle" fill="#a7f3d0" fontSize="9.5" fontWeight="bold">
                ① 先避空 {reliefOffsetMm}mm 切 1mm → ② 一级微缝 {n6?.venting.primaryDepthSi[0]}–{n6?.venting.primaryDepthSi[1]} 丝 | 主钢 {n6?.coreCavitySteel}
              </text>
            </g>
          )}

          {/* Parametric Part Body Silhouette (Cavity Layout adapts to 1 / 2 / 4 cavities on Node 5!) */}
          {selectedNodeId === "node5" && cavityCount > 1 ? (
            <g>
              {Array.from({ length: Math.min(4, cavityCount) }, (_, idx) => {
                const cols = cavityCount >= 4 ? 2 : 2;
                const rows = cavityCount >= 4 ? 2 : 1;
                const c = idx % cols;
                const r = Math.floor(idx / cols);
                const cellW = (partSvgW - 18) / cols;
                const cellH = (partSvgH - (rows > 1 ? 12 : 0)) / rows;
                const x0 = partX + c * (cellW + 18);
                const y0 = partY + r * (cellH + 12);
                return (
                  <g key={idx}>
                    <rect
                      x={x0}
                      y={y0}
                      width={cellW}
                      height={cellH}
                      rx="5"
                      fill="rgba(51, 65, 85, 0.65)"
                      stroke="#60a5fa"
                      strokeWidth="1.8"
                    />
                    <text x={x0 + cellW / 2} y={y0 + cellH / 2 + 3} textAnchor="middle" fill="#93c5fd" fontSize="9.5" fontWeight="bold">
                      型腔 #{idx + 1}
                    </text>
                  </g>
                );
              })}
            </g>
          ) : (
            <g>
              <path
                d={`M ${partX + 10} ${partY + 8} Q ${cx} ${partY - 8} ${partX + partSvgW - 10} ${partY + 8} L ${partX + partSvgW} ${partY + partSvgH - 6} Q ${cx} ${partY + partSvgH + 8} ${partX} ${partY + partSvgH - 6} Z`}
                fill={selectedNodeId === "node1" ? "rgba(37, 99, 235, 0.25)" : "rgba(51, 65, 85, 0.56)"}
                stroke="#60a5fa"
                strokeWidth="2"
              />
              {/* Grille vents inside part */}
              {Array.from({ length: 7 }, (_, i) => cx - 68 + i * 21).map((gx) => (
                <rect
                  key={gx}
                  x={gx}
                  y={cy - 10}
                  width="12"
                  height="20"
                  rx="2"
                  fill="rgba(15, 23, 42, 0.78)"
                  stroke="#38bdf8"
                  strokeWidth="0.7"
                />
              ))}
              <circle cx={partX + partSvgW * 0.18} cy={cy} r="8" fill="rgba(15, 23, 42, 0.85)" stroke="#38bdf8" strokeWidth="1.3" />
              <circle cx={partX + partSvgW * 0.82} cy={cy} r="8" fill="rgba(15, 23, 42, 0.85)" stroke="#38bdf8" strokeWidth="1.3" />
            </g>
          )}

          {/* SYSTEM 01 Overlay: Stock Margin Arrow + Draft/Tolerance PMI + Clickable Faults */}
          {selectedNodeId === "node1" && (
            <g>
              {/* Stock margin arrow right side */}
              <line
                x1={partX + partSvgW}
                y1={cy}
                x2={stockX + stockW}
                y2={cy}
                stroke="#fbbf24"
                strokeWidth="1.4"
                markerStart="url(#dim-arrow-amber)"
                markerEnd="url(#dim-arrow-amber)"
              />
              <text x={stockX + stockW + 5} y={cy + 3} fill="#fbbf24" fontSize="9.5" fontWeight="bold">
                料块+{stockMarginMm}mm
              </text>

              {/* Parting line */}
              <path
                d={`M ${partX} ${partY + partSvgH - 6} Q ${cx} ${partY + partSvgH + 8} ${partX + partSvgW} ${partY + partSvgH - 6}`}
                fill="none"
                stroke="#34d399"
                strokeWidth="2.4"
              />

              {/* Fault markers */}
              {faults.map((f) => {
                const fx = stockX + (f.viewportCoords.x / 100) * stockW;
                const fy = stockY + (f.viewportCoords.y / 100) * stockH;
                const isOpen = f.status === "OPEN";
                return (
                  <g
                    key={f.id}
                    onClick={() => isOpen && !busy && onFixSinglePartingFault(f.id)}
                    className={isOpen ? "cursor-pointer" : ""}
                  >
                    <circle
                      cx={fx}
                      cy={fy}
                      r={isOpen ? 10 : 7}
                      fill={isOpen ? "rgba(239, 68, 68, 0.35)" : "rgba(16, 185, 129, 0.3)"}
                      stroke={isOpen ? "#f87171" : "#34d399"}
                      strokeWidth="2"
                    />
                    <circle cx={fx} cy={fy} r="3.5" fill={isOpen ? "#ef4444" : "#10b981"} />
                    <text x={fx + 12} y={fy + 3} fill={isOpen ? "#fca5a5" : "#6ee7b7"} fontSize="9.2" fontWeight="bold">
                      {isOpen ? `⚠ ${f.beforeMetric.slice(0, 14)}` : `✓ ${f.repairMethod} (${f.sewToleranceMm}mm)`}
                    </text>
                  </g>
                );
              })}

              {/* Bottom PMI Bar */}
              <rect x={cx - 210} y="198" width="420" height="19" rx="4" fill="#0f172a" stroke="#334155" strokeWidth="0.9" />
              <text x={cx} y="211" textAnchor="middle" fill={n1 && n1.draftAngleDeg < n1.requiredDraftDeg ? "#fbbf24" : "#93c5fd"} fontSize="9.5" fontWeight="bold">
                拔模 {n1?.draftAngleDeg ?? "-"}° (需≥{n1?.requiredDraftDeg ?? "-"}°) | 壁厚 {n1?.nominalWallMm ?? "-"}mm ({n1?.wallUniformityRatio.toFixed(2) ?? "-"}:1) | CNC ±{n1?.precisionControl.moldCncToleranceMm ?? "-"}mm | {n1?.formingParting.moldStandard ?? "LKM"} 模架
              </text>
            </g>
          )}

          {/* SYSTEM 02 Overlay: Parametric Sliders (Hydraulic Cylinder vs Angle Pin) + Exact Lifter Count */}
          {selectedNodeId === "node2" && (
            <g>
              {sliderMech && (
                <>
                  {/* Left Slider */}
                  <rect
                    x={partX - sliderBoxW - 4}
                    y={cy - 22}
                    width={sliderBoxW}
                    height="44"
                    rx="4"
                    fill="rgba(245, 158, 11, 0.32)"
                    stroke="#fbbf24"
                    strokeWidth="2"
                  />
                  {/* Right Slider */}
                  <rect
                    x={partX + partSvgW + 4}
                    y={cy - 22}
                    width={sliderBoxW}
                    height="44"
                    rx="4"
                    fill="rgba(245, 158, 11, 0.32)"
                    stroke="#fbbf24"
                    strokeWidth="2"
                  />
                  {isHydraulic ? (
                    /* Hydraulic Cylinders attached dynamically! */
                    <>
                      <rect x={partX - sliderBoxW - 36} y={cy - 12} width="26" height="24" rx="3" fill="#0284c7" stroke="#7dd3fc" strokeWidth="1.5" />
                      <line x1={partX - sliderBoxW - 10} y1={cy} x2={partX - sliderBoxW - 4} y2={cy} stroke="#e0f2fe" strokeWidth="4" />
                      <rect x={partX + partSvgW + sliderBoxW + 10} y={cy - 12} width="26" height="24" rx="3" fill="#0284c7" stroke="#7dd3fc" strokeWidth="1.5" />
                      <line x1={partX + partSvgW + sliderBoxW + 4} y1={cy} x2={partX + partSvgW + sliderBoxW + 10} y2={cy} stroke="#e0f2fe" strokeWidth="4" />
                      <text x={partX - sliderBoxW - 22} y={cy - 17} textAnchor="middle" fill="#7dd3fc" fontSize="9" fontWeight="bold">油缸抽芯</text>
                      <text x={partX + partSvgW + sliderBoxW + 22} y={cy - 17} textAnchor="middle" fill="#7dd3fc" fontSize="9" fontWeight="bold">油缸 S={sliderMech.strokeMm}</text>
                    </>
                  ) : (
                    /* Angle Pin lines dynamically labeled */
                    <>
                      <line x1={partX - sliderBoxW + 4} y1={cy - 30} x2={partX - 8} y2={cy + 26} stroke="#fde047" strokeWidth="2.5" />
                      <line x1={partX + partSvgW + sliderBoxW - 4} y1={cy - 30} x2={partX + partSvgW + 8} y2={cy + 26} stroke="#fde047" strokeWidth="2.5" />
                      <text x={partX - sliderBoxW - 6} y={cy - 32} textAnchor="end" fill="#fde047" fontSize="9" fontWeight="bold">
                        斜导柱 α={sliderMech.angleDeg}°
                      </text>
                      <text x={partX + partSvgW + sliderBoxW + 6} y={cy - 32} fill="#fde047" fontSize="9" fontWeight="bold">
                        铲鸡 θ={sliderMech.wedgeLockAngleDeg ?? sliderMech.angleDeg + 2}°
                      </text>
                    </>
                  )}
                  <text x={partX + partSvgW + 6} y={cy + 36} fill="#fcd34d" fontSize="9">
                    头宽 W{sliderMech.headWidthMm} · 行程 {sliderMech.strokeMm}mm
                  </text>
                </>
              )}

              {/* Dynamic exact count of bottom doghouse lifters */}
              {lifterDisplayCount > 0 &&
                Array.from({ length: lifterDisplayCount }, (_, i) => {
                  const span = partSvgW - 36;
                  const step = lifterDisplayCount > 1 ? span / (lifterDisplayCount - 1) : 0;
                  const lx = partX + 18 + i * step - 6;
                  return (
                    <rect
                      key={i}
                      x={lx}
                      y={partY + partSvgH - 3}
                      width="12"
                      height="9"
                      rx="1.5"
                      fill="rgba(20, 184, 166, 0.65)"
                      stroke="#2dd4bf"
                      strokeWidth="1.2"
                    />
                  );
                })}

              <rect x={cx - 210} y="198" width="420" height="19" rx="4" fill="#0f172a" stroke="#14b8a6" strokeWidth="0.9" />
              <text x={cx} y="211" textAnchor="middle" fill="#5eead4" fontSize="9.5" fontWeight="bold">
                滑块 W{sliderMech?.headWidthMm ?? "-"}mm ({isHydraulic ? "油缸驱动" : "斜导柱"}) + 斜顶集群 ×{lifterQty} 组 | 后端 90% {n2?.cadPlugin ?? session.cadPlugin} 派生
              </text>
            </g>
          )}

          {/* SYSTEM 03 Overlay: Parametric Shared Ejection Stroke + Real Rotated Lifter Angle Gauge */}
          {selectedNodeId === "node3" && (
            <g>
              {/* Ejector Blocks */}
              {[partX + 36, cx - 21, partX + partSvgW - 78].map((bx) => (
                <rect key={bx} x={bx} y={cy - 9} width="42" height="18" rx="3" fill="rgba(16, 185, 129, 0.35)" stroke="#34d399" strokeWidth="1.8" />
              ))}
              {/* Ejector Pins sized by pinDia (Ø12 vs Ø16) */}
              {Array.from({ length: 6 }, (_, i) => partX + 24 + (i * (partSvgW - 48)) / 5).map((px) => (
                <circle key={px} cx={px} cy={cy} r={pinR} fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.3" />
              ))}

              {/* Right Side: Live Shared Ejection Stroke Arrow + Rotated Lifter Rod Angle */}
              <g transform={`translate(${stockX + stockW + 24}, 166)`}>
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2={-strokeArrowH}
                  stroke={ejectOver160 ? "#f59e0b" : "#34d399"}
                  strokeWidth="2.5"
                  markerStart={ejectOver160 ? "url(#dim-arrow-amber)" : "url(#dim-arrow-green)"}
                  markerEnd={ejectOver160 ? "url(#dim-arrow-amber)" : "url(#dim-arrow-green)"}
                />
                {/* Lifter rod rotated by real computedAngleDeg (amplified slightly for clear angle readout) */}
                <line
                  x1="36"
                  y1="0"
                  x2={36 + Math.round(Math.sin((Math.min(35, maxLifterBeta * 2) * Math.PI) / 180) * strokeArrowH)}
                  y2={-strokeArrowH}
                  stroke={betaOver12 ? "#ef4444" : "#38bdf8"}
                  strokeWidth="3"
                />
                <text x="-4" y={-strokeArrowH - 8} fill={ejectOver160 ? "#fbbf24" : "#6ee7b7"} fontSize="9.5" fontWeight="bold">
                  H={ejectStrokeMm}mm
                </text>
                <text x="34" y={-strokeArrowH - 8} fill={betaOver12 ? "#f87171" : "#7dd3fc"} fontSize="9.5" fontWeight="bold">
                  β={maxLifterBeta}°{betaOver12 ? " ⚠" : ""}
                </text>
              </g>

              <rect x={cx - 210} y="198" width="420" height="19" rx="4" fill="#0f172a" stroke={betaOver12 ? "#ef4444" : "#10b981"} strokeWidth="0.9" />
              <text x={cx} y="211" textAnchor="middle" fill={betaOver12 ? "#fca5a5" : "#6ee7b7"} fontSize="9.5" fontWeight="bold">
                全模共用顶距 {ejectStrokeMm}mm (≤160) | 最大斜顶倾角 β={maxLifterBeta}° (≤12°) | 主力顶杆 Ø{pinDia}mm
              </text>
            </g>
          )}

          {/* SYSTEM 04 Overlay: Parametric Cooling Dia/Loops + Toggleable Inclined Spotface + Red Clearance Alert */}
          {selectedNodeId === "node4" && (
            <g>
              {Array.from({ length: coolLinesCount }, (_, i) => {
                const yPos = partY + 8 + (i * (partSvgH - 16)) / Math.max(1, coolLinesCount - 1);
                const isIn = i % 2 === 0;
                return (
                  <line
                    key={i}
                    x1={stockX + 10}
                    y1={yPos}
                    x2={stockX + stockW - 10}
                    y2={yPos}
                    stroke={isIn ? "#38bdf8" : "#f43f5e"}
                    strokeWidth={coolStrokePx}
                    opacity="0.88"
                  />
                );
              })}

              {/* Inclined Cooling Channels + Counterbore Spotfaces (toggles live!) */}
              {hasInclined && (
                <g>
                  <line x1={stockX - 4} y1={stockY + 6} x2={partX + 36} y2={cy - 6} stroke="#22d3ee" strokeWidth="2.4" strokeDasharray="4 2" />
                  <rect x={stockX - 10} y={stockY} width="12" height="12" fill="none" stroke="#facc15" strokeWidth="2" />
                  <line x1={stockX + stockW + 4} y1={stockY + 6} x2={partX + partSvgW - 36} y2={cy - 6} stroke="#22d3ee" strokeWidth="2.4" strokeDasharray="4 2" />
                  <rect x={stockX + stockW - 2} y={stockY} width="12" height="12" fill="none" stroke="#facc15" strokeWidth="2" />
                  <text x={stockX + stockW + 14} y={stockY + 11} fill="#facc15" fontSize="9" fontWeight="bold">
                    斜孔平底沉台
                  </text>
                </g>
              )}

              {/* Hot-runner dummy clearance zones */}
              {[cx - 110, cx, cx + 110].map((hx) => (
                <circle
                  key={hx}
                  cx={hx}
                  cy={cy}
                  r="9"
                  fill={coolUnsafe ? "rgba(239, 68, 68, 0.35)" : "none"}
                  stroke={coolUnsafe ? "#ef4444" : "#f59e0b"}
                  strokeDasharray="3 2"
                  strokeWidth={coolUnsafe ? 2.2 : 1.5}
                />
              ))}

              <rect x={cx - 220} y="198" width="440" height="19" rx="4" fill="#0f172a" stroke={coolUnsafe ? "#ef4444" : "#06b6d4"} strokeWidth="0.9" />
              <text x={cx} y="211" textAnchor="middle" fill={coolUnsafe ? "#fca5a5" : "#67e8f9"} fontSize="9.5" fontWeight="bold">
                Ø{coolDia}mm ({n4?.cooling.loopCount ?? 8}回路) | 距胶 {n4?.cooling.wallDistanceMm ?? 25}mm / 距间 {n4?.cooling.pitchMm ?? 60}mm | 避让 {coolClearance}mm {coolUnsafe ? "⚠ 低于8mm红线!" : "✓"} | 斜水路 {n4?.inclinedChannels.length ?? 0} 组
              </text>
            </g>
          )}

          {/* SYSTEM 05 Overlay: Parametric Gates Count & Hot Runner Dummy Manifold */}
          {selectedNodeId === "node5" && (
            <g>
              {isHotRunner && (
                <rect
                  x={partX + 26}
                  y={cy - 14}
                  width={partSvgW - 52}
                  height="28"
                  rx="6"
                  fill="rgba(245, 158, 11, 0.22)"
                  stroke="#f59e0b"
                  strokeDasharray="5 3"
                  strokeWidth="2"
                />
              )}
              {Array.from({ length: gateCount }, (_, i) => {
                const span = partSvgW - 88;
                const gx = gateCount === 1 ? cx : partX + 44 + (i * span) / (gateCount - 1);
                return (
                  <g key={i}>
                    <circle cx={gx} cy={cy} r="7" fill={isHotRunner ? "#f97316" : "#38bdf8"} stroke="#fff" strokeWidth="1.4" />
                    <text x={gx} y={cy - 16} textAnchor="middle" fill="#fed7aa" fontSize="9" fontWeight="bold">
                      G{i + 1}
                    </text>
                  </g>
                );
              })}

              <rect x={cx - 210} y="198" width="420" height="19" rx="4" fill="#0f172a" stroke="#f59e0b" strokeWidth="0.9" />
              <text x={cx} y="211" textAnchor="middle" fill="#fcd34d" fontSize="9.5" fontWeight="bold">
                1出{cavityCount} · {gateCount} 点进胶 | {isHotRunner ? "外部热流道假体占位 + 单次切体求差" : "标准冷流道"} | 最大单点流长 {n5?.maxSingleFlowMm ?? "-"}mm
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Live 1-Line PMI Readout */}
      <div className="px-3.5 py-1.5 bg-slate-900/70 border-t border-slate-800/80 text-[11px] text-slate-300 font-num">
        {pmiSummaryByNode[selectedNodeId]}
      </div>
      </>
      )}
    </section>
  );
}
