"""
KSS Ultimate Strategy - local data server (v1.1).

* Serves the web app (folder `web/`) so it runs in a browser, as an installed app on Windows,
  and on a phone on the same Wi-Fi.
* Feeds LIVE ticks and candles from MetaTrader 5 (Exness) when the MT5 terminal is running on this Windows PC.
* Checks whether MT5 (and the MetaTrader5 Python package) look out of date.
* Keeps your devices in sync: shared alert history, one alert for every device, shared watch list (PC + phone).
* Receives TradingView alert webhooks, and can relay app alerts to Telegram (so your phone buzzes even when the app is closed).
* Falls back to Yahoo Finance candles, or to SIMULATED demo data if you choose that.
* READ-ONLY: it never places orders and never exposes your account details.

Run:  python server.py          (standard library only; MetaTrader5 package is optional)
"""
import json
import os
import random
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.2.0"
TFS = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"]
TF_SECONDS = {"M1": 60, "M5": 300, "M15": 900, "M30": 1800, "H1": 3600, "H4": 14400, "D1": 86400, "W1": 604800}


def app_dir():
    """Folder that holds web/ (works for python server.py and for the PyInstaller .exe)."""
    if getattr(sys, "frozen", False):
        return getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


def config_dir():
    """Folder for config.json and sync.json. Next to the program when that folder is writable,
    otherwise a per-user folder (for example after a system-wide install on Linux)."""
    if getattr(sys, "frozen", False):
        here = os.path.dirname(sys.executable)
        if os.access(here, os.W_OK):
            return here
        base = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), ".config")
        user = os.path.join(base, "kss-ultimate")
        try:
            os.makedirs(user, exist_ok=True)
            return user
        except Exception:
            return here
    return os.path.dirname(os.path.abspath(__file__))


DEFAULTS = {
    "host": "0.0.0.0",             # 0.0.0.0 = reachable from your phone on the same Wi-Fi; 127.0.0.1 = this PC only
    "port": 8000,
    "data_source": "auto",         # auto = MT5 then Yahoo | mt5 | yahoo | demo
    "access_key": "",              # optional: if set, /api needs ?key=... or header X-KSS-Key. REQUIRED for the TradingView webhook.
    "symbol_suffix": "",           # Exness suffix, e.g. "m" for EURUSDm. Leave blank to auto-detect.
    "server_utc_offset_hours": 0,  # shift MT5 times to UTC if your terminal times look off
    "mt5_max_build_age_days": 180, # flag MT5 as "update recommended" when its build is older than this
    "mt5": {"path": "", "login": 0, "password": "", "server": ""},  # blank = use the running, logged-in terminal
    "telegram": {"bot_token": "", "chat_id": ""},                   # optional phone notifications
}


def load_config():
    cfg = json.loads(json.dumps(DEFAULTS))
    path = os.path.join(config_dir(), "config.json")
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as fh:
                user = json.load(fh)
            for k, v in user.items():
                if k in ("mt5", "telegram") and isinstance(v, dict):
                    cfg[k].update(v)
                else:
                    cfg[k] = v
        except Exception as exc:  # bad JSON should not stop the app
            print("WARNING: could not read config.json:", exc)
    return cfg


CFG = load_config()
SYMBOLS = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "EURJPY", "GBPJPY", "XAUUSD", "BTCUSD"]
YAHOO = {"XAUUSD": "XAUUSD=X", "BTCUSD": "BTC-USD"}


def yahoo_symbol(sym):
    return YAHOO.get(sym, sym + "=X")


# --------------------------------------------------------------------------- MT5

_mt5 = None
_mt5_lock = threading.Lock()        # protects connect/initialise
_mt5_call = threading.Lock()        # the MT5 API is not documented as thread-safe: one call at a time
_mt5_state = {"available": False, "connected": False, "error": "", "server": "", "tried": 0.0}
_sym_cache = {}


def utc_offset():
    return int(float(CFG.get("server_utc_offset_hours", 0)) * 3600)


def mt5_connect():
    """Connect to the MT5 terminal (Windows only). Retries at most every 10 seconds."""
    global _mt5
    with _mt5_lock:
        if _mt5_state["connected"]:
            return True
        if time.time() - _mt5_state["tried"] < 10:
            return False
        _mt5_state["tried"] = time.time()
        try:
            import MetaTrader5 as mt5  # type: ignore
        except Exception as exc:
            _mt5_state.update(available=False, connected=False, error="MetaTrader5 package not available: %s" % exc)
            return False
        _mt5_state["available"] = True
        c = CFG["mt5"]
        kwargs = {}
        if c.get("path"):
            kwargs["path"] = c["path"]
        if c.get("login"):
            kwargs.update(login=int(c["login"]), password=c.get("password", ""), server=c.get("server", ""))
        try:
            ok = mt5.initialize(**kwargs)
        except Exception as exc:
            _mt5_state.update(connected=False, error="initialize failed: %s" % exc)
            return False
        if not ok:
            _mt5_state.update(connected=False, error="MT5 initialize failed: %s. Open MetaTrader 5 and log in to Exness first." % (mt5.last_error(),))
            return False
        info = mt5.account_info()
        _mt5_state.update(connected=True, error="", server=getattr(info, "server", "") if info else "")
        _mt5 = mt5
        return True


def mt5_resolve_symbol(base):
    """Find the broker's name for a symbol (Exness adds suffixes such as m, z, r)."""
    if base in _sym_cache:
        return _sym_cache[base]
    mt5 = _mt5
    suffix = CFG.get("symbol_suffix", "")
    for name in [base + suffix, base] + [base + s for s in ("m", "z", "r", "c", "pro")]:
        if mt5.symbol_info(name) is not None:
            _sym_cache[base] = name
            return name
    names = [s.name for s in (mt5.symbols_get() or []) if s.name.upper().startswith(base)]
    if names:
        names.sort(key=len)
        _sym_cache[base] = names[0]
        return names[0]
    return None


def mt5_candles(sym, tf, n):
    if not mt5_connect():
        raise RuntimeError(_mt5_state["error"] or "MT5 not connected")
    mt5 = _mt5
    with _mt5_call:
        name = mt5_resolve_symbol(sym)
        if not name:
            raise RuntimeError("Symbol %s not found in your MT5 Market Watch" % sym)
        mt5.symbol_select(name, True)
        rates = mt5.copy_rates_from_pos(name, getattr(mt5, "TIMEFRAME_" + tf), 0, n)
        if rates is None or len(rates) == 0:
            raise RuntimeError("MT5 returned no candles for %s %s: %s" % (name, tf, mt5.last_error()))
    off = utc_offset()
    return [[int(r["time"]) - off, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), float(r["tick_volume"])] for r in rates]


def mt5_tick(sym):
    if not _mt5_state["connected"]:
        return None
    mt5 = _mt5
    with _mt5_call:
        name = mt5_resolve_symbol(sym)
        if not name:
            return None
        t = mt5.symbol_info_tick(name)
    if t is None:
        return None
    return {"bid": float(t.bid), "ask": float(t.ask), "t": int(t.time) - utc_offset(), "msc": int(getattr(t, "time_msc", 0))}


# --------------------------------------------------------------------------- MT5 / package update check

_health_cache = {"t": 0.0, "data": None}
_pypi_cache = {"t": 0.0, "latest": ""}


def _ver_tuple(v):
    out = []
    for part in str(v).split("."):
        digits = "".join(ch for ch in part if ch.isdigit())
        out.append(int(digits) if digits else 0)
    return tuple(out)


def pypi_latest():
    if time.time() - _pypi_cache["t"] < 6 * 3600 and _pypi_cache["latest"]:
        return _pypi_cache["latest"]
    try:
        req = urllib.request.Request("https://pypi.org/pypi/MetaTrader5/json", headers={"User-Agent": "KSS-Ultimate"})
        with urllib.request.urlopen(req, timeout=6) as resp:
            _pypi_cache["latest"] = json.loads(resp.read().decode("utf-8"))["info"]["version"]
        _pypi_cache["t"] = time.time()
    except Exception:
        pass
    return _pypi_cache["latest"]


def mt5_health():
    """Is MetaTrader 5 connected, and does it look out of date? MetaQuotes publishes no official 'latest build' feed,
    so the terminal check is based on the age of the installed build; the Python package is compared with PyPI."""
    if time.time() - _health_cache["t"] < 60 and _health_cache["data"]:
        return _health_cache["data"]
    out = {"checked": int(time.time()), "available": False, "connected": False, "verdict": "UNAVAILABLE", "notes": [],
           "build": None, "build_date": "", "build_age_days": None, "max_age_days": CFG.get("mt5_max_build_age_days", 180),
           "ping_ms": None, "trade_allowed": None, "terminal_connected": None, "package": "", "package_latest": ""}
    try:
        import importlib.metadata as md
        out["package"] = md.version("MetaTrader5")
    except Exception:
        out["package"] = ""
    ok = mt5_connect()
    out["available"] = _mt5_state["available"]
    out["connected"] = ok
    if not ok:
        out["verdict"] = "NOT CONNECTED" if _mt5_state["available"] else "UNAVAILABLE"
        out["notes"].append(_mt5_state["error"] or "MT5 is not connected.")
    else:
        mt5 = _mt5
        with _mt5_call:
            ver = mt5.version()
            ti = mt5.terminal_info()
        try:
            out["build"] = int(ver[1])
            out["build_date"] = str(ver[2])
            d = datetime.strptime(str(ver[2]).strip(), "%d %b %Y").replace(tzinfo=timezone.utc)
            out["build_age_days"] = (datetime.now(timezone.utc) - d).days
        except Exception:
            pass
        if ti is not None:
            out["ping_ms"] = round(getattr(ti, "ping_last", 0) / 1000.0, 1)
            out["trade_allowed"] = bool(getattr(ti, "trade_allowed", False))
            out["terminal_connected"] = bool(getattr(ti, "connected", False))
        out["verdict"] = "OK"
        if out["terminal_connected"] is False:
            out["verdict"] = "NOT CONNECTED"
            out["notes"].append("MT5 is open but not connected to the Exness server. Check your internet and login.")
        if out["build_age_days"] is not None and out["build_age_days"] > int(out["max_age_days"]):
            out["verdict"] = "UPDATE RECOMMENDED"
            out["notes"].append("This MT5 build is %d days old. In MT5 open Help > About, or restart MT5 to let it update. "
                                "MetaQuotes raises the minimum supported build from time to time." % out["build_age_days"])
    latest = pypi_latest()
    out["package_latest"] = latest
    if out["package"] and latest and _ver_tuple(latest) > _ver_tuple(out["package"]):
        out["notes"].append("A newer MetaTrader5 Python package exists (%s, you have %s). Run: pip install --upgrade MetaTrader5" % (latest, out["package"]))
        if out["verdict"] == "OK":
            out["verdict"] = "PACKAGE UPDATE"
    _health_cache.update(t=time.time(), data=out)
    return out


# --------------------------------------------------------------------------- Yahoo (no key needed)

YF_MAP = {"M1": ("1m", "5d"), "M5": ("5m", "30d"), "M15": ("15m", "30d"), "M30": ("30m", "30d"),
          "H1": ("60m", "180d"), "H4": ("60m", "180d"), "D1": ("1d", "5y"), "W1": ("1wk", "10y")}


def yahoo_candles(sym, tf, n):
    interval, rng = YF_MAP[tf]
    url = "https://query1.finance.yahoo.com/v8/finance/chart/%s?interval=%s&range=%s" % (urllib.parse.quote(yahoo_symbol(sym)), interval, rng)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    res = (data.get("chart", {}).get("result") or [None])[0]
    if not res:
        raise RuntimeError("Yahoo returned no data for %s" % sym)
    ts, q = res["timestamp"], res["indicators"]["quote"][0]
    rows = []
    for i, t in enumerate(ts):
        o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
        if None in (o, h, l, c):
            continue
        rows.append([int(t), float(o), float(h), float(l), float(c), float((q.get("volume") or [0] * len(ts))[i] or 0)])
    if tf == "H4":
        rows = resample(rows, 14400)
    return rows[-n:]


def resample(rows, seconds):
    out, cur, key = [], None, None
    for t, o, h, l, c, v in rows:
        k = t - (t % seconds)
        if k != key:
            if cur:
                out.append(cur)
            cur, key = [k, o, h, l, c, v], k
        else:
            cur[2] = max(cur[2], h)
            cur[3] = min(cur[3], l)
            cur[4] = c
            cur[5] += v
    if cur:
        out.append(cur)
    return out


# --------------------------------------------------------------------------- Demo (SIMULATED)

BASE_PRICE = {"EURUSD": 1.08, "GBPUSD": 1.27, "USDJPY": 150.0, "AUDUSD": 0.65, "USDCAD": 1.36, "USDCHF": 0.89,
              "NZDUSD": 0.60, "EURJPY": 162.0, "GBPJPY": 190.0, "XAUUSD": 2000.0, "BTCUSD": 60000.0}
_demo_px = {}


def demo_candles(sym, tf, n):
    seed = sum(ord(ch) for ch in sym) * 31 + TFS.index(tf)
    rnd = random.Random(seed)
    price = BASE_PRICE.get(sym, 1.0)
    vol = price * {"M1": 0.00012, "M5": 0.00025, "M15": 0.0004, "M30": 0.0006, "H1": 0.0009, "H4": 0.0018, "D1": 0.0045, "W1": 0.01}[tf]
    step = TF_SECONDS[tf]
    now = int(time.time())
    end = now - (now % step)
    rows, p, regime = [], price, 0.0
    for i in range(n):
        if i % 70 == 0:
            regime = vol * 0.25 * rnd.choice([-1, 0, 1, 1, -1])
        o = p
        c = o + regime + rnd.gauss(0, vol)
        h = max(o, c) + abs(rnd.gauss(0, vol * 0.5))
        l = min(o, c) - abs(rnd.gauss(0, vol * 0.5))
        rows.append([end - (n - 1 - i) * step, o, h, l, c, 100.0])
        p = c
    if tf == "M1":
        _demo_px[sym] = rows[-1][4]
    return rows


def demo_tick(sym):
    if sym not in _demo_px:
        _demo_px[sym] = demo_candles(sym, "M1", 60)[-1][4]
    px = _demo_px[sym] + random.gauss(0, BASE_PRICE.get(sym, 1.0) * 0.00004)
    _demo_px[sym] = px
    spread = BASE_PRICE.get(sym, 1.0) * 0.00001
    return {"bid": px, "ask": px + spread, "t": int(time.time()), "msc": int(time.time() * 1000)}


# --------------------------------------------------------------------------- TradingView webhooks + Telegram

EVENTS = []                 # live events pushed to every connected device: tv | alert | prefs | clear
_ev_lock = threading.Lock()
_notify_times = []
SYNC_FILE = os.path.join(config_dir(), "sync.json")
SYNC = {"rev": 0, "prefs": {}, "history": [], "fired": {}}
_sync_lock = threading.Lock()


def sync_load():
    try:
        with open(SYNC_FILE, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        SYNC.update({k: data[k] for k in ("rev", "prefs", "history", "fired") if k in data})
    except Exception:
        pass
    cut = time.time() - 3 * 86400
    SYNC["fired"] = {k: v for k, v in SYNC["fired"].items() if v > cut}


def sync_save():
    try:
        tmp = SYNC_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(SYNC, fh)
        os.replace(tmp, SYNC_FILE)
    except Exception as exc:
        print("WARNING: could not save sync.json:", exc)


def add_event(kind, data):
    with _ev_lock:
        ev = {"id": (EVENTS[-1]["id"] + 1) if EVENTS else 1, "t": int(time.time()), "type": kind, "data": data}
        EVENTS.append(ev)
        del EVENTS[:-300]
    return ev


def last_event_id():
    with _ev_lock:
        return EVENTS[-1]["id"] if EVENTS else 0


def telegram_send(text):
    t = CFG.get("telegram", {})
    if not t.get("bot_token") or not t.get("chat_id"):
        raise RuntimeError("Telegram is not set up in config.json")
    now = time.time()
    _notify_times[:] = [x for x in _notify_times if now - x < 60]
    if len(_notify_times) >= 20:
        raise RuntimeError("Too many notifications in a minute")
    _notify_times.append(now)
    data = urllib.parse.urlencode({"chat_id": t["chat_id"], "text": text}).encode("utf-8")
    req = urllib.request.Request("https://api.telegram.org/bot%s/sendMessage" % t["bot_token"], data=data)
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status == 200


def telegram_ready():
    t = CFG.get("telegram", {})
    return bool(t.get("bot_token") and t.get("chat_id"))


def add_tv_event(body):
    try:
        data = json.loads(body)
    except Exception:
        data = {"text": body.strip()[:500]}
    return add_event("tv", data)


def _try(fn):
    try:
        fn()
    except Exception:
        pass


def record_alert(d):
    """One alert for every device: the first device to report a setup wins, everyone gets it through the live stream."""
    key = str(d.get("key", ""))[:200]
    is_test = key.startswith("test")
    with _sync_lock:
        if key and not is_test and key in SYNC["fired"]:
            return {"new": False}
        if key and not is_test:
            SYNC["fired"][key] = time.time()
        item = {"t": int(d.get("t") or time.time()), "kind": str(d.get("kind", "SETUP"))[:10], "title": str(d.get("title", ""))[:200],
                "body": str(d.get("body", ""))[:600], "sym": str(d.get("sym", ""))[:12], "tf": str(d.get("tf", ""))[:4]}
        SYNC["history"].insert(0, item)
        del SYNC["history"][200:]
        sync_save()
    ev = add_event("alert", item)
    if telegram_ready() and SYNC["prefs"].get("telegram"):
        threading.Thread(target=lambda: _try(lambda: telegram_send("%s\n%s" % (item["title"], item["body"]))), daemon=True).start()
    return {"new": True, "id": ev["id"]}


def set_prefs(d):
    with _sync_lock:
        SYNC["prefs"].update(d.get("prefs") or {})
        SYNC["rev"] += 1
        sync_save()
        rev, prefs = SYNC["rev"], dict(SYNC["prefs"])
    add_event("prefs", {"rev": rev, "prefs": prefs, "device": str(d.get("device", ""))[:40]})
    return {"rev": rev}


def clear_history():
    with _sync_lock:
        SYNC["history"] = []
        sync_save()
    add_event("clear", {})


# --------------------------------------------------------------------------- HTTP

def get_candles(sym, tf, n):
    mode = CFG["data_source"]
    errors = []
    if mode in ("auto", "mt5"):
        try:
            return "MT5", mt5_candles(sym, tf, n)
        except Exception as exc:
            errors.append("MT5: %s" % exc)
            if mode == "mt5":
                raise RuntimeError("; ".join(errors))
    if mode in ("auto", "yahoo"):
        try:
            return "YAHOO", yahoo_candles(sym, tf, n)
        except Exception as exc:
            errors.append("Yahoo: %s" % exc)
    if mode == "demo":
        return "DEMO", demo_candles(sym, tf, n)
    raise RuntimeError("; ".join(errors) or "no data source")


def get_ticks(symbols):
    mode = CFG["data_source"]
    out = {}
    for s in symbols:
        tk, src = None, ""
        if mode in ("auto", "mt5") and _mt5_state["connected"]:
            tk, src = mt5_tick(s), "MT5"
        elif mode == "demo":
            tk, src = demo_tick(s), "DEMO"
        if tk:
            tk["source"] = src
            out[s] = tk
    return out


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=os.path.join(app_dir(), "web"), **kw)

    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json", ".js": "text/javascript", ".svg": "image/svg+xml"}

    def log_message(self, fmt, *args):
        if "/api/" not in (args[0] if args else ""):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "X-KSS-Key, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def _authorised(self, q):
        key = CFG.get("access_key", "")
        return (not key) or q.get("key", [""])[0] == key or self.headers.get("X-KSS-Key", "") == key

    def do_POST(self):
        url = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(url.query)
        try:
            length = min(int(self.headers.get("Content-Length", "0") or 0), 20000)
            body = self.rfile.read(length).decode("utf-8", "replace") if length else ""
            if url.path == "/api/tv-webhook":
                if not CFG.get("access_key") or q.get("key", [""])[0] != CFG["access_key"]:
                    return self._json(403, {"error": "Set access_key in config.json and use ?key=... in the TradingView webhook URL."})
                ev = add_tv_event(body)
                if telegram_ready():
                    threading.Thread(target=lambda: _try(lambda: telegram_send("TradingView alert: " + json.dumps(ev["data"])[:300])), daemon=True).start()
                return self._json(200, {"ok": True, "id": ev["id"]})
            if not self._authorised(q):
                return self._json(401, {"error": "Access key required."})
            if url.path == "/api/sync/alert":
                return self._json(200, record_alert(json.loads(body or "{}")))
            if url.path == "/api/sync/prefs":
                return self._json(200, set_prefs(json.loads(body or "{}")))
            if url.path == "/api/sync/clear":
                clear_history()
                return self._json(200, {"ok": True})
            if url.path == "/api/notify":
                d = json.loads(body or "{}")
                telegram_send(("%s\n%s" % (d.get("title", "KSS"), d.get("text", "")))[:900])
                return self._json(200, {"ok": True})
            return self._json(404, {"error": "Unknown endpoint"})
        except Exception as exc:
            return self._json(503, {"error": str(exc)})

    def _stream(self, q):
        symbols = [s for s in q.get("symbols", ["EURUSD"])[0].upper().replace("/", "").split(",") if s][:12]
        since = int(q["since"][0]) if q.get("since") and q["since"][0].isdigit() else last_event_id()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            while True:
                payload = {"ticks": get_ticks(symbols), "now": int(time.time())}
                with _ev_lock:
                    fresh = [e for e in EVENTS if e["id"] > since]
                if fresh:
                    since = fresh[-1]["id"]
                    payload["events"] = fresh
                self.wfile.write(("data: " + json.dumps(payload) + "\n\n").encode("utf-8"))
                self.wfile.flush()
                time.sleep(1)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            return

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if not url.path.startswith("/api/"):
            return super().do_GET()
        q = urllib.parse.parse_qs(url.query)
        if not self._authorised(q):
            return self._json(401, {"error": "Access key required. Set it in the app Settings."})
        try:
            if url.path == "/api/status":
                if CFG["data_source"] in ("auto", "mt5"):
                    mt5_connect()
                t = CFG.get("telegram", {})
                return self._json(200, {"version": VERSION, "data_source": CFG["data_source"], "mt5": dict(_mt5_state), "symbols": SYMBOLS,
                                        "timeframes": TFS, "telegram": bool(t.get("bot_token") and t.get("chat_id")),
                                        "tv_webhook": bool(CFG.get("access_key")), "lan_url": "http://%s:%d" % (lan_ip(), PORT),
                                        "key_required": bool(CFG.get("access_key"))})
            if url.path == "/api/sync":
                with _sync_lock:
                    return self._json(200, {"rev": SYNC["rev"], "prefs": SYNC["prefs"], "history": SYNC["history"][:100], "last_event": last_event_id()})
            if url.path == "/api/stream":
                return self._stream(q)
            if url.path == "/api/mt5/health":
                return self._json(200, mt5_health())
            if url.path == "/api/candles":
                sym = q.get("symbol", ["EURUSD"])[0].upper().replace("/", "")
                tf = q.get("tf", ["M5"])[0].upper()
                n = max(50, min(int(q.get("n", ["600"])[0]), 2000))
                if tf not in TFS:
                    return self._json(400, {"error": "Unknown timeframe %s" % tf})
                source, rows = get_candles(sym, tf, n)
                return self._json(200, {"symbol": sym, "tf": tf, "source": source, "server_time": int(time.time()), "candles": rows})
            return self._json(404, {"error": "Unknown endpoint"})
        except Exception as exc:
            return self._json(503, {"error": str(exc)})


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


PORT = int(os.environ.get("KSS_PORT", CFG["port"]))


def main():
    port = PORT
    sync_load()
    httpd = ThreadingHTTPServer((CFG["host"], port), Handler)
    httpd.daemon_threads = True
    print("=" * 60)
    print(" KSS Ultimate Strategy  v%s" % VERSION)
    print(" Data source: %s" % CFG["data_source"])
    print(" Open on this PC:   http://localhost:%d" % port)
    if CFG["host"] != "127.0.0.1":
        print(" Open on your phone (same Wi-Fi): http://%s:%d" % (lan_ip(), port))
    print(" Press Ctrl+C to stop.")
    print("=" * 60)
    if CFG["data_source"] in ("auto", "mt5"):
        threading.Thread(target=mt5_connect, daemon=True).start()
    # Installed program: open the app in the browser by itself (set KSS_OPEN=0 to stop this).
    if getattr(sys, "frozen", False) and os.environ.get("KSS_OPEN", "1") != "0":
        def _open():
            time.sleep(1.5)
            try:
                import webbrowser
                webbrowser.open("http://localhost:%d" % port)
            except Exception:
                pass
        threading.Thread(target=_open, daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
