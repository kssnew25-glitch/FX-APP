"""Exercises the MT5 code paths in server.py against a fake MetaTrader5 module (no real terminal needed)."""
import json, os, subprocess, sys, time, urllib.request
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cfg_path = os.path.join(root, "config.json"); assert not os.path.exists(cfg_path)
json.dump({"data_source": "mt5", "host": "127.0.0.1"}, open(cfg_path, "w"))
def run(date):
    env = dict(os.environ, KSS_PORT="8766", PYTHONPATH=os.path.join(root, "tests", "fake_mt5"), FAKE_MT5_DATE=date)
    p = subprocess.Popen([sys.executable, os.path.join(root, "server.py")], env=env, cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    try:
        get = lambda path: json.loads(urllib.request.urlopen("http://127.0.0.1:8766" + path, timeout=10).read())
        c = get("/api/candles?symbol=EURUSD&tf=M5&n=100"); assert c["source"] == "MT5" and len(c["candles"]) == 100, c
        resp = urllib.request.urlopen("http://127.0.0.1:8766/api/stream?symbols=EURUSD", timeout=10)
        tick = json.loads(resp.readline().decode().split("data: ", 1)[1])["ticks"]["EURUSD"]; resp.close()
        assert tick["source"] == "MT5" and tick["ask"] > tick["bid"]
        return get("/api/mt5/health")
    finally:
        p.terminate()
try:
    old = run("14 Mar 2024"); assert old["verdict"] == "UPDATE RECOMMENDED" and old["build"] == 5000 and old["build_age_days"] > 180, old
    new_date = time.strftime("%d %b %Y", time.gmtime(time.time() - 20 * 86400))
    new = run(new_date); assert new["verdict"] in ("OK", "PACKAGE UPDATE") and new["ping_ms"] == 42.0, new
    print("MT5 mock tests passed: old build ->", old["verdict"], "| recent build ->", new["verdict"])
finally:
    os.remove(cfg_path)
