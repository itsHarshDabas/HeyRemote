"""Settings (heyremote.toml) and the script allowlist (actions.toml)."""

from __future__ import annotations

import copy
import os
import re
import shutil
import socket
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

if sys.version_info >= (3, 11):
    import tomllib
else:  # pragma: no cover
    import tomli as tomllib

from heyremote import paths

DEFAULTS: dict[str, Any] = {
    "server": {
        "host": "0.0.0.0",
        "port": 47900,
        "name": "",
        "allow_public_ips": False,   # only phones on private (LAN) addresses may connect
        "max_message_kb": 4096,
        "max_connections": 8,
    },
    "limits": {
        "handshake_failures": 5,     # bad handshakes from one IP within 10 minutes...
        "block_minutes": 15,         # ...block that IP for this long
        "runs_per_minute": 20,       # per phone
        "concurrent_runs": 3,        # per phone
    },
    "heyagent": {
        "enabled": True,
        "approve_all_from_phone": True,  # may a phone let an agent work without asking?
        "start_action": "heyagent-start",
        "stop_action": "heyagent-stop",
    },
}

SETTINGS_TEMPLATE = """# HeyRemote settings. Restart HeyRemote after editing (heyremote restart, or r in the TUI).

[server]
host = "0.0.0.0"          # listen on every network card; phones still need to be paired
port = 47900
name = ""                 # shown on the phone; empty = this PC's name
allow_public_ips = false  # true lets non-LAN addresses connect (port forwarding). Not recommended.

[limits]
handshake_failures = 5    # failed logins from one IP in 10 minutes before it is blocked
block_minutes = 15
runs_per_minute = 20      # per phone
concurrent_runs = 3       # per phone

[heyagent]
enabled = true            # relay HeyAgent (chat, approvals, models, permissions, voices) to the phone
approve_all_from_phone = true  # false: "Approve all" can only be turned on at the PC
start_action = "heyagent-start"
stop_action = "heyagent-stop"
"""

ACTIONS_TEMPLATE = r"""# The ONLY things a paired phone can run on this PC.
#
# Each action is a program and its arguments, run directly (never through a shell), so a phone
# cannot add `&& del ...` or anything else. Arguments the phone fills in are declared under
# [action.params.NAME] with a type, and must be a whole argument written as "{NAME}".
#
#   type = "choice"  options = ["a", "b"]
#   type = "int"     min = 0  max = 100
#   type = "text"    pattern = "^[a-z0-9-]{1,40}$"  (required; the whole value must match)
#
# confirm = true makes the phone ask "Are you sure?" first.
# HeyRemote reloads this file on its own when you save it.

[[action]]
id = "heyagent-start"
label = "Start HeyAgent"
description = "Boot the HeyAgent voice daemon in the background."
icon = "rocket"
run = ["heyagent", "start"]
timeout = 120

[[action]]
id = "heyagent-stop"
label = "Stop HeyAgent"
icon = "stop"
run = ["heyagent", "stop"]
timeout = 30

[[action]]
id = "heyagent-status"
label = "HeyAgent status"
icon = "info"
run = ["heyagent", "status"]
timeout = 15

# --- Examples. Remove the leading # to turn one on. ---------------------------------------

# Needs the bubble: pip install "hey-agent[bubble]"
# [[action]]
# id = "heyagent-bubble"
# label = "Show the bubble"
# icon = "bubble"
# run = ["heyagent", "bubble", "--detach"]
# timeout = 30

# [[action]]
# id = "lock"
# label = "Lock this PC"
# icon = "lock"
# run = ["rundll32.exe", "user32.dll,LockWorkStation"]

# [[action]]
# id = "sleep-in"
# label = "Shut down in N minutes"
# icon = "power"
# confirm = true
# run = ["shutdown", "/s", "/t", "{seconds}"]
# [action.params.seconds]
# type = "choice"
# options = ["60", "600", "1800"]

# [[action]]
# id = "git-pull"
# label = "Pull my project"
# run = ["git", "-C", "C:/Users/me/code/project", "pull", "--ff-only"]
# timeout = 60
"""

ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
PARAM_RE = re.compile(r"\{([a-z][a-z0-9_]{0,19})\}")
# Characters that cmd.exe treats specially. Refused in every text parameter on every OS, because a
# .bat or .cmd script on Windows re-parses its arguments through cmd.exe.
WINDOWS_META = set('"%^&|<>!\r\n\t`$;')


class ConfigError(ValueError):
    pass


def _merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def load_settings(path: Path | None = None) -> dict[str, Any]:
    path = path or paths.settings_path()
    data: dict[str, Any] = {}
    if path.exists():
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    cfg = _merge(DEFAULTS, data)
    if not cfg["server"].get("name"):
        cfg["server"]["name"] = socket.gethostname()
    return cfg


def write_templates(force: bool = False) -> list[Path]:
    written = []
    for p, text in ((paths.settings_path(), SETTINGS_TEMPLATE), (paths.actions_path(), ACTIONS_TEMPLATE)):
        if force or not p.exists():
            paths.write_private(p, text)
            written.append(p)
    return written


@dataclass
class Param:
    name: str
    type: str
    options: list[str] = field(default_factory=list)
    min: int | None = None
    max: int | None = None
    pattern: str | None = None
    label: str = ""

    def public(self) -> dict[str, Any]:
        d: dict[str, Any] = {"name": self.name, "type": self.type, "label": self.label or self.name}
        if self.type == "choice":
            d["options"] = self.options
        if self.type == "int":
            d["min"], d["max"] = self.min, self.max
        return d

    def check(self, value: Any) -> str:
        if self.type == "choice":
            v = str(value)
            if v not in self.options:
                raise ValueError(f"{self.name} must be one of {', '.join(self.options)}")
            return v
        if self.type == "int":
            if isinstance(value, bool):
                raise ValueError(f"{self.name} must be a whole number")
            try:
                n = int(str(value).strip(), 10)
            except ValueError:
                raise ValueError(f"{self.name} must be a whole number") from None
            if (self.min is not None and n < self.min) or (self.max is not None and n > self.max):
                raise ValueError(f"{self.name} must be between {self.min} and {self.max}")
            return str(n)
        v = str(value)
        if len(v) > 200 or any(c in WINDOWS_META for c in v) or "\x00" in v:
            raise ValueError(f"{self.name} has characters that are not allowed")
        if not re.fullmatch(self.pattern or "", v):
            raise ValueError(f"{self.name} is not in the allowed format")
        return v


@dataclass
class Action:
    id: str
    label: str
    run: list[str]
    description: str = ""
    icon: str = ""
    timeout: float = 60
    confirm: bool = False
    cwd: str | None = None
    params: dict[str, Param] = field(default_factory=dict)

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "label": self.label, "description": self.description, "icon": self.icon,
                "confirm": self.confirm, "params": [p.public() for p in self.params.values()]}

    def argv(self, values: dict[str, Any] | None) -> list[str]:
        """The exact argument list to run. Raises ValueError for anything not allowed."""
        values = values or {}
        if not isinstance(values, dict):
            raise ValueError("params must be an object")
        extra = set(values) - set(self.params)
        if extra:
            raise ValueError(f"unknown parameter {sorted(extra)[0]}")
        checked = {}
        for name, p in self.params.items():
            if name not in values:
                raise ValueError(f"missing parameter {name}")
            checked[name] = p.check(values[name])
        out = []
        for part in self.run:
            m = PARAM_RE.fullmatch(part)
            out.append(checked[m.group(1)] if m else part)
        return out


def _parse_action(raw: dict[str, Any]) -> Action:
    aid = str(raw.get("id", ""))
    if not ID_RE.match(aid):
        raise ConfigError(f"action id '{aid}' must be lowercase letters, digits, - or _")
    run = raw.get("run")
    if not isinstance(run, list) or not run or not all(isinstance(x, str) and x for x in run):
        raise ConfigError(f"{aid}: run must be a non-empty list of strings, e.g. [\"heyagent\", \"start\"]")
    params: dict[str, Param] = {}
    for name, p in (raw.get("params") or {}).items():
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,19}", name):
            raise ConfigError(f"{aid}: bad parameter name '{name}'")
        t = p.get("type")
        if t == "choice":
            opts = p.get("options")
            if not isinstance(opts, list) or not opts:
                raise ConfigError(f"{aid}.{name}: choice needs options")
            params[name] = Param(name, t, options=[str(o) for o in opts], label=str(p.get("label", "")))
        elif t == "int":
            params[name] = Param(name, t, min=p.get("min"), max=p.get("max"), label=str(p.get("label", "")))
        elif t == "text":
            pat = p.get("pattern")
            if not pat:
                raise ConfigError(f"{aid}.{name}: text parameters need a pattern (an allowlist regex)")
            try:
                re.compile(pat)
            except re.error as e:
                raise ConfigError(f"{aid}.{name}: bad pattern: {e}") from None
            params[name] = Param(name, t, pattern=pat, label=str(p.get("label", "")))
        else:
            raise ConfigError(f"{aid}.{name}: type must be choice, int or text")
    used = set()
    for part in run:
        if PARAM_RE.search(part) and not PARAM_RE.fullmatch(part):
            raise ConfigError(f"{aid}: a parameter must be a whole argument (\"{{name}}\"), not part of '{part}'")
        m = PARAM_RE.fullmatch(part)
        if m:
            if m.group(1) not in params:
                raise ConfigError(f"{aid}: run uses {{{m.group(1)}}} but no such parameter is declared")
            used.add(m.group(1))
    if PARAM_RE.fullmatch(run[0]):
        raise ConfigError(f"{aid}: the program itself can't be a parameter")
    for name in params:
        if name not in used:
            raise ConfigError(f"{aid}: parameter {name} is declared but not used in run")
    if any(p.type == "text" for p in params.values()) and sys.platform == "win32":
        exe = shutil.which(run[0]) or run[0]
        if exe.lower().endswith((".bat", ".cmd")):
            raise ConfigError(f"{aid}: text parameters can't be passed to a .bat/.cmd script (cmd.exe re-parses "
                              "them). Use choice/int parameters, or call powershell/python directly.")
    timeout = float(raw.get("timeout", 60))
    if not 1 <= timeout <= 3600:
        raise ConfigError(f"{aid}: timeout must be 1-3600 seconds")
    cwd = raw.get("cwd")
    if cwd is not None and not os.path.isdir(os.path.expanduser(str(cwd))):
        raise ConfigError(f"{aid}: cwd {cwd} does not exist")
    return Action(id=aid, label=str(raw.get("label") or aid)[:60], run=run,
                  description=str(raw.get("description", ""))[:200], icon=str(raw.get("icon", ""))[:20],
                  timeout=timeout, confirm=bool(raw.get("confirm", False)),
                  cwd=os.path.expanduser(str(cwd)) if cwd else None, params=params)


def parse_actions(text: str) -> dict[str, Action]:
    data = tomllib.loads(text)
    actions: dict[str, Action] = {}
    for raw in data.get("action", []):
        a = _parse_action(raw)
        if a.id in actions:
            raise ConfigError(f"action id '{a.id}' is used twice")
        actions[a.id] = a
    return actions


class ActionStore:
    """actions.toml, reloaded when it changes. A broken file keeps the last good list (and says why)."""

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or paths.actions_path()
        self._mtime = -2.0
        self.actions: dict[str, Action] = {}
        self.error: str | None = None
        self.refresh()

    def refresh(self) -> dict[str, Action]:
        try:
            m = self.path.stat().st_mtime
        except OSError:
            m = -1.0
        if m == self._mtime:
            return self.actions
        self._mtime = m
        if m < 0:
            self.actions, self.error = {}, None
            return self.actions
        try:
            self.actions = parse_actions(self.path.read_text(encoding="utf-8"))
            self.error = None
        except (ConfigError, tomllib.TOMLDecodeError, OSError) as e:
            self.error = str(e)
        return self.actions
