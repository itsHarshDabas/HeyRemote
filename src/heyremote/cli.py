"""`heyremote` command line. With no command it opens the TUI."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import signal
import sys
import time

from heyremote import __version__, paths


def _ensure_config() -> None:
    from heyremote.config import write_templates

    for p in write_templates():
        print(f"Created {p}")


def cmd_serve(args) -> int:
    from heyremote.server import Server

    _ensure_config()
    # Run from our own private folder, so a program name in actions.toml can never resolve to a
    # file planted in whatever folder HeyRemote happened to be started from.
    os.chdir(paths.config_dir())
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    server = Server()
    stop = asyncio.Event()

    async def main() -> None:
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                loop.add_signal_handler(sig, stop.set)
            except (NotImplementedError, RuntimeError):
                signal.signal(sig, lambda *_: loop.call_soon_threadsafe(stop.set))
        await server.serve_forever(stop)

    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
    return 0


def cmd_start(args) -> int:
    from heyremote.service import firewall_hint, start_background, status

    _ensure_config()
    st = status()
    if st and st.get("version") == __version__:
        print("HeyRemote is already running.")
        return 0
    if st:
        print(f"Replacing the running HeyRemote {st.get('version')} with {__version__}.")
    pid = start_background()
    st = status() or {}
    print(f"HeyRemote is running in the background (pid {pid}, port {st.get('port')}).")
    hint = firewall_hint(int(st.get("port") or 47900))
    if hint:
        print(hint)
    return 0


def cmd_stop(args) -> int:
    from heyremote.service import stop_background

    print("Stopped." if stop_background() else "Could not stop HeyRemote.")
    return 0


def cmd_restart(args) -> int:
    cmd_stop(args)
    return cmd_start(args)


def cmd_status(args) -> int:
    from heyremote.config import load_settings
    from heyremote.crypto import fingerprint
    from heyremote.service import startup_enabled, status
    from heyremote.store import Devices, load_identity

    st = status()
    if not st:
        print("HeyRemote is not running. Start it with `heyremote start`.")
    else:
        print(f"Running (pid {st['pid']}, version {st['version']}, port {st['port']})")
        for s in st.get("sessions", []):
            print(f"  connected: {s['device']} from {s['ip']}")
        ha = st.get("heyagent")
        if ha is None:
            print("  HeyAgent: turned off in heyremote.toml")
        elif ha.get("connected"):
            now = [ha.get("agent"), ha.get("model"), ha.get("permission"), ha.get("state")]
            print(f"  HeyAgent {ha.get('version') or ''}: {', '.join(str(x) for x in now if x)}")
        elif any(s.get("heyagent") for s in st.get("sessions", [])):
            print("  HeyAgent: not running")
        else:
            print("  HeyAgent: attaches when a phone connects")
        for ip, left in (st.get("blocked") or {}).items():
            print(f"  blocked: {ip} for {left}s more")
        if st.get("actions_error"):
            print(f"  actions.toml has an error (using the last good list): {st['actions_error']}")
    print(f"PC key fingerprint: {fingerprint(bytes(load_identity().public_key))}")
    print(f"Paired phones: {len(Devices().all())}   Start at login: {'on' if startup_enabled() else 'off'}")
    print(f"Port: {load_settings()['server']['port']}   Config: {paths.config_dir()}")
    return 0 if st else 1


def cmd_pair(args) -> int:
    import segno

    from heyremote.config import load_settings
    from heyremote.crypto import fingerprint
    from heyremote.service import start_background, status
    from heyremote.store import PairingTicket, lan_addresses, load_identity, pair_uri

    _ensure_config()
    if not status():
        print("Starting HeyRemote...")
        start_background()
    cfg = load_settings()
    ident = load_identity()
    ticket = PairingTicket()
    secret = ticket.open(args.minutes * 60)
    uri = pair_uri(ident, secret, lan_addresses(), int((status() or {}).get("port") or cfg["server"]["port"]),
                   cfg["server"]["name"])
    print("\nScan this with the HeyRemote app (Pair a PC > Scan):\n")
    segno.make(uri, error="m").terminal(compact=True)
    print(f"\nPC fingerprint: {fingerprint(bytes(ident.public_key))}  (the app shows the same one)")
    print(f"This code works once, for {args.minutes} minutes. Waiting for your phone... (Ctrl+C to cancel)")
    end = time.time() + args.minutes * 60
    try:
        while time.time() < end:
            d = ticket.read() or {}
            if d.get("paired"):
                print(f"Paired with {d['paired']}.")
                ticket.close()
                return 0
            if int(d.get("tries", 0)) >= 3:
                print("Too many wrong attempts; this code is now closed. Run `heyremote pair` again.")
                ticket.close()
                return 1
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    ticket.close()
    print("Pairing closed.")
    return 1


def cmd_devices(args) -> int:
    from heyremote.store import Devices

    devs = Devices()
    if args.action == "revoke":
        names = devs.revoke(args.device or "")
        print(f"Removed {', '.join(names)}. It can't connect anymore." if names else "No phone matched.")
        return 0 if names else 1
    items = devs.all()
    if not items:
        print("No phones paired yet. Run `heyremote pair`.")
    for d in items.values():
        seen = time.strftime("%Y-%m-%d %H:%M", time.localtime(d["last_seen"])) if d.get("last_seen") else "never"
        print(f"  {d.get('name'):<20} {d.get('fingerprint')}  last seen {seen} {d.get('last_ip') or ''}")
    return 0


def cmd_actions(args) -> int:
    from heyremote.config import ActionStore

    store = ActionStore()
    if store.error:
        print(f"actions.toml has an error: {store.error}")
        return 1
    print(f"{paths.actions_path()}")
    for a in store.actions.values():
        print(f"  {a.id:<18} {a.label:<24} {' '.join(a.run)}")
    return 0


def cmd_audit(args) -> int:
    from heyremote.guard import Audit

    for r in Audit().tail(args.lines):
        stamp = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(r.pop("ts", 0)))
        ev = r.pop("event", "")
        print(f"{stamp}  {ev:<18} {json.dumps(r)}")
    return 0


def cmd_startup(args) -> int:
    from heyremote.service import set_startup, startup_enabled

    if args.state in ("on", "off"):
        f = set_startup(args.state == "on")
        print(f"Start at login is {args.state} ({f}).")
    else:
        print(f"Start at login is {'on' if startup_enabled() else 'off'}.")
    return 0


def cmd_init(args) -> int:
    from heyremote.config import write_templates

    written = write_templates(force=args.force)
    print("\n".join(f"Wrote {p}" for p in written) or f"Config already exists in {paths.config_dir()}")
    return 0


def cmd_tui(args) -> int:
    from heyremote.tui import run_tui

    _ensure_config()
    return run_tui()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="heyremote", description="Run allowlisted scripts on this PC from your phone.")
    p.add_argument("--version", action="version", version=f"heyremote {__version__}")
    sub = p.add_subparsers(dest="command")
    sub.add_parser("tui", help="open the management TUI (default)")
    sub.add_parser("serve", help="run the server in this terminal")
    sub.add_parser("start", help="run the server in the background")
    sub.add_parser("stop", help="stop the background server")
    sub.add_parser("restart", help="restart the background server")
    sub.add_parser("status", help="is it running, who is connected")
    sp = sub.add_parser("pair", help="show a one-time QR code to pair a phone")
    sp.add_argument("--minutes", type=int, default=5, choices=range(1, 16), metavar="1-15")
    sd = sub.add_parser("devices", help="list or revoke paired phones")
    sd.add_argument("action", nargs="?", choices=["list", "revoke"], default="list")
    sd.add_argument("device", nargs="?", help="name or fingerprint to revoke")
    sub.add_parser("actions", help="list and check the script allowlist")
    sa = sub.add_parser("audit", help="show the audit log")
    sa.add_argument("-n", "--lines", type=int, default=40)
    ss = sub.add_parser("startup", help="start HeyRemote at login: on / off")
    ss.add_argument("state", nargs="?", choices=["on", "off", "status"], default="status")
    si = sub.add_parser("init", help="write the default config files")
    si.add_argument("--force", action="store_true")
    return p


COMMANDS = {
    "tui": cmd_tui, "serve": cmd_serve, "start": cmd_start, "stop": cmd_stop, "restart": cmd_restart,
    "status": cmd_status, "pair": cmd_pair, "devices": cmd_devices, "actions": cmd_actions,
    "audit": cmd_audit, "startup": cmd_startup, "init": cmd_init,
}


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(sys.argv[1:] if argv is None else argv)
    if args.command == "devices" and args.action == "revoke" and not args.device:
        print("Say which phone: heyremote devices revoke <name or fingerprint>")
        return 2
    try:
        return COMMANDS[args.command or "tui"](args) or 0
    except KeyboardInterrupt:
        return 130
    except RuntimeError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1
