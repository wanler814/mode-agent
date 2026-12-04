import { useState } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  Expand,
  FileCode2,
  FolderOpen,
  Layers,
  MonitorPlay,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import type { NodeId, WorkflowSession } from "@mold-agent/shared";
import {
  api,
  type CatiaStatusInfo,
  type CatiaSyncResult,
  type FreeCadAssemblyMode,
  type FreeCadStatusInfo,
  type FreeCadSyncResult,
} from "../api/client";

interface Props {
  open: boolean;
  onClose: () => void;
  session: WorkflowSession;
  selectedNodeId: NodeId;
  freecadStatus: FreeCadStatusInfo | null;
  catiaStatus: CatiaStatusInfo | null;
  onRefreshStatus: () => Promise<void>;
}

const NODE_LABELS: Record<NodeId, string> = {
  node1: "01 成型分型",
  node2: "02 抽芯机构",
  node3: "03 顶出系统",
  node4: "04 冷却水路",
  node5: "05 浇注接口",
  node6: "06 排气收尾",
};

export function CatiaConnectDialog({
  open,
  onClose,
  session,
  selectedNodeId,
  freecadStatus,
  catiaStatus,
  onRefreshStatus,
}: Props) {
  const [activeTab, setActiveTab] = useState<"freecad" | "catia">("freecad");
  const [stepFilePath, setStepFilePath] = useState("");
  const [assemblyMode, setAssemblyMode] = useState<FreeCadAssemblyMode>("open_showcase");
  const [openInGui, setOpenInGui] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingScope, setSyncingScope] = useState<"stage" | "all" | null>(null);
  const [fcResult, setFcResult] = useState<FreeCadSyncResult | null>(null);
  const [catiaResult, setCatiaResult] = useState<CatiaSyncResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleRefresh = async () => {
    setRefreshing(true);
    setErrorMsg(null);
    try {
      await onRefreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "检测本机 CAD 状态失败");
    } finally {
      setRefreshing(false);
    }
  };

  const handleSyncFreeCad = async (scope: "stage" | "all") => {
    setSyncingScope(scope);
    setErrorMsg(null);
    try {
      const res = await api.syncToFreeCad(session.sessionId, {
        scope,
        maxNodeId: selectedNodeId,
        stepFilePath: stepFilePath.trim() || undefined,
        assemblyMode,
        openInGui,
      });
      setFcResult(res.result);
      await onRefreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "FreeCAD 3D 建模同步失败");
    } finally {
      setSyncingScope(null);
    }
  };

  const handleSyncCatia = async (scope: "stage" | "all") => {
    setSyncingScope(scope);
    setErrorMsg(null);
    try {
      const res = await api.syncToCatia(session.sessionId, {
        scope,
        maxNodeId: selectedNodeId,
        stepFilePath: stepFilePath.trim() || undefined,
      });
      setCatiaResult(res.result);
      await onRefreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "CATIA V5 直连同步失败");
    } finally {
      setSyncingScope(null);
    }
  };

  const fcReady = Boolean(freecadStatus?.installed);
  const catiaReady = Boolean(catiaStatus?.comReady);
  const catiaRunning = Boolean(catiaStatus?.running);

  const fcMacroUrl = api.exportUrl(session.sessionId, "fcmacro", {
    scope: "all",
    maxNodeId: selectedNodeId,
    stepFilePath: stepFilePath.trim() || undefined,
    assemblyMode,
  });
  const fcStdUrl = api.exportUrl(session.sessionId, "fcstd", {
    scope: "all",
    maxNodeId: selectedNodeId,
    stepFilePath: stepFilePath.trim() || undefined,
    assemblyMode,
  });
  const fcStepUrl = api.exportUrl(session.sessionId, "step", {
    scope: "all",
    maxNodeId: selectedNodeId,
    stepFilePath: stepFilePath.trim() || undefined,
    assemblyMode,
  });

  const catScriptUrl = api.exportUrl(session.sessionId, "catscript", {
    scope: "all",
    maxNodeId: selectedNodeId,
    stepFilePath: stepFilePath.trim() || undefined,
  });
  const catVbsUrl = api.exportUrl(session.sessionId, "catvbs", {
    scope: "all",
    maxNodeId: selectedNodeId,
    stepFilePath: stepFilePath.trim() || undefined,
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="本机 3D CAD 直连控制台（FreeCAD 1.1 / CATIA V5）"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
              <Box className="w-4 h-4 text-white" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-bold">本机 3D CAD 实模直连控制台（FreeCAD / CATIA）</h2>
              <p className="text-[11px] text-slate-300">
                实时驱动本机 CAD 内核构建真实 B-Rep 8 模块装配体（含布尔拆模）并 3D 展示
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 CAD 直连面板"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Dual-CAD Engine Tabs */}
        <div className="px-5 pt-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab("freecad");
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-t-xl text-xs font-bold border-x border-t cursor-pointer transition ${
              activeTab === "freecad"
                ? "bg-white border-slate-200 text-slate-900 -mb-px"
                : "bg-transparent border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${fcReady ? "bg-emerald-500" : "bg-amber-400"}`} />
            <span>{freecadStatus?.version ?? "FreeCAD 1.1"} 本机直连（主推 · 真实 B-Rep）</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("catia");
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-t-xl text-xs font-semibold border-x border-t cursor-pointer transition ${
              activeTab === "catia"
                ? "bg-white border-slate-200 text-slate-900 -mb-px"
                : "bg-transparent border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${catiaReady ? "bg-emerald-500" : "bg-slate-400"}`} />
            <span>CATIA V5（主机厂外发 / COM）</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {activeTab === "freecad" ? (
            <>
              {/* Live FreeCAD Status Banner */}
              <div
                className={`rounded-xl border p-3.5 flex flex-wrap items-start justify-between gap-3 ${
                  fcReady
                    ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                    : "bg-amber-50 border-amber-200 text-amber-950"
                }`}
              >
                <div className="space-y-1 flex-1 min-w-[240px]">
                  <div className="flex items-center gap-2 font-bold">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        fcReady ? "bg-emerald-500 animate-pulse" : "bg-amber-500"
                      }`}
                    />
                    <span>
                      {freecadStatus?.addonOnline
                        ? `已实时连接 ${freecadStatus.version ?? "FreeCAD 1.1"} · MoldAgentBridge 插件在线`
                        : fcReady
                          ? `已就绪本机 ${freecadStatus?.version ?? "FreeCAD"}${freecadStatus?.addonInstalled ? " · 已安装实时插件" : ""}`
                          : "本机暂未检测到 FreeCAD 安装目录"}
                    </span>
                  </div>
                  <p className="text-[11px] opacity-90 leading-relaxed">
                    {freecadStatus?.message ?? "正在扫描本机 FreeCAD 内核…"}
                  </p>
                  {freecadStatus?.cmdPath && (
                    <p className="text-[10px] font-mono opacity-75 break-all">
                      内核：{freecadStatus.cmdPath}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={handleRefresh}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
                  重新检测
                </button>
              </div>

              {/* Optional Local Customer STEP/IGES Workpiece */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                <label className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <FolderOpen className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  <span>可选：导入本机真实客户 3D 数模（.stp / .step / .igs）自动布尔切出模仁型腔</span>
                </label>
                <input
                  type="text"
                  value={stepFilePath}
                  onChange={(e) => setStepFilePath(e.target.value)}
                  placeholder="例如：C:\Models\CowlGrille_OEM.stp（留空则自动生成带格栅槽/雨刮轴台的参数化前窗盖实体）"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />

                {/* Assembly Pose Selector (3 modes) */}
                <div className="pt-1 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700">选择 3D 装配展示姿态：</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setAssemblyMode("open_showcase")}
                      className={`text-left px-2.5 py-2 rounded-lg border text-[11px] cursor-pointer transition ${
                        assemblyMode === "open_showcase"
                          ? "bg-emerald-50 border-emerald-500 text-emerald-950 ring-1 ring-emerald-500/30"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="font-bold flex items-center gap-1">
                        <Expand className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                        开模透视展示（推荐）
                      </div>
                      <div className="text-[10px] opacity-80 mt-0.5">
                        正中展示弧面汽车前窗盖，上下模仁与水路/滑块一目了然
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAssemblyMode("part_only")}
                      className={`text-left px-2.5 py-2 rounded-lg border text-[11px] cursor-pointer transition ${
                        assemblyMode === "part_only"
                          ? "bg-blue-50 border-blue-500 text-blue-950 ring-1 ring-blue-500/30"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="font-bold flex items-center gap-1">
                        <Box className="w-3 h-3 text-blue-600" aria-hidden="true" />
                        仅汽车前窗盖部件
                      </div>
                      <div className="text-[10px] opacity-80 mt-0.5">
                        纯净导出车规弧面汽车前窗盖完整单件（不含模架）
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAssemblyMode("closed")}
                      className={`text-left px-2.5 py-2 rounded-lg border text-[11px] cursor-pointer transition ${
                        assemblyMode === "closed"
                          ? "bg-slate-900 border-slate-900 text-white"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="font-bold flex items-center gap-1">
                        <Layers className="w-3 h-3" aria-hidden="true" />
                        完全紧闭合模态
                      </div>
                      <div className="text-[10px] opacity-80 mt-0.5">
                        模架与模仁零间隙紧闭（可在树中按空格隐藏模具）
                      </div>
                    </button>
                  </div>
                </div>

                {/* Auto Launch Toggle */}
                <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={openInGui}
                      onChange={(e) => setOpenInGui(e.target.checked)}
                      className="rounded border-slate-300 accent-emerald-600 cursor-pointer"
                    />
                    <MonitorPlay className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>编译完成后自动拉起桌面 FreeCAD 1.1 直接展示可见 3D 总成</span>
                  </label>
                </div>
              </div>

              {/* Primary FreeCAD Build & Open Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={syncingScope !== null}
                  onClick={() => handleSyncFreeCad("stage")}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold cursor-pointer disabled:opacity-50 transition"
                >
                  <Layers className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                  <span>
                    {syncingScope === "stage"
                      ? "FreeCAD 内核建模中…"
                      : `同步当前阶段（${NODE_LABELS[selectedNodeId]}）`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={syncingScope !== null}
                  onClick={() => handleSyncFreeCad("all")}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50 shadow-xs transition"
                >
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {syncingScope === "all"
                      ? "正在布尔拆模并组装 8 模块…"
                      : "一键在 FreeCAD 组装全套 8 模块 3D 实模"}
                  </span>
                </button>
              </div>

              {/* Direct Real CAD Artifact Downloads */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <span className="text-[11px] text-slate-500">直接下载真实 3D 实体文件或宏：</span>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={fcStdUrl}
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100 text-emerald-900 font-semibold text-[11px]"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    下载 .FCStd 原生工程
                  </a>
                  <a
                    href={fcStepUrl}
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50/60 hover:bg-blue-100 text-blue-900 font-semibold text-[11px]"
                  >
                    <Box className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                    下载通用 .STEP 实体
                  </a>
                  <a
                    href={fcMacroUrl}
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-[11px]"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                    下载 .FCMacro 宏
                  </a>
                  <a
                    href={api.freecadAddonZipUrl()}
                    download
                    title="跨机器推广安装：含 package.xml + 一键安装脚本，支持连接局域网/云端 MoldAgent 后端"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-purple-200 bg-purple-50/70 hover:bg-purple-100 text-purple-900 font-semibold text-[11px]"
                  >
                    <Download className="w-3.5 h-3.5 text-purple-700" aria-hidden="true" />
                    下载跨机插件包 (.zip)
                  </a>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-800">
                  {errorMsg}
                </div>
              )}

              {/* FreeCAD Real Build Result Box */}
              {fcResult && (
                <div
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    fcResult.builtModel
                      ? "bg-emerald-50/70 border-emerald-200"
                      : fcResult.status === "FREECAD_EXEC_ERROR"
                        ? "bg-rose-50/70 border-rose-200"
                        : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {fcResult.builtModel ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="font-bold text-slate-900">{fcResult.message}</div>
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {fcResult.includedModules.map((mod) => (
                          <span
                            key={mod}
                            className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-mono text-slate-700"
                          >
                            {mod}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-900 text-slate-200 p-2.5 font-mono text-[10px] space-y-1 overflow-x-auto">
                    {fcResult.publicFcstdPath && (
                      <div className="text-amber-300 font-semibold">
                        快捷打开路径：{fcResult.publicFcstdPath}
                      </div>
                    )}
                    <div>输出目录：{fcResult.outputDir}</div>
                    {fcResult.fcstdPath && (
                      <div className="text-emerald-300 font-semibold">
                        FreeCAD 工程：{fcResult.fcstdPath} ({fcResult.fcstdSizeKb ?? 0} KB)
                      </div>
                    )}
                    {fcResult.stepPath && (
                      <div className="text-sky-300 font-semibold">
                        通用 STEP 实模：{fcResult.stepPath} ({fcResult.stepSizeKb ?? 0} KB)
                      </div>
                    )}
                    <div>宏脚本：{fcResult.macroPath}</div>
                    {fcResult.stdout && (
                      <div className="text-slate-300 pt-1 border-t border-slate-700 whitespace-pre-wrap">
                        {fcResult.stdout}
                      </div>
                    )}
                    {fcResult.error && (
                      <div className="text-rose-300 pt-1 border-t border-slate-700 whitespace-pre-wrap">
                        {fcResult.error}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* CATIA V5 Secondary Tab */}
              <div
                className={`rounded-xl border p-3.5 flex flex-wrap items-start justify-between gap-3 ${
                  catiaReady
                    ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                    : "bg-amber-50 border-amber-200 text-amber-950"
                }`}
              >
                <div className="space-y-1 flex-1 min-w-[240px]">
                  <div className="flex items-center gap-2 font-bold">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        catiaRunning && catiaReady
                          ? "bg-emerald-500 animate-pulse"
                          : catiaReady
                            ? "bg-emerald-500"
                            : "bg-amber-500"
                      }`}
                    />
                    <span>
                      {catiaRunning && catiaReady
                        ? "本机 CATIA V5 正在运行 · COM 接口已就绪"
                        : catiaReady
                          ? "本机已安装 CATIA V5 · COM 接口就绪"
                          : "本机未安装 CATIA V5（可下载离线宏脚本给主机厂工位运行）"}
                    </span>
                  </div>
                  <p className="text-[11px] opacity-90 leading-relaxed">
                    {catiaStatus?.message ?? "正在探测本机 CATIA V5 状态…"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={handleRefresh}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
                  重新检测
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5">
                <label className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <FolderOpen className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  <span>可选：导入客户数模路径（.stp / .igs / .CATPart）</span>
                </label>
                <input
                  type="text"
                  value={stepFilePath}
                  onChange={(e) => setStepFilePath(e.target.value)}
                  placeholder="例如：C:\Models\CowlGrille_OEM.stp"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={syncingScope !== null}
                  onClick={() => handleSyncCatia("stage")}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 font-semibold cursor-pointer disabled:opacity-50 transition"
                >
                  <Layers className="w-4 h-4 text-blue-600" aria-hidden="true" />
                  <span>
                    {syncingScope === "stage"
                      ? "正在生成 CATIA 阶段脚本…"
                      : `同步当前阶段（${NODE_LABELS[selectedNodeId]}）`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={syncingScope !== null}
                  onClick={() => handleSyncCatia("all")}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer disabled:opacity-50 shadow-xs transition"
                >
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {syncingScope === "all"
                      ? "正在推送 CATIA 8 模块…"
                      : "一键在 CATIA 组装全套 8 模块 3D 模具"}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <span className="text-[11px] text-slate-500">离线外发 CATIA 脚本（含 Knowledgeware 参数）：</span>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={catScriptUrl}
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-[11px]"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                    下载 .CATScript 宏
                  </a>
                  <a
                    href={catVbsUrl}
                    download
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-[11px]"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    下载双击直连 .catvbs
                  </a>
                </div>
              </div>

              {catiaResult && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="font-bold text-slate-900">{catiaResult.message}</div>
                  <div className="rounded-lg bg-slate-900 text-slate-200 p-2.5 font-mono text-[10px] space-y-1 overflow-x-auto">
                    <div>输出目录：{catiaResult.outputDir}</div>
                    <div>直连脚本：{catiaResult.catvbsPath}</div>
                    <div>内部宏包：{catiaResult.catScriptPath}</div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
