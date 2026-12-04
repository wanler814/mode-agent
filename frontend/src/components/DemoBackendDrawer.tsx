import { useEffect } from "react";
import {
  Activity,
  Calculator,
  ClipboardCheck,
  Code2,
  FileText,
  History,
  Layers,
  MailWarning,
  RotateCcw,
  Wrench,
  X,
} from "lucide-react";
import {
  NODE_ORDER,
  type CadPluginTarget,
  type NodeId,
  type ReasoningStep,
  type StateTransitionEdge,
  type WorkflowSession,
} from "@mold-agent/shared";
import { api } from "../api/client";
import { AgentTracePanel } from "./AgentTracePanel";
import { CadPluginPayloadPanel } from "./CadPluginPayloadPanel";
import { FormulaProvenance } from "./FormulaProvenance";

export type DemoDrawerTab = "trace" | "reviews" | "history" | "tech";

interface Props {
  open: boolean;
  activeTab: DemoDrawerTab;
  onChangeTab: (tab: DemoDrawerTab) => void;
  onClose: () => void;
  session: WorkflowSession;
  selectedNodeId: NodeId;
  traces: ReasoningStep[];
  transitions: StateTransitionEdge[];
  isStreaming: boolean;
  busy: boolean;
  onSelectNode: (nodeId: NodeId) => void;
  onRollbackSnapshot: (snapshotId: string) => void;
  onSwitchCadPlugin: (nodeId: NodeId, plugin: CadPluginTarget) => void;
}

export function DemoBackendDrawer({
  open,
  activeTab,
  onChangeTab,
  onClose,
  session,
  selectedNodeId,
  traces,
  transitions,
  isStreaming,
  busy,
  onSelectNode,
  onRollbackSnapshot,
  onSwitchCadPlugin,
}: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeNode = session.nodes[selectedNodeId];
  const milestones = session.reviewMilestones ?? [];
  const snapshots = session.snapshots ?? [];
  const allRisks = NODE_ORDER.flatMap((id) => session.nodes[id].risks);
  const cadPayload =
    selectedNodeId === "node2"
      ? session.nodes.node2.deliverable?.cadPluginPayload
      : selectedNodeId === "node4"
        ? session.nodes.node4.deliverable?.cadPluginPayload
        : session.nodes.node2.deliverable?.cadPluginPayload ??
          session.nodes.node4.deliverable?.cadPluginPayload;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="后端与答辩演示抽屉面板"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
        onClick={onClose}
      />

      {/* Slide-over Panel */}
      <aside className="relative z-10 w-full max-w-[580px] bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              后端引擎与演示详情抽屉
            </h2>
            <p className="text-[11px] text-slate-500">
              平时默认收起保持界面清爽；汇报演示或排查底层数据时随时展开
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* 4 Clean Tabs */}
        <div className="px-4 pt-2.5 border-b border-slate-200 flex gap-1 bg-white overflow-x-auto">
          {(
            [
              { id: "trace", label: `AI 思考轨迹 (${traces.length})`, icon: Activity },
              { id: "reviews", label: "三方评审与报警", icon: ClipboardCheck },
              { id: "history", label: `特征树与回溯 (${snapshots.length})`, icon: History },
              { id: "tech", label: "公式与外挂代码", icon: Calculator },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={[
                  "inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer",
                  active
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-500 hover:text-slate-800",
                ].join(" ")}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === "trace" && (
            <div className="space-y-3">
              <div className="text-xs text-slate-500">
                实时记录 Agent 每一节点的 ReAct 思考、经验库 RAG 检索、确定性公式工具调用与显式状态机跳转路径：
              </div>
              <AgentTracePanel
                traces={traces}
                transitions={transitions}
                isStreaming={isStreaming}
                defaultExpanded
              />
            </div>
          )}

          {activeTab === "reviews" && (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold text-slate-800">
                  三次三方评审里程碑（备料 → 粗加工 → 结构确认）
                </h3>
                {milestones.map((m) => {
                  const ready = m.status === "READY" || m.status === "SIGNED_OFF";
                  return (
                    <div
                      key={m.id}
                      className={`rounded-xl border p-3 text-xs ${
                        ready ? "bg-emerald-50/70 border-emerald-200" : "bg-slate-50 border-slate-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-bold text-slate-900">{m.title}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            m.status === "SIGNED_OFF"
                              ? "bg-emerald-600 text-white"
                              : m.status === "READY"
                                ? "bg-blue-600 text-white"
                                : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {m.status === "SIGNED_OFF" ? "已通过" : m.status === "READY" ? "已就绪可评审" : "待前置"}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mb-1">触发条件：{m.triggerGate}</div>
                      <p className="text-slate-700">{m.summary}</p>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-800">
                  风险分级通报清单（大问题当天邮件报警 vs 小问题并入评审）
                </h3>
                {allRisks.length === 0 ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-800">
                    当前已完成系统无阻断级大问题或遗留告警。
                  </div>
                ) : (
                  allRisks.map((r) => (
                    <div
                      key={`${r.nodeId}-${r.code}`}
                      className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{r.title}</span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                            r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK"
                              ? "bg-rose-100 text-rose-700"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          <MailWarning className="w-3 h-3" aria-hidden="true" />
                          {r.alertTier === "EMAIL_TODAY" || r.severity === "BLOCK"
                            ? "大问题·当天邮件研发"
                            : "小问题·并入评审"}
                        </span>
                      </div>
                      <p className="text-slate-600">{r.detail}</p>
                      <p className="text-blue-700 font-medium">对策：{r.recommendedAction}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "history" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Layers className="w-4 h-4 text-blue-600" aria-hidden="true" />
                  UG 部件导航树（点击切换主视口阶段）
                </div>
                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                  {NODE_ORDER.map((nid, idx) => {
                    const st = session.nodes[nid];
                    const active = selectedNodeId === nid;
                    return (
                      <button
                        key={nid}
                        type="button"
                        onClick={() => {
                          onSelectNode(nid);
                          onClose();
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left cursor-pointer ${
                          active ? "bg-blue-50 text-blue-900 font-semibold" : "bg-white hover:bg-slate-50 text-slate-700"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Wrench className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                          0{idx + 1}_{st.title}
                        </span>
                        <span className="font-num text-[11px] text-slate-500">
                          {st.status === "COMPLETED" ? `✓ Rev.${st.revision}` : st.status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                  <span className="inline-flex items-center gap-1.5">
                    <History className="w-4 h-4 text-amber-600" aria-hidden="true" />
                    步骤快照回溯（发现改错一键回退）
                  </span>
                  <span className="font-num text-slate-400">{snapshots.length} 个快照</span>
                </div>
                {snapshots.length === 0 ? (
                  <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    暂无历史快照，完成任意节点或改参后自动保存。
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {snapshots
                      .slice()
                      .reverse()
                      .map((snap) => (
                        <div
                          key={snap.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 truncate">{snap.label}</div>
                            <div className="text-[10px] text-slate-400 font-num">
                              {snap.id} · 恢复至 {NODE_ORDER[snap.executedUpToIndex].toUpperCase()}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              onRollbackSnapshot(snap.id);
                              onClose();
                            }}
                            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-[11px] cursor-pointer disabled:opacity-40"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            回退至此
                          </button>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "tech" && (
            <div className="space-y-4">
              {/* Quick 4-in-1 Deliverables Download */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="text-xs font-bold text-slate-800">
                  工程脚本与主机厂报告直接导出
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={api.exportUrl(session.sessionId, "nx-open")}
                    download
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    <Code2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    下载 NX Open Python (.py)
                  </a>
                  <a
                    href={api.exportUrl(session.sessionId, "dfm-html")}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800"
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    打开主机厂可编辑 DFM 报告
                  </a>
                </div>
              </div>

              {/* Formula Provenance for Active Node */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-800">
                  当前系统确定性公式溯源（{activeNode.title} · 0 LLM 心算）
                </h3>
                {activeNode.formulaTraces.length > 0 ? (
                  <FormulaProvenance traces={activeNode.formulaTraces} nodeTitle={activeNode.title} />
                ) : (
                  <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    当前系统尚未生成公式记录。
                  </div>
                )}
              </div>

              {/* CAD Plugin Payload (VTE / Yanxiu / CATIA CAA) */}
              {cadPayload && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-slate-800">
                    外挂标准件派生与参数下发 JSON（{session.cadPlugin}）
                  </h3>
                  <CadPluginPayloadPanel
                    payload={cadPayload}
                    exportPayloadUrl={api.exportUrl(session.sessionId, "cad-payload")}
                    onSwitchPlugin={(p) =>
                      onSwitchCadPlugin(selectedNodeId === "node4" ? "node4" : "node2", p)
                    }
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
