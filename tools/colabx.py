#!/usr/bin/env python3
"""Multi-account wrapper for the official Google Colab CLI (google-colab-cli).

The colab CLI stores exactly one OAuth token in Windows Credential Manager under
service "google-colab-cli". This wrapper keeps one token per alias in the same
credential locker (service "google-colab-cli-accounts") and swaps the requested
alias's token into the CLI's slot for the duration of a command, then restores
the previous token. Each alias also gets its own colab CLI config directory.

Usage:
  colabx adopt <alias>            save the currently logged-in token as <alias>
  colabx login <alias>            interactive OAuth login for <alias>
  colabx whoami <alias>           show the email of <alias>
  colabx usage [alias ...]        compute-unit balance (all accounts if no alias)
  colabx run <alias> <args...>    run any colab CLI command as <alias>
  colabx list                     list known accounts
"""
import json
import os
import subprocess
import sys
from contextlib import contextmanager

import keyring

MAIN_SERVICE = "google-colab-cli"
MAIN_USER = "oauth_token"
VAULT_SERVICE = "google-colab-cli-accounts"
ROOT = os.path.join(os.path.expanduser("~"), ".config", "colab-cli")
REGISTRY = os.path.join(ROOT, "accounts.json")


def find_colab() -> str:
    exe = os.path.join(os.environ.get("APPDATA", ""), "Python", "Python312", "Scripts", "colab.exe")
    if os.path.exists(exe):
        return exe
    from shutil import which

    found = which("colab")
    if found:
        return found
    sys.exit("colab CLI not found (expected %APPDATA%\\Python\\Python312\\Scripts\\colab.exe)")


COLAB = find_colab()


def get_main():
    return keyring.get_password(MAIN_SERVICE, MAIN_USER)


def set_main(token):
    if token:
        keyring.set_password(MAIN_SERVICE, MAIN_USER, token)
    else:
        try:
            keyring.delete_password(MAIN_SERVICE, MAIN_USER)
        except Exception:
            pass


def vault_get(alias):
    return keyring.get_password(VAULT_SERVICE, alias)


def vault_set(alias, token):
    keyring.set_password(VAULT_SERVICE, alias, token)


def vault_del(alias):
    try:
        keyring.delete_password(VAULT_SERVICE, alias)
    except Exception:
        pass


def load_registry():
    try:
        with open(REGISTRY, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_registry(reg):
    os.makedirs(ROOT, exist_ok=True)
    with open(REGISTRY, "w", encoding="utf-8") as f:
        json.dump(reg, f, indent=2)


def config_path(alias):
    d = os.path.join(ROOT, "accounts", alias)
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, "sessions.json")


def colab_cmd(alias, args):
    return [COLAB, "--config", config_path(alias)] + list(args)


@contextmanager
def swapped(alias):
    token = vault_get(alias)
    if not token:
        sys.exit(f"Account '{alias}' is not logged in. Run: colabx login {alias}")
    prev = get_main()
    set_main(token)
    try:
        yield
    finally:
        set_main(prev)


def run(alias, args):
    return subprocess.run(colab_cmd(alias, args), check=False).returncode


def whoami(alias):
    """Return the email shown by `colab whoami` for alias, or None."""
    p = subprocess.run(
        colab_cmd(alias, ["whoami"]),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    for line in (p.stdout + "\n" + p.stderr).splitlines():
        if line.strip().lower().startswith("email:"):
            return line.split(":", 1)[1].strip()
    return None


def cmd_adopt(args):
    if len(args) != 1:
        sys.exit("usage: colabx adopt <alias>")
    alias = args[0]
    token = get_main()
    if not token:
        sys.exit("No logged-in colab account in Credential Manager. Run `colab login` via `colabx login <alias>` first.")
    vault_set(alias, token)
    reg = load_registry()
    reg[alias] = {"email": whoami(alias) or ""}
    save_registry(reg)
    print(f"Saved current Colab login as '{alias}' ({reg[alias]['email']})")


def cmd_login(args):
    if len(args) != 1:
        sys.exit("usage: colabx login <alias>")
    alias = args[0]
    prev = get_main()
    existing = vault_get(alias)
    if existing:
        set_main(existing)
    else:
        set_main(None)
    print(f"Logging in '{alias}'. Follow the URL and paste the authorization code below.\n")
    try:
        rc = subprocess.run(colab_cmd(alias, ["usage"]), check=False).returncode
    except KeyboardInterrupt:
        rc = 130
    token = get_main()
    if rc == 0 and token:
        vault_set(alias, token)
        email = whoami(alias) or ""
        reg = load_registry()
        reg[alias] = {"email": email}
        save_registry(reg)
        print(f"\nLogged in '{alias}' as {email or '(unknown email)'}")
    else:
        print(f"\nLogin for '{alias}' did not complete (exit {rc}).")
    set_main(prev)
    sys.exit(rc)


def cmd_whoami(args):
    if len(args) != 1:
        sys.exit("usage: colabx whoami <alias>")
    alias = args[0]
    with swapped(alias):
        rc = run(alias, ["whoami"])
    sys.exit(rc)


def cmd_usage(args):
    reg = load_registry()
    aliases = args if args else list(reg.keys())
    if not aliases:
        sys.exit("No accounts known yet. Run: colabx adopt <alias> or colabx login <alias>")
    overall = 0
    for i, alias in enumerate(aliases):
        if i:
            print()
        email = reg.get(alias, {}).get("email", "")
        token = vault_get(alias)
        if not token:
            print(f"== {alias} ({email or 'not logged in'}) ==\n  not logged in")
            overall = 1
            continue
        print(f"== {alias} ({email}) ==")
        with swapped(alias):
            p = subprocess.run(
                colab_cmd(alias, ["usage"]),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            for line in (p.stdout or p.stderr).strip().splitlines():
                print(f"  {line.strip()}")
            if p.returncode != 0:
                overall = 1
    sys.exit(overall)


def cmd_run(args):
    if len(args) < 2:
        sys.exit("usage: colabx run <alias> <colab args...>")
    alias, rest = args[0], args[1:]
    with swapped(alias):
        rc = run(alias, rest)
    sys.exit(rc)


def cmd_list(_args):
    reg = load_registry()
    if not reg:
        print("(no accounts yet)")
    for alias, info in reg.items():
        email = info.get("email", "")
        state = "logged in" if vault_get(alias) else "missing token"
        print(f"{alias}\t{email}\t{state}")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(0)
    cmd, rest = sys.argv[1], sys.argv[2:]
    {
        "adopt": cmd_adopt,
        "login": cmd_login,
        "whoami": cmd_whoami,
        "usage": cmd_usage,
        "run": cmd_run,
        "list": cmd_list,
    }.get(cmd, lambda _a: sys.exit(f"unknown command: {cmd}\n{__doc__}"))(rest)


if __name__ == "__main__":
    main()
