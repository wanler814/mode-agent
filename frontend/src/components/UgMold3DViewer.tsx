import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Box, Expand, Layers, RotateCcw } from "lucide-react";
import { NODE_ORDER, type NodeId, type WorkflowSession } from "@mold-agent/shared";

interface Props {
  session: WorkflowSession;
  selectedNodeId: NodeId;
}

interface ExplodableModule {
  group: THREE.Group;
  offset: THREE.Vector3;
}

const SCALE = 0.0038; // 1500mm -> ~5.7 Three.js units

function addBoxWithEdges(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  edgeColor = 0xcbd5e1,
  edgeOpacity = 0.32
) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);

  const edges = new THREE.EdgesGeometry(geo);
  const line = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: edgeOpacity,
    })
  );
  line.position.set(x, y, z);
  parent.add(line);
  return mesh;
}

function disposeGroup(group: THREE.Group) {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
}

export function UgMold3DViewer({ session, selectedNodeId }: Props) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const explodablesRef = useRef<ExplodableModule[]>([]);
  const explodeTargetRef = useRef(0);
  const currentExplodeRef = useRef(0);

  const [explodeRatio, setExplodeRatio] = useState(0.32);
  const [showAllModules, setShowAllModules] = useState(true);
  const [partOnly, setPartOnly] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const n1 = session.nodes.node1.deliverable;
  const n2 = session.nodes.node2.deliverable;
  const n3 = session.nodes.node3.deliverable;
  const n4 = session.nodes.node4.deliverable;
  const n5 = session.nodes.node5.deliverable;
  const n6 = session.nodes.node6.deliverable;

  const currentStageIdx = Math.max(0, NODE_ORDER.indexOf(selectedNodeId));
  const effectiveIdx = showAllModules ? 5 : currentStageIdx;

  // Derive live parametric numbers matching catiaMacroGenerator.ts
  const params = useMemo(() => {
    const partL = n1?.cavityScaling.cavityLengthMm ?? session.partSpec.dimensionsMm?.length ?? 1460;
    const partW = n1?.cavityScaling.cavityWidthMm ?? session.partSpec.dimensionsMm?.width ?? 260;
    const partH = n1?.cavityScaling.cavityHeightMm ?? session.partSpec.dimensionsMm?.height ?? 85;
    const partName = n1?.partName ?? session.partSpec.partName ?? "汽车工业结构件";
    const explicitCat = session.partSpec.productCategory;
    const productCategory: "precision_optical_bracket" | "industrial_structural_bracket" | "automotive_cowl_grille" =
      explicitCat === "precision_optical_bracket" || /激光雷达|雷达|光学|定位支架/.test(partName)
        ? "precision_optical_bracket"
        : explicitCat === "industrial_structural_bracket" || /电池|线束|安装支架|通用结构/.test(partName)
          ? "industrial_structural_bracket"
          : "automotive_cowl_grille";
    const precisionTierLabel =
      n1?.precisionControl?.precisionTier === "ULTRA_PRECISION"
        ? "TG4 精密 ±0.04mm"
        : n1?.precisionControl?.precisionTier === "GENERAL_STRUCTURAL"
          ? "TG8 结构 ±0.45mm"
          : "TG6 A级曲面 ±0.20mm";
    const stockMargin = n1?.formingParting.coreCavityBlockMm.stockMarginMm ?? 50;
    const blockL = n1?.formingParting.coreCavityBlockMm.length ?? partL + stockMargin * 2;
    const blockW = n1?.formingParting.coreCavityBlockMm.width ?? partW + stockMargin * 2;
    const blockH = n1?.formingParting.coreCavityBlockMm.height ?? partH + 90;
    const baseL = n1?.formingParting.estimatedBaseSizeMm.length ?? blockL + 160;
    const baseW = n1?.formingParting.estimatedBaseSizeMm.width ?? blockW + 140;

    const sliderMech = n2?.mechanisms.find((m) => m.mechanismType === "SLIDER");
    const lifterMech = n2?.mechanisms.find((m) => m.mechanismType === "LIFTER");
    const sliderHeadW = sliderMech?.headWidthMm ?? 86;
    const sliderHeadH = sliderMech?.headHeightMm ?? 42;
    const sliderAngleDeg = sliderMech?.angleDeg ?? 18;
    const sliderIsHyd = sliderMech?.driveType === "HYDRAULIC_CYLINDER";
    const lifterQty = Math.min(16, Math.max(0, lifterMech?.quantity ?? 16));

    const ejectStrokeMm = n3?.sharedEjectionStrokeMm ?? 130;
    const ejectOverLimit = ejectStrokeMm > (n3?.maxStrokeLimitMm ?? 160);
    const pinDiaMm = n3?.pinDiameterMm ?? 16;

    const coolDiaMm = n4?.cooling.channelDiameterMm ?? 15;
    const coolLoops = n4?.cooling.loopCount ?? 8;
    const hasInclined = (n4?.inclinedChannels.length ?? 0) > 0;
    const baffleWellCount = Math.min(10, Math.max(0, n4?.cooling.baffleWellCount ?? 4));
    const hasSpotface = n4 ? n4.inclinedChannels.length > 0 || n4.cooling.baffleWellCount > 0 : true;

    const gateCount = Math.min(8, Math.max(1, n5?.minGateCount ?? 5));
    const isHotRunner = (n5?.runnerType ?? "HOT_RUNNER") !== "COLD_RUNNER";

    const reliefOffsetMm = n6?.partingRelief.offsetFromPartMm ?? 55;

    return {
      partL,
      partW,
      partH,
      partName,
      productCategory,
      precisionTierLabel,
      stockMargin,
      blockL,
      blockW,
      blockH,
      baseL,
      baseW,
      sliderHeadW,
      sliderHeadH,
      sliderAngleDeg,
      sliderIsHyd,
      lifterQty,
      ejectStrokeMm,
      ejectOverLimit,
      pinDiaMm,
      coolDiaMm,
      coolLoops,
      hasInclined,
      baffleWellCount,
      hasSpotface,
      gateCount,
      isHotRunner,
      reliefOffsetMm,
      effectiveIdx,
      partOnly,
    };
  }, [n1, n2, n3, n4, n5, n6, session.partSpec.dimensionsMm, session.partSpec.productCategory, session.partSpec.partName, effectiveIdx, partOnly]);

  // Keep explode target ref synced
  useEffect(() => {
    explodeTargetRef.current = explodeRatio;
  }, [explodeRatio]);

  // Initialize persistent Three.js WebGL context once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch {
      setWebglError("当前浏览器环境未启用 WebGL，无法渲染 3D 视口（您仍可切换至 2D PMI 尺寸图或直连本机 CATIA）。");
      return;
    }

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 340;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x090f1d, 1);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 100);
    camera.position.set(6.4, 4.4, 6.2);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.4;
    controls.maxDistance = 22;
    controls.target.set(0, -0.1, 0);
    controls.update();
    controlsRef.current = controls;

    // 3-point CAD studio lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(8, 12, 9);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.55);
    rimLight.position.set(-9, 5, -7);
    scene.add(rimLight);

    // Subtle engineering reference floor grid
    const grid = new THREE.GridHelper(16, 24, 0x1e3a5f, 0x152238);
    grid.position.y = -2.35;
    scene.add(grid);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);
    rootGroupRef.current = rootGroup;

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      // Smoothly lerp exploded view separation
      const target = explodeTargetRef.current;
      const cur = currentExplodeRef.current;
      if (Math.abs(target - cur) > 0.001) {
        const next = cur + (target - cur) * 0.14;
        currentExplodeRef.current = next;
        for (const item of explodablesRef.current) {
          item.group.position.copy(item.offset).multiplyScalar(next);
        }
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, entry.contentRect.width);
        const h = Math.max(240, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      if (rootGroupRef.current) {
        disposeGroup(rootGroupRef.current);
      }
      renderer.dispose();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      rootGroupRef.current = null;
    };
  }, []);

  // Rebuild parametric 8-module 3D mold geometry whenever live parameters change
  useEffect(() => {
    const root = rootGroupRef.current;
    if (!root) return;

    disposeGroup(root);
    root.clear();

    const explodables: ExplodableModule[] = [];
    const registerModule = (group: THREE.Group, offset: THREE.Vector3) => {
      group.position.copy(offset).multiplyScalar(currentExplodeRef.current);
      root.add(group);
      explodables.push({ group, offset });
    };

    const pL = params.partL * SCALE;
    const pW = params.partW * SCALE;
    const pH = params.partH * SCALE;
    const bL = params.blockL * SCALE;
    const bW = params.blockW * SCALE;
    const bH = params.blockH * SCALE;
    const mL = params.baseL * SCALE;
    const mW = params.baseW * SCALE;

    // ------------------------------------------------------------------
    // MODULE 01: 3-Tier Industrial Structural Part Geometry
    // (A: 激光雷达光学定位支架 / B: 汽车前窗盖 / C: 电池包线束结构支架)
    // ------------------------------------------------------------------
    const mod1 = new THREE.Group();
    const isOptical = params.productCategory === "precision_optical_bracket";
    const isStructural = params.productCategory === "industrial_structural_bracket";

    // Normalize small parts slightly for comfortable WebGL viewport framing while preserving true proportions
    const partScaleBoost = isOptical ? 2.8 : isStructural ? 1.7 : 1.0;
    const gL = pL * partScaleBoost;
    const gW = pW * partScaleBoost;
    const gH = pH * partScaleBoost;

    const partMat = new THREE.MeshStandardMaterial({
      color: isOptical ? 0x4f46e5 : isStructural ? 0x0f766e : 0x2563eb,
      metalness: isOptical ? 0.52 : 0.32,
      roughness: isOptical ? 0.22 : 0.32,
    });
    const partDarkMat = new THREE.MeshStandardMaterial({
      color: isOptical ? 0x312e81 : isStructural ? 0x134e4a : 0x1e3a8a,
      metalness: 0.3,
      roughness: 0.42,
    });
    const partAccentMat = new THREE.MeshStandardMaterial({
      color: isOptical ? 0x38bdf8 : isStructural ? 0x2dd4bf : 0x60a5fa,
      metalness: 0.45,
      roughness: 0.28,
    });
    const holeMat = new THREE.MeshStandardMaterial({
      color: 0x090f1d,
      metalness: 0.1,
      roughness: 0.9,
    });

    if (isOptical) {
      // Tier A · 精密光学级 (±0.04mm / TG4): 激光雷达光学定位支架
      // Stepped optical housing + raised lens turret + 2 recessed precision optical sensor bores + 4 corner dowel datum bosses
      addBoxWithEdges(mod1, gL, gH * 0.42, gW, 0, -gH * 0.08, 0, partMat, 0xa5b4fc, 0.5);
      addBoxWithEdges(mod1, gL * 0.72, gH * 0.48, gW * 0.68, 0, gH * 0.26, 0, partDarkMat, 0x38bdf8, 0.55);
      // Side precision stiffening flanges
      for (const side of [-1, 1]) {
        addBoxWithEdges(
          mod1,
          gL * 0.14,
          gH * 0.52,
          gW * 0.84,
          side * gL * 0.43,
          gH * 0.04,
          0,
          partDarkMat,
          0x818cf8,
          0.45
        );
      }
      // Dual recessed precision optical sensor bores with machined bright aluminum rings
      const boreR = Math.min(gW * 0.21, gL * 0.12);
      for (const sx of [-0.21, 0.21]) {
        const ring = new THREE.Mesh(
          new THREE.CylinderGeometry(boreR * 1.18, boreR * 1.24, gH * 0.22, 28),
          partAccentMat
        );
        ring.position.set(sx * gL, gH * 0.52, 0);
        mod1.add(ring);
        const bore = new THREE.Mesh(
          new THREE.CylinderGeometry(boreR * 0.86, boreR * 0.86, gH * 0.26, 24),
          holeMat
        );
        bore.position.set(sx * gL, gH * 0.53, 0);
        mod1.add(bore);
      }
      // 4 corner precision datum dowel pin bosses (基准定位销孔台)
      const dowelR = Math.max(0.05, gW * 0.075);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const boss = new THREE.Mesh(
            new THREE.CylinderGeometry(dowelR, dowelR * 1.1, gH * 0.54, 18),
            partAccentMat
          );
          boss.position.set(sx * gL * 0.42, gH * 0.08, sz * gW * 0.38);
          mod1.add(boss);
          const pinHole = new THREE.Mesh(
            new THREE.CylinderGeometry(dowelR * 0.46, dowelR * 0.46, gH * 0.58, 14),
            holeMat
          );
          pinHole.position.set(sx * gL * 0.42, gH * 0.09, sz * gW * 0.38);
          mod1.add(pinHole);
        }
      }
    } else if (isStructural) {
      // Tier C · 通用工业结构级 (±0.45mm / TG8): 动力电池包线束结构支架
      // U-channel carrier + 5 transverse & 1 longitudinal waffle ribs + left/right mounting ear flanges
      addBoxWithEdges(mod1, gL * 0.84, gH * 0.22, gW, 0, -gH * 0.24, 0, partMat, 0x5eead4, 0.45);
      // Front & rear U-channel vertical walls
      for (const sz of [-1, 1]) {
        addBoxWithEdges(
          mod1,
          gL * 0.84,
          gH * 0.72,
          gW * 0.14,
          0,
          gH * 0.08,
          sz * gW * 0.43,
          partDarkMat,
          0x99f6e4,
          0.5
        );
      }
      // 5 transverse waffle ribs + 1 longitudinal spine rib inside U-channel
      addBoxWithEdges(mod1, gL * 0.8, gH * 0.44, gW * 0.08, 0, -gH * 0.04, 0, partAccentMat, 0xccfbf1, 0.45);
      for (let i = 0; i < 5; i++) {
        const rx = (-0.32 + i * 0.16) * gL;
        addBoxWithEdges(mod1, gL * 0.035, gH * 0.5, gW * 0.74, rx, -gH * 0.02, 0, partAccentMat, 0x99f6e4, 0.45);
      }
      // Left & right mounting ear flanges with M8 bolt holes
      const earBoltR = Math.max(0.055, gW * 0.095);
      for (const side of [-1, 1]) {
        const earX = side * gL * 0.5;
        addBoxWithEdges(mod1, gL * 0.16, gH * 0.26, gW * 0.58, earX, -gH * 0.22, 0, partMat, 0x5eead4, 0.5);
        const hole = new THREE.Mesh(
          new THREE.CylinderGeometry(earBoltR, earBoltR, gH * 0.32, 18),
          holeMat
        );
        hole.position.set(earX + side * gL * 0.02, -gH * 0.22, 0);
        mod1.add(hole);
      }
    } else {
      // Tier B · A 级曲面外饰级 (±0.20mm / TG6): Sculpted Curved Automotive Front Cowl Grille (汽车前窗盖完整部件)
      const segCount = 14;
      const arcDepth = pW * 0.28;
      const segW = (pL / segCount) * 1.04;
      for (let i = 0; i < segCount; i++) {
        const s = -1 + ((i + 0.5) * 2) / segCount;
        const sx = s * (pL * 0.5);
        const sweepZ = -arcDepth * s * s; // rearward sweep at left/right A-pillar wings
        const crownY = pH * 0.14 * (1 - s * s);
        const locW = pW * (1 - 0.15 * s * s);
        const yaw = Math.atan2(-2 * arcDepth * s, pL * 0.5);

        const segGroup = new THREE.Group();
        segGroup.position.set(sx, crownY, sweepZ);
        segGroup.rotation.y = -yaw;

        // Front hood-seal deck
        addBoxWithEdges(segGroup, segW, pH * 0.22, locW * 0.72, 0, 0, locW * 0.14, partMat, 0x93c5fd, 0.35);
        // Raised rear windshield-glass sealing lip flange
        addBoxWithEdges(
          segGroup,
          segW,
          pH * 0.46,
          locW * 0.3,
          0,
          pH * 0.22,
          -locW * 0.34,
          partDarkMat,
          0xbfdbfe,
          0.4
        );
        // Front rubber-seal lip
        addBoxWithEdges(segGroup, segW, pH * 0.12, locW * 0.12, 0, -pH * 0.06, locW * 0.48, partAccentMat, 0xe0f2fe, 0.35);
        mod1.add(segGroup);
      }

      // Left & Right Fender End-Caps (翼子板翻边封头)
      for (const side of [-1, 1]) {
        addBoxWithEdges(
          mod1,
          pL * 0.04,
          pH * 0.48,
          pW * 0.72,
          side * pL * 0.49,
          pH * 0.08,
          -arcDepth * 0.96,
          partDarkMat,
          0x93c5fd,
          0.55
        );
      }

      // 2 Rows x 9 Columns Slanted Air-Intake Louver Grilles (双排18孔进风格栅)
      const louverSpan = pL * 0.44;
      for (const rowOff of [-pW * 0.1, pW * 0.13]) {
        for (let i = 0; i < 9; i++) {
          const t = -0.5 + i / 8;
          const lx = t * louverSpan;
          const sl = lx / (pL * 0.5);
          const lz = -arcDepth * sl * sl + rowOff;
          const ly = pH * 0.14 * (1 - sl * sl) + pH * 0.12;
          addBoxWithEdges(mod1, pL * 0.028, pH * 0.09, pW * 0.16, lx, ly, lz, holeMat, 0x60a5fa, 0.65);
        }
      }

      // Left & Right Sunken Wiper Spindle Bosses + Thru-Holes (双雨刮主轴台与孔)
      const wiperOuter = Math.max(20 * SCALE, pW * 0.095);
      const wiperInner = wiperOuter * 0.48;
      for (const side of [-1, 1]) {
        const sw = side * 0.56;
        const wx = sw * (pL * 0.5);
        const wz = -arcDepth * sw * sw + pW * 0.08;
        const wy = pH * 0.14 * (1 - sw * sw) + pH * 0.16;
        const boss = new THREE.Mesh(new THREE.CylinderGeometry(wiperOuter, wiperOuter * 1.08, pH * 0.48, 22), partAccentMat);
        boss.position.set(wx, wy, wz);
        mod1.add(boss);
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(wiperInner, wiperInner, pH * 0.52, 16), holeMat);
        hole.position.set(wx, wy + 0.01, wz);
        mod1.add(hole);
      }

      // Underside Structural Spine Rib & Exact N Doghouse Clip Bosses (背面加强筋 + 狗窝卡扣柱)
      const clipCnt = Math.max(4, Math.min(16, params.lifterQty || 8));
      for (let i = 0; i < clipCnt; i++) {
        const t = clipCnt === 1 ? 0.5 : i / (clipCnt - 1);
        const cx = -pL * 0.4 + pL * 0.8 * t;
        const sc = cx / (pL * 0.5);
        const cz = -arcDepth * sc * sc + (i % 2 === 0 ? pW * 0.26 : -pW * 0.24);
        addBoxWithEdges(mod1, 18 * SCALE, 24 * SCALE, 16 * SCALE, cx, -pH * 0.16, cz, partAccentMat, 0x93c5fd, 0.45);
      }
    }

    registerModule(mod1, new THREE.Vector3(0, 0, 0));

    if (params.partOnly) {
      explodablesRef.current = explodables;
      return;
    }

    // ------------------------------------------------------------------
    // MODULE 02: Cavity (Upper) & Core (Lower) Steel Inserts (+stockMargin)
    // ------------------------------------------------------------------
    const cavityMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.55,
      roughness: 0.35,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.55,
      roughness: 0.4,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });

    const mod2Cavity = new THREE.Group();
    const halfBH = bH * 0.5;
    addBoxWithEdges(
      mod2Cavity,
      bL,
      halfBH,
      bW,
      0,
      pH * 0.28 + halfBH * 0.5,
      0,
      cavityMat,
      0xe2e8f0,
      0.55
    );
    registerModule(mod2Cavity, new THREE.Vector3(0, 1.35, 0));

    const mod2Core = new THREE.Group();
    addBoxWithEdges(
      mod2Core,
      bL,
      halfBH,
      bW,
      0,
      -(pH * 0.28 + halfBH * 0.5),
      0,
      coreMat,
      0xcbd5e1,
      0.55
    );
    registerModule(mod2Core, new THREE.Vector3(0, -1.15, 0));

    // ------------------------------------------------------------------
    // MODULE 03: Mold Base Plates + 4 Guide Pillars
    // ------------------------------------------------------------------
    const plateMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.65,
      roughness: 0.3,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.85,
      roughness: 0.2,
    });

    const mod3Upper = new THREE.Group();
    const plateThick = 55 * SCALE;
    const topClampY = pH * 0.28 + halfBH + plateThick * 0.85;
    addBoxWithEdges(mod3Upper, mL, plateThick, mW, 0, topClampY, 0, plateMat, 0x94a3b8, 0.4);
    registerModule(mod3Upper, new THREE.Vector3(0, 2.7, 0));

    const mod3Lower = new THREE.Group();
    const supportY = -(pH * 0.28 + halfBH + plateThick * 0.75);
    addBoxWithEdges(mod3Lower, mL, plateThick, mW, 0, supportY, 0, plateMat, 0x94a3b8, 0.4);
    // Two Spacer Blocks (模脚)
    const spacerH = 140 * SCALE;
    const spacerW = 90 * SCALE;
    const spacerY = supportY - plateThick * 0.5 - spacerH * 0.5;
    addBoxWithEdges(mod3Lower, mL, spacerH, spacerW, 0, spacerY, mW * 0.5 - spacerW * 0.5, plateMat, 0x94a3b8, 0.42);
    addBoxWithEdges(mod3Lower, mL, spacerH, spacerW, 0, spacerY, -(mW * 0.5 - spacerW * 0.5), plateMat, 0x94a3b8, 0.42);
    // Bottom Clamp Plate
    const bottomY = spacerY - spacerH * 0.5 - plateThick * 0.5;
    addBoxWithEdges(mod3Lower, mL, plateThick, mW, 0, bottomY, 0, plateMat, 0x94a3b8, 0.45);
    // 4 Corner Guide Pillars (导柱)
    const pillarH = topClampY - supportY;
    const pillarGeo = new THREE.CylinderGeometry(20 * SCALE, 20 * SCALE, pillarH, 16);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pillar = new THREE.Mesh(pillarGeo.clone(), pillarMat);
        pillar.position.set(sx * (mL * 0.45), (topClampY + supportY) * 0.5, sz * (mW * 0.42));
        mod3Lower.add(pillar);
      }
    }
    registerModule(mod3Lower, new THREE.Vector3(0, -2.15, 0));

    // ------------------------------------------------------------------
    // MODULE 04: Core-Pull Sliders (Hydraulic vs Angle Pin) + Doghouse Lifters
    // ------------------------------------------------------------------
    if (params.effectiveIdx >= 1) {
      const sliderMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        metalness: 0.4,
        roughness: 0.35,
      });
      const hydMat = new THREE.MeshStandardMaterial({
        color: 0x3b82f6,
        metalness: 0.5,
        roughness: 0.3,
      });
      const anglePinMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        metalness: 0.75,
        roughness: 0.2,
      });

      const sW = Math.max(45, params.sliderHeadW) * SCALE;
      const sH = Math.max(36, params.sliderHeadH) * SCALE;
      const sD = Math.min(bW * 0.62, Math.max(90 * SCALE, pW * 0.52));

      for (const side of [-1, 1]) {
        const mod4Side = new THREE.Group();
        const sx = side * (bL * 0.5 + sW * 0.55);
        addBoxWithEdges(mod4Side, sW, sH, sD, sx, 0, 0, sliderMat, 0xfef3c7, 0.65);

        if (params.sliderIsHyd) {
          // Hydraulic Cylinder housing + silver piston rod
          const cylLen = 140 * SCALE;
          const rodLen = 60 * SCALE;
          const rod = new THREE.Mesh(
            new THREE.CylinderGeometry(14 * SCALE, 14 * SCALE, rodLen, 16),
            pillarMat
          );
          rod.rotation.z = Math.PI / 2;
          rod.position.set(sx + side * (sW * 0.5 + rodLen * 0.5), 0, 0);
          mod4Side.add(rod);

          const body = new THREE.Mesh(
            new THREE.CylinderGeometry(32 * SCALE, 32 * SCALE, cylLen, 20),
            hydMat
          );
          body.rotation.z = Math.PI / 2;
          body.position.set(sx + side * (sW * 0.5 + rodLen + cylLen * 0.5), 0, 0);
          mod4Side.add(body);
        } else {
          // Tilted Angle Pin (斜导柱)
          const pinLen = 160 * SCALE;
          const pin = new THREE.Mesh(
            new THREE.CylinderGeometry(12 * SCALE, 12 * SCALE, pinLen, 14),
            anglePinMat
          );
          const rad = (params.sliderAngleDeg * Math.PI) / 180;
          pin.rotation.z = -side * rad;
          pin.position.set(sx - side * (sW * 0.1), sH * 0.7, 0);
          mod4Side.add(pin);
        }
        registerModule(mod4Side, new THREE.Vector3(side * 1.45, 0.1, 0));
      }

      // Doghouse Lifters (斜顶) arrayed along front/rear underside
      if (params.lifterQty > 0) {
        const mod4Lifters = new THREE.Group();
        const lifterMat = new THREE.MeshStandardMaterial({
          color: 0x14b8a6,
          metalness: 0.45,
          roughness: 0.3,
        });
        const span = pL * 0.82;
        for (let i = 0; i < params.lifterQty; i++) {
          const t = params.lifterQty === 1 ? 0.5 : i / (params.lifterQty - 1);
          const lx = -span / 2 + span * t;
          const lz = i % 2 === 0 ? pW * 0.36 : -pW * 0.36;
          // Head
          addBoxWithEdges(
            mod4Lifters,
            24 * SCALE,
            24 * SCALE,
            22 * SCALE,
            lx,
            -pH * 0.36,
            lz,
            lifterMat,
            0x99f6e4,
            0.5
          );
          // Angled stem down to ejector plate
          const stemLen = 180 * SCALE;
          const stem = new THREE.Mesh(
            new THREE.BoxGeometry(12 * SCALE, stemLen, 12 * SCALE),
            lifterMat
          );
          stem.rotation.x = i % 2 === 0 ? 0.14 : -0.14;
          stem.position.set(lx, -pH * 0.36 - stemLen * 0.5, lz + (i % 2 === 0 ? 12 : -12) * SCALE);
          mod4Lifters.add(stem);
        }
        registerModule(mod4Lifters, new THREE.Vector3(0, -0.85, 0.65));
      }
    }

    // ------------------------------------------------------------------
    // MODULE 05: Ejection System (Emerald Ejector Plate + Pins)
    // ------------------------------------------------------------------
    if (params.effectiveIdx >= 2) {
      const mod5 = new THREE.Group();
      const ejectColor = params.ejectOverLimit ? 0xf43f5e : 0x10b981;
      const ejectMat = new THREE.MeshStandardMaterial({
        color: ejectColor,
        metalness: 0.4,
        roughness: 0.35,
      });
      const pinMat = new THREE.MeshStandardMaterial({
        color: 0x34d399,
        metalness: 0.65,
        roughness: 0.25,
      });

      const ejectPlateW = mW - spacerW * 2.25;
      const ejectPlateL = mL * 0.86;
      const ejectPlateY = bottomY + plateThick * 0.5 + 32 * SCALE + Math.min(50, params.ejectStrokeMm * 0.22) * SCALE;

      addBoxWithEdges(
        mod5,
        ejectPlateL,
        36 * SCALE,
        ejectPlateW,
        0,
        ejectPlateY,
        0,
        ejectMat,
        0xa7f3d0,
        0.55
      );

      // Ejector Pins (radius scaled by pinDiaMm)
      const pinR = Math.max(5, params.pinDiaMm * 0.55) * SCALE;
      const pinH = Math.abs(ejectPlateY) - pH * 0.25;
      const pinCount = 10;
      const pinGeo = new THREE.CylinderGeometry(pinR, pinR, pinH, 12);
      for (let i = 0; i < pinCount; i++) {
        const px = -pL * 0.42 + (pL * 0.84 * i) / (pinCount - 1);
        const pz = i % 2 === 0 ? pW * 0.22 : -pW * 0.22;
        const pin = new THREE.Mesh(pinGeo.clone(), pinMat);
        pin.position.set(px, ejectPlateY + pinH * 0.5, pz);
        mod5.add(pin);
      }

      // 4 Return Pins (复位杆)
      const rpH = Math.abs(ejectPlateY);
      const rpGeo = new THREE.CylinderGeometry(14 * SCALE, 14 * SCALE, rpH, 14);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const rp = new THREE.Mesh(rpGeo.clone(), pillarMat);
          rp.position.set(sx * ejectPlateL * 0.43, ejectPlateY + rpH * 0.5, sz * ejectPlateW * 0.36);
          mod5.add(rp);
        }
      }

      registerModule(mod5, new THREE.Vector3(0, -3.1, 0));
    }

    // ------------------------------------------------------------------
    // MODULE 06: Cooling Waterlines + Inclined Tubes + Baffle Wells
    // ------------------------------------------------------------------
    if (params.effectiveIdx >= 3) {
      const coolR = Math.max(5, params.coolDiaMm * 0.55) * SCALE;
      const linePairs = Math.min(5, Math.max(2, Math.ceil(params.coolLoops / 2)));

      const upperCoolMat = new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        emissive: 0x083344,
        metalness: 0.3,
        roughness: 0.25,
      });
      const lowerCoolMat = new THREE.MeshStandardMaterial({
        color: 0xfb7185,
        emissive: 0x4c0519,
        metalness: 0.3,
        roughness: 0.25,
      });
      const spotfaceMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        metalness: 0.5,
        roughness: 0.3,
      });

      const mod6Upper = new THREE.Group();
      const upperY = pH * 0.45 + halfBH * 0.48;
      for (let i = 0; i < linePairs; i++) {
        const t = linePairs === 1 ? 0.5 : i / (linePairs - 1);
        const cz = -bW * 0.36 + bW * 0.72 * t;
        const tube = new THREE.Mesh(
          new THREE.CylinderGeometry(coolR, coolR, bL * 0.96, 14),
          upperCoolMat
        );
        tube.rotation.z = Math.PI / 2;
        tube.position.set(0, upperY, cz);
        mod6Upper.add(tube);

        if (params.hasSpotface) {
          for (const sx of [-1, 1]) {
            const plug = new THREE.Mesh(
              new THREE.CylinderGeometry(coolR * 1.45, coolR * 1.45, 20 * SCALE, 12),
              spotfaceMat
            );
            plug.rotation.z = Math.PI / 2;
            plug.position.set(sx * (bL * 0.49), upperY, cz);
            mod6Upper.add(plug);
          }
        }
      }
      registerModule(mod6Upper, new THREE.Vector3(0, 1.9, 0));

      const mod6Lower = new THREE.Group();
      const lowerY = -(pH * 0.45 + halfBH * 0.48);
      for (let i = 0; i < linePairs; i++) {
        const t = linePairs === 1 ? 0.5 : i / (linePairs - 1);
        const cz = -bW * 0.34 + bW * 0.68 * t;
        const tube = new THREE.Mesh(
          new THREE.CylinderGeometry(coolR, coolR, bL * 0.96, 14),
          lowerCoolMat
        );
        tube.rotation.z = Math.PI / 2;
        tube.position.set(0, lowerY, cz);
        mod6Lower.add(tube);
      }

      // Inclined Cooling Channels (斜水路)
      if (params.hasInclined) {
        const incMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          metalness: 0.35,
          roughness: 0.25,
        });
        for (const side of [-1, 1]) {
          const inc = new THREE.Mesh(
            new THREE.CylinderGeometry(coolR * 0.88, coolR * 0.88, bW * 0.7, 14),
            incMat
          );
          inc.rotation.x = Math.PI / 2;
          inc.rotation.y = side * 0.45;
          inc.position.set(side * bL * 0.3, lowerY + 12 * SCALE, 0);
          mod6Lower.add(inc);
        }
      }

      // Vertical Baffle Wells (隔水片水井)
      if (params.baffleWellCount > 0) {
        const wellMat = new THREE.MeshStandardMaterial({
          color: 0x22d3ee,
          metalness: 0.35,
          roughness: 0.25,
        });
        for (let i = 0; i < params.baffleWellCount; i++) {
          const t = params.baffleWellCount === 1 ? 0.5 : i / (params.baffleWellCount - 1);
          const wx = -pL * 0.34 + pL * 0.68 * t;
          const well = new THREE.Mesh(
            new THREE.CylinderGeometry(9.5 * SCALE, 9.5 * SCALE, halfBH * 0.72, 12),
            wellMat
          );
          well.position.set(wx, lowerY + halfBH * 0.22, 0);
          mod6Lower.add(well);
        }
      }
      registerModule(mod6Lower, new THREE.Vector3(0, -1.6, 0));
    }

    // ------------------------------------------------------------------
    // MODULE 07: External Hot-Runner Manifold & Valve Nozzles
    // ------------------------------------------------------------------
    if (params.effectiveIdx >= 4) {
      const mod7 = new THREE.Group();
      const hrMat = new THREE.MeshStandardMaterial({
        color: params.isHotRunner ? 0xf97316 : 0x94a3b8,
        metalness: 0.5,
        roughness: 0.3,
      });
      const nozzleMat = new THREE.MeshStandardMaterial({
        color: params.isHotRunner ? 0xfb923c : 0xcbd5e1,
        metalness: 0.6,
        roughness: 0.25,
      });

      const manifoldY = topClampY + plateThick * 0.85;
      const manifoldL = pL * 0.82;
      addBoxWithEdges(
        mod7,
        params.isHotRunner ? manifoldL : 90 * SCALE,
        54 * SCALE,
        95 * SCALE,
        0,
        manifoldY,
        0,
        hrMat,
        0xffedd5,
        0.55
      );

      // Central Sprue Bush (唧嘴)
      const sprue = new THREE.Mesh(
        new THREE.CylinderGeometry(28 * SCALE, 36 * SCALE, 75 * SCALE, 18),
        nozzleMat
      );
      sprue.position.set(0, manifoldY + 55 * SCALE, 0);
      mod7.add(sprue);

      // Exact N-point Valve Nozzles dropping to part top
      const nozTop = manifoldY - 24 * SCALE;
      const nozBot = pH * 0.32;
      const nozH = Math.max(0.2, nozTop - nozBot);
      const nozGeo = new THREE.CylinderGeometry(18 * SCALE, 11 * SCALE, nozH, 16);
      for (let i = 0; i < params.gateCount; i++) {
        const t = params.gateCount === 1 ? 0.5 : i / (params.gateCount - 1);
        const nx = -manifoldL * 0.45 + manifoldL * 0.9 * t;
        const noz = new THREE.Mesh(nozGeo.clone(), nozzleMat);
        noz.position.set(nx, nozBot + nozH * 0.5, 0);
        mod7.add(noz);
      }

      registerModule(mod7, new THREE.Vector3(0, 3.25, 0));
    }

    // ------------------------------------------------------------------
    // MODULE 08: Parting Relief Band + 4 Heavy Eye Bolts + Locking Bars
    // ------------------------------------------------------------------
    if (params.effectiveIdx >= 5) {
      const mod8 = new THREE.Group();
      const reliefMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        metalness: 0.3,
        roughness: 0.35,
        transparent: true,
        opacity: 0.72,
      });

      // Parting relief perimeter bars offset by reliefOffsetMm from workpiece
      const off = params.reliefOffsetMm * SCALE;
      const relL = Math.min(bL - 12 * SCALE, pL + off * 2);
      const relW = Math.min(bW - 12 * SCALE, pW + off * 2);
      const bandT = 10 * SCALE;
      const bandH = 8 * SCALE;
      addBoxWithEdges(mod8, relL, bandH, bandT, 0, 0, relW * 0.5, reliefMat, 0xfef08a, 0.8);
      addBoxWithEdges(mod8, relL, bandH, bandT, 0, 0, -relW * 0.5, reliefMat, 0xfef08a, 0.8);
      addBoxWithEdges(mod8, bandT, bandH, relW, relL * 0.5, 0, 0, reliefMat, 0xfef08a, 0.8);
      addBoxWithEdges(mod8, bandT, bandH, relW, -relL * 0.5, 0, 0, reliefMat, 0xfef08a, 0.8);

      // 4 Heavy Safety Eye Bolts (吊环)
      const eyeMat = new THREE.MeshStandardMaterial({
        color: 0xeab308,
        metalness: 0.65,
        roughness: 0.25,
      });
      const torusGeo = new THREE.TorusGeometry(28 * SCALE, 9 * SCALE, 12, 24);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const ring = new THREE.Mesh(torusGeo.clone(), eyeMat);
          ring.position.set(sx * (mL * 0.36), topClampY + plateThick * 0.5 + 26 * SCALE, sz * (mW * 0.42));
          mod8.add(ring);
        }
      }

      // 2 Orange Safety Locking Bars (锁模片) on front/back side
      const lockMat = new THREE.MeshStandardMaterial({
        color: 0xea580c,
        metalness: 0.35,
        roughness: 0.4,
      });
      for (const sz of [-1, 1]) {
        addBoxWithEdges(
          mod8,
          44 * SCALE,
          160 * SCALE,
          16 * SCALE,
          mL * 0.26,
          0,
          sz * (mW * 0.5 + 10 * SCALE),
          lockMat,
          0xffedd5,
          0.6
        );
      }

      registerModule(mod8, new THREE.Vector3(0, 0.55, 0));
    }

    explodablesRef.current = explodables;
  }, [params]);

  const setCameraPreset = (preset: "iso" | "front" | "top") => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    ctrl.target.set(0, -0.1, 0);
    if (preset === "iso") {
      cam.position.set(6.4, 4.4, 6.2);
    } else if (preset === "front") {
      cam.position.set(0, 0.3, 8.8);
    } else {
      cam.position.set(0.01, 9.6, 0.01);
    }
    ctrl.update();
  };

  if (webglError) {
    return (
      <div className="p-6 text-center text-xs text-amber-300 bg-slate-950/90">
        {webglError}
      </div>
    );
  }

  return (
    <div className="relative bg-[#090f1d] select-none">
      {/* Interactive WebGL Canvas Mount */}
      <div
        ref={mountRef}
        data-testid="ug-mold-3d-canvas"
        className="w-full h-[310px] sm:h-[340px] cursor-grab active:cursor-grabbing"
      />

      {/* Top-Left Live Parameter Badge Overlay */}
      <div className="pointer-events-none absolute top-2.5 left-3 flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className="px-2 py-0.5 rounded bg-slate-900/85 border border-slate-700/80 text-blue-300 font-semibold">
          3D 数字孪生 · 拖拽旋转/缩放
        </span>
        <span className="px-2 py-0.5 rounded bg-indigo-950/90 border border-indigo-500/60 text-indigo-200 font-semibold">
          {params.precisionTierLabel}
        </span>
        <span className="px-2 py-0.5 rounded bg-slate-900/85 border border-slate-700/80 text-slate-300 font-num">
          料块 {Math.round(params.blockL)}×{Math.round(params.blockW)} (+{params.stockMargin}mm)
        </span>
        <span className="px-2 py-0.5 rounded bg-slate-900/85 border border-slate-700/80 text-amber-300 font-num">
          {params.sliderIsHyd ? "液压油缸滑块" : `斜导柱 ${params.sliderAngleDeg}°`} · 斜顶×{params.lifterQty}
        </span>
        <span className="px-2 py-0.5 rounded bg-slate-900/85 border border-slate-700/80 text-cyan-300 font-num">
          水路 Ø{params.coolDiaMm} · {params.gateCount}嘴{params.isHotRunner ? "热流道" : "冷流道"}
        </span>
      </div>

      {/* Top-Right View Preset & Growth Mode Controls */}
      <div className="absolute top-2.5 right-3 flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => setPartOnly((v) => !v)}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-semibold border cursor-pointer transition ${
            partOnly
              ? "bg-emerald-600 border-emerald-400 text-white"
              : "bg-slate-900/85 border-slate-700 text-slate-200 hover:bg-slate-800"
          }`}
          title={`一键隐藏外围模具，单独查看「${params.partName}」3D 部件`}
        >
          <Box className="w-3 h-3" aria-hidden="true" />
          {partOnly ? "显示整套模具" : "只看制品部件"}
        </button>

        {!partOnly && (
          <button
            type="button"
            onClick={() => setShowAllModules((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium border cursor-pointer transition ${
              showAllModules
                ? "bg-blue-600/90 border-blue-400 text-white"
                : "bg-slate-900/85 border-slate-700 text-slate-300 hover:bg-slate-800"
            }`}
            title="切换：预览全套 8 模块装配体 或 按当前选中节点逐级生长"
          >
            <Layers className="w-3 h-3" aria-hidden="true" />
            {showAllModules ? "全套总成" : `生长至 ${selectedNodeId.toUpperCase()}`}
          </button>
        )}

        <button
          type="button"
          onClick={() => setCameraPreset("iso")}
          className="px-2 py-1 rounded text-[10px] bg-slate-900/85 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
        >
          ISO
        </button>
        <button
          type="button"
          onClick={() => setCameraPreset("front")}
          className="px-2 py-1 rounded text-[10px] bg-slate-900/85 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
        >
          正视
        </button>
        <button
          type="button"
          onClick={() => setCameraPreset("top")}
          className="px-2 py-1 rounded text-[10px] bg-slate-900/85 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
        >
          俯视
        </button>
        <button
          type="button"
          onClick={() => {
            setExplodeRatio(0);
            setCameraPreset("iso");
          }}
          title="重置视角与合模"
          className="p-1 rounded bg-slate-900/85 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
        </button>
      </div>

      {/* Bottom Interactive Exploded-View Control Bar & Color Legend */}
      <div className="px-3.5 py-2 bg-slate-900/95 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExplodeRatio((r) => (r > 0.1 ? 0 : 0.78))}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold cursor-pointer transition ${
              explodeRatio > 0.1
                ? "bg-amber-500 text-slate-950 hover:bg-amber-400"
                : "bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700"
            }`}
          >
            {explodeRatio > 0.1 ? (
              <>
                <Box className="w-3 h-3" aria-hidden="true" />
                一键合模装配
              </>
            ) : (
              <>
                <Expand className="w-3 h-3" aria-hidden="true" />
                爆炸拆解视图
              </>
            )}
          </button>

          <label className="inline-flex items-center gap-1.5 text-[10px] text-slate-400">
            <span>爆炸间距</span>
            <input
              aria-label="3D 爆炸拆解间距"
              type="range"
              min={0}
              max={100}
              value={Math.round(explodeRatio * 100)}
              onChange={(e) => setExplodeRatio(Number(e.target.value) / 100)}
              className="w-24 accent-amber-400 cursor-pointer"
            />
            <span className="font-num text-slate-300 w-7">{Math.round(explodeRatio * 100)}%</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-blue-500" />
            制品
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-slate-400" />
            模仁/模架
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-amber-500" />
            滑块/油缸
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-teal-400" />
            斜顶
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-emerald-500" />
            顶出板
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-cyan-400" />
            冷却水路
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-xs bg-orange-500" />
            热流道
          </span>
        </div>
      </div>
    </div>
  );
}
