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

print(adb("install", "-r", sys.argv[1], t=180))
print(sh("wm size; wm density; getprop ro.build.version.release"))
sh("settings put global hide_error_dialogs 1; settings put secure show_ime_with_hard_keyboard 1"); time.sleep(45); adb("logcat", "-c")
def typed():
    out = sh("uiautomator dump /sdcard/u.xml && cat /sdcard/u.xml", t=25)
    return re.findall(r'text="([^"]*)"[^>]*class="android.widget.EditText"', out) or out[:150]
def server(): print("SERVER\n" + (EMU / "hr.log").read_text()[-1500:] + "\nSTAGE " + (EMU / "ha.log").read_text()[-800:], flush=True)
LONG = "The%stests%sfail%son%sWindows,%scan%syou%sfind%sout%swhy?"
def first():
    print(sh(f"am start -W -n {PKG}/.MainActivity")); time.sleep(6); shot("home"); logs("start")
def camera():
    tap("^Pair a PC$"); time.sleep(5); shot("camera-question"); tap("(?i)while using the app", 3); time.sleep(8); shot("camera"); logs("camera"); sh("input keyevent 4"); time.sleep(3)
def pair():
    for n in range(3):
        link = sp.check_output([sys.executable, "-c", "from heyremote.store import *; print(pair_uri(load_identity(), PairingTicket().open(), ['10.0.2.2'], 47900, 'HARSH-PC'))"], env=env, text=True).strip()
        print(sh(f"am start -W -a android.intent.action.VIEW -d '{link}' {PKG}")); time.sleep(4)
        tap("^Pair$"); time.sleep(12)
        if find("^Open the conversation", 4): shot("room"); logs("pair"); return
        shot(f"not-paired-{n}"); logs("pair"); server()
    print("GIVING UP"); sys.exit()
def boxlog(what):
    lines = [l for l in adb("logcat", "-d", "-v", "time").splitlines() if re.search(r"BOX|InputDispatcher|InputMethodManager|not respond|Dropp.*vent|onStartInput|InputEventReceiver", l)]
    print(f"@@LOG {what}\n" + "\n".join(l[6:240] for l in lines)[-6000:], flush=True); adb("logcat", "-c")
def boxes():
    for calm in ("", "?calm=1"):
        sh(f"am start -W -a android.intent.action.VIEW -d 'heyremote://boxes{calm}' {PKG}"); time.sleep(5); shot("boxes" + calm[1:5])
        for k in "ABC":
            tap(f"^box {k}$"); time.sleep(6); adb("logcat", "-c")
            for i in range(2):
                sh(f"input text '{LONG}'", t=90); time.sleep(5); print("TYPED", k, calm or "busy", i, typed(), flush=True)
                boxlog(f"{k} {calm} {i}")
                if i == 0: sh("input keycombination 113 29; input keyevent 67"); time.sleep(3); adb("logcat", "-c")
            shot(f"box-{k}{calm[1:5]}")
            if k != "A": tap(f"^empty {k}$"); time.sleep(3); print("EMPTIED", k, typed()); boxlog(f"emptied {k}"); shot(f"box-{k}{calm[1:5]}-empty")
            sh("input keyevent 4"); time.sleep(2)
        sh("input keyevent 4"); time.sleep(3); shot("after-boxes")
def typing():
    tap("^Open the conversation"); time.sleep(2); tap("^Message Claude"); time.sleep(7); shot("keyboard")
    adb("logcat", "-c"); sh(f"input text '{LONG}'", t=90); time.sleep(5); print("TYPED fast:", typed()); shot("typed-fast"); boxlog("typing")
    sh("input keycombination 113 29; input keyevent 67"); time.sleep(3)
    for w in LONG.split("%s"): sh(f"input text '{w}%s'"); time.sleep(.6)
    time.sleep(3); print("TYPED by word:", typed()); shot("typed-by-word")
def chat():
    tap("^Send$"); time.sleep(3); shot("working"); sh("input keyevent 4"); time.sleep(1); sh("input keyevent 4"); time.sleep(3); shot("speaking"); time.sleep(3); shot("speaking-2"); time.sleep(8); server()
def ask():
    tap("^Open the conversation"); time.sleep(2); tap("^Message Claude"); time.sleep(4); sh("input text 'Commit%sthis'"); time.sleep(3); tap("^Send$"); time.sleep(5); shot("approval")
    sh("input tap 536 1408"); time.sleep(4); shot("approval-keyboard"); sh("input tap 536 1067"); time.sleep(5); shot("allowed"); sh("input keyevent 4"); time.sleep(2); tap("^Back to the call", 2)
def talk():
    time.sleep(6); b = find("^Talk to Claude"); x, y = (b[0] + b[2]) // 2, (b[1] + b[3]) // 2
    sh(f"input swipe {x} {y} {x} {y} 1500"); time.sleep(3); shot("mic-question"); tap("(?i)^while using the app$", 3); time.sleep(3); shot("mic-ready")
    p = sp.Popen(["adb", "shell", f"input swipe {x} {y} {x} {y} 7000"]); time.sleep(5.5); shot("hold"); p.wait(); time.sleep(.5); shot("sent"); time.sleep(5); shot("heard"); server()
    tap("^(Stop|Interrupt|Hang up)$", 2); time.sleep(3)
    for _ in range(4): sh(f"input tap {x} {y}")
    time.sleep(3); shot("taps"); tap("^Cancel$", 2); time.sleep(2); shot("cancelled"); logs("talk")
def pickers():
    tap("^Hang up$", 2); time.sleep(3); tap("^Model:"); time.sleep(4); tap("^Search models"); time.sleep(5); shot("model-keyboard"); sh("input text 'qw'"); time.sleep(3); shot("model-search"); sh("input keyevent 4"); time.sleep(3); shot("model-back"); tap("^Close$"); time.sleep(3)
    tap("^What it may do"); time.sleep(3); shot("permission"); sh("input keyevent 4"); time.sleep(3); shot("closed-by-back")
def scripts():
    tap("^Scripts$"); time.sleep(4); shot("scripts"); tap("^Run the tests"); time.sleep(2); sh("input keyevent 223"); time.sleep(15); sh("input keyevent 224; wm dismiss-keyguard"); time.sleep(5); shot("woken"); server(); logs("scripts")
def turn():
    sh("input keyevent 4"); time.sleep(2); sh("input keyevent 4"); time.sleep(3); sh("settings put system font_scale 1.3"); time.sleep(4); shot("big-text-room"); sh("settings put system font_scale 1.0"); logs("end")
for f in (first, pair, typing, chat, boxes): step(f.__name__, f)
