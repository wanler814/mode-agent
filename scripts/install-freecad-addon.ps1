# MoldAgentBridge FreeCAD Addon One-Click Installer (Windows)
$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AddonSrc = Join-Path $ScriptDir "..\freecad-addon\MoldAgentBridge"
if (-not (Test-Path $AddonSrc)) {
  $AddonSrc = Join-Path $ScriptDir "MoldAgentBridge"
}
if (-not (Test-Path (Join-Path $AddonSrc "InitGui.py"))) {
  Write-Error "未找到 MoldAgentBridge 插件源码目录，请在解压目录中运行本脚本。"
  exit 1
}

$Targets = @(
  (Join-Path $env:APPDATA "FreeCAD\v1-1\Mod\MoldAgentBridge"),
  (Join-Path $env:APPDATA "FreeCAD\Mod\MoldAgentBridge")
)
$MacroTargets = @(
  (Join-Path $env:APPDATA "FreeCAD\v1-1\Macro"),
  (Join-Path $env:APPDATA "FreeCAD\Macro")
)

foreach ($dst in $Targets) {
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item (Join-Path $AddonSrc "*") $dst -Force
  Write-Host "[OK] 已安装插件到: $dst" -ForegroundColor Green
}

foreach ($mdst in $MacroTargets) {
  New-Item -ItemType Directory -Force -Path $mdst | Out-Null
  $macroFile = Join-Path $AddonSrc "MoldAgent_StartBridge.FCMacro"
  if (Test-Path $macroFile) {
    Copy-Item $macroFile $mdst -Force
  }
}

Write-Host ""
Write-Host "安装完成！请重启 FreeCAD 1.0/1.1，窗口顶部将自动出现「MoldAgent 模具协同」7 按钮中文工具栏。" -ForegroundColor Cyan
Write-Host "跨机使用时点击「⚙️ 连接服务端」输入团队 MoldAgent 后端 URL 即可实时联动！" -ForegroundColor Cyan
