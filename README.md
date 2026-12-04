# MoldAgent Studio (V6.0) — 汽车注塑模具全流程开发智能体与 CAD 双向协同插件平台

> **工业级注塑模具开发 AI Agent（以汽车前风窗通风盖板/前窗盖为旗舰样板）**：将模具工程经验沉淀为 **100% 确定性物理计算与规则红线引擎**、**6 大系统级步进状态机与增量重算**、**人机协同审批与行为级持续学习（Continual Learning）**，并打通 **网页 3D 数字孪生 + FreeCAD 1.1 官方标准双向插件（`MoldAgentBridge`） + UG NX Open / CATIA V5 工程交付闭环**。

---

## 一、核心亮点一览

1. **6 大系统步进状态机（对齐赛题 5 大核心工程阶段 + 工业实操细化）**
   - `01 成型与分型分模（DFM/放缩/AI 分模排错/模架）` → `02 抽芯系统（滑块油缸与斜导柱/狗窝斜顶）` → `03 顶出系统（全模唯一共用顶距反算/倾角红线）` → `04 冷却系统（水路 2D-3D/随形斜水路/隔水片水井）` → `05 浇注外部接口（外部热流道假体/顺序阀）` → `06 排气收尾与交付（先避空后排气/钢材选型/全流程 BOM）`。
2. **确定性规则引擎 + 双轨参数提取（零数学幻觉）**
   - 所有收缩放缩、厚薄比、拔模斜度、顶距反算倾角（$\beta = \arctan(S/H) \le 12^\circ$）、水路安全避让（$\ge 8\text{ mm}$）、寿命钢材升级（$>50$ 万模次 $\to$ H13）均由 TypeScript 确定性规则引擎计算，每个结论均带可溯源公式卡片与 `PASS / WARN / BLOCK` 红黄绿直观判定。
   - **支持无 API Key 100% 离线零门槛运行**，也支持在网页右上角热配置任意 OpenAI/DeepSeek/通义千问兼容大模型。
3. **人机协同（HITL）、专家特例反教与行为级持续学习**
   - 缺参拦截表单补全、超红线暂停审批（支持一键采纳整改参数或特批放行）、**「我是专家 · 坚持此改动并教 AI」** 规则特例学习、以及新工艺（如微发泡 MuCell）**从 56% 置信度人工介入 → 92% 绿灯毕业并自动注入工艺策略补丁**的真持续学习闭环。
4. **FreeCAD 1.1 ↔ MoldAgent 双向实时交互 + 可跨机推广官方插件**
   - 网页端内置 Three.js 实时参数化 3D 装配体（支持爆炸拆解与单件切换）+ 2D PMI 参数化工程尺寸图；
   - 官方 FreeCAD Addon Manager 标准插件 **`MoldAgentBridge`**（`package.xml` + `InitGui.py`）：支持局域网/云端纯 HTTP 连接、自动构建流线弧面汽车前窗盖与 OpenCASCADE `Part.cut` 布尔型腔模仁、内置宽列宽 Excel 式 **`00_零件参数总控表`** 与 3D 悬浮尺寸标牌；
   - **真双向审查闭环**：在 FreeCAD 改完表格参数点 **`🔄 回传 AI 审查并更新 3D`**，后端立即复核并将违规 3D 零件标红/标黄告警（附三按钮一键返回改参/看 3D/去网页特批），网页端免刷新自动同步更新！

---

## 二、清晰项目目录结构

```text
mold-agent-studio/
├── package.json                          # Monorepo 根配置（npm workspaces 一键 dev / build / test / pack:addon）
├── .env.example                          # 环境变量模板（可选 LLM API，留空即可离线完整运行）
├── Dockerfile                            # 单容器生产镜像（一键打包前后端对外部署）
├── docker-compose.yml                    # Docker Compose 一键编排
├── shared/                               # 前后端共享 Zod Schema 与强类型契约
│   └── src/schemas.ts
├── knowledge_base/                       # 工业模具工程知识库与持续学习持久化
│   ├── rules_config.json                 # 6 大系统确定性工艺规则、材料库与公差红线配置
│   └── learned_cases.json                # 工程师经验沉淀与行为级策略补丁库（支持 SFT JSONL 导出）
├── backend/                              # Express + TypeScript 确定性工作流引擎与 CAD 桥接服务
│   ├── src/
│   │   ├── server.ts                     # REST + SSE 流式接口、FreeCAD/CATIA 桥接与插件 ZIP 分发
│   │   ├── workflow/                     # 状态机、SSE 流式执行、严守前沿增量重算、快照回溯
│   │   ├── llm/                          # 边界意图守卫、双轨自然语言参数抽取、OpenAI 兼容适配器
│   │   └── engine/                       # node1~node6 确定性引擎、实时渐进 BOM、经验提炼、FreeCAD/CATIA/NX 导出器
│   └── tests/                            # Vitest 端到端回归测试（4 套件共 26 项全绿）
├── frontend/                             # React 19 + TypeScript + Tailwind v4 + Three.js 协同工作台
│   └── src/components/                   # 多行大对话栏、2D PMI + 3D WebGL 视口、三色结论卡片、双引擎 CAD 控制台
├── freecad-addon/MoldAgentBridge/        # 官方标准 FreeCAD 1.0/1.1 双向插件（可独立打包跨机推广）
│   ├── package.xml                       # FreeCAD Addon Manager 标准元数据
│   ├── InitGui.py                        # FreeCAD 启动引导
│   ├── mold_bridge_core.py               # 7 按钮中文工具栏 + HTTP 双向审查闭环 + 3D 变色告警
│   └── MoldAgent_StartBridge.FCMacro     # 免重启一键激活快捷宏
├── scripts/                              # 跨平台一键安装与插件打包脚本
│   ├── pack-freecad-addon.mjs            # 零依赖打包 MoldAgentBridge-FreeCAD-Addon.zip
│   ├── install-freecad-addon.ps1         # Windows 一键安装插件
│   └── install-freecad-addon.sh          # macOS / Linux 一键安装插件
└── docs/                                 # 挑战赛全套交付文档
    ├── ARCHITECTURE_AND_TROUBLESHOOTING.md   # 架构选型与排错复盘文档（Markdown）
    ├── ARCHITECTURE_AND_TROUBLESHOOTING.html # 同上精排可一键打印为 1~2 页 PDF 版本
    ├── DEMO_VIDEO_SCRIPT.md                  # 3~5 分钟实机录屏分镜脚本
    └── DEFENSE_AND_EDGE_CASES_GUIDE.md       # 现场答辩高频追问与 30% 边缘用例压测手册
```

---

## 三、环境要求与一键启动

### 1. 环境依赖
- **Node.js** `>= 20.0`（附带 `npm >= 10`）
- 可选：**FreeCAD 1.0 / 1.1**（用于本机实模 B-Rep 布尔拆模与 3D 双向联动；未安装时网页端仍可正常使用 Three.js 3D 数字孪生与脚本下载）
- 依赖清单详见：[package.json](./package.json)、[backend/package.json](./backend/package.json)、[frontend/package.json](./frontend/package.json)

### 2. 本地一键启动（开发/演示模式）
```bash
# 1. 复制环境变量模板（可选：留空即可 100% 离线运行）
cp .env.example .env

# 2. 安装 Monorepo 全部依赖
npm install

# 3. 启动前后端协同服务（后端 http://127.0.0.1:3001 + 前端 http://localhost:5173）
npm run dev
```

### 3. 全量构建与自动化回归测试（26 项全绿）
```bash
npm run build
npm run test
```

### 4. 企业级 Docker 一键部署（跨机器团队推广）
```bash
docker compose up -d --build
# 部署后单端口同时提供网页工作台与 API：http://<服务器IP>:3001
```

---

## 四、FreeCAD 官方插件跨机推广与安装指南

任意设计师电脑只需 3 步即可接入团队部署的 MoldAgent Studio：
1. **获取插件包**：直接从网页端 `直连本机 FreeCAD` 弹窗点击 **`下载跨机插件包 (.zip)`**（或执行 `npm run pack:addon` 生成 `exports/MoldAgentBridge-FreeCAD-Addon.zip`）；
2. **一键安装**：
   - Windows：解压后右键运行 `install-freecad-addon.ps1`；
   - macOS / Linux：终端执行 `bash install-freecad-addon.sh`；
3. **跨机双向联动**：重启 FreeCAD 1.0/1.1 → 点击顶部工具栏 **`⚙️ 连接服务端`** 输入团队后端地址（如 `http://192.168.1.50:3001`）拉取工单 → 在 **`📊 参数总控表`** 修改长/宽/高/壁厚/顶距/水路等任意参数 → 点 **`🔄 回传 AI 审查并更新 3D`** 即可完成双向红黄绿实时审查！

---

## 五、挑战赛交付文档索引
- **架构选型与排错复盘（1~2 页）**：[docs/ARCHITECTURE_AND_TROUBLESHOOTING.md](./docs/ARCHITECTURE_AND_TROUBLESHOOTING.md) | 精排打印 PDF 版：[docs/ARCHITECTURE_AND_TROUBLESHOOTING.html](./docs/ARCHITECTURE_AND_TROUBLESHOOTING.html)
- **3~5 分钟实机录屏分镜脚本**：[docs/DEMO_VIDEO_SCRIPT.md](./docs/DEMO_VIDEO_SCRIPT.md)
- **现场答辩与 30% 边缘用例压测手册**：[docs/DEFENSE_AND_EDGE_CASES_GUIDE.md](./docs/DEFENSE_AND_EDGE_CASES_GUIDE.md)
