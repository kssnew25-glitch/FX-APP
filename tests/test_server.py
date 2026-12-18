"""Starts the server in demo mode on a spare port and checks the main endpoints."""
import json, os, subprocess, sys, time, urllib.request, urllib.error
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cfg_path = os.path.join(root, "config.json")
assert not os.path.exists(cfg_path), "remove config.json before running this test (it writes its own)"
if os.path.exists(os.path.join(root, "sync.json")): os.remove(os.path.join(root, "sync.json"))
with open(cfg_path, "w") as fh:
    json.dump({"data_source": "demo", "host": "127.0.0.1", "access_key": "secret123"}, fh)
env = dict(os.environ, KSS_PORT="8765")
proc = subprocess.Popen([sys.executable, os.path.join(root, "server.py")], env=env, cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
B = "http://127.0.0.1:8765"
def call(path, data=None, key=True):
    url = B + path + (("&" if "?" in path else "?") + "key=secret123" if key else "")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"} if data else {})
    return urllib.request.urlopen(req, timeout=10)
try:
    time.sleep(1.5)
    st = json.loads(call("/api/status").read()); assert len(st["timeframes"]) == 8 and st["tv_webhook"] is True and st["telegram"] is False
    try: call("/api/status", key=False); raise SystemExit("access key should be required")
    except urllib.error.HTTPError as e: assert e.code == 401
    html = urllib.request.urlopen(B + "/", timeout=10).read().decode(); assert "KSS Ultimate Strategy" in html
    assert "manifest" in urllib.request.urlopen(B + "/manifest.webmanifest").headers["Content-Type"]
    for tf in ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"]:
        d = json.loads(call("/api/candles?symbol=EURUSD&tf=%s&n=300" % tf).read()); c = d["candles"]
        assert d["source"] == "DEMO" and len(c) == 300 and all(r[2] >= max(r[1], r[4]) and r[3] <= min(r[1], r[4]) for r in c), tf
    print("candles ok for 8 timeframes")
    try: call("/api/candles?symbol=EURUSD&tf=BAD"); raise SystemExit("bad timeframe should fail")
    except urllib.error.HTTPError as e: assert e.code == 400
    # live tick stream
    resp = call("/api/stream?symbols=EURUSD,XAUUSD")
    first = json.loads(resp.readline().decode().split("data: ", 1)[1]); resp.readline()
    second = json.loads(resp.readline().decode().split("data: ", 1)[1])
    assert set(first["ticks"]) == {"EURUSD", "XAUUSD"} and first["ticks"]["EURUSD"]["ask"] >= first["ticks"]["EURUSD"]["bid"]
    assert second["ticks"]["EURUSD"]["bid"] != first["ticks"]["EURUSD"]["bid"], "ticks should move"
    resp.close(); print("live tick stream ok")
    # MT5 health without MT5 installed
    h = json.loads(call("/api/mt5/health").read()); assert h["verdict"] in ("UNAVAILABLE", "NOT CONNECTED") and h["notes"]
    print("mt5 health:", h["verdict"])
    # TradingView webhook: needs the key, shows up in the stream
    try: call("/api/tv-webhook", data=b"{}", key=False); raise SystemExit("webhook must need the key")
    except urllib.error.HTTPError as e: assert e.code == 403
    ok = json.loads(call("/api/tv-webhook", data=json.dumps({"symbol": "EURUSD", "event": "ORDER CONFIRMED", "side": "BUY"}).encode()).read()); assert ok["ok"]
    resp = call("/api/stream?symbols=EURUSD&since=0")
    ev = json.loads(resp.readline().decode().split("data: ", 1)[1]); resp.close()
    assert ev["events"][0]["type"] == "tv" and ev["events"][0]["data"]["side"] == "BUY"
    print("tradingview webhook ok")
    # sync: shared prefs, one alert for every device, shared history
    post = lambda path, obj: json.loads(call(path, data=json.dumps(obj).encode()).read())
    s0 = json.loads(call("/api/sync").read()); assert s0["rev"] == 0 and s0["history"] == []
    r = post("/api/sync/prefs", {"prefs": {"watch": ["EURUSD", "XAUUSD"], "telegram": False}, "device": "pc"}); assert r["rev"] == 1
    # a second device is listening
    listener = call("/api/stream?symbols=EURUSD")
    json.loads(listener.readline().decode().split("data: ", 1)[1]); listener.readline()
    a = {"key": "EURUSD|M5|BUY|ORDER|123", "kind": "ORDER", "title": "ORDER CONFIRMED: BUY EURUSD 5M", "body": "Entry 1", "sym": "EURUSD", "tf": "M5", "device": "phone"}
    assert post("/api/sync/alert", a)["new"] is True
    assert post("/api/sync/alert", a)["new"] is False, "same setup from a second device must not repeat"
    t1 = post("/api/sync/alert", {"key": "test1", "kind": "SETUP", "title": "t", "body": "b"}); t2 = post("/api/sync/alert", {"key": "test1", "kind": "SETUP", "title": "t", "body": "b"})
    assert t1["new"] and t2["new"], "test alerts are never de-duplicated"
    got = None
    for _ in range(4):
        line = listener.readline().decode()
        if line.startswith("data: "):
            d = json.loads(line.split("data: ", 1)[1]); listener.readline()
            if d.get("events"): got = d["events"]; break
    listener.close()
    assert got and got[0]["type"] == "alert" and got[0]["data"]["title"].startswith("ORDER CONFIRMED"), got
    s1 = json.loads(call("/api/sync").read()); assert s1["prefs"]["watch"] == ["EURUSD", "XAUUSD"] and len(s1["history"]) == 3
    post("/api/sync/clear", {}); assert json.loads(call("/api/sync").read())["history"] == []
    print("sync ok: shared prefs, one alert for all devices, history")
    # Telegram relay is refused cleanly when not configured
    try: call("/api/notify", data=b'{"title":"t","text":"x"}'); raise SystemExit("notify should fail without telegram")
    except urllib.error.HTTPError as e: assert e.code == 503 and b"Telegram" in e.read()
    print("ALL SERVER TESTS PASSED")
finally:
    proc.terminate(); os.remove(cfg_path)
    for f in ("sync.json", "sync.json.tmp"):
        if os.path.exists(os.path.join(root, f)): os.remove(os.path.join(root, f))
