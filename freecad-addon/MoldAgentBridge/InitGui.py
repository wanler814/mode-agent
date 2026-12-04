# -*- coding: utf-8 -*-
# MoldAgent Studio V6.0 - FreeCAD 1.1 Live Bridge & Parametric Mold Toolbar Addon
# NOTE: FreeCAD executes InitGui.py via exec() without __file__, so never reference __file__ here!
import os
import sys
import traceback
import FreeCAD as App

_BOOT_LOG = r"C:\Users\Public\MoldAgent_FreeCAD\addon_boot.log"


def _log_boot(msg):
    try:
        os.makedirs(os.path.dirname(_BOOT_LOG), exist_ok=True)
        with open(_BOOT_LOG, "a", encoding="utf-8") as f:
            f.write(str(msg) + "\n")
    except Exception:
        pass


_MOD_DIR = os.path.join(App.getUserAppDataDir(), "Mod", "MoldAgentBridge")
if os.path.isdir(_MOD_DIR) and _MOD_DIR not in sys.path:
    sys.path.insert(0, _MOD_DIR)


def _boot_moldagent_bridge():
    try:
        import mold_bridge_core
        mold_bridge_core.start_bridge()
        _log_boot("MoldAgentBridge V6.0 started cleanly.")
    except Exception:
        err = traceback.format_exc()
        _log_boot(err)
        App.Console.PrintError(f"[MoldAgentBridge] Boot error:\n{err}\n")


try:
    from PySide import QtCore
    QtCore.QTimer.singleShot(1500, _boot_moldagent_bridge)
except Exception:
    _boot_moldagent_bridge()
