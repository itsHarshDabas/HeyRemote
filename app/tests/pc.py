"""A PC for protocol.test.ts: the real HeyRemote server with one script, in a folder of its own.

It prints a pairing link for every "pair" it reads, and forgets all phones on "remove".
"""

import asyncio
import os
import sys
import threading
from pathlib import Path

HOME = Path(sys.argv[1])
PORT = int(sys.argv[2])
os.environ["HEYREMOTE_HOME"] = str(HOME)
(HOME / "heyremote.toml").write_text(f'[server]\nhost = "127.0.0.1"\nport = {PORT}\nname = "Työ-PC 🖥"\n[heyagent]\nenabled = false\n',
                                     encoding="utf-8")
script = "import sys, time; print('hé ' + sys.argv[1], flush=True); time.sleep(1.2); print('done')"
(HOME / "actions.toml").write_text(f"""
[[action]]
id = "greet"
label = "Greet"
run = [{sys.executable!r}, "-c", {script!r}, "{{who}}"]
[action.params.who]
type = "choice"
options = ["you", "me"]
""", encoding="utf-8")

from heyremote.server import Server  # noqa: E402
from heyremote.store import Devices, PairingTicket, load_identity, pair_uri  # noqa: E402


def commands() -> None:
    for line in sys.stdin:
        if line.strip() == "pair":
            print(pair_uri(load_identity(), PairingTicket().open(), ["127.0.0.1"], PORT, "PC"), flush=True)
        elif line.strip() == "remove":
            phones = Devices()
            for key in list(phones.all()):
                phones.revoke(key)
            print("removed", flush=True)
    os._exit(0)  # the test is over


threading.Thread(target=commands, daemon=True).start()
asyncio.run(Server().serve_forever(asyncio.Event()))
