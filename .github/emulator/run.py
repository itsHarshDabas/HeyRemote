"""Temporary: tries notifications on an emulator, also with the app closed."""
import base64, io, json, os, re, subprocess as sp, sys, time, xml.etree.ElementTree as ET
from pathlib import Path
from PIL import Image
EMU = Path("/tmp/emu"); (EMU / "hr").mkdir(parents=True, exist_ok=True)
(EMU / "hr/heyremote.toml").write_text('[server]\nhost = "127.0.0.1"\nport = 47900\nname = "HARSH-PC"\n')
env = {**os.environ, "HEYREMOTE_HOME": str(EMU / "hr"), "HEYAGENT_HOME": str(EMU / "ha")}
os.environ.update(env)
sp.Popen([sys.executable, "-m", "heyremote", "serve"], env=env, stdout=open(EMU / "hr.log", "w"), stderr=sp.STDOUT)
PKG = json.load(open("app/app.json"))["expo"]["android"]["package"]
def adb(*a, t=40, raw=False):
    try: r = sp.run(["adb", *a], capture_output=True, timeout=t)
    except sp.TimeoutExpired: print("TIMEOUT", a); return b"" if raw else ""
    return r.stdout if raw else r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")
sh = lambda c, t=40: adb("shell", c, t=t)
def shot(name):
    png = adb("exec-out", "screencap", "-p", raw=True)
    try: im = Image.open(io.BytesIO(png)).convert("RGB")
    except Exception as e: print("no picture", name, e); return
    im.thumbnail((540, 1200)); b = io.BytesIO(); im.save(b, "JPEG", quality=72)
    print(f"@@SHOT {name}\n" + "\n".join(re.findall(".{1,2000}", base64.b64encode(b.getvalue()).decode())) + "\n@@END", flush=True)
def nodes():
    for _ in range(3):
        out = sh("uiautomator dump /sdcard/u.xml && cat /sdcard/u.xml", t=25)
        i = out.find("<?xml")
        if i >= 0:
            try: return [(n.get("content-desc") or n.get("text") or "", [int(x) for x in re.findall(r"\d+", n.get("bounds"))], n.get("class")) for n in ET.fromstring(out[i:out.rfind(">") + 1]).iter("node")]
            except ET.ParseError as e: print("parse", e)
        else: print("dump:", out[:200])
    return []
def find(pat, tries=6):
    for _ in range(tries):
        seen = nodes()
        for d, b, c in seen:
            if d == "Wait" and any("responding" in x for x, _, _ in seen): sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}"); print("(waited for a slow system app)"); time.sleep(3); break
        for d, b, c in seen:
            if re.search(pat, d) and b[2] > b[0]: return b
        time.sleep(1)
    print("MISSING", pat, [d for d, _, _ in nodes() if d][:40], flush=True)
def tap(pat, tries=6):
    b = find(pat, tries)
    if b: sh(f"input tap {(b[0] + b[2]) // 2} {(b[1] + b[3]) // 2}")
    return b
def logs(what=""):
    print(f"@@LOG {what}\n" + "\n".join(l[:300] for l in adb("logcat", "-d", "-v", "brief").splitlines() if re.search(r"ReactNativeJS|E/AndroidRuntime|FATAL|EXGL|[EF]/.*(expo|Fabric|libc|DEBUG)", l))[-7000:], flush=True)
    adb("logcat", "-c")

from heyagent import config, notices
from heyagent.control import ControlServer
from heyagent.engine import Engine
from heyagent.events import EventBus
bus = EventBus(); engine = Engine(config.load(Path("/tmp/emu/none.toml")), bus, audio=False)
ControlServer(bus, engine.command, engine.snapshot, 0).start()
def notice(title): print("NOTICE", title, flush=True); notices.add(bus, "sent", title, "Wants to know about tonight. Replied: Sam is away.")
def count(title): return sh("dumpsys notification --noredact").count(f"android.title=String ({title})")
def arrives(title, seconds, every=1):
    t = time.time()
    while time.time() - t < seconds:
        if count(title): print(f"@@OK {title} after {time.time() - t:.0f} s", flush=True); return True
        time.sleep(every)
    print(f"@@NO {title} in {seconds} s", flush=True); return False
def shade(name): sh("cmd statusbar expand-notifications"); time.sleep(3); shot(name); sh("cmd statusbar collapse"); time.sleep(2)
def jobs(): print("JOBS", sh(f"dumpsys jobscheduler | grep -E 'JOB #u0a[0-9]+/.*{PKG}|Minimum latency|TIME=|Unsatisfied' | head -20"), flush=True)

print(adb("install", "-r", sys.argv[1], t=180)[-300:])
sh("settings put global hide_error_dialogs 1"); time.sleep(45); adb("logcat", "-c")
print(sh(f"am start -W -n {PKG}/.MainActivity")); time.sleep(8)
for n in range(3):
    link = sp.check_output([sys.executable, "-c", "from heyremote.store import *; print(pair_uri(load_identity(), PairingTicket().open(), ['10.0.2.2'], 47900, 'HARSH-PC'))"], env=env, text=True).strip()
    sh(f"am start -W -a android.intent.action.VIEW -d '{link}' {PKG}"); time.sleep(4); tap("^Pair$"); time.sleep(12)
    if find("^Open the conversation", 4): break
    shot(f"not-paired-{n}"); logs("pair")
else: sys.exit("could not pair")
notice("one-open"); time.sleep(4); shot("question"); tap("(?i)^allow$", 5); arrives("one-open", 20); shade("shade-1"); logs("one"); jobs()
notice("two-open"); arrives("two-open", 20)
sh("input keyevent 3"); time.sleep(5); notice("three-in-background"); arrives("three-in-background", 30); jobs()
sh("input keyevent 3"); time.sleep(8); sh(f"am kill {PKG}"); time.sleep(3)
if sh(f"pidof {PKG}").strip(): print("still runs, so kill it as root"); adb("root"); time.sleep(4); sh(f"kill -9 $(pidof {PKG})"); time.sleep(2)
print("PID now:", sh(f"pidof {PKG}").strip() or "none", flush=True); jobs()
notice("four-closed"); ok = arrives("four-closed", 25 * 60, 15); print("PID", sh(f"pidof {PKG}")); logs("closed"); jobs()
if not ok:
    for job in set(re.findall(rf"JOB #u0a\d+/(\d+):.*{PKG}", sh("dumpsys jobscheduler"))): print("forcing", job, sh(f"cmd jobscheduler run -f {PKG} {job}"))
    arrives("four-closed", 60); logs("forced")
shade("shade-closed")
for t in ("one-open", "two-open", "three-in-background", "four-closed"): print("SHOWN", t, count(t))
print((EMU / "hr.log").read_text()[-1500:])
