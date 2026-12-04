import { useId, useState } from "react";
import {
  Code2,
  Download,
  FileSpreadsheet,
  FileText,
  PackageCheck,
} from "lucide-react";
import type { BomLineItem, Node6VentingDeliveryDeliverable } from "@mold-agent/shared";

interface Props {
  deliverable: Node6VentingDeliveryDeliverable;
  csvUrl: string;
  nxOpenUrl: string;
  dfmHtmlUrl: string;
  dfmMdUrl: string;
  cadPayloadUrl: string;
}

const SOURCE_BADGE: Record<BomLineItem["sourceTag"], string> = {
  主体钢料: "bg-slate-100 text-slate-800 border-slate-300",
  "维特 VTE 外挂派生": "bg-teal-50 text-teal-800 border-teal-300",
  "燕秀 UG 外挂派生": "bg-cyan-50 text-cyan-800 border-cyan-300",
  "CATIA CAA 参数派生": "bg-indigo-50 text-indigo-800 border-indigo-300",
  外协定制: "bg-amber-50 text-amber-800 border-amber-300",
  "模架/标准件": "bg-blue-50 text-blue-800 border-blue-200",
};

export function BomExportPanel({
  deliverable,
  csvUrl,
  nxOpenUrl,
  dfmHtmlUrl,
  dfmMdUrl,
  cadPayloadUrl,
}: Props) {
  const [filter, setFilter] = useState<string>("ALL");
  const captionId = useId();

  const items =
    filter === "ALL"
      ? deliverable.bomItems
      : deliverable.bomItems.filter((item) => item.sourceTag === filter);

  const uniqueTags = Array.from(new Set(deliverable.bomItems.map((i) => i.sourceTag)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PackageCheck className="w-4 h-4 text-blue-700" aria-hidden="true" />
          <h4 className="text-sm font-semibold text-slate-900">
            整套模具交付物与结构 BOM 审签表（共 {deliverable.bomItems.length} 项）
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <a
            href={nxOpenUrl}
            download
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            <Code2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            导出 NX Open (.py)
          </a>
          <a
            href={dfmHtmlUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-700 text-white text-xs font-medium hover:bg-indigo-800"
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            可编辑主机厂 DFM 报告
          </a>
          <a
            href={dfmMdUrl}
            download
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 text-xs font-medium hover:bg-indigo-100"
          >
            DFM (.md)
          </a>
          <a
            href={csvUrl}
            download
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            导出 BOM (CSV)
          </a>
          <a
            href={cadPayloadUrl}
            download
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-teal-300 bg-teal-50 text-teal-900 text-xs font-medium hover:bg-teal-100"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            外挂 JSON
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setFilter("ALL")}
          className={`px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer ${
            filter === "ALL"
              ? "bg-slate-900 text-white border-slate-900"
              : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
          }`}
        >
          全部 ({deliverable.bomItems.length})
        </button>
        {uniqueTags.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => setFilter(tag)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer ${
              filter === tag
                ? "bg-blue-700 text-white border-blue-700"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            {tag} ({deliverable.bomItems.filter((i) => i.sourceTag === tag).length})
          </button>
        ))}
      </div>

      <div tabIndex={0} role="region" aria-labelledby={captionId} className="table-wrapper">
        <table className="eng-table">
          <caption id={captionId}>
            分区选材与外挂派生标准件自动汇总 BOM · 估算模仁钢料约 {deliverable.estimatedSteelWeightKg} kg
          </caption>
          <thead>
            <tr>
              <th>序号</th>
              <th>零件名称</th>
              <th>系统</th>
              <th>数量</th>
              <th>材质与热处理硬度</th>
              <th>规格与工程备注</th>
              <th>来源归属</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.itemNo}>
                <th scope="row" className="font-num text-slate-500">
                  #{item.itemNo}
                </th>
                <td data-label="零件名称" className="font-semibold text-slate-900">
                  {item.partName}
                </td>
                <td data-label="系统" className="whitespace-nowrap text-slate-700">
                  {item.system}
                </td>
                <td data-label="数量" className="font-num font-bold text-slate-900">
                  {item.qty}
                </td>
                <td data-label="材质硬度" className="text-xs text-slate-800">
                  {item.materialAndHardness}
                </td>
                <td data-label="规格备注" className="text-xs text-slate-600">
                  {item.specNote}
                </td>
                <td data-label="来源归属" className="whitespace-nowrap">
                  <span
                    className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${SOURCE_BADGE[item.sourceTag]}`}
                  >
                    {item.sourceTag}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
