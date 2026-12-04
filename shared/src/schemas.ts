import { z } from "zod";

export const NodeIdSchema = z.enum(["node1", "node2", "node3", "node4", "node5", "node6"]);
export type NodeId = z.infer<typeof NodeIdSchema>;

export const NODE_ORDER: NodeId[] = ["node1", "node2", "node3", "node4", "node5", "node6"];

export const NodeStatusSchema = z.enum([
  "PENDING",
  "IN_PROGRESS",
  "AWAITING_APPROVAL",
  "BLOCKED",
  "COMPLETED",
]);
export type NodeStatus = z.infer<typeof NodeStatusSchema>;

export const RoleTagSchema = z.enum(["AI_AUTO", "HUMAN_AI", "HUMAN", "EXTERNAL"]);
export type RoleTag = z.infer<typeof RoleTagSchema>;

export const AiInterventionTierSchema = z.enum([
  "RULE_AUTO",
  "HUMAN_AI_COLLAB",
  "CAD_PLUGIN_AUTO",
  "HUMAN_OR_EXTERNAL",
]);
export type AiInterventionTier = z.infer<typeof AiInterventionTierSchema>;

export const CadPluginTargetSchema = z.enum(["VTE", "YANXIU", "CATIA_CAA"]);
export type CadPluginTarget = z.infer<typeof CadPluginTargetSchema>;

export const RiskLevelSchema = z.enum(["PASS", "WARN", "BLOCK"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const MoldStandardSchema = z.enum(["LKM", "HASCO", "DME"]);
export type MoldStandard = z.infer<typeof MoldStandardSchema>;

export const SurfaceFinishSchema = z.enum(["polished", "textured", "mirror"]);
export type SurfaceFinish = z.infer<typeof SurfaceFinishSchema>;

export const PolishGradeSchema = z.enum(["SPI_A1", "SPI_A2", "SPI_B", "VDI_TEXTURE"]);
export type PolishGrade = z.infer<typeof PolishGradeSchema>;

export const UndercutFeatureSchema = z.object({
  id: z.string(),
  name: z.string(),
  location: z.enum(["outer", "inner", "doghouse"]),
  depthMm: z.number(),
  quantity: z.number().int().min(1).optional(),
  minSpacingMm: z.number().optional(),
  isDeepCavity: z.boolean().default(false),
  headWidthMm: z.number().optional(),
  headHeightMm: z.number().optional(),
});
export type UndercutFeature = z.infer<typeof UndercutFeatureSchema>;

export const DimensionsSchema = z.object({
  length: z.number(),
  width: z.number(),
  height: z.number(),
});

export const PartSpecSchema = z.object({
  partName: z.string().optional(),
  application: z.string().optional(),
  material: z.string().optional(),
  gfPercent: z.number().optional(),
  dimensionsMm: DimensionsSchema.partial().optional(),
  nominalWallMm: z.number().optional(),
  minWallMm: z.number().optional(),
  maxWallMm: z.number().optional(),
  draftAngleDeg: z.number().optional(),
  surfaceFinish: SurfaceFinishSchema.optional(),
  textureDepthMm: z.number().optional(),
  ribThicknessMm: z.number().optional(),
  ribHeightMm: z.number().optional(),
  innerFilletMm: z.number().optional(),
  undercuts: z.array(UndercutFeatureSchema).optional(),
  annualVolume: z.number().optional(),
  expectedLifeShots: z.number().optional(),
  cavityCount: z.number().optional(),
  appearanceSurface: z.string().optional(),
  gateLocationHint: z.string().optional(),
  colorChangeFrequent: z.boolean().optional(),
  moldStandard: MoldStandardSchema.optional(),
  allowEjectorMarksOnInner: z.boolean().optional(),
  polishGrade: PolishGradeSchema.optional(),
  cadPlugin: CadPluginTargetSchema.optional(),
  targetToleranceMm: z.number().optional(),
  productCategory: z
    .enum([
      "general",
      "automotive_cowl_grille",
      "precision_optical_bracket",
      "industrial_structural_bracket",
    ])
    .optional(),
  specialProcessNotes: z.array(z.string()).optional(),
});
export type PartSpec = z.infer<typeof PartSpecSchema>;

export interface SystemSubStep {
  stepNo: string;
  title: string;
  role: RoleTag;
  summary: string;
  ugCommand?: string;
}

export interface FormulaTrace {
  id: string;
  label: string;
  formula: string;
  computedValue: string;
  threshold: string;
  status: RiskLevel;
  sourceRef: string;
}

export interface MissingFieldSpec {
  field: string;
  label: string;
  unit?: string;
  inputType: "number" | "text" | "select";
  options?: string[];
  hint: string;
  suggestedValue?: string | number;
}

export interface RiskItem {
  code: string;
  nodeId: NodeId;
  severity: "WARN" | "BLOCK";
  alertTier?: "EMAIL_TODAY" | "REVIEW_MEETING";
  title: string;
  detail: string;
  recommendedAction: string;
  suggestedPatch?: Record<string, unknown>;
}

export interface DerivedStandardPart {
  code: string;
  name: string;
  spec: string;
  qty: number;
  materialOrNote: string;
  pluginCommand: string;
  sourceSystem: "core_pull" | "cooling" | "ejection" | "molding" | "peripheral";
}

export interface CadPluginPayload {
  plugin: CadPluginTarget;
  pluginDisplayName: string;
  cadHost: "Siemens NX (UG)" | "CATIA V5 / 3DEXPERIENCE";
  targetModule: "SLIDER_LIFTER" | "COOLING_WATERLINE" | "MOLD_BASE_PARTING";
  autoActions: string[];
  inputParameters: Record<string, unknown>;
  derivedParts: DerivedStandardPart[];
  catiaKnowledgeware?: {
    featureTreeNodes: string[];
    knowledgewareRules: string[];
    ftaMbdAnnotations: string[];
  };
}

export interface CavityScalingSpec {
  isAnisotropic: boolean;
  flowShrinkagePct: number;
  transverseShrinkagePct: number;
  cavityLengthMm: number;
  cavityWidthMm: number;
  cavityHeightMm: number;
  anisotropicDriftWarningMm: number;
  note: string;
}

export type PrecisionTier = "ULTRA_PRECISION" | "CLASS_A_SURFACE" | "GENERAL_STRUCTURAL";

export interface PrecisionControlSpec {
  productToleranceMm: number;
  moldCncToleranceMm: number;
  dinGrade: string;
  precisionTier: PrecisionTier;
  precisionTierLabel: string;
  cncMachiningStrategy: string;
  cncStepoverMm: number;
  reversePreCamberMm: number;
  freeformCompensationNote: string;
  concaveConvexControlNote: string;
  surfaceContinuity: string;
  rpsDatumScheme: string;
  cmmTrialLoopNote: string;
}

export type PartingRepairMethod = "扩大面缝合" | "拉伸曲面重构" | "桥接补孔";

export interface PartingFaultItem {
  id: string;
  zoneName: string;
  faultType: "SURFACE_GAP" | "SURFACE_SELF_INTERSECT" | "CONTOUR_BREAK";
  faultLabel: string;
  errorValueText: string;
  traditionalBisectHours: number;
  aiFixCommand: string;
  repairMethod: PartingRepairMethod;
  sewToleranceMm: number;
  beforeMetric: string;
  afterMetric: string;
  modifiedSummary: string;
  status: "OPEN" | "FIXED";
  viewportCoords: { x: number; y: number };
}

export interface FormingPartingSpec {
  moldAxisAlignment: {
    zAxisVector: string;
    xyLayoutNote: string;
    draftColorBands: Array<{
      label: string;
      minDeg: number;
      colorHex: string;
      rule: string;
    }>;
  };
  maxContour: {
    contourLoops: number;
    breakPointCount: number;
    holePatchList: Array<{
      feature: string;
      method: "扩大面" | "拉伸补面";
      count: number;
    }>;
  };
  partingFaults: PartingFaultItem[];
  splitBodyStatus: "FAULT_DETECTED" | "SPLIT_READY";
  coreCavityBlockMm: {
    length: number;
    width: number;
    height: number;
    stockMarginMm: number;
  };
  spiClass: string;
  spiDescription: string;
  moldStandard: MoldStandard;
  moldBaseType: "TWO_PLATE" | "THREE_PLATE";
  moldBaseModel: string;
  estimatedBaseSizeMm: { length: number; width: number };
}

/** 01 成型与分型分模系统 */
export interface Node1DfmDeliverable {
  partName: string;
  materialKey: string;
  materialDisplayName: string;
  shrinkagePct: [number, number];
  dimensionsMm: { length: number; width: number; height: number };
  nominalWallMm: number;
  minWallMm: number;
  maxWallMm: number;
  wallUniformityRatio: number;
  draftAngleDeg: number;
  requiredDraftDeg: number;
  ribThicknessMm: number;
  ribRatio: number;
  ribHeightMm: number;
  innerFilletMm: number;
  undercutCount: number;
  cavityScaling: CavityScalingSpec;
  precisionControl: PrecisionControlSpec;
  formingParting: FormingPartingSpec;
  overallStatus: RiskLevel;
  recommendations: string[];
  subSteps: SystemSubStep[];
}

export interface CorePullMechanismPlan {
  undercutId: string;
  undercutName: string;
  location: "outer" | "inner" | "doghouse";
  depthMm: number;
  quantity: number;
  headWidthMm: number;
  headHeightMm: number;
  lifterMin40MmOk: boolean;
  mechanismType: "SLIDER" | "LIFTER";
  mechanismLabel: string;
  driveType: "ANGLE_PIN" | "HYDRAULIC_CYLINDER" | "EJECTOR_PLATE";
  strokeMm: number;
  angleDeg: number;
  wedgeLockAngleDeg?: number;
  requiredOpenStrokeMm?: number;
  wrapBodyNote: string;
  humanHeadConfirmNote: string;
  enterpriseRefNote: string;
  clusterInterferenceCheck?: string;
  interlockRequired: boolean;
  riskWarning?: string;
}

/** 02 抽芯系统 */
export interface Node2CorePullDeliverable {
  partingStrategy: string;
  partingHumanConfirmNote: string;
  axisLockedNote: string;
  humanAiDivisionNote: string;
  spiClass: string;
  spiDescription: string;
  moldStandard: MoldStandard;
  moldBaseType: "TWO_PLATE" | "THREE_PLATE";
  moldBaseModel: string;
  estimatedBaseSizeMm: { length: number; width: number };
  mechanisms: CorePullMechanismPlan[];
  cadPlugin: CadPluginTarget;
  cadPluginPayload: CadPluginPayload | null;
  subSteps: SystemSubStep[];
}

export interface LifterAngleAllocation {
  undercutId: string;
  undercutName: string;
  quantity: number;
  corePullStrokeMm: number;
  computedAngleDeg: number;
  within12DegLimit: boolean;
  headWidthMm: number;
  rodDiameterMm: number;
  collarMarginMm: number;
  collarRuleOk: boolean;
}

/** 03 顶出系统 */
export interface Node3EjectionDeliverable {
  sharedEjectionStrokeMm: number;
  maxStrokeLimitMm: number;
  controllingCorePullStrokeMm: number;
  sharedRuleFormula: string;
  ejectionType: "EJECTOR_PIN_AND_BLOCK" | "STRIPPER_PLATE";
  ejectionLabel: string;
  pinDiameterMm: number;
  pinClearanceSpec: string;
  lifterAngleTable: LifterAngleAllocation[];
  ejectorBlocks: Array<{
    zone: string;
    reason: string;
    status: "AI_DRAFT" | "HUMAN_CONFIRMED";
  }>;
  ejectorPlateSpec: string;
  resetAndLimit: {
    returnPinSpec: string;
    springSpec: string;
    safetyInterlock: string;
  };
  humanCollabNote: string;
  subSteps: SystemSubStep[];
}

export interface InclinedCoolingBranch {
  id: string;
  zone: string;
  angleDeg: number;
  diameterMm: number;
  counterboreSpotface: string;
  avoids: string;
}

/** 04 冷却系统 */
export interface Node4CoolingDeliverable {
  sequenceRuleNote: string;
  sizeTier: "SMALL" | "MEDIUM" | "LARGE";
  sizeTierLabel: string;
  cooling: {
    channelDiameterMm: number;
    wallDistanceMm: number;
    pitchMm: number;
    boundaryOverhangMm: number;
    safeClearanceMm: number;
    loopCount: number;
    layoutForm: "LOOP_BOX" | "MULTI_SERIES_CONFORMAL";
    layoutFormLabel: string;
    drillingConstraint: string;
    sharedSectionBaffleRule: string;
    avoidsHotRunnerDummyNote: string;
    deepCavityBaffleRequired: boolean;
    baffleWellCount: number;
    baffleWellDiameterMm: number;
    minFlowRateLpm: number;
    estimatedCoolingTimeSec: number;
    engravingCodes: string[];
  };
  inclinedChannels: InclinedCoolingBranch[];
  cadPlugin: CadPluginTarget;
  cadPluginPayload: CadPluginPayload;
  subSteps: SystemSubStep[];
}

export interface SvgOpeningStage {
  stage: number;
  gates: string;
  triggerCondition: string;
  purpose: string;
}

/** 05 浇注系统（外部供应商接口） */
export interface Node5GatingDeliverable {
  externalBoundaryNote: string;
  dummyBodyPlaceholderSpec: string;
  runnerType: "COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER";
  runnerLabel: string;
  runnerRationale: string;
  cavityCount: number;
  annualVolume: number;
  expectedLifeShots: number;
  layoutGuidance: string;
  maxFlowRatio: number;
  maxSingleFlowMm: number;
  estimatedActualFlowMm: number;
  minGateCount: number;
  recommendedGateType: string;
  gateLocationHint: string;
  gateForbiddenViolations: string[];
  svgSequencePlan?: {
    enabled: boolean;
    nozzleCount: number;
    openingStages: SvgOpeningStage[];
    weldLineStrategy: string;
  };
  hotRunnerExternalPackage?: {
    supplierResponsibility: string;
    moldSideOperation: string;
    nozzleCount: number;
    tempZoneSpec: string;
    cutoutDeliverables: string[];
  };
  interfaceChecks: Array<{
    item: string;
    spec: string;
    status: RiskLevel;
  }>;
  subSteps: SystemSubStep[];
}

export interface BomLineItem {
  itemNo: number;
  partName: string;
  system: string;
  qty: number;
  materialAndHardness: string;
  specNote: string;
  sourceTag:
    | "主体钢料"
    | "维特 VTE 外挂派生"
    | "燕秀 UG 外挂派生"
    | "CATIA CAA 参数派生"
    | "外协定制"
    | "模架/标准件";
}

/** 06 排气收尾与钢材 BOM 交付审签 */
export interface Node6VentingDeliveryDeliverable {
  reliefBeforeVentRule: string;
  partingRelief: {
    moldScale: "SMALL" | "LARGE_BUMPER";
    offsetFromPartMm: number;
    cutDepthMm: number;
    statusLabel: string;
  };
  venting: {
    primaryDepthMm: [number, number];
    primaryDepthSi: [number, number];
    primaryLandLengthMm: [number, number];
    slotWidthMm: [number, number];
    secondaryDepthMm: [number, number];
    secondaryPitchMm: [number, number];
    placementRule: string;
  };
  peripheralParts: Array<{
    name: string;
    spec: string;
    qty: number;
    command: string;
  }>;
  customerEngravingSpec: string;
  coreCavitySteel: "P20" | "718H" | "H13" | "S136";
  steelState: string;
  steelHrc: string;
  steelRationale: string;
  costIndex: number;
  estimatedSteelWeightKg: number;
  bomItems: BomLineItem[];
  consistencyChecks: string[];
  signoffSummary: string;
  subSteps: SystemSubStep[];
}

export interface ReviewMilestoneState {
  id: "MATERIAL_PREP" | "ROUGH_MACHINING" | "STRUCTURE_FREEZE";
  orderNo: 1 | 2 | 3;
  title: string;
  triggerGate: string;
  requiredNodeId: NodeId;
  status: "PENDING" | "READY" | "SIGNED_OFF";
  majorEmailAlertCount: number;
  minorMeetingIssueCount: number;
  summary: string;
}

export interface SessionSnapshot {
  id: string;
  label: string;
  nodeId: NodeId;
  executedUpToIndex: number;
  timestamp: string;
  partSpec: PartSpec;
  nodeOverrides: NodeOverrides;
  approvedNodes: Partial<Record<NodeId, boolean>>;
}

export interface ReasoningStep {
  id: string;
  nodeId: NodeId;
  phase: "THOUGHT" | "RETRIEVE" | "TOOL_CALL" | "DECISION" | "TRANSITION";
  title: string;
  content: string;
  confidencePct?: number;
  source?: string;
  timestamp: string;
}

export interface StateTransitionEdge {
  from: string;
  to: string;
  condition: string;
  status: "TAKEN" | "BLOCKED" | "AWAITING_APPROVAL";
  timestamp: string;
}

export interface NovelSituationDraft {
  category: "SPECIAL_PROCESS" | "NOVEL_MATERIAL";
  label: string;
  confidencePct: number;
  analogBaseline: string;
  draftJudgment: string;
  assumptions: string[];
  suggestedCalibration?: {
    materialKey?: string;
    shrinkageLow?: number;
    shrinkageHigh?: number;
    maxFlowRatio?: number;
    baseDraftDeg?: number;
    ventDepthMm?: number;
  };
}

export interface LearnedPolicyPatch {
  defaultCadPlugin?: CadPluginTarget;
  forceHydraulicSlider?: boolean;
  ventSiOverride?: [number, number];
  extraCoolingWells?: number;
  safeClearanceOverrideMm?: number;
  runnerTypeOverride?: "COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER";
  waivedDraftMinDeg?: number;
  waivedLifterMinHeadMm?: number;
}

export interface ExpertRuleOverride {
  id: string;
  nodeId: NodeId;
  ruleCode: string;
  ruleTitle: string;
  rationale: string;
  approver: string;
  savedToKb: boolean;
  createdAt: string;
}

export interface AppliedLearnedPolicy {
  caseId: string;
  caseTitle: string;
  nodeId: NodeId;
  kind: "GRADUATED_PROCESS" | "POLICY_AUTO_PATCH";
  summary: string;
  detail: string;
}

export interface LearnedCaseItem {
  id: string;
  title: string;
  keywords: string[];
  nodeId: NodeId;
  scenarioType: "SPECIAL_PROCESS" | "CUSTOM_MATERIAL" | "TRIAL_EXPERIENCE";
  engineeringJudgment: string;
  graduated?: boolean;
  policyPatch?: LearnedPolicyPatch;
  calibratedMaterial?: {
    key: string;
    shrinkagePct: [number, number];
    minWallMm: number;
    maxWallMm: number;
    baseDraftDeg: number;
    maxFlowRatio: number;
    ventDepthMm: [number, number];
  };
  approver: string;
  createdAt: string;
}

export interface NodeExecutionState<T = unknown> {
  nodeId: NodeId;
  title: string;
  shortTitle: string;
  status: NodeStatus;
  aiTiers: AiInterventionTier[];
  roleTags: RoleTag[];
  revision: number;
  confidencePct?: number;
  deliverable: T | null;
  formulaTraces: FormulaTrace[];
  risks: RiskItem[];
  updatedAt: string | null;
}

export interface HitlInterrupt {
  type: "MISSING_FIELDS" | "RISK_APPROVAL";
  nodeId: NodeId;
  title: string;
  description: string;
  missingFields?: MissingFieldSpec[];
  risks?: RiskItem[];
}

export interface ApprovalRecord {
  id: string;
  nodeId: NodeId;
  decision: "APPROVE_WITH_NOTE" | "MODIFY_AND_RERUN";
  approver: string;
  note: string;
  appliedPatch?: Record<string, unknown>;
  timestamp: string;
}

export interface DiffChange {
  nodeId: NodeId;
  fieldLabel: string;
  before: string;
  after: string;
}

export interface RecalcDiff {
  triggeredNodeId: NodeId;
  triggeredAt: string;
  verdict?: RiskLevel;
  verdictTitle?: string;
  verdictReasons?: string[];
  summary: string;
  preservedNodes: NodeId[];
  recalculatedNodes: NodeId[];
  changes: DiffChange[];
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  badge?: string;
  verdict?: RiskLevel;
}

export interface NodeOverrides {
  node1?: Partial<PartSpec> & {
    fixedPartingFaultIds?: string[];
    partingFaultConfigs?: Record<string, { method: PartingRepairMethod; toleranceMm: number }>;
    stockMarginMm?: number;
    moldStandard?: MoldStandard;
    moldAxisDir?: "+Z" | "-Z";
    holePatchPriority?: "扩大面优先" | "拉伸面优先";
  };
  node2?: {
    moldStandard?: MoldStandard;
    cadPlugin?: CadPluginTarget;
    forceHydraulicSlider?: boolean;
    sliderHeadWidthMm?: number;
    sliderAngleDeg?: number;
    lifterHeadWidthMm?: number;
  };
  node3?: {
    sharedEjectionStrokeMm?: number;
    pinDiameterMm?: number;
    ejectionType?: "EJECTOR_PIN_AND_BLOCK" | "STRIPPER_PLATE";
    confirmedEjectorBlocks?: boolean;
  };
  node4?: {
    channelDiameterMm?: number;
    safeClearanceMm?: number;
    enableInclinedCooling?: boolean;
    cadPlugin?: CadPluginTarget;
  };
  node5?: {
    runnerType?: "COLD_RUNNER" | "SEMI_HOT_RUNNER" | "HOT_RUNNER";
    cavityCount?: number;
    annualVolume?: number;
    gateLocationHint?: string;
  };
  node6?: {
    partingReliefOffsetMm?: number;
    primaryVentSiLow?: number;
    coreCavitySteel?: "P20" | "718H" | "H13" | "S136";
  };
}

export type AgentRoleId = "DESIGNER" | "REVIEWER" | "OPTIMIZER" | "EVOLUTION";

export interface MultiAgentMessage {
  id: string;
  round: number;
  agentRole: AgentRoleId;
  agentLabel: string;
  actionTitle: string;
  summary: string;
  findings: string[];
  appliedPatchSummary?: string;
  scoreAfter?: number;
  poweredBy?: "live_llm" | "deterministic";
  modelName?: string;
  timestamp: string;
}

export interface MultiAgentEvolutionState {
  generation: number;
  initialScore: number;
  finalScore: number;
  converged: boolean;
  roundsRun: number;
  evolvedRuleCount: number;
  poweredBy?: "live_llm" | "deterministic";
  modelName?: string;
  messages: MultiAgentMessage[];
  lastRunAt: string;
}

export interface RefinementIteration {
  versionNo: number;
  timestamp: string;
  userInstruction: string;
  parsedIntentSummary: string;
  scoreBefore: number;
  scoreAfter: number;
  verdict: RiskLevel;
  changedSummary: string[];
  triggeredNodeId: NodeId;
}

export interface WorkflowSession {
  sessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  llmMode: "live_llm" | "local_fallback";
  cadPlugin: CadPluginTarget;
  executionMode: "step" | "auto";
  partSpec: PartSpec;
  nodeOverrides: NodeOverrides;
  approvedNodes: Partial<Record<NodeId, boolean>>;
  nodes: {
    node1: NodeExecutionState<Node1DfmDeliverable>;
    node2: NodeExecutionState<Node2CorePullDeliverable>;
    node3: NodeExecutionState<Node3EjectionDeliverable>;
    node4: NodeExecutionState<Node4CoolingDeliverable>;
    node5: NodeExecutionState<Node5GatingDeliverable>;
    node6: NodeExecutionState<Node6VentingDeliveryDeliverable>;
  };
  reviewMilestones: ReviewMilestoneState[];
  snapshots: SessionSnapshot[];
  liveBomItems: BomLineItem[];
  expertRuleOverrides: ExpertRuleOverride[];
  pendingInterrupt: HitlInterrupt | null;
  approvalHistory: ApprovalRecord[];
  lastRecalcDiff: RecalcDiff | null;
  reasoningTrace: ReasoningStep[];
  transitions: StateTransitionEdge[];
  novelSituation: NovelSituationDraft | null;
  appliedLearnedPolicies: AppliedLearnedPolicy[];
  multiAgentEvolution?: MultiAgentEvolutionState | null;
  refinementHistory?: RefinementIteration[];
  messages: ChatMessage[];
}

export interface PresetCase {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  userPrompt: string;
  partSpec: PartSpec;
}
