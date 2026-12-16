"""Mini AgentMainy: the home and the PC's agents at a glance on the 3.5in SPI display (480x320, /dev/fb0, RGB565).

The main screen is a free layout of widgets (header, clock, who is home, door, Pi temperature, fan,
CPU, memory, disk, internet, ping, devices, updates, agents, limit, tokens). Which ones show, where and how big comes from
the option `layout` (JSON, edited in AgentMainy's display editor); empty = the default layout.
Tap a widget for its detail page; with no touch for `back_after` seconds it goes back.

Options are read again every few seconds from the Supervisor, so a change in AgentMainy shows up
without restarting. Touch: the XPT2046/ADS7846 needs a one-time calibration (three dots), saved in
/data. Pages are information only: nothing in the house can be switched from here.

Data: Home Assistant's API with the add-on's own token (read-only GETs). The agents come from
sensor.agentmainy_agents, which the AgentMainy PC app writes (stale after 2 min = "PC offline");
its optional `accent` colour becomes the screen's accent.

Look: AgentMainy's "HUD" (dark grid, dark tiles with accent corner brackets, glowing numbers).
Only what changed is written to the panel (pwrite of those rows: SPI is slow), <= 8 fps for the
heartbeat ring / busy dots / seconds line, a scan wipe between pages, a short boot. Night
(night_start..night_end): a dim clock, no animation; a tap wakes it for 30 s.
The kernel console shares the screen: its cursor is off (vt.global_cursor_default=0 in cmdline.txt)
and the whole frame is written again once a minute. The last frame goes to
/share/mini_display/last.png (at most once a minute). Self-check: display.py --selftest DIR.
"""
import glob
import json
import os
import re
import select
import struct
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

TOKEN = os.environ.get("SUPERVISOR_TOKEN", "")
CAL_FILE = "/data/calibration.json"
FB_W, FB_H = 320, 480                                 # the panel's buffer (portrait)

SHARE = "/share/mini_display"


def mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


# HUD palette (memory: agentmainy-futuristic-design section 2). Colour means state; the accent is brand/focus.
BG, GRID, TILE = (5, 7, 13), (12, 20, 36), (10, 17, 32)
TXT, SEC = (230, 241, 255), (138, 155, 189)
OK, WARN, BAD, OFF = (46, 242, 160), (255, 194, 75), (255, 92, 122), (91, 100, 120)
DEFAULT_ACCENT = (34, 225, 255)
ACCENT, LINE = DEFAULT_ACCENT, mix(BG, DEFAULT_ACCENT, 0.25)

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = os.environ.get("FONT_DIR", "/usr/share/fonts/dejavu")
FONT_FILES = {"sans": f"{FONT_DIR}/DejaVuSans.ttf", "bold": f"{FONT_DIR}/DejaVuSans-Bold.ttf",
              "mono": f"{FONT_DIR}/DejaVuSansMono.ttf", "display": f"{HERE}/ChakraPetch-SemiBold.ttf"}
_fonts = {}


def font(size, kind="sans"):
    key = (int(size), kind)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(FONT_FILES[kind], int(size))
    return _fonts[key]


F_TITLE, F_MED, F_SMALL, F_LABEL = font(20, "display"), font(17, "bold"), font(14), font(11, "mono")
STRICT = False                                        # the self-check: a broken widget is an error


def set_accent(hex_):
    """The PC's accent (#rrggbb from sensor.agentmainy_agents) or the default cyan."""
    global ACCENT, LINE
    ok = isinstance(hex_, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", hex_)
    ACCENT = tuple(int(hex_[i:i + 2], 16) for i in (1, 3, 5)) if ok else DEFAULT_ACCENT
    LINE = mix(BG, ACCENT, 0.25)

# ---- options (re-read while running) ---------------------------------------------------------
OPTS, INTERVAL, BACK_AFTER, PORTRAIT, FLIP, W, H, ANGLE, LAYOUT = {}, 5, 3.0, False, False, 480, 320, 90, []

# the default layouts: [id, x, y, w, h] in picture pixels (AgentMainy's editor has the same ones)
DEFAULT = {
    "landscape": [["header", 12, 8, 456, 32], ["people", 12, 48, 456, 74], ["door", 12, 130, 148, 90],
                  ["temp", 168, 130, 148, 90], ["fan", 324, 130, 144, 90], ["internet", 12, 228, 300, 82],
                  ["ping", 320, 228, 148, 36], ["devices", 320, 272, 148, 38]],
    "portrait": [["header", 12, 8, 296, 32], ["people", 12, 48, 296, 92], ["door", 12, 148, 144, 84],
                 ["temp", 164, 148, 144, 84], ["fan", 12, 240, 296, 50], ["internet", 12, 298, 296, 88],
                 ["ping", 12, 394, 144, 74], ["devices", 164, 394, 144, 74]],
}


def parse_layout(text, orientation):
    """The option's JSON -> a clean list of [id, x, y, w, h] inside the screen; default when empty/broken."""
    w, h = (320, 480) if orientation == "portrait" else (480, 320)
    try:
        items = json.loads(text)[orientation] if text else None
    except (ValueError, KeyError, TypeError):
        items = None
    if not isinstance(items, list):
        return [list(i) for i in DEFAULT[orientation]]
    out, seen = [], set()
    for it in items:
        try:
            wid, x, y, bw, bh = str(it[0]), int(it[1]), int(it[2]), int(it[3]), int(it[4])
        except (TypeError, ValueError, IndexError):
            continue
        if wid not in WIDGETS or wid in seen:   # each widget once
            continue
        seen.add(wid)
        bw, bh = max(40, min(bw, w)), max(28, min(bh, h))
        x, y = max(0, min(x, w - bw)), max(0, min(y, h - bh))
        out.append([wid, x, y, bw, bh])
    return out


def minutes(hm):
    try:
        h, m = str(hm).split(":")
        return int(h) * 60 + int(m)
    except ValueError:
        return None


def is_night(now):
    """Between night_start and night_end (it may wrap past midnight); never when they're empty or equal."""
    a, b = minutes(OPTS.get("night_start", "23:00")), minutes(OPTS.get("night_end", "07:00"))
    if a is None or b is None or a == b:
        return False
    m = now.hour * 60 + now.minute
    return a <= m < b if a < b else m >= a or m < b


def apply_options(opts):
    global OPTS, INTERVAL, BACK_AFTER, PORTRAIT, FLIP, W, H, ANGLE, LAYOUT
    OPTS = opts
    INTERVAL = int(opts.get("interval", 5))
    BACK_AFTER = float(opts.get("back_after", 3))
    PORTRAIT = opts.get("orientation", "landscape") == "portrait"
    FLIP = bool(opts.get("flip", False))
    W, H = (320, 480) if PORTRAIT else (480, 320)
    ANGLE = (180 if FLIP else 0) if PORTRAIT else (270 if FLIP else 90)
    LAYOUT = parse_layout(opts.get("layout") or "", "portrait" if PORTRAIT else "landscape")


def supervisor(path, data=None):
    req = urllib.request.Request(f"http://supervisor{path}", method="POST" if data is not None else "GET",
                                 data=json.dumps(data).encode() if data is not None else None,
                                 headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.load(r)


def fresh_options():
    """The options as saved right now (AgentMainy may have changed them); None if unreachable."""
    try:
        return supervisor("/addons/self/info")["data"]["options"]
    except Exception:
        return None


def clear_calibrate_option():
    """After calibrating, switch the option off again so it doesn't ask once more."""
    try:
        supervisor("/addons/self/options", {"options": dict(OPTS, calibrate=False)})
        OPTS["calibrate"] = False
    except Exception as e:  # not fatal: it only means the next start calibrates again
        print("could not reset the calibrate option:", e)


# ---- geometry: picture <-> panel ---------------------------------------------------------
def img_to_fb(x, y):
    """Where a picture point lands on the panel after PIL's counter-clockwise rotate(ANGLE)."""
    if ANGLE == 90:
        return y, W - 1 - x
    if ANGLE == 270:
        return H - 1 - y, x
    if ANGLE == 180:
        return W - 1 - x, H - 1 - y
    return x, y


def fb_to_img(X, Y):
    if ANGLE == 90:
        return W - 1 - Y, X
    if ANGLE == 270:
        return Y, H - 1 - X
    if ANGLE == 180:
        return W - 1 - X, H - 1 - Y
    return X, Y


def solve3(m, v):
    """Solve a 3x3 linear system (Cramer's rule); None if it has no single answer."""
    det = lambda a: (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
                     + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))
    d = det(m)
    if abs(d) < 1e-6:
        return None
    out = []
    for c in range(3):
        mc = [row[:] for row in m]
        for r in range(3):
            mc[r][c] = v[r]
        out.append(det(mc) / d)
    return out


def fit_affine(raw, fb):
    """Three raw touch points and where they are on the panel -> [a, b, c, d, e, f] with
    X = a*rx + b*ry + c, Y = d*rx + e*ry + f. Handles swapped and inverted axes."""
    m = [[rx, ry, 1.0] for rx, ry in raw]
    px = solve3(m, [p[0] for p in fb])
    py = solve3(m, [p[1] for p in fb])
    return None if px is None or py is None else px + py


# ---- Home Assistant -------------------------------------------------------------------------
def states():
    req = urllib.request.Request("http://supervisor/core/api/states", headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=8) as r:
        return {s["entity_id"]: s for s in json.load(r)}


def val(st, eid, default="–"):
    s = st.get(eid)
    return default if not s or s["state"] in ("unknown", "unavailable", "") else s["state"]


def num(v, fmt="{:.0f}"):
    try:
        return fmt.format(float(v))
    except (TypeError, ValueError):
        return "–"


def since(iso):
    try:
        t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone()
    except (AttributeError, ValueError):
        return ""
    return f"since {t:%H:%M}" if t.date() == datetime.now().astimezone().date() else f"since {t:%a %H:%M}"


def ago(iso):
    try:
        mins = max(0.0, (datetime.now(timezone.utc) - datetime.fromisoformat(iso.replace("Z", "+00:00"))).total_seconds() / 60)
    except (AttributeError, ValueError):
        return ""
    return f"{mins:.0f} min" if mins < 90 else f"{mins / 60:.0f} h" if mins < 2880 else f"{mins / 1440:.0f} d"


def person_list(st):
    people = [s for e, s in st.items() if e.startswith("person.")]
    return sorted(people, key=lambda s: (s["state"] != "home", s["attributes"].get("friendly_name", "")))


def pending_updates(st):
    return [s["attributes"].get("title") or s["attributes"].get("friendly_name", s["entity_id"]).replace(" Update", "")
            for e, s in st.items() if e.startswith("update.") and s["state"] == "on"]


def compact(n):
    """1234567 -> 1.2M, 241811 -> 242k (like the PC app)."""
    try:
        n = float(n)
    except (TypeError, ValueError):
        return "–"
    for div, suffix in ((1e9, "B"), (1e6, "M"), (1e3, "k")):
        if n >= div:
            v = n / div
            return (f"{v:.1f}".rstrip("0").rstrip(".") if v < 100 else f"{v:.0f}") + suffix
    return f"{n:.0f}"


def agents_info(st):
    """What sensor.agentmainy_agents says, checked; None when the PC never sent it (or HA restarted)."""
    s = st.get("sensor.agentmainy_agents")
    if not s:
        return None
    a = s.get("attributes") or {}
    try:
        seen = datetime.fromisoformat(str(a.get("updated", "")).replace("Z", "+00:00"))
        age = (datetime.now(timezone.utc) - seen).total_seconds()
    except (ValueError, TypeError):
        seen, age = None, 1e9
    agents = [x for x in a.get("agents") or [] if isinstance(x, dict)][:8]
    limit = a.get("limit") if isinstance(a.get("limit"), dict) else None
    try:
        count = int(float(s.get("state")))
    except (TypeError, ValueError):
        count = len(agents)
    return {"agents": agents, "count": count, "limit": limit, "tokens": a.get("tokens_today"),
            "stale": age > 120, "seen": seen, "accent": a.get("accent")}


def offline_line(info):
    return f"last seen {info['seen'].astimezone():%H:%M}" if info and info["seen"] else "no data yet"


def state_color(state):
    return {"busy": ACCENT, "waiting": WARN}.get(state, OFF)


# ---- widgets ---------------------------------------------------------------------------------
# what the current frame animates (set while it is drawn): heartbeat ring, busy dots, seconds line
FRAME, RING, PULSES, SECS = None, None, [], None
_bg, _glow = {}, {}


def new_frame():
    """A fresh picture: the cached background (dark + faint 24 px grid) and no animations yet."""
    global FRAME, RING, PULSES, SECS
    if (W, H) not in _bg:
        img = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(img)
        for x in range(0, W, 24):
            d.line((x, 0, x, H), fill=GRID)
        for y in range(0, H, 24):
            d.line((0, y, W, y), fill=GRID)
        _bg[(W, H)] = img
    FRAME, RING, PULSES, SECS = _bg[(W, H)].copy(), None, [], None
    return FRAME, ImageDraw.Draw(FRAME)


GLOW_PAD = 10


def big(d, xy, text, f, color):
    """Text with a soft glow: a blurred copy (cached per text and colour) screened under the crisp one."""
    key = (text, f.path, f.size, color)
    g = _glow.get(key)
    if g is None:
        if len(_glow) > 300:
            _glow.clear()
        _, _, r, b = d.textbbox((0, 0), text, font=f)
        layer = Image.new("RGB", (int(r) + 2 * GLOW_PAD, int(b) + 2 * GLOW_PAD), (0, 0, 0))
        ImageDraw.Draw(layer).text((GLOW_PAD, GLOW_PAD), text, font=f, fill=mix((0, 0, 0), color, 0.6))
        g = _glow[key] = layer.filter(ImageFilter.GaussianBlur(6))
    x, y = int(xy[0]) - GLOW_PAD, int(xy[1]) - GLOW_PAD
    box = (x, y, x + g.width, y + g.height)
    FRAME.paste(ImageChops.screen(FRAME.crop(box), g), box)
    d.text(xy, text, font=f, fill=color)


def card(d, box, title):
    """A HUD tile: dark panel, accent-tinted line, accent corner brackets, a `// TITLE` label."""
    x, y, w, h = box
    d.rectangle((x, y, x + w, y + h), fill=TILE, outline=LINE)
    n = max(4, min(10, w // 4, h // 4))
    d.line((x, y + n, x, y, x + n, y), fill=ACCENT, width=2)
    d.line((x + w - n, y + h, x + w, y + h, x + w, y + h - n), fill=ACCENT, width=2)
    if title and h >= 62:   # slimmer cards show their title on the value's line instead
        d.text((x + 12, y + 9), "// " + title.upper(), font=F_LABEL, fill=SEC)


def fit(d, text, max_w, max_size, kind="display", min_size=12):
    size = max_size
    while size > min_size and d.textlength(text, font=font(size, kind)) > max_w:
        size -= 1
    return font(size, kind)


def value(d, box, title, text, color=TXT, sub=""):
    """A card with a title, a big value sized to the box and an optional small line under it."""
    x, y, w, h = box
    card(d, box, title)
    small = h < 62
    if small:  # a slim widget: "title  value" on one line, the title shortened if it doesn't fit
        f = fit(d, text, w * 0.6, min(20, h - 12))
        vw = d.textlength(text, font=f)
        room = w - 24 - vw - 8
        label = title
        while label and d.textlength(label, font=F_SMALL) > room:
            label = label[:-1]
        if label != title:
            label = label[:-1].rstrip() + "…" if len(label) > 1 else ""
        d.text((x + 12, y + (h - 16) / 2), label, font=F_SMALL, fill=SEC)
        big(d, (x + w - 12 - vw, y + (h - f.size) / 2 - 1), text, f, color)
        return
    room = h - 30 - (18 if sub and h >= 70 else 0)
    f = fit(d, text, w - 24, max(14, min(int(room * 0.74), 40)))
    big(d, (x + 12, y + 27 + max(0, (room - f.size * 1.2) / 2)), text, f, color)
    if sub and h >= 70:
        sf = fit(d, sub, w - 24, 14, "sans", min_size=10)
        d.text((x + 12, y + h - 20), sub, font=sf, fill=SEC)


def pill(d, xy, text, color, max_x):
    x, y = xy
    w = d.textlength(text, font=F_SMALL) + 22
    if x + w > max_x:
        return None
    d.rounded_rectangle((x, y, x + w, y + 24), radius=12, fill=mix(TILE, color, 0.18))
    d.ellipse((x + 8, y + 9, x + 14, y + 15), fill=color)
    d.text((x + 18, y + 4), text, font=F_SMALL, fill=color)
    return x + w + 6


def w_header(d, box, st, title="AgentMainy"):
    """Logo, title, time and the heartbeat ring (it sweeps between two Home Assistant polls)."""
    global RING
    x, y, w, h = box
    s = max(20, min(28, h - 6))
    top = y + (h - s) / 2
    d.rectangle((x, top, x + s, top + s), outline=ACCENT, width=2)
    lf = font(s * 0.68, "display")
    d.text((x + (s - d.textlength("A", font=lf)) / 2, top + (s - lf.size) / 2 - 2), "A", font=lf, fill=ACCENT)
    r = max(6, min(9, s // 2 - 2))
    cx, cy = x + w - r - 2, int(top + s / 2)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=LINE, width=2)
    RING = (cx, cy, r)
    clock = datetime.now().strftime("%H:%M")
    cw = d.textlength(clock, font=F_TITLE)
    if w >= 220:   # a narrow header: just the logo, the time and the ring
        f = fit(d, title.upper(), w - s - cw - 2 * r - 44, 20)
        d.text((x + s + 10, top + (s - f.size) / 2 - 1), title.upper(), font=f, fill=TXT)
    d.text((cx - r - 10 - cw, top + (s - 20) / 2 - 1), clock, font=F_TITLE, fill=TXT)
    d.line((x, y + h - 1, x + w, y + h - 1), fill=LINE)
    d.line((x, y + h - 1, x + min(40, w // 4), y + h - 1), fill=ACCENT)


def w_clock(d, box, st):
    """Big time, the date and the alarm; a seconds line runs along the bottom."""
    global SECS
    x, y, w, h = box
    card(d, box, "")
    now = datetime.now()
    t = now.strftime("%H:%M")
    alarm = f"alarm {val(st, 'input_datetime.wecker', '')[:5]}" if val(st, "input_boolean.wecker_aktiv") == "on" else "no alarm"
    sub = f"{now:%a %d %b} · {alarm}"
    f = fit(d, t, w - 24, max(14, min(int(h * (0.55 if h >= 70 else 0.7)), 96)))
    ty = y + (h - f.size - (20 if h >= 70 else 0)) / 2 - 2
    big(d, (x + (w - d.textlength(t, font=f)) / 2, ty), t, f, TXT)
    if h >= 70:
        sf = fit(d, sub, w - 24, 14, "sans", min_size=10)
        d.text((x + (w - d.textlength(sub, font=sf)) / 2, ty + f.size + 6), sub, font=sf, fill=SEC)
    SECS = box


def w_people(d, box, st):
    x0, y0, w, h = box
    card(d, box, "Home")
    people = person_list(st)
    top = y0 + (34 if h >= 62 else (h - 24) / 2)
    x, y = x0 + 12, top
    if not people:
        d.text((x, y + 4), "No people set up", font=F_SMALL, fill=SEC)
    for p in people:
        name = p["attributes"].get("friendly_name", p["entity_id"])
        home = p["state"] == "home"
        label = f"{name} {'home' if home else 'away'}" if w >= 260 else name
        nx = pill(d, (x, y), label, OK if home else SEC, x0 + w - 8)
        if nx is None and y + 56 <= y0 + h:  # next row
            x, y = x0 + 12, y + 28
            nx = pill(d, (x, y), label, OK if home else SEC, x0 + w - 8)
        x = nx or x


def w_door(d, box, st):
    lock = next((s for e, s in st.items() if e.startswith("lock.")), None)
    if not lock:
        return value(d, box, "Door", "no lock", SEC)
    state = lock["state"]
    door = val(st, "binary_sensor.front_door")
    sub = {"on": "door open", "off": "door closed"}.get(door, "")
    value(d, box, "Door", state.capitalize(), OK if state == "locked" else WARN if state in ("unlocked", "open") else SEC, sub)


def w_temp(d, box, st):
    temp = val(st, "sensor.pi_cpu_temperature")
    try:
        tv = float(temp)
        value(d, box, "Pi temperature", f"{tv:.1f}°C", BAD if tv >= 75 else WARN if tv >= 65 else TXT)
    except ValueError:
        value(d, box, "Pi temperature", "–", SEC)


def w_fan(d, box, st):
    rpm, mode = val(st, "sensor.pi_fan_speed", "0"), val(st, "input_select.pi_fan_mode", "")
    on = rpm not in ("0", "–")
    # standing still in Auto (or Low…) is "idle"; only the Off mode is "off"
    value(d, box, "Fan", f"{rpm} rpm" if on else "off" if mode.lower() in ("off", "") else "idle", TXT if on else SEC, mode)


def w_percent(title, eid):
    def draw(d, box, st):
        v = num(val(st, eid))
        color = TXT if v == "–" or float(v) < 80 else WARN if float(v) < 95 else BAD
        value(d, box, title, f"{v} %" if v != "–" else "–", color)
    return draw


def w_internet(d, box, st):
    down, up = num(val(st, "sensor.speedtest_download")), num(val(st, "sensor.speedtest_upload"))
    online = val(st, "binary_sensor.1_1_1_1")
    value(d, box, "Internet", f"↓ {down}  ↑ {up}", BAD if online == "off" else TXT, "offline" if online == "off" else "Mbit/s")


def ping_text(st):
    """The speedtest's ping; a failed test reports absurd values (1800000 ms), shown as "–"."""
    try:
        ms = float(val(st, "sensor.speedtest_ping"))
    except ValueError:
        return "–"
    return f"{ms:.0f} ms" if ms <= 10000 else "–"


def w_ping(d, box, st):
    value(d, box, "Ping", ping_text(st))


def w_devices(d, box, st):
    value(d, box, "Devices", val(st, "sensor.router_devices"), TXT, "online")


def w_updates(d, box, st):
    n = len(pending_updates(st))
    value(d, box, "Updates", str(n) if n else "none", WARN if n else OK, "waiting" if n else "all up to date")


def w_agents(d, box, st):
    """How many agents run on the PC; with room, one row per agent (busy dots pulse)."""
    info = agents_info(st)
    if not info or info["stale"]:
        return value(d, box, "Agents", "PC offline", SEC, offline_line(info))
    x, y, w, h = box
    busy = sum(1 for a in info["agents"] if a.get("state") == "busy")
    if h < 62 or w < 200:
        return value(d, box, "Agents", str(info["count"]), ACCENT if busy else TXT, f"{busy} busy")
    card(d, box, "Agents")
    left = min(110, w // 3)
    n = str(info["count"])
    f = fit(d, n, left - 16, max(14, min(int((h - 52) * 0.9), 64)))
    big(d, (x + 12, y + 28), n, f, ACCENT if busy else TXT)
    d.text((x + 12, y + h - 22), "live", font=F_SMALL, fill=SEC)
    rx, ry = x + left + 4, y + 28
    for a in info["agents"]:
        if ry + 18 > y + h - 6:
            break
        state = str(a.get("state", "idle"))
        color = state_color(state)
        dot = (rx, ry + 5, rx + 8, ry + 13)
        d.ellipse(dot, fill=color)
        if state == "busy":
            PULSES.append((dot, color))
        d.text((rx + 16, ry), str(a.get("kind", "agent"))[:12].capitalize(), font=F_SMALL, fill=TXT)
        d.text((x + w - 12 - d.textlength(state, font=F_SMALL), ry), state, font=F_SMALL, fill=color)
        ry += 21


def limit_color(used):
    return OK if used < 70 else WARN if used < 90 else BAD


def w_limit(d, box, st):
    """The fullest usage limit across the PC's agents, with a bar."""
    info = agents_info(st)
    if not info or info["stale"]:
        return value(d, box, "Limit", "–", SEC, "PC offline")
    lim = info["limit"]
    try:
        used = max(0, min(100, int(float(lim["used"]))))
    except (TypeError, ValueError, KeyError):
        return value(d, box, "Limit", "none", SEC)
    value(d, box, "Limit", f"{used} %", limit_color(used), f"{str(lim.get('kind', '')).capitalize()} {lim.get('label', '')}".strip())
    x, y, w, h = box
    if h >= 62:   # the bar sits under the `// LIMIT` label
        d.rectangle((x + 12, y + 24, x + w - 12, y + 26), fill=LINE)
        d.rectangle((x + 12, y + 24, x + 12 + (w - 24) * used / 100, y + 26), fill=limit_color(used))


def w_tokens(d, box, st):
    info = agents_info(st)
    if not info or info["stale"]:
        return value(d, box, "Tokens today", "–", SEC, "PC offline")
    value(d, box, "Tokens today", compact(info["tokens"]), TXT, "all agents")


# id -> (name in the editor, draw function, detail page on tap)
WIDGETS = {
    "header": ("Header", w_header, None),
    "clock": ("Clock", w_clock, None),
    "people": ("Who is home", w_people, "home"),
    "door": ("Door", w_door, "door"),
    "temp": ("Pi temperature", w_temp, "pi"),
    "fan": ("Fan", w_fan, "pi"),
    "cpu": ("CPU", w_percent("CPU", "sensor.pi_cpu_load"), "pi"),
    "memory": ("Memory", w_percent("Memory", "sensor.pi_memory_used"), "pi"),
    "disk": ("Disk", w_percent("Disk", "sensor.pi_disk_used"), "pi"),
    "internet": ("Internet speed", w_internet, "net"),
    "ping": ("Ping", w_ping, "net"),
    "devices": ("Devices online", w_devices, "net"),
    "updates": ("Updates", w_updates, "pi"),
    "agents": ("Agents", w_agents, "agents"),
    "limit": ("Limit", w_limit, "agents"),
    "tokens": ("Tokens today", w_tokens, "agents"),
}


def draw_main(st):
    img, d = new_frame()
    for wid, x, y, w, h in LAYOUT:
        try:
            WIDGETS[wid][1](d, (x, y, w, h), st)
        except Exception as e:  # one broken widget must not blank the screen
            if STRICT:
                raise
            print(f"widget {wid}: {e}")
    return img


def detail_rows(page, st):
    """(label, value, color) rows for a detail page."""
    rows = []
    if page == "home":
        for p in person_list(st):
            home = p["state"] == "home"
            rows.append((p["attributes"].get("friendly_name", p["entity_id"]),
                         f"{'home' if home else 'away'} {since(p.get('last_changed', ''))}".strip(), OK if home else SEC))
        rows.append(("Devices online", val(st, "sensor.router_devices"), TXT))
    elif page == "door":
        lock = next((s for e, s in st.items() if e.startswith("lock.")), None)
        if lock:
            state = lock["state"]
            rows.append(("Lock", state, OK if state == "locked" else WARN if state in ("unlocked", "open") else SEC))
            rows.append(("Changed", f"{ago(lock.get('last_changed', ''))} ago", SEC))
        door = val(st, "binary_sensor.front_door")
        rows.append(("Door", {"on": "open", "off": "closed"}.get(door, "unknown"), WARN if door == "on" else OK if door == "off" else SEC))
        bat = val(st, "sensor.front_door_battery")
        low = val(st, "binary_sensor.front_door_battery_critical") == "on"
        rows.append(("Battery", f"{bat} %" if bat != "–" else "–", BAD if low else TXT))
        rows.append(("Last action", val(st, "sensor.front_door_last_action"), TXT))
    elif page == "pi":
        rows.append(("CPU temperature", f"{num(val(st, 'sensor.pi_cpu_temperature'), '{:.1f}')} °C", TXT))
        rows.append(("Fan", f"{val(st, 'sensor.pi_fan_speed', '0')} rpm · level {val(st, 'sensor.pi_fan', '0')}/4 · {val(st, 'input_select.pi_fan_mode', '')}", TXT))
        rows.append(("CPU", f"{num(val(st, 'sensor.pi_cpu_load'))} %", TXT))
        rows.append(("Memory", f"{num(val(st, 'sensor.pi_memory_used'))} %", TXT))
        rows.append(("Disk", f"{num(val(st, 'sensor.pi_disk_used'))} %", TXT))
        rows.append(("Up for", ago(st.get("sensor.pi_last_boot", {}).get("state", "")) or "–", TXT))
        pending = pending_updates(st)
        rows.append(("Updates", ", ".join(pending) if pending else "none", WARN if pending else OK))
    elif page == "net":
        online = val(st, "binary_sensor.1_1_1_1")
        rows.append(("Internet", "online" if online == "on" else "offline" if online == "off" else "–", OK if online == "on" else BAD if online == "off" else SEC))
        rows.append(("Download", f"{num(val(st, 'sensor.speedtest_download'), '{:.1f}')} Mbit/s", TXT))
        rows.append(("Upload", f"{num(val(st, 'sensor.speedtest_upload'), '{:.1f}')} Mbit/s", TXT))
        rows.append(("Ping", ping_text(st), TXT))
        test = st.get("sensor.speedtest_download", {}).get("last_updated", "")
        rows.append(("Last test", f"{ago(test)} ago" if test else "–", SEC))
        rows.append(("Devices online", val(st, "sensor.router_devices"), TXT))
    elif page == "agents":
        info = agents_info(st)
        if not info or info["stale"]:
            rows.append(("PC", f"offline · {offline_line(info)}", SEC))
        else:
            for a in info["agents"] or [{"kind": "No agents", "state": ""}]:
                state = str(a.get("state", ""))
                rows.append((str(a.get("kind", "agent")).capitalize(), state, state_color(state)))
            lim = info["limit"]
            if lim:
                used = int(float(lim.get("used", 0) or 0))
                rows.append(("Limit", f"{str(lim.get('kind', '')).capitalize()} {lim.get('label', '')} · {used} %", limit_color(used)))
            rows.append(("Tokens today", compact(info["tokens"]), TXT))
            rows.append(("Updated", f"{info['seen'].astimezone():%H:%M:%S}" if info["seen"] else "–", SEC))
    return rows


TITLES = {"home": "Home", "door": "Door", "pi": "Raspberry Pi", "net": "Internet", "agents": "Agents"}


def draw_detail(page, st):
    img, d = new_frame()
    w_header(d, (12, 8, W - 24, 32), st, TITLES[page])
    card(d, (12, 48, W - 24, H - 60), "Details")
    y = 82
    for label, val_, color in detail_rows(page, st):
        if y > H - 40:
            break
        d.text((26, y), label, font=F_SMALL, fill=SEC)
        text = str(val_)
        while text and d.textlength(text, font=F_MED) > W - 52:  # long values: shorten to fit
            text = text[:-2]
        if PORTRAIT or d.textlength(label, font=F_SMALL) + d.textlength(text, font=F_MED) > W - 70:
            d.text((26, y + 17), text if text == str(val_) else text + "…", font=F_MED, fill=color)
            y += 44
        else:
            d.text((W - 26 - d.textlength(text, font=F_MED), y - 2), text, font=F_MED, fill=color)
            y += 28
    return img


def draw_error(error):
    img, d = new_frame()
    w_header(d, (12, 8, W - 24, 32), {})
    d.text((20, H // 2 - 20), "Can't reach Home Assistant", font=F_MED, fill=WARN)
    d.text((20, H // 2 + 10), str(error)[:44], font=F_SMALL, fill=SEC)
    return img


def draw_message(title, line1, line2=""):
    img, d = new_frame()
    w_header(d, (12, 8, W - 24, 32), {}, title)
    d.text(((W - d.textlength(line1, font=F_MED)) / 2, H // 2 - 22), line1, font=F_MED, fill=WARN)
    d.text(((W - d.textlength(line2, font=F_SMALL)) / 2, H // 2 + 8), line2, font=F_SMALL, fill=SEC)
    return img


def draw_night():
    """Night: only a dim clock on black (the backlight can't be switched off on this board)."""
    global RING, PULSES, SECS
    img, d = new_frame()
    d.rectangle((0, 0, W, H), fill=(0, 0, 0))
    RING, PULSES, SECS = None, [], None
    now = datetime.now()
    t, date = now.strftime("%H:%M"), now.strftime("%a %d %b")
    f = fit(d, t, W - 40, 96)
    d.text(((W - d.textlength(t, font=f)) / 2, H / 2 - f.size * 0.75), t, font=f, fill=(58, 60, 74))
    d.text(((W - d.textlength(date, font=F_SMALL)) / 2, H / 2 + f.size * 0.45), date, font=F_SMALL, fill=(36, 38, 48))
    return img


def draw_target(i, total, point, done=False):
    img, d = new_frame()
    w_header(d, (12, 8, W - 24, 32), {}, "Touch setup")
    msg = "Got it, lift your finger" if done else f"Tap the dot ({i + 1} of {total})"
    d.text(((W - d.textlength(msg, font=F_MED)) / 2, H // 2 - 10), msg, font=F_MED, fill=TXT)
    x, y = point
    color = OK if done else ACCENT
    d.ellipse((x - 12, y - 12, x + 12, y + 12), outline=color, width=3)
    d.ellipse((x - 4, y - 4, x + 4, y + 4), fill=color)
    return img


# ---- panel -----------------------------------------------------------------------------------
def rgb565(img):
    """RGB -> 16-bit little-endian RGB565 bytes (Pillow has no packer for it any more)."""
    r, g, b = img.convert("RGB").split()
    hi = ImageChops.add(r.point(lambda v: v & 0xF8), g.point(lambda v: v >> 5))
    lo = ImageChops.add(g.point(lambda v: (v & 0x1C) << 3), b.point(lambda v: v >> 3))
    return Image.merge("LA", (lo, hi)).tobytes()


FB_FD, SHOWN = None, None     # the panel, and the picture that is on it now


def blit(img, box):
    """Write one picture rectangle to the panel: rotated, packed, row by row with pwrite, so only
    those rows travel over SPI (the DRM fbdev flushes just the pages that were written)."""
    if FB_FD is None:
        return
    part = img.crop(box)
    part = part.rotate(ANGLE, expand=True) if ANGLE else part
    corners = [img_to_fb(box[0], box[1]), img_to_fb(box[2] - 1, box[3] - 1)]
    X0, Y0 = min(c[0] for c in corners), min(c[1] for c in corners)
    data, row = rgb565(part), part.width * 2
    if X0 == 0 and part.width == FB_W:      # whole rows: one write
        os.pwrite(FB_FD, data, Y0 * FB_W * 2)
        return
    for r in range(part.height):
        os.pwrite(FB_FD, data[r * row:(r + 1) * row], ((Y0 + r) * FB_W + X0) * 2)


def clip(box):
    x0, y0, x1, y1 = (int(v) for v in box)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
    return (x0, y0, x1, y1) if x1 > x0 and y1 > y0 else None


def present(frame, boxes=None, force=False):
    """Put a frame on the panel, writing only what differs from what is there (inside `boxes`, if given)."""
    global SHOWN
    if force or SHOWN is None or SHOWN.size != frame.size:
        blit(frame, (0, 0, W, H))
    else:
        for b in [(0, 0, W, H)] if boxes is None else boxes:
            b = clip(b)
            if not b:
                continue
            bb = ImageChops.difference(frame.crop(b), SHOWN.crop(b)).getbbox()
            if bb:
                blit(frame, (b[0] + bb[0], b[1] + bb[1], b[0] + bb[2], b[1] + bb[3]))
    SHOWN = frame


show = present


def animate(base, now, ha_ok, fetched):
    """The moving parts on top of a finished frame -> (frame, the boxes that can change)."""
    f = base.copy()
    d = ImageDraw.Draw(f)
    boxes = []
    if RING:
        cx, cy, r = RING
        bb = (cx - r, cy - r, cx + r, cy + r)
        if not ha_ok:
            d.ellipse(bb, outline=BAD, width=2)           # red and still: no data from Home Assistant
        else:
            p = min(1.0, max(0.0, (now - fetched) / max(1, INTERVAL)))
            if p > 0.01:
                d.arc(bb, -90, -90 + 360 * p, fill=ACCENT, width=2)
        boxes.append((bb[0] - 2, bb[1] - 2, bb[2] + 3, bb[3] + 3))
    if PULSES and int(now * 4) % 2:                       # busy dots blink at 2 Hz
        for dot, color in PULSES:
            d.ellipse(dot, fill=mix(TILE, color, 0.35))
    boxes += [(dot[0] - 1, dot[1] - 1, dot[2] + 2, dot[3] + 2) for dot, _ in PULSES]
    if SECS:
        x, y, w, h = SECS
        t = datetime.now()
        d.line((x + 12, y + h - 5, x + 12 + (w - 24) * (t.second + t.microsecond / 1e6) / 60, y + h - 5), fill=ACCENT, width=2)
        boxes.append((x + 10, y + h - 7, x + w - 10, y + h - 2))
    return f, boxes


def animated():
    return bool(RING or PULSES or SECS)


def wipe(new):
    """Page change: the new page scans in from the top in four bands behind a bright line (~200 ms)."""
    old = SHOWN
    if old is None or old.size != new.size:
        return present(new)
    for i in (1, 2, 3):
        y = H * i // 4
        f = old.copy()
        f.paste(new.crop((0, 0, W, y)), (0, 0))
        ImageDraw.Draw(f).line((0, y, W, y), fill=ACCENT, width=2)
        present(f)
        time.sleep(0.05)
    present(new)


def boot(ha_ok, pc_ok, delay=1.0):
    """Start-up: the grid, AGENTMAINY types on, then the real link checks (~1.5 s)."""
    img, d = new_frame()
    present(img)
    time.sleep(0.2 * delay)
    word = "AGENTMAINY"
    f = font(44 if W >= 400 else 36, "display")
    tw = d.textlength(word, font=f)
    x0, y0 = (W - tw) / 2, H / 2 - 56
    for n in range(1, len(word) + 1):
        img, d = new_frame()
        d.text((x0, y0), word[:n], font=f, fill=ACCENT)
        present(img)
        time.sleep(0.05 * delay)
    lines = [("// LINK HA", "OK" if ha_ok else "FAIL", OK if ha_ok else BAD),
             ("// LINK PC", "OK" if pc_ok else "WAIT", OK if pc_ok else WARN)]
    lf = font(13, "mono")
    for i in range(len(lines) + 1):
        img, d = new_frame()
        big(d, (x0, y0), word, f, ACCENT)
        for j, (label, state, color) in enumerate(lines[:i]):
            yy = y0 + 72 + j * 24
            d.text((x0, yy), label + " " + "." * 8, font=lf, fill=SEC)
            d.text((x0 + tw - d.textlength(state, font=lf), yy), state, font=lf, fill=color)
        present(img)
        time.sleep(0.3 * delay)
    return img


def save_png(img, path=f"{SHARE}/last.png"):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        img.save(path + ".tmp.png")
        os.replace(path + ".tmp.png", path)
    except OSError as e:
        print("last.png:", e)


# ---- touch -----------------------------------------------------------------------------------
EV_SYN, EV_KEY, EV_ABS, BTN_TOUCH, ABS_X, ABS_Y = 0, 1, 3, 330, 0, 1
EVENT = struct.Struct("llHHi")


def open_touch():
    for path in sorted(glob.glob("/sys/class/input/event*/device/name")):
        try:
            if "ADS7846" in open(path).read():
                return open("/dev/input/" + path.split("/")[4], "rb", buffering=0)
        except OSError as e:
            print("touch:", e)
    print("touch: no ADS7846 touchscreen found, display only")
    return None


class Touch:
    """Turns raw events into taps: the middle of the samples between touch down and up."""

    def __init__(self, fd):
        self.fd, self.down, self.x, self.y, self.samples = fd, False, None, None, []

    def poll(self, timeout):
        """Wait up to `timeout` s; return a raw (x, y) tap or None."""
        if not self.fd:
            time.sleep(timeout)
            return None
        if not select.select([self.fd], [], [], timeout)[0]:
            return None
        tap = None
        data = os.read(self.fd.fileno(), EVENT.size * 64)
        for i in range(0, len(data) - EVENT.size + 1, EVENT.size):
            _, _, typ, code, value_ = EVENT.unpack_from(data, i)
            if typ == EV_ABS and code == ABS_X:
                self.x = value_
            elif typ == EV_ABS and code == ABS_Y:
                self.y = value_
            elif typ == EV_KEY and code == BTN_TOUCH:
                if value_:
                    self.down, self.samples = True, []
                else:
                    self.down = False
                    if len(self.samples) >= 3:   # a bounce has one or two
                        xs, ys = sorted(s[0] for s in self.samples), sorted(s[1] for s in self.samples)
                        tap = (xs[len(xs) // 2], ys[len(ys) // 2])
            elif typ == EV_SYN and self.down and self.x is not None and self.y is not None:
                self.samples.append((self.x, self.y))
        return tap


def settle(touch, quiet=0.6):
    """Wait until no touch event has come for `quiet` s, dropping everything that arrives."""
    last = time.time()
    while time.time() - last < quiet:
        if touch.fd and select.select([touch.fd], [], [], 0.05)[0]:
            os.read(touch.fd.fileno(), EVENT.size * 64)
            last = time.time()
    touch.down, touch.samples = False, []


def far_apart(raw, minimum=300):
    """The three calibration taps must be clearly apart (raw units, 0..4095)."""
    return all(abs(a[0] - b[0]) + abs(a[1] - b[1]) >= minimum for i, a in enumerate(raw) for b in raw[i + 1:])


def calibrate(touch):
    pts = [(30, 30), (W - 31, 30), (30, H - 31)]
    raw = []
    for i, p in enumerate(pts):
        show(draw_target(i, len(pts), p))
        settle(touch)              # nothing left over from the previous tap
        tap = None
        while tap is None:
            tap = touch.poll(1.0)
        print(f"calibration tap {i + 1}: raw {tap}")
        raw.append(tap)
        show(draw_target(i, len(pts), p, done=True))
        settle(touch)              # the finger is lifted and the panel has stopped bouncing
    cal = fit_affine(raw, [img_to_fb(*p) for p in pts]) if far_apart(raw) else None
    if cal is None:
        print("calibration: taps too close together or in a line, again")
        show(draw_message("Touch setup", "Those taps were too close together.", "Again: tap each dot once."))
        time.sleep(2.5)
        return calibrate(touch)
    json.dump({"affine": cal}, open(CAL_FILE, "w"))
    print("calibration saved:", [round(c, 4) for c in cal])
    clear_calibrate_option()
    return cal


def to_img(cal, tap):
    a, b, c, d, e, f = cal
    X, Y = a * tap[0] + b * tap[1] + c, d * tap[0] + e * tap[1] + f
    return fb_to_img(X, Y)


def hit(x, y):
    """The detail page of the top-most widget under (x, y), or None."""
    for wid, wx, wy, ww, wh in reversed(LAYOUT):
        if wx <= x <= wx + ww and wy <= y <= wy + wh:
            return WIDGETS[wid][2]
    return None


# ---- main loop -------------------------------------------------------------------------------
def main():
    global FB_FD
    apply_options(json.load(open("/data/options.json")))
    print(f"Mini AgentMainy {datetime.now():%H:%M:%S}: {'portrait' if PORTRAIT else 'landscape'}{' flipped' if FLIP else ''}, "
          f"{len(LAYOUT)} widgets, data every {INTERVAL} s, back after {BACK_AFTER:g} s, token {'present' if TOKEN else 'MISSING'}")
    FB_FD = os.open("/dev/fb0", os.O_RDWR)
    st, error = {}, None
    try:
        st = states()
    except Exception as e:
        error = e
    info = agents_info(st)
    set_accent(info and info["accent"])
    if not is_night(datetime.now()):
        boot(error is None, bool(info and not info["stale"]))
    fd = open_touch()
    touch = Touch(fd)
    cal = None
    if fd:
        try:
            cal = None if OPTS.get("calibrate") else json.load(open(CAL_FILE))["affine"]
        except (OSError, ValueError, KeyError):
            cal = None
        if cal is None:
            cal = calibrate(touch)
    page, fetched, checked, last_touch, dirty = "main", time.time(), time.time(), time.time(), True
    first, base, on_screen, wake_until, last_anim, last_full, saved = True, None, "boot", 0.0, 0.0, time.time(), None
    while True:
        now = time.time()
        if now - checked >= 3:  # settings changed in AgentMainy? apply them live
            checked = now
            opts = fresh_options()
            if opts and opts != OPTS:
                apply_options(opts)
                print(f"{datetime.now():%H:%M:%S} new settings: {'portrait' if PORTRAIT else 'landscape'}, {len(LAYOUT)} widgets")
                if fd and OPTS.get("calibrate"):
                    cal = calibrate(touch)
                dirty = True
        if now - fetched >= INTERVAL:
            try:
                st, error = states(), None
                info = agents_info(st)
                set_accent(info and info["accent"])
            except Exception as e:  # keep running, show what's wrong
                error = e
                print(f"{datetime.now():%H:%M:%S} error:", e)
            fetched, dirty = now, True
        night = is_night(datetime.now()) and now > wake_until
        if page != "main" and BACK_AFTER and now - last_touch >= BACK_AFTER:
            page, dirty = "main", True
        if dirty:
            try:
                base = (draw_night() if night else draw_error(error) if error and not st
                        else draw_main(st) if page == "main" else draw_detail(page, st))
                frame = animate(base, now, error is None, fetched)[0] if animated() else base
                screen = "night" if night else page
                (wipe if screen != on_screen and not night else present)(frame)
                on_screen, dirty, last_anim = screen, False, now
                if first:
                    print(f"{datetime.now():%H:%M:%S} first frame drawn")
                    first = False
            except Exception as e:
                print("draw error:", e)
        elif base is not None and animated() and now - last_anim >= 0.125:   # <= 8 fps, only the moving bits
            frame, boxes = animate(base, now, error is None, fetched)
            present(frame, boxes)
            last_anim = now
        if now - last_full >= 60 and SHOWN is not None:   # the console may have printed over it; and the snapshot
            last_full = now
            present(SHOWN, force=True)
            if SHOWN is not saved:
                save_png(SHOWN)
                saved = SHOWN
        tap = touch.poll(0.125 if animated() else 0.25 if page != "main" else 1.0)
        if tap and time.time() - last_touch < 0.4:
            tap = None
        if tap and cal:
            last_touch = time.time()
            if night:                      # a tap wakes the screen for 30 s
                wake_until, page, dirty = last_touch + 30, "main", True
                continue
            x, y = to_img(cal, tap)
            page = (hit(x, y) or "main") if page == "main" else "main"
            dirty = True


def selftest(out):
    """Render every page from made-up data to PNGs in `out` (no panel, no Home Assistant)."""
    global STRICT, FB_FD, SHOWN
    STRICT = True
    os.makedirs(out, exist_ok=True)
    now = datetime.now(timezone.utc)
    ago_ = lambda s: (now - timedelta(seconds=s)).isoformat()
    ent = lambda eid, state, **attrs: (eid, {"entity_id": eid, "state": str(state), "attributes": attrs,
                                             "last_changed": ago_(3600), "last_updated": ago_(600)})
    agents = ent("sensor.agentmainy_agents", 3, v=1, updated=ago_(20), tokens_today=1234567, accent="#7c6cff",
                 agents=[{"kind": "claude", "state": "busy"}, {"kind": "codex", "state": "waiting"}, {"kind": "gemini", "state": "idle"}],
                 limit={"kind": "claude", "label": "5-hour", "used": 73})
    st = dict([ent("person.ada", "home", friendly_name="Ada"), ent("person.bo", "not_home", friendly_name="Bo"),
               ent("lock.front_door", "locked"), ent("binary_sensor.front_door", "off"), ent("sensor.pi_cpu_temperature", 51.3),
               ent("sensor.pi_fan_speed", 2900), ent("input_select.pi_fan_mode", "Auto"), ent("sensor.pi_cpu_load", 12),
               ent("sensor.pi_memory_used", 41), ent("sensor.pi_disk_used", 23), ent("sensor.speedtest_download", 312.4),
               ent("sensor.speedtest_upload", 48.2), ent("sensor.speedtest_ping", 9), ent("binary_sensor.1_1_1_1", "on"),
               ent("sensor.router_devices", 14), ent("input_boolean.wecker_aktiv", "on"), ent("input_datetime.wecker", "06:30:00"),
               agents])
    stale = dict(st, **dict([ent("sensor.agentmainy_agents", 3, updated=ago_(600), agents=[], limit=None)]))
    test_layout = json.dumps({
        "landscape": [["header", 12, 8, 456, 32], ["agents", 12, 48, 224, 128], ["clock", 244, 48, 224, 128],
                      ["limit", 12, 184, 148, 90], ["tokens", 168, 184, 148, 90], ["door", 324, 184, 144, 90],
                      ["people", 12, 282, 456, 30]],
        "portrait": [["header", 12, 8, 296, 32], ["agents", 12, 48, 296, 140], ["limit", 12, 196, 144, 84],
                     ["tokens", 164, 196, 144, 84], ["clock", 12, 288, 296, 100], ["temp", 12, 396, 144, 74],
                     ["door", 164, 396, 144, 74]]})
    files = []

    def save(img, name):
        assert img.size == (W, H), (name, img.size)
        assert ImageChops.difference(img, Image.new("RGB", img.size, BG)).getbbox(), f"{name} is blank"
        img.save(f"{out}/{name}.png")
        files.append(name)

    for o in ("landscape", "portrait"):
        for layout, tag in (("", "default"), (test_layout, "agents")):
            apply_options({"orientation": o, "layout": layout})
            set_accent(agents_info(st)["accent"] if tag == "agents" else None)
            frame, boxes = animate(draw_main(st), time.time(), True, time.time() - 2)
            assert boxes, "the main page animates (ring)"
            save(frame, f"{o}-{tag}")
        save(draw_main(stale), f"{o}-pc-offline")
        for page in TITLES:
            save(draw_detail(page, st), f"{o}-detail-{page}")
        save(draw_night(), f"{o}-night")
        save(draw_error("connection refused"), f"{o}-error")
        save(boot(True, False, delay=0), f"{o}-boot")
    if hasattr(os, "pwrite"):   # the partial panel writes, against a file the panel's size (Linux only)
        raw = f"{out}/fb.raw"
        packed = lambda img: rgb565(img.rotate(ANGLE, expand=True) if ANGLE else img)
        for o, flip in (("landscape", False), ("landscape", True), ("portrait", False), ("portrait", True)):
            apply_options({"orientation": o, "flip": flip, "layout": test_layout})
            open(raw, "wb").write(bytes(FB_W * FB_H * 2))
            FB_FD, SHOWN = os.open(raw, os.O_RDWR), None
            a = draw_main(st)
            present(a)
            b, boxes = animate(a, time.time(), True, time.time() - 3)
            present(b, boxes)
            assert open(raw, "rb").read() == packed(b), f"animation bytes {o} flip={flip}"
            c = draw_detail("agents", st)
            wipe(c)
            assert open(raw, "rb").read() == packed(c), f"page bytes {o} flip={flip}"
            os.close(FB_FD)
            FB_FD, SHOWN = None, None
        os.remove(raw)
        files.append("panel writes checked")
    assert ping_text({"sensor.speedtest_ping": {"state": "1800000"}}) == "–" and ping_text({"sensor.speedtest_ping": {"state": "9.4"}}) == "9 ms"
    assert minutes("23:00") == 1380 and minutes("x") is None and compact(1234567) == "1.2M" and compact(241811) == "242k"
    OPTS.update(night_start="23:00", night_end="07:00")
    assert is_night(datetime(2026, 1, 1, 23, 30)) and is_night(datetime(2026, 1, 1, 6, 59)) and not is_night(datetime(2026, 1, 1, 12, 0))
    set_accent("#zzz")
    assert ACCENT == DEFAULT_ACCENT
    print(f"selftest ok: {len(files)} frames in {out}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--selftest"]:
        selftest(sys.argv[2] if len(sys.argv) > 2 else f"{SHARE}/selftest")
    else:
        main()
