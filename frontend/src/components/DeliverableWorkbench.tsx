import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Check,
  CheckCircle2,
  Code2,
  FastForward,
  FileText,
  GraduationCap,
  LayoutList,
  Loader2,
  Maximize2,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import {
  NODE_ORDER,
  type CadPluginTarget,
  type MoldStandard,
  type NodeId,
  type PartingRepairMethod,
  type RiskLevel,
  type SystemSubStep,
  type WorkflowSession,
} from "@mold-agent/shared";
import { api } from "../api/client";
import { BomExportPanel } from "./BomExportPanel";
import { LiveProgressiveBomCard } from "./LiveProgressiveBomCard";

interface Props {
  session: WorkflowSession;
  selectedNodeId: NodeId;
  executionMode: "step" | "auto";
  onChangeExecutionMode: (mode: "step" | "auto") => void;
  onSelectNode: (nodeId: NodeId) => void;
  onAdvanceNextNode: () => void;
  onRunRemaining: () => void;
  onOpenTechDrawer: () => void;
  onOpenAgentsDrawer?: () => void;
  busy: boolean;
  onPatchNode: (nodeId: NodeId, patch: Record<string, unknown>) => void;
  onRefineSession?: (instruction: string, autoOptimize?: boolean) => Promise<void> | void;
  onRunMultiAgentEvolution?: () => Promise<void> | void;
  onOverrideRule: (payload: {
    nodeId: NodeId;
    ruleCode?: string;
    ruleTitle?: string;
    rationale: string;
    approver?: string;
    saveToKb?: boolean;
  }) => void;
  onDistillCurrentDiff?: () => void;
}

interface KpiCardItem {
  label: string;
  value: string;
  sub: string;
  status: RiskLevel;
}

function StatusChip({ status, text }: { status: RiskLevel; text: string }) {
  const cls =
    status === "PASS"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : status === "WARN"
        ? "bg-amber-50 text-amber-800 border-amber-300"
        : "bg-rose-50 text-rose-700 border-rose-300";
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${cls}`}>
      {text}
    </span>
  );
}

function KpiHighlightStrip({ items }: { items: KpiCardItem[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
      {items.map((item) => {
        const borderCls =
          item.status === "BLOCK"
            ? "border-rose-300 bg-rose-50/50"
            : item.status === "WARN"
              ? "border-amber-300 bg-amber-50/40"
              : "border-slate-200 bg-slate-50/70";
        const valCls =
          item.status === "BLOCK"
            ? "text-rose-700"
            : item.status === "WARN"
              ? "text-amber-800"
              : "text-slate-950";
        const chipText =
          item.status === "PASS" ? "合规" : item.status === "WARN" ? "需注意" : "超红线";
        return (
          <div key={item.label} className={`rounded-xl border px-3 py-2.5 ${borderCls}`}>
            <div className="flex items-center justify-between gap-1 mb-1">
              <span className="text-[11px] font-medium text-slate-500">{item.label}</span>
              <StatusChip status={item.status} text={chipText} />
            </div>
            <div className={`font-num text-base font-extrabold tracking-tight ${valCls}`}>
              {item.value}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={item.sub}>
              {item.sub}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function SheetRow({
  id,
  label,
  value,
  sub,
  highlight,
  editable,
}: {
  id?: string;
  label: string;
  value?: string;
  sub?: string;
  highlight?: boolean;
  editable?: React.ReactNode;
}) {
  return (
    <div
      id={id}
      className={[
        "grid grid-cols-12 items-center gap-3 px-3.5 py-2.5 border-b border-slate-100 last:border-b-0 text-xs scroll-mt-28",
        highlight ? "bg-blue-50/40" : "bg-white",
      ].join(" ")}
    >
      <div className="col-span-5 text-slate-500 font-medium">{label}</div>
      <div className="col-span-7">
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[120px]">{editable}</div>
            {sub && <span className="text-[11px] text-slate-500 font-num">{sub}</span>}
          </div>
        ) : (
          <div>
            <span className="font-num text-[13px] font-bold text-slate-950">{value}</span>
            {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Interactive Expert Negotiation & Override ("我是专家 · 坚持我的改动并教 AI")
 * Shown whenever the active node has a WARN/BLOCK so senior engineers can overrule static AI rules
 * with real shop-floor rationale AND teach the AI for future parts!
 */
function ExpertOverrideNegotiator({
  nodeId,
  ruleCode,
  ruleTitle,
  detailText,
  suggestedPatch,
  suggestedLabel,
  busy,
  onAcceptAi,
  onOverrideAndTeach,
}: {
  nodeId: NodeId;
  ruleCode: string;
  ruleTitle: string;
  detailText: string;
  suggestedPatch?: Record<string, unknown>;
  suggestedLabel?: string;
  busy: boolean;
  onAcceptAi?: () => void;
  onOverrideAndTeach: (rationale: string, saveToKb: boolean) => void;
}) {
  const [openTeach, setOpenTeach] = useState(false);
  const [rationale, setRationale] = useState(
    "本厂采用激光精密蚀纹与脱模助剂工艺，一线试模实测当前参数不拉白、不卡滞，特批按此放行。"
  );
  const [saveToKb, setSaveToKb] = useState(true);

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50/80 p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-bold text-amber-950 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
            AI 静态规范提示：{ruleTitle}
          </div>
          <div className="text-[11px] text-amber-900 mt-0.5">{detailText}</div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {suggestedPatch && onAcceptAi && (
            <button
              type="button"
              disabled={busy}
              onClick={onAcceptAi}
              className="px-2.5 py-1 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              {suggestedLabel ?? "采纳 AI 建议自动修正"}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setOpenTeach((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-400 bg-white hover:bg-amber-100 text-amber-950 text-[11px] font-semibold cursor-pointer"
          >
            <GraduationCap className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
            我是专家 · 坚持此改动并教 AI
          </button>
        </div>
      </div>

      {openTeach && (
        <div className="bg-white rounded-lg border border-amber-200 p-2.5 space-y-2">
          <label className="block text-[11px] font-semibold text-slate-700">
            告诉 AI 为什么你的改动是对的（实测工艺/特例依据）：
          </label>
          <input
            type="text"
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
            placeholder="例如：本厂激光蚀纹实测 3.5° 不拉伤，或密集狗窝氮化后允许 22mm 头部"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={saveToKb}
                onChange={(e) => setSaveToKb(e.target.checked)}
              />
              同步沉淀为企业特例规则（下次同类零件 AI 自动认可，不再误报）
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOpenTeach(false)}
                className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 text-[11px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy || rationale.trim().length < 2}
                onClick={() => {
                  onOverrideAndTeach(rationale.trim(), saveToKb);
                  setOpenTeach(false);
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                确认覆盖并教 AI ({nodeId.toUpperCase()})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Actionable Engineer Checklist (Trimmed to 3-4 genuinely actionable items per stage,
 * with inline controls OR focus-jump buttons to the exact parameter row above!)
 */
function ActionableEngineerChecklist({
  nodeId,
  subSteps,
  checkedMap,
  onToggle,
  onCheckAll,
  onJumpToRow,
  node1AxisDir,
  node1PatchPri,
  onPatchNode1,
}: {
  nodeId: NodeId;
  subSteps: SystemSubStep[];
  checkedMap: Record<string, boolean>;
  onToggle: (key: string) => void;
  onCheckAll: (keys: string[]) => void;
  onJumpToRow: (rowId: string) => void;
  node1AxisDir: "+Z" | "-Z";
  node1PatchPri: "扩大面优先" | "拉伸面优先";
  onPatchNode1: (patch: Record<string, unknown>) => void;
}) {
  const humanItems = subSteps.filter((s) => s.role === "HUMAN" || s.role === "HUMAN_AI").slice(0, 4);
  const aiItems = subSteps.filter((s) => s.role === "AI_AUTO");
  const externalItems = subSteps.filter((s) => s.role === "EXTERNAL");

  const humanKeys = humanItems.map((s) => `${nodeId}:${s.stepNo}`);
  const checkedCount = humanKeys.filter((k) => checkedMap[k]).length;
  const allChecked = humanKeys.length > 0 && checkedCount === humanKeys.length;

  const renderRightAction = (stepNo: string) => {
    if (stepNo === "01.1") {
      return (
        <select
          value={node1AxisDir}
          onChange={(e) => onPatchNode1({ moldAxisDir: e.target.value })}
          onClick={(e) => e.stopPropagation()}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700"
        >
          <option value="+Z">开模轴 +Z (正向)</option>
          <option value="-Z">开模轴 -Z (反向)</option>
        </select>
      );
    }
    if (stepNo === "01.2") {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onJumpToRow("row-n1-draft");
          }}
          className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
        >
          定位改拔模/壁厚 ↗
        </button>
      );
    }
    if (stepNo === "01.4") {
      return (
        <select
          value={node1PatchPri}
          onChange={(e) => onPatchNode1({ holePatchPriority: e.target.value })}
          onClick={(e) => e.stopPropagation()}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700"
        >
          <option value="扩大面优先">补孔：扩大面优先</option>
          <option value="拉伸面优先">补孔：拉伸面优先</option>
        </select>
      );
    }
    if (stepNo === "01.5" || stepNo === "01.6") {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onJumpToRow("row-n1-stock");
          }}
          className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
        >
          定位调料块/模架 ↗
        </button>
      );
    }
    if (stepNo.startsWith("02.")) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onJumpToRow("row-n2-slider");
          }}
          className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
        >
          定位调滑块/外挂 ↗
        </button>
      );
    }
    if (stepNo.startsWith("03.")) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onJumpToRow("row-n3-stroke");
          }}
          className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
        >
          定位调顶距/顶杆 ↗
        </button>
      );
    }
    if (stepNo.startsWith("04.")) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onJumpToRow("row-n4-cool");
          }}
          className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
        >
          定位调水路/斜水路 ↗
        </button>
      );
    }
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
        在 UG 模型确认后勾选
      </span>
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
      {humanItems.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-800">
              本阶段人工核对与快捷微调（已确认 {checkedCount}/{humanItems.length}）
            </div>
            {!allChecked && (
              <button
                type="button"
                onClick={() => onCheckAll(humanKeys)}
                className="text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
              >
                全部勾选确认
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-200/70 rounded-lg border border-slate-200 bg-white overflow-hidden">
            {humanItems.map((s) => {
              const key = `${nodeId}:${s.stepNo}`;
              const checked = Boolean(checkedMap[key]);
              return (
                <div
                  key={key}
                  className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                    checked ? "bg-emerald-50/40" : "hover:bg-slate-50"
                  }`}
                >
                  <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-[200px]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggle(key)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0">
                      <div className={`font-semibold ${checked ? "text-slate-400 line-through" : "text-slate-900"}`}>
                        {s.title}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{s.summary}</div>
                    </div>
                  </label>
                  <div className="shrink-0">{renderRightAction(s.stepNo)}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(aiItems.length > 0 || externalItems.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] text-slate-400">AI 自动完成：</span>
          {aiItems.map((s) => (
            <span
              key={s.stepNo}
              title={s.summary}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] text-slate-600"
            >
              <Check className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
              {s.title}
            </span>
          ))}
          {externalItems.map((s) => (
            <span
              key={s.stepNo}
              title={s.summary}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] text-slate-500"
            >
              外部供应商：{s.title}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function DeliverableWorkbench({
  session,
  selectedNodeId,
  executionMode,
  onChangeExecutionMode,
  onSelectNode,
  onAdvanceNextNode,
  onRunRemaining,
  onOpenTechDrawer,
  onOpenAgentsDrawer,
  busy,
  onPatchNode,
  onRefineSession,
  onRunMultiAgentEvolution,
  onOverrideRule,
  onDistillCurrentDiff,
}: Props) {
  const [viewMode, setViewMode] = useState<"focus" | "overview">("focus");
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [dismissedDiffAt, setDismissedDiffAt] = useState<string | null>(null);
  const [refineText, setRefineText] = useState("");
  const debounceTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const diff = session.lastRecalcDiff;

  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  // Editable parameter state
  const [n1Nom, setN1Nom] = useState("");
  const [n1Max, setN1Max] = useState("");
  const [n1Draft, setN1Draft] = useState("");
  const [n1Tol, setN1Tol] = useState("0.2");
  const [n1Stock, setN1Stock] = useState("50");
  const [n1Std, setN1Std] = useState<MoldStandard>("HASCO");

  const [n2Plug, setN2Plug] = useState<CadPluginTarget>("VTE");
  const [n2HeadW, setN2HeadW] = useState("86");
  const [n2Hyd, setN2Hyd] = useState(false);

  const [n3Stroke, setN3Stroke] = useState("130");
  const [n3PinDia, setN3PinDia] = useState("16");
  const [n3Ej, setN3Ej] = useState<"EJECTOR_PIN_AND_BLOCK" | "STRIPPER_PLATE">("EJECTOR_PIN_AND_BLOCK");

  const [n4Dia, setN4Dia] = useState("15");
  const [n4Clear, setN4Clear] = useState("10");
  const [n4Inclined, setN4Inclined] = useState(true);

  const [n5Runner, setN5Runner] = useState<"COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER">("HOT_RUNNER");
  const [n5Cav, setN5Cav] = useState("1");
  const [n5Vol, setN5Vol] = useState("450000");

  const [n6Relief, setN6Relief] = useState("55");
  const [n6VentSi, setN6VentSi] = useState("2");
  const [n6Steel, setN6Steel] = useState<"P20" | "718H" | "H13" | "S136">("H13");

  useEffect(() => {
    setCheckedMap({});
    setDismissedDiffAt(null);
  }, [session.sessionId]);

  useEffect(() => {
    if (n1) {
      setN1Nom(String(n1.nominalWallMm));
      setN1Max(String(n1.maxWallMm));
      setN1Draft(String(n1.draftAngleDeg));
      setN1Tol(String(n1.precisionControl.productToleranceMm));
      setN1Stock(String(n1.formingParting.coreCavityBlockMm.stockMarginMm));
      setN1Std(n1.formingParting.moldStandard);
    }
    if (n2) {
      setN2Plug(n2.cadPlugin);
      setN2HeadW(String(n2.mechanisms[0]?.headWidthMm ?? 86));
      setN2Hyd(n2.mechanisms.some((m) => m.driveType === "HYDRAULIC_CYLINDER"));
    }
    if (n3) {
      setN3Stroke(String(n3.sharedEjectionStrokeMm));
      setN3PinDia(String(n3.pinDiameterMm));
      setN3Ej(n3.ejectionType);
    }
    if (n4) {
      setN4Dia(String(n4.cooling.channelDiameterMm));
      setN4Clear(String(n4.cooling.safeClearanceMm));
      setN4Inclined(n4.inclinedChannels.length > 0);
    }
    if (n5) {
      setN5Runner(n5.runnerType);
      setN5Cav(String(n5.cavityCount));
      setN5Vol(String(n5.annualVolume));
    }
    if (n6) {
      setN6Relief(String(n6.partingRelief.offsetFromPartMm));
      setN6VentSi(String(n6.venting.primaryDepthSi[0]));
      setN6Steel(n6.coreCavitySteel);
    }
  }, [session.sessionId, n1, n2, n3, n4, n5, n6]);

  const schedulePatch = (nodeId: NodeId, patch: Record<string, unknown>, immediate = false) => {
    if (debounceTimers.current[nodeId]) {
      clearTimeout(debounceTimers.current[nodeId]);
    }
    if (immediate) {
      onPatchNode(nodeId, patch);
      return;
    }
    debounceTimers.current[nodeId] = setTimeout(() => {
      onPatchNode(nodeId, patch);
    }, 450);
  };

  const jumpToRow = (rowId: string) => {
    const el = document.getElementById(rowId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("recalc-flash");
      setTimeout(() => el.classList.remove("recalc-flash"), 900);
      const firstInput = el.querySelector("input, select") as HTMLElement | null;
      firstInput?.focus();
    }
  };

  const toggleCheck = (key: string) => setCheckedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  const checkAll = (keys: string[]) =>
    setCheckedMap((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = true;
      return next;
    });

  const completedNodes = NODE_ORDER.filter((id) => session.nodes[id].deliverable !== null);
  const nextPendingNodeId = NODE_ORDER.find((id) => session.nodes[id].status === "PENDING");
  const canAdvance =
    Boolean(nextPendingNodeId) &&
    !session.pendingInterrupt &&
    session.nodes.node1.status !== "PENDING";

  const visibleNodeIds: NodeId[] =
    viewMode === "focus"
      ? [selectedNodeId]
      : completedNodes.length > 0
        ? completedNodes
        : [selectedNodeId];

  const liveBomItems = session.liveBomItems?.length
    ? session.liveBomItems
    : session.nodes.node6.deliverable?.bomItems ?? [];

  const renderNodePolicies = (nodeId: NodeId) => {
    const policies = (session.appliedLearnedPolicies ?? []).filter((p) => p.nodeId === nodeId);
    const overrides = (session.expertRuleOverrides ?? []).filter((o) => o.nodeId === nodeId);
    if (policies.length === 0 && overrides.length === 0) return null;
    return (
      <div className="space-y-1.5">
        {policies.map((p) => (
          <div
            key={`${p.caseId}-${p.kind}`}
            className="rounded-lg border border-emerald-300 bg-emerald-50/90 px-3 py-2 text-xs text-emerald-950 flex items-start gap-2"
          >
            <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold text-emerald-900">{p.summary}</div>
              <div className="text-[11px] text-emerald-800 mt-0.5">{p.detail}</div>
            </div>
          </div>
        ))}
        {overrides.map((o) => (
          <div
            key={o.id}
            className="rounded-lg border border-teal-300 bg-teal-50/90 px-3 py-2 text-xs text-teal-950 flex items-start gap-2"
          >
            <GraduationCap className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold text-teal-900">
                ✨ 专家特批覆盖已生效：{o.ruleTitle}（{o.approver}）
              </div>
              <div className="text-[11px] text-teal-800 mt-0.5">
                依据：{o.rationale} {o.savedToKb ? "· 已沉淀至企业经验库，下次自动认可" : ""}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderNodeWarningNegotiator = (nodeId: NodeId) => {
    const st = session.nodes[nodeId];
    const firstRisk = st.risks.find((r) => r.severity === "WARN" || r.severity === "BLOCK");
    const firstWarnTrace = st.formulaTraces.find((f) => f.status === "WARN");

    if (firstRisk) {
      return (
        <ExpertOverrideNegotiator
          nodeId={nodeId}
          ruleCode={firstRisk.code}
          ruleTitle={firstRisk.title}
          detailText={`${firstRisk.detail}（AI 建议：${firstRisk.recommendedAction}）`}
          suggestedPatch={firstRisk.suggestedPatch}
          busy={busy}
          onAcceptAi={
            firstRisk.suggestedPatch
              ? () => onPatchNode(nodeId, firstRisk.suggestedPatch!)
              : undefined
          }
          onOverrideAndTeach={(rationale, saveToKb) =>
            onOverrideRule({
              nodeId,
              ruleCode: firstRisk.code,
              ruleTitle: firstRisk.title,
              rationale,
              saveToKb,
            })
          }
        />
      );
    }

    if (firstWarnTrace && firstWarnTrace.id !== "n1_parting_stock_and_split") {
      const draftPatch =
        firstWarnTrace.id === "n1_draft_angle" && n1
          ? { draftAngleDeg: n1.requiredDraftDeg }
          : undefined;
      return (
        <ExpertOverrideNegotiator
          nodeId={nodeId}
          ruleCode={firstWarnTrace.id}
          ruleTitle={`${firstWarnTrace.label}（${firstWarnTrace.computedValue}）`}
          detailText={`现有规范要求：${firstWarnTrace.threshold}。若你基于新工艺或实测判断当前数值可行，可直接反驳并教给 AI。`}
          suggestedPatch={draftPatch}
          suggestedLabel={draftPatch ? `一键采纳调至 ${n1?.requiredDraftDeg}°` : undefined}
          busy={busy}
          onAcceptAi={draftPatch ? () => onPatchNode("node1", draftPatch) : undefined}
          onOverrideAndTeach={(rationale, saveToKb) =>
            onOverrideRule({
              nodeId,
              ruleCode: firstWarnTrace.id,
              ruleTitle: firstWarnTrace.label,
              rationale,
              saveToKb,
            })
          }
        />
      );
    }
    return null;
  };

  const renderNodeCard = (nodeId: NodeId) => {
    const node = session.nodes[nodeId];
    const isRecalculated = diff?.recalculatedNodes.includes(nodeId) ?? false;

    return (
      <article
        key={nodeId}
        className={[
          "bg-white rounded-xl border shadow-xs overflow-hidden transition-all",
          node.status === "IN_PROGRESS"
            ? "border-blue-400 ring-2 ring-blue-200"
            : isRecalculated
              ? "border-blue-300 recalc-flash"
              : "border-slate-200",
        ].join(" ")}
      >
        <header className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900">{node.title}</h3>
            {node.status === "COMPLETED" && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                已生成
              </span>
            )}
            {node.status === "IN_PROGRESS" && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700">
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                正在计算…
              </span>
            )}
            {node.status === "AWAITING_APPROVAL" && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800">
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                待人工审批或覆盖
              </span>
            )}
            {node.status === "BLOCKED" && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700">
                <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                待补全参数
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenTechDrawer}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-blue-700 cursor-pointer"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
            查看公式与外挂代码 ↗
          </button>
        </header>

        <div className="p-4 space-y-4">
          {!node.deliverable ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-800">
                {node.status === "BLOCKED"
                  ? "请在左侧对话栏补全缺失字段后继续"
                  : node.status === "IN_PROGRESS"
                    ? "正在实时生成本阶段独立工程表单…"
                    : `「${node.title}」尚未开始`}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {completedNodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectNode(completedNodes[completedNodes.length - 1])}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                  >
                    回到当前最新表单（{session.nodes[completedNodes[completedNodes.length - 1]].shortTitle}）
                  </button>
                )}
                {canAdvance && nextPendingNodeId === nodeId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onAdvanceNextNode}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    生成「{node.shortTitle}」表单
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {renderNodePolicies(nodeId)}
              {renderNodeWarningNegotiator(nodeId)}

              {/* NODE 1 */}
              {nodeId === "node1" && n1 && (
                <div className="space-y-4">
                  <KpiHighlightStrip
                    items={[
                      {
                        label: "各向异性型腔放缩",
                        value: `${n1.cavityScaling.cavityLengthMm} × ${n1.cavityScaling.cavityWidthMm}`,
                        sub: `高度 ${n1.cavityScaling.cavityHeightMm}mm · ${n1.materialKey}`,
                        status: "PASS",
                      },
                      {
                        label: "模具 CNC 制造公差 (1/3)",
                        value: `±${n1.precisionControl.moldCncToleranceMm} mm`,
                        sub: `整车公差 ±${n1.precisionControl.productToleranceMm}mm · ${n1.precisionControl.dinGrade}`,
                        status: "PASS",
                      },
                      {
                        label: "厚薄比 / 拔模角校核",
                        value: `${n1.wallUniformityRatio.toFixed(2)}:1 · ${n1.draftAngleDeg}°`,
                        sub: `红线 ≤1.5 · 需求拔模 ≥${n1.requiredDraftDeg}°`,
                        status:
                          session.nodes.node1.formulaTraces.find((f) => f.id === "n1_draft_angle")?.status ??
                          "PASS",
                      },
                    ]}
                  />

                  {/* Transparent AI Parting Fault Diagnosis with Manual Method/Tolerance Controls & Inline Diff */}
                  {n1.formingParting.partingFaults.length > 0 && (
                    <div
                      className={`rounded-xl border p-3.5 space-y-2.5 ${
                        n1.formingParting.splitBodyStatus === "FAULT_DETECTED"
                          ? "border-rose-200 bg-rose-50/50"
                          : "border-emerald-200 bg-emerald-50/50"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          {n1.formingParting.splitBodyStatus === "FAULT_DETECTED" ? (
                            <AlertTriangle className="w-4 h-4 text-rose-600" aria-hidden="true" />
                          ) : (
                            <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                          )}
                          AI 分模排错（透明展示修改数据 · 支持人工改方式与公差）
                        </div>
                        {n1.formingParting.partingFaults.some((f) => f.status === "OPEN") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onPatchNode("node1", { fixAllPartingFaults: true })}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            按当前方案一键修复全部
                          </button>
                        )}
                      </div>

                      <div className="space-y-2">
                        {n1.formingParting.partingFaults.map((f) => {
                          const isOpen = f.status === "OPEN";
                          return (
                            <div
                              key={f.id}
                              className="bg-white rounded-lg border border-slate-200 p-2.5 text-xs space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <span
                                    className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold mr-1.5 ${
                                      isOpen
                                        ? "bg-rose-100 text-rose-700"
                                        : "bg-emerald-100 text-emerald-700"
                                    }`}
                                  >
                                    {isOpen ? "待修复" : "已缝合"}
                                  </span>
                                  <strong className="text-slate-900">{f.zoneName}</strong>
                                  <span className="text-slate-500"> · {f.faultLabel}</span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  {/* Manual Repair Method Selector */}
                                  <select
                                    aria-label={`${f.zoneName}修补方式`}
                                    value={f.repairMethod}
                                    disabled={busy}
                                    onChange={(e) =>
                                      onPatchNode("node1", {
                                        updatePartingFaultConfig: {
                                          faultId: f.id,
                                          method: e.target.value as PartingRepairMethod,
                                          toleranceMm: f.sewToleranceMm,
                                        },
                                      })
                                    }
                                    className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                                  >
                                    <option value="扩大面缝合">扩大面缝合</option>
                                    <option value="拉伸曲面重构">拉伸曲面重构</option>
                                    <option value="桥接补孔">桥接补孔</option>
                                  </select>

                                  {/* Manual Sew Tolerance Selector */}
                                  <select
                                    aria-label={`${f.zoneName}缝合公差`}
                                    value={String(f.sewToleranceMm)}
                                    disabled={busy}
                                    onChange={(e) =>
                                      onPatchNode("node1", {
                                        updatePartingFaultConfig: {
                                          faultId: f.id,
                                          method: f.repairMethod,
                                          toleranceMm: Number(e.target.value),
                                        },
                                      })
                                    }
                                    className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[11px] font-num text-slate-700"
                                  >
                                    <option value="0.005">公差 0.005mm</option>
                                    <option value="0.01">公差 0.01mm</option>
                                    <option value="0.02">公差 0.02mm</option>
                                  </select>

                                  {isOpen ? (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => onPatchNode("node1", { fixPartingFaultId: f.id })}
                                      className="px-2.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      执行修复
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => onPatchNode("node1", { unfixPartingFaultId: f.id })}
                                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-slate-300 text-slate-600 hover:bg-slate-100 text-[11px] cursor-pointer"
                                    >
                                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                      撤销重调
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Inline Transparent Before -> After Geometry Change Readout! */}
                              {isOpen ? (
                                <div className="text-[11px] text-slate-500 bg-slate-50 rounded px-2.5 py-1">
                                  预计改动：<strong className="text-slate-700">{f.beforeMetric}</strong> →{" "}
                                  <span className="text-emerald-700 font-medium">{f.afterMetric}</span>
                                </div>
                              ) : (
                                <div className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5 font-medium">
                                  ✅ 已修改明细：{f.modifiedSummary}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Parameter Sheet */}
                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <SheetRow
                      label="各向异性型腔放缩尺寸"
                      value={`${n1.cavityScaling.cavityLengthMm} × ${n1.cavityScaling.cavityWidthMm} × ${n1.cavityScaling.cavityHeightMm} mm`}
                      sub={`${n1.materialKey} · 流动向 ${n1.cavityScaling.flowShrinkagePct}% / 垂直向 ${n1.cavityScaling.transverseShrinkagePct}%`}
                      highlight
                    />
                    <SheetRow
                      id="row-n1-wall"
                      label="公称壁厚 / 最大壁厚 (mm)"
                      editable={
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="0.1"
                            min="0.5"
                            value={n1Nom}
                            onChange={(e) => {
                              setN1Nom(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node1", { nominalWallMm: v });
                            }}
                            className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-slate-400">/</span>
                          <input
                            type="number"
                            step="0.1"
                            min="0.5"
                            value={n1Max}
                            onChange={(e) => {
                              setN1Max(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node1", { maxWallMm: v });
                            }}
                            className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                        </div>
                      }
                      sub={`厚薄比 ${n1.wallUniformityRatio.toFixed(2)}:1`}
                    />
                    <SheetRow
                      id="row-n1-draft"
                      label="设计拔模角 / 整车公差"
                      editable={
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            value={n1Draft}
                            onChange={(e) => {
                              setN1Draft(e.target.value);
                              const v = Number(e.target.value);
                              if (v >= 0) schedulePatch("node1", { draftAngleDeg: v });
                            }}
                            className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-400">° | ±</span>
                          <input
                            type="number"
                            step="0.05"
                            min="0.05"
                            value={n1Tol}
                            onChange={(e) => {
                              setN1Tol(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node1", { targetToleranceMm: v });
                            }}
                            className="w-16 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-400">mm</span>
                        </div>
                      }
                      sub={`需 ≥${n1.requiredDraftDeg}° · CNC 公差 ±${n1.precisionControl.moldCncToleranceMm}mm`}
                    />
                    <SheetRow
                      label="精度分级与曲面/凹凸面补偿"
                      value={`${n1.precisionControl.precisionTierLabel} · 步距 ${n1.precisionControl.cncStepoverMm}mm · 反变形预补偿 ${n1.precisionControl.reversePreCamberMm}mm`}
                      sub={`${n1.precisionControl.cncMachiningStrategy} ｜ 曲面：${n1.precisionControl.freeformCompensationNote} ｜ 凹凸：${n1.precisionControl.concaveConvexControlNote}`}
                    />
                    <SheetRow
                      id="row-n1-stock"
                      label="料块单边余量 / 模架标准"
                      editable={
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="5"
                            min="30"
                            value={n1Stock}
                            onChange={(e) => {
                              setN1Stock(e.target.value);
                              const v = Number(e.target.value);
                              if (v >= 20) schedulePatch("node1", { stockMarginMm: v });
                            }}
                            className="w-16 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-400">mm</span>
                          <select
                            value={n1Std}
                            onChange={(e) => {
                              const v = e.target.value as MoldStandard;
                              setN1Std(v);
                              schedulePatch("node1", { moldStandard: v }, true);
                            }}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white font-semibold"
                          >
                            <option value="HASCO">HASCO 模架</option>
                            <option value="LKM">LKM 龙记模架</option>
                            <option value="DME">DME 美标模架</option>
                          </select>
                        </div>
                      }
                      sub={`${n1.formingParting.coreCavityBlockMm.length}×${n1.formingParting.coreCavityBlockMm.width}mm → ${n1.formingParting.moldBaseModel}`}
                    />
                  </div>

                  <ActionableEngineerChecklist
                    nodeId="node1"
                    subSteps={n1.subSteps}
                    checkedMap={checkedMap}
                    onToggle={toggleCheck}
                    onCheckAll={checkAll}
                    onJumpToRow={jumpToRow}
                    node1AxisDir={session.nodeOverrides.node1?.moldAxisDir ?? "+Z"}
                    node1PatchPri={session.nodeOverrides.node1?.holePatchPriority ?? "扩大面优先"}
                    onPatchNode1={(p) => onPatchNode("node1", p)}
                  />

                  <LiveProgressiveBomCard
                    nodeId="node1"
                    liveBomItems={liveBomItems}
                    csvUrl={api.exportUrl(session.sessionId, "csv")}
                  />
                </div>
              )}

              {/* NODE 2 */}
              {nodeId === "node2" && n2 && (
                <div className="space-y-4">
                  <KpiHighlightStrip
                    items={[
                      {
                        label: "抽芯机构总数量",
                        value: `${n2.mechanisms.reduce((s, m) => s + m.quantity, 0)} 处`,
                        sub: `${n2.mechanisms.length} 类机构（头部人工把关）`,
                        status: "PASS",
                      },
                      {
                        label: "最大抽芯行程 (+3mm)",
                        value: `${Math.max(0, ...n2.mechanisms.map((m) => m.strokeMm))} mm`,
                        sub: n2.mechanisms.some((m) => m.driveType === "HYDRAULIC_CYLINDER")
                          ? "含液压油缸抽芯 + 到位联锁"
                          : "斜导柱 / 斜顶驱动",
                        status: session.nodes.node2.risks.some((r) => r.severity === "BLOCK")
                          ? "BLOCK"
                          : session.nodes.node2.risks.length > 0
                            ? "WARN"
                            : "PASS",
                      },
                      {
                        label: "后端 90% 外挂派生",
                        value: `${n2.cadPluginPayload?.derivedParts.length ?? 0} 项标准件`,
                        sub: `当前平台：${n2.cadPlugin} · ${n2.spiClass}`,
                        status: "PASS",
                      },
                    ]}
                  />

                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <SheetRow
                      id="row-n2-slider"
                      label="外挂派生目标平台"
                      editable={
                        <div className="flex flex-wrap gap-1.5">
                          {(["VTE", "YANXIU", "CATIA_CAA"] as CadPluginTarget[]).map((p) => (
                            <button
                              key={p}
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setN2Plug(p);
                                schedulePatch("node2", { cadPlugin: p }, true);
                              }}
                              className={`px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                                n2Plug === p
                                  ? "bg-blue-700 text-white border-blue-700"
                                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                              }`}
                            >
                              {p === "VTE" ? "UG 维特 VTE" : p === "YANXIU" ? "燕秀 UG" : "CATIA CAA"}
                            </button>
                          ))}
                        </div>
                      }
                      highlight
                    />
                    <SheetRow
                      label="滑块头部宽 / 油缸驱动"
                      editable={
                        <div className="flex flex-wrap items-center gap-3">
                          <input
                            type="number"
                            step="2"
                            min="20"
                            value={n2HeadW}
                            onChange={(e) => {
                              setN2HeadW(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node2", { sliderHeadWidthMm: v });
                            }}
                            className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                            <input
                              type="checkbox"
                              checked={n2Hyd}
                              onChange={(e) => {
                                setN2Hyd(e.target.checked);
                                schedulePatch("node2", { forceHydraulicSlider: e.target.checked }, true);
                              }}
                            />
                            滑块切换液压油缸
                          </label>
                        </div>
                      }
                      sub={`切换油缸/外挂后上方视口与下方 BOM 实时同步变化`}
                    />
                  </div>

                  <div className="table-wrapper">
                    <table className="eng-table">
                      <thead>
                        <tr>
                          <th>倒扣特征</th>
                          <th>机构与数量</th>
                          <th>抽芯距 (+3mm)</th>
                          <th>头部尺寸 (参考≥40mm)</th>
                          <th>防干涉校核</th>
                        </tr>
                      </thead>
                      <tbody>
                        {n2.mechanisms.map((m) => (
                          <tr key={m.undercutId}>
                            <td className="font-semibold text-slate-900">{m.undercutName}</td>
                            <td>
                              {m.mechanismLabel} <span className="text-slate-400">×{m.quantity}</span>
                            </td>
                            <td className="font-num font-bold">{m.strokeMm} mm</td>
                            <td className="font-num font-bold">
                              W{m.headWidthMm}×H{m.headHeightMm}
                            </td>
                            <td className="text-xs text-slate-600">
                              {m.clusterInterferenceCheck ?? m.enterpriseRefNote}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <ActionableEngineerChecklist
                    nodeId="node2"
                    subSteps={n2.subSteps}
                    checkedMap={checkedMap}
                    onToggle={toggleCheck}
                    onCheckAll={checkAll}
                    onJumpToRow={jumpToRow}
                    node1AxisDir="+Z"
                    node1PatchPri="扩大面优先"
                    onPatchNode1={() => {}}
                  />

                  <LiveProgressiveBomCard
                    nodeId="node2"
                    liveBomItems={liveBomItems}
                    csvUrl={api.exportUrl(session.sessionId, "csv")}
                  />
                </div>
              )}

              {/* NODE 3 */}
              {nodeId === "node3" && n3 && (
                <div className="space-y-4">
                  <KpiHighlightStrip
                    items={[
                      {
                        label: "全模共用唯一顶出距离",
                        value: `${n3.sharedEjectionStrokeMm} mm`,
                        sub: `全模统一值 · 稳定上限 ≤${n3.maxStrokeLimitMm}mm`,
                        status: n3.sharedEjectionStrokeMm > n3.maxStrokeLimitMm ? "WARN" : "PASS",
                      },
                      {
                        label: "斜顶反算最大倾角",
                        value:
                          n3.lifterAngleTable.length > 0
                            ? `${Math.max(...n3.lifterAngleTable.map((r) => r.computedAngleDeg))}°`
                            : "无斜顶",
                        sub: "红线要求斜顶杆 ≤12°",
                        status: n3.lifterAngleTable.some((r) => !r.within12DegLimit) ? "BLOCK" : "PASS",
                      },
                      {
                        label: "主力顶杆直径",
                        value: `Ø${n3.pinDiameterMm} mm`,
                        sub: `规范 ≥12mm · 回针+弹簧未复位禁合模`,
                        status: n3.pinDiameterMm < 12 ? "BLOCK" : "PASS",
                      },
                    ]}
                  />

                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <SheetRow
                      id="row-n3-stroke"
                      label="全模共用唯一顶出距离 (mm)"
                      editable={
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="5"
                            min="30"
                            max="220"
                            value={n3Stroke}
                            onChange={(e) => {
                              setN3Stroke(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node3", { sharedEjectionStrokeMm: v });
                            }}
                            className="w-24 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-500">稳定上限 ≤{n3.maxStrokeLimitMm}mm</span>
                        </div>
                      }
                      sub={n3.sharedRuleFormula}
                      highlight
                    />
                    <SheetRow
                      label="主力顶杆直径 / 顶出形式"
                      editable={
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={n3PinDia}
                            onChange={(e) => {
                              setN3PinDia(e.target.value);
                              schedulePatch("node3", { pinDiameterMm: Number(e.target.value) }, true);
                            }}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white font-num font-bold"
                          >
                            <option value="12">Ø12 mm</option>
                            <option value="16">Ø16 mm（大型主力）</option>
                          </select>
                          <select
                            value={n3Ej}
                            onChange={(e) => {
                              const v = e.target.value as "EJECTOR_PIN_AND_BLOCK" | "STRIPPER_PLATE";
                              setN3Ej(v);
                              schedulePatch("node3", { ejectionType: v }, true);
                            }}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white"
                          >
                            <option value="EJECTOR_PIN_AND_BLOCK">顶杆 + 顶块协同</option>
                            <option value="STRIPPER_PLATE">推板整体顶出</option>
                          </select>
                        </div>
                      }
                      sub={n3.resetAndLimit.safetyInterlock}
                    />
                  </div>

                  {n3.lifterAngleTable.length > 0 && (
                    <div className="table-wrapper">
                      <table className="eng-table">
                        <thead>
                          <tr>
                            <th>斜顶组</th>
                            <th>数量</th>
                            <th>抽芯距</th>
                            <th>反算倾角 (≤12°)</th>
                            <th>周圈余量 (≥5mm)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {n3.lifterAngleTable.map((r) => (
                            <tr key={r.undercutId}>
                              <td className="font-semibold text-slate-900">{r.undercutName}</td>
                              <td className="font-num">{r.quantity} 组</td>
                              <td className="font-num">{r.corePullStrokeMm} mm</td>
                              <td className={`font-num font-bold ${r.within12DegLimit ? "text-emerald-700" : "text-rose-700"}`}>
                                {r.computedAngleDeg}° {r.within12DegLimit ? "✓" : "⚠"}
                              </td>
                              <td className="font-num">+{r.collarMarginMm}mm</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <ActionableEngineerChecklist
                    nodeId="node3"
                    subSteps={n3.subSteps}
                    checkedMap={checkedMap}
                    onToggle={toggleCheck}
                    onCheckAll={checkAll}
                    onJumpToRow={jumpToRow}
                    node1AxisDir="+Z"
                    node1PatchPri="扩大面优先"
                    onPatchNode1={() => {}}
                  />

                  <LiveProgressiveBomCard
                    nodeId="node3"
                    liveBomItems={liveBomItems}
                    csvUrl={api.exportUrl(session.sessionId, "csv")}
                  />
                </div>
              )}

              {/* NODE 4 */}
              {nodeId === "node4" && n4 && (
                <div className="space-y-4">
                  <KpiHighlightStrip
                    items={[
                      {
                        label: "主运水管径 & 回路",
                        value: `Ø${n4.cooling.channelDiameterMm}mm · ${n4.cooling.loopCount}回路`,
                        sub: `距产品 ${n4.cooling.wallDistanceMm}mm (2D) · 间距 ${n4.cooling.pitchMm}mm (3–5D)`,
                        status: "PASS",
                      },
                      {
                        label: "运水安全避让距离",
                        value: `${n4.cooling.safeClearanceMm} mm`,
                        sub: "红线 ≥8mm · 已避让热流道假体与顶针",
                        status: n4.cooling.safeClearanceMm < 8 ? "BLOCK" : "PASS",
                      },
                      {
                        label: "随形斜水路 + 斜孔沉台",
                        value: `${n4.inclinedChannels.length} 组斜水路`,
                        sub: n4.inclinedChannels.length > 0 ? "均前置平底沉台防钻偏" : "常规直钻模板",
                        status: "PASS",
                      },
                    ]}
                  />

                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <SheetRow
                      id="row-n4-cool"
                      label="管径分级与随形斜水路"
                      editable={
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={n4Dia}
                            onChange={(e) => {
                              setN4Dia(e.target.value);
                              schedulePatch("node4", { channelDiameterMm: Number(e.target.value) }, true);
                            }}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white font-num font-bold"
                          >
                            <option value="8.5">Ø8.5 mm（小模）</option>
                            <option value="11.5">Ø11.5 mm（中模）</option>
                            <option value="15">Ø15.0 mm（大模上限）</option>
                          </select>
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer font-medium">
                            <input
                              type="checkbox"
                              checked={n4Inclined}
                              onChange={(e) => {
                                setN4Inclined(e.target.checked);
                                schedulePatch("node4", { enableInclinedCooling: e.target.checked }, true);
                              }}
                            />
                            启用随形斜水路 + 斜孔沉台
                          </label>
                        </div>
                      }
                      sub={`距产品 ${n4.cooling.wallDistanceMm}mm (2D) · 间距 ${n4.cooling.pitchMm}mm (3–5D) · ${n4.cooling.loopCount} 回路`}
                      highlight
                    />
                    <SheetRow
                      label="运水安全避让距离 (≥8mm)"
                      editable={
                        <input
                          type="number"
                          step="1"
                          min="4"
                          value={n4Clear}
                          onChange={(e) => {
                            setN4Clear(e.target.value);
                            const v = Number(e.target.value);
                            if (v > 0) schedulePatch("node4", { safeClearanceMm: v });
                          }}
                          className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                        />
                      }
                      sub={`刻字：${n4.cooling.engravingCodes.slice(0, 4).join(" · ")} | 已避让热流道假体`}
                    />
                  </div>

                  {n4.inclinedChannels.length > 0 && (
                    <div className="table-wrapper">
                      <table className="eng-table">
                        <thead>
                          <tr>
                            <th>编号</th>
                            <th>随形区域</th>
                            <th>倾角 / 管径</th>
                            <th>斜孔平底沉台防偏工艺</th>
                          </tr>
                        </thead>
                        <tbody>
                          {n4.inclinedChannels.map((c) => (
                            <tr key={c.id}>
                              <td className="font-num font-bold text-cyan-800">{c.id}</td>
                              <td className="font-semibold text-slate-900">{c.zone}</td>
                              <td className="font-num">{c.angleDeg}° / Ø{c.diameterMm}</td>
                              <td className="text-xs text-slate-700">{c.counterboreSpotface}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <ActionableEngineerChecklist
                    nodeId="node4"
                    subSteps={n4.subSteps}
                    checkedMap={checkedMap}
                    onToggle={toggleCheck}
                    onCheckAll={checkAll}
                    onJumpToRow={jumpToRow}
                    node1AxisDir="+Z"
                    node1PatchPri="扩大面优先"
                    onPatchNode1={() => {}}
                  />

                  <LiveProgressiveBomCard
                    nodeId="node4"
                    liveBomItems={liveBomItems}
                    csvUrl={api.exportUrl(session.sessionId, "csv")}
                  />
                </div>
              )}

              {/* NODE 5 */}
              {nodeId === "node5" && n5 && (
                <div className="space-y-4">
                  <KpiHighlightStrip
                    items={[
                      {
                        label: "浇注外部接口形式",
                        value: `${n5.minGateCount} 点 · 1出${n5.cavityCount}`,
                        sub: n5.runnerLabel,
                        status: "PASS",
                      },
                      {
                        label: "最大单点流长 (L/t)",
                        value: `${n5.maxSingleFlowMm} mm`,
                        sub: `年产 ${(n5.annualVolume / 10000).toFixed(1)} 万件 · 寿命 ${(n5.expectedLifeShots / 10000).toFixed(0)} 万模次`,
                        status: "PASS",
                      },
                      {
                        label: "外观 A 面红线校核",
                        value: n5.gateForbiddenViolations.length > 0 ? "触发红线" : "避开 A 面合规",
                        sub: n5.gateLocationHint,
                        status: n5.gateForbiddenViolations.length > 0 ? "BLOCK" : "PASS",
                      },
                    ]}
                  />

                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <SheetRow
                      label="外部热流道假体占位"
                      value={n5.dummyBodyPlaceholderSpec}
                      sub={n5.externalBoundaryNote}
                      highlight
                    />
                    <SheetRow
                      label="流道形式 / 穴数 / 年产量"
                      editable={
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={n5Runner}
                            onChange={(e) => {
                              const v = e.target.value as "COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER";
                              setN5Runner(v);
                              schedulePatch("node5", { runnerType: v }, true);
                            }}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white font-semibold"
                          >
                            <option value="HOT_RUNNER">外部全热流道</option>
                            <option value="SEMI_HOT_RUNNER">半热流道</option>
                            <option value="COLD_RUNNER">标准冷流道</option>
                          </select>
                          <input
                            type="number"
                            min="1"
                            max="4"
                            value={n5Cav}
                            onChange={(e) => {
                              setN5Cav(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node5", { cavityCount: v });
                            }}
                            className="w-16 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-400">穴 |</span>
                          <input
                            type="number"
                            step="50000"
                            min="1000"
                            value={n5Vol}
                            onChange={(e) => {
                              setN5Vol(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node5", { annualVolume: v });
                            }}
                            className="w-24 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-400">件/年</span>
                        </div>
                      }
                      sub={`改穴数/流道后上方视口分腔图与下方 BOM 同步刷新`}
                    />
                  </div>

                  {n5.svgSequencePlan?.enabled && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {n5.svgSequencePlan.openingStages.map((st) => (
                        <div key={st.stage} className="bg-slate-50 rounded-lg border border-slate-200 p-2.5 text-[11px]">
                          <div className="font-bold text-blue-800">Stage {st.stage} · {st.gates}</div>
                          <div className="text-slate-600 mt-0.5">{st.triggerCondition}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  <ActionableEngineerChecklist
                    nodeId="node5"
                    subSteps={n5.subSteps}
                    checkedMap={checkedMap}
                    onToggle={toggleCheck}
                    onCheckAll={checkAll}
                    onJumpToRow={jumpToRow}
                    node1AxisDir="+Z"
                    node1PatchPri="扩大面优先"
                    onPatchNode1={() => {}}
                  />

                  <LiveProgressiveBomCard
                    nodeId="node5"
                    liveBomItems={liveBomItems}
                    csvUrl={api.exportUrl(session.sessionId, "csv")}
                  />
                </div>
              )}

              {/* NODE 6 */}
              {nodeId === "node6" && n6 && (
                <div className="space-y-4">
                  <KpiHighlightStrip
                    items={[
                      {
                        label: "① 先切分型面避空",
                        value: `${n6.partingRelief.offsetFromPartMm}mm 外切 ${n6.partingRelief.cutDepthMm}mm`,
                        sub: "严格先于一/二级排气槽加工",
                        status: "PASS",
                      },
                      {
                        label: "② 一级微缝排气",
                        value: `${n6.venting.primaryDepthSi[0]}–${n6.venting.primaryDepthSi[1]} 丝`,
                        sub: `(${n6.venting.primaryDepthMm[0]}–${n6.venting.primaryDepthMm[1]}mm) · 二级间距 30–50mm`,
                        status: "PASS",
                      },
                      {
                        label: "主模仁钢材 & BOM",
                        value: `${n6.coreCavitySteel} · ${n6.bomItems.length} 项`,
                        sub: `HRC ${n6.steelHrc} · 估算钢料 ${n6.estimatedSteelWeightKg} kg`,
                        status: session.nodes.node6.risks.some((r) => r.severity === "BLOCK") ? "BLOCK" : "PASS",
                      },
                    ]}
                  />

                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <SheetRow
                      label="① 先切分型面避空（必须先于排气）"
                      editable={
                        <div className="flex items-center gap-2">
                          <select
                            value={n6Relief}
                            onChange={(e) => {
                              setN6Relief(e.target.value);
                              schedulePatch("node6", { partingReliefOffsetMm: Number(e.target.value) }, true);
                            }}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white font-num font-bold"
                          >
                            <option value="55">55 mm（大件/保险杠）</option>
                            <option value="30">30 mm（小模）</option>
                          </select>
                          <span className="text-[11px] text-slate-500">切换 30/55mm 上方避空框实时缩放</span>
                        </div>
                      }
                      highlight
                    />
                    <SheetRow
                      label="② 一级微缝排气 (丝)"
                      editable={
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.5"
                            min="1"
                            max="5"
                            value={n6VentSi}
                            onChange={(e) => {
                              setN6VentSi(e.target.value);
                              const v = Number(e.target.value);
                              if (v > 0) schedulePatch("node6", { primaryVentSiLow: v });
                            }}
                            className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-num font-bold"
                          />
                          <span className="text-[11px] text-slate-600 font-num">
                            {n6.venting.primaryDepthSi[0]}–{n6.venting.primaryDepthSi[1]} 丝 | 二级间距 30–50mm
                          </span>
                        </div>
                      }
                    />
                    <SheetRow
                      label="主模仁钢材牌号"
                      editable={
                        <select
                          value={n6Steel}
                          onChange={(e) => {
                            const v = e.target.value as "P20" | "718H" | "H13" | "S136";
                            setN6Steel(v);
                            schedulePatch("node6", { coreCavitySteel: v }, true);
                          }}
                          className="rounded-md border border-slate-300 px-2 py-1 text-xs bg-white font-semibold"
                        >
                          <option value="P20">P20 (HRC 28–32)</option>
                          <option value="718H">718H (HRC 32–38)</option>
                          <option value="H13">H13 (HRC 48–52)</option>
                          <option value="S136">S136 (HRC 48–52)</option>
                        </select>
                      }
                      sub={`估算钢料 ${n6.estimatedSteelWeightKg}kg · ${n6.steelRationale}`}
                    />
                  </div>

                  <BomExportPanel
                    deliverable={n6}
                    csvUrl={api.exportUrl(session.sessionId, "csv")}
                    nxOpenUrl={api.exportUrl(session.sessionId, "nx-open")}
                    dfmHtmlUrl={api.exportUrl(session.sessionId, "dfm-html")}
                    dfmMdUrl={api.exportUrl(session.sessionId, "dfm-md")}
                    cadPayloadUrl={api.exportUrl(session.sessionId, "cad-payload")}
                  />

                  {/* V7.0: Clean Post-Delivery Natural-Language Refinement Self-Loop Card */}
                  {onRefineSession && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-indigo-950">
                            🔄 终审自然语言改进自循环（提出改进意见 → 自动重算进入下一轮迭代）
                          </div>
                          <div className="text-[11px] text-indigo-800/90 mt-0.5">
                            用自然语言描述想优化的方向（如精度、拔模、滑块、翘曲或钢材），4-Agent 后台自动审查收敛并支持一键同步 FreeCAD
                          </div>
                        </div>
                        {onOpenAgentsDrawer && (
                          <button
                            type="button"
                            onClick={onOpenAgentsDrawer}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-indigo-300 bg-white hover:bg-indigo-50 text-indigo-800 text-[11px] font-semibold cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3" aria-hidden="true" />
                            查看 4-Agent 进化轨迹
                            {session.multiAgentEvolution ? ` (Gen ${session.multiAgentEvolution.generation})` : ""} ↗
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {[
                          "提高精度至精密级 ±0.04mm",
                          "把拔模加大到 4.5 度并修复分模缝隙",
                          "滑块切换液压油缸并升级 H13 钢材",
                          "降低翘曲并优化随形冷却水路",
                        ].map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            disabled={busy}
                            onClick={() => setRefineText(chip)}
                            className="px-2 py-0.5 rounded-full bg-white border border-indigo-200 hover:border-indigo-400 text-[11px] text-indigo-900 cursor-pointer disabled:opacity-50"
                          >
                            {chip}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={refineText}
                          onChange={(e) => setRefineText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && refineText.trim().length >= 2 && !busy) {
                              const msg = refineText.trim();
                              setRefineText("");
                              void onRefineSession(msg, true);
                            }
                          }}
                          placeholder="例如：提高精度到 ±0.04mm，拔模改到 4.5 度，或自动优化所有告警项…"
                          className="flex-1 min-w-[220px] rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-300"
                        />
                        <button
                          type="button"
                          disabled={busy || refineText.trim().length < 2}
                          onClick={() => {
                            const msg = refineText.trim();
                            setRefineText("");
                            void onRefineSession(msg, true);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
                        >
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                          提交改进进入下一轮
                        </button>
                        {onRunMultiAgentEvolution && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onRunMultiAgentEvolution()}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold cursor-pointer disabled:opacity-40"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                            多 Agent 自检自愈
                          </button>
                        )}
                      </div>

                      {(session.refinementHistory?.length ?? 0) > 0 && (
                        <div className="pt-1.5 border-t border-indigo-200/70 space-y-1">
                          <div className="text-[11px] font-semibold text-indigo-900">
                            迭代演化记录（共 {session.refinementHistory!.length} 轮自循环）
                          </div>
                          <div className="space-y-1">
                            {session.refinementHistory!
                              .slice(-3)
                              .reverse()
                              .map((it) => (
                                <div
                                  key={it.versionNo}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/90 border border-indigo-100 px-2.5 py-1.5 text-[11px]"
                                >
                                  <div className="min-w-0 truncate text-slate-700">
                                    <span className="font-num font-bold text-indigo-700 mr-1.5">
                                      v{it.versionNo}
                                    </span>
                                    <span className="font-medium text-slate-900">{it.userInstruction}</span>
                                    <span className="text-slate-400"> · {it.parsedIntentSummary}</span>
                                  </div>
                                  <span className="shrink-0 font-num font-bold text-emerald-700">
                                    {it.scoreBefore} → {it.scoreAfter} 分 ({it.verdict})
                                  </span>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <ActionableEngineerChecklist
                    nodeId="node6"
                    subSteps={n6.subSteps}
                    checkedMap={checkedMap}
                    onToggle={toggleCheck}
                    onCheckAll={checkAll}
                    onJumpToRow={jumpToRow}
                    node1AxisDir="+Z"
                    node1PatchPri="扩大面优先"
                    onPatchNode1={() => {}}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Single-Focus Bottom CTA */}
        {viewMode === "focus" && node.status === "COMPLETED" && (
          <footer className="px-4 py-3 bg-slate-50/90 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <button
                type="button"
                onClick={() => onChangeExecutionMode(executionMode === "step" ? "auto" : "step")}
                className="text-[11px] text-slate-500 hover:text-slate-800 underline decoration-dotted cursor-pointer"
              >
                当前：{executionMode === "step" ? "逐节点推进" : "自动全流程"}（点此切换）
              </button>
              <span className="text-slate-300">|</span>
              <button
                type="button"
                onClick={() => setViewMode(viewMode === "focus" ? "overview" : "focus")}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <LayoutList className="w-3 h-3" aria-hidden="true" />
                已生成总览 ({completedNodes.length}/6)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canAdvance && nextPendingNodeId ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onRunRemaining}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    <FastForward className="w-3.5 h-3.5" aria-hidden="true" />
                    自动跑完剩余
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onAdvanceNextNode}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    确认当前表单，推进至 {session.nodes[nextPendingNodeId].shortTitle}
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </>
              ) : (
                <div className="flex items-center gap-2">
                  <a
                    href={api.exportUrl(session.sessionId, "nx-open")}
                    download
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    <Code2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    导出 NX Open (.py)
                  </a>
                  <a
                    href={api.exportUrl(session.sessionId, "dfm-html")}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800"
                  >
                    <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    打开主机厂 DFM 报告
                  </a>
                </div>
              )}
            </div>
          </footer>
        )}
      </article>
    );
  };

  const showStickyDiff = Boolean(diff && diff.triggeredAt !== dismissedDiffAt);

  return (
    <section className="space-y-3" aria-label="单节点工程交付表单">
      {viewMode === "overview" && (
        <div className="flex items-center justify-between bg-slate-100 border border-slate-200 rounded-xl px-3.5 py-2 text-xs">
          <span className="font-semibold text-slate-700">
            当前为「已生成总览模式」（展示已完成的 {completedNodes.length} 张表单）
          </span>
          <button
            type="button"
            onClick={() => setViewMode("focus")}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-300 text-blue-700 font-semibold cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" aria-hidden="true" />
            返回单节点清爽模式
          </button>
        </div>
      )}

      {/* STICKY Tri-Color Feasibility Verdict Banner — NEVER scrolled out of sight! */}
      {showStickyDiff && diff && (
        <div
          className={[
            "sticky top-14 z-10 rounded-xl border px-3.5 py-2.5 text-xs space-y-1.5 shadow-md backdrop-blur-sm",
            diff.verdict === "BLOCK"
              ? "border-rose-300 bg-rose-50/95 text-rose-950"
              : diff.verdict === "WARN"
                ? "border-amber-300 bg-amber-50/95 text-amber-950"
                : "border-emerald-300 bg-emerald-50/95 text-emerald-950",
          ].join(" ")}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={[
                  "px-2 py-0.5 rounded-full text-[10px] font-bold text-white shrink-0",
                  diff.verdict === "BLOCK"
                    ? "bg-rose-600"
                    : diff.verdict === "WARN"
                      ? "bg-amber-600"
                      : "bg-emerald-600",
                ].join(" ")}
              >
                {diff.verdict === "BLOCK"
                  ? "不可行 · 触发红线"
                  : diff.verdict === "WARN"
                    ? "可用 · 有警示"
                    : "可行 · 校验通过"}
              </span>
              <span className="font-bold">{diff.verdictTitle ?? diff.summary}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {onDistillCurrentDiff && diff.changes.length > 0 && (
                <button
                  type="button"
                  onClick={onDistillCurrentDiff}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" aria-hidden="true" />
                  AI 提炼为经验
                </button>
              )}
              <button
                type="button"
                aria-label="收起本次裁决提示"
                onClick={() => setDismissedDiffAt(diff.triggeredAt)}
                className="p-1 rounded hover:bg-black/5 text-slate-500 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {diff.changes.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {diff.changes.slice(0, 4).map((c, idx) => (
                <span
                  key={`${c.nodeId}-${idx}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/90 border border-slate-200 text-[11px] text-slate-700"
                >
                  <strong className="text-slate-900">{c.fieldLabel}</strong>：
                  <span className="line-through text-slate-400">{c.before}</span>
                  <span>→</span>
                  <strong className="font-num text-slate-950">{c.after}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="space-y-4">{visibleNodeIds.map((nid) => renderNodeCard(nid))}</div>
    </section>
  );
}
