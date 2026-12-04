import { useId, useState } from "react";
import { Calculator, ChevronDown, ChevronRight } from "lucide-react";
import type { FormulaTrace } from "@mold-agent/shared";

interface Props {
  traces: FormulaTrace[];
  nodeTitle: string;
}

export function FormulaProvenance({ traces, nodeTitle }: Props) {
  const [open, setOpen] = useState(true);
  const captionId = useId();

  if (traces.length === 0) return null;

  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-slate-100/80 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <Calculator className="w-4 h-4 text-blue-700" aria-hidden="true" />
          <span className="text-xs font-semibold text-slate-800">
            确定性公式与规则库溯源（0 LLM 心算 · {traces.length} 项校验）
          </span>
        </div>
        {open ? (
          <ChevronDown className="w-4 h-4 text-slate-500" aria-hidden="true" />
        ) : (
          <ChevronRight className="w-4 h-4 text-slate-500" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="p-3 pt-0">
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={captionId}
            className="table-wrapper"
          >
            <table className="eng-table">
              <caption id={captionId}>
                {nodeTitle} — 确定性规则引擎计算核验单（读取 knowledge_base/rules_config.json）
              </caption>
              <thead>
                <tr>
                  <th>校核项</th>
                  <th>确定性公式与代入值</th>
                  <th>计算结果</th>
                  <th>规范红线阈值</th>
                  <th>判定</th>
                </tr>
              </thead>
              <tbody>
                {traces.map((t) => (
                  <tr key={t.id}>
                    <th scope="row">
                      <div>{t.label}</div>
                      <div className="font-num text-[10px] font-normal text-slate-400 mt-0.5">
                        {t.sourceRef}
                      </div>
                    </th>
                    <td data-label="确定性公式" className="font-num text-xs text-slate-700">
                      {t.formula}
                    </td>
                    <td data-label="计算结果" className="font-num font-semibold text-slate-900">
                      {t.computedValue}
                    </td>
                    <td data-label="红线阈值" className="text-xs text-slate-600">
                      {t.threshold}
                    </td>
                    <td data-label="判定">
                      <span
                        className={[
                          "inline-block px-2 py-0.5 rounded text-[11px] font-semibold border",
                          t.status === "PASS"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : t.status === "WARN"
                              ? "bg-amber-50 text-amber-800 border-amber-300"
                              : "bg-rose-50 text-rose-700 border-rose-300",
                        ].join(" ")}
                      >
                        {t.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
