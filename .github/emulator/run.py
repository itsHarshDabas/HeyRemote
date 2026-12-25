"""Temporary: drives the app on the emulator and prints pictures as base64."""
import base64, io, json, os, re, subprocess as sp, sys, time, xml.etree.ElementTree as ET
from pathlib import Path
from PIL import Image
HERE = Path(__file__).parent; EMU = Path("/tmp/emu"); (EMU / "work").mkdir(parents=True, exist_ok=True); (EMU / "bin").mkdir(exist_ok=True)
(EMU / "hr").mkdir(exist_ok=True)
for k in ("claude", "codex"):
    f = EMU / "bin" / k; f.write_text(f"#!{sys.executable}\n" + (HERE / "cli.py").read_text()); f.chmod(0o755)
(EMU / "hr/heyremote.toml").write_text('[server]\nhost = "127.0.0.1"\nport = 47900\nname = "HARSH-PC"\n')
(EMU / "hr/actions.toml").write_text('''
[[action]]
id = "tests"
label = "Run the tests"
description = "The whole suite, about a minute."
icon = "code"
run = ["/bin/sh", "-c", "for i in $(seq 1 60); do echo test $i ok; sleep 0.5; done"]
''')
env = {**os.environ, "HEYREMOTE_HOME": str(EMU / "hr"), "HEYAGENT_HOME": str(EMU / "ha")}
os.environ.update(env)
sp.Popen([sys.executable, "-m", "heyremote", "serve"], env=env, stdout=open(EMU / "hr.log", "w"), stderr=sp.STDOUT)
sp.Popen([sys.executable, str(HERE / "stage.py"), "--mic"], env=env, stdout=open(EMU / "ha.log", "w"), stderr=sp.STDOUT)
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
        for d, b, c in nodes():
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
def alive(what):
    """Say so if the app is gone, and bring it back for the next step."""
    if sh(f"pidof {PKG}").strip() and PKG in sh("dumpsys activity activities | grep -m1 topResumedActivity"): return
    print(f"@@GONE after {what}", flush=True); shot(f"gone-{what}"); logs(f"gone after {what}")
    sh(f"am start -W -n {PKG}/.MainActivity"); time.sleep(3)
    if find(r"HARSH-PC.*", 3): tap(r"HARSH-PC.*", 1)
    time.sleep(4); shot(f"back-{what}")
def step(name, fn):
    print("== ", name, flush=True)
    try: fn()
    except Exception as e: print("FAILED", name, repr(e), flush=True)
    alive(name)

print(adb("install", "-r", "-g", sys.argv[1], t=180))
print(sh("wm size; wm density; getprop ro.build.version.release"))
sh("settings put secure show_ime_with_hard_keyboard 1"); adb("logcat", "-c")
def first():
    print(sh(f"am start -W -n {PKG}/.MainActivity")); shot("start"); time.sleep(5); shot("home"); logs("start")
def pair():
    link = sp.check_output([sys.executable, "-c", "from heyremote.store import *; print(pair_uri(load_identity(), PairingTicket().open(), ['10.0.2.2'], 47900, 'HARSH-PC'))"], env=env, text=True).strip()
    print(sh(f"am start -W -a android.intent.action.VIEW -d '{link}' {PKG}")); time.sleep(3); shot("pair"); tap("^Pair$"); time.sleep(8); shot("room"); logs("pair")
def fps():
    sh(f"dumpsys gfxinfo {PKG} reset"); time.sleep(4); print("\n".join(sh(f"dumpsys gfxinfo {PKG}").splitlines()[5:22])); print(sh(f"top -b -n 1 -m 5 | tail -6"))
def chat():
    tap("^Open the conversation"); time.sleep(1.5); shot("chat"); tap("^Message Claude"); time.sleep(2.5); shot("keyboard")
    sh("input text 'The%stests%sfail%son%sWindows,%scan%syou%sfind%sout%swhy?'"); time.sleep(1); shot("typed"); tap("^Send$"); time.sleep(1.5); shot("working")
    time.sleep(4); shot("reply"); sh("input keyevent 4"); time.sleep(1); shot("after-back"); tap("^Back to the call", 2); time.sleep(1); shot("speaking")
def ask():
    tap("^Open the conversation"); time.sleep(1); tap("^Message Claude"); time.sleep(1.5); sh("input text 'Commit%sthis'"); time.sleep(.5); tap("^Send$"); time.sleep(4); shot("approval")
    tap("say what to do instead"); time.sleep(2); shot("approval-keyboard"); sh("input keyevent 4"); time.sleep(1.5); tap("^Allow$"); time.sleep(2.5); shot("allowed"); tap("^Back to the call", 2)
def talk():
    time.sleep(6); b = find("^Talk to Claude"); x, y = (b[0] + b[2]) // 2, (b[1] + b[3]) // 2
    p = sp.Popen(["adb", "shell", f"input swipe {x} {y} {x} {y} 2500"]); time.sleep(1.8); shot("hold"); p.wait(); time.sleep(.4); shot("sent"); time.sleep(3); shot("heard"); print((EMU / "ha.log").read_text()[-600:])
    for _ in range(4): sh(f"input tap {x} {y}")
    time.sleep(1.5); shot("taps"); logs("talk")
def pickers():
    time.sleep(5); tap("^Model:"); time.sleep(2.5); shot("model"); tap("^Search models"); time.sleep(2); shot("model-keyboard"); sh("input keyevent 4"); time.sleep(1); tap("^Close$"); time.sleep(1)
    tap("^What it may do"); time.sleep(1.5); shot("permission"); sh("input keyevent 4"); time.sleep(1); shot("closed-by-back")
def scripts():
    tap("^Scripts$"); time.sleep(1.5); shot("scripts"); tap("^Run the tests"); time.sleep(2); shot("running")
    sh("input keyevent 223"); time.sleep(25); sh("input keyevent 224; wm dismiss-keyguard"); time.sleep(3); shot("woken"); print((EMU / "hr.log").read_text()[-1200:]); logs("scripts")
def dark():
    sh("cmd uimode night yes"); time.sleep(2); shot("dark-scripts"); sh("input keyevent 4"); time.sleep(1); sh("input keyevent 4"); time.sleep(1.5); shot("dark-room"); sh("input keyevent 4"); time.sleep(1); shot("dark-home")
    sh(f"am force-stop {PKG}"); print(sh(f"am start -W -n {PKG}/.MainActivity")); shot("dark-splash"); time.sleep(5); shot("dark-again"); logs("dark")
def turn():
    sh("cmd uimode night no; settings put system font_scale 1.3"); time.sleep(3); shot("big-text"); tap("HARSH-PC"); time.sleep(5); shot("big-text-room"); sh("settings put system font_scale 1.0"); logs("end")
for f in (first, pair, fps, chat, ask, talk, pickers, scripts, dark, turn): step(f.__name__, f)
