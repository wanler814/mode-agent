import { useId, useState } from "react";
import { Check, Code2, Copy, Cpu, Download } from "lucide-react";
import type { CadPluginPayload, CadPluginTarget } from "@mold-agent/shared";

interface Props {
  payload: CadPluginPayload;
  exportPayloadUrl: string;
  onSwitchPlugin: (plugin: CadPluginTarget) => void;
  busy?: boolean;
}

export function CadPluginPayloadPanel({
  payload,
  exportPayloadUrl,
  onSwitchPlugin,
  busy,
}: Props) {
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);
  const captionId = useId();

  const jsonString = JSON.stringify(payload, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div className="border border-teal-200 rounded-xl bg-teal-50/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <div>
            <h4 className="text-xs font-bold text-teal-950">
              CAD 内核 / 二次开发外挂参数下发与标准件派生（{payload.pluginDisplayName}）
            </h4>
            <p className="text-[11px] text-teal-800/90">
              宿主：{payload.cadHost} · AI 算定头部/水路/精度参数后编译为标准参数包，一键驱动 CATIA Knowledgeware 或 UG 维特/燕秀外挂
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="切换目标 CAD 外挂或 CATIA 内核规范"
            className="inline-flex rounded-lg border border-teal-300 bg-white p-0.5 text-xs"
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => onSwitchPlugin("CATIA_CAA")}
              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                payload.plugin === "CATIA_CAA"
                  ? "bg-indigo-700 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              CATIA CAA
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSwitchPlugin("VTE")}
              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                payload.plugin === "VTE"
                  ? "bg-teal-700 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              维特 VTE
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSwitchPlugin("YANXIU")}
              className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                payload.plugin === "YANXIU"
                  ? "bg-teal-700 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              燕秀 UG
            </button>
          </div>
        </div>
      </div>

      {payload.catiaKnowledgeware && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 bg-indigo-50/80 border border-indigo-200 rounded-lg p-3 text-[11px]">
          <div>
            <div className="font-bold text-indigo-950 mb-1">CATIA 特征树映射 (Feature Tree)</div>
            <ul className="space-y-0.5 text-indigo-900 font-num">
              {payload.catiaKnowledgeware.featureTreeNodes.map((n, i) => (
                <li key={i}>├─ {n}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="font-bold text-indigo-950 mb-1">Knowledgeware 显式规则 & Check</div>
            <ul className="space-y-0.5 text-indigo-900 font-num">
              {payload.catiaKnowledgeware.knowledgewareRules.map((r, i) => (
                <li key={i}>• {r}</li>
              ))}
            </ul>
          </div>
          <div>
            <div className="font-bold text-indigo-950 mb-1">FTA / MBD 三维公差标注</div>
            <ul className="space-y-0.5 text-indigo-900">
              {payload.catiaKnowledgeware.ftaMbdAnnotations.map((a, i) => (
                <li key={i}>✓ {a}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] text-teal-900">
        {payload.autoActions.slice(0, 3).map((act, idx) => (
          <li
            key={idx}
            className="bg-white/90 border border-teal-200/80 rounded-lg px-2.5 py-1.5"
          >
            ✓ {act}
          </li>
        ))}
      </ul>

      <div tabIndex={0} role="region" aria-labelledby={captionId} className="table-wrapper">
        <table className="eng-table">
          <caption id={captionId}>
            由 {payload.pluginDisplayName} 自动派生的配套标准件（共 {payload.derivedParts.length} 项 · 已自动回流节点 5 BOM）
          </caption>
          <thead>
            <tr>
              <th>外挂标准编码</th>
              <th>标准件名称</th>
              <th>自动匹配规格</th>
              <th>数量</th>
              <th>外挂调用宏指令 / 说明</th>
            </tr>
          </thead>
          <tbody>
            {payload.derivedParts.map((part, idx) => (
              <tr key={`${part.code}-${idx}`}>
                <th scope="row" className="font-num text-xs text-teal-800 whitespace-nowrap">
                  {part.code}
                </th>
                <td data-label="标准件名称" className="font-medium text-slate-900">
                  {part.name}
                </td>
                <td data-label="规格" className="font-num text-xs">
                  {part.spec}
                </td>
                <td data-label="数量" className="font-num font-semibold">
                  {part.qty}
                </td>
                <td data-label="调用指令" className="text-xs text-slate-600">
                  <div className="font-num text-[11px] text-blue-800">{part.pluginCommand}</div>
                  <div>{part.materialOrNote}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => setShowJson((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-900 hover:text-teal-700 cursor-pointer"
        >
          <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
          {showJson ? "收起 CAD Tool-Call 参数包 JSON" : "查看 CAD Tool-Call 参数下发 JSON"}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-300 bg-white text-xs font-medium text-teal-900 hover:bg-teal-50 cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {copied ? "已复制参数包" : "复制 JSON"}
          </button>
          <a
            href={exportPayloadUrl}
            download
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            导出外挂下发包
          </a>
        </div>
      </div>

      {showJson && (
        <pre className="bg-slate-900 text-slate-100 rounded-lg p-3 text-[11px] font-num overflow-x-auto max-h-64">
          {jsonString}
        </pre>
      )}
    </div>
  );
}
