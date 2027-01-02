# HeyRemote security

HeyRemote lets a phone run things on your PC, so it is built on the assumption that **everyone else on
your network is hostile**: other devices on the Wi-Fi, a guest's laptop, a compromised smart TV, someone
sniffing the air. This page says how it is protected, what each attack runs into, and what is left.

## How it is put together

| Layer | What it does |
|---|---|
| **Keys** | The PC has a long-term X25519 key (`identity.key`, readable only by your user). Each phone makes its own X25519 key on first launch and keeps it in the iOS Keychain / Android Keystore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`: never in backups, never on another device). Private keys never leave the device they were made on. |
| **Pairing** | Only from the PC itself: `heyremote pair` or `p` in the TUI opens a 5-minute window and shows a QR code. The QR code carries the PC's public key, its addresses and a fresh **128-bit one-time secret**. The secret works for one phone, once, and the window closes after 3 wrong attempts. Both screens show the PC's fingerprint so you can check them against each other. |
| **Handshake** | One round trip in the style of Noise KK (Noise KKpsk while pairing): both static keys and both one-off ephemeral keys are mixed (`ee`, `es`, `se`, `ss`) with SHA-512 into two session keys, one per direction. Only the paired phone and the real PC can compute them. |
| **Messages** | Every message after the hello is sealed with XSalsa20-Poly1305 (NaCl `secretbox`). The nonce is a counter that must go up by exactly one, so any replayed, dropped, reordered or altered message ends the session. |
| **What a phone can do** | Only run actions listed in `actions.toml` on the PC, and send HeyAgent a fixed list of commands, each with checked values. There is no shell, no file access and no way to add actions from the phone. |
| **Network** | Connections from public (non-LAN) addresses are refused unless you turn that on. Failed handshakes are counted per address: 5 in 10 minutes blocks that address for 15 minutes. At most 8 connections, 4 per address, 20 runs a minute and 3 at once per phone. Messages over 4 MB are refused. |
| **Audit log** | `audit.log` records every pairing, connection, refused connection, failed handshake, run (with the exact arguments), exit code, and every approval, permission mode and model that was chosen on a phone. It never records keys or secrets. See it with `heyremote audit` or the TUI's Audit log tab. |

The cryptography is libsodium (PyNaCl) on the PC and TweetNaCl on the phone, both widely reviewed. No
crypto primitives are written by hand. `tests/test_server.py` runs the attacks below against a real
server, and `app/tests/protocol.test.ts` runs the phone's own code against that server.

## Attack review

| Attack | Result |
|---|---|
| **Sniffing the Wi-Fi** | Everything after the first hello is encrypted. The hello shows only public keys. **Blocked.** |
| **Man in the middle / fake PC** (ARP or DNS spoofing, a rogue access point) | The phone pins the PC's key from the QR code. An impostor can't compute the session keys, so the phone's first message fails to decrypt and the phone gives up. **Blocked.** (`test_impostor_pc_cannot_complete_handshake`) |
| **Fake phone** (a device that never paired) | Its key isn't in `devices.json`. The server answers exactly like it would for a real phone, so it learns nothing, and the first message fails. The attempt is logged and counted toward a block. **Blocked.** (`test_wrong_pairing_secret_and_unknown_device_are_refused`) |
| **Replay** (re-sending recorded traffic) | Each session has fresh ephemeral keys, and the counter nonce rejects repeats inside a session. **Blocked.** (`test_replayed_and_tampered_frames_end_the_session`) |
| **Tampering** (flipping bits in a message) | Poly1305 rejects it and the session is dropped. **Blocked.** |
| **Stealing keys later** | Ephemeral keys give forward secrecy: recorded sessions stay unreadable even if a long-term key leaks later. |
| **Brute-forcing pairing** | The secret is 128 bits, exists only while you have the pairing window open, works once, and the window closes after 3 wrong attempts. Without an open window, attempts fail the same way. **Not practical.** (`test_pairing_secret_is_single_use`, `test_pairing_without_open_window_fails`) |
| **Photo of the QR code** | Useless after the first phone pairs or after 5 minutes. |
| **Guessing keys / password spraying** | There are no passwords. Repeated failures block the address. **Blocked.** (`test_repeated_bad_handshakes_block_the_ip`) |
| **Command injection** | Actions run as an argument list with no shell. Phone-supplied values must be a whole argument and pass their type check (choice, integer range, or a regex that has to match the whole value). `" % ^ & \| < > ! $ ; \`` and newlines are refused in every text value. `.bat` and `.cmd` scripts can't take text values at all, because cmd.exe parses them again. The program itself can never come from the phone. **Blocked.** (`test_params_are_checked_and_never_reach_a_shell`, `tests/test_config.py`) |
| **Path traversal** | A phone never names a file or path. It names an action id. **Not applicable.** |
| **Running something not on the list** | Unknown action ids are refused and logged. Editing `actions.toml` needs access to your user account on the PC. **Blocked.** |
| **Malformed handshake** (all-zero or low-order keys, junk JSON, oversized hello) | Rejected before any key is used. **Blocked.** (`test_garbage_hello_is_rejected`) |
| **Denial of service** | Connection caps, per-address blocking, a 10-second handshake deadline, message size limits, run rate limits and capped run output (64 KB). Someone on your LAN can still flood the port and keep it busy. That is true of any service you expose, and they can't get in by doing it. **Limited.** |
| **Lost or stolen phone** | Remove it: `heyremote devices revoke <name>` or `x` in the TUI. Its connection is cut within two seconds, its running scripts are stopped, and it is refused from then on. The phone's key is also locked behind the phone's own screen lock. (`test_revoked_phone_is_locked_out`, `test_removing_a_phone_cuts_it_off_right_away`) |
| **Requests from the internet** | Non-LAN addresses are refused by default, and the Windows Firewall rule the TUI suggests only allows Private networks. Don't forward the port on your router. |
| **HeyAgent abuse** | The relay passes only `talk, text, stop, hangup, mute, select, new_session, preview_voice, approval_decide, set_voice, snapshot, audio, models, set_model, set_permission`, and only their known fields. A phone can't shut HeyAgent down through the relay, can't fake a permission request, and can't reach HeyAgent's control socket directly. Approvals, permission modes and models chosen on a phone are written to the audit log. (`test_heyagent_relay_forwards_allowed_commands_only`) |
| **Other users on the same PC** | Keys, device list, pairing ticket and logs are written as owner-only files (0600 on macOS/Linux; inside your own `%APPDATA%` on Windows). |

## What is left, honestly

- **A paired phone is trusted.** Whoever unlocks it can run your listed actions. Keep `actions.toml`
  short, use `confirm = true` for anything destructive, and revoke a phone you lose.
- **Approve all is what it says.** A phone can switch an agent to Approve all, and from then on that agent asks
  nobody. The phone asks first and the audit log keeps it. Set `approve_all_from_phone = false` to allow it only at
  the PC.
- **A script outlives the connection.** It runs on when the phone drops off the network, up to its `timeout`.
  Removing the phone or stopping HeyRemote stops it.
- **Whoever controls your PC account controls HeyRemote.** Malware already running as you could edit
  `actions.toml`. HeyRemote protects the network path, not a PC that is already compromised.
- **The APK is signed with Android's public development key.** Anyone can sign an app with that key, and Android would
  accept it as an update to HeyRemote. Only install APKs from this repository's
  [releases](https://github.com/itsHarshDabas/HeyRemote/releases).
- **Notifications show on the lock screen if your phone allows it.** They can have names and the gist of a message in
  them. They travel encrypted from your PC, like everything else, and through no push service.
- **Traffic analysis.** Someone on the network can see that a phone talks to your PC and roughly how much,
  but not what.
- **Allowlisted programs are only as safe as their arguments.** A `text` parameter passed to a program
  that runs its arguments as code (like `python -c` or `powershell -Command`) is your own risk. Prefer
  `choice` parameters.

## Reporting a problem

Open a private security advisory on GitHub (Security tab, then Report a vulnerability) rather than a public issue.
