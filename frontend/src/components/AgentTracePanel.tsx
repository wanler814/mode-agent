import { useEffect, useState } from "react";
import {
  ArrowRight,
  Brain,
  ChevronDown,
  ChevronRight,
  Database,
  GitBranch,
  Loader2,
  Sparkles,
  Wrench,
} from "lucide-react";
import type { ReasoningStep, StateTransitionEdge } from "@mold-agent/shared";

interface Props {
  traces: ReasoningStep[];
  transitions: StateTransitionEdge[];
  isStreaming: boolean;
  defaultExpanded?: boolean;
}

const PHASE_META: Record<
  ReasoningStep["phase"],
  { label: string; cls: string; icon: typeof Brain }
> = {
  THOUGHT: { label: "思考分析", cls: "bg-indigo-50 text-indigo-800 border-indigo-200", icon: Brain },
  RETRIEVE: { label: "经验检索", cls: "bg-teal-50 text-teal-800 border-teal-200", icon: Database },
  TOOL_CALL: { label: "确定性工具", cls: "bg-blue-50 text-blue-800 border-blue-200", icon: Wrench },
  DECISION: { label: "工程判断", cls: "bg-amber-50 text-amber-800 border-amber-300", icon: Sparkles },
  TRANSITION: { label: "状态路由", cls: "bg-slate-100 text-slate-800 border-slate-300", icon: GitBranch },
};

export function AgentTracePanel({ traces, transitions, isStreaming, defaultExpanded = false }: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    if (defaultExpanded) {
      setExpanded(true);
    } else if (isStreaming) {
      setExpanded(true);
    } else if (traces.length > 0) {
      setExpanded(false);
    }
  }, [isStreaming, defaultExpanded]);

  if (traces.length === 0 && transitions.length === 0 && !isStreaming) return null;

  return (
    <section
      aria-label="显式状态机执行轨迹与 Agent ReAct 思考过程"
      className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-50/90 hover:bg-slate-100/80 transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {isStreaming ? (
            <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
          ) : (
            <GitBranch className="w-3.5 h-3.5 text-indigo-700 shrink-0" aria-hidden="true" />
          )}
          <span className="text-xs font-bold text-slate-900">
            状态机流转 & ReAct 思考轨迹（{traces.length} 步）
          </span>
          {!expanded && transitions.length > 0 && (
            <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-num text-slate-500 truncate max-w-[380px]">
              {transitions.map((e) => e.to.toUpperCase()).join(" → ")}
            </span>
          )}
          {isStreaming && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-100 text-blue-800">
              流式执行中...
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
          <span>{expanded ? "收起轨迹" : "展开查看思考过程"}</span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="p-3.5 space-y-3 border-t border-slate-200">
          {/* State Transition Path Bar */}
          {transitions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-slate-600 mr-1">状态转移路径：</span>
              {transitions.map((edge, idx) => (
                <span
                  key={`${edge.from}-${edge.to}-${idx}`}
                  className={[
                    "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-num",
                    edge.status === "TAKEN"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                      : edge.status === "AWAITING_APPROVAL"
                        ? "bg-amber-50 border-amber-300 text-amber-900"
                        : "bg-rose-50 border-rose-300 text-rose-800",
                  ].join(" ")}
                  title={edge.condition}
                >
                  <span>{edge.from.toUpperCase()}</span>
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  <span className="font-bold">{edge.to.toUpperCase()}</span>
                </span>
              ))}
            </div>
          )}

          {/* Live ReAct Steps Stream */}
          <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
            {traces.map((step) => {
              const meta = PHASE_META[step.phase];
              const Icon = meta.icon;
              return (
                <div
                  key={step.id}
                  className="flex items-start gap-2 rounded-lg border border-slate-200/80 bg-slate-50/50 px-2.5 py-2 text-xs"
                >
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold shrink-0 mt-0.5 ${meta.cls}`}
                  >
                    <Icon className="w-3 h-3" aria-hidden="true" />
                    {step.nodeId.toUpperCase()} · {meta.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{step.title}</span>
                      {step.confidencePct !== undefined && (
                        <span
                          className={`font-num text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                            step.confidencePct >= 85
                              ? "bg-emerald-100 text-emerald-800"
                              : step.confidencePct >= 55
                                ? "bg-amber-100 text-amber-900"
                                : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          置信度 {step.confidencePct}%
                        </span>
                      )}
                      {step.source && (
                        <span className="font-num text-[10px] text-slate-400">[{step.source}]</span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      {step.content}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
