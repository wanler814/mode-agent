import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCustomMaterials } from "./experienceStore.js";

export interface MaterialRule {
  name: string;
  shrinkage_pct: [number, number];
  shrinkage_flow_pct?: number;
  shrinkage_transverse_pct?: number;
  recommended_wall_mm: [number, number];
  min_wall_mm: number;
  max_wall_mm: number;
  base_draft_deg: number;
  max_flow_ratio: number;
  vent_depth_mm: [number, number];
  vent_depth_si: [number, number];
  corrosive: boolean;
  abrasive_gf: boolean;
  expensive_resin: boolean;
}

export interface SliderSizeTier {
  tier: "SMALL" | "MEDIUM" | "LARGE";
  max_head_width_mm: number;
  angle_pin_dia_mm: number;
  press_bar_spec: string;
  wear_plate_spec: string;
  wedge_lock_spec: string;
  bolt_spec: string;
  stopper_spec: string;
}

export interface CoolingFittingSpec {
  thread_spec: string;
  fitting_spec: string;
  plug_spec: string;
  oring_spec: string;
  baffle_spec: string;
}

export interface CadPluginProfile {
  display_name: string;
  cad_host: "Siemens NX (UG)" | "CATIA V5 / 3DEXPERIENCE";
  code_prefix: string;
  slider_actions: string[];
  lifter_actions: string[];
  cooling_actions: string[];
}

export interface MoldRulesConfig {
  version: string;
  description: string;
  materials: Record<string, MaterialRule>;
  precision_tolerance_standards: {
    mold_tolerance_fraction: number;
    default_oem_gap_flush_mm: number;
    cowl_grille_gap_flush_range_mm: [number, number];
    class_a_continuity: string;
    din_16742_grade: string;
    rps_datum_scheme: string;
  };
  node1_dfm: {
    wall_uniformity_ratio_ideal: number;
    wall_uniformity_ratio_block: number;
    texture_depth_step_mm: number;
    texture_extra_draft_deg_per_step: number;
    rib_thickness_ratio_range: [number, number];
    rib_thickness_ratio_block: number;
    rib_height_max_multiple: number;
    inner_fillet_min_multiple: number;
    deep_undercut_block_mm: number;
    parting_stock_margin_mm?: number;
    slope_texture_gloss_min_deg?: number;
    slope_bumper_narrow_min_deg?: number;
    slope_non_appearance_min_deg?: number;
  };
  node2_gating: {
    hot_runner_min_volume: number;
    cold_runner_max_volume: number;
    large_part_length_mm: number;
    svg_min_part_length_mm: number;
    flow_ratio_safety_factor: number;
    hot_runner_max_zone_amp: number;
    hot_runner_voltage_v: number;
    forbidden_gate_zones: string[];
  };
  node3_parting_corepull: {
    spi_classes: Array<{ class: string; min_shots: number; desc: string }>;
    slider: {
      safety_margin_mm: number;
      angle_pin_default_deg: number;
      angle_pin_max_deg: number;
      wedge_lock_extra_deg: number;
      hydraulic_cylinder_threshold_stroke_mm: number;
      min_guide_retention_ratio: number;
      enterprise_ref_len100_topA_mm: number;
    };
    lifter: {
      safety_margin_mm: number;
      min_head_size_mm?: number;
      recommended_angle_range_deg: [number, number];
      max_angle_deg: number;
      max_undercut_depth_mm: number;
      core_clearance_mm: [number, number];
    };
  };
  node4_cooling_ejection_venting: {
    cooling: {
      enterprise_diameter_tiers_mm: number[];
      max_standard_diameter_mm?: number;
      baffle_well_diameter_mm: number;
      enterprise_15mm_wall_dist_mm: number;
      enterprise_15mm_pitch_mm: number;
      boundary_overhang_mm: number;
      wall_dist_d_range: [number, number];
      pitch_d_range: [number, number];
      min_safe_clearance_mm: number;
      ideal_safe_clearance_mm: number;
      min_reynolds_turbulent: number;
      target_reynolds: number;
      even_channel_count_required: boolean;
      straight_drilling_only: boolean;
      deep_cavity_well_threshold_mm: number;
    };
    ejection: {
      extra_stroke_mm: number;
      max_shared_stroke_mm?: number;
      min_pin_diameter_mm?: number;
      lifter_collar_extra_mm?: number;
      pin_clearance_mm: [number, number];
      stripper_plate_taper_deg: [number, number];
    };
    venting: {
      enterprise_primary_si_default: [number, number];
      primary_land_length_mm: [number, number];
      secondary_depth_mm: [number, number];
      secondary_pitch_mm?: [number, number];
      parting_relief_small_mm?: number;
      parting_relief_large_bumper_mm?: number;
      parting_relief_cut_depth_mm?: number;
      slot_width_mm: [number, number];
    };
  };
  node5_steel_bom: {
    steels: Record<
      "P20" | "718H" | "H13" | "S136",
      {
        state: string;
        hrc: string;
        max_shots: number;
        gf_resistant: boolean;
        corrosion_resistant: boolean;
        mirror_polish: boolean;
        cost_index: number;
      }
    >;
    steel_density_g_cm3: number;
    support_pillar_area_ratio: [number, number];
  };
  cad_plugin_standards: {
    plugins: Record<"VTE" | "YANXIU" | "CATIA_CAA", CadPluginProfile>;
    slider_size_tiers: SliderSizeTier[];
    cooling_fittings_by_dia_mm: Record<string, CoolingFittingSpec>;
  };
}

let cachedRules: MoldRulesConfig | null = null;

function resolveRulesPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../knowledge_base/rules_config.json"),
    path.resolve(process.cwd(), "knowledge_base/rules_config.json"),
    path.resolve(process.cwd(), "../knowledge_base/rules_config.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Unable to locate knowledge_base/rules_config.json. Checked: ${candidates.join(", ")}`);
}

export function loadMoldRules(): MoldRulesConfig {
  if (!cachedRules) {
    const raw = fs.readFileSync(resolveRulesPath(), "utf-8");
    cachedRules = JSON.parse(raw) as MoldRulesConfig;
  }
  return cachedRules;
}

const MATERIAL_ALIASES: Record<string, string> = {
  ABS: "ABS",
  PP: "PP",
  "聚丙烯": "PP",
  PC: "PC",
  "聚碳酸酯": "PC",
  "PC+ABS": "PC+ABS",
  "PC/ABS": "PC+ABS",
  "ABS+PC": "PC+ABS",
  "ABS/PC": "PC+ABS",
  PA66: "PA66",
  "尼龙66": "PA66",
  "尼龙": "PA66",
  "PA66+30%GF": "PA66+30%GF",
  "PA66+GF30": "PA66+30%GF",
  "PA66-GF30": "PA66+30%GF",
  "PA66+30GF": "PA66+30%GF",
  "玻纤尼龙": "PA66+30%GF",
  POM: "POM",
  "聚甲醛": "POM",
  "赛钢": "POM",
  PVC: "PVC",
  "硬质PVC": "PVC",
  "UPVC": "PVC",
  "PP+EPDM-TD20": "PP+EPDM-TD20",
  "PP+EPDM+TD20": "PP+EPDM-TD20",
  "PP/EPDM-TD20": "PP+EPDM-TD20",
  "PP+EPDM": "PP+EPDM-TD20",
  "PP-TD20": "PP-TD20",
  "PP+TD20": "PP-TD20",
  "PP+20%TD": "PP-TD20",
  "滑石粉PP": "PP-TD20",
};

export function resolveMaterialRule(
  rawMaterial?: string,
  gfPercent?: number
): { key: string; rule: MaterialRule } | null {
  if (!rawMaterial) return null;
  const rules = loadMoldRules();
  const normalized = rawMaterial.trim().toUpperCase().replace(/\s+/g, "");
  if (normalized === "PA66" && gfPercent && gfPercent >= 15) {
    return { key: "PA66+30%GF", rule: rules.materials["PA66+30%GF"] };
  }
  const direct = rules.materials[rawMaterial.trim()];
  if (direct) return { key: rawMaterial.trim(), rule: direct };

  const aliasKey = MATERIAL_ALIASES[normalized] ?? MATERIAL_ALIASES[rawMaterial.trim()];
  if (aliasKey && rules.materials[aliasKey]) {
    return { key: aliasKey, rule: rules.materials[aliasKey] };
  }
  // Check dynamically calibrated enterprise materials learned via HITL!
  const customMats = getCustomMaterials();
  if (customMats[normalized]) {
    return { key: normalized, rule: customMats[normalized] };
  }
  if (customMats[rawMaterial.trim()]) {
    return { key: rawMaterial.trim(), rule: customMats[rawMaterial.trim()] };
  }
  return null;
}

export function listSupportedMaterials(): string[] {
  const base = Object.keys(loadMoldRules().materials);
  const custom = Object.keys(getCustomMaterials());
  return Array.from(new Set([...base, ...custom]));
}
