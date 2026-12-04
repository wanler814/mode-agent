import { useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Maximize2,
  Minimize2,
  Send,
  ShieldAlert,
  Sparkles,
  User,
  Wrench,
} from "lucide-react";
import type {
  HitlInterrupt,
  NodeId,
  NovelSituationDraft,
  PresetCase,
  WorkflowSession,
} from "@mold-agent/shared";

interface Props {
  session: WorkflowSession;
  presets: PresetCase[];
  busy: boolean;
  onStartPreset: (presetId: string) => void;
  onSendMessage: (text: string) => void;
  onSubmitMissing: (fields: Record<string, unknown>) => void;
  onResolveApproval: (payload: {
    nodeId: NodeId;
    decision: "APPROVE_WITH_NOTE" | "MODIFY_AND_RERUN";
    approver?: string;
    note: string;
    patch?: Record<string, unknown>;
    saveToKb?: boolean;
  }) => void;
  onCalibrateNovelMaterial: (payload: {
    materialKey: string;
    shrinkageLow: number;
    shrinkageHigh: number;
    maxFlowRatio: number;
    baseDraftDeg: number;
    ventDepthMm: number;
    judgment: string;
  }) => void;
}

const EDGE_TEST_PROMPTS = [
  {
    label: "新工艺毕业测：微发泡MuCell",
    text: "开发轻量化汽车前窗盖，PP+EPDM-TD20，1460x260x85mm，壁厚 2.6mm，拔模 3度，加强筋厚 1.3mm，加强筋高 6.5mm，内圆角 R1.5mm，面差 ±0.20mm，底部 16个狗窝，年产 45万件，要求采用物理微发泡 MuCell 减重工艺",
  },
  {
    label: "新工艺推演：TPE包胶密封唇",
    text: "开发汽车前窗盖，PP+EPDM-TD20，1460x260x85mm，壁厚 2.6mm，拔模 3度，加强筋厚 1.3mm，加强筋高 6.5mm，内圆角 R1.5mm，面差 ±0.20mm，底部 16个狗窝，年产 45万件，要求与挡风玻璃贴合处采用 TPE 软胶二次包胶密封唇工艺",
  },
  {
    label: "新材料标定：ASA外饰料",
    text: "开发一款免喷涂汽车前窗盖，材料 ASA，尺寸 1400x240x80mm，壁厚 2.5mm，年产 35万件",
  },
  {
    label: "外协边界：热流道内部设计",
    text: "请帮我设计一下热流道内部的流道板和发热圈温控电路",
  },
];

function MissingFieldsCard({
  interrupt,
  busy,
  onSubmit,
}: {
  interrupt: HitlInterrupt;
  busy: boolean;
  onSubmit: (fields: Record<string, unknown>) => void;
}) {
  const fields = interrupt.missingFields ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [touchedInvalid, setTouchedInvalid] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const init: Record<string, string> = {};
    for (const f of fields) {
      init[f.field] = f.suggestedValue !== undefined ? String(f.suggestedValue) : "";
    }
    setValues(init);
    setTouchedInvalid({});
  }, [interrupt]);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!e.currentTarget.checkValidity()) {
      e.currentTarget.reportValidity();
      return;
    }
    onSubmit(values);
  };

  return (
    <div className="border-2 border-rose-300 bg-rose-50/70 rounded-xl p-3.5 space-y-3">
      <div className="flex items-start gap-2">
        <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <h3 className="text-xs font-bold text-rose-950">{interrupt.title}</h3>
          <p className="text-[11px] text-rose-800 mt-0.5 leading-relaxed">
            {interrupt.description}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-2.5" noValidate={false}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {fields.map((f) => {
            const inputId = `missing-${f.field.replace(/\./g, "-")}`;
            const hintId = `${inputId}-hint`;
            const errId = `${inputId}-err`;
            const isInvalid = Boolean(touchedInvalid[f.field]);
            return (
              <div key={f.field} className="bg-white rounded-lg p-2.5 border border-rose-200">
                <label
                  htmlFor={inputId}
                  className="block text-xs font-semibold text-slate-800 mb-0.5"
                >
                  {f.label} {f.unit ? <span className="font-num text-slate-500">({f.unit})</span> : null}
                </label>
                {/* Modern Web Guidance: hint placed ABOVE input so popovers don't cover it */}
                <span id={hintId} className="block text-[11px] text-slate-500 mb-1.5">
                  {f.hint}
                </span>
                {f.inputType === "select" && f.options ? (
                  <select
                    id={inputId}
                    required
                    value={values[f.field] ?? ""}
                    aria-invalid={isInvalid ? "true" : "false"}
                    aria-describedby={isInvalid ? `${hintId} ${errId}` : hintId}
                    onChange={(e) => {
                      setValues((prev) => ({ ...prev, [f.field]: e.target.value }));
                      setTouchedInvalid((prev) => ({ ...prev, [f.field]: !e.target.validity.valid }));
                    }}
                    onBlur={(e) =>
                      setTouchedInvalid((prev) => ({ ...prev, [f.field]: !e.target.validity.valid }))
                    }
                    className="eng-input"
                  >
                    <option value="">请选择...</option>
                    {f.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={inputId}
                    type={f.inputType === "number" ? "number" : "text"}
                    step={f.inputType === "number" ? "any" : undefined}
                    min={f.inputType === "number" ? 0 : undefined}
                    required
                    value={values[f.field] ?? ""}
                    aria-invalid={isInvalid ? "true" : "false"}
                    aria-describedby={isInvalid ? `${hintId} ${errId}` : hintId}
                    onChange={(e) => {
                      setValues((prev) => ({ ...prev, [f.field]: e.target.value }));
                      if (isInvalid) {
                        setTouchedInvalid((prev) => ({
                          ...prev,
                          [f.field]: !e.target.validity.valid,
                        }));
                      }
                    }}
                    onBlur={(e) =>
                      setTouchedInvalid((prev) => ({ ...prev, [f.field]: !e.target.validity.valid }))
                    }
                    className="eng-input font-num"
                  />
                )}
                <div id={errId} className="eng-error-msg">
                  错误：请填写有效的「{f.label}」数值或选项。
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
        >
          <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
          提交补全参数并恢复状态机执行
        </button>
      </form>
    </div>
  );
}

function RiskApprovalCard({
  interrupt,
  busy,
  onResolve,
}: {
  interrupt: HitlInterrupt;
  busy: boolean;
  onResolve: Props["onResolveApproval"];
}) {
  const [approver, setApprover] = useState("张工（高级模具工程师）");
  const [note, setNote] = useState("已完成结构评审，确认按此方案推进下游设计");
  const [saveToKb, setSaveToKb] = useState(true);
  const risks = interrupt.risks ?? [];

  const mergedSuggestedPatch = risks.reduce<Record<string, unknown>>((acc, r) => {
    if (r.suggestedPatch) Object.assign(acc, r.suggestedPatch);
    return acc;
  }, {});
  const hasSuggestedPatch = Object.keys(mergedSuggestedPatch).length > 0;

  return (
    <div className="border-2 border-amber-400 bg-amber-50/80 rounded-xl p-3.5 space-y-3">
      <div className="flex items-start gap-2">
        <AlertOctagon className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <h3 className="text-xs font-bold text-amber-950">{interrupt.title}</h3>
          <p className="text-[11px] text-amber-900 mt-0.5 leading-relaxed">
            {interrupt.description}
          </p>
        </div>
      </div>

      <div className="space-y-1.5">
        {risks.map((r) => (
          <div key={r.code} className="bg-white border border-amber-200 rounded-lg p-2.5 text-xs">
            <div className="font-semibold text-rose-800">• {r.title}</div>
            <p className="text-[11px] text-slate-600 mt-0.5">{r.detail}</p>
            <p className="text-[11px] text-blue-800 font-medium mt-1">
              推荐动作：{r.recommendedAction}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label htmlFor="hitl-approver" className="block text-[11px] font-semibold text-slate-700 mb-1">
            审签工程师
          </label>
          <input
            id="hitl-approver"
            type="text"
            value={approver}
            onChange={(e) => setApprover(e.target.value)}
            className="eng-input text-xs"
          />
        </div>
        <div>
          <label htmlFor="hitl-note" className="block text-[11px] font-semibold text-slate-700 mb-1">
            协商 / 特批说明
          </label>
          <input
            id="hitl-note"
            type="text"
            required
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="eng-input text-xs"
          />
        </div>
      </div>

      <label className="flex items-center gap-2 text-[11px] font-medium text-amber-950 bg-white/80 border border-amber-200 rounded-lg px-2.5 py-1.5 cursor-pointer">
        <input
          type="checkbox"
          checked={saveToKb}
          onChange={(e) => setSaveToKb(e.target.checked)}
        />
        同步沉淀本次专家审批意见至企业动态经验库（持续训练 Agent & 纳入 SFT 微调语料）
      </label>

      <div className="flex flex-wrap gap-2">
        {hasSuggestedPatch && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onResolve({
                nodeId: interrupt.nodeId,
                decision: "MODIFY_AND_RERUN",
                approver,
                note: `采纳系统推荐整改参数并打回 ${interrupt.nodeId.toUpperCase()} 重算`,
                patch: mergedSuggestedPatch,
                saveToKb,
              })
            }
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
            一键采纳整改参数并打回重算
          </button>
        )}

        <button
          type="button"
          disabled={busy || !note.trim()}
          onClick={() =>
            onResolve({
              nodeId: interrupt.nodeId,
              decision: "APPROVE_WITH_NOTE",
              approver,
              note: note.trim(),
              saveToKb,
            })
          }
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
        >
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          填写理由特批放行至下游
        </button>
      </div>
    </div>
  );
}

function NovelMaterialCalibrationCard({
  draft,
  busy,
  onCalibrate,
}: {
  draft: NovelSituationDraft;
  busy: boolean;
  onCalibrate: Props["onCalibrateNovelMaterial"];
}) {
  const cal = draft.suggestedCalibration;
  const [shrinkLow, setShrinkLow] = useState(String(cal?.shrinkageLow ?? 0.5));
  const [shrinkHigh, setShrinkHigh] = useState(String(cal?.shrinkageHigh ?? 0.8));
  const [flowRatio, setFlowRatio] = useState(String(cal?.maxFlowRatio ?? 130));
  const [baseDraft, setBaseDraft] = useState(String(cal?.baseDraftDeg ?? 1.0));
  const [ventDepth, setVentDepth] = useState(String(cal?.ventDepthMm ?? 0.025));
  const [judgment, setJudgment] = useState(draft.draftJudgment);

  if (!cal?.materialKey) return null;

  return (
    <div className="border-2 border-indigo-300 bg-indigo-50/75 rounded-xl p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold text-indigo-950">{draft.label}</div>
        <span className="font-num text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
          低置信度推演 {draft.confidencePct}%
        </span>
      </div>
      <div className="text-[11px] text-indigo-900">
        <strong>类比基线：</strong>
        {draft.analogBaseline}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
        <label className="block">
          <span className="text-slate-600">收缩下限(%)</span>
          <input
            type="number"
            step="0.05"
            value={shrinkLow}
            onChange={(e) => setShrinkLow(e.target.value)}
            className="eng-input font-num text-xs mt-0.5"
          />
        </label>
        <label className="block">
          <span className="text-slate-600">收缩上限(%)</span>
          <input
            type="number"
            step="0.05"
            value={shrinkHigh}
            onChange={(e) => setShrinkHigh(e.target.value)}
            className="eng-input font-num text-xs mt-0.5"
          />
        </label>
        <label className="block">
          <span className="text-slate-600">流长比 L/t</span>
          <input
            type="number"
            value={flowRatio}
            onChange={(e) => setFlowRatio(e.target.value)}
            className="eng-input font-num text-xs mt-0.5"
          />
        </label>
        <label className="block">
          <span className="text-slate-600">基准拔模(°)</span>
          <input
            type="number"
            step="0.25"
            value={baseDraft}
            onChange={(e) => setBaseDraft(e.target.value)}
            className="eng-input font-num text-xs mt-0.5"
          />
        </label>
        <label className="block">
          <span className="text-slate-600">一级排气(mm)</span>
          <input
            type="number"
            step="0.005"
            value={ventDepth}
            onChange={(e) => setVentDepth(e.target.value)}
            className="eng-input font-num text-xs mt-0.5"
          />
        </label>
      </div>
      <textarea
        rows={2}
        value={judgment}
        onChange={(e) => setJudgment(e.target.value)}
        className="eng-input text-[11px]"
      />
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          onCalibrate({
            materialKey: cal.materialKey!,
            shrinkageLow: Number(shrinkLow) || 0.5,
            shrinkageHigh: Number(shrinkHigh) || 0.8,
            maxFlowRatio: Number(flowRatio) || 130,
            baseDraftDeg: Number(baseDraft) || 1.0,
            ventDepthMm: Number(ventDepth) || 0.025,
            judgment: judgment.trim(),
          })
        }
        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
      >
        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
        确认标定「{cal.materialKey}」并沉淀至企业经验库（下次自动识别）
      </button>
    </div>
  );
}

function renderFormattedText(content: string, isUser: boolean) {
  // Parse **bold** segments cleanly and visually emphasize critical engineering figures
  const parts = content.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      const inner = part.slice(2, -2);
      return (
        <strong
          key={idx}
          className={
            isUser
              ? "font-bold text-white underline decoration-blue-300/60"
              : "font-bold text-slate-950"
          }
        >
          {inner}
        </strong>
      );
    }
    if (isUser) return <span key={idx}>{part}</span>;
    // Highlight standalone key engineering values (dimensions, tolerances, diameters, ratios, percentages, steel grades)
    const tokenRegex =
      /(±?\d+(?:\.\d+)?(?:[×x]\d+(?:\.\d+)?){0,2}\s?(?:mm|°|%|丝|kg|万件|万模次|回路|点|组|处)|Ø\d+(?:\.\d+)?\s?mm|\d+(?:\.\d+)?\s?:\s?1|\b(?:H13|S136|718H|P20|PP\+EPDM-TD20|PA66\+30%GF|SPI\s?10[1-5])\b)/g;
    const subParts = part.split(tokenRegex);
    return (
      <span key={idx}>
        {subParts.map((sp, sIdx) =>
          sIdx % 2 === 1 ? (
            <span
              key={sIdx}
              className="font-num font-bold text-slate-950 bg-white/80 px-1 rounded-xs"
            >
              {sp}
            </span>
          ) : (
            <span key={sIdx}>{sp}</span>
          )
        )}
      </span>
    );
  });
}

export function LeftChatPane({
  session,
  presets,
  busy,
  onStartPreset,
  onSendMessage,
  onSubmitMissing,
  onResolveApproval,
  onCalibrateNovelMaterial,
}: Props) {
  const [input, setInput] = useState("");
  const [composerExpanded, setComposerExpanded] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session.messages.length, session.pendingInterrupt?.type]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (composerExpanded) {
      el.style.height = "220px";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(76, el.scrollHeight))}px`;
  }, [input, composerExpanded]);

  const submitMessage = () => {
    if (!input.trim() || busy) return;
    onSendMessage(input.trim());
    setInput("");
    setComposerExpanded(false);
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    submitMessage();
  };

  return (
    <section
      aria-label="左侧对话交互与人机协同面板"
      className="bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col max-h-[78vh] lg:max-h-none lg:h-[calc(100vh-5.5rem)] lg:min-h-[620px] overflow-hidden"
    >
      {/* Preset Launcher */}
      <div className="p-3 border-b border-slate-200 bg-slate-50/80 space-y-2">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Sparkles className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
            汽车前窗盖旗舰样板 & 工业演示案例（一键启动）
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {presets.map((p) => {
            const isFlagship = p.id === "preset-cowl-grille-flagship";
            return (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => onStartPreset(p.id)}
                className={[
                  "text-left p-2 rounded-lg border transition-colors cursor-pointer disabled:opacity-50",
                  isFlagship
                    ? "col-span-2 border-blue-400 bg-gradient-to-r from-blue-50 to-indigo-50 hover:border-blue-600"
                    : "border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50/40",
                ].join(" ")}
              >
                <div
                  className={`text-[10px] font-bold ${
                    isFlagship ? "text-indigo-700" : "text-blue-700"
                  }`}
                >
                  {p.badge}
                </div>
                <div className="text-xs font-semibold text-slate-900 truncate mt-0.5">
                  {p.title}
                </div>
                {isFlagship && (
                  <div className="text-[10px] text-slate-600 truncate mt-0.5">{p.subtitle}</div>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[10px] font-medium text-slate-500">边缘防线快捷测：</span>
          {EDGE_TEST_PROMPTS.map((edge) => (
            <button
              key={edge.label}
              type="button"
              disabled={busy}
              onClick={() => onSendMessage(edge.text)}
              className="px-2 py-0.5 rounded-full border border-slate-300 bg-white text-[10px] text-slate-700 hover:border-rose-400 hover:text-rose-700 cursor-pointer"
            >
              {edge.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chat & Inline HITL Stream */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {session.messages.map((msg) => {
          const isUser = msg.role === "user";
          const isSystem = msg.role === "system";
          const verdict = msg.verdict;

          const bubbleTone = isUser
            ? "bg-blue-700 text-white"
            : verdict === "PASS"
              ? "bg-emerald-50/90 border border-emerald-300 text-emerald-950"
              : verdict === "WARN"
                ? "bg-amber-50/90 border border-amber-300 text-amber-950"
                : verdict === "BLOCK"
                  ? "bg-rose-50/95 border border-rose-300 text-rose-950"
                  : isSystem
                    ? "bg-indigo-50 border border-indigo-200 text-indigo-950"
                    : "bg-slate-100 border border-slate-200 text-slate-800";

          const badgeTone = isUser
            ? "text-blue-200"
            : verdict === "PASS"
              ? "inline-block px-1.5 py-0.5 rounded bg-emerald-600 text-white"
              : verdict === "WARN"
                ? "inline-block px-1.5 py-0.5 rounded bg-amber-600 text-white"
                : verdict === "BLOCK"
                  ? "inline-block px-1.5 py-0.5 rounded bg-rose-600 text-white"
                  : "text-blue-700";

          return (
            <div
              key={msg.id}
              className={`flex gap-2 ${isUser ? "justify-end" : "justify-start"}`}
            >
              {!isUser && (
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                    verdict === "PASS"
                      ? "bg-emerald-100 text-emerald-700"
                      : verdict === "WARN"
                        ? "bg-amber-100 text-amber-700"
                        : verdict === "BLOCK"
                          ? "bg-rose-100 text-rose-700"
                          : isSystem
                            ? "bg-indigo-100 text-indigo-700"
                            : "bg-blue-100 text-blue-700"
                  }`}
                >
                  <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                </div>
              )}

              <div
                className={[
                  "max-w-[90%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-line",
                  bubbleTone,
                ].join(" ")}
              >
                {msg.badge && (
                  <div className={`text-[10px] font-bold mb-1 ${badgeTone}`}>
                    {verdict ? msg.badge : `[${msg.badge}]`}
                  </div>
                )}
                <div>{renderFormattedText(msg.content, isUser)}</div>
              </div>

              {isUser && (
                <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-3.5 h-3.5" aria-hidden="true" />
                </div>
              )}
            </div>
          );
        })}

        {session.pendingInterrupt?.type === "MISSING_FIELDS" && (
          <MissingFieldsCard
            interrupt={session.pendingInterrupt}
            busy={busy}
            onSubmit={onSubmitMissing}
          />
        )}

        {session.pendingInterrupt?.type === "RISK_APPROVAL" && (
          <RiskApprovalCard
            interrupt={session.pendingInterrupt}
            busy={busy}
            onResolve={onResolveApproval}
          />
        )}

        {session.novelSituation?.category === "NOVEL_MATERIAL" && (
          <NovelMaterialCalibrationCard
            draft={session.novelSituation}
            busy={busy}
            onCalibrate={onCalibrateNovelMaterial}
          />
        )}

        <div ref={endRef} />
      </div>

      {/* Enlarged Multi-Line Input Composer */}
      <form
        onSubmit={handleSend}
        className="p-3 border-t border-slate-200 bg-slate-50 space-y-2"
      >
        <label htmlFor="chat-input" className="sr-only">
          输入注塑塑料件参数或工程指令
        </label>
        <div className="relative rounded-xl border border-slate-300 bg-white focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-500/20 transition">
          <textarea
            ref={textareaRef}
            id="chat-input"
            rows={composerExpanded ? 8 : 3}
            value={input}
            disabled={busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submitMessage();
              }
            }}
            placeholder="输入完整多行需求或粘贴主机厂图纸参数（例：开发汽车前窗盖，材质 PP+EPDM-TD20，外形 1580×295×110mm，壁厚 2.5mm，拔模 3.5°，16 个狗窝倒扣，热流道 5 嘴，HASCO 模架...）"
            className="w-full resize-y bg-transparent px-3 pt-2.5 pb-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none min-h-[76px] max-h-[280px]"
          />
          <div className="px-2.5 py-1.5 border-t border-slate-100 bg-slate-50/70 rounded-b-xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[10px] text-slate-500">
              <span>Enter 发送 · Shift+Enter 换行</span>
              {input.length > 0 && (
                <span className="font-num text-slate-400">{input.length} 字</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {input.length > 0 && (
                <button
                  type="button"
                  onClick={() => setInput("")}
                  className="px-2 py-1 rounded text-[10px] text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 cursor-pointer"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => setComposerExpanded((v) => !v)}
                title={composerExpanded ? "收起编辑框" : "放大编辑框（适合粘贴整段图纸技术要求）"}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-[10px] text-slate-600 cursor-pointer"
              >
                {composerExpanded ? (
                  <>
                    <Minimize2 className="w-3 h-3" aria-hidden="true" />
                    收起
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    放大输入框
                  </>
                )}
              </button>
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                发送
              </button>
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
