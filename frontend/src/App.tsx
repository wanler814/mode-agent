import { useEffect, useState } from "react";
import {
  BookOpen,
  Boxes,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Settings,
} from "lucide-react";
import {
  NODE_ORDER,
  type CadPluginTarget,
  type LearnedCaseItem,
  type NodeId,
  type PresetCase,
  type ReasoningStep,
  type StateTransitionEdge,
  type WorkflowSession,
} from "@mold-agent/shared";
import {
  api,
  type CatiaStatusInfo,
  type FreeCadStatusInfo,
  type LlmPublicStatus,
  type SessionSummaryItem,
} from "./api/client";
import { CatiaConnectDialog } from "./components/CatiaConnectDialog";
import { DeliverableWorkbench } from "./components/DeliverableWorkbench";
import { DemoBackendDrawer, type DemoDrawerTab } from "./components/DemoBackendDrawer";
import { ExperienceKbDialog } from "./components/ExperienceKbDialog";
import { LeftChatPane } from "./components/LeftChatPane";
import { LlmSettingsDialog } from "./components/LlmSettingsDialog";
import { TopologyTracker } from "./components/TopologyTracker";
import { UgMoldViewport } from "./components/UgMoldViewport";

function pickDefaultSelectedNode(session: WorkflowSession): NodeId {
  if (session.pendingInterrupt) return session.pendingInterrupt.nodeId;
  for (let i = NODE_ORDER.length - 1; i >= 0; i--) {
    const id = NODE_ORDER[i];
    if (session.nodes[id]?.deliverable) return id;
  }
  return "node1";
}

export function App() {
  const [presets, setPresets] = useState<PresetCase[]>([]);
  const [sessionsList, setSessionsList] = useState<SessionSummaryItem[]>([]);
  const [session, setSession] = useState<WorkflowSession | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<NodeId>("node1");
  const [executionMode, setExecutionMode] = useState<"step" | "auto">("step");
  const [chatVisible, setChatVisible] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DemoDrawerTab>("trace");
  const [llmMode, setLlmMode] = useState<"live_llm" | "local_fallback">("local_fallback");
  const [llmConfig, setLlmConfig] = useState<LlmPublicStatus | null>(null);
  const [llmDialogOpen, setLlmDialogOpen] = useState(false);
  const [kbDialogOpen, setKbDialogOpen] = useState(false);
  const [catiaDialogOpen, setCatiaDialogOpen] = useState(false);
  const [freecadStatus, setFreecadStatus] = useState<FreeCadStatusInfo | null>(null);
  const [catiaStatus, setCatiaStatus] = useState<CatiaStatusInfo | null>(null);
  const [autoDistillKb, setAutoDistillKb] = useState(false);
  const [learnedCases, setLearnedCases] = useState<LearnedCaseItem[]>([]);
  const [customMaterials, setCustomMaterials] = useState<Record<string, unknown>>({});
  const [liveTraces, setLiveTraces] = useState<ReasoningStep[]>([]);
  const [liveTransitions, setLiveTransitions] = useState<StateTransitionEdge[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<{
    text: string;
    verdict: "PASS" | "WARN" | "BLOCK" | null;
    nodeId?: NodeId;
  } | null>(null);

  const openDrawer = (tab: DemoDrawerTab) => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const refreshSessionsList = async () => {
    const list = await api.listSessions();
    setSessionsList(list.sessions);
  };

  const refreshLearnedCases = async () => {
    const res = await api.listLearnedCases();
    setLearnedCases(res.cases);
    setCustomMaterials(res.customMaterials);
  };

  const refreshCadStatus = async () => {
    try {
      const [fcRes, catRes] = await Promise.all([
        api.getFreeCadStatus().catch(() => null),
        api.getCatiaStatus().catch(() => null),
      ]);
      if (fcRes) setFreecadStatus(fcRes.status);
      if (catRes) setCatiaStatus(catRes.status);
    } catch {
      // Non-fatal: keep last status
    }
  };

  const runLiveStream = async (
    sessionId: string,
    payload: Parameters<typeof api.streamWorkflow>[1],
    preferredFinalNode?: NodeId
  ) => {
    setBusy(true);
    setIsStreaming(true);
    setErrorMsg(null);
    if (payload.action === "run" || payload.action === "message" || payload.action === "fill_missing") {
      setLiveTraces([]);
      setLiveTransitions([]);
    }
    try {
      let guardTriggered: string | undefined;
      const finalSession = await api.streamWorkflow(
        sessionId,
        {
          executionMode,
          ...payload,
        },
        (ev) => {
          if (ev.type === "node_start" && ev.nodeId) {
            setSelectedNodeId(ev.nodeId);
          } else if (ev.type === "trace" && ev.step) {
            setLiveTraces((prev) => [...prev, ev.step!]);
          } else if (ev.type === "transition" && ev.edge) {
            setLiveTransitions((prev) => [...prev, ev.edge!]);
          } else if (ev.type === "session_update" && ev.session) {
            setSession(ev.session);
          } else if (ev.type === "done" && ev.session) {
            guardTriggered = ev.guardTriggered;
            setSession(ev.session);
            setLiveTraces(ev.session.reasoningTrace ?? []);
            setLiveTransitions(ev.session.transitions ?? []);
          }
        }
      );

      if (finalSession && !guardTriggered) {
        if (finalSession.pendingInterrupt) {
          setSelectedNodeId(finalSession.pendingInterrupt.nodeId);
          setChatVisible(true);
        } else if (preferredFinalNode) {
          setSelectedNodeId(preferredFinalNode);
        } else {
          setSelectedNodeId(pickDefaultSelectedNode(finalSession));
        }
      }
      await Promise.all([refreshSessionsList(), refreshLearnedCases()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "流式状态机执行失败");
    } finally {
      setIsStreaming(false);
      setBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [healthRes, llmRes, presetRes, listRes, kbRes, fcRes, catiaRes] = await Promise.all([
          api.health(),
          api.getLlmConfig(),
          api.presets(),
          api.listSessions(),
          api.listLearnedCases(),
          api.getFreeCadStatus().catch(() => null),
          api.getCatiaStatus().catch(() => null),
        ]);
        if (!active) return;
        setLlmMode(healthRes.llmMode);
        setLlmConfig(llmRes.config);
        setPresets(presetRes.presets);
        setSessionsList(listRes.sessions);
        setLearnedCases(kbRes.cases);
        setCustomMaterials(kbRes.customMaterials);
        if (fcRes) setFreecadStatus(fcRes.status);
        if (catiaRes) setCatiaStatus(catiaRes.status);

        if (listRes.sessions.length > 0) {
          const loaded = await api.getSession(listRes.sessions[0].sessionId);
          if (!active) return;
          setSession(loaded.session);
          setLiveTraces(loaded.session.reasoningTrace ?? []);
          setLiveTransitions(loaded.session.transitions ?? []);
          setSelectedNodeId(pickDefaultSelectedNode(loaded.session));
        } else {
          const created = await api.createSession({
            presetId: "preset-cowl-grille-flagship",
            deferRun: true,
            executionMode: "step",
          });
          if (!active) return;
          setSession(created.session);
          await runLiveStream(
            created.session.sessionId,
            { action: "run", executionMode: "step" },
            "node1"
          );
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "后端服务连接失败，请确认 3001 端口已启动");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Live Bidirectional Sync Listener: auto-refreshes Web Workbench when FreeCAD pushes parameter edits!
  useEffect(() => {
    if (!session || busy || isStreaming) return;
    const currentId = session.sessionId;
    const currentUpdatedAt = session.updatedAt;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const meta = await api.getSessionMeta(currentId);
        if (cancelled) return;
        if (meta.updatedAt && meta.updatedAt !== currentUpdatedAt) {
          const fresh = await api.getSession(currentId);
          if (cancelled) return;
          setSession(fresh.session);
          setLiveTraces(fresh.session.reasoningTrace ?? []);
          setLiveTransitions(fresh.session.transitions ?? []);
          const v = fresh.session.lastRecalcDiff?.verdict ?? meta.verdict;
          const trigNode = fresh.session.lastRecalcDiff?.triggeredNodeId;
          setSyncNotice({
            text:
              fresh.session.lastRecalcDiff?.verdictTitle ??
              "已实时接收 FreeCAD 1.1 改参回传并完成 AI 重新审查！",
            verdict: v ?? null,
            nodeId: trigNode,
          });
          window.setTimeout(() => {
            setSyncNotice((prev) => (prev ? null : prev));
          }, 7000);
        }
      } catch {
        // Ignore transient polling errors
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session?.sessionId, session?.updatedAt, busy, isStreaming]);

  const handleStartPreset = async (presetId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.createSession({
        presetId,
        deferRun: true,
        executionMode,
      });
      setSession(res.session);
      setSelectedNodeId("node1");
      await runLiveStream(
        res.session.sessionId,
        { action: "run", executionMode },
        executionMode === "step" ? "node1" : undefined
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "创建预设工单失败");
      setBusy(false);
    }
  };

  const handleNewBlankSession = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.createSession({ title: "空白注塑模具工单", executionMode });
      setSession(res.session);
      setLiveTraces([]);
      setLiveTransitions([]);
      setSelectedNodeId("node1");
      setChatVisible(true);
      await refreshSessionsList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "新建工单失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchSession = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.getSession(id);
      setSession(res.session);
      setLiveTraces(res.session.reasoningTrace ?? []);
      setLiveTransitions(res.session.transitions ?? []);
      setSelectedNodeId(pickDefaultSelectedNode(res.session));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载工单失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSendMessage = async (text: string) => {
    if (!session) return;
    await runLiveStream(session.sessionId, { action: "message", content: text, executionMode });
  };

  const handleSubmitMissing = async (fields: Record<string, unknown>) => {
    if (!session) return;
    await runLiveStream(session.sessionId, { action: "fill_missing", fields, executionMode });
  };

  const handleResolveApproval = async (payload: {
    nodeId: NodeId;
    decision: "APPROVE_WITH_NOTE" | "MODIFY_AND_RERUN";
    approver?: string;
    note: string;
    patch?: Record<string, unknown>;
    saveToKb?: boolean;
  }) => {
    if (!session) return;
    await runLiveStream(session.sessionId, {
      action: "approve",
      approval: payload,
      executionMode,
    });
  };

  const handleAdvanceNextNode = async () => {
    if (!session) return;
    await runLiveStream(session.sessionId, { action: "advance", executionMode: "step" });
  };

  const handleRunRemaining = async () => {
    if (!session) return;
    await runLiveStream(session.sessionId, { action: "run_remaining", executionMode: "auto" });
  };

  const handleRollbackSnapshot = async (snapshotId: string) => {
    if (!session) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.rollbackSnapshot(session.sessionId, snapshotId);
      setSession(res.session);
      setSelectedNodeId(pickDefaultSelectedNode(res.session));
      await refreshSessionsList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "步骤快照回溯失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCalibrateNovelMaterial = async (cal: {
    materialKey: string;
    shrinkageLow: number;
    shrinkageHigh: number;
    maxFlowRatio: number;
    baseDraftDeg: number;
    ventDepthMm: number;
    judgment: string;
  }) => {
    if (!session) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.saveLearnedCase({
        title: `新材料标定入库：${cal.materialKey}`,
        keywords: [cal.materialKey, "新材料", "标定", session.partSpec.partName ?? ""].filter(Boolean),
        nodeId: "node1",
        scenarioType: "CUSTOM_MATERIAL",
        engineeringJudgment: cal.judgment,
        approver: "资深工艺师",
        sessionId: session.sessionId,
        calibratedMaterial: {
          key: cal.materialKey,
          shrinkagePct: [cal.shrinkageLow, cal.shrinkageHigh],
          minWallMm: 1.4,
          maxWallMm: 3.8,
          baseDraftDeg: cal.baseDraftDeg,
          maxFlowRatio: cal.maxFlowRatio,
          ventDepthMm: [cal.ventDepthMm, Math.round((cal.ventDepthMm + 0.01) * 1000) / 1000],
        },
      });
      setLearnedCases(res.cases);
      setCustomMaterials(res.customMaterials);
      const reloaded = await api.getSession(session.sessionId);
      setSession(reloaded.session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "标定入库失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePatchNode = async (nodeId: NodeId, patch: Record<string, unknown>) => {
    if (!session) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.patchNodeOverride(session.sessionId, nodeId, patch);
      setSession(res.session);
      setSelectedNodeId(nodeId);
      await refreshSessionsList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "参数修改与重算失败");
    } finally {
      setBusy(false);
    }
  };

  const handleOverrideRule = async (payload: {
    nodeId: NodeId;
    ruleCode?: string;
    ruleTitle?: string;
    rationale: string;
    approver?: string;
    saveToKb?: boolean;
  }) => {
    if (!session) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.overrideRule(session.sessionId, payload);
      setSession(res.session);
      await Promise.all([refreshSessionsList(), refreshLearnedCases()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "专家规则覆盖失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchPluginFromDrawer = (nodeId: NodeId, plugin: CadPluginTarget) => {
    handlePatchNode(nodeId, { cadPlugin: plugin });
  };

  const handleRefineSession = async (instruction: string, autoOptimize = true) => {
    if (!session) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.refineSession(session.sessionId, {
        instruction,
        autoOptimize,
        saveEvolutionToKb: true,
      });
      setSession(res.session);
      await Promise.all([refreshSessionsList(), refreshLearnedCases()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "终审改进自循环执行失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRunMultiAgentEvolution = async () => {
    if (!session) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.runMultiAgentEvolution(session.sessionId, {
        autoOptimize: true,
        saveEvolutionToKb: true,
      });
      setSession(res.session);
      await Promise.all([refreshSessionsList(), refreshLearnedCases()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "多 Agent 进化执行失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Minimal Clean Top Header */}
      <header className="bg-white border-b border-slate-200 px-4 py-2 sticky top-0 z-20">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setChatVisible((v) => !v)}
              title={chatVisible ? "收起左侧对话栏（放大工作台）" : "展开左侧对话栏"}
              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              {chatVisible ? (
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <div className="w-7 h-7 rounded-lg bg-blue-700 text-white flex items-center justify-center">
              <Boxes className="w-4 h-4" aria-hidden="true" />
            </div>
            <h1 className="text-sm font-bold text-slate-900">
              MoldAgent Studio
              <span className="ml-2 font-normal text-xs text-slate-400 hidden sm:inline">
                UG 模具协同工作台
              </span>
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sessionsList.length > 0 && session && (
              <select
                aria-label="切换历史开发工单"
                value={session.sessionId}
                onChange={(e) => handleSwitchSession(e.target.value)}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs bg-slate-50 text-slate-800 max-w-[220px] truncate"
              >
                {sessionsList.map((s) => (
                  <option key={s.sessionId} value={s.sessionId}>
                    {s.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleNewBlankSession}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
              新建
            </button>

            <button
              type="button"
              onClick={() => setKbDialogOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
              经验库 ({learnedCases.length})
            </button>

            {/* Unified Slide-Over Backend / Demo Drawer Trigger */}
            <button
              type="button"
              onClick={() => openDrawer("trace")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              <PanelRightOpen className="w-3.5 h-3.5 text-blue-300" aria-hidden="true" />
              后端 / 演示抽屉
              {liveTraces.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-[10px] font-num">
                  {liveTraces.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setLlmDialogOpen(true)}
              title="模型 API 设置"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                llmMode === "live_llm"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <Settings className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden md:inline">
                {llmMode === "live_llm" ? llmConfig?.model ?? "LLM" : "模型"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {syncNotice && (
        <div role="status" className="max-w-[1600px] w-full mx-auto px-4 pt-3">
          <div
            className={`text-xs rounded-lg px-3.5 py-2 border font-semibold flex items-center justify-between gap-2 ${
              syncNotice.verdict === "BLOCK"
                ? "bg-rose-50 border-rose-300 text-rose-900"
                : syncNotice.verdict === "WARN"
                  ? "bg-amber-50 border-amber-300 text-amber-950"
                  : "bg-emerald-50 border-emerald-300 text-emerald-900"
            }`}
          >
            <span>🔄 FreeCAD 双向实时同步：{syncNotice.text}</span>
            <div className="flex items-center gap-2 shrink-0">
              {syncNotice.nodeId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNodeId(syncNotice.nodeId!);
                    setSyncNotice(null);
                  }}
                  className="px-2 py-0.5 rounded bg-white/80 hover:bg-white border border-current/25 text-[11px] font-bold cursor-pointer"
                >
                  定位到对应节点修改 →
                </button>
              )}
              <button
                type="button"
                onClick={() => setSyncNotice(null)}
                className="text-[11px] opacity-70 hover:opacity-100 cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="max-w-[1600px] w-full mx-auto px-4 pt-3">
          <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg px-3.5 py-2">
            提示：{errorMsg}
          </div>
        </div>
      )}

      {/* Calm, Focused Level-0 Main Workspace */}
      <main className="max-w-[1600px] w-full mx-auto p-4 flex-1">
        {!session ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            正在初始化工作台…
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Collapsible Left Chat Pane */}
            {chatVisible && (
              <div className="lg:col-span-4">
                <LeftChatPane
                  session={session}
                  presets={presets}
                  busy={busy}
                  onStartPreset={handleStartPreset}
                  onSendMessage={handleSendMessage}
                  onSubmitMissing={handleSubmitMissing}
                  onResolveApproval={handleResolveApproval}
                  onCalibrateNovelMaterial={handleCalibrateNovelMaterial}
                />
              </div>
            )}

            {/* Focused Right Workspace: ONLY 3 Calm Blocks (Stepper + UG Canvas + Single-Node Sheet) */}
            <div className={chatVisible ? "lg:col-span-8 space-y-3.5" : "lg:col-span-12 max-w-5xl mx-auto w-full space-y-3.5"}>
              <TopologyTracker
                session={session}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                onOpenReviewsDrawer={() => openDrawer("reviews")}
              />
              <UgMoldViewport
                session={session}
                selectedNodeId={selectedNodeId}
                busy={busy}
                freecadStatus={freecadStatus}
                catiaStatus={catiaStatus}
                onFixAllPartingFaults={() => handlePatchNode("node1", { fixAllPartingFaults: true })}
                onFixSinglePartingFault={(fid) => handlePatchNode("node1", { fixPartingFaultId: fid })}
                onOpenHistoryDrawer={() => openDrawer("history")}
                onOpenCatiaDialog={() => setCatiaDialogOpen(true)}
              />
              <DeliverableWorkbench
                session={session}
                selectedNodeId={selectedNodeId}
                executionMode={executionMode}
                onChangeExecutionMode={setExecutionMode}
                onSelectNode={setSelectedNodeId}
                onAdvanceNextNode={handleAdvanceNextNode}
                onRunRemaining={handleRunRemaining}
                onOpenTechDrawer={() => openDrawer("tech")}
                onOpenAgentsDrawer={() => openDrawer("agents")}
                busy={busy}
                onPatchNode={handlePatchNode}
                onRefineSession={handleRefineSession}
                onRunMultiAgentEvolution={handleRunMultiAgentEvolution}
                onOverrideRule={handleOverrideRule}
                onDistillCurrentDiff={() => {
                  setAutoDistillKb(true);
                  setKbDialogOpen(true);
                }}
              />
            </div>
          </div>
        )}
      </main>

      {/* Level-2 On-Demand Slide-Over Backend & Demo Drawer (Collapsed by Default!) */}
      {session && (
        <DemoBackendDrawer
          open={drawerOpen}
          activeTab={drawerTab}
          onChangeTab={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          session={session}
          selectedNodeId={selectedNodeId}
          traces={liveTraces}
          transitions={liveTransitions}
          isStreaming={isStreaming}
          busy={busy}
          onSelectNode={setSelectedNodeId}
          onRollbackSnapshot={handleRollbackSnapshot}
          onSwitchCadPlugin={handleSwitchPluginFromDrawer}
          onRunMultiAgentEvolution={handleRunMultiAgentEvolution}
        />
      )}

      <ExperienceKbDialog
        open={kbDialogOpen}
        onClose={() => {
          setKbDialogOpen(false);
          setAutoDistillKb(false);
        }}
        cases={learnedCases}
        customMaterials={customMaterials}
        currentSessionId={session?.sessionId}
        currentSessionTitle={session?.title}
        autoDistillSession={autoDistillKb}
        onAutoDistillConsumed={() => setAutoDistillKb(false)}
        onSaved={(next) => {
          setLearnedCases(next.cases);
          setCustomMaterials(next.customMaterials);
        }}
      />
      {session && (
        <CatiaConnectDialog
          open={catiaDialogOpen}
          onClose={() => setCatiaDialogOpen(false)}
          session={session}
          selectedNodeId={selectedNodeId}
          freecadStatus={freecadStatus}
          catiaStatus={catiaStatus}
          onRefreshStatus={refreshCadStatus}
        />
      )}
      <LlmSettingsDialog
        open={llmDialogOpen}
        config={llmConfig}
        onClose={() => setLlmDialogOpen(false)}
        onSaved={(nextCfg) => {
          setLlmConfig(nextCfg);
          setLlmMode(nextCfg.mode);
        }}
      />
    </div>
  );
}

export default App;
