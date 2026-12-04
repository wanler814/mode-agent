import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { NodeId, WorkflowSession } from "@mold-agent/shared";
import { generateCatiaV5AssemblyScript } from "./catiaMacroGenerator.js";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../..");

export interface CatiaStatusInfo {
  platform: string;
  installed: boolean;
  running: boolean;
  comReady: boolean;
  cnextPath: string | null;
  checkedAt: string;
  message: string;
}

export interface CatiaSyncRequest {
  scope: "stage" | "all";
  maxNodeId?: NodeId;
  stepFilePath?: string;
  outputDir?: string;
}

export interface CatiaSyncResult {
  ok: boolean;
  executedInCatia: boolean;
  status: "EXECUTED_IN_CATIA" | "CATIA_NOT_INSTALLED" | "CATIA_EXEC_ERROR";
  scope: "stage" | "all";
  catiaStatus: CatiaStatusInfo;
  includedModules: string[];
  parameterSummary: Record<string, string | number>;
  catvbsPath: string;
  catScriptPath: string;
  outputDir: string;
  productPath: string | null;
  stdout: string;
  error?: string;
  message: string;
}

/**
 * Probes local Windows host for CATIA V5 COM registration (HKEY_CLASSES_ROOT\CATIA.Application),
 * running CNEXT.exe process, and standard Dassault Systemes installation paths.
 */
export async function detectLocalCatiaStatus(): Promise<CatiaStatusInfo> {
  const checkedAt = new Date().toISOString();
  if (process.platform !== "win32") {
    return {
      platform: process.platform,
      installed: false,
      running: false,
      comReady: false,
      cnextPath: null,
      checkedAt,
      message:
        "当前运行环境非 Windows，无法调用 CATIA V5 COM 直连；您仍可下载 .CATScript 宏并在 Windows CATIA V5 中直接运行。",
    };
  }

  const psScript = [
    "$com = Test-Path 'Registry::HKEY_CLASSES_ROOT\\CATIA.Application'",
    "$running = (@(Get-Process -Name CNEXT -ErrorAction SilentlyContinue).Count -gt 0)",
    "$candidates = @(",
    "  'C:\\Program Files\\Dassault Systemes\\*\\win_b64\\code\\bin\\CNEXT.exe',",
    "  'D:\\Program Files\\Dassault Systemes\\*\\win_b64\\code\\bin\\CNEXT.exe',",
    "  'E:\\Program Files\\Dassault Systemes\\*\\win_b64\\code\\bin\\CNEXT.exe',",
    "  'C:\\Dassault Systemes\\*\\win_b64\\code\\bin\\CNEXT.exe',",
    "  'D:\\Dassault Systemes\\*\\win_b64\\code\\bin\\CNEXT.exe'",
    ")",
    "$cnext = $null",
    "foreach ($pat in $candidates) {",
    "  $hit = Get-Item -Path $pat -ErrorAction SilentlyContinue | Select-Object -First 1",
    "  if ($hit) { $cnext = $hit.FullName; break }",
    "}",
    "[PSCustomObject]@{ com = $com; running = $running; cnext = $cnext } | ConvertTo-Json -Compress",
  ].join("; ");

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: 6000, windowsHide: true }
    );
    const parsed = JSON.parse(stdout.trim() || "{}") as {
      com?: boolean;
      running?: boolean;
      cnext?: string | null;
    };
    const comReady = Boolean(parsed.com);
    const running = Boolean(parsed.running);
    const cnextPath = typeof parsed.cnext === "string" && parsed.cnext.length > 0 ? parsed.cnext : null;
    const installed = comReady || running || Boolean(cnextPath);

    let message = "未在本机检测到 CATIA V5（注册表无 CATIA.Application）。安装 CATIA V5 后点击「重新检测」即可启用一键直连。";
    if (running && comReady) {
      message = "已检测到本机 CATIA V5 正在运行且 COM 接口就绪，可直接一键推送并在 CATIA 视口生成 3D 装配体！";
    } else if (comReady) {
      message = "已检测到本机已安装 CATIA V5（COM 就绪）。点击直连后将自动拉起 CATIA V5 并组装 3D 模具。";
    } else if (installed) {
      message = `检测到 CATIA 安装目录 (${cnextPath ?? "CNEXT"})，但未注册 COM（建议以管理员运行一次 CNEXT /regserver）。`;
    }

    return {
      platform: process.platform,
      installed,
      running,
      comReady,
      cnextPath,
      checkedAt,
      message,
    };
  } catch {
    return {
      platform: process.platform,
      installed: false,
      running: false,
      comReady: false,
      cnextPath: null,
      checkedAt,
      message: "本机 CATIA V5 状态检测超时或受限，您仍可导出 .CATScript / .catvbs 手动运行。",
    };
  }
}

function writeUtf16LeWithBom(filePath: string, content: string): void {
  const crlf = content.replace(/\r?\n/g, "\r\n");
  const bom = Buffer.from([0xff, 0xfe]);
  const body = Buffer.from(crlf, "utf16le");
  fs.writeFileSync(filePath, Buffer.concat([bom, body]));
}

/**
 * Exports both .catvbs (COM live bridge) and .CATScript (CATIA internal macro) into exports/catia/<sessionId>/,
 * and if local CATIA V5 COM is available on Windows, immediately runs cscript.exe to build & display the 3D assembly.
 */
export async function syncSessionToLocalCatia(
  session: WorkflowSession,
  req: CatiaSyncRequest
): Promise<CatiaSyncResult> {
  const safeSessionId = session.sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const exportDir =
    req.outputDir && req.outputDir.trim().length > 0
      ? path.resolve(req.outputDir.trim())
      : path.join(REPO_ROOT, "exports", "catia", safeSessionId);

  fs.mkdirSync(exportDir, { recursive: true });

  const suffix = req.scope === "all" ? "full8" : `stage_${req.maxNodeId ?? "node1"}`;
  const catvbsPath = path.join(exportDir, `MoldAssembly_${suffix}.catvbs`);
  const catScriptPath = path.join(exportDir, `MoldAssembly_${suffix}.CATScript`);

  const vbsGenerated = generateCatiaV5AssemblyScript(session, {
    scope: req.scope,
    maxNodeId: req.maxNodeId,
    stepFilePath: req.stepFilePath,
    outputDir: exportDir,
    standaloneVbs: true,
  });

  const catScriptGenerated = generateCatiaV5AssemblyScript(session, {
    scope: req.scope,
    maxNodeId: req.maxNodeId,
    stepFilePath: req.stepFilePath,
    outputDir: exportDir,
    standaloneVbs: false,
  });

  // UTF-16LE with BOM guarantees Chinese part names work safely in Windows cscript.exe on all locales
  writeUtf16LeWithBom(catvbsPath, vbsGenerated.script);
  fs.writeFileSync(catScriptPath, catScriptGenerated.script.replace(/\r?\n/g, "\r\n"), "utf8");

  const catiaStatus = await detectLocalCatiaStatus();

  if (!catiaStatus.comReady || process.platform !== "win32") {
    return {
      ok: true,
      executedInCatia: false,
      status: "CATIA_NOT_INSTALLED",
      scope: req.scope,
      catiaStatus,
      includedModules: vbsGenerated.includedModules,
      parameterSummary: vbsGenerated.parameterSummary,
      catvbsPath,
      catScriptPath,
      outputDir: exportDir,
      productPath: null,
      stdout: "",
      message:
        "本机暂未检测到已安装的 CATIA V5（已将完整 8 模块参数化脚本保存至本地目录并开放下载）。安装并打开 CATIA V5 后，再次点击即可一键直连自动组装 3D 模具！",
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      "cscript.exe",
      ["//Nologo", catvbsPath],
      { timeout: 45000, windowsHide: true }
    );
    const productPath = path.join(exportDir, `MoldAssembly_${safeSessionId}.CATProduct`);
    const outputText = [stdout, stderr].filter(Boolean).join("\n").trim();

    return {
      ok: true,
      executedInCatia: true,
      status: "EXECUTED_IN_CATIA",
      scope: req.scope,
      catiaStatus,
      includedModules: vbsGenerated.includedModules,
      parameterSummary: vbsGenerated.parameterSummary,
      catvbsPath,
      catScriptPath,
      outputDir: exportDir,
      productPath: fs.existsSync(productPath) ? productPath : null,
      stdout: outputText,
      message: `已直连本机 CATIA V5 并完成 ${vbsGenerated.includedModules.length} 个 3D 模具模块的装配与视角居中显示！`,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      executedInCatia: false,
      status: "CATIA_EXEC_ERROR",
      scope: req.scope,
      catiaStatus,
      includedModules: vbsGenerated.includedModules,
      parameterSummary: vbsGenerated.parameterSummary,
      catvbsPath,
      catScriptPath,
      outputDir: exportDir,
      productPath: null,
      stdout: "",
      error: errMsg,
      message:
        "连接本机 CATIA V5 COM 执行脚本时返回异常（请先确保 CATIA V5 已打开且无模态弹窗阻塞，或直接双击生成的 .catvbs 运行）。",
    };
  }
}
