"""Start/stop HeyRemote in the background, and launch it at login (on or off)."""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from heyremote import __version__, paths


def status() -> dict[str, Any] | None:
    """The running server's status file, or None if no server is running."""
    p = paths.config_dir() / "status.json"
    try:
        st = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not pid_alive(int(st.get("pid", 0))) or time.time() - float(st.get("updated", 0)) > 15:
        return None
    return st


def pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if sys.platform == "win32":
        import ctypes

        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ctypes.windll.kernel32.GetExitCodeProcess(h, ctypes.byref(code))
        ctypes.windll.kernel32.CloseHandle(h)
        return code.value == 259  # STILL_ACTIVE
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _python_no_window() -> str:
    exe = sys.executable
    if sys.platform == "win32":
        w = os.path.join(os.path.dirname(exe), "pythonw.exe")
        if os.path.exists(w):
            return w
    return exe


def start_background(wait: float = 8.0) -> int:
    st = status()
    if st:
        if st.get("version") == __version__:
            return int(st["pid"])
        stop_background()  # still the old one from before an update
    args = [_python_no_window(), "-m", "heyremote", "serve"]
    kwargs: dict[str, Any] = {"stdin": subprocess.DEVNULL, "stdout": open(paths.log_path(), "a"),
                              "stderr": subprocess.STDOUT, "close_fds": True}
    if sys.platform == "win32":
        kwargs["creationflags"] = 0x8 | 0x200 | 0x08000000  # DETACHED, NEW_PROCESS_GROUP, NO_WINDOW
    else:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(args, **kwargs)
    end = time.monotonic() + wait
    while time.monotonic() < end:
        if status():
            return proc.pid
        if proc.poll() is not None:
            raise RuntimeError(f"HeyRemote exited early; see {paths.log_path()}")
        time.sleep(0.2)
    raise RuntimeError(f"HeyRemote did not start in time; see {paths.log_path()}")


def stop_background(timeout: float = 8.0) -> bool:
    st = status()
    if not st:
        return True
    pid = int(st["pid"])
    try:
        os.kill(pid, signal.SIGTERM)  # TerminateProcess on Windows
    except OSError:
        pass
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if not pid_alive(pid):
            try:
                (paths.config_dir() / "status.json").unlink()
            except OSError:
                pass
            return True
        time.sleep(0.2)
    return False


# --------------------------------------------------------------- start at login
def _startup_file() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
        return base / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "HeyRemote.vbs"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "LaunchAgents" / "com.heyremote.server.plist"
    base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "autostart" / "heyremote.desktop"


def startup_enabled() -> bool:
    return _startup_file().exists()


def set_startup(on: bool) -> Path:
    f = _startup_file()
    if not on:
        if sys.platform == "darwin" and f.exists():
            subprocess.run(["launchctl", "unload", str(f)], capture_output=True)
        f.unlink(missing_ok=True)
        return f
    f.parent.mkdir(parents=True, exist_ok=True)
    py = _python_no_window()
    if sys.platform == "win32":
        # A .vbs in the Startup folder starts HeyRemote hidden at login, with no console window and
        # no admin rights or scheduled task needed.
        q = py.replace('"', '""')
        f.write_text(
            'Set sh = CreateObject("WScript.Shell")\r\n'
            f'sh.Run """{q}"" -m heyremote serve", 0, False\r\n',
            encoding="utf-8",
        )
    elif sys.platform == "darwin":
        f.write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.heyremote.server</string>
  <key>ProgramArguments</key><array><string>{py}</string><string>-m</string><string>heyremote</string><string>serve</string></array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>{paths.log_path()}</string>
  <key>StandardErrorPath</key><string>{paths.log_path()}</string>
</dict></plist>
""", encoding="utf-8")
    else:
        f.write_text(f"""[Desktop Entry]
Type=Application
Name=HeyRemote
Exec="{py}" -m heyremote serve
X-GNOME-Autostart-enabled=true
NoDisplay=true
""", encoding="utf-8")
    return f


def firewall_hint(port: int) -> str | None:
    if sys.platform != "win32":
        return None
    return ("If your phone can't reach this PC, allow HeyRemote through Windows Firewall on PRIVATE networks only "
            "(run in an admin terminal):\n"
            f'  netsh advfirewall firewall add rule name="HeyRemote" dir=in action=allow protocol=TCP '
            f"localport={port} profile=private")
