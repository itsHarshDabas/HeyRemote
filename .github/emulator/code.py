"""Temporary: does WhatsApp give a code to scan, and does Stop stop? No account is linked."""
import os, tempfile, time
os.environ["HEYAGENT_HOME"] = tempfile.mkdtemp()
from heyagent.events import EventBus
from heyagent.whatsapp import store
from heyagent.whatsapp.service import WhatsApp
w = WhatsApp(EventBus(), {"agents": {}})
w.command({"do": "on"})
end = time.time() + 60
while w.state != "qr" and time.time() < end: time.sleep(.5)
print("STATE", w.state, w.problem, "rows", len(w.qr), {len(r) for r in w.qr})
link = w._link
t = time.time(); w.command({"do": "off"}); print("OFF", w.state, round(time.time() - t, 2), "s, ended", link.poll() is not None)
store.forget_session(); print("LEFT", os.listdir(store.folder()))
assert link.poll() is not None
w.close()
