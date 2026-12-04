import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Download,
  FileText,
  GitCompare,
  Loader2,
  PlusCircle,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import type { LearnedCaseItem, LearnedPolicyPatch, NodeId } from "@mold-agent/shared";
import { api, type DistilledExperienceDraft } from "../api/client";

function formatPolicyPatchChips(patch?: LearnedPolicyPatch): string[] {
  if (!patch) return [];
  const chips: string[] = [];
  if (patch.ventSiOverride) chips.push(`一级排气 → ${patch.ventSiOverride.join("–")} 丝`);
  if (patch.extraCoolingWells) chips.push(`深区水井 +${patch.extraCoolingWells} 处`);
  if (patch.defaultCadPlugin) chips.push(`默认外挂 → ${patch.defaultCadPlugin}`);
  if (patch.forceHydraulicSlider) chips.push("滑块自动升级油缸驱动");
  if (patch.runnerTypeOverride) chips.push(`流道方案 → ${patch.runnerTypeOverride}`);
  if (patch.safeClearanceOverrideMm) chips.push(`安全距 → ${patch.safeClearanceOverrideMm}mm`);
  return chips;
}

interface Props {
  open: boolean;
  onClose: () => void;
  cases: LearnedCaseItem[];
  customMaterials: Record<string, unknown>;
  currentSessionId?: string;
  currentSessionTitle?: string;
  autoDistillSession?: boolean;
  onAutoDistillConsumed?: () => void;
  onSaved: (next: { cases: LearnedCaseItem[]; customMaterials: Record<string, unknown> }) => void;
}

const SAMPLE_TRIAL_DOC = `【T0 试模问题复盘纪要 · B级车前风窗通风盖板（PP+EPDM-TD20）】
1. 现象：首次试模后，前窗盖雨刮主轴孔周边外观 A 面出现局部轻微缩痕，同时右侧翼子板卡口位置存在 0.45mm 轻微飞边与困气烧焦。
2. 原因分析：雨刮主轴安装柱根部加强筋偏厚（达到主壁厚 72%），且末端分型线一级排气仅开了 1.2 丝偏窄，同时右侧滑块锁模铲鸡压紧余量不足。
3. 整改对策：将雨刮孔周边加强筋减薄至主壁厚 52%（1.35mm）并做根部火山口偷肉；右侧末端分型线一级排气扩至 2.5 丝（0.025mm）、封胶段 1.5mm 并沿分型线引出二级排气槽 0.8mm；滑块铲鸡锁紧角复核为 α+2°=20°。
4. T1 验证结果：缩痕与困气烧焦彻底消除，前挡玻璃配合面差收敛至 ±0.16mm。`;

export function ExperienceKbDialog({
  open,
  onClose,
  cases,
  customMaterials,
  currentSessionId,
  currentSessionTitle,
  autoDistillSession,
  onAutoDistillConsumed,
  onSaved,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [distillTab, setDistillTab] = useState<"session" | "document">("session");
  const [docText, setDocText] = useState("");
  const [distilling, setDistilling] = useState(false);
  const [distillMeta, setDistillMeta] = useState<{
    by: DistilledExperienceDraft["distilledBy"];
    summary: string;
  } | null>(null);

  const [title, setTitle] = useState("");
  const [keywords, setKeywords] = useState("汽车前窗盖, PP+EPDM-TD20");
  const [nodeId, setNodeId] = useState<NodeId>("node2");
  const [scenarioType, setScenarioType] =
    useState<LearnedCaseItem["scenarioType"]>("TRIAL_EXPERIENCE");
  const [judgment, setJudgment] = useState("");
  const [policyPatch, setPolicyPatch] = useState<LearnedPolicyPatch | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  const applyDraftToForm = (draft: DistilledExperienceDraft) => {
    setTitle(draft.title);
    setKeywords(draft.keywords.join(", "));
    setNodeId(draft.nodeId);
    setScenarioType(draft.scenarioType);
    setJudgment(draft.engineeringJudgment);
    setPolicyPatch(draft.policyPatch);
    setDistillMeta({ by: draft.distilledBy, summary: draft.sourceSummary });
    setSaveSuccessMsg(null);
  };

  const handleDistillFromSession = async () => {
    if (!currentSessionId) {
      setErr("当前暂无活跃工单可供提炼。");
      return;
    }
    setDistilling(true);
    setErr(null);
    try {
      const res = await api.distillExperience({
        sourceType: "session",
        sessionId: currentSessionId,
      });
      applyDraftToForm(res.draft);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "从工单提炼经验失败");
    } finally {
      setDistilling(false);
    }
  };

  const handleDistillFromDoc = async () => {
    if (!docText.trim()) {
      setErr("请先粘贴试模报告/会议纪要，或上传 .txt / .md 文档。");
      return;
    }
    setDistilling(true);
    setErr(null);
    try {
      const res = await api.distillExperience({
        sourceType: "document",
        rawText: docText,
      });
      applyDraftToForm(res.draft);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "从文档提炼经验失败");
    } finally {
      setDistilling(false);
    }
  };

  useEffect(() => {
    if (open && autoDistillSession && currentSessionId) {
      setDistillTab("session");
      void handleDistillFromSession();
      onAutoDistillConsumed?.();
    }
  }, [open, autoDistillSession, currentSessionId]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setDocText(text);
      setErr(null);
    } catch {
      setErr("读取文档失败，请确认文件为 UTF-8 文本格式（.txt / .md / .csv）。");
    } finally {
      e.target.value = "";
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !judgment.trim()) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await api.saveLearnedCase({
        title: title.trim(),
        keywords: keywords
          .split(/[,，、\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        nodeId,
        scenarioType,
        engineeringJudgment: judgment.trim(),
        graduated: true,
        policyPatch,
        approver: distillMeta
          ? distillMeta.by === "live_llm"
            ? "AI 大模型提炼 · 工程师确认"
            : "AI 语义提炼 · 工程师确认"
          : "工程师人工投喂",
      });
      onSaved({ cases: res.cases, customMaterials: res.customMaterials });
      setSaveSuccessMsg(`已成功沉淀「${res.item.title}」至企业经验库并纳入 SFT 语料！`);
      setTitle("");
      setJudgment("");
      setPolicyPatch(undefined);
      setDistillMeta(null);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "保存经验失败");
    } finally {
      setSaving(false);
    }
  };

  const customMatKeys = Object.keys(customMaterials);

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-0 m-auto w-[min(94vw,820px)] max-h-[88vh] rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/45"
    >
      <div className="flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-teal-700" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                企业动态经验库 & Agent 持续学习训练中心
              </h2>
              <p className="text-[11px] text-slate-500">
                实时 RAG 检索源（learned_cases.json）· 支持 AI 自动从改参/文档提炼经验（免手写）· 导出 SFT 语料
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={api.exportSftUrl()}
              download
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              导出 SFT 语料 (.jsonl)
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭经验库弹窗"
              className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {/* AI Auto-Distillation Studio (Zero Manual Typing!) */}
          <div className="rounded-xl border-2 border-indigo-200 bg-gradient-to-br from-indigo-50/70 to-blue-50/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-indigo-700" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-bold text-indigo-950">
                    AI 自动提炼经验草案（免人工手写 · 一键回填下方入库单）
                  </h3>
                  <p className="text-[11px] text-indigo-800/80">
                    自动将工单改参 Diff / 审批记录或原始试模文档编译为结构化 RAG + SFT 经验条
                  </p>
                </div>
              </div>

              <div className="inline-flex rounded-lg border border-indigo-300 bg-white p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setDistillTab("session")}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    distillTab === "session"
                      ? "bg-indigo-700 text-white"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <GitCompare className="w-3 h-3" aria-hidden="true" />
                  从改参/审批提炼
                </button>
                <button
                  type="button"
                  onClick={() => setDistillTab("document")}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    distillTab === "document"
                      ? "bg-indigo-700 text-white"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <FileText className="w-3 h-3" aria-hidden="true" />
                  从试模文档提炼
                </button>
              </div>
            </div>

            {distillTab === "session" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-indigo-200/80 rounded-lg p-3 text-xs">
                <div className="text-slate-700">
                  <span className="font-semibold text-slate-900">目标工单：</span>
                  {currentSessionTitle || "当前工单"}
                  <span className="text-[11px] text-slate-500 block mt-0.5">
                    将读取最近一次右侧改参 Diff、审批意见与核心配置，自动提炼可复用经验草案。
                  </span>
                </div>
                <button
                  type="button"
                  disabled={distilling || !currentSessionId}
                  onClick={handleDistillFromSession}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {distilling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {distilling ? "AI 提炼中..." : "一键从当前工单提炼草案"}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-600">
                    粘贴 T0/T1 试模报告、评审会议纪要，或上传本地 `.txt / .md / .csv` 文档：
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDocText(SAMPLE_TRIAL_DOC)}
                      className="px-2 py-1 rounded border border-indigo-300 bg-white text-[11px] font-medium text-indigo-800 hover:bg-indigo-50 cursor-pointer"
                    >
                      填入前窗盖 T0 试模纪要示例
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".txt,.md,.csv,.json"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" aria-hidden="true" />
                      上传文档
                    </button>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={docText}
                  onChange={(e) => setDocText(e.target.value)}
                  placeholder="粘贴工厂试模报告、工艺评审纪要或问题复盘原文..."
                  className="eng-input text-xs bg-white"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={distilling || !docText.trim()}
                    onClick={handleDistillFromDoc}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
                  >
                    {distilling ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {distilling ? "AI 自动提炼中..." : "AI 自动提炼结构化经验草案"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Editable Draft Confirmation Form */}
          <form
            onSubmit={handleAdd}
            className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-blue-950">
                <PlusCircle className="w-4 h-4 text-blue-700" aria-hidden="true" />
                {distillMeta
                  ? "AI 经验草案核验区（可直接一键入库或按需微调）"
                  : "经验入库表单（支持上方 AI 提炼回填或手动录入）"}
              </div>
              {distillMeta && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  {distillMeta.by === "live_llm" ? "LLM 提炼" : "工业语义提炼"} ·{" "}
                  {distillMeta.summary}
                </span>
              )}
            </div>

            {err && (
              <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-1.5">
                {err}
              </div>
            )}
            {saveSuccessMsg && (
              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 font-medium">
                ✓ {saveSuccessMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label htmlFor="kb-title" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  经验标题
                </label>
                <input
                  id="kb-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="点击上方「AI 提炼草案」自动生成，或手动输入..."
                  className="eng-input text-xs"
                />
              </div>
              <div>
                <label htmlFor="kb-node" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  适用节点
                </label>
                <select
                  id="kb-node"
                  value={nodeId}
                  onChange={(e) => setNodeId(e.target.value as NodeId)}
                  className="eng-input text-xs"
                >
                  <option value="node1">01 成型与分型分模</option>
                  <option value="node2">02 抽芯与特种工艺</option>
                  <option value="node3">03 顶出系统</option>
                  <option value="node4">04 冷却系统</option>
                  <option value="node5">05 浇注外部接口</option>
                  <option value="node6">06 排气收尾与交付</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label htmlFor="kb-kw" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  检索触发关键词（逗号分隔）
                </label>
                <input
                  id="kb-kw"
                  type="text"
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  className="eng-input text-xs"
                />
              </div>
              <div>
                <label htmlFor="kb-type" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  经验分类
                </label>
                <select
                  id="kb-type"
                  value={scenarioType}
                  onChange={(e) =>
                    setScenarioType(e.target.value as LearnedCaseItem["scenarioType"])
                  }
                  className="eng-input text-xs"
                >
                  <option value="TRIAL_EXPERIENCE">试模/量产经验</option>
                  <option value="SPECIAL_PROCESS">特种新工艺</option>
                  <option value="CUSTOM_MATERIAL">新材料标定</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="kb-judgment" className="block text-[11px] font-semibold text-slate-700 mb-1">
                专家工程判断与工艺对策
              </label>
              <textarea
                id="kb-judgment"
                rows={3}
                required
                value={judgment}
                onChange={(e) => setJudgment(e.target.value)}
                placeholder="AI 提炼后的可执行工程判断与工艺对策将自动回填至此处..."
                className="eng-input text-xs"
              />
            </div>

            {formatPolicyPatchChips(policyPatch).length > 0 && (
              <div className="rounded-lg border border-emerald-300 bg-emerald-50/80 p-2.5 text-[11px] space-y-1">
                <div className="font-bold text-emerald-950">
                  ⚡ 已抽取可执行规则补丁（Policy Learning · 入库后下次新建同类工单自动套用）：
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {formatPolicyPatchChips(policyPatch).map((chip) => (
                    <span
                      key={chip}
                      className="px-2 py-0.5 rounded bg-white border border-emerald-300 font-num font-semibold text-emerald-900"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              确认沉淀至企业经验库（立即生效于 RAG 与 SFT）
            </button>
          </form>

          {customMatKeys.length > 0 && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs">
              <div className="font-bold text-teal-950 mb-1">
                已通过人机标定动态入库的新塑料牌号（下次运行直接高置信度生效）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {customMatKeys.map((k) => (
                  <span
                    key={k}
                    className="px-2 py-0.5 rounded-full bg-white border border-teal-300 font-num font-semibold text-teal-900"
                  >
                    {k}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Accumulated Cases List */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
              已沉淀企业试模与特种工艺经验（共 {cases.length} 条）
            </h3>
            <div className="space-y-2">
              {cases.map((c) => (
                <div
                  key={c.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-slate-900">{c.title}</span>
                      {c.graduated && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          ✨ 已毕业生效
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-num font-semibold">
                        {c.nodeId.toUpperCase()}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                        {c.approver}
                      </span>
                    </div>
                  </div>
                  <p className="text-slate-700 leading-relaxed">{c.engineeringJudgment}</p>
                  {formatPolicyPatchChips(c.policyPatch).length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {formatPolicyPatchChips(c.policyPatch).map((chip) => (
                        <span
                          key={chip}
                          className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 font-num text-[10px] font-semibold text-emerald-800"
                        >
                          ⚡ {chip}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {c.keywords.map((kw) => (
                      <span
                        key={kw}
                        className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] text-slate-500"
                      >
                        #{kw}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
