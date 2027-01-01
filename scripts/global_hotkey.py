import ctypes
from ctypes import wintypes
import json
import os
import sys
import threading
import time
import urllib.request

VK_PAUSE = 0x13
VK_ESCAPE = 0x1B
MOD_NOREPEAT = 0x4000
WM_HOTKEY = 0x0312
HOTKEY_ID = 1


def post_local(url: str, payload: dict) -> None:
    try:
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=data, method="POST")
        req.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(req, timeout=1.5):
            pass
    except Exception:
        pass


def watch_double_escape(user32: ctypes.WinDLL, abort_url: str) -> None:
    """Detecta duplo Esc rápido (< 450ms) sem bloquear o uso normal de um único Esc."""
    was_down = False
    last_press = 0.0
    last_abort = 0.0
    while True:
        state = user32.GetAsyncKeyState(VK_ESCAPE)
        is_down = bool(state & 0x8000)
        now = time.monotonic()
        if is_down and not was_down:
            if (now - last_press) <= 0.45 and (now - last_abort) > 1.0:
                last_abort = now
                last_press = 0.0
                post_local(
                    abort_url,
                    {"reason": "Kill-switch global (Esc+Esc) acionado pelo usuário."},
                )
            else:
                last_press = now
        was_down = is_down
        time.sleep(0.03)


def run_polling_fallback(user32: ctypes.WinDLL, voice_url: str) -> None:
    was_down = False
    last_fire = 0.0
    while True:
        state = user32.GetAsyncKeyState(VK_PAUSE)
        is_down = bool(state & 0x8000)
        now = time.monotonic()
        if is_down and not was_down and (now - last_fire) > 0.45:
            last_fire = now
            post_local(voice_url, {})
        was_down = is_down
        time.sleep(0.045)


def main() -> None:
    port = os.environ.get("JEN_API_PORT", "47831")
    voice_url = f"http://127.0.0.1:{port}/api/voice/trigger"
    abort_url = f"http://127.0.0.1:{port}/api/automation/abort"
    user32 = ctypes.windll.user32

    esc_thread = threading.Thread(
        target=watch_double_escape,
        args=(user32, abort_url),
        daemon=True,
    )
    esc_thread.start()

    registered = bool(user32.RegisterHotKey(None, HOTKEY_ID, MOD_NOREPEAT, VK_PAUSE))
    if not registered:
        if sys.stdout:
            sys.stdout.write("JEN_HOTKEY_FALLBACK_POLLING_WITH_KILLSWITCH\n")
            sys.stdout.flush()
        run_polling_fallback(user32, voice_url)
        return

    if sys.stdout:
        sys.stdout.write("JEN_HOTKEY_READY_PAUSE_AND_DOUBLE_ESC\n")
        sys.stdout.flush()

    msg = wintypes.MSG()
    last_fire = 0.0
    try:
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
            if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                now = time.monotonic()
                if (now - last_fire) > 0.45:
                    last_fire = now
                    post_local(voice_url, {})
    finally:
        user32.UnregisterHotKey(None, HOTKEY_ID)


if __name__ == "__main__":
    main()
