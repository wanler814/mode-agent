# -*- coding: utf-8 -*-
# MoldAgent Studio V6.0 — FreeCAD 1.1 Bidirectional HTTP Review & Live Bridge Addon
import os
import json
import time
import webbrowser
import urllib.request
import urllib.error
import importlib.util
import FreeCAD as App
import FreeCADGui as Gui
from PySide import QtCore, QtGui, QtWidgets

QActionCls = getattr(QtGui, "QAction", None) or getattr(QtWidgets, "QAction", None)

PUBLIC_DIR = r"C:\Users\Public\MoldAgent_FreeCAD"
REQ_FILE = os.path.join(PUBLIC_DIR, "live_sync_request.json")
ACK_FILE = os.path.join(PUBLIC_DIR, "live_sync_ack.json")
HEARTBEAT_FILE = os.path.join(PUBLIC_DIR, "addon_heartbeat.json")
CFG_FILE = os.path.join(PUBLIC_DIR, "bridge_config.json")

_STATE = {
    "started": False,
    "timer": None,
    "toolbar": None,
    "last_request_id": None,
    "last_builder_path": None,
    "last_builder_mod": None,
    "last_heartbeat_ts": 0.0,
    "server_url": "http://127.0.0.1:3001",
    "session_id": "",
}


def _write_json(path, data):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except Exception:
        pass


def _load_saved_config():
    if not os.path.exists(CFG_FILE):
        return
    try:
        with open(CFG_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if data.get("serverUrl"):
            _STATE["server_url"] = str(data["serverUrl"]).rstrip("/")
        if data.get("sessionId"):
            _STATE["session_id"] = str(data["sessionId"])
    except Exception:
        pass


def _save_config():
    _write_json(
        CFG_FILE,
        {
            "serverUrl": _STATE["server_url"],
            "sessionId": _STATE["session_id"],
            "updatedAt": time.time(),
        },
    )


def _http_json(url, method="GET", payload=None, timeout=15):
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw)


def _http_text(url, timeout=15):
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8")


def _load_builder_module(script_path):
    spec = importlib.util.spec_from_file_location("moldagent_live_builder", script_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load builder script: {script_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    _STATE["last_builder_path"] = script_path
    _STATE["last_builder_mod"] = mod
    return mod


def _load_builder_from_source(code_str):
    os.makedirs(PUBLIC_DIR, exist_ok=True)
    target = os.path.join(PUBLIC_DIR, "live_build.py")
    with open(target, "w", encoding="utf-8") as f:
        f.write(code_str)
    return _load_builder_module(target)


def _get_builder_module():
    if _STATE["last_builder_mod"] is not None:
        return _STATE["last_builder_mod"]
    default_script = os.path.join(PUBLIC_DIR, "live_build.py")
    if os.path.exists(default_script):
        return _load_builder_module(default_script)
    return None


def _focus_main_window():
    try:
        mw = Gui.getMainWindow()
        if mw:
            if mw.isMinimized():
                mw.showNormal()
            mw.raise_()
            mw.activateWindow()
    except Exception:
        pass


def _fit_iso_view():
    try:
        ad = Gui.activeDocument()
        if ad and ad.activeView():
            ad.activeView().viewIsometric()
            ad.activeView().fitAll()
    except Exception:
        pass


def _activate_3d_view(doc=None):
    """Switches the active MDI subwindow in FreeCAD from Spreadsheet back to the 3D Model View tab and fits Isometric."""
    try:
        mw = Gui.getMainWindow()
        if mw is not None:
            mdi = mw.findChild(QtWidgets.QMdiArea)
            if mdi is not None:
                for sub in mdi.subWindowList():
                    title = sub.windowTitle() or ""
                    if "MoldParamsSheet" not in title and "总控表" not in title and "开始" not in title:
                        mdi.setActiveSubWindow(sub)
                        break
    except Exception:
        pass
    _fit_iso_view()


def _resolve_connection(doc=None):
    server_url = _STATE["server_url"]
    session_id = _STATE["session_id"]
    if doc is not None:
        if doc.Meta.get("MoldAgent_ServerUrl"):
            server_url = str(doc.Meta.get("MoldAgent_ServerUrl")).rstrip("/")
        if doc.Meta.get("MoldAgent_SessionId"):
            session_id = str(doc.Meta.get("MoldAgent_SessionId"))
    return server_url, session_id


def action_open_spreadsheet():
    doc = App.activeDocument()
    if doc is None:
        QtWidgets.QMessageBox.information(
            Gui.getMainWindow(),
            "MoldAgent 模具协同",
            "当前暂无已同步的模具文档。请先在网页工作台点击「一键组装」或点工具栏「⚙️ 连接服务端」。",
        )
        return
    sheet = doc.getObject("MoldParamsSheet")
    if sheet is None:
        QtWidgets.QMessageBox.information(
            Gui.getMainWindow(),
            "MoldAgent 模具协同",
            "当前文档未包含「00_零件参数总控表」。请重新从服务端同步最新模型。",
        )
        return
    try:
        Gui.Selection.clearSelection()
        Gui.Selection.addSelection(sheet)
        gdoc = Gui.getDocument(doc.Name)
        gobj = gdoc.getObject(sheet.Name) if gdoc else None
        if gobj is not None:
            gobj.doubleClicked()
    except Exception as exc:
        App.Console.PrintError(f"[MoldAgentBridge] Open spreadsheet error: {exc}\n")


def _read_float_from_sheet(sheet, alias, fallback):
    try:
        val = sheet.get(alias)
        return float(val)
    except Exception:
        return float(fallback)


def action_pullback_review_and_rebuild(override_mode=None):
    """
    Bidirectional Review Loop:
    1. Reads user edits from 00_零件参数总控表 (Spreadsheet)
    2. Sends HTTP POST /api/sessions/:id/freecad/pull-back to MoldAgent Studio backend
    3. Backend re-runs deterministic engineering review & updates Web UI automatically
    4. FreeCAD rebuilds the 3D mold in-place with RED/AMBER alert coloring on violated parts
       + floating 3D verdict banner + interactive review feedback dialog!
    """
    doc = App.activeDocument()
    if doc is None:
        QtWidgets.QMessageBox.information(
            Gui.getMainWindow(),
            "MoldAgent 模具协同",
            "请先同步模具文档（网页一键推送或点「⚙️ 连接服务端」拉取工单）。",
        )
        return

    server_url, session_id = _resolve_connection(doc)
    raw_cfg = doc.Meta.get("MoldAgent_ConfigJson", "")
    try:
        cfg = json.loads(raw_cfg) if raw_cfg else {}
    except Exception:
        cfg = {}

    sheet = doc.getObject("MoldParamsSheet")
    payload = {}
    if sheet is not None:
        payload = {
            "partL": _read_float_from_sheet(sheet, "PartL", cfg.get("partL", 1594.0)),
            "partW": _read_float_from_sheet(sheet, "PartW", cfg.get("partW", 298.0)),
            "partH": _read_float_from_sheet(sheet, "PartH", cfg.get("partH", 111.0)),
            "wallT": _read_float_from_sheet(sheet, "WallT", cfg.get("wallT", 2.5)),
            "stockMargin": _read_float_from_sheet(sheet, "StockMargin", cfg.get("stockMargin", 50.0)),
            "sliderHeadW": _read_float_from_sheet(sheet, "SliderW", cfg.get("sliderHeadW", 86.0)),
            "lifterQty": int(round(_read_float_from_sheet(sheet, "LifterQty", cfg.get("lifterQty", 16)))),
            "sharedEjectMm": _read_float_from_sheet(sheet, "EjectStroke", cfg.get("sharedEjectMm", 118.0)),
            "coolDiaMm": _read_float_from_sheet(sheet, "CoolDia", cfg.get("coolDiaMm", 15.0)),
            "coolLoops": int(round(_read_float_from_sheet(sheet, "CoolLoops", cfg.get("coolLoops", 14)))),
            "gateCount": int(round(_read_float_from_sheet(sheet, "GateCount", cfg.get("gateCount", 5)))),
            "reliefOffsetMm": _read_float_from_sheet(sheet, "ReliefOffset", cfg.get("reliefOffsetMm", 55.0)),
            "openFactorOverride": _read_float_from_sheet(sheet, "OpenFactor", 1.0),
        }

    target_mode = override_mode or doc.Meta.get("MoldAgent_AssemblyMode", "open_showcase")
    payload["assemblyMode"] = target_mode
    if override_mode is not None:
        payload["openFactorOverride"] = 1.0 if override_mode == "open_showcase" else 0.0

    # Try live HTTP bidirectional AI review first!
    if server_url and session_id:
        try:
            url = f"{server_url}/api/sessions/{session_id}/freecad/pull-back"
            resp = _http_json(url, method="POST", payload=payload, timeout=20)
            res = resp.get("result") or {}
            updated_script = res.get("updatedScript")
            if updated_script:
                mod = _load_builder_from_source(updated_script)
                next_cfg = dict(mod.DEFAULT_CFG)
                next_cfg["openFactorOverride"] = payload.get(
                    "openFactorOverride", 1.0 if target_mode == "open_showcase" else 0.0
                )
                next_cfg["fcstdOutPath"] = ""
                next_cfg["stepOutPath"] = ""
                mod.build_mold_assembly(next_cfg, existing_doc=doc)
                _fit_iso_view()

            verdict = res.get("verdict", "PASS")
            v_title = res.get("verdictTitle", "AI 审查完成")
            reasons = res.get("reasons") or []
            changes = res.get("changedFields") or []
            msg_lines = [v_title]
            if changes:
                msg_lines.append("\n已同步至审查系统的修改：")
                msg_lines.extend([f"• {c}" for c in changes])
            if reasons:
                msg_lines.append("\nAI 工程判定依据：")
                msg_lines.extend([f"📌 {r}" for r in reasons])
            msg_lines.append("\n（网页工作台已同步刷新最新审查结论、KPI 与实时 BOM 表！）")
            full_msg = "\n".join(msg_lines)

            if override_mode is None:
                mw = Gui.getMainWindow()
                box = QtWidgets.QMessageBox(mw)
                if verdict == "BLOCK":
                    box.setIcon(QtWidgets.QMessageBox.Critical)
                    box.setWindowTitle("MoldAgent AI 审查 · ❌ 触发红线阻断")
                elif verdict == "WARN":
                    box.setIcon(QtWidgets.QMessageBox.Warning)
                    box.setWindowTitle("MoldAgent AI 审查 · ⚠️ 存在工程警示")
                else:
                    box.setIcon(QtWidgets.QMessageBox.Information)
                    box.setWindowTitle("MoldAgent AI 审查 · ✅ 合规通过")
                box.setText(full_msg)

                btn_edit = box.addButton("✏️ 返回修改参数表", QtWidgets.QMessageBox.AcceptRole)
                btn_view3d = box.addButton("👁️ 查看 3D 实时模型", QtWidgets.QMessageBox.ActionRole)
                btn_web = box.addButton("🌐 打开网页工作台复核/特批", QtWidgets.QMessageBox.ActionRole)
                box.setDefaultButton(btn_edit if verdict != "PASS" else btn_view3d)
                box.exec_()

                clicked = box.clickedButton()
                if clicked == btn_edit:
                    action_open_spreadsheet()
                elif clicked == btn_web:
                    web_url = server_url.replace(":3001", ":5173") if ":3001" in server_url else server_url
                    try:
                        webbrowser.open(web_url)
                    except Exception:
                        pass
                    _activate_3d_view(doc)
                else:
                    _activate_3d_view(doc)
            else:
                _activate_3d_view(doc)

            App.Console.PrintMessage(f"[MoldAgentBridge] 双向回传 AI 审查完成: {verdict} | {v_title}\n")
            return
        except Exception as exc:
            App.Console.PrintWarning(f"[MoldAgentBridge] 远程 AI 审查连接失败，降级为本地离线重算: {exc}\n")

    # Offline fallback: rebuild locally if server unreachable
    mod = _get_builder_module()
    if mod is None:
        QtWidgets.QMessageBox.warning(
            Gui.getMainWindow(),
            "MoldAgent 模具协同",
            "无法连接 MoldAgent 服务端且本地缺少建树脚本，请点「⚙️ 连接服务端」检查地址。",
        )
        return

    merged = {**dict(mod.DEFAULT_CFG), **cfg, **payload, "_recomputedFromSheet": True}
    merged["fcstdOutPath"] = ""
    merged["stepOutPath"] = ""
    try:
        mod.build_mold_assembly(merged, existing_doc=doc)
        _fit_iso_view()
        if override_mode is None:
            QtWidgets.QMessageBox.information(
                Gui.getMainWindow(),
                "MoldAgent 本地离线重算",
                "已按表格参数完成本地 3D 重绘（未连上后端 AI 服务，仅本地几何更新）。",
            )
    except Exception as exc:
        QtWidgets.QMessageBox.critical(Gui.getMainWindow(), "本地重算失败", str(exc))


def action_connect_remote_server():
    """Allows engineers on ANY machine to point FreeCAD to a local/LAN/cloud MoldAgent Studio server and pull a session."""
    mw = Gui.getMainWindow()
    url, ok = QtWidgets.QInputDialog.getText(
        mw,
        "连接 MoldAgent Studio 服务端",
        "请输入 MoldAgent 后端服务地址（支持本机/局域网/云端）：",
        QtWidgets.QLineEdit.Normal,
        _STATE["server_url"],
    )
    if not ok or not url.strip():
        return
    clean_url = url.strip().rstrip("/")
    try:
        data = _http_json(f"{clean_url}/api/sessions", method="GET", timeout=8)
        sessions = data.get("sessions") or []
    except Exception as exc:
        QtWidgets.QMessageBox.critical(
            mw,
            "服务端连接失败",
            f"无法连接到 {clean_url}/api/sessions\n错误详情：{exc}",
        )
        return

    if not sessions:
        QtWidgets.QMessageBox.information(mw, "连接成功", f"已连上 {clean_url}，但当前服务端尚无工单。")
        _STATE["server_url"] = clean_url
        _save_config()
        return

    labels = [f"{s['title']} ({s['sessionId']})" for s in sessions]
    chosen, ok2 = QtWidgets.QInputDialog.getItem(
        mw,
        "选择要同步的模具工单",
        f"已成功连上 {clean_url}！请选择一个工单直接拉取 3D 模具总成：",
        labels,
        0,
        False,
    )
    if not ok2:
        return
    idx = labels.index(chosen)
    sid = sessions[idx]["sessionId"]

    try:
        script_code = _http_text(
            f"{clean_url}/api/sessions/{sid}/freecad/live-script?scope=all&assemblyMode=open_showcase",
            timeout=15,
        )
        mod = _load_builder_from_source(script_code)
        mod.build_mold_assembly(mod.DEFAULT_CFG)
        _fit_iso_view()
        _STATE["server_url"] = clean_url
        _STATE["session_id"] = sid
        _save_config()
        App.Console.PrintMessage(f"[MoldAgentBridge] 已通过 HTTP 远程拉取工单 {sid}！\n")
    except Exception as exc:
        QtWidgets.QMessageBox.critical(mw, "拉取 3D 模型失败", str(exc))


def action_cycle_pose():
    doc = App.activeDocument()
    if doc is None:
        return
    cur = doc.Meta.get("MoldAgent_AssemblyMode", "open_showcase")
    order = ["open_showcase", "closed", "part_only"]
    next_mode = order[(order.index(cur) + 1) % len(order)] if cur in order else "open_showcase"
    action_pullback_review_and_rebuild(override_mode=next_mode)


def action_toggle_dim_labels():
    doc = App.activeDocument()
    if doc is None:
        return
    grp = doc.getObject("DimLabelsGroup")
    if grp is None:
        return
    gdoc = Gui.getDocument(doc.Name)
    if gdoc is None:
        return
    objs = list(getattr(grp, "Group", []))
    if not objs:
        return
    any_visible = any(
        getattr(gdoc.getObject(o.Name), "Visibility", False) for o in objs if gdoc.getObject(o.Name)
    )
    target_vis = not any_visible
    for o in objs:
        vo = gdoc.getObject(o.Name)
        if vo is not None:
            vo.Visibility = target_vis
    gvo = gdoc.getObject(grp.Name)
    if gvo is not None:
        gvo.Visibility = target_vis


def action_transform_selected():
    doc = App.activeDocument()
    if doc is None:
        return
    sel = Gui.Selection.getSelection()
    if not sel:
        part = doc.getObject("Part_01_CowlGrille")
        if part is not None:
            Gui.Selection.addSelection(part)
    try:
        Gui.runCommand("Std_TransformManip", 0)
    except Exception as exc:
        App.Console.PrintWarning(f"[MoldAgentBridge] Transform hint: {exc}\n")


def _install_toolbar():
    mw = Gui.getMainWindow()
    if mw is None or _STATE["toolbar"] is not None:
        return
    tb = mw.addToolBar("MoldAgent 模具协同")
    tb.setObjectName("MoldAgentBridgeToolbar")

    btn_specs = [
        ("📊 参数总控表", "打开 00_零件参数总控表 (Spreadsheet)，直接修改长/宽/高/壁厚/顶距/水路等参数", action_open_spreadsheet),
        ("🔄 回传 AI 审查并更新 3D", "将参数表改动通过 HTTP 发回 MoldAgent AI 重新审查，同步更新网页看板并在 3D 视口红黄绿标色告警", lambda: action_pullback_review_and_rebuild()),
        ("📐 切换姿态", "一键循环切换：开模透视展示 → 完全紧闭合模 → 仅看汽车前窗盖部件", action_cycle_pose),
        ("🏷️ 3D 标注", "一键开启或隐藏 3D 视口中的零件长宽高悬浮标牌与 AI 审查结论牌", action_toggle_dim_labels),
        ("✋ 拖拽零件", "对当前选中零件（默认前窗盖）开启三轴彩色拖拽移动/旋转箭头", action_transform_selected),
        ("🎯 等轴测居中", "一键切回标准等轴测 3D 视角并满屏居中显示", _fit_iso_view),
        ("⚙️ 连接服务端", "配置本机/局域网/云端 MoldAgent 后端地址并跨机拉取任意工单", action_connect_remote_server),
    ]
    for title, tip, fn in btn_specs:
        act = QActionCls(title, mw)
        act.setToolTip(tip)
        act.triggered.connect(fn)
        tb.addAction(act)

    _STATE["toolbar"] = tb
    App.Console.PrintMessage("[MoldAgentBridge] V6.0 双向实时审查工具栏已加载！\n")


def _poll_live_sync():
    now = time.time()
    if now - _STATE["last_heartbeat_ts"] >= 3.0:
        _STATE["last_heartbeat_ts"] = now
        _write_json(HEARTBEAT_FILE, {"alive": True, "pid": os.getpid(), "ts": now, "version": "6.0"})

    if not os.path.exists(REQ_FILE):
        return
    try:
        with open(REQ_FILE, "r", encoding="utf-8") as f:
            req = json.load(f)
    except Exception:
        return

    req_id = req.get("requestId")
    script_path = req.get("builderScriptPath")
    if not req_id or req_id == _STATE["last_request_id"]:
        return
    if not script_path or not os.path.exists(script_path):
        return

    _STATE["last_request_id"] = req_id
    if req.get("sessionId"):
        _STATE["session_id"] = str(req["sessionId"])
    try:
        mod = _load_builder_module(script_path)
        if getattr(mod, "DEFAULT_CFG", {}).get("serverUrl"):
            _STATE["server_url"] = str(mod.DEFAULT_CFG["serverUrl"]).rstrip("/")
        _save_config()
        mod.build_mold_assembly(mod.DEFAULT_CFG)
        _focus_main_window()
        _fit_iso_view()
        _write_json(
            ACK_FILE,
            {
                "requestId": req_id,
                "status": "OK",
                "pid": os.getpid(),
                "ts": time.time(),
            },
        )
        App.Console.PrintMessage(f"[MoldAgentBridge] 实时同步成功 ({req_id})！\n")
    except Exception as exc:
        App.Console.PrintError(f"[MoldAgentBridge] Live sync failed: {exc}\n")
        _write_json(
            ACK_FILE,
            {
                "requestId": req_id,
                "status": "ERROR",
                "error": str(exc),
                "ts": time.time(),
            },
        )


def start_bridge():
    if _STATE["started"]:
        return
    _STATE["started"] = True
    _load_saved_config()
    _install_toolbar()
    timer = QtCore.QTimer(Gui.getMainWindow())
    timer.setInterval(700)
    timer.timeout.connect(_poll_live_sync)
    timer.start()
    _STATE["timer"] = timer
    QtCore.QTimer.singleShot(500, _poll_live_sync)
