# MoldAgentBridge — FreeCAD 1.0 / 1.1 官方标准双向协同插件 (V6.0)

`MoldAgentBridge` 是 **MoldAgent Studio（注塑模具全流程开发智能体）** 的官方 FreeCAD 客户端插件，符合 FreeCAD Addon Manager (`package.xml`) 规范，支持 **Windows / macOS / Linux** 跨机推广安装，可通过纯 HTTP 连接本机、企业局域网或云端部署的 MoldAgent 后端服务。

## 核心能力
- **双向实时审查闭环**：在 FreeCAD 中直接编辑 `00_零件参数总控表 (Spreadsheet)` 并点击 **`🔄 回传 AI 审查并更新 3D`**，自动发往 MoldAgent 确定性规则引擎复核；违规零件在 3D 视口中瞬间**标红（BLOCK）/ 标黄（WARN）**并弹出三按钮快捷修复窗口，网页端免刷新自动同步。
- **零乱码全中文总成 + 规范英文 STEP**：FreeCAD GUI 内呈现清晰中文总成树、8 模块工业配色半透明与 3D 悬浮尺寸标牌；对外导出的 AP214 `.STEP` 自动转为规范英文+精确尺寸命名。
- **跨机器远程协同**：点击工具栏 **`⚙️ 连接服务端`**，输入任意局域网/云端服务地址（如 `http://192.168.1.50:3001`）即可拉取并协同编辑任意工单。

## 安装方式
- **Windows 一键安装**：解压后右键运行 `install-freecad-addon.ps1`（自动识别 FreeCAD `v1-1` / `Mod` 目录并安装快捷激活宏）。
- **macOS / Linux 一键安装**：终端执行 `bash install-freecad-addon.sh`。
- **手动安装**：将整个 `MoldAgentBridge` 文件夹复制到 FreeCAD 用户目录的 `Mod/` 下（Windows 1.1 为 `%APPDATA%\FreeCAD\v1-1\Mod\MoldAgentBridge`），重启 FreeCAD 即可在顶部看到 **MoldAgent 模具协同** 工具栏。
