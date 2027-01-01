import base64
import ctypes
from ctypes import wintypes
import io
import json
import sys
import threading
import time
import traceback

try:
    import tkinter as tk
except Exception:
    tk = None

try:
    import mss
    from PIL import Image
except Exception:
    mss = None
    Image = None

try:
    import pyautogui
    pyautogui.FAILSAFE = True
    pyautogui.PAUSE = 0.05
except Exception:
    pyautogui = None

try:
    from pywinauto import Desktop as PyWinDesktop
except Exception:
    PyWinDesktop = None


user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
psapi = ctypes.windll.psapi

LAST_UI_REFS: dict[int, dict] = {}
LAST_AGENT_POS: tuple[int, int] | None = None
LAST_FRAME_SIG: dict[int, bytes] = {}
LAST_FRAME_SENT_AT: dict[int, float] = {}
ACTIVE_MONITOR_INDEX: int = 2


def get_target_monitor(monitor_index: int = 2) -> dict:
    """Retorna retângulo do monitor desejado: 1 = principal, 2 = secundário (Tela 2)."""
    if mss is not None:
        try:
            with mss.MSS() as sct:
                phys = sct.monitors[1:] if len(sct.monitors) > 1 else sct.monitors
                if phys:
                    primary = next((m for m in phys if m.get("is_primary")), phys[0])
                    secondary = next((m for m in phys if not m.get("is_primary")), None)
                    if monitor_index == 2 and secondary is not None:
                        return dict(secondary)
                    if monitor_index == 1:
                        return dict(primary)
                    idx = max(0, min(monitor_index - 1, len(phys) - 1))
                    return dict(phys[idx])
        except Exception:
            pass
    w = int(user32.GetSystemMetrics(0))
    h = int(user32.GetSystemMetrics(1))
    return {"left": 0, "top": 0, "width": max(1, w), "height": max(1, h)}


def get_cursor_pos() -> tuple[int, int]:
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return (int(pt.x), int(pt.y))


def human_moved_mouse(tolerance: int = 24) -> bool:
    global LAST_AGENT_POS
    if LAST_AGENT_POS is None:
        return False
    cx, cy = get_cursor_pos()
    lx, ly = LAST_AGENT_POS
    return abs(cx - lx) > tolerance or abs(cy - ly) > tolerance


def get_process_name(pid: int) -> str:
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = wintypes.DWORD(512)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            path = buf.value
            return path.rsplit("\\", 1)[-1]
        return ""
    finally:
        kernel32.CloseHandle(h)


def get_active_window() -> dict:
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return {"title": "", "processName": "", "pid": 0}
    length = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(max(length + 1, 256))
    user32.GetWindowTextW(hwnd, buf, len(buf))
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    return {
        "hwnd": int(hwnd),
        "title": buf.value,
        "processName": get_process_name(int(pid.value)),
        "pid": int(pid.value),
        "rect": {
            "left": int(rect.left),
            "top": int(rect.top),
            "right": int(rect.right),
            "bottom": int(rect.bottom),
        },
    }


def list_visible_windows() -> list[dict]:
    windows: list[dict] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def enum_cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()
        if not title:
            return True
        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        windows.append(
            {
                "hwnd": int(hwnd),
                "title": title,
                "processName": get_process_name(int(pid.value)),
                "pid": int(pid.value),
            }
        )
        return True

    user32.EnumWindows(enum_cb, 0)
    return windows[:40]


def _bring_hwnd_to_front(hwnd: int) -> None:
    """Traz janela para frente no Windows sem desmaximizar janelas já maximizadas."""
    SW_RESTORE = 9
    SW_SHOW = 5
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    else:
        user32.ShowWindow(hwnd, SW_SHOW)
    try:
        fg = user32.GetForegroundWindow()
        fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
        cur_tid = kernel32.GetCurrentThreadId()
        attached = False
        if fg_tid and fg_tid != cur_tid:
            attached = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        if attached:
            user32.AttachThreadInput(cur_tid, fg_tid, False)
    except Exception:
        user32.SetForegroundWindow(hwnd)


def focus_window(query: str) -> dict:
    q = query.strip().lower()
    if not q:
        return {"ok": False, "message": "Informe o nome ou título da janela."}
    for win in list_visible_windows():
        hay = f"{win['title']} {win['processName']}".lower()
        if q in hay:
            hwnd = win["hwnd"]
            _bring_hwnd_to_front(hwnd)
            time.sleep(0.12)
            return {"ok": True, "window": win, "message": f"Janela focada: {win['title']}"}
    return {"ok": False, "message": f"Nenhuma janela encontrada contendo '{query}'."}


def switch_browser_tab(query: str) -> dict:
    """Encontra e clica diretamente em uma aba dentro do navegador (Opera GX / Chrome / Edge) via UIA."""
    q = query.strip().lower()
    if not q:
        return {"ok": False, "message": "Informe o nome da aba."}

    windows = list_visible_windows()
    browser_wins = [
        w
        for w in windows
        if any(b in f"{w['title']} {w['processName']}".lower() for b in ("opera", "chrome", "msedge", "edge"))
    ]
    if not browser_wins:
        return {"ok": False, "message": "Nenhuma janela de navegador aberta encontrada."}

    for bw in browser_wins:
        if q in bw["title"].lower():
            _bring_hwnd_to_front(bw["hwnd"])
            return {"ok": True, "window": bw, "message": f"Aba '{bw['title']}' já está ativa e focada."}

    if PyWinDesktop is None:
        return {"ok": False, "message": "pywinauto não disponível para inspecionar abas."}

    search_terms = [q]
    if q in ("jen", "j.e.n.", "j.e.n", "jane", "gem"):
        search_terms = ["j.e.n.", "artificer", "127.0.0.1:47831", "jen"]

    for bw in browser_wins:
        try:
            _bring_hwnd_to_front(bw["hwnd"])
            time.sleep(0.1)
            win = PyWinDesktop(backend="uia").window(handle=bw["hwnd"])
            for ctrl in win.descendants(control_type="TabItem"):
                name = (ctrl.element_info.name or "").strip()
                lower_name = name.lower()
                if any(term in lower_name for term in search_terms):
                    rect = ctrl.element_info.rectangle
                    cx = int((rect.left + rect.right) / 2)
                    cy = int((rect.top + rect.bottom) / 2)
                    if pyautogui is not None and (rect.right - rect.left) > 4:
                        pyautogui.moveTo(cx, cy, duration=0.06)
                        pyautogui.click(cx, cy)
                    else:
                        ctrl.select()
                    return {
                        "ok": True,
                        "tabName": name,
                        "x": cx,
                        "y": cy,
                        "message": f"Cliquei na aba '{name}' no navegador.",
                    }
        except Exception:
            continue

    return {"ok": False, "message": f"Não encontrei nenhuma aba contendo '{query}' no navegador."}


def inspect_ui(max_items: int = 50) -> dict:
    global LAST_UI_REFS
    active = get_active_window()
    if PyWinDesktop is None:
        return {
            "ok": False,
            "window": active,
            "elements": [],
            "message": "pywinauto não instalado no ambiente Python.",
        }
    hwnd = active.get("hwnd")
    if not hwnd:
        return {"ok": False, "window": active, "elements": [], "message": "Nenhuma janela ativa."}

    elements: list[dict] = []
    new_refs: dict[int, dict] = {}
    allowed_types = {
        "Button",
        "Edit",
        "MenuItem",
        "TabItem",
        "Hyperlink",
        "CheckBox",
        "RadioButton",
        "ComboBox",
        "ListItem",
        "Document",
    }
    try:
        win = PyWinDesktop(backend="uia").window(handle=hwnd)
        ref = 1
        for ctrl in win.descendants():
            if len(elements) >= max_items:
                break
            try:
                info = ctrl.element_info
                ctype = info.control_type or ""
                name = (info.name or "").strip()
                if ctype not in allowed_types and not name:
                    continue
                rect = info.rectangle
                width = rect.right - rect.left
                height = rect.bottom - rect.top
                if width < 4 or height < 4:
                    continue
                cx = int((rect.left + rect.right) / 2)
                cy = int((rect.top + rect.bottom) / 2)
                entry = {
                    "ref": ref,
                    "name": name[:90],
                    "controlType": ctype,
                    "center": {"x": cx, "y": cy},
                    "rect": {
                        "left": int(rect.left),
                        "top": int(rect.top),
                        "right": int(rect.right),
                        "bottom": int(rect.bottom),
                    },
                }
                elements.append(entry)
                new_refs[ref] = entry
                ref += 1
            except Exception:
                continue
        LAST_UI_REFS = new_refs
        return {"ok": True, "window": active, "elements": elements}
    except Exception as exc:
        return {
            "ok": False,
            "window": active,
            "elements": [],
            "message": f"Falha ao inspecionar UIA: {exc}",
        }


def capture_screen(
    max_width: int = 1024,
    quality: int = 68,
    monitor_index: int = 2,
    skip_if_unchanged: bool = False,
) -> dict:
    global ACTIVE_MONITOR_INDEX
    if mss is None or Image is None:
        return {"ok": False, "message": "mss/Pillow não instalados no .venv."}
    ACTIVE_MONITOR_INDEX = int(monitor_index)
    monitor = get_target_monitor(ACTIVE_MONITOR_INDEX)
    with mss.MSS() as sct:
        raw = sct.grab(monitor)
        img = Image.frombytes("RGB", raw.size, raw.rgb)

        if skip_if_unchanged:
            thumb = img.resize((32, 18), Image.Resampling.BILINEAR)
            sig = thumb.tobytes()
            prev = LAST_FRAME_SIG.get(ACTIVE_MONITOR_INDEX)
            now = time.monotonic()
            last_sent = LAST_FRAME_SENT_AT.get(ACTIVE_MONITOR_INDEX, 0.0)
            if prev is not None and len(prev) == len(sig) and (now - last_sent) < 8.0:
                diff = sum(abs(a - b) for a, b in zip(sig, prev)) / (len(sig) * 255.0)
                if diff < 0.018:
                    return {
                        "ok": True,
                        "skipped": True,
                        "monitorIndex": ACTIVE_MONITOR_INDEX,
                        "width": img.width,
                        "height": img.height,
                    }
            LAST_FRAME_SIG[ACTIVE_MONITOR_INDEX] = sig
            LAST_FRAME_SENT_AT[ACTIVE_MONITOR_INDEX] = now

        if img.width > max_width:
            ratio = max_width / float(img.width)
            new_h = max(1, int(img.height * ratio))
            img = img.resize((max_width, new_h), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return {
            "ok": True,
            "skipped": False,
            "monitorIndex": ACTIVE_MONITOR_INDEX,
            "mimeType": "image/jpeg",
            "width": img.width,
            "height": img.height,
            "data": b64,
            "window": get_active_window(),
        }


def get_screen_size() -> tuple[int, int]:
    w = int(user32.GetSystemMetrics(0))
    h = int(user32.GetSystemMetrics(1))
    return (max(1, w), max(1, h))


def resolve_coords(params: dict) -> tuple[int | None, int | None]:
    x = params.get("x")
    y = params.get("y")
    ref = params.get("ref")
    if ref is not None and int(ref) in LAST_UI_REFS:
        center = LAST_UI_REFS[int(ref)]["center"]
        return (int(center["x"]), int(center["y"]))
    x_pct = params.get("xPct")
    y_pct = params.get("yPct")
    if x_pct is not None and y_pct is not None:
        mon_idx = int(params.get("monitorIndex", ACTIVE_MONITOR_INDEX))
        mon = get_target_monitor(mon_idx)
        left = int(mon.get("left", 0))
        top = int(mon.get("top", 0))
        sw = max(1, int(mon.get("width", 1920)))
        sh = max(1, int(mon.get("height", 1080)))
        return (
            left + max(0, min(sw - 1, int(round((float(x_pct) / 100.0) * sw)))),
            top + max(0, min(sh - 1, int(round((float(y_pct) / 100.0) * sh)))),
        )
    if x is not None and y is not None:
        return (int(x), int(y))
    return (None, None)


def restore_target_window_if_needed(params: dict) -> None:
    target_hwnd = params.get("targetHwnd")
    target_query = str(params.get("targetWindow") or "").strip()
    if target_hwnd:
        try:
            hwnd = int(target_hwnd)
            if user32.IsWindow(hwnd):
                _bring_hwnd_to_front(hwnd)
                time.sleep(0.14)
                return
        except Exception:
            pass
    if target_query:
        focus_window(target_query)


def handle_click(params: dict) -> dict:
    global LAST_AGENT_POS
    if pyautogui is None:
        return {"ok": False, "message": "pyautogui não instalado no .venv."}
    if human_moved_mouse():
        LAST_AGENT_POS = None
        return {
            "ok": False,
            "humanOverride": True,
            "message": "Movimento físico do mouse detectado — automação pausada para prioridade humana.",
        }

    restore_target_window_if_needed(params)
    tx, ty = resolve_coords(params)
    if tx is None or ty is None:
        return {"ok": False, "message": "Informe coordenadas (x, y), (xPct, yPct) ou ref válido de inspect_ui."}

    button = params.get("button", "left")
    clicks = int(params.get("clicks", 1))
    pyautogui.moveTo(tx, ty, duration=0.08)
    pyautogui.click(tx, ty, clicks=clicks, button=button)
    LAST_AGENT_POS = get_cursor_pos()
    return {"ok": True, "x": tx, "y": ty, "message": f"Clique ({button}) em ({tx}, {ty})."}


def handle_click_and_type(params: dict) -> dict:
    global LAST_AGENT_POS
    if pyautogui is None:
        return {"ok": False, "message": "pyautogui não instalado no .venv."}
    text = str(params.get("text", ""))
    if not text:
        return {"ok": False, "message": "Texto vazio."}

    restore_target_window_if_needed(params)
    tx, ty = resolve_coords(params)
    if tx is not None and ty is not None:
        pyautogui.moveTo(tx, ty, duration=0.08)
        pyautogui.click(tx, ty)
        LAST_AGENT_POS = get_cursor_pos()
        time.sleep(0.12)

    if params.get("selectAllFirst"):
        pyautogui.hotkey("ctrl", "a")
        time.sleep(0.04)

    is_ascii = all(ord(ch) < 128 for ch in text)
    if is_ascii:
        pyautogui.write(text, interval=0.015)
    else:
        if not _paste_unicode_windows(text):
            pyautogui.write(text, interval=0.015)

    if params.get("pressEnter"):
        time.sleep(0.05)
        pyautogui.press("enter")
    return {
        "ok": True,
        "x": tx,
        "y": ty,
        "message": f"Texto digitado ({len(text)} caracteres){' e enviado' if params.get('pressEnter') else ''}.",
    }


def _paste_unicode_windows(text: str) -> bool:
    """Coloca texto Unicode na área de transferência via Win32 e envia Ctrl+V (preserva acentos PT-BR)."""
    CF_UNICODETEXT = 13
    GMEM_MOVEABLE = 0x0002
    data = (text + "\0").encode("utf-16-le")
    hglobal = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
    if not hglobal:
        return False
    ptr = kernel32.GlobalLock(hglobal)
    if not ptr:
        kernel32.GlobalFree(hglobal)
        return False
    ctypes.memmove(ptr, data, len(data))
    kernel32.GlobalUnlock(hglobal)
    if not user32.OpenClipboard(None):
        kernel32.GlobalFree(hglobal)
        return False
    try:
        user32.EmptyClipboard()
        user32.SetClipboardData(CF_UNICODETEXT, hglobal)
    finally:
        user32.CloseClipboard()
    time.sleep(0.03)
    pyautogui.hotkey("ctrl", "v")
    return True


def handle_type(params: dict) -> dict:
    if pyautogui is None:
        return {"ok": False, "message": "pyautogui não instalado no .venv."}
    text = str(params.get("text", ""))
    if not text:
        return {"ok": False, "message": "Texto vazio."}
    restore_target_window_if_needed(params)
    is_ascii = all(ord(ch) < 128 for ch in text)
    if is_ascii:
        pyautogui.write(text, interval=0.015)
    else:
        if not _paste_unicode_windows(text):
            pyautogui.write(text, interval=0.015)
    if params.get("pressEnter"):
        pyautogui.press("enter")
    return {"ok": True, "message": f"Texto digitado ({len(text)} caracteres)."}


def handle_hotkey(params: dict) -> dict:
    if pyautogui is None:
        return {"ok": False, "message": "pyautogui não instalado no .venv."}
    keys = params.get("keys") or []
    if not isinstance(keys, list) or not keys:
        return {"ok": False, "message": "Lista de teclas vazia."}
    str_keys = [str(k).lower() for k in keys]
    if len(str_keys) == 1:
        pyautogui.press(str_keys[0])
    else:
        pyautogui.hotkey(*str_keys)
    return {"ok": True, "message": f"Atalho enviado: {'+'.join(str_keys)}"}


def handle_scroll(params: dict) -> dict:
    if pyautogui is None:
        return {"ok": False, "message": "pyautogui não instalado no .venv."}
    amount = int(params.get("amount", 400))
    direction = str(params.get("direction", "down")).lower()
    delta = amount if direction == "up" else -amount
    pyautogui.scroll(delta)
    return {"ok": True, "message": f"Scroll para {direction} ({delta})."}


def _show_visual_overlay_thread(x: int, y: int, label: str, duration_ms: int) -> None:
    if tk is None:
        return
    try:
        root = tk.Tk()
        root.overrideredirect(True)
        root.attributes("-topmost", True)
        transparent_color = "#010203"
        root.configure(bg=transparent_color)
        root.attributes("-transparentcolor", transparent_color)

        width = 260
        height = 96
        left = max(0, x - 36)
        top = max(0, y - 36)
        root.geometry(f"{width}x{height}+{left}+{top}")

        canvas = tk.Canvas(
            root,
            width=width,
            height=height,
            bg=transparent_color,
            highlightthickness=0,
        )
        canvas.pack()

        # Anel azul luminoso estilo ponteiro virtual (Valen-Skydive / Dive Makeup)
        canvas.create_oval(10, 10, 62, 62, outline="#38bdf8", width=4)
        canvas.create_oval(24, 24, 48, 48, fill="#0ea5e9", outline="#e0f2fe", width=2)
        if label:
            canvas.create_rectangle(68, 16, width - 6, 52, fill="#0f172a", outline="#38bdf8", width=2)
            canvas.create_text(
                76,
                34,
                anchor="w",
                text=label[:28],
                fill="#f8fafc",
                font=("Segoe UI", 9, "bold"),
            )

        # Torna a janela 100% click-through no Windows (WS_EX_TRANSPARENT | WS_EX_LAYERED)
        root.update_idletasks()
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
        GWL_EXSTYLE = -20
        WS_EX_LAYERED = 0x00080000
        WS_EX_TRANSPARENT = 0x00000020
        style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        user32.SetWindowLongW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED | WS_EX_TRANSPARENT)

        root.after(max(400, min(duration_ms, 6000)), root.destroy)
        root.mainloop()
    except Exception:
        pass


def handle_highlight_point(params: dict) -> dict:
    ref = params.get("ref")
    label = str(params.get("label", "Clique aqui")).strip()
    duration_ms = int(params.get("durationMs", 2000))

    if ref is not None and int(ref) in LAST_UI_REFS:
        info = LAST_UI_REFS[int(ref)]
        if not label or label == "Clique aqui":
            label = info.get("name") or f"Elemento #{ref}"

    tx, ty = resolve_coords(params)
    if tx is None or ty is None:
        return {"ok": False, "message": "Informe coordenadas (x, y), (xPct, yPct) ou ref válido para destacar."}

    t = threading.Thread(
        target=_show_visual_overlay_thread,
        args=(tx, ty, label, duration_ms),
        daemon=True,
    )
    t.start()
    return {
        "ok": True,
        "tutorOverlay": True,
        "x": tx,
        "y": ty,
        "label": label,
        "message": f"Modo Tutor Visual: destaque exibido em ({tx}, {ty}) — {label}.",
    }


def dispatch(method: str, params: dict) -> dict:
    global LAST_AGENT_POS
    if method == "ping":
        return {"ok": True, "pong": True}
    if method == "active_window":
        return {"ok": True, "window": get_active_window()}
    if method == "list_windows":
        return {"ok": True, "windows": list_visible_windows()}
    if method == "focus_window":
        return focus_window(str(params.get("query", "")))
    if method == "switch_browser_tab":
        return switch_browser_tab(str(params.get("query", "")))
    if method == "inspect_ui":
        return inspect_ui(int(params.get("maxItems", 50)))
    if method == "capture_screen":
        return capture_screen(
            int(params.get("maxWidth", 1024)),
            int(params.get("quality", 68)),
            int(params.get("monitorIndex", 2)),
            bool(params.get("skipIfUnchanged", False)),
        )
    if method == "click":
        return handle_click(params)
    if method == "click_and_type":
        return handle_click_and_type(params)
    if method == "type_text":
        return handle_type(params)
    if method == "press_hotkey":
        return handle_hotkey(params)
    if method == "scroll":
        return handle_scroll(params)
    if method == "highlight_point":
        return handle_highlight_point(params)
    if method == "abort":
        LAST_AGENT_POS = None
        return {"ok": True, "aborted": True}
    return {"ok": False, "message": f"Método desconhecido: {method}"}


def main() -> None:
    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue
        req_id = None
        try:
            payload = json.loads(raw)
            req_id = payload.get("id")
            method = str(payload.get("method", ""))
            params = payload.get("params") or {}
            result = dispatch(method, params)
            out = {"id": req_id, "result": result}
        except Exception as exc:
            out = {
                "id": req_id,
                "result": {
                    "ok": False,
                    "message": str(exc),
                    "trace": traceback.format_exc(limit=2),
                },
            }
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
