#!/usr/bin/env python3
"""
Quota Cockpit MCP App Server for Google Antigravity.

Zero third-party Python dependencies (pure Python 3.10+ stdlib).
Implements MCP stdio JSON-RPC 2.0 + SEP-1865 MCP Apps (`ui://` HTML resource)
and `com.google.antigravity/ui` (`aux_pane` and `global` entrypoints).

Uses only official, documented Antigravity CLI interfaces (`agy usage --json`,
`agy login --status`, `agy --version`) and local app data directories.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

APP_URI = "ui://quota-cockpit/dashboard.html"
APP_MIME = "text/html;profile=mcp-app"
SERVER_NAME = "quota-cockpit"
SERVER_VERSION = "1.1.0"

WINDOW_SECONDS = {
    "5h": 5 * 3600,
    "weekly": 7 * 86400,
}

DEFAULT_PREFS = {
    "autoRefreshSec": 60,
    "warnThresholdPct": 20,
    "compactMode": False,
    "themeSkin": "liquid-glass",
}

_AUTH_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}


def _no_window_flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0)


def find_agy_binary() -> Optional[str]:
    """Locate official `agy` CLI binary across PATH and standard install dirs."""
    env_override = os.environ.get("AGY_BIN")
    if env_override and os.path.isfile(env_override):
        return env_override

    which_hit = shutil.which("agy")
    if which_hit:
        return which_hit

    candidates: List[Path] = []
    if sys.platform == "win32":
        local_app = os.environ.get("LOCALAPPDATA")
        if local_app:
            candidates.append(Path(local_app) / "agy" / "bin" / "agy.exe")
        candidates.append(Path.home() / "AppData" / "Local" / "agy" / "bin" / "agy.exe")
    else:
        candidates.append(Path.home() / ".local" / "bin" / "agy")
        candidates.append(Path("/usr/local/bin/agy"))

    for c in candidates:
        if c.is_file():
            return str(c)
    return None


def run_agy(agy_bin: str, args: List[str], timeout: float = 15.0) -> Tuple[int, str, str]:
    try:
        proc = subprocess.run(
            [agy_bin, *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=_no_window_flags(),
        )
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
    except subprocess.TimeoutExpired:
        return 124, "", "Command timed out"
    except Exception as exc:
        return 1, "", str(exc)


def get_auth_and_version(agy_bin: str, force: bool = False) -> Dict[str, Any]:
    now = time.time()
    if not force and _AUTH_CACHE["data"] and (now - _AUTH_CACHE["ts"] < 300):
        return _AUTH_CACHE["data"]

    _, ver_out, _ = run_agy(agy_bin, ["--version"], timeout=6.0)
    cli_version = ver_out.splitlines()[0].strip() if ver_out else "unknown"

    code, status_out, status_err = run_agy(agy_bin, ["login", "--status"], timeout=8.0)
    combined = (status_out or status_err or "").strip()
    signed_in = code == 0
    account = ""
    auth_method = ""
    m = re.search(r"Signed in as\s+([^\s(]+)(?:\s*\(([^)]+)\))?", combined, re.IGNORECASE)
    if m:
        account = m.group(1)
        auth_method = m.group(2) or ""

    info = {
        "cliInstalled": True,
        "cliPath": agy_bin,
        "cliVersion": cli_version,
        "signedIn": signed_in,
        "account": account,
        "authMethod": auth_method,
        "rawStatus": combined,
    }
    _AUTH_CACHE["ts"] = now
    _AUTH_CACHE["data"] = info
    return info


def parse_iso_utc(iso_str: str) -> Optional[float]:
    if not iso_str:
        return None
    try:
        cleaned = iso_str.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        parsed = dt.datetime.fromisoformat(cleaned)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.timestamp()
    except Exception:
        return None


def extract_models_from_desc(desc: str) -> List[str]:
    if not desc:
        return []
    if ":" in desc:
        tail = desc.split(":", 1)[1]
    else:
        tail = desc
    items = [x.strip().rstrip(".") for x in tail.split(",") if x.strip()]
    return items


def localize_group_name(name: str) -> str:
    low = name.lower()
    if "gemini" in low:
        return "Gemini 模型组"
    if "claude" in low or "gpt" in low:
        return "Claude & GPT 模型组"
    return name


def localize_window_name(window: str, fallback: str) -> str:
    if window == "5h":
        return "5 小时滚动限额"
    if window == "weekly":
        return "每周基线总额"
    return fallback


class CockpitStore:
    def __init__(self, plugin_root: Path, data_dir: Path) -> None:
        self.plugin_root = plugin_root
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.prefs_path = self.data_dir / "prefs.json"
        self.history_path = self.data_dir / "quota_history.json"

    def load_prefs(self) -> Dict[str, Any]:
        prefs = dict(DEFAULT_PREFS)
        if self.prefs_path.is_file():
            try:
                loaded = json.loads(self.prefs_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    prefs.update(loaded)
            except Exception:
                pass
        return prefs

    def save_prefs(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        prefs = self.load_prefs()
        if "autoRefreshSec" in updates:
            val = int(updates["autoRefreshSec"])
            if val in (0, 30, 60, 180, 300):
                prefs["autoRefreshSec"] = val
        if "warnThresholdPct" in updates:
            val = max(5, min(80, int(updates["warnThresholdPct"])))
            prefs["warnThresholdPct"] = val
        if "compactMode" in updates:
            prefs["compactMode"] = bool(updates["compactMode"])
        if "themeSkin" in updates:
            skin = str(updates["themeSkin"])
            if skin in ("liquid-glass", "bento-minimal", "zen-warm", "cyber-neon"):
                prefs["themeSkin"] = skin
        self.prefs_path.write_text(
            json.dumps(prefs, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return prefs

    def load_history(self) -> List[Dict[str, Any]]:
        if self.history_path.is_file():
            try:
                data = json.loads(self.history_path.read_text(encoding="utf-8"))
                if isinstance(data, list):
                    return data[-120:]
            except Exception:
                pass
        return []

    def clear_history(self) -> None:
        if self.history_path.is_file():
            try:
                self.history_path.unlink()
            except Exception:
                pass

    def record_snapshot(self, flat_buckets: Dict[str, float]) -> List[Dict[str, Any]]:
        history = self.load_history()
        if not flat_buckets:
            return history
        now = time.time()
        should_append = False
        if not history:
            should_append = True
        else:
            last = history[-1]
            elapsed = now - float(last.get("ts", 0))
            prev_b = last.get("buckets") or {}
            delta = max(
                (abs(flat_buckets.get(k, 0.0) - float(prev_b.get(k, 0.0))) for k in flat_buckets),
                default=0.0,
            )
            if elapsed >= 60.0 or delta >= 0.05:
                should_append = True

        if should_append:
            history.append(
                {
                    "ts": round(now, 1),
                    "timeLabel": dt.datetime.now().strftime("%H:%M"),
                    "buckets": flat_buckets,
                }
            )
            history = history[-120:]
            try:
                self.history_path.write_text(
                    json.dumps(history, ensure_ascii=False), encoding="utf-8"
                )
            except Exception:
                pass
        return history


def inspect_local_storage() -> Dict[str, Any]:
    """Inspect documented Antigravity local workspace/brain/scratch directories."""
    agy_dir = Path.home() / ".gemini" / "antigravity"
    brain_dir = agy_dir / "brain"
    scratch_dir = agy_dir / "scratch"
    plugins_dir = Path.home() / ".gemini" / "config" / "plugins"

    def dir_metrics(root: Path, max_files: int = 2500) -> Tuple[int, int]:
        total_bytes = 0
        file_count = 0
        if not root.is_dir():
            return 0, 0
        try:
            for dirpath, _, filenames in os.walk(root):
                for fn in filenames:
                    file_count += 1
                    if file_count <= max_files:
                        fp = os.path.join(dirpath, fn)
                        try:
                            total_bytes += os.path.getsize(fp)
                        except OSError:
                            pass
        except OSError:
            pass
        return total_bytes, file_count

    recent_sessions: List[Dict[str, Any]] = []
    session_count = 0
    brain_bytes = 0
    total_artifacts = 0

    if brain_dir.is_dir():
        entries = []
        try:
            for child in brain_dir.iterdir():
                if child.is_dir() and re.match(r"^[0-9a-f]{8}-", child.name, re.IGNORECASE):
                    session_count += 1
                    try:
                        mtime = child.stat().st_mtime
                    except OSError:
                        mtime = 0.0
                    entries.append((mtime, child))
        except OSError:
            pass

        entries.sort(key=lambda x: x[0], reverse=True)
        for idx, (mtime, folder) in enumerate(entries):
            b_size, _ = dir_metrics(folder, max_files=600)
            brain_bytes += b_size
            art_names: List[str] = []
            try:
                for item in folder.iterdir():
                    if item.is_file() and not item.name.startswith("."):
                        total_artifacts += 1
                        if len(art_names) < 4:
                            art_names.append(item.name)
            except OSError:
                pass
            if idx < 6:
                recent_sessions.append(
                    {
                        "id": folder.name,
                        "shortId": folder.name[:8],
                        "updatedEpoch": round(mtime, 1),
                        "updatedLabel": dt.datetime.fromtimestamp(mtime).strftime("%m-%d %H:%M")
                        if mtime
                        else "-",
                        "sizeBytes": b_size,
                        "sizeMB": round(b_size / (1024 * 1024), 2),
                        "artifacts": art_names,
                    }
                )

    scratch_bytes, scratch_files = dir_metrics(scratch_dir, max_files=1500)
    installed_plugins = 0
    if plugins_dir.is_dir():
        try:
            installed_plugins = sum(
                1 for p in plugins_dir.iterdir() if p.is_dir() and not p.name.startswith(".")
            )
        except OSError:
            pass

    total_bytes = brain_bytes + scratch_bytes
    return {
        "sessionCount": session_count,
        "totalArtifacts": total_artifacts,
        "installedUserPlugins": installed_plugins,
        "brainBytes": brain_bytes,
        "brainMB": round(brain_bytes / (1024 * 1024), 2),
        "scratchBytes": scratch_bytes,
        "scratchMB": round(scratch_bytes / (1024 * 1024), 2),
        "scratchFiles": scratch_files,
        "totalMB": round(total_bytes / (1024 * 1024), 2),
        "recentSessions": recent_sessions,
    }


def collect_cockpit_payload(
    store: CockpitStore,
    surface: str = "pane",
    force_auth: bool = False,
) -> Dict[str, Any]:
    prefs = store.load_prefs()
    warn_pct = float(prefs.get("warnThresholdPct", 20))
    now_ts = time.time()
    agy_bin = find_agy_binary()
    storage = inspect_local_storage()

    if not agy_bin:
        return {
            "ok": False,
            "errorCode": "CLI_NOT_FOUND",
            "errorMessage": "未检测到官方 agy CLI，请运行 irm https://antigravity.google/cli/install.ps1 | iex 安装。",
            "fetchedAtEpoch": round(now_ts, 1),
            "fetchedAtLabel": dt.datetime.now().strftime("%H:%M:%S"),
            "surface": surface,
            "prefs": prefs,
            "auth": {"cliInstalled": False, "signedIn": False},
            "groups": [],
            "history": store.load_history(),
            "storage": storage,
        }

    auth = get_auth_and_version(agy_bin, force=force_auth)
    code, stdout, stderr = run_agy(agy_bin, ["usage", "--json"], timeout=15.0)
    if code != 0 or not stdout:
        return {
            "ok": False,
            "errorCode": "USAGE_FETCH_FAILED",
            "errorMessage": stderr or stdout or f"agy usage 返回错误码 {code}",
            "fetchedAtEpoch": round(now_ts, 1),
            "fetchedAtLabel": dt.datetime.now().strftime("%H:%M:%S"),
            "surface": surface,
            "prefs": prefs,
            "auth": auth,
            "groups": [],
            "history": store.load_history(),
            "storage": storage,
        }

    try:
        # Handle potential leading non-JSON lines defensively
        json_line = stdout
        if not json_line.lstrip().startswith("{"):
            for line in reversed(stdout.splitlines()):
                if line.lstrip().startswith("{"):
                    json_line = line
                    break
        raw = json.loads(json_line)
    except Exception as exc:
        return {
            "ok": False,
            "errorCode": "INVALID_JSON",
            "errorMessage": f"解析 agy usage JSON 失败: {exc}",
            "fetchedAtEpoch": round(now_ts, 1),
            "fetchedAtLabel": dt.datetime.now().strftime("%H:%M:%S"),
            "surface": surface,
            "prefs": prefs,
            "auth": auth,
            "groups": [],
            "history": store.load_history(),
            "storage": storage,
        }

    usage_data = ((raw.get("command") or {}).get("data")) or {}
    raw_groups = usage_data.get("groups") or []

    parsed_groups: List[Dict[str, Any]] = []
    flat_buckets: Dict[str, float] = {}

    for idx, grp in enumerate(raw_groups):
        g_name = grp.get("name") or f"Group {idx + 1}"
        g_desc = grp.get("description") or ""
        models = extract_models_from_desc(g_desc)
        buckets_out: List[Dict[str, Any]] = []

        # Order 5h sprint bucket first, then weekly baseline bucket
        raw_buckets = list(grp.get("buckets") or [])
        raw_buckets.sort(key=lambda b: 0 if b.get("window") == "5h" else 1)

        worst_status = "healthy"
        status_rank = {"idle": 0, "healthy": 1, "balanced": 2, "fast": 3, "critical": 4}

        for b in raw_buckets:
            b_id = b.get("id") or f"g{idx}-{b.get('window', 'win')}"
            window = b.get("window") or "other"
            rem_frac = float(b.get("remaining_fraction", 0.0))
            rem_frac = max(0.0, min(1.0, rem_frac))
            rem_pct = round(rem_frac * 100.0, 2)
            used_pct = round((1.0 - rem_frac) * 100.0, 2)
            reset_iso = b.get("reset_time") or ""
            reset_epoch = parse_iso_utc(reset_iso)

            win_total = WINDOW_SECONDS.get(window)
            sec_left: Optional[int] = None
            time_elapsed_pct: Optional[float] = None
            pace_ratio: Optional[float] = None
            projected_rem_pct: Optional[float] = None
            reset_local_label = ""

            if reset_epoch is not None:
                sec_left = max(0, int(round(reset_epoch - now_ts)))
                local_dt = dt.datetime.fromtimestamp(reset_epoch)
                if window == "5h":
                    reset_local_label = local_dt.strftime("今日 %H:%M") if local_dt.date() == dt.datetime.now().date() else local_dt.strftime("%m-%d %H:%M")
                else:
                    reset_local_label = local_dt.strftime("%m-%d %H:%M")

                if win_total:
                    elapsed_sec = max(0, min(win_total, win_total - sec_left))
                    time_elapsed_pct = round((elapsed_sec / win_total) * 100.0, 2)
                    if time_elapsed_pct >= 1.0:
                        pace_ratio = round(used_pct / time_elapsed_pct, 2)
                    else:
                        pace_ratio = 0.0
                    if time_elapsed_pct >= 5.0 and used_pct > 0:
                        proj_used = (used_pct / elapsed_sec) * win_total
                        projected_rem_pct = round(max(0.0, 100.0 - proj_used), 1)
                    else:
                        projected_rem_pct = None

            if rem_pct <= warn_pct:
                pace_status = "critical"
                pace_label = "额度预警"
            elif used_pct < 0.5:
                pace_status = "idle"
                pace_label = "满额待命"
            elif pace_ratio is not None and pace_ratio > 1.25:
                pace_status = "fast"
                pace_label = "消耗偏快"
            elif pace_ratio is not None and pace_ratio > 0.85:
                pace_status = "balanced"
                pace_label = "配速均衡"
            else:
                pace_status = "healthy"
                pace_label = "配速充裕"

            if status_rank.get(pace_status, 1) > status_rank.get(worst_status, 1):
                worst_status = pace_status

            flat_buckets[b_id] = rem_pct
            buckets_out.append(
                {
                    "id": b_id,
                    "window": window,
                    "title": localize_window_name(window, b.get("name") or window),
                    "rawName": b.get("name") or "",
                    "rawDescription": b.get("description") or "",
                    "remainingPct": rem_pct,
                    "usedPct": used_pct,
                    "resetIso": reset_iso,
                    "resetEpoch": reset_epoch,
                    "secondsRemaining": sec_left,
                    "resetLocalLabel": reset_local_label,
                    "timeElapsedPct": time_elapsed_pct,
                    "paceRatio": pace_ratio,
                    "projectedRemainingPct": projected_rem_pct,
                    "paceStatus": pace_status,
                    "paceLabel": pace_label,
                }
            )

        group_badge_map = {
            "idle": "满额待命",
            "healthy": "配速充裕",
            "balanced": "配速均衡",
            "fast": "消耗偏快",
            "critical": "额度预警",
        }
        parsed_groups.append(
            {
                "id": f"group-{idx}",
                "name": g_name,
                "displayName": localize_group_name(g_name),
                "models": models,
                "overallStatus": worst_status,
                "overallLabel": group_badge_map.get(worst_status, "正常"),
                "buckets": buckets_out,
            }
        )

    history = store.record_snapshot(flat_buckets)
    return {
        "ok": True,
        "fetchedAtEpoch": round(now_ts, 1),
        "fetchedAtLabel": dt.datetime.now().strftime("%H:%M:%S"),
        "surface": surface,
        "policyNote": usage_data.get("description") or "",
        "prefs": prefs,
        "auth": auth,
        "groups": parsed_groups,
        "history": history,
        "storage": storage,
    }


def format_text_summary(payload: Dict[str, Any]) -> str:
    if not payload.get("ok"):
        return f"Quota Cockpit 状态异常: {payload.get('errorMessage', '未知错误')}"

    lines = [
        f"Quota Cockpit 实时快照 ({payload.get('fetchedAtLabel', '')})",
    ]
    auth = payload.get("auth") or {}
    if auth.get("account"):
        lines.append(f"登录账号: {auth['account']} (agy v{auth.get('cliVersion', '?')})")

    for g in payload.get("groups") or []:
        lines.append(f"\n【{g['displayName']}】({g['overallLabel']})")
        for b in g.get("buckets") or []:
            rst = f"，重置于 {b['resetLocalLabel']}" if b.get("resetLocalLabel") else ""
            lines.append(
                f"  - {b['title']}: 剩余 {b['remainingPct']:.2f}% (已用 {b['usedPct']:.2f}% · {b['paceLabel']}{rst})"
            )

    st = payload.get("storage") or {}
    lines.append(
        f"\n本地会话存储: {st.get('sessionCount', 0)} 个会话 / {st.get('totalArtifacts', 0)} 个产物文件 / 共 {st.get('totalMB', 0)} MB"
    )
    return "\n".join(lines)


def build_tools_list() -> List[Dict[str, Any]]:
    return [
        {
            "name": "open_quota_dashboard",
            "title": "额度与会话看板",
            "description": "在侧边面板或全屏页面打开反重力实时模型额度（5小时与每周限额百分比、秒级重置倒计时、配速健康度与历史趋势）及本地会话存储看板。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab": {
                        "type": "string",
                        "description": "默认展示标签页：quota（额度总览）或 storage（本地会话与存储）",
                        "enum": ["quota", "storage"],
                    }
                },
            },
            "_meta": {
                "ui": {
                    "resourceUri": APP_URI,
                    "visibility": ["model", "app"],
                },
                "com.google.antigravity/ui": {
                    "entrypoints": [
                        {"type": "aux_pane", "title": "额度与会话看板"},
                        {"type": "global", "title": "额度与会话看板"},
                    ]
                },
            },
        },
        {
            "name": "show_inline_quota_card",
            "title": "内联实时额度卡片",
            "description": "在当前对话流中直接嵌入一张实时模型额度与重置倒计时交互式卡片。",
            "inputSchema": {
                "type": "object",
                "properties": {},
            },
            "_meta": {
                "ui": {
                    "resourceUri": APP_URI,
                    "visibility": ["model", "app"],
                }
            },
        },
        {
            "name": "app_refresh_data",
            "title": "刷新额度快照",
            "description": "App-only live refresh endpoint for Quota Cockpit UI.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "surface": {"type": "string"},
                    "forceAuth": {"type": "boolean"},
                },
            },
            "_meta": {
                "ui": {
                    "visibility": ["app"],
                }
            },
        },
        {
            "name": "app_update_prefs",
            "title": "保存看板偏好设置",
            "description": "App-only endpoint to update auto-refresh interval, alert threshold, layout mode, or clear trend history.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "autoRefreshSec": {"type": "integer"},
                    "warnThresholdPct": {"type": "integer"},
                    "compactMode": {"type": "boolean"},
                    "themeSkin": {"type": "string"},
                    "clearHistory": {"type": "boolean"},
                    "surface": {"type": "string"},
                },
            },
            "_meta": {
                "ui": {
                    "visibility": ["app"],
                }
            },
        },
    ]


class McpStdioServer:
    def __init__(self, store: CockpitStore) -> None:
        self.store = store
        self.html_path = store.plugin_root / "assets" / "dashboard.html"

    def read_dashboard_html(self) -> str:
        env_html = os.environ.get("QUOTA_COCKPIT_HTML")
        target = Path(env_html) if env_html else self.html_path
        if target.is_file():
            return target.read_text(encoding="utf-8")
        return "<!doctype html><html><body><p>dashboard.html not found.</p></body></html>"

    def handle_request(self, msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        method = msg.get("method", "")
        req_id = msg.get("id")
        params = msg.get("params") or {}

        # Notifications have no id
        if req_id is None:
            return None

        try:
            if method == "initialize":
                client_proto = params.get("protocolVersion") or "2025-03-26"
                result = {
                    "protocolVersion": client_proto,
                    "capabilities": {
                        "tools": {"listChanged": False},
                        "resources": {"subscribe": False, "listChanged": False},
                        "extensions": {
                            "io.modelcontextprotocol/ui": {
                                "mimeTypes": [APP_MIME],
                            }
                        },
                    },
                    "serverInfo": {
                        "name": SERVER_NAME,
                        "version": SERVER_VERSION,
                    },
                }
                return {"jsonrpc": "2.0", "id": req_id, "result": result}

            if method == "ping":
                return {"jsonrpc": "2.0", "id": req_id, "result": {}}

            if method == "tools/list":
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {"tools": build_tools_list()},
                }

            if method == "resources/list":
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "resources": [
                            {
                                "uri": APP_URI,
                                "name": "Quota Cockpit Dashboard",
                                "description": "Interactive real-time model quota and local storage dashboard",
                                "mimeType": APP_MIME,
                                "_meta": {
                                    "ui": {"prefersBorder": False},
                                    "com.google.antigravity/ui": {"scrollable": False},
                                },
                            }
                        ]
                    },
                }

            if method == "resources/templates/list":
                return {"jsonrpc": "2.0", "id": req_id, "result": {"resourceTemplates": []}}

            if method == "resources/read":
                uri = params.get("uri", "")
                if uri != APP_URI:
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "error": {"code": -32602, "message": f"Unknown resource URI: {uri}"},
                    }
                html_text = self.read_dashboard_html()
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "contents": [
                            {
                                "uri": APP_URI,
                                "mimeType": APP_MIME,
                                "text": html_text,
                                "_meta": {
                                    "ui": {"prefersBorder": False},
                                    "com.google.antigravity/ui": {"scrollable": False},
                                },
                            }
                        ]
                    },
                }

            if method == "tools/call":
                tool_name = params.get("name", "")
                args = params.get("arguments") or {}

                if tool_name == "open_quota_dashboard":
                    payload = collect_cockpit_payload(self.store, surface="pane")
                    if args.get("tab") in ("quota", "storage"):
                        payload["initialTab"] = args["tab"]
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [{"type": "text", "text": format_text_summary(payload)}],
                            "structuredContent": payload,
                        },
                    }

                if tool_name == "show_inline_quota_card":
                    payload = collect_cockpit_payload(self.store, surface="inline")
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [{"type": "text", "text": format_text_summary(payload)}],
                            "structuredContent": payload,
                        },
                    }

                if tool_name == "app_refresh_data":
                    surface = args.get("surface") or "pane"
                    payload = collect_cockpit_payload(
                        self.store, surface=surface, force_auth=bool(args.get("forceAuth"))
                    )
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [{"type": "text", "text": format_text_summary(payload)}],
                            "structuredContent": payload,
                        },
                    }

                if tool_name == "app_update_prefs":
                    if args.get("clearHistory"):
                        self.store.clear_history()
                    self.store.save_prefs(args)
                    surface = args.get("surface") or "pane"
                    payload = collect_cockpit_payload(self.store, surface=surface)
                    return {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "content": [{"type": "text", "text": "偏好设置已更新。"}],
                            "structuredContent": payload,
                        },
                    }

                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": True,
                        "content": [{"type": "text", "text": f"Unknown tool: {tool_name}"}],
                    },
                }

            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32603, "message": f"Internal server error: {exc}"},
            }

    def serve_forever(self) -> None:
        stdin_buf = sys.stdin.buffer
        stdout_buf = sys.stdout.buffer

        while True:
            raw_line = stdin_buf.readline()
            if not raw_line:
                break
            line = raw_line.strip()
            if not line:
                continue

            # Support Content-Length framing just in case, though MCP stdio uses newline JSON
            if line.lower().startswith(b"content-length:"):
                length = int(line.split(b":", 1)[1].strip())
                while True:
                    hdr = stdin_buf.readline()
                    if not hdr or hdr in (b"\r\n", b"\n"):
                        break
                body = stdin_buf.read(length)
                try:
                    msg = json.loads(body.decode("utf-8"))
                except Exception:
                    continue
            else:
                try:
                    msg = json.loads(line.decode("utf-8"))
                except Exception:
                    continue

            resp = self.handle_request(msg)
            if resp is not None:
                encoded = (json.dumps(resp, ensure_ascii=False, separators=(",", ":")) + "\n").encode(
                    "utf-8"
                )
                stdout_buf.write(encoded)
                stdout_buf.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description="Quota Cockpit MCP Server")
    parser.add_argument(
        "--data-dir",
        default=str(Path.home() / ".gemini" / "antigravity" / "quota-cockpit-data"),
        help="Persistent plugin data directory",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run a one-shot local data collection self-test and print JSON",
    )
    args = parser.parse_args()

    plugin_root = Path(__file__).resolve().parent.parent
    store = CockpitStore(plugin_root=plugin_root, data_dir=Path(args.data_dir))

    if args.self_test:
        payload = collect_cockpit_payload(store, surface="pane", force_auth=True)
        sys.stdout.buffer.write(
            (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
        return

    server = McpStdioServer(store)
    server.serve_forever()


if __name__ == "__main__":
    main()
