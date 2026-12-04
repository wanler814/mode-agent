import { useEffect, useId, useRef, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { api, type LlmPublicStatus, type LlmTestResult } from "../api/client";

interface Props {
  open: boolean;
  config: LlmPublicStatus | null;
  onClose: () => void;
  onSaved: (config: LlmPublicStatus) => void;
}

const PROVIDER_PRESETS = [
  {
    name: "Google Gemini 4 Hydrogen",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-4-hydrogen",
  },
  {
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    name: "通义千问 (DashScope)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  {
    name: "智谱 GLM",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
  },
  {
    name: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-72B-Instruct",
  },
  {
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
];

export function LlmSettingsDialog({ open, config, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com/v1");
  const [model, setModel] = useState("deepseek-chat");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<LlmTestResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setBaseUrl(config?.baseUrl || "https://api.deepseek.com/v1");
      setModel(config?.model || "deepseek-chat");
      setApiKey("");
      setShowKey(false);
      setTestResult(null);
      setFormError(null);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, config]);

  // Progressive fallback for click-outside when closedBy is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const handleNativeClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = "";
    }
    onClose();
  };

  const handleTest = async () => {
    setTesting(true);
    setFormError(null);
    setTestResult(null);
    try {
      const res = await api.testLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : "连通性测试失败",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim() && !config?.hasApiKey) {
      setFormError("请先输入有效的 API Key，或点击下方「切回离线模式」。");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await api.saveLlmConfig({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      onSaved(res.config);
      dialogRef.current?.close();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存配置失败");
    } finally {
      setSaving(false);
    }
  };

  const handleClearOffline = async () => {
    setSaving(true);
    setFormError(null);
    try {
      const res = await api.saveLlmConfig({ clear: true });
      onSaved(res.config);
      dialogRef.current?.close();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "切换离线模式失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleNativeClose}
      className="eng-dialog"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div>
            <h1 id={titleId} className="text-sm font-bold text-slate-900">
              大模型 API 实时接入配置（OpenAI 兼容协议）
            </h1>
            <p className="text-[11px] text-slate-500 mt-0.5">
              热生效无需重启服务 · LLM 仅做自然语言抽取与导读润色，数值计算 100% 保留在确定性引擎
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭配置窗口"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          {/* Current Status */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-600">
              当前状态：
              <strong
                className={
                  config?.mode === "live_llm" ? "text-emerald-700" : "text-blue-700"
                }
              >
                {config?.mode === "live_llm"
                  ? `已接入真实 LLM (${config.model})`
                  : "离线确定性兜底模式"}
              </strong>
            </span>
            {config?.maskedKey && (
              <span className="font-num text-[11px] text-slate-500">
                已存 Key：{config.maskedKey} ({config.source === "web_ui" ? "网页配置" : ".env"})
              </span>
            )}
          </div>

          {/* Quick Provider Presets */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-700">常用大模型平台一键填入</div>
            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setBaseUrl(p.baseUrl);
                    setModel(p.model);
                    setTestResult(null);
                  }}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    baseUrl === p.baseUrl
                      ? "bg-blue-50 border-blue-400 text-blue-800"
                      : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {/* Inputs */}
          <div className="space-y-3">
            <div>
              <label htmlFor="llm-base-url" className="block text-xs font-semibold text-slate-800 mb-1">
                Base URL（接口地址，不含 /chat/completions）
              </label>
              <input
                id="llm-base-url"
                type="url"
                required
                autoFocus
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com/v1"
                className="eng-input font-num text-xs"
              />
            </div>

            <div>
              <label htmlFor="llm-model" className="block text-xs font-semibold text-slate-800 mb-1">
                Model（模型名称）
              </label>
              <input
                id="llm-model"
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="gemini-4-hydrogen / deepseek-chat / qwen-plus"
                className="eng-input font-num text-xs"
              />
            </div>

            <div>
              <label htmlFor="llm-api-key" className="block text-xs font-semibold text-slate-800 mb-1">
                API Key
                {config?.hasApiKey && (
                  <span className="font-normal text-slate-500 ml-1">
                    （留空则沿用已保存的 {config.maskedKey}）
                  </span>
                )}
              </label>
              <div className="relative">
                <input
                  id="llm-api-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={config?.hasApiKey ? "留空保持现有 Key，或粘贴新 Key 替换" : "粘贴你的 sk-... API Key"}
                  autoComplete="off"
                  className="eng-input font-num text-xs pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showKey ? (
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {formError && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </div>
          )}

          {testResult && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs flex items-start gap-2 ${
                testResult.ok
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-rose-300 bg-rose-50 text-rose-900"
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div>
                {testResult.ok ? (
                  <>
                    <strong>连通性测试通过！</strong> 耗时{" "}
                    <span className="font-num">{testResult.latencyMs}ms</span>（模型回复：
                    {testResult.modelReply}），可放心点击「保存并立即生效」。
                  </>
                ) : (
                  <>
                    <strong>连接测试失败：</strong>
                    {testResult.error}
                  </>
                )}
              </div>
            </div>
          )}

          <div className="flex items-start gap-1.5 text-[11px] text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              安全说明：API Key 仅保存在本机后端进程内存中（不写入仓库文件、不回传明文），重启后端后自动清空，防止提交代码时泄露密钥。
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={saving || testing}
              onClick={handleClearOffline}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              切回离线模式
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving || testing}
                onClick={handleTest}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-300 bg-blue-50 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                测试连通性
              </button>

              <button
                type="submit"
                disabled={saving || testing}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                保存并立即生效
              </button>
            </div>
          </div>
        </form>
      </div>
    </dialog>
  );
}
