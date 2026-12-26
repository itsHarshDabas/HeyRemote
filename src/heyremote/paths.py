"""Where HeyRemote keeps its config, keys and logs, per OS."""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path


def config_dir() -> Path:
    override = os.environ.get("HEYREMOTE_HOME")
    if override:
        d = Path(override).expanduser()
    elif sys.platform == "win32":
        d = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / "HeyRemote"
    elif sys.platform == "darwin":
        d = Path.home() / "Library" / "Application Support" / "HeyRemote"
    else:
        d = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "heyremote"
    d.mkdir(parents=True, exist_ok=True)
    if sys.platform != "win32":
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass
    return d


def settings_path() -> Path:
    return config_dir() / "heyremote.toml"


def actions_path() -> Path:
    return config_dir() / "actions.toml"


def identity_path() -> Path:
    return config_dir() / "identity.key"


def devices_path() -> Path:
    return config_dir() / "devices.json"


def pairing_path() -> Path:
    return config_dir() / "pairing.json"


def audit_path() -> Path:
    return config_dir() / "audit.log"


def log_path() -> Path:
    return config_dir() / "heyremote.log"


def write_private(path: Path, data: str) -> None:
    """Write a file only this user can read (atomic replace, 0600 where the OS supports it)."""
    # A name of its own: the server, the TUI and a command can write the same file at the same time.
    tmp = path.with_name(f"{path.name}.{os.getpid()}-{threading.get_ident()}.tmp")
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(data)
        os.replace(tmp, path)
    except OSError:
        tmp.unlink(missing_ok=True)
        raise


def create_private(path: Path, data: str) -> bool:
    """Like write_private, but never over a file that is there already."""
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(data)
    return True


def heyagent_control_path() -> Path:
    """HeyAgent's control.json (same rules as heyagent.paths)."""
    override = os.environ.get("HEYAGENT_HOME")
    if override:
        return Path(override).expanduser() / "control.json"
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / "HeyAgent" / "control.json"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "HeyAgent" / "control.json"
    base = os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    return Path(base) / "heyagent" / "control.json"
