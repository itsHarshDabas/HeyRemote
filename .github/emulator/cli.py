"""A scripted stand-in for the agents' command line programs, close to what they'd really say."""
import json, os, sys, time, re
kind = os.path.basename(sys.argv[0]).split(".")[0]
args = sys.argv[1:]
PACE = float(os.environ.get("PACE", "1"))
def out(o): print(json.dumps(o), flush=True)
def nap(s): time.sleep(s * PACE)
def allowed(cmd):
    """What Claude Code's hook does before a command that changes something."""
    pass
    import heyagent.agents
    from heyagent.approve import ask_daemon
    r = ask_daemon({"tool_name": "Bash", "tool_input": {"command": cmd}}, "claude", 90)
    h = r["hookSpecificOutput"]
    return h["permissionDecision"] == "allow", h["permissionDecisionReason"]
def script(q, content=""):
    ql = q.lower()
    if kind == "codex" and "message from" in content.lower():
        return [("Read", {"file_path": "src/auth.py"}, 1.6), ("Read", {"file_path": "tests/test_auth.py"}, 1.6)], "I read src/auth.py. The refresh token never expires: `issued_at` is stored but nothing looks at it (line 88). Everything else is fine. I changed nothing."
    if "[answer from codex" in content.lower():
        return [], "Codex found one real problem: the refresh token never expires. Nothing checks when it was issued. Shall I fix that?"
    if "ask codex" in ql:
        return [], "Good idea, I'll have Codex take a look.\n@codex: Review src/auth.py. Look for anything that lets an old session live on."
    if "commit" in ql or "push" in ql:
        ok, why = allowed("git push origin main --tags" if "push" in ql else 'git commit -am "Normalize paths before comparing them, so the tests pass on Windows"')
        if ok: return [("Bash", {"command": "git commit -am 'Normalize paths'"}, .6)], "Done, that's committed."
        return [], "Okay, I left it alone. " + why
    if "fail" in ql or "tests" in ql:
        return [("Bash", {"command": "npm test"}, 1.0), ("Read", {"file_path": "/work/src/paths.ts"}, .7), ("Edit", {"file_path": "/work/src/paths.ts"}, .8), ("Bash", {"command": "npm test"}, 1.0)], \
          "Done. All 42 tests pass now. One of them expected forward slashes and got backslashes on Windows, so I normalize the path before comparing:\n\n```ts\nexport const norm = (p: string) =>\n  p.replace(/\\\\/g, '/');\n```\n\nThe fix is one line in `src/paths.ts`. Want me to commit it?"
    if "changed" in ql:
        return [("Bash", {"command": "git log --since=midnight --oneline"}, .8)], \
          "Three things changed today:\n\n- **Login** remembers you for thirty days.\n- The export runs in the background now.\n- Two flaky tests are gone.\n\nNothing is waiting for review."
    if "long" in ql:
        return [("Grep", {"pattern": "TODO"}, .5)], "This project has three parts. The first one reads the files you give it and turns them into a list of things to do. The second one works through that list, a few at a time, and writes down what it did. The third one is the small web page you see, which only shows what the second one wrote down, so you can close it whenever you like and nothing stops."
    if "slow" in ql:
        return [("Bash", {"command": f"python crunch.py --part {i}"}, 1.5) for i in range(1, 9)], "Finished crunching."
    return [], "Sure. " + q.strip().capitalize().rstrip(".?!") + ". Consider it done."
if kind == "claude":
    if "--version" in args or "mcp" in args[:1]: print("2.1.0 (Claude Code)"); sys.exit(0)
    sid = args[args.index("--resume") + 1] if "--resume" in args else "7d1f2c9a-55e0-4f8e-9a53-0c1de2b7a911"
    for n, line in enumerate(sys.stdin):
        content = json.loads(line)["message"]["content"]
        q = content.split("[Note")[0].strip().splitlines()[-1] if content.split("[Note")[0].strip() else content.split("]", 1)[-1].strip().splitlines()[-1]
        out({"type": "system", "subtype": "init", "session_id": sid})
        nap(.6)
        steps, reply = script(q, content)
        for i, (tool, inp, wait) in enumerate(steps):
            out({"type": "assistant", "message": {"id": f"t{n}{i}", "content": [{"type": "tool_use", "name": tool, "input": inp}]}, "session_id": sid})
            nap(wait)
        out({"type": "stream_event", "event": {"type": "message_start", "message": {"id": f"m{n}"}}, "session_id": sid})
        for part in re.findall(r"\S+\s*", reply):
            out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": part}}, "session_id": sid})
            nap(.03)
        out({"type": "assistant", "message": {"id": f"m{n}", "content": [{"type": "text", "text": reply}]}, "session_id": sid})
        out({"type": "stream_event", "event": {"type": "content_block_stop"}, "session_id": sid})
        out({"type": "result", "subtype": "success", "result": reply, "is_error": False, "session_id": sid})
    sys.exit(0)
prompt = "" if sys.stdin.isatty() else sys.stdin.read()
q = (prompt.strip().splitlines() or [""])[-1]
sid = "0199aa-codex-1"
steps, reply = script(q, prompt)
if kind == "codex":
    out({"type": "thread.started", "thread_id": sid}); nap(.5)
    for i, (tool, inp, wait) in enumerate(steps):
        out({"type": "item.started", "item": {"id": str(i), "type": "command_execution", "command": inp.get("command", "cat " + inp.get("file_path", ""))}}); nap(wait)
    out({"type": "item.completed", "item": {"id": "z", "type": "agent_message", "text": reply}}); out({"type": "turn.completed"})
