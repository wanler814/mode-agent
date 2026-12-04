import type {
  CadPluginTarget,
  LearnedCaseItem,
  LearnedPolicyPatch,
  MultiAgentEvolutionState,
  NodeId,
  PresetCase,
  ReasoningStep,
  RecalcDiff,
  RefinementIteration,
  StateTransitionEdge,
  WorkflowSession,
} from "@mold-agent/shared";

const API_BASE = "/api";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export interface HealthResponse {
  status: string;
  service: string;
  llmMode: "live_llm" | "local_fallback";
  timestamp: string;
}

export interface SessionSummaryItem {
  sessionId: string;
  title: string;
  updatedAt: string;
  cadPlugin: string;
  overallStage: string;
}

export interface LlmPublicStatus {
  mode: "live_llm" | "local_fallback";
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  maskedKey: string | null;
  source: "web_ui" | "env" | "none";
}

export interface LlmTestResult {
  ok: boolean;
  latencyMs: number;
  modelReply?: string;
  error?: string;
}

export interface DistilledExperienceDraft {
  title: string;
  keywords: string[];
  nodeId: NodeId;
  scenarioType: LearnedCaseItem["scenarioType"];
  engineeringJudgment: string;
  policyPatch?: LearnedPolicyPatch;
  distilledBy: "live_llm" | "rule_distiller";
  sourceSummary: string;
}

export interface CatiaStatusInfo {
  platform: string;
  installed: boolean;
  running: boolean;
  comReady: boolean;
  cnextPath: string | null;
  checkedAt: string;
  message: string;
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

export interface FreeCadStatusInfo {
  platform: string;
  installed: boolean;
  guiPath: string | null;
  cmdPath: string | null;
  pythonPath?: string | null;
  addonInstalled?: boolean;
  addonOnline?: boolean;
  version: string | null;
  checkedAt: string;
  message: string;
}

export type FreeCadAssemblyMode = "open_showcase" | "closed" | "part_only";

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

export const api = {
  health: () => requestJson<HealthResponse>("/health"),
  getLlmConfig: () => requestJson<{ config: LlmPublicStatus }>("/llm-config"),
  saveLlmConfig: (body: {
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    clear?: boolean;
  }) =>
    requestJson<{ config: LlmPublicStatus }>("/llm-config", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  testLlmConfig: (body: { apiKey?: string; baseUrl?: string; model?: string }) =>
    requestJson<LlmTestResult>("/llm-config/test", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  presets: () => requestJson<{ presets: PresetCase[] }>("/presets"),
  listSessions: () => requestJson<{ sessions: SessionSummaryItem[] }>("/sessions"),
  getSession: (id: string) => requestJson<{ session: WorkflowSession }>(`/sessions/${id}`),
  getSessionMeta: (id: string) =>
    requestJson<{
      sessionId: string;
      updatedAt: string;
      messageCount: number;
      verdict: "PASS" | "WARN" | "BLOCK" | null;
    }>(`/sessions/${id}/meta`),
  createSession: (body: {
    presetId?: string;
    title?: string;
    cadPlugin?: CadPluginTarget;
    deferRun?: boolean;
    executionMode?: "step" | "auto";
  }) =>
    requestJson<{ session: WorkflowSession }>("/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listLearnedCases: () =>
    requestJson<{ cases: LearnedCaseItem[]; customMaterials: Record<string, unknown> }>(
      "/learned-cases"
    ),
  saveLearnedCase: (body: {
    title: string;
    keywords: string[];
    nodeId: NodeId;
    scenarioType: LearnedCaseItem["scenarioType"];
    engineeringJudgment: string;
    approver?: string;
    sessionId?: string;
    graduated?: boolean;
    policyPatch?: LearnedPolicyPatch;
    calibratedMaterial?: LearnedCaseItem["calibratedMaterial"];
  }) =>
    requestJson<{ item: LearnedCaseItem; cases: LearnedCaseItem[]; customMaterials: Record<string, unknown> }>(
      "/learned-cases",
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    ),
  distillExperience: (body: {
    sourceType: "session" | "document";
    sessionId?: string;
    rawText?: string;
  }) =>
    requestJson<{ draft: DistilledExperienceDraft }>("/learned-cases/distill", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  exportSftUrl: () => `${API_BASE}/learned-cases/export-sft`,
  streamWorkflow: async (
    sessionId: string,
    body: {
      action: "run" | "advance" | "run_remaining" | "message" | "fill_missing" | "approve";
      executionMode?: "step" | "auto";
      startNodeId?: NodeId;
      content?: string;
      fields?: Record<string, unknown>;
      approval?: {
        nodeId: NodeId;
        decision: "APPROVE_WITH_NOTE" | "MODIFY_AND_RERUN";
        approver?: string;
        note: string;
        patch?: Record<string, unknown>;
        saveToKb?: boolean;
      };
    },
    onEvent: (ev: {
      type: "node_start" | "trace" | "transition" | "session_update" | "done" | "error";
      nodeId?: NodeId;
      status?: string;
      step?: ReasoningStep;
      edge?: StateTransitionEdge;
      session?: WorkflowSession;
      guardTriggered?: string;
      error?: string;
    }) => void
  ): Promise<WorkflowSession | null> => {
    const res = await fetch(`${API_BASE}/sessions/${sessionId}/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || `流式执行请求失败 (HTTP ${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let finalSession: WorkflowSession | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const chunk of parts) {
        const line = chunk.trim();
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;
        const ev = JSON.parse(jsonStr);
        if (ev.type === "error") {
          throw new Error(ev.error || "状态机流式执行异常");
        }
        if (ev.session) {
          finalSession = ev.session as WorkflowSession;
        }
        onEvent(ev);
      }
    }

    return finalSession;
  },
  patchNodeOverride: (sessionId: string, nodeId: NodeId, patch: Record<string, unknown>) =>
    requestJson<{ session: WorkflowSession; diff: RecalcDiff | null }>(
      `/sessions/${sessionId}/nodes/${nodeId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ patch }),
      }
    ),
  rollbackSnapshot: (sessionId: string, snapshotId: string) =>
    requestJson<{ session: WorkflowSession }>(`/sessions/${sessionId}/rollback`, {
      method: "POST",
      body: JSON.stringify({ snapshotId }),
    }),
  overrideRule: (
    sessionId: string,
    body: {
      nodeId: NodeId;
      ruleCode?: string;
      ruleTitle?: string;
      rationale: string;
      approver?: string;
      saveToKb?: boolean;
    }
  ) =>
    requestJson<{ session: WorkflowSession }>(`/sessions/${sessionId}/override-rule`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  refineSession: (
    sessionId: string,
    body: {
      instruction: string;
      autoOptimize?: boolean;
      saveEvolutionToKb?: boolean;
    }
  ) =>
    requestJson<{
      session: WorkflowSession;
      iteration: RefinementIteration;
      evolution: MultiAgentEvolutionState;
    }>(`/sessions/${sessionId}/refine`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  runMultiAgentEvolution: (
    sessionId: string,
    body?: {
      autoOptimize?: boolean;
      saveEvolutionToKb?: boolean;
    }
  ) =>
    requestJson<{
      session: WorkflowSession;
      evolution: MultiAgentEvolutionState;
    }>(`/sessions/${sessionId}/multi-agent-evolve`, {
      method: "POST",
      body: JSON.stringify(body ?? { autoOptimize: true, saveEvolutionToKb: true }),
    }),
  getFreeCadStatus: () => requestJson<{ status: FreeCadStatusInfo }>("/freecad/status"),
  freecadAddonZipUrl: () => `${API_BASE}/freecad/addon-zip`,
  syncToFreeCad: (
    sessionId: string,
    body: {
      scope: "stage" | "all";
      maxNodeId?: NodeId;
      stepFilePath?: string;
      assemblyMode?: FreeCadAssemblyMode;
      exploded?: boolean;
      openInGui?: boolean;
      outputDir?: string;
    }
  ) =>
    requestJson<{ result: FreeCadSyncResult }>(`/sessions/${sessionId}/freecad/sync`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getCatiaStatus: () => requestJson<{ status: CatiaStatusInfo }>("/catia/status"),
  syncToCatia: (
    sessionId: string,
    body: {
      scope: "stage" | "all";
      maxNodeId?: NodeId;
      stepFilePath?: string;
      outputDir?: string;
    }
  ) =>
    requestJson<{ result: CatiaSyncResult }>(`/sessions/${sessionId}/catia/sync`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  exportUrl: (
    sessionId: string,
    format:
      | "csv"
      | "json"
      | "cad-payload"
      | "nx-open"
      | "dfm-html"
      | "dfm-md"
      | "catscript"
      | "catvbs"
      | "fcmacro"
      | "fcstd"
      | "step",
    query?: {
      scope?: "stage" | "all";
      maxNodeId?: NodeId;
      stepFilePath?: string;
      assemblyMode?: FreeCadAssemblyMode;
      exploded?: boolean;
    }
  ) => {
    const base = `${API_BASE}/sessions/${sessionId}/export/${format}`;
    if (!query) return base;
    const sp = new URLSearchParams();
    if (query.scope) sp.set("scope", query.scope);
    if (query.maxNodeId) sp.set("maxNodeId", query.maxNodeId);
    if (query.stepFilePath) sp.set("stepFilePath", query.stepFilePath);
    if (query.assemblyMode) sp.set("assemblyMode", query.assemblyMode);
    if (query.exploded) sp.set("exploded", "1");
    const qs = sp.toString();
    return qs ? `${base}?${qs}` : base;
  },
};
