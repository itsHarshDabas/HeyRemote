<p align="center"><img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/logo.svg" width="96" alt="HeyRemote logo"></p>

# HeyRemote

[![PyPI](https://img.shields.io/pypi/v/heyremote)](https://pypi.org/project/heyremote/)
[![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-blue)](https://pypi.org/project/heyremote/)
[![tests](https://github.com/itsHarshDabas/HeyRemote/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/itsHarshDabas/HeyRemote/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/itsHarshDabas/HeyRemote/blob/main/LICENSE)

**Your PC's scripts and AI agents on your phone, end-to-end encrypted, with no cloud between.** Run the scripts
you allow, talk to Claude Code, Codex and the others through
[HeyAgent](https://github.com/itsHarshDabas/HeyAgent), and answer their "can I run this?" questions with one big
button.

<p align="center">
  <img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/app-overview.png" width="760" alt="The HeyRemote app: an agent asleep and speaking, a question that needs your OK, the conversation, scripts">
</p>

- **Your phone, your PC, nobody else.** Pair once with a QR code. Every message is encrypted with keys that never
  leave the two devices. No account, no server in the middle. [SECURITY.md](https://github.com/itsHarshDabas/HeyRemote/blob/main/SECURITY.md) says what each
  attack runs into, and what is left.
- **Only what you allow.** The phone can run the scripts on your list and nothing else: no shell, no file access,
  and every value it sends is checked.
- **Your agents, from the couch.** Hold a button and talk, or type. Watch what the agent does, answer its questions,
  pick its model, its voice and what it may do without asking.
- **Made of two parts:** a small helper on the PC (Windows, macOS or Linux) and an app for the phone.

## Get started

You need Python 3.10 or newer on the PC, and the phone and the PC on the same Wi-Fi.

**1. On the PC**

```bash
pip install heyremote
heyremote
```

To use your agents from the phone as well, install [HeyAgent](https://github.com/itsHarshDabas/HeyAgent) next to
it: `pip install hey-agent`. HeyRemote works without it too, just for scripts.

**2. On the phone**

- **Android:** open the [latest release](https://github.com/itsHarshDabas/HeyRemote/releases/latest) on your phone,
  download `HeyRemote-vX.Y.Z.apk` and open it. Android asks you to allow installs from your browser; say yes.
- **iPhone:** there is no build yet. The app should run in Expo Go, see [Working on the app](#working-on-the-app),
  but nobody has tried it on an iPhone so far.

**3. Pair them**

Press `p` in HeyRemote on the PC. In the app, tap **Pair a PC** and point the camera at the code. Both screens show
the same fingerprint, so you can check that it is really your PC. The code works once, for 5 minutes.

<p align="center">
  <img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/tui-overview.png" width="49%" alt="HeyRemote on the PC: the server, HeyAgent and the paired phones">
  <img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/tui-pair.png" width="49%" alt="The QR code for pairing">
</p>

The keys on the PC:

| Key | Does |
|---|---|
| `p` | show a code to pair a phone |
| `s` | start or stop the server |
| `l` | start HeyRemote when you log in (on/off) |
| `e` | edit your scripts (`actions.toml`) |
| `x` | remove the selected phone: it is cut off within two seconds |
| `r` | restart the server |
| `q` | quit; the server keeps running |

All of it works without the screen too: `heyremote start | stop | restart | status | pair | devices |
devices revoke <name> | actions | audit | startup on|off`.

## HeyAgent on your phone

Everything HeyAgent 1.1.2 can do on the PC is on the phone too, in the same look. Older HeyAgents work as well,
with what they can do.

<p align="center">
  <img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/app-team.png" width="30%" alt="Claude Code asks Codex for a review and tells you the result">
  <img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/app-models.png" width="30%" alt="Picking a model, local ones included">
  <img src="https://raw.githubusercontent.com/itsHarshDabas/HeyRemote/main/docs/app-permissions.png" width="30%" alt="Ask for approval, Read-only or Approve all">
</p>

- **The room.** The bubble shows what is going on: asleep, listening, thinking, speaking, or waiting for you. What
  the agent says lights up word by word, and one button stops it.
- **Talk from the phone.** Hold the button, talk, let go. Slide away to cancel. Or tap it, talk, and tap again.
  Your PC turns it into words, and its own microphone keeps working. Replies are spoken on the PC.
- **The conversation.** Pull it up from the bottom to read along, see each step, and type. Agents that ask each
  other for help show that here.
- **Questions** come up in front of every screen, with the whole command and a buzz: **Allow**, **Always this
  call**, **Deny**, or write what to do instead.
- **Models.** Every model of the agent, plus what Ollama and LM Studio have on your PC.
- **What it may do.** Ask for approval, Read-only, or Approve all, for each agent. A mode that an agent can't
  really keep to is shown as not possible, with the reason.
- **New session, voices, mute, hang up,** and starting or stopping HeyAgent itself.

**Approve all** lets an agent change files and run commands without asking anyone. The phone asks "are you sure?"
first. To allow it only at the PC, set `approve_all_from_phone = false` under `[heyagent]` in `heyremote.toml`.

### Notifications

HeyAgent can tell you something while you're away from the PC. So far its
[WhatsApp auto-reply](https://github.com/itsHarshDabas/HeyAgent#whatsapp-auto-reply) does: who wrote, what about, and
what it answered. The app asks for permission the first time there is something to show.

They come straight from your PC, with no push service or account between, and that has limits:

| | |
|---|---|
| App open on your PC | At once |
| App closed or in the background | When Android lets the app look: every 15 minutes at best, often later, and less when the battery is low. Some phones stop it until you allow HeyRemote to run in the background |
| Force-stopped | Not until you open the app again |
| Away from home | When the phone is back on the PC's network, unless you have a VPN home |

On an iPhone this is untried, and iOS looks far less often.

## Add your own scripts

`actions.toml` lives in your HeyRemote folder (`%APPDATA%\HeyRemote` on Windows). Saved changes apply
right away.

```toml
[[action]]
id = "lock"
label = "Lock this PC"
icon = "lock"
run = ["rundll32.exe", "user32.dll,LockWorkStation"]

[[action]]
id = "shutdown-in"
label = "Shut down in…"
icon = "power"
confirm = true                       # the phone asks "are you sure?"
run = ["shutdown", "/s", "/t", "{seconds}"]
[action.params.seconds]
type = "choice"                      # or "int" (min/max) or "text" (pattern = an allowlist regex)
options = ["60", "600", "1800"]
```

`icon` can be `rocket`, `stop`, `info`, `lock`, `power`, `music`, `volume`, `code`, `git`, `moon`, `play`,
`folder`, `bolt`, `bubble` or `terminal` (the default).

Rules that keep this safe: `run` is a list (no shell); a parameter has to be a whole argument (`"{seconds}"`,
never `"--t={seconds}"`); the program can't be a parameter; `text` parameters need a regex the whole value
must match, and shell characters are always refused.

A script keeps running when your phone locks its screen or loses the Wi-Fi. Its output is there when you come back.

## Updating

```bash
pip install -U heyremote hey-agent
heyremote
```

Opening `heyremote` replaces the older server that is still running. Install a new APK over the old app. Your
pairing stays. An older app and a newer helper understand each other, and the other way round.

## When it doesn't work

| What you see | What helps |
|---|---|
| The phone can't reach the PC | Both have to be on the same Wi-Fi. Guest networks and some VPNs keep devices apart. |
| It still can't, on Windows | Windows asks once whether Python may use the network: allow **Private networks**. If you missed it, run the command below in an admin terminal. The Wi-Fi has to be set to Private in the Windows settings. |
| "Not allowed in" | The phone was removed on the PC. Pair it again. |
| "Too many logins failed" | The PC blocks an address for 15 minutes after 5 failed logins. Wait, or press `r` on the PC. |
| "HeyAgent isn't running" | Press **Start HeyAgent** in the app, or run `heyagent start` on the PC. |

```bat
netsh advfirewall firewall add rule name="HeyRemote" dir=in action=allow protocol=TCP localport=47900 profile=private
```

## Files

They are in `%APPDATA%\HeyRemote` on Windows, and `heyremote status` shows the folder anywhere.

| File | What |
|---|---|
| `heyremote.toml` | port, name, limits, HeyAgent relay on/off, Approve all from the phone on/off |
| `actions.toml` | the allowlist |
| `identity.key` | the PC's private key (keep it secret) |
| `devices.json` | paired phones' public keys |
| `audit.log` | who did what, when |

## Working on the app

The app is in [`app/`](https://github.com/itsHarshDabas/HeyRemote/tree/main/app) (React Native and Expo). To try it
without building anything, install **Expo Go** on the phone, run this and scan the code it prints:

```bash
cd app
npm install
npx expo start
```

The checks:

```bash
pip install -e ".[dev]" && pytest      # the PC side, attacks included
cd app && npm run typecheck && npm test   # some of these talk to the real server
```

How a release is made is in [RELEASING.md](https://github.com/itsHarshDabas/HeyRemote/blob/main/RELEASING.md). Found a security problem? Please report it in private, as
[SECURITY.md](https://github.com/itsHarshDabas/HeyRemote/blob/main/SECURITY.md) says.

## License

MIT
