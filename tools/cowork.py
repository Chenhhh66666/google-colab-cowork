#!/usr/bin/env python3
"""Google Colab Cowork — Generic Colab training & Google Drive model library orchestrator.

Reads non-secret runtime settings exported by the Orca Google Colab Cowork plugin
from the user's cache directory (never hardcoded paths, accounts, or credentials):
  - Windows: %LOCALAPPDATA%/google-colab-cowork/runtime-config.json
  - macOS:   ~/Library/Caches/google-colab-cowork/runtime-config.json
  - Linux:   $XDG_CACHE_HOME/google-colab-cowork/runtime-config.json (or ~/.cache/...)

Commands:
  cowork.py doctor [--json]
  cowork.py status [--json]
  cowork.py run-job <script> [--account ALIAS] [--gpu T4|L4|A100|G4|H100] [--tpu V5E1|V6E1]
                    [--high-mem] [--mount-drive] [--upload LOCAL[:REMOTE]]...
                    [--download REMOTE]... [--out-dir DIR] [--session NAME]
                    [--keep] [--dry-run] [--json]
  cowork.py stop --account ALIAS [--session NAME | --all] [--json]
  cowork.py drive-list [--subfolder NAME] [--json]
  cowork.py drive-init [--json]
  cowork.py drive-upload <local_file> [--subfolder NAME] [--json]
  cowork.py drive-snippet
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


ORCA_DRIVE_UPLOAD_MAX_BYTES = 550 * 1024  # Orca CLI `orca drive upload` caps at ~570 KB.
VALID_ALIAS_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
VALID_SESSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
VALID_GPUS = {"T4", "L4", "G4", "A100", "H100"}
VALID_TPUS = {"V5E1", "V6E1"}


def user_cache_dir() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = str(Path.home() / "Library" / "Caches")
    else:
        base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    return Path(base) / "google-colab-cowork"


def runtime_config_path() -> Path:
    override = os.environ.get("COLAB_COWORK_CONFIG")
    if override:
        return Path(override)
    return user_cache_dir() / "runtime-config.json"


def default_colabx_path() -> str:
    candidate = Path(__file__).resolve().parent / "colabx.py"
    return str(candidate) if candidate.exists() else ""


def load_runtime_config() -> Dict[str, Any]:
    path = runtime_config_path()
    data: Dict[str, Any] = {}
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            data = {}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("pythonCommand", sys.executable or "python")
    data.setdefault("colabxPath", default_colabx_path())
    data.setdefault("orcaCommand", resolve_orca_command(str(data.get("orcaCommand") or "orca")))
    data.setdefault("gdrivePath", "")
    data.setdefault("driveFolderId", "")
    data.setdefault("driveFolderName", "模型库")
    data.setdefault("driveSubfolders", ["diffusion_models", "text_encoders", "loras", "vae", "checkpoints"])
    data.setdefault("accounts", [])
    data.setdefault("enabledAccounts", [])
    data.setdefault("localRoots", [])
    data.setdefault("enabledLocalRoots", [])
    data.setdefault("recentLimit", 24)
    return data


def resolve_orca_command(configured: str) -> str:
    if "/" in configured or "\\" in configured:
        return configured
    if configured and configured.lower() != "orca":
        return configured
    local = os.environ.get("LOCALAPPDATA")
    if sys.platform == "win32" and local:
        exe = Path(local) / "Programs" / "orca" / "resources" / "bin" / "orca.exe"
        if exe.exists():
            return str(exe)
    return shutil.which(configured or "orca") or (configured or "orca")


def run_cmd(cmd: List[str], timeout: int = 60) -> Tuple[int, str, str]:
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["NO_COLOR"] = "1"
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=env,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError:
        return 127, "", f"command not found: {cmd[0]}"
    except subprocess.TimeoutExpired as exc:
        return 124, str(exc.stdout or ""), f"command timed out after {timeout}s"


def parse_usage(stdout: str) -> List[Dict[str, Any]]:
    accounts: List[Dict[str, Any]] = []
    current: Optional[Dict[str, Any]] = None
    for raw in stdout.splitlines():
        line = raw.strip()
        m = re.match(r"^==\s*(\S+)\s*\(([^)]*)\)\s*==$", line)
        if m:
            email = m.group(2).strip()
            unauth = email.lower() == "not logged in"
            current = {
                "alias": m.group(1),
                "email": "" if unauth else email,
                "balance": None,
                "rate": None,
                "active": None,
                "unauthenticated": unauth,
            }
            accounts.append(current)
            continue
        if current is None:
            continue
        if line.lower() == "not logged in":
            current["unauthenticated"] = True
            continue
        kv = re.match(r"^(Current balance|Usage rate|Active assignments):\s*([\d,.]+)", line)
        if kv:
            val = float(kv.group(2).replace(",", ""))
            if kv.group(1) == "Current balance":
                current["balance"] = val
            elif kv.group(1) == "Usage rate":
                current["rate"] = val
            else:
                current["active"] = int(val)
    return accounts


def emit(payload: Any, as_json: bool) -> None:
    if as_json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    elif isinstance(payload, str):
        print(payload)
    else:
        print(json.dumps(payload, ensure_ascii=False, indent=2))


def colabx_cmd(cfg: Dict[str, Any], *args: str) -> List[str]:
    py = cfg.get("pythonCommand") or sys.executable or "python"
    colabx = cfg.get("colabxPath") or default_colabx_path()
    if not colabx or not os.path.exists(colabx):
        raise RuntimeError("colabx.py 未找到，请在 Orca 插件设置配置 colabxPath 或在面板添加账号启用内置脚本。")
    return [py, "-B", colabx, *args]


def query_enabled_usage(cfg: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    enabled = list(cfg.get("enabledAccounts") or [])
    configured_accounts = list(cfg.get("accounts") or [])
    if configured_accounts and not enabled:
        return [], "所有已配置 Colab 账号当前均处于停用状态，请在侧边栏开启至少一个账号开关。"
    args = ["usage", *enabled] if enabled else ["usage"]
    rc, out, err = run_cmd(colabx_cmd(cfg, *args), timeout=45)
    parsed = parse_usage(out)
    if rc != 0 and not parsed:
        return [], (err or out or "colabx usage 执行失败").strip()
    return parsed, None


def pick_account(cfg: Dict[str, Any], requested: Optional[str], allow_disabled: bool) -> Tuple[str, List[Dict[str, Any]]]:
    configured = list(cfg.get("accounts") or [])
    enabled_set = {str(a).lower() for a in (cfg.get("enabledAccounts") or [])}
    if requested:
        if not VALID_ALIAS_RE.match(requested):
            raise RuntimeError(f"无效的账号别名: {requested}")
        if configured and not allow_disabled and requested.lower() not in enabled_set:
            raise RuntimeError(f"账号 '{requested}' 当前已停用。请先在 Google Colab Cowork 侧边栏打开它的开关，或传入 --allow-disabled。")
        rc, out, _ = run_cmd(colabx_cmd(cfg, "usage", requested), timeout=35)
        parsed = parse_usage(out)
        if not parsed and rc != 0:
            return requested, []
        return requested, parsed

    accounts, err = query_enabled_usage(cfg)
    if err:
        raise RuntimeError(err)
    candidates = [a for a in accounts if not a.get("unauthenticated")]
    if not candidates:
        raise RuntimeError("没有可用的已登录 Colab 账号。请先在侧边栏「添加新账号」并完成授权登录。")
    # Prefer accounts with fewer active assignments and higher CU balance.
    candidates.sort(
        key=lambda a: (
            a.get("active") if a.get("active") is not None else 99,
            -(a.get("balance") if a.get("balance") is not None else -1.0),
        )
    )
    return str(candidates[0]["alias"]), accounts


def cmd_doctor(cfg: Dict[str, Any], as_json: bool) -> int:
    py = cfg.get("pythonCommand") or sys.executable or "python"
    rc_py, out_py, _ = run_cmd([py, "--version"], timeout=5)
    rc_kr, _, _ = run_cmd([py, "-B", "-c", "import keyring"], timeout=5)
    colab_bin = shutil.which("colab")
    if not colab_bin and sys.platform == "win32":
        guess = Path(os.environ.get("APPDATA", "")) / "Python" / "Python312" / "Scripts" / "colab.exe"
        if guess.exists():
            colab_bin = str(guess)
    orca_cmd = resolve_orca_command(str(cfg.get("orcaCommand") or "orca"))
    rc_orca, out_orca, _ = run_cmd([orca_cmd, "--version"], timeout=5)
    gdrive_path = str(cfg.get("gdrivePath") or "")
    colabx_path = str(cfg.get("colabxPath") or default_colabx_path())
    enabled_accounts = list(cfg.get("enabledAccounts") or [])
    all_accounts = list(cfg.get("accounts") or [])
    enabled_roots = list(cfg.get("enabledLocalRoots") or [])

    report = {
        "runtimeConfigPath": str(runtime_config_path()),
        "runtimeConfigExists": runtime_config_path().is_file(),
        "checks": [
            {"id": "python", "ok": rc_py == 0, "detail": (out_py.strip() or py) if rc_py == 0 else "Python 不可用"},
            {"id": "colab-cli", "ok": bool(colab_bin), "detail": colab_bin or "未找到 colab CLI（执行 pip install google-colab-cli）"},
            {"id": "keyring", "ok": rc_kr == 0, "detail": "keyring 已就绪" if rc_kr == 0 else "未安装 keyring（执行 pip install keyring）"},
            {"id": "colabx", "ok": bool(colabx_path and os.path.exists(colabx_path)), "detail": colabx_path or "未配置 colabx.py"},
            {
                "id": "accounts",
                "ok": len(enabled_accounts) > 0 or (len(all_accounts) == 0 and bool(colabx_path)),
                "detail": f"已启用 {len(enabled_accounts)} / 共 {len(all_accounts)} 个账号" if all_accounts else "自动发现 colabx 已登录账号",
            },
            {"id": "orca-cli", "ok": rc_orca == 0, "detail": f"Orca {out_orca.strip()}" if rc_orca == 0 else "未找到 orca CLI"},
            {
                "id": "drive-folder",
                "ok": bool(cfg.get("driveFolderId")),
                "detail": f"{cfg.get('driveFolderName')} ({cfg.get('driveFolderId')})" if cfg.get("driveFolderId") else "未配置 Drive 文件夹 ID",
            },
            {
                "id": "gdrive",
                "ok": bool(gdrive_path and os.path.exists(gdrive_path)),
                "optional": True,
                "detail": gdrive_path if (gdrive_path and os.path.exists(gdrive_path)) else "可选未配置（大文件上传推荐配置 gdrive）",
            },
            {
                "id": "local-roots",
                "ok": len(enabled_roots) > 0,
                "detail": f"已启用 {len(enabled_roots)} 个本地产出目录" if enabled_roots else "未配置本地产出目录",
            },
        ],
    }
    report["ready"] = all(c["ok"] for c in report["checks"] if not c.get("optional"))
    if as_json:
        emit(report, True)
    else:
        print("=== Google Colab Cowork 环境自检 ===")
        for c in report["checks"]:
            mark = "OK " if c["ok"] else ("OPT" if c.get("optional") else "ERR")
            print(f"  [{mark}] {c['id']}: {c['detail']}")
        print(f"总体状态: {'就绪' if report['ready'] else '待补全上述 ERR 项'}")
    return 0 if report["ready"] else 1


def cmd_status(cfg: Dict[str, Any], as_json: bool) -> int:
    accounts, err = query_enabled_usage(cfg)
    payload = {
        "enabledAccounts": cfg.get("enabledAccounts") or [],
        "liveAccounts": accounts,
        "colabError": err,
        "driveFolderName": cfg.get("driveFolderName"),
        "driveFolderId": cfg.get("driveFolderId"),
        "driveSubfolders": cfg.get("driveSubfolders"),
        "enabledLocalRoots": cfg.get("enabledLocalRoots") or [],
        "recentLimit": cfg.get("recentLimit", 24),
    }
    if as_json:
        emit(payload, True)
    else:
        print("=== Colab 已启用账号 ===")
        if err:
            print(f"  提示: {err}")
        for a in accounts:
            bal = "未知" if a["balance"] is None else f"{a['balance']:.2f} CU"
            rate = "未知" if a["rate"] is None else f"{a['rate']:.2f} CU/h"
            act = "未知" if a["active"] is None else f"{a['active']} 实例"
            print(f"  - {a['alias']} ({a['email'] or '未登录'}): {bal} | {rate} | {act}")
        print("=== Drive 模型库 ===")
        print(f"  名称: {payload['driveFolderName']} | ID: {payload['driveFolderId'] or '未配置'}")
        print("=== 本地产出目录 ===")
        for r in payload["enabledLocalRoots"]:
            print(f"  - {r}")
    return 0


def cmd_run_job(cfg: Dict[str, Any], args: argparse.Namespace) -> int:
    script = Path(args.script).resolve()
    if not script.is_file():
        raise RuntimeError(f"脚本文件不存在: {script}")
    if args.gpu and args.gpu.upper() not in VALID_GPUS:
        raise RuntimeError(f"不支持的 GPU 型号: {args.gpu}（可选: {', '.join(sorted(VALID_GPUS))}）")
    if args.tpu and args.tpu.upper() not in VALID_TPUS:
        raise RuntimeError(f"不支持的 TPU 型号: {args.tpu}（可选: {', '.join(sorted(VALID_TPUS))}）")

    session_name = args.session or f"cowork-{int(time.time())}"
    if not VALID_SESSION_RE.match(session_name):
        raise RuntimeError(f"无效的会话名: {session_name}")

    out_dir: Optional[Path] = None
    if args.out_dir:
        out_dir = Path(args.out_dir).resolve()
    elif cfg.get("enabledLocalRoots"):
        out_dir = Path(cfg["enabledLocalRoots"][0]).resolve()

    uploads: List[Tuple[Path, str]] = []
    for spec in args.upload or []:
        # Windows drive letters contain ':', so split only if a remote unix path follows ':'
        if ":/" in spec:
            local_part, remote_part = spec.rsplit(":/", 1)
            remote_path = "/" + remote_part
        else:
            local_part = spec
            remote_path = f"/content/{Path(spec).name}"
        local_file = Path(local_part).resolve()
        if not local_file.is_file():
            raise RuntimeError(f"待上传文件不存在: {local_file}")
        uploads.append((local_file, remote_path))

    downloads: List[str] = list(args.download or [])
    if downloads and not out_dir:
        raise RuntimeError("指定了 --download 但未配置本地产出目录（请传 --out-dir 或在插件面板添加本地目录）。")

    drive_model_dir = f"/content/drive/MyDrive/{cfg.get('driveFolderName') or '模型库'}"
    needs_session_lifecycle = bool(args.mount_drive or uploads or downloads or args.keep)

    if args.dry_run:
        alias = args.account or (cfg.get("enabledAccounts") or ["<auto-enabled>"])[0]
        plan: List[List[str]] = []
        hw_flags: List[str] = []
        if args.gpu:
            hw_flags += ["--gpu", args.gpu.upper()]
        if args.tpu:
            hw_flags += ["--tpu", args.tpu.upper()]
        if args.high_mem:
            hw_flags.append("--high-mem")
        if needs_session_lifecycle:
            plan.append(["colabx", "run", alias, "new", "-s", session_name, *hw_flags])
            if args.mount_drive:
                plan.append(["colabx", "run", alias, "drivemount", "-s", session_name, "/content/drive"])
            for local_file, remote_path in uploads:
                plan.append(["colabx", "run", alias, "upload", "-s", session_name, str(local_file), remote_path])
            plan.append(["colabx", "run", alias, "upload", "-s", session_name, str(script), f"/content/{script.name}"])
            plan.append(["colabx", "run", alias, "exec", "-s", session_name, "-f", f"/content/{script.name}"])
            for remote in downloads:
                plan.append(["colabx", "run", alias, "download", "-s", session_name, remote, str(out_dir / Path(remote).name)])
            if not args.keep:
                plan.append(["colabx", "run", alias, "stop", "-s", session_name])
        else:
            plan.append(["colabx", "run", alias, "run", *hw_flags, str(script)])
        plan.append(["colabx", "usage", alias])
        emit(
            {
                "dryRun": True,
                "account": alias,
                "session": session_name,
                "autoStop": not args.keep,
                "driveModelDir": drive_model_dir if args.mount_drive else None,
                "outputDir": str(out_dir) if out_dir else None,
                "steps": plan,
            },
            args.json,
        )
        return 0

    alias, before_accounts = pick_account(cfg, args.account, args.allow_disabled)
    before_entry = next((a for a in before_accounts if a["alias"].lower() == alias.lower()), None)
    balance_before = before_entry["balance"] if before_entry else None

    hw_flags = []
    if args.gpu:
        hw_flags += ["--gpu", args.gpu.upper()]
    if args.tpu:
        hw_flags += ["--tpu", args.tpu.upper()]
    if args.high_mem:
        hw_flags.append("--high-mem")

    logs: List[Dict[str, Any]] = []
    downloaded_files: List[str] = []
    job_error: Optional[str] = None
    stopped = False

    def exec_step(label: str, subargs: List[str], timeout: int = 3600) -> Tuple[int, str, str]:
        rc, out, err = run_cmd(colabx_cmd(cfg, *subargs), timeout=timeout)
        logs.append({"step": label, "rc": rc, "stdout": out[-4000:], "stderr": err[-2000:]})
        return rc, out, err

    try:
        if not needs_session_lifecycle:
            run_args = ["run", alias, "run", *hw_flags, "--timeout", "0", str(script)]
            rc, out, err = exec_step("run", run_args, timeout=7200)
            stopped = True
            if rc != 0:
                job_error = (err or out or f"colab run 失败 (rc={rc})").strip()
        else:
            rc, out, err = exec_step("new", ["run", alias, "new", "-s", session_name, *hw_flags], timeout=180)
            if rc != 0:
                raise RuntimeError(f"创建 Colab 运行时失败: {(err or out).strip()}")
            if args.mount_drive:
                rc, out, err = exec_step("drivemount", ["run", alias, "drivemount", "-s", session_name, "/content/drive"], timeout=120)
                if rc != 0:
                    raise RuntimeError(f"挂载 Google Drive 失败: {(err or out).strip()}")
            for local_file, remote_path in uploads:
                rc, out, err = exec_step("upload", ["run", alias, "upload", "-s", session_name, str(local_file), remote_path], timeout=600)
                if rc != 0:
                    raise RuntimeError(f"上传文件失败 ({local_file.name}): {(err or out).strip()}")
            remote_script = f"/content/{script.name}"
            rc, out, err = exec_step("upload-script", ["run", alias, "upload", "-s", session_name, str(script), remote_script], timeout=120)
            if rc != 0:
                raise RuntimeError(f"上传训练脚本失败: {(err or out).strip()}")
            bootstrap = (
                f"import os, runpy; os.environ['COLAB_DRIVE_MODEL_DIR']={drive_model_dir!r}; "
                f"runpy.run_path({remote_script!r}, run_name='__main__')"
            )
            rc, out, err = exec_step("exec", ["run", alias, "exec", "-s", session_name, bootstrap], timeout=7200)
            if rc != 0:
                raise RuntimeError(f"脚本执行失败: {(err or out).strip()}")
            if downloads and out_dir:
                out_dir.mkdir(parents=True, exist_ok=True)
                for remote in downloads:
                    local_target = out_dir / Path(remote).name
                    rc, out, err = exec_step("download", ["run", alias, "download", "-s", session_name, remote, str(local_target)], timeout=900)
                    if rc != 0:
                        raise RuntimeError(f"下载产物失败 ({remote}): {(err or out).strip()}")
                    downloaded_files.append(str(local_target))
    except Exception as exc:
        job_error = str(exc)
    finally:
        if needs_session_lifecycle and not args.keep:
            rc_stop, _, _ = exec_step("stop", ["run", alias, "stop", "-s", session_name], timeout=60)
            stopped = rc_stop == 0

    _, after_out, _ = run_cmd(colabx_cmd(cfg, "usage", alias), timeout=35)
    after_parsed = parse_usage(after_out)
    balance_after = after_parsed[0]["balance"] if after_parsed else None
    consumed = (
        round(max(0.0, balance_before - balance_after), 4)
        if (balance_before is not None and balance_after is not None)
        else None
    )
    summary = {
        "ok": job_error is None,
        "account": alias,
        "session": session_name,
        "autoStopped": stopped,
        "keptAlive": bool(args.keep),
        "driveModelDir": drive_model_dir if args.mount_drive else None,
        "downloadedFiles": downloaded_files,
        "balanceBefore": balance_before,
        "balanceAfter": balance_after,
        "cuConsumed": consumed,
        "error": job_error,
        "steps": logs,
    }
    emit(summary, args.json)
    return 0 if job_error is None else 1


def cmd_stop(cfg: Dict[str, Any], args: argparse.Namespace) -> int:
    alias = args.account
    if not VALID_ALIAS_RE.match(alias):
        raise RuntimeError(f"无效的账号别名: {alias}")
    stop_args = ["run", alias, "stop", "--all"] if args.all else ["run", alias, "stop", "-s", args.session]
    rc, out, err = run_cmd(colabx_cmd(cfg, *stop_args), timeout=60)
    _, usage_out, _ = run_cmd(colabx_cmd(cfg, "usage", alias), timeout=35)
    parsed = parse_usage(usage_out)
    payload = {
        "ok": rc == 0,
        "account": alias,
        "output": (out or err).strip(),
        "balance": parsed[0]["balance"] if parsed else None,
        "active": parsed[0]["active"] if parsed else None,
    }
    emit(payload, args.json)
    return 0 if rc == 0 else 1


def orca_drive_list(cfg: Dict[str, Any], folder_id: str) -> Dict[str, Any]:
    orca_cmd = resolve_orca_command(str(cfg.get("orcaCommand") or "orca"))
    rc, out, err = run_cmd([orca_cmd, "drive", "list", folder_id, "--limit", "50", "--json"], timeout=20)
    if rc != 0:
        raise RuntimeError((err or out or "orca drive list 失败").strip())
    data = json.loads(out.lstrip("\ufeff").strip())
    if data.get("ok") is False:
        raise RuntimeError(str((data.get("error") or {}).get("message") or "Drive 查询失败"))
    return data.get("result") or data.get("data") or data


def cmd_drive_list(cfg: Dict[str, Any], args: argparse.Namespace) -> int:
    root_id = str(cfg.get("driveFolderId") or "").strip()
    if not root_id:
        raise RuntimeError("尚未配置 Google Drive 文件夹 ID（driveFolderId）。请先在 Orca 插件设置中填写。")
    root_listing = orca_drive_list(cfg, root_id)
    files = root_listing.get("files") or root_listing.get("entries") or []
    target_listing = root_listing
    target_name = cfg.get("driveFolderName") or "模型库"
    if args.subfolder:
        sub = next(
            (
                f for f in files
                if f.get("mimeType") == "application/vnd.google-apps.folder"
                and str(f.get("name", "")).lower() == args.subfolder.lower()
            ),
            None,
        )
        if not sub:
            raise RuntimeError(f"在模型库中未找到子文件夹 '{args.subfolder}'，可先执行 drive-init 初始化目录。")
        target_listing = orca_drive_list(cfg, str(sub["id"]))
        target_name = f"{target_name}/{sub['name']}"
    emit({"folder": target_name, "folderId": root_id, "listing": target_listing}, args.json)
    return 0


def cmd_drive_init(cfg: Dict[str, Any], as_json: bool) -> int:
    root_id = str(cfg.get("driveFolderId") or "").strip()
    if not root_id:
        raise RuntimeError("尚未配置 Google Drive 文件夹 ID（driveFolderId）。")
    orca_cmd = resolve_orca_command(str(cfg.get("orcaCommand") or "orca"))
    root_listing = orca_drive_list(cfg, root_id)
    files = root_listing.get("files") or root_listing.get("entries") or []
    existing_map = {
        str(f.get("name", "")).lower(): str(f.get("id", ""))
        for f in files
        if f.get("mimeType") == "application/vnd.google-apps.folder"
    }
    created: List[str] = []
    existing: List[str] = []
    failed: List[Dict[str, str]] = []
    for name in cfg.get("driveSubfolders") or []:
        if name.lower() in existing_map:
            existing.append(name)
            continue
        rc, out, err = run_cmd([orca_cmd, "drive", "mkdir", name, "--in", root_id, "--json"], timeout=20)
        if rc == 0:
            created.append(name)
        else:
            failed.append({"name": name, "error": (err or out or "创建失败").strip()})
    emit({"folderId": root_id, "created": created, "existing": existing, "failed": failed}, as_json)
    return 0 if not failed else 1


def cmd_drive_upload(cfg: Dict[str, Any], args: argparse.Namespace) -> int:
    root_id = str(cfg.get("driveFolderId") or "").strip()
    if not root_id:
        raise RuntimeError("尚未配置 Google Drive 文件夹 ID（driveFolderId）。")
    local_file = Path(args.file).resolve()
    if not local_file.is_file():
        raise RuntimeError(f"待上传文件不存在: {local_file}")
    size_bytes = local_file.stat().st_size
    target_folder_id = root_id

    if args.subfolder:
        root_listing = orca_drive_list(cfg, root_id)
        files = root_listing.get("files") or root_listing.get("entries") or []
        sub = next(
            (
                f for f in files
                if f.get("mimeType") == "application/vnd.google-apps.folder"
                and str(f.get("name", "")).lower() == args.subfolder.lower()
            ),
            None,
        )
        if sub:
            target_folder_id = str(sub["id"])
        else:
            orca_cmd = resolve_orca_command(str(cfg.get("orcaCommand") or "orca"))
            rc, out, err = run_cmd([orca_cmd, "drive", "mkdir", args.subfolder, "--in", root_id, "--json"], timeout=20)
            if rc != 0:
                raise RuntimeError(f"创建子目录 '{args.subfolder}' 失败: {(err or out).strip()}")
            created_data = json.loads(out.lstrip("\ufeff").strip())
            res = created_data.get("result") or created_data
            target_folder_id = str(res.get("id") or res.get("folderId") or root_id)

    gdrive_path = str(cfg.get("gdrivePath") or "").strip()
    if gdrive_path and os.path.exists(gdrive_path):
        rc, out, err = run_cmd([gdrive_path, "files", "upload", "--parent", target_folder_id, str(local_file)], timeout=3600)
        if rc != 0:
            raise RuntimeError(f"gdrive 上传失败: {(err or out).strip()}")
        emit(
            {
                "ok": True,
                "method": "gdrive",
                "file": str(local_file),
                "bytes": size_bytes,
                "targetFolderId": target_folder_id,
                "output": out.strip(),
            },
            args.json,
        )
        return 0

    if size_bytes <= ORCA_DRIVE_UPLOAD_MAX_BYTES:
        orca_cmd = resolve_orca_command(str(cfg.get("orcaCommand") or "orca"))
        rc, out, err = run_cmd([orca_cmd, "drive", "upload", str(local_file), "--folder", target_folder_id, "--json"], timeout=120)
        if rc != 0:
            raise RuntimeError(f"orca drive upload 失败: {(err or out).strip()}")
        emit(
            {
                "ok": True,
                "method": "orca-drive",
                "file": str(local_file),
                "bytes": size_bytes,
                "targetFolderId": target_folder_id,
                "output": out.strip(),
            },
            args.json,
        )
        return 0

    raise RuntimeError(
        f"文件大小为 {size_bytes / (1024 * 1024):.1f} MB，超过 orca drive upload 的 550 KB 上限，"
        "且插件未配置 gdrivePath。请在 Orca 插件设置配置 gdrive 可执行文件路径并完成 `gdrive account add`，"
        "或在 Colab 运行时中使用 `--mount-drive` 直接写入 /content/drive/MyDrive/模型库。"
    )


def cmd_drive_snippet(cfg: Dict[str, Any]) -> int:
    folder_name = cfg.get("driveFolderName") or "模型库"
    subfolders = cfg.get("driveSubfolders") or ["loras", "checkpoints"]
    print(
        f"""# 在 Colab 训练/推理脚本中直接读取已挂载的 Google Drive 模型库
import os
from pathlib import Path

MODEL_ROOT = Path(os.environ.get("COLAB_DRIVE_MODEL_DIR", "/content/drive/MyDrive/{folder_name}"))
print("Model root:", MODEL_ROOT, "exists:", MODEL_ROOT.exists())
for sub in {subfolders!r}:
    p = MODEL_ROOT / sub
    print(f"  {{sub}}: {{len(list(p.glob('*'))) if p.exists() else 0}} items")
"""
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Google Colab Cowork CLI helper")
    sub = p.add_subparsers(dest="command", required=True)

    p_doc = sub.add_parser("doctor", help="检查本地 Colab / Drive / 目录环境就绪状态")
    p_doc.add_argument("--json", action="store_true")

    p_st = sub.add_parser("status", help="查看已启用账号余额、Drive 模型库和本地产出目录")
    p_st.add_argument("--json", action="store_true")

    p_run = sub.add_parser("run-job", help="在已启用的 Colab 账号上运行训练/推理脚本并自动关机核账")
    p_run.add_argument("script", help="本地 Python 脚本路径")
    p_run.add_argument("--account", help="指定已启用的账号别名（省略则自动选余额最高且空闲的启用账号）")
    p_run.add_argument("--allow-disabled", action="store_true", help="允许显式使用已停用账号")
    p_run.add_argument("--gpu", help="GPU 型号: T4 / L4 / A100 / G4 / H100")
    p_run.add_argument("--tpu", help="TPU 型号: V5E1 / V6E1")
    p_run.add_argument("--high-mem", action="store_true", help="申请高内存机型")
    p_run.add_argument("--session", help="自定义会话名")
    p_run.add_argument("--mount-drive", action="store_true", help="挂载 Google Drive 模型库到 /content/drive")
    p_run.add_argument("--upload", action="append", help="上传额外文件: LOCAL 或 LOCAL:/remote/path")
    p_run.add_argument("--download", action="append", help="训练后下载远程文件到本地产出目录")
    p_run.add_argument("--out-dir", help="覆盖本地下载目录（默认使用插件首个已启用产出目录）")
    p_run.add_argument("--keep", action="store_true", help="保留实例不自动停机（默认强制自动停机）")
    p_run.add_argument("--dry-run", action="store_true", help="仅打印执行计划，不启动实例不花 CU")
    p_run.add_argument("--json", action="store_true")

    p_stop = sub.add_parser("stop", help="停止 Colab 实例并核对余额")
    p_stop.add_argument("--account", required=True)
    group = p_stop.add_mutually_exclusive_group(required=True)
    group.add_argument("--session")
    group.add_argument("--all", action="store_true")
    p_stop.add_argument("--json", action="store_true")

    p_dl = sub.add_parser("drive-list", help="列出配置的 Drive 模型库内容")
    p_dl.add_argument("--subfolder")
    p_dl.add_argument("--json", action="store_true")

    p_di = sub.add_parser("drive-init", help="在配置的 Drive 模型库中初始化标准子目录")
    p_di.add_argument("--json", action="store_true")

    p_du = sub.add_parser("drive-upload", help="上传模型/LoRA/文件到配置的 Drive 模型库")
    p_du.add_argument("file")
    p_du.add_argument("--subfolder")
    p_du.add_argument("--json", action="store_true")

    sub.add_parser("drive-snippet", help="输出在 Colab 中读取 Drive 模型库的 Python 模板代码")
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    cfg = load_runtime_config()
    try:
        if args.command == "doctor":
            return cmd_doctor(cfg, args.json)
        if args.command == "status":
            return cmd_status(cfg, args.json)
        if args.command == "run-job":
            return cmd_run_job(cfg, args)
        if args.command == "stop":
            return cmd_stop(cfg, args)
        if args.command == "drive-list":
            return cmd_drive_list(cfg, args)
        if args.command == "drive-init":
            return cmd_drive_init(cfg, args.json)
        if args.command == "drive-upload":
            return cmd_drive_upload(cfg, args)
        if args.command == "drive-snippet":
            return cmd_drive_snippet(cfg)
        parser.error(f"unknown command: {args.command}")
        return 2
    except Exception as exc:
        if getattr(args, "json", False):
            emit({"ok": False, "error": str(exc)}, True)
        else:
            print(f"错误: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
