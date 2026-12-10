"""A small TUI to manage HeyRemote: server on/off, start at login, pairing, phones, scripts, audit log."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from typing import Any

from rich.text import Text
from textual import on, work
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical
from textual.screen import ModalScreen
from textual.widgets import DataTable, Footer, Label, RichLog, Static, TabbedContent, TabPane

from heyremote import __version__, paths
from heyremote import service
from heyremote.config import ActionStore, load_settings
from heyremote.crypto import fingerprint
from heyremote.guard import Audit
from heyremote.store import Devices, PairingTicket, lan_addresses, load_identity, pair_uri

BG = "#0b0e14"
PANEL = "#11151f"
ACCENT = "#22d3ee"
GOOD = "#10b981"
BAD = "#f87171"
MUTED = "#6b7280"
AMBER = "#fbbf24"

LOGO = "╦ ╦┌─┐┬ ┬╦═╗┌─┐┌┬┐┌─┐┌┬┐┌─┐\n╠═╣├┤ └┬┘╠╦╝├┤ ││││ │ │ ├┤\n╩ ╩└─┘ ┴ ╩╚═└─┘┴ ┴└─┘ ┴ └─┘"

EVENT_STYLE = {
    "paired": GOOD, "connected": ACCENT, "disconnected": MUTED, "run": AMBER, "run_done": AMBER,
    "handshake_failed": BAD, "refused": BAD, "bad_frame": BAD, "run_limited": BAD,
    "heyagent_approval": "#a78bfa", "server_started": GOOD, "server_stopped": MUTED,
}


def qr_text(data: str) -> Text:
    """The QR code as half-block characters, black on white so phones can read it on any theme."""
    import segno

    rows = [list(r) for r in segno.make(data, error="l").matrix_iter(scale=1, border=2)]
    if len(rows) % 2:
        rows.append([0] * len(rows[0]))
    out = Text()
    for top, bottom in zip(rows[::2], rows[1::2]):
        line = "".join({(1, 1): "█", (1, 0): "▀", (0, 1): "▄", (0, 0): " "}[(bool(a), bool(b))]
                       for a, b in zip(top, bottom))
        out.append(line + "\n", style="#000000 on #ffffff")
    return out


def ago(ts: float | None) -> str:
    if not ts:
        return "never"
    s = time.time() - ts
    if s < 60:
        return "just now"
    if s < 3600:
        return f"{int(s // 60)} min ago"
    if s < 86400:
        return f"{int(s // 3600)} h ago"
    return time.strftime("%Y-%m-%d", time.localtime(ts))


class PairScreen(ModalScreen[str | None]):
    BINDINGS = [Binding("escape", "cancel", "Cancel")]
    DEFAULT_CSS = f"""
    PairScreen {{ align: center middle; background: {BG} 70%; }}
    #pairbox {{ width: auto; height: auto; padding: 1 3; background: {PANEL}; border: round {ACCENT}; }}
    #pairbox Label {{ width: 100%; content-align: center middle; }}
    #qr {{ width: auto; margin: 1 0; }}
    """

    def __init__(self, minutes: int = 5) -> None:
        super().__init__()
        self.minutes = minutes
        self.ticket = PairingTicket()
        self.end = time.time() + minutes * 60

    def compose(self) -> ComposeResult:
        cfg = load_settings()
        ident = load_identity()
        secret = self.ticket.open(self.minutes * 60)
        st = service.status() or {}
        uri = pair_uri(ident, secret, lan_addresses(), int(st.get("port") or cfg["server"]["port"]),
                       cfg["server"]["name"])
        with Vertical(id="pairbox"):
            yield Label(Text("Pair a phone", style=f"bold {ACCENT}"))
            yield Label(Text("In the HeyRemote app: Pair a PC > Scan", style=MUTED))
            yield Static(qr_text(uri), id="qr")
            yield Label(Text(f"PC fingerprint  {fingerprint(bytes(ident.public_key))}", style="bold"))
            yield Label("", id="pairstatus")

    def on_mount(self) -> None:
        self.set_interval(0.5, self.poll)

    def poll(self) -> None:
        d = self.ticket.read() or {}
        left = int(self.end - time.time())
        if d.get("paired"):
            self.ticket.close()
            self.dismiss(str(d["paired"]))
            return
        if int(d.get("tries", 0)) >= 3:
            self.ticket.close()
            self.query_one("#pairstatus", Label).update(Text("Too many wrong attempts. Code closed.", style=BAD))
            return
        if left <= 0:
            self.ticket.close()
            self.dismiss(None)
            return
        self.query_one("#pairstatus", Label).update(
            Text(f"Works once. Closes in {left // 60}:{left % 60:02d}.  Esc to cancel", style=MUTED))

    def action_cancel(self) -> None:
        self.ticket.close()
        self.dismiss(None)


class ConfirmScreen(ModalScreen[bool]):
    BINDINGS = [Binding("y", "yes", "Yes"), Binding("n,escape", "no", "No")]
    DEFAULT_CSS = f"""
    ConfirmScreen {{ align: center middle; background: {BG} 70%; }}
    #cbox {{ width: 60; height: auto; padding: 1 2; background: {PANEL}; border: round {BAD}; }}
    """

    def __init__(self, question: str) -> None:
        super().__init__()
        self.question = question

    def compose(self) -> ComposeResult:
        with Vertical(id="cbox"):
            yield Label(self.question)
            yield Label(Text("y = yes    n = no", style=MUTED))

    def action_yes(self) -> None:
        self.dismiss(True)

    def action_no(self) -> None:
        self.dismiss(False)


class HeyRemoteApp(App):
    TITLE = "HeyRemote"
    CSS = f"""
    Screen {{ background: {BG}; }}
    #top {{ height: 6; padding: 0 2; background: {PANEL}; }}
    #logo {{ width: 30; color: {ACCENT}; padding-top: 1; }}
    #summary {{ width: 1fr; padding: 1 2 0 2; }}
    TabbedContent {{ height: 1fr; }}
    DataTable {{ height: 1fr; background: {BG}; }}
    RichLog {{ background: {BG}; }}
    .hint {{ color: {MUTED}; padding: 0 1; height: auto; }}
    #overview {{ padding: 1 2; }}
    """
    BINDINGS = [
        Binding("s", "toggle_server", "Start/stop"),
        Binding("r", "restart", "Restart"),
        Binding("p", "pair", "Pair phone"),
        Binding("l", "toggle_startup", "Start at login"),
        Binding("x", "revoke", "Remove phone"),
        Binding("e", "edit_actions", "Edit scripts"),
        Binding("q", "quit", "Quit"),
    ]

    def compose(self) -> ComposeResult:
        with Horizontal(id="top"):
            yield Static(Text(LOGO), id="logo")
            yield Static("", id="summary")
        with TabbedContent(initial="tab-overview"):
            with TabPane("Overview", id="tab-overview"):
                yield Static("", id="overview")
            with TabPane("Phones", id="tab-phones"):
                yield DataTable(id="phones", cursor_type="row", zebra_stripes=True)
                yield Label("x removes the selected phone. It can't connect again until you pair it again.",
                            classes="hint")
            with TabPane("Scripts", id="tab-scripts"):
                yield DataTable(id="scripts", cursor_type="row", zebra_stripes=True)
                yield Label("", id="scripthint", classes="hint")
            with TabPane("Audit log", id="tab-audit"):
                yield RichLog(id="audit", wrap=True, markup=False)
        yield Footer()

    def on_mount(self) -> None:
        self.query_one("#phones", DataTable).add_columns("Phone", "Fingerprint", "Paired", "Last seen", "From")
        self.query_one("#scripts", DataTable).add_columns("Id", "Label", "Runs", "Confirm", "Timeout")
        self._audit_n = 0
        self._dev_keys: list[str] = []
        self.refresh_all()
        self.set_interval(2, self.refresh_all)

    # --------------------------------------------------------------- refresh
    def refresh_all(self) -> None:
        st = service.status()
        cfg = load_settings()
        startup = service.startup_enabled()
        devs = Devices().all()
        ident = load_identity()
        t = Text()
        t.append("● RUNNING" if st else "○ STOPPED", style=f"bold {GOOD if st else BAD}")
        t.append(f"   port {cfg['server']['port']}   ", style=MUTED)
        t.append("start at login: ", style=MUTED)
        t.append("ON" if startup else "OFF", style=f"bold {GOOD if startup else AMBER}")
        t.append(f"   v{__version__}\n", style=MUTED)
        t.append(f"{cfg['server']['name']}  ", style="bold")
        t.append(f"{', '.join(lan_addresses())}\n", style=MUTED)
        t.append("PC fingerprint ", style=MUTED)
        t.append(fingerprint(bytes(ident.public_key)), style=ACCENT)
        t.append(f"   {len(devs)} phone{'s' if len(devs) != 1 else ''} paired", style=MUTED)
        self.query_one("#summary", Static).update(t)

        o = Text()
        if not st:
            o.append("HeyRemote is stopped. Press s to start it.\n\n", style=AMBER)
        else:
            sessions = st.get("sessions") or []
            o.append("Connected now\n", style=f"bold {ACCENT}")
            if not sessions:
                o.append("  nobody\n", style=MUTED)
            for s in sessions:
                o.append(f"  {s['device']}", style="bold")
                o.append(f"  from {s['ip']}{'  · watching HeyAgent' if s.get('heyagent') else ''}\n", style=MUTED)
            ha = st.get("heyagent")
            o.append("\nHeyAgent relay  ", style=f"bold {ACCENT}")
            if ha is None:
                o.append("off in settings\n", style=MUTED)
            else:
                o.append("attached\n" if ha.get("connected") else "idle (attaches when a phone opens HeyAgent)\n",
                         style=GOOD if ha.get("connected") else MUTED)
            blocked = st.get("blocked") or {}
            o.append("\nBlocked addresses\n", style=f"bold {ACCENT}")
            if not blocked:
                o.append("  none\n", style=MUTED)
            for ip, left in blocked.items():
                o.append(f"  {ip}  ", style=BAD)
                o.append(f"{int(left) // 60 + 1} min left (too many failed logins)\n", style=MUTED)
            if st.get("actions_error"):
                o.append(f"\nactions.toml has an error: {st['actions_error']}\n", style=BAD)
        hint = service.firewall_hint(int(cfg["server"]["port"]))
        if hint:
            o.append("\n" + hint + "\n", style=MUTED)
        o.append(f"\nConfig folder: {paths.config_dir()}\n", style=MUTED)
        self.query_one("#overview", Static).update(o)

        table = self.query_one("#phones", DataTable)
        keys = list(devs)
        if keys != self._dev_keys or True:
            row = table.cursor_row
            table.clear()
            for k, d in devs.items():
                table.add_row(d.get("name", "?"), d.get("fingerprint", ""), ago(d.get("paired_at")),
                              ago(d.get("last_seen")), d.get("last_ip") or "", key=k)
            self._dev_keys = keys
            if keys:
                table.move_cursor(row=min(row, len(keys) - 1))

        store = ActionStore()
        st_table = self.query_one("#scripts", DataTable)
        st_table.clear()
        for a in store.actions.values():
            st_table.add_row(a.id, a.label, " ".join(a.run), "yes" if a.confirm else "", f"{int(a.timeout)}s")
        hint_t = Text(f"{paths.actions_path()}  ·  e opens it  ·  saved changes apply right away", style=MUTED)
        if store.error:
            hint_t = Text(f"Error in actions.toml: {store.error}", style=BAD)
        self.query_one("#scripthint", Label).update(hint_t)

        log = self.query_one("#audit", RichLog)
        recs = Audit().tail(300)
        if len(recs) != self._audit_n:
            log.clear()
            for r in recs:
                r = dict(r)
                ts = time.strftime("%m-%d %H:%M:%S", time.localtime(r.pop("ts", 0)))
                ev = str(r.pop("event", ""))
                line = Text(f"{ts}  ", style=MUTED)
                line.append(f"{ev:<18}", style=EVENT_STYLE.get(ev, "white"))
                line.append("  ".join(f"{k}={v}" for k, v in r.items()))
                log.write(line)
            self._audit_n = len(recs)

    # --------------------------------------------------------------- actions
    @work(thread=True, exclusive=True)
    def action_toggle_server(self) -> None:
        try:
            if service.status():
                service.stop_background()
                self.call_from_thread(self.notify, "HeyRemote stopped.")
            else:
                service.start_background()
                self.call_from_thread(self.notify, "HeyRemote is running.")
        except RuntimeError as e:
            self.call_from_thread(self.notify, str(e), severity="error")
        self.call_from_thread(self.refresh_all)

    @work(thread=True, exclusive=True)
    def action_restart(self) -> None:
        try:
            service.stop_background()
            service.start_background()
            self.call_from_thread(self.notify, "HeyRemote restarted.")
        except RuntimeError as e:
            self.call_from_thread(self.notify, str(e), severity="error")
        self.call_from_thread(self.refresh_all)

    def action_toggle_startup(self) -> None:
        on_now = service.startup_enabled()
        service.set_startup(not on_now)
        self.notify("HeyRemote will start when you log in." if not on_now else "Start at login is off.")
        self.refresh_all()

    def action_pair(self) -> None:
        if not service.status():
            try:
                service.start_background()
            except RuntimeError as e:
                self.notify(str(e), severity="error")
                return

        def done(name: str | None) -> None:
            if name:
                self.notify(f"Paired with {name}.")
            self.refresh_all()

        self.push_screen(PairScreen(), done)

    def action_revoke(self) -> None:
        table = self.query_one("#phones", DataTable)
        if not self._dev_keys or table.cursor_row is None or table.cursor_row >= len(self._dev_keys):
            self.notify("Open the Phones tab and pick a phone first.")
            return
        key = self._dev_keys[table.cursor_row]
        d = Devices().get(key) or {}

        def done(ok: bool | None) -> None:
            if ok:
                Devices().revoke(key)
                self.notify(f"Removed {d.get('name')}.")
                self.refresh_all()

        self.push_screen(ConfirmScreen(f"Remove {d.get('name')} ({d.get('fingerprint')})?"), done)

    def action_edit_actions(self) -> None:
        p = str(paths.actions_path())
        try:
            if sys.platform == "win32":
                os.startfile(p)  # type: ignore[attr-defined]
            elif sys.platform == "darwin":
                subprocess.Popen(["open", "-t", p])
            else:
                editor = os.environ.get("EDITOR")
                if editor:
                    with self.suspend():
                        subprocess.call([editor, p])
                else:
                    subprocess.Popen(["xdg-open", p])
        except OSError as e:
            self.notify(f"Could not open {p}: {e}", severity="error")


def run_tui() -> int:
    HeyRemoteApp().run()
    return 0
