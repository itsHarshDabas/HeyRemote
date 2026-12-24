"""A small TUI to manage HeyRemote: server on/off, start at login, pairing, phones, scripts, audit log."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from typing import Any

from rich.text import Text
from textual import work
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical, VerticalScroll
from textual.screen import ModalScreen
from textual.widgets import DataTable, Footer, Label, RichLog, Static, TabbedContent, TabPane

from heyremote import __version__, paths
from heyremote import service
from heyremote.config import ActionStore, load_settings
from heyremote.crypto import fingerprint
from heyremote.guard import Audit
from heyremote.store import Devices, PairingTicket, lan_addresses, load_identity, pair_uri

# The same palette as HeyAgent's terminal.
BG = "#0b0e14"
PANEL = "#11151f"
PANEL_2 = "#1a2030"
LINE = "#252b3a"
ACCENT = "#22d3ee"
GOOD = "#22c55e"
BAD = "#f87171"
MUTED = "#7b8494"
TEXT = "#e5e7eb"
AMBER = "#fbbf24"
VIOLET = "#a78bfa"

EVENT_STYLE = {
    "paired": GOOD, "connected": ACCENT, "disconnected": MUTED, "run": AMBER, "run_done": AMBER,
    "handshake_failed": BAD, "refused": BAD, "bad_frame": BAD, "run_limited": BAD, "removed": BAD,
    "heyagent_approval": VIOLET, "heyagent_permission": VIOLET, "heyagent_model": VIOLET,
    "server_started": GOOD, "server_stopped": MUTED,
}
STATES = {"idle": "waiting", "listening": "listening", "thinking": "working", "speaking": "speaking",
          "approval": "asking for approval"}


def wordmark() -> Text:
    """HeyRemote, running from cyan to green like the logo."""
    out = Text("● ", style=ACCENT)
    word, (r1, g1, b1), (r2, g2, b2) = "HeyRemote", (0x22, 0xd3, 0xee), (0x4a, 0xde, 0x80)
    for i, ch in enumerate(word):
        k = i / (len(word) - 1)
        out.append(ch, style=f"bold #{round(r1 + (r2 - r1) * k):02x}{round(g1 + (g2 - g1) * k):02x}"
                             f"{round(b1 + (b2 - b1) * k):02x}")
    return out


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


class Card(Static):
    """A titled box on the overview."""

    def __init__(self, title: str, id: str) -> None:
        super().__init__("", id=id, classes="card")
        self.border_title = title


class HeyRemoteApp(App):
    TITLE = "HeyRemote"
    ENABLE_COMMAND_PALETTE = False
    CSS = f"""
    Screen {{ background: {BG}; color: {TEXT}; }}
    #top {{ height: 3; padding: 1 3 0 3; }}
    #mark {{ width: 14; }}
    #summary {{ width: 1fr; text-align: right; }}
    TabbedContent {{ height: 1fr; padding: 0 2; }}
    Tab {{ color: {MUTED}; }}
    Tab:hover {{ color: {TEXT}; }}
    Tab.-active, Tabs:focus Tab.-active {{ color: {ACCENT}; background: {BG}; text-style: bold; }}
    Underline > .underline--bar {{ color: {ACCENT}; background: {LINE}; }}
    TabPane {{ padding: 1 0 0 0; }}
    #overview {{ height: 1fr; }}
    .row {{ height: auto; }}
    .card {{ width: 1fr; height: auto; min-height: 7; padding: 1 2; margin: 0 1 1 0; border: round {LINE};
             border-title-color: {MUTED}; border-title-style: bold; }}
    #c-heyagent.on {{ border: round {VIOLET}; border-title-color: {VIOLET}; }}
    #c-phones.on {{ border: round {ACCENT}; border-title-color: {ACCENT}; }}
    #c-blocked.on {{ border: round {BAD}; border-title-color: {BAD}; }}
    #c-server.off {{ border: round {AMBER}; border-title-color: {AMBER}; }}
    DataTable {{ height: 1fr; background: {BG}; }}
    DataTable > .datatable--header {{ background: {BG}; color: {MUTED}; text-style: none; }}
    DataTable > .datatable--even-row {{ background: {PANEL}; }}
    DataTable > .datatable--cursor {{ background: {PANEL_2}; color: {ACCENT}; text-style: bold; }}
    RichLog {{ background: {BG}; scrollbar-color: {LINE}; }}
    .hint {{ color: {MUTED}; padding: 0 1; height: auto; }}
    Footer {{ background: {BG}; padding: 0 2; }}
    FooterKey {{ background: {BG}; color: {MUTED}; }}
    FooterKey .footer-key--key {{ background: {PANEL_2}; color: {TEXT}; text-style: bold; padding: 0 1; }}
    FooterKey .footer-key--description {{ padding: 0 1; }}
    """
    BINDINGS = [
        Binding("p", "pair", "Pair phone"),
        Binding("s", "toggle_server", "Start/stop"),
        Binding("r", "restart", "Restart"),
        Binding("l", "toggle_startup", "Start at login"),
        Binding("x", "revoke", "Remove phone"),
        Binding("e", "edit_actions", "Edit scripts"),
        Binding("q", "quit", "Quit"),
    ]

    def compose(self) -> ComposeResult:
        with Horizontal(id="top"):
            yield Static(wordmark(), id="mark")
            yield Static("", id="summary")
        with TabbedContent(initial="tab-overview"):
            with TabPane("Overview", id="tab-overview"):
                with VerticalScroll(id="overview"):
                    with Horizontal(classes="row"):
                        yield Card("This PC", "c-server")
                        yield Card("HeyAgent", "c-heyagent")
                    with Horizontal(classes="row"):
                        yield Card("Connected phones", "c-phones")
                        yield Card("Blocked addresses", "c-blocked")
                    yield Static("", id="notes", classes="hint")
            with TabPane("Phones", id="tab-phones"):
                yield DataTable(id="phones", cursor_type="row", zebra_stripes=True)
                yield Label("x removes the selected phone and cuts it off right away. It can't connect again "
                            "until you pair it again.", classes="hint")
            with TabPane("Scripts", id="tab-scripts"):
                yield DataTable(id="scripts", cursor_type="row", zebra_stripes=True)
                yield Label("", id="scripthint", classes="hint")
            with TabPane("Audit log", id="tab-audit"):
                yield RichLog(id="audit", wrap=True, markup=False)
        yield Footer()

    def on_mount(self) -> None:
        self.query_one("#phones", DataTable).add_columns("Phone", "Fingerprint", "Paired", "Last seen", "From")
        self.query_one("#scripts", DataTable).add_columns("Id", "Label", "Runs", "Confirm", "Timeout")
        self._last_audit: Any = None
        self._shown: dict[str, list[tuple[str, ...]]] = {}
        self._dev_keys: list[str] = []
        self.refresh_all()
        self.set_interval(2, self.refresh_all)
        if (service.status() or {"version": __version__}).get("version") != __version__:
            self.action_restart()  # HeyRemote was updated while its server kept running

    # --------------------------------------------------------------- refresh
    def card(self, id: str, text: Text, **classes: bool) -> None:
        c = self.query_one(f"#{id}", Card)
        c.update(text)
        for name, on_ in classes.items():
            c.set_class(on_, name)

    def fill(self, id: str, rows: list[tuple[str, ...]], keys: list[str]) -> None:
        """Fill a table, and leave it alone when nothing changed: that would move the selection."""
        if self._shown.get(id) == rows:
            return
        self._shown[id] = rows
        table = self.query_one(f"#{id}", DataTable)
        row = table.cursor_row
        table.clear()
        for r, k in zip(rows, keys):
            table.add_row(*r, key=k)
        if rows:
            table.move_cursor(row=min(row, len(rows) - 1))

    def refresh_all(self) -> None:
        st = service.status()
        cfg = load_settings()
        startup = service.startup_enabled()
        devs = Devices().all()
        port = int((st or {}).get("port") or cfg["server"]["port"])
        t = Text()
        t.append("● running" if st else "○ stopped", style=f"bold {GOOD if st else AMBER}")
        t.append(f"     {len(devs)} phone{'s' if len(devs) != 1 else ''} paired     v{__version__}", style=MUTED)
        self.query_one("#summary", Static).update(t)

        o = Text()
        if not st:
            o.append("HeyRemote is stopped. Press s to start it.\n\n", style=AMBER)
        o.append(f"{cfg['server']['name']}\n", style="bold")
        for label, value, style in (
                ("Address", f"{', '.join(lan_addresses())}  port {port}", TEXT),
                ("Fingerprint", fingerprint(bytes(load_identity().public_key)), ACCENT),
                ("At login", "starts by itself" if startup else "doesn't start (press l)", TEXT if startup else AMBER)):
            o.append(f"{label:<13}", style=MUTED)
            o.append(f"{value}\n", style=style)
        o.rstrip()
        self.card("c-server", o, off=not st)

        sessions = (st or {}).get("sessions") or []
        ha = (st or {}).get("heyagent")
        o = Text()
        live = bool(ha and ha.get("connected"))
        if st and ha is None:
            o.append("Turned off in heyremote.toml", style=MUTED)
        elif ha and live:
            o.append(f"{ha.get('agent') or 'HeyAgent'}", style="bold")
            o.append(f"  {STATES.get(str(ha.get('state')), ha.get('state') or '')}\n",
                     style=AMBER if ha.get("state") == "approval" else GOOD)
            for label, value in (("Model", ha.get("model")), ("Permissions", ha.get("permission")),
                                 ("Version", ha.get("version"))):
                if value:
                    o.append(f"{label:<13}", style=MUTED)
                    o.append(f"{value}\n", style=BAD if value == "Approve all" else TEXT)
            o.rstrip()
        elif any(s.get("heyagent") for s in sessions):
            o.append("Not running. Start it from the phone, or with ", style=MUTED)
            o.append("heyagent start", style=TEXT)
        else:
            o.append("Attaches when a phone connects.", style=MUTED)
        self.card("c-heyagent", o, on=live)

        o = Text()
        for s in sessions:
            o.append(f"{s['device']}", style="bold")
            o.append(f"  from {s['ip']}\n", style=MUTED)
        if not sessions:
            o.append("None right now." if devs else "None yet. Press p to pair your phone.", style=MUTED)
        o.rstrip()
        self.card("c-phones", o, on=bool(sessions))

        blocked = (st or {}).get("blocked") or {}
        o = Text()
        for ip, left in blocked.items():
            o.append(f"{ip}  ", style=BAD)
            o.append(f"{int(left) // 60 + 1} min left (too many failed logins)\n", style=MUTED)
        if not blocked:
            o.append("None.", style=MUTED)
        o.rstrip()
        self.card("c-blocked", o, on=bool(blocked))

        o = Text()
        if (st or {}).get("actions_error"):
            o.append(f"actions.toml has an error: {st['actions_error']}\n", style=BAD)
        hint = service.firewall_hint(port)
        if hint:
            o.append(hint + "\n")
        o.append(f"Settings, scripts and the audit log are in {paths.config_dir()}")
        self.query_one("#notes", Static).update(o)

        self._dev_keys = list(devs)
        self.fill("phones", [(d.get("name", "?"), d.get("fingerprint", ""), ago(d.get("paired_at")),
                              ago(d.get("last_seen")), d.get("last_ip") or "") for d in devs.values()], list(devs))

        store = ActionStore()
        acts = list(store.actions.values())
        self.fill("scripts", [(a.id, a.label, " ".join(a.run), "yes" if a.confirm else "", f"{int(a.timeout)}s")
                              for a in acts], [a.id for a in acts])
        hint_t = Text(f"{paths.actions_path()}  ·  e opens it  ·  saved changes apply right away", style=MUTED)
        if store.error:
            hint_t = Text(f"Error in actions.toml: {store.error}", style=BAD)
        self.query_one("#scripthint", Label).update(hint_t)

        recs = Audit().tail(300)
        if recs and recs[-1] != self._last_audit:
            self._last_audit = recs[-1]
            log = self.query_one("#audit", RichLog)
            log.clear()
            for r in recs:
                r = dict(r)
                ts = time.strftime("%m-%d %H:%M:%S", time.localtime(r.pop("ts", 0)))
                ev = str(r.pop("event", ""))
                line = Text(f"{ts}  ", style=MUTED)
                line.append(f"{ev:<20}", style=EVENT_STYLE.get(ev, "white"))
                line.append("  ".join(f"{k}={v}" for k, v in r.items() if v is not None))
                log.write(line)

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
            self.call_from_thread(self.notify, f"HeyRemote {__version__} is running.")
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
