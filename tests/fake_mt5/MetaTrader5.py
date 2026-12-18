"""A tiny stand-in for the MetaTrader5 package, used only by tests to exercise server.py without a real terminal."""
import time, os
from collections import namedtuple
TIMEFRAME_M1, TIMEFRAME_M5, TIMEFRAME_M15, TIMEFRAME_M30 = 1, 5, 15, 30
TIMEFRAME_H1, TIMEFRAME_H4, TIMEFRAME_D1, TIMEFRAME_W1 = 16385, 16388, 16408, 32769
_Sym = namedtuple("Sym", "name")
_Tick = namedtuple("Tick", "time bid ask time_msc")
_Acc = namedtuple("Acc", "server")
_Term = namedtuple("Term", "build connected trade_allowed ping_last")
def initialize(**kw): return True
def last_error(): return (1, "ok")
def account_info(): return _Acc("Exness-MT5Trial9")
def symbol_info(name): return _Sym(name) if name == "EURUSDm" else None   # Exness-style suffix
def symbols_get(): return [_Sym("EURUSDm"), _Sym("XAUUSDm")]
def symbol_select(name, flag): return True
def copy_rates_from_pos(name, tf, pos, n):
    now = int(time.time()); step = {1: 60, 5: 300}.get(tf, 3600); end = now - now % step
    return [{"time": end - (n - 1 - i) * step, "open": 1.1 + i * 1e-5, "high": 1.1 + i * 1e-5 + 2e-4, "low": 1.1 + i * 1e-5 - 2e-4, "close": 1.1 + i * 1e-5 + 5e-5, "tick_volume": 10} for i in range(n)]
def symbol_info_tick(name): t = int(time.time()); return _Tick(t, 1.1 + (t % 7) * 1e-5, 1.1002 + (t % 7) * 1e-5, t * 1000)
def version(): return (500, 5000, os.environ.get("FAKE_MT5_DATE", "14 Mar 2024"))
def terminal_info(): return _Term(5000, True, True, 42000)
