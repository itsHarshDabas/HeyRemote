<p align="center"><img src="docs/logo.svg" width="96" alt="HeyRemote logo"></p>

# HeyRemote

**Run allowlisted scripts on your PC from your phone, end-to-end encrypted.** Boot
[HeyAgent](https://github.com/itsHarshDabas/heyagent) from the couch, talk to Claude, Codex or Gemini from your
phone, and answer their "can I run this?" questions with one big button.

<p align="center">
  <img src="docs/app-overview.png" width="760" alt="The HeyRemote app: boot HeyAgent, chat, approve a command, pick a voice, run scripts">
</p>

- **Your phone, your PC, nobody else.** Pair once with a QR code. Every message is encrypted and signed
  with keys that never leave each device. Read [SECURITY.md](SECURITY.md) for how each attack is handled.
- **Only what you allow.** The phone can run the actions in your `actions.toml` and nothing else: no shell,
  no file access, typed and checked arguments.
- **HeyAgent on your phone.** Boot it, see the chat and what the agent is doing, type or hold to talk,
  switch agents and voices, and approve or deny tool use with Yes / Always / No buttons.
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
`folder`, `bolt` or `terminal` (the default).

Rules that keep this safe: `run` is a list (no shell); a parameter has to be a whole argument (`"{seconds}"`,
never `"--t={seconds}"`); the program can't be a parameter; `text` parameters need a regex the whole value
must match, and shell characters are always refused.

## HeyAgent

HeyRemote ships with `Start HeyAgent`, `Stop HeyAgent` and `HeyAgent status` actions. On the phone's
HeyAgent tab:

- **Boot** HeyAgent with the power button if it isn't running.
- Watch the conversation, what the agent is doing, and its state (sleeping, listening, thinking, speaking).
- **Type**, or **hold the mic button to talk** through the phone (needs a HeyAgent release with phone audio, newer than 0.2.1). Your PC mic keeps
  working as before; replies are spoken on the PC.
- **Approvals** pop up as a sheet with **Yes / Always this call / No**, with a buzz. No need to say
  "yes" out loud or reach for the keyboard.
- Switch agents, mute the PC mic, pick each agent's voice (tap to hear it on the PC, hold to choose it).

<p align="center">
  <img src="docs/app-approval.png" width="30%" alt="Approval sheet">
  <img src="docs/app-pair.png" width="30%" alt="Pairing confirmation with fingerprint">
  <img src="docs/app-home.png" width="30%" alt="Paired PCs">
</p>

## Files

| File | What |
|---|---|
| `heyremote.toml` | port, name, limits, HeyAgent relay on/off |
| `actions.toml` | the allowlist |
| `identity.key` | the PC's private key (keep it secret) |
| `devices.json` | paired phones' public keys |
| `audit.log` | who did what, when |

## License

MIT
