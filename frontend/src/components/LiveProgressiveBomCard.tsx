import { useState } from "react";
import { FileSpreadsheet, Layers } from "lucide-react";
import type { BomLineItem, NodeId } from "@mold-agent/shared";

interface Props {
  nodeId: NodeId;
  liveBomItems: BomLineItem[];
  csvUrl: string;
}

const NODE_SYSTEM_PREFIX: Record<NodeId, string> = {
  node1: "01 成型",
  node2: "02 抽芯",
  node3: "03 顶出",
  node4: "04 冷却",
  node5: "05 浇注",
  node6: "06 排气",
};

const SOURCE_BADGE: Record<BomLineItem["sourceTag"], string> = {
  主体钢料: "bg-slate-100 text-slate-800 border-slate-300",
  "维特 VTE 外挂派生": "bg-teal-50 text-teal-800 border-teal-300",
  "燕秀 UG 外挂派生": "bg-cyan-50 text-cyan-800 border-cyan-300",
  "CATIA CAA 参数派生": "bg-indigo-50 text-indigo-800 border-indigo-300",
  外协定制: "bg-amber-50 text-amber-800 border-amber-300",
  "模架/标准件": "bg-blue-50 text-blue-800 border-blue-200",
};

export function LiveProgressiveBomCard({ nodeId, liveBomItems, csvUrl }: Props) {
  const [scope, setScope] = useState<"stage" | "all">("stage");

  if (!liveBomItems || liveBomItems.length === 0) return null;

  const prefix = NODE_SYSTEM_PREFIX[nodeId];
  const stageItems = liveBomItems.filter((item) => item.system.startsWith(prefix));
  const shown = scope === "stage" && stageItems.length > 0 ? stageItems : liveBomItems;

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-700" aria-hidden="true" />
          <span className="text-xs font-bold text-slate-900">
            实时 BOM 审签预览
          </span>
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScope("stage")}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                scope === "stage" ? "bg-white text-blue-700 shadow-2xs" : "text-slate-600"
              }`}
            >
              本阶段新增 ({stageItems.length})
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                scope === "all" ? "bg-white text-blue-700 shadow-2xs" : "text-slate-600"
              }`}
            >
              累计全部 ({liveBomItems.length})
            </button>
          </div>
        </div>

        <a
          href={csvUrl}
          download
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-900"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
          导出当前 BOM (CSV)
        </a>
      </div>

      <div className="table-wrapper max-h-[220px] overflow-y-auto">
        <table className="eng-table">
          <thead>
            <tr>
              <th>序号</th>
              <th>零件名称</th>
              <th>数量</th>
              <th>规格与工程备注（随改参实时变）</th>
              <th>来源</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((item) => {
              const isNewThisStage = item.system.startsWith(prefix);
              return (
                <tr key={item.itemNo} className={isNewThisStage && scope === "all" ? "bg-emerald-50/40" : ""}>
                  <td className="font-num text-slate-400">#{item.itemNo}</td>
                  <td className="font-semibold text-slate-900">
                    {item.partName}
                    {isNewThisStage && scope === "all" && (
                      <span className="ml-1.5 px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                        本步新增
                      </span>
                    )}
                  </td>
                  <td className="font-num font-bold text-slate-950">{item.qty}</td>
                  <td className="text-xs text-slate-600">{item.specNote}</td>
                  <td className="whitespace-nowrap">
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-medium ${SOURCE_BADGE[item.sourceTag]}`}
                    >
                      {item.sourceTag}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
