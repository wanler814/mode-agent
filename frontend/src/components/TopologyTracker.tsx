import {
  AlertTriangle,
  Check,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import {
  NODE_ORDER,
  type NodeId,
  type WorkflowSession,
} from "@mold-agent/shared";

interface Props {
  session: WorkflowSession;
  selectedNodeId: NodeId;
  onSelectNode: (id: NodeId) => void;
  onOpenReviewsDrawer?: () => void;
}

export function TopologyTracker({
  session,
  selectedNodeId,
  onSelectNode,
  onOpenReviewsDrawer,
}: Props) {
  const diff = session.lastRecalcDiff;
  const milestones = session.reviewMilestones ?? [];
  const readyReviews = milestones.filter(
    (m) => m.status === "READY" || m.status === "SIGNED_OFF"
  ).length;

  return (
    <nav
      aria-label="注塑模具开发 6 大系统步骤条"
      className="bg-white border border-slate-200/90 rounded-xl px-3.5 py-2.5 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold text-slate-700">
          设计进度（点击任意步骤查看对应表单）
        </span>
        {onOpenReviewsDrawer && (
          <button
            type="button"
            onClick={onOpenReviewsDrawer}
            className="text-[11px] font-medium text-slate-500 hover:text-blue-700 transition-colors cursor-pointer"
          >
            三方评审进度 {readyReviews}/3 就绪 ↗
          </button>
        )}
      </div>

      {/* Single-Row Minimal 6-Step Horizontal Stepper */}
      <ol className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
        {NODE_ORDER.map((nodeId, idx) => {
          const node = session.nodes[nodeId];
          const isSelected = selectedNodeId === nodeId;
          const isRecalc = diff?.recalculatedNodes.includes(nodeId) ?? false;

          const circleStyle =
            node.status === "COMPLETED"
              ? "bg-emerald-600 text-white border-emerald-600"
              : node.status === "IN_PROGRESS"
                ? "bg-blue-600 text-white border-blue-600"
                : node.status === "AWAITING_APPROVAL"
                  ? "bg-amber-500 text-white border-amber-500"
                  : node.status === "BLOCKED"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-white text-slate-400 border-slate-300";

          return (
            <li key={nodeId}>
              <button
                type="button"
                onClick={() => onSelectNode(nodeId)}
                aria-current={isSelected ? "step" : undefined}
                className={[
                  "w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-all cursor-pointer",
                  isSelected
                    ? "bg-blue-50/80 border-blue-500 ring-1 ring-blue-500/30"
                    : node.status === "COMPLETED"
                      ? "bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                      : "bg-slate-50/50 border-slate-200/70 hover:bg-slate-50",
                ].join(" ")}
              >
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 text-[10px] font-bold font-num ${circleStyle}`}
                >
                  {node.status === "COMPLETED" ? (
                    <Check className="w-3 h-3" aria-hidden="true" />
                  ) : node.status === "IN_PROGRESS" ? (
                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : node.status === "AWAITING_APPROVAL" ? (
                    <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  ) : node.status === "BLOCKED" ? (
                    <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    idx + 1
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  <div
                    className={`text-xs truncate ${
                      isSelected
                        ? "font-bold text-blue-950"
                        : node.status === "PENDING"
                          ? "font-medium text-slate-500"
                          : "font-semibold text-slate-800"
                    }`}
                  >
                    {node.shortTitle.replace(/^0\d\s*/, "")}
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-slate-400 leading-tight">
                    <span>
                      {node.status === "COMPLETED"
                        ? "已完成"
                        : node.status === "IN_PROGRESS"
                          ? "生成中…"
                          : node.status === "AWAITING_APPROVAL"
                            ? "待审批"
                            : node.status === "BLOCKED"
                              ? "待补全"
                              : "待推进"}
                    </span>
                    {isRecalc && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-blue-600 inline-block"
                        title="已增量重算"
                      />
                    )}
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
