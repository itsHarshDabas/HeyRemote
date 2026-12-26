"""Run one allowlisted action: no shell, a hard timeout, capped output, and the whole process tree
ended when it is cancelled or runs too long."""

from __future__ import annotations

import asyncio
import codecs
import os
import shutil
import signal
import subprocess
import sys
from typing import Awaitable, Callable

from heyremote.config import Action

MAX_OUTPUT = 64 * 1024


def resolve(argv: list[str]) -> list[str]:
    exe = shutil.which(argv[0])
    if not exe:
        raise FileNotFoundError(f"{argv[0]} was not found on this PC's PATH")
    return [exe, *argv[1:]]


async def _kill_tree(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    try:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, timeout=10)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        try:
            proc.kill()
        except ProcessLookupError:
            pass


async def run_action(action: Action, argv: list[str], on_output: Callable[[str], Awaitable[None]],
                     cancel: asyncio.Event) -> tuple[int | None, str]:
    """Returns (exit code or None, how it ended: exit / timeout / cancelled / error)."""
    try:
        full = resolve(argv)
    except FileNotFoundError as e:
        await on_output(str(e) + "\n")
        return None, "error"
    kwargs: dict = {"stdin": asyncio.subprocess.DEVNULL, "stdout": asyncio.subprocess.PIPE,
                    "stderr": asyncio.subprocess.STDOUT, "cwd": action.cwd}
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) | getattr(
            subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)
    else:
        kwargs["start_new_session"] = True
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"
    kwargs["env"] = env
    try:
        proc = await asyncio.create_subprocess_exec(*full, **kwargs)
    except OSError as e:
        await on_output(f"Could not start {argv[0]}: {e}\n")
        return None, "error"

    sent = 0

    async def pump() -> None:
        nonlocal sent
        assert proc.stdout is not None
        # A character can be split over two reads, so it is put together again here.
        decode = codecs.getincrementaldecoder("utf-8")(errors="replace").decode
        while True:
            chunk = await proc.stdout.read(4096)
            if not chunk:
                return
            if sent < MAX_OUTPUT:
                text = decode(chunk[: MAX_OUTPUT - sent])
                sent += len(chunk)
                if text:
                    await on_output(text)
                if sent >= MAX_OUTPUT:
                    await on_output("\n[output cut at 64 KB]\n")

    pump_task = asyncio.create_task(pump())
    wait_task = asyncio.create_task(proc.wait())
    cancel_task = asyncio.create_task(cancel.wait())
    how = "exit"
    try:
        done, _ = await asyncio.wait({wait_task, cancel_task}, timeout=action.timeout,
                                     return_when=asyncio.FIRST_COMPLETED)
        if wait_task not in done:
            how = "cancelled" if cancel_task in done else "timeout"
            await _kill_tree(proc)
            try:
                await asyncio.wait_for(proc.wait(), 10)
            except asyncio.TimeoutError:
                pass
        try:
            await asyncio.wait_for(pump_task, 3)
        except asyncio.TimeoutError:
            # A detached grandchild (like a background daemon) may hold the pipe open: stop reading.
            pump_task.cancel()
    finally:
        cancel_task.cancel()
    return proc.returncode, how
