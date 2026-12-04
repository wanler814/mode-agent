#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ADDON_SRC="${SCRIPT_DIR}/../freecad-addon/MoldAgentBridge"
if [ ! -d "${ADDON_SRC}" ]; then
  ADDON_SRC="${SCRIPT_DIR}/MoldAgentBridge"
fi

if [ ! -f "${ADDON_SRC}/InitGui.py" ]; then
  echo "[ERROR] Cannot locate MoldAgentBridge/InitGui.py" >&2
  exit 1
fi

if [[ "${OSTYPE:-}" == darwin* ]]; then
  MOD_DIRS=("$HOME/Library/Application Support/FreeCAD/v1-1/Mod/MoldAgentBridge" "$HOME/Library/Application Support/FreeCAD/Mod/MoldAgentBridge")
  MACRO_DIRS=("$HOME/Library/Application Support/FreeCAD/v1-1/Macro" "$HOME/Library/Application Support/FreeCAD/Macro")
else
  MOD_DIRS=("$HOME/.local/share/FreeCAD/v1-1/Mod/MoldAgentBridge" "$HOME/.local/share/FreeCAD/Mod/MoldAgentBridge")
  MACRO_DIRS=("$HOME/.local/share/FreeCAD/v1-1/Macro" "$HOME/.local/share/FreeCAD/Macro")
fi

for d in "${MOD_DIRS[@]}"; do
  mkdir -p "$d"
  cp -f "${ADDON_SRC}"/* "$d"/
  echo "[OK] Installed MoldAgentBridge to: $d"
done

for m in "${MACRO_DIRS[@]}"; do
  mkdir -p "$m"
  if [ -f "${ADDON_SRC}/MoldAgent_StartBridge.FCMacro" ]; then
    cp -f "${ADDON_SRC}/MoldAgent_StartBridge.FCMacro" "$m"/
  fi
done

echo "Done! Restart FreeCAD 1.0/1.1 to activate the MoldAgent toolbar."
