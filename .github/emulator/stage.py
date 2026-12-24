"""The real HeyAgent 1.1.2 engine and control socket, with a silent voice and scripted agents."""
import os, sys, threading, time, json, math, signal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
os.environ.setdefault("HEYAGENT_HOME", "/tmp/emu/ha")
os.environ["PATH"] = "/tmp/emu/bin:" + ("/tmp/emu/bin-all:" if os.path.exists("/tmp/emu/ALL") else "") + os.environ["PATH"]

import numpy as np
from heyagent import config, paths
from heyagent.control import ControlServer
from heyagent.engine import Engine
from heyagent.events import EventBus
from heyagent.speech import tts as tts_mod
import heyagent.engine as eng

class Voice(tts_mod.TTS):
    name = "fake"; voices = tts_mod.KOKORO_VOICES
    def synth(self, text, voice=None): return np.zeros(int(16000 * max(.4, len(text) / 15)), np.float32), 16000
class Player:
    def __init__(self, device=None): self.playing = threading.Event(); self.halt = threading.Event(); self.level = 0.0
    def arm(self): self.halt.clear()
    def play(self, audio, sr):
        self.playing.set(); end = time.time() + len(audio) / sr
        while time.time() < end and not self.halt.is_set():
            t = time.time(); self.level = .05 + .05 * abs(math.sin(t * 7)) * abs(math.sin(t * 1.7)); time.sleep(.03)
        self.level = 0.0; self.playing.clear(); return not self.halt.is_set()
    def stop(self): self.halt.set()
eng.build_tts = lambda cfg, log=None: Voice()
eng.Player = Player

class Ollama(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = json.dumps({"models": [{"name": n, "model": n, "size": s, "details": {"parameter_size": p, "family": f}} for n, s, p, f in
          (("qwen3.5:9b", 6.1e9, "9B", "qwen3.5"), ("gpt-oss:20b", 13e9, "20B", "gptoss"), ("devstral:24b", 14e9, "24B", "mistral"))], "version": "0.12.0"}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
    do_POST = do_GET
threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", 11434), Ollama).serve_forever, daemon=True).start()

cfg = config.load(paths.config_dir() / "config.toml") if (paths.config_dir() / "config.toml").exists() else config.load(__import__("pathlib").Path("/tmp/emu/none.toml"))
cfg["general"].update(chimes=False, preload=False, greeting="") if "general" in cfg else None
for a in cfg["agents"].values(): a["workdir"] = "/tmp/emu/work"
bus = EventBus()
engine = Engine(cfg, bus, audio=False)
from heyagent.speech.stt import STT
class Ears(STT):
    """Whisper can't be downloaded here. The recording itself is decoded for real."""
    local = False
    def transcribe(self, audio, sr, *a, **k):
        print("heard", round(len(audio) / sr, 2), "s, loudness", round(float(np.sqrt((audio ** 2).mean())), 4), flush=True)
        time.sleep(.8); return "What changed in this repo today?" if len(audio) / sr > .4 else ""
engine._stt = engine._wake_stt = Ears.__new__(Ears)
if "--mic" in sys.argv:
    snap = engine.snapshot
    engine.snapshot = lambda: {**snap(), "mic": True}
server = ControlServer(bus, engine.command, engine.snapshot, 0)
server.start()
def levels():
    while True:
        lv = getattr(engine.speaker.player, "level", 0) if hasattr(engine.speaker, "player") else 0
        t = time.time(); mic = .02 * abs(math.sin(t * 5)) if engine.state == "listening" else .002
        bus.emit("level", value=mic, noise=.002, voice=lv); time.sleep(.05)
threading.Thread(target=levels, daemon=True).start()
signal.signal(signal.SIGTERM, lambda *_: engine.stop())
print("stage up", flush=True)
engine.run()
