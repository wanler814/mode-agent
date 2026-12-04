import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";
import type { NodeId, RiskLevel, WorkflowSession } from "@mold-agent/shared";
import { NODE_ORDER } from "@mold-agent/shared";
import {
  generateFreeCadMoldScript,
  type FreeCadAssemblyMode,
  type FreeCadReviewOverlay,
} from "./freecadMacroGenerator.js";
import { applyNodeOverrideAndRecalculate } from "../workflow/incrementalRecalc.js";
import { createChatMessage, recordSnapshot, runWorkflowFrom } from "../workflow/stateMachine.js";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../..");

export interface FreeCadStatusInfo {
  platform: string;
  installed: boolean;
  guiPath: string | null;
  cmdPath: string | null;
  pythonPath: string | null;
  addonInstalled: boolean;
  addonOnline: boolean;
  version: string | null;
  checkedAt: string;
  message: string;
}

export interface FreeCadSyncRequest {
  scope: "stage" | "all";
  maxNodeId?: NodeId;
  stepFilePath?: string;
  assemblyMode?: FreeCadAssemblyMode;
  exploded?: boolean;
  openInGui?: boolean;
  outputDir?: string;
  serverUrl?: string;
}

export interface FreeCadPullBackParams {
  partL?: number;
  partW?: number;
  partH?: number;
  wallT?: number;
  stockMargin?: number;
  sliderHeadW?: number;
  lifterQty?: number;
  sharedEjectMm?: number;
  coolDiaMm?: number;
  coolLoops?: number;
  gateCount?: number;
  reliefOffsetMm?: number;
  assemblyMode?: FreeCadAssemblyMode;
  openFactorOverride?: number;
  serverUrl?: string;
}

export interface FreeCadPullBackResult {
  ok: boolean;
  verdict: RiskLevel;
  verdictTitle: string;
  reasons: string[];
  changedFields: string[];
  violatedObjects: Record<string, "WARN" | "BLOCK">;
  reviewOverlay: FreeCadReviewOverlay;
  updatedScript: string;
  sessionUpdatedAt: string;
}

export interface FreeCadSyncResult {
  ok: boolean;
  builtModel: boolean;
  launchedGui: boolean;
  status: "BUILT_AND_OPENED" | "BUILT_ONLY" | "FREECAD_NOT_INSTALLED" | "FREECAD_EXEC_ERROR";
  scope: "stage" | "all";
  assemblyMode: FreeCadAssemblyMode;
  exploded: boolean;
  freecadStatus: FreeCadStatusInfo;
  includedModules: string[];
  parameterSummary: Record<string, string | number>;
  macroPath: string;
  guiLoaderPath: string;
  fcstdPath: string | null;
  publicFcstdPath: string | null;
  fcstdSizeKb: number | null;
  stepPath: string | null;
  stepSizeKb: number | null;
  outputDir: string;
  stdout: string;
  error?: string;
  message: string;
}

function findFirstExisting(candidates: string[]): string | null {
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Probes local host for FreeCAD installation (Windows Program Files / LocalAppData, macOS, Linux).
 * Pure filesystem scan -> completes in <5ms with zero shell overhead.
 */
export function detectLocalFreeCadStatus(): FreeCadStatusInfo {
  const checkedAt = new Date().toISOString();
  let guiPath: string | null = null;
  let cmdPath: string | null = null;
  let pythonPath: string | null = null;
  let version: string | null = null;

  if (process.platform === "win32") {
    const searchRoots = [
      "C:\\Program Files",
      "D:\\Program Files",
      "E:\\Program Files",
      "C:\\",
      "D:\\",
      "E:\\",
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs") : "",
    ].filter(Boolean);

    const dirs: Array<{ full: string; name: string }> = [];
    for (const root of searchRoots) {
      try {
        if (!fs.existsSync(root)) continue;
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory() && /^freecad/i.test(entry.name)) {
            dirs.push({ full: path.join(root, entry.name), name: entry.name });
          }
        }
      } catch {
        // ignore unreadable root
      }
    }

    // Prefer newest version (e.g., FreeCAD 1.1 > FreeCAD 1.0 > FreeCAD 0.21)
    dirs.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));

    for (const d of dirs) {
      const binDir = path.join(d.full, "bin");
      const gui = findFirstExisting([
        path.join(binDir, "freecad.exe"),
        path.join(binDir, "FreeCAD.exe"),
      ]);
      const cmd = findFirstExisting([
        path.join(binDir, "freecadcmd.exe"),
        path.join(binDir, "FreeCADCmd.exe"),
      ]);
      const py = findFirstExisting([path.join(binDir, "python.exe")]);
      if (gui || cmd || py) {
        guiPath = gui;
        cmdPath = cmd;
        pythonPath = py;
        version = d.name;
        break;
      }
    }
  } else {
    guiPath = findFirstExisting([
      "/Applications/FreeCAD.app/Contents/MacOS/FreeCAD",
      "/usr/bin/freecad",
      "/usr/local/bin/freecad",
    ]);
    cmdPath = findFirstExisting([
      "/Applications/FreeCAD.app/Contents/MacOS/FreeCADCmd",
      "/usr/bin/freecadcmd",
      "/usr/local/bin/freecadcmd",
    ]);
    if (guiPath || cmdPath) version = "FreeCAD";
  }

  const installed = Boolean(pythonPath || cmdPath || guiPath);
  const label = version ?? "FreeCAD";

  // Check whether MoldAgentBridge addon is installed and actively pulsing heartbeat from a running FreeCAD 1.1 window
  let addonInstalled = false;
  let addonOnline = false;
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? "";
    const addonInit = appData
      ? path.join(appData, "FreeCAD", "v1-1", "Mod", "MoldAgentBridge", "InitGui.py")
      : "";
    addonInstalled = Boolean(addonInit && fs.existsSync(addonInit));
    const hbFile = "C:\\Users\\Public\\MoldAgent_FreeCAD\\addon_heartbeat.json";
    if (fs.existsSync(hbFile)) {
      try {
        const hb = JSON.parse(fs.readFileSync(hbFile, "utf8")) as { alive?: boolean; ts?: number };
        if (hb.alive && typeof hb.ts === "number" && Date.now() / 1000 - hb.ts < 12) {
          addonOnline = true;
        }
      } catch {
        // ignore stale heartbeat
      }
    }
  }

  let message =
    "本机暂未检测到 FreeCAD（仍可下载 .FCMacro 宏脚本手动运行）；安装 FreeCAD 后点击「重新检测」即可开启本机直连。";
  if (installed && addonOnline) {
    message = `已实时连接运行中的 ${label}（MoldAgentBridge 插件在线）！点击下方按钮 1 秒内就地刷新彩色 3D 模具、参数总控表与 3D 尺寸标注，无需重复开窗口。`;
  } else if (installed && addonInstalled) {
    message = `已检测到本机 ${label} 且已安装 MoldAgentBridge 插件（如当前开着旧窗口请重启一次 FreeCAD 激活工具栏），点击即可自动拉起并渲染彩色参数化 3D 总成！`;
  } else if (installed) {
    message = `已检测到本机 ${label}（${pythonPath || cmdPath ? "B-Rep 实体建模内核就绪" : "仅桌面端"}），可直接生成 .FCStd + 无乱码 .STEP！`;
  }

  return {
    platform: process.platform,
    installed,
    guiPath,
    cmdPath,
    pythonPath,
    addonInstalled,
    addonOnline,
    version,
    checkedAt,
    message,
  };
}

/**
 * Generates .FCMacro + GUI loader script, compiles real B-Rep .FCStd + .STEP via freecadcmd.exe,
 * and optionally launches desktop freecad.exe with 8-module color coding, semi-transparency & ViewFit.
 */
export async function syncSessionToLocalFreeCad(
  session: WorkflowSession,
  req: FreeCadSyncRequest
): Promise<FreeCadSyncResult> {
  const safeSessionId = session.sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const exportDir =
    req.outputDir && req.outputDir.trim().length > 0
      ? path.resolve(req.outputDir.trim())
      : path.join(REPO_ROOT, "exports", "freecad", safeSessionId);

  fs.mkdirSync(exportDir, { recursive: true });

  const assemblyMode: FreeCadAssemblyMode =
    req.assemblyMode ?? (req.exploded === false ? "closed" : "open_showcase");

  const suffix =
    (assemblyMode === "part_only"
      ? "cowl_part"
      : req.scope === "all"
        ? "full_assembly"
        : `stage_${req.maxNodeId ?? "node1"}`) +
    (assemblyMode === "open_showcase" ? "_open" : assemblyMode === "closed" ? "_closed" : "");
  const macroPath = path.join(exportDir, `CowlGrille_${suffix}.FCMacro`);
  const guiLoaderPath = "";
  const fcstdTarget = path.join(exportDir, `CowlGrille_${suffix}.FCStd`);
  const stepTarget = path.join(exportDir, `CowlGrille_${suffix}.step`);

  const generated = generateFreeCadMoldScript(session, {
    scope: req.scope,
    maxNodeId: req.maxNodeId,
    stepFilePath: req.stepFilePath,
    assemblyMode,
    exploded: assemblyMode === "open_showcase",
    fcstdOutPath: fcstdTarget,
    stepOutPath: stepTarget,
    serverUrl: req.serverUrl,
  });

  fs.writeFileSync(macroPath, generated.script, "utf8");

  const freecadStatus = detectLocalFreeCadStatus();
  const runnerPath = freecadStatus.pythonPath ?? freecadStatus.cmdPath;

  if (!runnerPath) {
    return {
      ok: true,
      builtModel: false,
      launchedGui: false,
      status: "FREECAD_NOT_INSTALLED",
      scope: req.scope,
      assemblyMode,
      exploded: assemblyMode === "open_showcase",
      freecadStatus,
      includedModules: generated.includedModules,
      parameterSummary: generated.parameterSummary,
      macroPath,
      guiLoaderPath,
      fcstdPath: null,
      publicFcstdPath: null,
      fcstdSizeKb: null,
      stepPath: null,
      stepSizeKb: null,
      outputDir: exportDir,
      stdout: "",
      message:
        "本机暂未检测到 FreeCAD 命令行内核（已将完整 .FCMacro 保存至本地并开放下载）。安装 FreeCAD 后即可一键生成真 .FCStd 与 .STEP！",
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(runnerPath, [macroPath], {
      timeout: 60000,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    });

    const outputText = [stdout, stderr].filter(Boolean).join("\n").trim();
    const hasFcstd = fs.existsSync(fcstdTarget);
    const hasStep = fs.existsSync(stepTarget);
    const fcstdSizeKb = hasFcstd ? Math.round((fs.statSync(fcstdTarget).size / 1024) * 10) / 10 : null;
    const stepSizeKb = hasStep ? Math.round((fs.statSync(stepTarget).size / 1024) * 10) / 10 : null;

    if (!hasFcstd) {
      return {
        ok: false,
        builtModel: false,
        launchedGui: false,
        status: "FREECAD_EXEC_ERROR",
        scope: req.scope,
        assemblyMode,
        exploded: assemblyMode === "open_showcase",
        freecadStatus,
        includedModules: generated.includedModules,
        parameterSummary: generated.parameterSummary,
        macroPath,
        guiLoaderPath,
        fcstdPath: null,
        publicFcstdPath: null,
        fcstdSizeKb: null,
        stepPath: hasStep ? stepTarget : null,
        stepSizeKb,
        outputDir: exportDir,
        stdout: outputText,
        error: "FreeCAD 内核执行结束但未产出 .FCStd 文件，请检查下方控制台日志。",
        message: "FreeCAD 内核执行未生成预期文件，请检查日志详情。",
      };
    }

    let launchedGui = false;
    let liveSyncedInPlace = false;
    let publicFcstdPath: string | null = null;
    let publicStepPath: string | null = null;
    const asciiDir = "C:\\Users\\Public\\MoldAgent_FreeCAD";
    if (process.platform === "win32") {
      try {
        fs.mkdirSync(asciiDir, { recursive: true });
        publicFcstdPath = path.join(asciiDir, `CowlGrille_${safeSessionId}_${suffix}.FCStd`);
        fs.copyFileSync(fcstdTarget, publicFcstdPath);
        if (hasStep) {
          publicStepPath = path.join(asciiDir, `CowlGrille_${safeSessionId}_${suffix}.step`);
          fs.copyFileSync(stepTarget, publicStepPath);
        }
      } catch {
        publicFcstdPath = fcstdTarget;
        publicStepPath = hasStep ? stepTarget : null;
      }
    }

    const preferredOpenTarget = publicStepPath ?? (hasStep ? stepTarget : publicFcstdPath ?? fcstdTarget);

    if (req.openInGui !== false && freecadStatus.guiPath) {
      if (process.platform === "win32" && freecadStatus.addonInstalled) {
        // Generate pure GUI-optimized builder script (no redundant file export) for instant MoldAgentBridge execution
        const liveScriptPath = path.join(asciiDir, "live_build.py");
        const guiGen = generateFreeCadMoldScript(session, {
          scope: req.scope,
          maxNodeId: req.maxNodeId,
          stepFilePath: req.stepFilePath,
          assemblyMode,
          exploded: assemblyMode === "open_showcase",
          serverUrl: req.serverUrl,
        });
        fs.writeFileSync(liveScriptPath, guiGen.script, "utf8");

        const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const reqPath = path.join(asciiDir, "live_sync_request.json");
        const ackPath = path.join(asciiDir, "live_sync_ack.json");
        fs.writeFileSync(
          reqPath,
          JSON.stringify(
            {
              requestId,
              builderScriptPath: liveScriptPath,
              assemblyMode,
              sessionId: session.sessionId,
              ts: Date.now() / 1000,
            },
            null,
            2
          ),
          "utf8"
        );

        if (freecadStatus.addonOnline) {
          // Wait up to 3s for the live FreeCAD window to acknowledge in-place rebuild
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 250));
            if (fs.existsSync(ackPath)) {
              try {
                const ack = JSON.parse(fs.readFileSync(ackPath, "utf8")) as {
                  requestId?: string;
                  status?: string;
                };
                if (ack.requestId === requestId && ack.status === "OK") {
                  liveSyncedInPlace = true;
                  break;
                }
              } catch {
                // keep waiting
              }
            }
          }
          launchedGui = true;
        } else {
          // Launch FreeCAD 1.1 fresh; MoldAgentBridge addon will immediately detect live_sync_request.json on boot!
          const guiEsc = freecadStatus.guiPath.replace(/'/g, "''");
          const psCmd = `Start-Process -FilePath '${guiEsc}' -WindowStyle Normal`;
          const child = spawn(
            "powershell.exe",
            ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psCmd],
            {
              detached: true,
              stdio: "ignore",
              windowsHide: true,
            }
          );
          child.unref();
          launchedGui = true;
        }
      } else if (process.platform === "win32") {
        const guiEsc = freecadStatus.guiPath.replace(/'/g, "''");
        const fileEsc = preferredOpenTarget.replace(/'/g, "''");
        const psCmd = `Start-Process -FilePath '${guiEsc}' -ArgumentList '${fileEsc}' -WindowStyle Normal`;
        const child = spawn(
          "powershell.exe",
          ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psCmd],
          {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          }
        );
        child.unref();
        launchedGui = true;
      } else {
        const child = spawn(freecadStatus.guiPath, [preferredOpenTarget], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        launchedGui = true;
      }
    }

    const modeLabel =
      assemblyMode === "part_only"
        ? "汽车前窗盖完整部件单件"
        : assemblyMode === "closed"
          ? "完全紧闭合模总成"
          : "开模透视展示总成";

    return {
      ok: true,
      builtModel: true,
      launchedGui,
      status: launchedGui ? "BUILT_AND_OPENED" : "BUILT_ONLY",
      scope: req.scope,
      assemblyMode,
      exploded: assemblyMode === "open_showcase",
      freecadStatus,
      includedModules: generated.includedModules,
      parameterSummary: generated.parameterSummary,
      macroPath,
      guiLoaderPath,
      fcstdPath: fcstdTarget,
      publicFcstdPath: preferredOpenTarget,
      fcstdSizeKb,
      stepPath: hasStep ? stepTarget : null,
      stepSizeKb,
      outputDir: exportDir,
      stdout: outputText,
      message: liveSyncedInPlace
        ? `已通过 MoldAgentBridge 插件在您当前 FreeCAD 1.1 窗口就地实时刷新「${modeLabel}」（全中文零乱码 + 8模块彩色半透明 + 参数总控表 + 3D尺寸标注）！`
        : launchedGui
          ? `已构建「${modeLabel}」（无乱码 .STEP ${stepSizeKb ?? 0}KB / .FCStd ${fcstdSizeKb}KB）并已发送至本机 FreeCAD 1.1（插件将在窗口启动后自动加载全彩色 3D 总成与顶栏工具条）！`
          : `已通过本机 ${freecadStatus.version ?? "FreeCAD"} 后台编译「${modeLabel}」（无乱码 .STEP ${stepSizeKb ?? 0}KB / .FCStd ${fcstdSizeKb}KB），可直接下载！`,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      builtModel: false,
      launchedGui: false,
      status: "FREECAD_EXEC_ERROR",
      scope: req.scope,
      assemblyMode,
      exploded: assemblyMode === "open_showcase",
      freecadStatus,
      includedModules: generated.includedModules,
      parameterSummary: generated.parameterSummary,
      macroPath,
      guiLoaderPath,
      fcstdPath: null,
      publicFcstdPath: null,
      fcstdSizeKb: null,
      stepPath: null,
      stepSizeKb: null,
      outputDir: exportDir,
      stdout: "",
      error: errMsg,
      message: "调用本机 FreeCAD 内核编译模型时发生异常，您仍可下载 .FCMacro 在 FreeCAD 中手动运行。",
    };
  }
}

const NODE_TO_FREECAD_OBJECTS: Record<NodeId, string[]> = {
  node1: ["Part_01_CowlGrille", "Mold_02A_CavityInsert", "Mold_02B_CoreInsert"],
  node2: ["Mold_04_LeftSlider", "Mold_04_RightSlider", "Mold_04_DoghouseLifters"],
  node3: ["Mold_05_EjectionSystem"],
  node4: ["Mold_06A_UpperCooling", "Mold_06B_LowerCooling"],
  node5: ["Mold_07_HotRunnerGating"],
  node6: ["Mold_08_ReliefAndPeripherals"],
};

/**
 * Bidirectional FreeCAD -> MoldAgent Studio Review Loop:
 * Applies parameter edits pushed from FreeCAD's "00_零件参数总控表", re-runs the deterministic
 * engineering workflow from the earliest affected node, produces PASS/WARN/BLOCK verdict + per-part
 * 3D alert colors, records a live audit entry so the Web UI auto-refreshes, and returns the updated
 * FreeCAD builder script with embedded 3D alert highlights!
 */
export function applyFreeCadPullBackAndReview(
  session: WorkflowSession,
  params: FreeCadPullBackParams
): FreeCadPullBackResult {
  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const changedFields: string[] = [];
  let earliestNodeIdx = 5;
  const markNode = (nid: NodeId) => {
    const idx = NODE_ORDER.indexOf(nid);
    if (idx >= 0 && idx < earliestNodeIdx) earliestNodeIdx = idx;
  };

  // 1. Part dimensions & wall thickness (Node 1)
  const curPartL = n1?.cavityScaling.cavityLengthMm ?? session.partSpec.dimensionsMm?.length ?? 1460;
  const curPartW = n1?.cavityScaling.cavityWidthMm ?? session.partSpec.dimensionsMm?.width ?? 260;
  const curPartH = n1?.cavityScaling.cavityHeightMm ?? session.partSpec.dimensionsMm?.height ?? 85;
  const shrinkFlow = 1 + (n1?.cavityScaling.flowShrinkagePct ?? 0.9) / 100;
  const shrinkCross = 1 + (n1?.cavityScaling.transverseShrinkagePct ?? 1.15) / 100;

  if (typeof params.partL === "number" && Number.isFinite(params.partL) && Math.abs(params.partL - curPartL) >= 1) {
    session.partSpec.dimensionsMm = {
      ...(session.partSpec.dimensionsMm ?? {}),
      length: Math.round((params.partL / shrinkFlow) * 10) / 10,
    };
    changedFields.push(`前窗盖型腔长 ${curPartL.toFixed(0)} → ${params.partL.toFixed(0)}mm`);
    markNode("node1");
  }
  if (typeof params.partW === "number" && Number.isFinite(params.partW) && Math.abs(params.partW - curPartW) >= 1) {
    session.partSpec.dimensionsMm = {
      ...(session.partSpec.dimensionsMm ?? {}),
      width: Math.round((params.partW / shrinkCross) * 10) / 10,
    };
    changedFields.push(`前窗盖型腔宽 ${curPartW.toFixed(0)} → ${params.partW.toFixed(0)}mm`);
    markNode("node1");
  }
  if (typeof params.partH === "number" && Number.isFinite(params.partH) && Math.abs(params.partH - curPartH) >= 1) {
    session.partSpec.dimensionsMm = {
      ...(session.partSpec.dimensionsMm ?? {}),
      height: Math.round((params.partH / shrinkCross) * 10) / 10,
    };
    changedFields.push(`前窗盖型腔高 ${curPartH.toFixed(0)} → ${params.partH.toFixed(0)}mm`);
    markNode("node1");
  }

  const curWall = n1?.nominalWallMm ?? session.partSpec.nominalWallMm ?? 2.5;
  if (typeof params.wallT === "number" && Number.isFinite(params.wallT) && Math.abs(params.wallT - curWall) >= 0.05) {
    session.partSpec.nominalWallMm = params.wallT;
    session.partSpec.minWallMm = Math.min(session.partSpec.minWallMm ?? params.wallT, params.wallT);
    session.partSpec.maxWallMm = Math.max(session.partSpec.maxWallMm ?? params.wallT, params.wallT);
    changedFields.push(`公称壁厚 ${curWall} → ${params.wallT}mm`);
    markNode("node1");
  }

  const curMargin = n1?.formingParting.coreCavityBlockMm.stockMarginMm ?? 50;
  if (
    typeof params.stockMargin === "number" &&
    Number.isFinite(params.stockMargin) &&
    Math.abs(params.stockMargin - curMargin) >= 1
  ) {
    session.nodeOverrides.node1 = {
      ...(session.nodeOverrides.node1 ?? {}),
      stockMarginMm: params.stockMargin,
    };
    changedFields.push(`料块单边余量 +${curMargin} → +${params.stockMargin}mm`);
    markNode("node1");
  }

  // 2. Core-Pull (Node 2)
  const sliderMech = n2?.mechanisms.find((m) => m.mechanismType === "SLIDER");
  const curSliderW = sliderMech?.headWidthMm ?? 86;
  if (
    typeof params.sliderHeadW === "number" &&
    Number.isFinite(params.sliderHeadW) &&
    Math.abs(params.sliderHeadW - curSliderW) >= 1
  ) {
    session.nodeOverrides.node2 = {
      ...(session.nodeOverrides.node2 ?? {}),
      sliderHeadWidthMm: params.sliderHeadW,
    };
    changedFields.push(`滑块头部宽 ${curSliderW} → ${params.sliderHeadW}mm`);
    markNode("node2");
  }

  const lifterMech = n2?.mechanisms.find((m) => m.mechanismType === "LIFTER");
  const curLifterQty = lifterMech?.quantity ?? 16;
  if (
    typeof params.lifterQty === "number" &&
    Number.isFinite(params.lifterQty) &&
    Math.round(params.lifterQty) !== curLifterQty
  ) {
    const nextQty = Math.max(0, Math.min(24, Math.round(params.lifterQty)));
    const features = session.partSpec.undercuts ?? [];
    const lifterFeat = features.find(
      (f) => f.location === "doghouse" || f.location === "inner" || f.name.includes("狗窝")
    );
    if (lifterFeat) {
      lifterFeat.quantity = nextQty;
    }
    changedFields.push(`狗窝斜顶数 ${curLifterQty} → ${nextQty} 组`);
    markNode("node2");
  }

  // 3. Ejection (Node 3)
  const curEject = n3?.sharedEjectionStrokeMm ?? 130;
  if (
    typeof params.sharedEjectMm === "number" &&
    Number.isFinite(params.sharedEjectMm) &&
    Math.abs(params.sharedEjectMm - curEject) >= 1
  ) {
    session.nodeOverrides.node3 = {
      ...(session.nodeOverrides.node3 ?? {}),
      sharedEjectionStrokeMm: params.sharedEjectMm,
    };
    changedFields.push(`全模共用顶距 ${curEject} → ${params.sharedEjectMm}mm`);
    markNode("node3");
  }

  // 4. Cooling (Node 4)
  const curCoolDia = n4?.cooling.channelDiameterMm ?? 15;
  if (
    typeof params.coolDiaMm === "number" &&
    Number.isFinite(params.coolDiaMm) &&
    Math.abs(params.coolDiaMm - curCoolDia) >= 0.4
  ) {
    session.nodeOverrides.node4 = {
      ...(session.nodeOverrides.node4 ?? {}),
      channelDiameterMm: params.coolDiaMm,
    };
    changedFields.push(`冷却水路孔径 Ø${curCoolDia} → Ø${params.coolDiaMm}mm`);
    markNode("node4");
  }

  // 5. Gating (Node 5) - gate count / cavity
  const curGates = n5?.minGateCount ?? 5;
  if (
    typeof params.gateCount === "number" &&
    Number.isFinite(params.gateCount) &&
    Math.round(params.gateCount) !== curGates
  ) {
    changedFields.push(`浇口/热嘴数 ${curGates} → ${Math.round(params.gateCount)} 嘴`);
    markNode("node5");
  }

  // 6. Venting & Relief (Node 6)
  const curRelief = n6?.partingRelief.offsetFromPartMm ?? 55;
  if (
    typeof params.reliefOffsetMm === "number" &&
    Number.isFinite(params.reliefOffsetMm) &&
    Math.abs(params.reliefOffsetMm - curRelief) >= 1
  ) {
    session.nodeOverrides.node6 = {
      ...(session.nodeOverrides.node6 ?? {}),
      partingReliefOffsetMm: params.reliefOffsetMm,
    };
    changedFields.push(`分型面避空距 ${curRelief} → ${params.reliefOffsetMm}mm`);
    markNode("node6");
  }

  const startNode: NodeId = changedFields.length > 0 ? NODE_ORDER[earliestNodeIdx] : "node1";

  // Run full deterministic review from earliest affected node across all executed stages
  if (changedFields.length === 1 && startNode !== "node1") {
    // Use incremental recalc path when single downstream node edited for clean upstream lock
    const patchMap: Record<string, unknown> = {};
    if (startNode === "node3" && params.sharedEjectMm !== undefined) {
      patchMap.sharedEjectionStrokeMm = params.sharedEjectMm;
    } else if (startNode === "node4" && params.coolDiaMm !== undefined) {
      patchMap.channelDiameterMm = params.coolDiaMm;
    } else if (startNode === "node6" && params.reliefOffsetMm !== undefined) {
      patchMap.partingReliefOffsetMm = params.reliefOffsetMm;
    } else if (startNode === "node2" && params.sliderHeadW !== undefined) {
      patchMap.sliderHeadWidthMm = params.sliderHeadW;
    }
    if (Object.keys(patchMap).length > 0) {
      applyNodeOverrideAndRecalculate(session, startNode, patchMap);
    } else {
      runWorkflowFrom(session, startNode);
    }
  } else {
    runWorkflowFrom(session, startNode);
  }

  // Evaluate overall verdict & exact 3D component alerts across all nodes
  const objectAlerts: Record<string, "WARN" | "BLOCK"> = {};
  const blockReasons: string[] = [];
  const warnReasons: string[] = [];

  for (const nid of NODE_ORDER) {
    const st = session.nodes[nid];
    const blocks = st.risks.filter((r) => r.severity === "BLOCK");
    const warns = st.risks.filter((r) => r.severity === "WARN");
    const traceWarns = st.formulaTraces.filter((f) => f.status === "WARN");
    const traceFails = st.formulaTraces.filter((f) => f.status === "BLOCK");

    if (st.status === "BLOCKED" || st.status === "AWAITING_APPROVAL" || blocks.length > 0 || traceFails.length > 0) {
      for (const objName of NODE_TO_FREECAD_OBJECTS[nid]) {
        objectAlerts[objName] = "BLOCK";
      }
      for (const r of blocks) blockReasons.push(`[${st.title}] ${r.title}：${r.recommendedAction}`);
      if (blocks.length === 0) {
        for (const t of traceFails) {
          blockReasons.push(`[${st.title}] ${t.label}：当前 ${t.computedValue}（规范：${t.threshold}）`);
        }
      }
    } else if (warns.length > 0 || traceWarns.length > 0) {
      for (const objName of NODE_TO_FREECAD_OBJECTS[nid]) {
        if (!objectAlerts[objName]) objectAlerts[objName] = "WARN";
      }
      for (const r of warns) warnReasons.push(`[${st.title}] ${r.title} — ${r.recommendedAction}`);
      if (warns.length === 0) {
        for (const t of traceWarns) {
          warnReasons.push(`[${st.title}] ${t.label}：当前 ${t.computedValue}（规范：${t.threshold}）`);
        }
      }
    }
  }

  let verdict: RiskLevel = "PASS";
  let verdictTitle = "✅ FreeCAD 回传改参审查通过（全流程确定性红线合规）";
  let reasons: string[] = ["全部 6 大系统几何、斜度、顶距、避让与钢材校验均合规通过，可直接采用。"];

  if (blockReasons.length > 0) {
    verdict = "BLOCK";
    verdictTitle = `❌ FreeCAD 改参触发 ${blockReasons.length} 项红线阻断（已在 3D 视口标红告警）`;
    reasons = blockReasons.slice(0, 4);
  } else if (warnReasons.length > 0) {
    verdict = "WARN";
    verdictTitle = `⚠️ FreeCAD 改参基本可用，但有 ${warnReasons.length} 项工程警示（已标黄提示）`;
    reasons = warnReasons.slice(0, 4);
  }

  const nowIso = new Date().toISOString();
  session.updatedAt = nowIso;
  session.lastRecalcDiff = {
    triggeredNodeId: startNode,
    triggeredAt: nowIso,
    verdict,
    verdictTitle,
    verdictReasons: reasons,
    summary: verdictTitle,
    preservedNodes: NODE_ORDER.slice(0, earliestNodeIdx),
    recalculatedNodes: NODE_ORDER.slice(earliestNodeIdx),
    changes: changedFields.map((line) => ({
      nodeId: startNode,
      fieldLabel: "FreeCAD 双向回传改参",
      before: "网页原值",
      after: line,
    })),
  };

  recordSnapshot(session, `FreeCAD 双向改参 (${changedFields[0] ?? "参数复核"})`, startNode);
  const chatLines = [
    `**${verdictTitle}**`,
    ...(changedFields.length > 0
      ? changedFields.map((f) => `• **FreeCAD 参数表改动**：${f}`)
      : ["• 已从 FreeCAD 同步当前参数表并完成全量工程复核。"]),
    "",
    ...reasons.map((r) => `📌 **审查依据**：${r}`),
  ].join("\n");
  session.messages.push(
    createChatMessage(
      "system",
      chatLines,
      verdict === "PASS" ? "FreeCAD 回传 · 通过" : verdict === "WARN" ? "FreeCAD 回传 · 警示" : "FreeCAD 回传 · 阻断",
      verdict
    )
  );

  const reviewOverlay: FreeCadReviewOverlay = {
    verdict,
    verdictTitle,
    reasons,
    objectAlerts,
  };

  const generated = generateFreeCadMoldScript(session, {
    scope: "all",
    assemblyMode: params.assemblyMode ?? "open_showcase",
    serverUrl: params.serverUrl,
    reviewOverlay,
  });

  return {
    ok: true,
    verdict,
    verdictTitle,
    reasons,
    changedFields,
    violatedObjects: objectAlerts,
    reviewOverlay,
    updatedScript: generated.script,
    sessionUpdatedAt: nowIso,
  };
}

function crc32Buf(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Builds a distributable cross-platform MoldAgentBridge-FreeCAD-Addon.zip in memory (zero extra deps)
 * containing package.xml, InitGui.py, mold_bridge_core.py, MoldAgent_StartBridge.FCMacro, README.md,
 * and Windows/macOS/Linux one-click installer scripts.
 */
export function buildFreeCadAddonZipBuffer(): Buffer {
  const addonDir = path.join(REPO_ROOT, "freecad-addon", "MoldAgentBridge");
  const entries: Array<{ name: string; data: Buffer }> = [];

  if (fs.existsSync(addonDir)) {
    for (const file of fs.readdirSync(addonDir)) {
      const full = path.join(addonDir, file);
      if (fs.statSync(full).isFile()) {
        entries.push({ name: `MoldAgentBridge/${file}`, data: fs.readFileSync(full) });
      }
    }
  }

  for (const scriptName of ["install-freecad-addon.ps1", "install-freecad-addon.sh"]) {
    const p = path.join(REPO_ROOT, "scripts", scriptName);
    if (fs.existsSync(p)) {
      entries.push({ name: scriptName, data: fs.readFileSync(p) });
    }
  }

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const rawBuf = entry.data;
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32Buf(rawBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0x0800, 6);
    localHdr.writeUInt16LE(8, 8);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHdr, nameBuf, compBuf);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0x0800, 8);
    centralHdr.writeUInt16LE(8, 10);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compBuf.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt32LE(offset, 42);
    centralParts.push(centralHdr, nameBuf);

    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}
