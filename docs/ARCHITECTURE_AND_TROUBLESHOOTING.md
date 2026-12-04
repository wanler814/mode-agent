# MoldAgent Studio — 架构选型与排错复盘文档（赛题一：工业注塑模具全流程开发智能体）

> **定位**：面向汽车大型外饰件（旗舰样板：汽车前风窗通风盖板/前窗盖）的 **工业级注塑模具全流程开发智能体与 CAD 双向协同插件平台**。严格遵循「**LLM 负责语义理解与经验提炼，确定性引擎负责物理计算与红线裁决**」的工业零幻觉架构，实现从自然语言需求 → 6 大系统工程表单 → 网页 3D 数字孪生 → **FreeCAD 1.1 真实 B-Rep 布尔拆模与双向实时审查** 的端到端闭环。

---

## 一、模具工程知识来源整理（5 大核心阶段 → 6 大工业子系统映射）

所有物理公式与红线阈值均结构化沉淀于 `knowledge_base/rules_config.json`，实现每一条输出均带公式溯源卡片（`FormulaTrace`），严禁大模型自由编造参数：

| 赛题核心阶段 | 本系统对应节点 | 工业知识与标准来源 | 关键确定性规则与工程红线 |
| :--- | :--- | :--- | :--- |
| **阶段 1：产品 DFM 与放缩分模** | `01 成型与分型分模` | 主机厂汽车外饰 DFM 规范、DIN 16742 公差、HASCO/LKM/DME 模架标准、PP+EPDM-TD20 物性表 | 各向异性放缩（流向 0.9% / 垂直向 1.15%）、厚薄比 $\le 1.5:1$、咬花皮纹拔模斜度 $\ge 4.25^\circ$、料块单边余量 $\ge +50\text{ mm}$、CNC 加工公差 $= 1/3$ 制品公差、AI 分模缝隙诊断（替代人工二分法） |
| **阶段 2：侧抽芯机构设计** | `02 抽芯系统` | UG 维特（VTE）/ 燕秀外挂标准、汽车前窗盖狗窝（Doghouse）卡扣模具设计规范 | 侧向抽芯行程 $S = D + 3\text{ mm}$、滑块驱动选型（深腔/长行程优先液压油缸，常规用 $18^\circ\sim22^\circ$ 斜导柱）、16 组内部狗窝卡扣匹配独立斜顶与防干涉间距校核 |
| **阶段 3：顶出系统运动校核** | `03 顶出系统` | 汽车大型注塑模顶出平衡与斜顶运动学规范 | **全模唯一共用顶出距离** $H_{\text{eject}}$ 反算每组斜顶倾角 $\beta = \arctan(S/H) \le 12^\circ$（超 $12^\circ$ 红线 `BLOCK` 阻断）；顶距上限 $\le 160\text{ mm}$（超限 `WARN`）；主力顶杆 $\ge \varnothing 12/\varnothing 16\text{ mm}$ |
| **阶段 4：随形冷却与热平衡** | `04 冷却系统` | 注塑模热平衡经验公式、深孔钻加工与水井隔水片规范 | 水路孔径（$\varnothing 8.5/\varnothing 11.5/\varnothing 15\text{ mm}$）、距胶 $1.5D\sim2D$、距间 $3D\sim4D$、与顶杆/滑块安全避让 $\ge 8\text{ mm}$（红线 `BLOCK`）、深腔区域自动派生黄铜隔水片水井与随形斜水路 |
| **阶段 5：浇注热流道与交付 BOM** | `05 浇注外部接口` + `06 排气收尾与交付` | 针阀式热流道流长比（$L/t$）规范、模具寿命钢材选型标准、分型面「先避空后排气」工艺 | 外部供应商热流道假体占位 + 顺序阀控；**先切分型面避空（距产品 30/55mm 切 1mm）→ 再开一级排气 $2\sim3$ 丝**；年产 $\times$ 年限 $>50$ 万模次自动升级 H13（HRC 48~52）；全流程渐进式 BOM 审签表与 NX/CATIA/FreeCAD 实模交付 |

---

## 二、技术架构选型与状态机流转图

### 核心架构选型理由
1. **确定性规则引擎 + 双轨 LLM 架构（TypeScript Monorepo：`shared / backend / frontend`）**：LLM 仅用于自然语言参数抽取与经验草稿提炼；当无 API Key 或处于工厂内网离线环境时，本地正则/词典双轨抽取 + 确定性引擎保证 **100% 离线零门槛可用、零计算幻觉**。
2. **SSE 实时流式推送 + 严格前沿增量重算**：按步进模式逐系统产出独立表单与 `ReasoningStep` 推理轨迹，人工局部改参时通过 `getExecutedFrontierIndex()` 锁定上游、仅重算「改参节点 → 已执行前沿」，避免破坏上游审定结论或越界偷跑下游节点。
3. **浏览器 3D（Three.js）+ FreeCAD 1.1 官方插件（`MoldAgentBridge`）双端联动**：通过标准 `package.xml` 插件与纯 HTTP 协议实现跨机器推广，设计师在 FreeCAD 改完 `00_零件参数总控表` 可一键回传 AI 复核并在 3D 视口标红/标黄告警。

### 状态机流转图（Mermaid）

```mermaid
stateDiagram-v2
    [*] --> IntentGuard: 自然语言/多行图纸参数输入
    IntentGuard --> BlockedOutOfScope: 越界/未收录树脂/闲聊拦截
    IntentGuard --> DualTrackExtract: 工业注塑需求放行
    DualTrackExtract --> MissingFieldsHITL: 关键必填参数缺失
    MissingFieldsHITL --> Node1_DFM: 工程师表单补全恢复
    DualTrackExtract --> Node1_DFM: 参数完整

    state "6大系统步进工作流 (支持快照回溯与增量重算)" as Pipeline {
        Node1_DFM --> Node2_CorePull: 确认/推进
        Node2_CorePull --> Node3_Ejection: 确认/推进
        Node3_Ejection --> Node4_Cooling: 确认/推进
        Node4_Cooling --> Node5_Gating: 确认/推进
        Node5_Gating --> Node6_Delivery: 确认/推进
    }

    Pipeline --> RiskApprovalHITL: 触发BLOCK红线 / 新工艺低置信度(56%)
    RiskApprovalHITL --> Pipeline: 一键采纳整改参数 / 特批放行并反教经验库
    Pipeline --> ExpertRuleOverride: 专家坚持改动 (override-rule)
    ExpertRuleOverride --> ContinualLearningKB: 写入毕业特例/策略补丁(92%绿灯)
    ContinualLearningKB --> Pipeline: 后续工单自动生效

    Node6_Delivery --> FreeCADBidirectional: 推送至 FreeCAD 1.1 真实B-Rep布尔拆模
    FreeCADBidirectional --> IncrementalRecalc: FreeCAD总控表改参 -> HTTP pull-back
    IncrementalRecalc --> FreeCADBidirectional: 返回PASS/WARN/BLOCK + 3D红黄告警 + 网页免刷新同步
```

---

## 三、人机协同（HITL）与行为级持续学习机制

1. **三类精准人工介入断点**：① **缺参中断**（动态表单补齐后原地恢复，无需重输）；② **红线阻断审批**（提供「一键采纳推荐整改参数打回重算」与「填写理由特批放行」双轨）；③ **分模排错人工可控**（每处缝隙均支持自选修补方式/缝合公差、查看改动前后对比并撤销）。
2. **「专家反教 AI」与行为级持续学习闭环**：
   - 当资深工程师的合理改动与静态规范冲突时，点击 **「我是专家 · 坚持此改动并教 AI」**（`POST /api/sessions/:id/override-rule`），系统写入规则豁免并持久化至 `learned_cases.json`，下次同类车型自动绿灯放行；
   - 新工艺（如微发泡 MuCell）首次遇到时按 56% 低置信度暂停请专家把关，专家确认并沉淀 `policyPatch` 后，**第二次同类需求自动以 92% 置信度绿灯毕业**，并在 Node 6 自动覆写排气深度为 `2.5–3 丝`，同时支持一键导出标准 **SFT JSONL 训练集**。

---

## 四、开发过程中的 3 个典型 Bad Case 与代码/架构级修复复盘

### Bad Case #1：非法物理参数覆写导致审批死锁 & 局部改参越界重算未执行节点
- **现象**：测试将最大壁厚改为小于最小壁厚（`maxWall < minWall`）时，旧状态机直接抛 500 或陷入审批死循环；在仅执行到 `Node 2` 的步进状态下微调 `Node 1` 参数时，引擎一口气把尚未评审的 `Node 3~6` 全部跑完，破坏了三方评审节奏。
- **架构/代码级修复**：
  1. 在 `backend/src/workflow/incrementalRecalc.ts` 引入 `assertPositiveFinite()` 与物理不变量前置校验，返回结构化 HTTP 400 可恢复错误而非死锁；
  2. 新增 `getExecutedFrontierIndex()` 严格截断增量重算边界，仅重算 `[triggeredNodeId .. executedFrontier]`，锁定上游已审节点并输出带 `PASS / WARN / BLOCK` 判定依据的 `RecalcDiff`。

### Bad Case #2：新工艺持续学习仅做“文本检索”不改变决策行为 & 专家经验被静态红线误拦
- **现象**：早期版本将专家经验存入 JSON 后，再次遇到微发泡（MuCell）或本厂激光蚀纹 $3.5^\circ$ 拔模特例时，RAG 虽在对话里引用了经验文本，但确定性引擎仍照旧触发 `BLOCK`/`WARN` 拦截，沦为“假学习”。
- **架构/代码级修复**：
  1. 在 `backend/src/engine/novelCaseReasoner.ts` 与 `streamRunner.ts` 中解耦「草稿检索」与「毕业特例判定」：优先匹配 `graduated: true` 案例并提取结构化 `policyPatch`（如 `ventingPrimaryDepthSi: [2.5, 3]`），直接注入下游确定性引擎参数覆写层；
  2. 新增 `applyExpertRuleOverride()`（`POST /api/sessions/:id/override-rule`），将专家签字豁免同时转化为当期 `PASS` 放行与长期知识库特例规则（已由 `api.test.ts` V3.2 & V4.2 自动化测试固化回归）。

### Bad Case #3：FreeCAD 1.1 端到端集成中的 4 重底层环境深坑（中文路径、无头隐藏、STEP 乱码、Qt6 插件加载）
- **现象**：实机对接 Windows 中文用户名环境下的 FreeCAD 1.1 时连续暴露 4 个工程级故障：① `freecadcmd.exe` 传入含中文路径参数直接 `Application unexpectedly terminated`；② 无头保存的 `.FCStd` 缺 GUI 初始化数据，桌面打开后模型树全灰隐藏；③ AP214 `.STEP` 不支持 UTF-8 导致中文零件名乱码（`Ã¦Â±Â½`）；④ FreeCAD 以 `exec()` 加载 `InitGui.py` 时无 `__file__` 且 Qt6 下 `QAction` 从 `QtWidgets` 迁移至 `QtGui` 导致插件静默失败。
- **架构/代码级修复**：
  1. 后端编译内核统一改用 FreeCAD 自带 `bin/python.exe`（`PYTHONUTF8=1` 全 Unicode 兼容），1.4~4 秒稳定完成 OpenCASCADE 9 截面放样弧面前窗盖 + `Part.cut` 布尔型腔拆模；
  2. 导出 `.STEP` 时自动临时切换为规范 ASCII+精确尺寸命名（如 `01_CowlGrille_1594x298x111_T2.5mm`）彻底根除乱码；
  3. 研发官方标准 `MoldAgentBridge` 插件（`package.xml` + 无 `__file__` 的 `InitGui.py` + `QtGui.QAction` 兼容层），在 FreeCAD 桌面 GUI 环境原生建树（全中文无乱码 + 8 模块彩色半透明 + 自动宽列宽 `00_零件参数总控表` + 3D 尺寸标牌），并通过纯 HTTP `pull-back` 接口实现 **FreeCAD 改参 → AI 复核 → 违规 3D 零件变红/黄告警 + 三按钮跳转改参 + 网页免刷新同步** 的跨机双端闭环（26 / 26 自动化测试全绿验证）。
