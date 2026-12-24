<p align="center"><img src="docs/logo.svg" width="96" alt="HeyRemote logo"></p>

# HeyRemote

**Run allowlisted scripts on your PC from your phone, end-to-end encrypted.** Boot
[HeyAgent](https://github.com/itsHarshDabas/heyagent) from the couch, talk to Claude, Codex and the other agents
from your phone, and answer their "can I run this?" questions with one big button.

<p align="center">
  <img src="docs/app-overview.png" width="760" alt="The HeyRemote app: an agent asleep and speaking, a question that needs your OK, the conversation, scripts">
</p>

- **Your phone, your PC, nobody else.** Pair once with a QR code. Every message is encrypted and signed
  with keys that never leave each device. Read [SECURITY.md](SECURITY.md) for how each attack is handled.
- **Only what you allow.** The phone can run the actions in your `actions.toml` and nothing else: no shell,
  no file access, typed and checked arguments.
- **HeyAgent on your phone.** Start it, hold a button and talk or type, watch what the agent does, and answer
  its questions. Pick the agent, its model, its voice and what it may do without asking.
- **A small TUI on the PC** to pair phones, remove them, turn start-at-login on or off, and read the audit log.

## Set up the PC

```bash
pip install heyremote        # or: npm i -g @itsharshdabas/heyremote (needs Python too)
heyremote                    # opens the TUI
```

In the TUI:

| Key | Does |
|---|---|
| `s` | start or stop the HeyRemote server |
| `l` | start HeyRemote when you log in (on/off) |
| `p` | show a pairing QR code (works once, for 5 minutes) |
| `x` | remove the selected phone |
| `e` | edit the script allowlist (`actions.toml`) |
| `r` | restart |

<p align="center">
  <img src="docs/tui-overview.png" width="49%" alt="HeyRemote TUI overview">
  <img src="docs/tui-pair.png" width="49%" alt="Pairing QR code">
</p>

**Windows Firewall:** the first time, Windows may ask whether Python can use the network. Allow it on
**Private networks** only. If the phone can't connect, run this once in an admin terminal (the TUI shows
it too):

```bat
netsh advfirewall firewall add rule name="HeyRemote" dir=in action=allow protocol=TCP localport=47900 profile=private
```

Everything also works without the TUI: `heyremote start | stop | status | pair | devices | devices revoke <name> | actions | audit | startup on|off`.

## Get the app

The app is in [`app/`](app) (React Native + Expo).

**Try it now with Expo Go** (no build needed):

```bash
cd app
npm install
npx expo start
```

Install **Expo Go** from the Play Store or App Store, scan the QR code that `expo start` prints, then tap
**Pair a PC** and scan the code from the HeyRemote TUI. Your phone and PC must be on the same Wi-Fi.

**Install it as a real app (Android):** download `HeyRemote-vX.Y.Z.apk` from the
[latest release](https://github.com/itsHarshDabas/HeyRemote/releases/latest) on your phone and open it. Android will
ask you to allow installs from your browser; say yes. iPhone needs Expo Go for now.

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

## HeyAgent

Everything HeyAgent 1.1.2 can do on the PC is on the phone too, in the same look. Older HeyAgents work as well,
with what they can do.

<p align="center">
  <img src="docs/app-team.png" width="30%" alt="Claude Code asks Codex for a review and tells you the result">
  <img src="docs/app-models.png" width="30%" alt="Picking a model, local ones included">
  <img src="docs/app-permissions.png" width="30%" alt="Ask for approval, Read-only or Approve all">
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

A script keeps running when your phone locks its screen or loses the Wi-Fi. Its output is there when you come back.

## Working on the app

```bash
cd app
npm run typecheck
npm test               # needs `pip install -e ..`: some tests talk to the real server
```

## Files

| File | What |
|---|---|
| `heyremote.toml` | port, name, limits, HeyAgent relay on/off, Approve all from the phone on/off |
| `actions.toml` | the allowlist |
| `identity.key` | the PC's private key (keep it secret) |
| `devices.json` | paired phones' public keys |
| `audit.log` | who did what, when |

## License

MIT
