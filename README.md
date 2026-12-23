## Install on a PC (no Python, no VS Code)

Run the **Build PC programs** workflow on GitHub (Actions tab), then download:

- **Windows 64-bit:** `KSS-Ultimate-Windows-Installer` -> unzip -> double-click `KSS-Ultimate-Setup.exe` -> Next -> Install. It adds a desktop icon and opens the app in your browser. (Windows may show "Windows protected your PC": click More info -> Run anyway. The file is not code-signed.)
- **Kali / Debian / Ubuntu 64-bit:** `KSS-Ultimate-Linux-deb` -> unzip -> `sudo apt install ./kss-ultimate_1.2.0_amd64.deb` -> run `kss-ultimate` (or open KSS Ultimate from the menu). The app opens at http://localhost:8000.

MT5 live data on the PC needs Windows with the MetaTrader 5 terminal running and logged in to Exness. On Linux the PC program uses free Yahoo prices.

## Phone and PC are separate apps

Each app works alone. The phone app reads free prices by itself (Settings -> "Phone only"). Android does not let one app read another app's chart, so the MT5 phone app cannot be read directly; KSS draws its own charts and has buttons to open MT5 and Exness.

To share the watch list, alerts and MT5 prices between phone and PC when they are **not on the same Wi-Fi**, install the free Tailscale app on both (same login), then type `http://<PC Tailscale address>:8000` in the phone app Settings. Set `access_key` in `config.json` first.

# KSS Ultimate Strategy app (v1.2)

Live forex charts and signals for the KSS Ultimate Strategy:

- **Live prices** from your MetaTrader 5 (Exness) terminal, a live **TradingView** chart tab, and your own chart with EMAs, FVG, order blocks, support/resistance and fractals.
- **Trend bias** on 15M, 30M, 1H, 4H, 1D and 1W, and **entries** on 1M and 5M.
- **Price action phase** (Continuation, Pullback or Ranging) for each higher timeframe and overall.
- **Buy and sell signals** with Entry, SL on the 100 EMA, TP at 3R and break even at +1R.
- **Alerts** with sound, vibration, notifications and optional Telegram messages when a setup is ready or an order is confirmed.
- A check that tells you if **MetaTrader 5 may need an update**.

It is **rule-based** (no machine learning). It does not predict the market and cannot promise a win rate.
It is **read-only**: it never places orders and never shows your account details. Times are East Africa Time (UTC+3).

## What is in the folder

| Path | What it does |
| --- | --- |
| `web/` | The app itself (works as a website and installs like an app) |
| `server.py` | Program on your PC: feeds live MT5 (Exness) ticks and candles to the app, serves the app |
| `start_windows.bat` | Double-click to run on Windows, no VS Code needed |
| `build_exe.bat` | Builds one `KSS-Ultimate.exe` for Windows |
| `config.example.json` | Copy to `config.json` to change settings |
| `android-app/` | The Android app project (builds an installable APK) |
| `.github/workflows/build-apk.yml` | Builds the APK in the cloud for free, no Android Studio needed |
| `tradingview/KSS_Ultimate.pine` | TradingView indicator that shows the bias and raises KSS alerts |
| `tests/` | Automatic tests (strategy engine, server, MT5 code with a fake terminal) |

## 1. Run on a Windows PC (no VS Code)

1. Install Python 3.12 from python.org. Tick **Add python.exe to PATH**. Use Python 3.10 to 3.13.
2. Open **MetaTrader 5**, log in to your Exness account (demo or real) and keep it open.
3. Double-click **`start_windows.bat`**. The first run installs what it needs, then opens the app at `http://localhost:8000`.
4. Install it as an app: in Edge or Chrome click the install icon in the address bar (or menu, then Install). It then opens in its own window.

Want a single program instead? Double-click **`build_exe.bat`**. It creates `dist\KSS-Ultimate.exe`. Run that file, no Python needed.

## 2. Run in VS Code

1. Open the folder in VS Code (File, Open Folder). Install the Python extension when asked.
2. In a terminal (Terminal, New Terminal):
   ```
   py -m venv .venv
   .venv\Scripts\python.exe -m pip install -r requirements.txt
   .venv\Scripts\python.exe server.py
   ```
   Or press **F5** and choose "KSS server (Python)".
3. Open `http://localhost:8000`.
4. Tests: Terminal, Run Task, then "Run engine tests" (needs Node.js), "Run server tests" or "Run MT5 mock tests".

## 3. Install on the Samsung A05s (synced with your PC)

Your phone and PC share one set of alerts, so use the **PC server** (data source "MT5 / Exness") on both. Pick one install route:

**A. Android app (APK): a real app with its own icon, Android notifications, no Chrome settings**
1. Make a free account at github.com, create a new repository, and upload the contents of this folder to it.
2. Open the **Actions** tab, choose **Build Android APK**, press **Run workflow**. After a few minutes download the artifact **KSS-Ultimate-APK** (a zip with `app-debug.apk` inside).
3. Copy the APK to the phone and open it. Android asks to allow "Install unknown apps" for the app you opened it from: allow it once and install.
4. Open **KSS Ultimate**, go to **Settings**, type the PC address (the server window prints it, like `http://192.168.1.20:8000`), then **Save and reload data**. The app now follows the same live MT5 data and is synced.
5. In the **Alerts** tab press **Enable and test**.

**B. Install from Chrome (no APK)**
1. PC and phone on the same Wi-Fi. Start the app on the PC and open its address in Chrome on the phone. Chrome menu, **Add to Home screen**.
2. For notifications and a full install on a plain `http://` address, enable one Chrome setting: open `chrome://flags`, search "Insecure origins treated as secure", add your PC address, enable it and relaunch Chrome. Sound and vibration work without it.
3. Better: install the free **Tailscale** app on the PC and the phone (same login), then on the PC run `tailscale serve --bg 8000`. It prints an `https://` address that works anywhere, installs as a proper app, and allows notifications.

**C. Phone only (no PC)**: host the `web` folder on any free HTTPS static host, install it from Chrome, and in Settings choose **Twelve Data** with a free API key. Prices update about once a minute and there is no sync or MT5 in this mode.

## Sync between PC and phone

With the PC server as the data source, every device you connect shares:

- **One alert for every device.** Whichever device first spots a setup reports it to the server, and the PC and the phone both sound, vibrate and notify once. A setup is never alerted twice.
- **Alert history** (kept in `sync.json` next to the server) and **Clear history**.
- **Watch list, 5M/1M switches and the Telegram switch.** Sound, vibration, notification and keep-screen-on stay per device, because a phone and a PC want different things.
- The pair you are looking at and the chart timeframe are *not* synced, so changing the pair on the phone never moves your PC screen.

Alerts are detected by an app that is open. For round-the-clock alerts keep the PC app open (a minimised window is fine). The phone can then be closed and still get Telegram messages, and shows all missed alerts in its history when you open it.

## Live charts and the forex market

- With MT5 the app receives a **tick every second** and moves the forming candle on all eight timeframes, so the charts follow the market live. The bar under the title shows the price, spread, **LIVE** status and **MARKET OPEN / CLOSED**.
- The forex market is shown closed from Friday 22:00 UTC to Sunday 22:00 UTC. Brokers differ by a few minutes. BTCUSD is always open.
- **TradingView:** the TV tab is a live TradingView chart. TradingView does not let other apps read its chart data, so the numbers come from MT5. To get TradingView alerts into the app, create a TradingView alert on `tradingview/KSS_Ultimate.pine`, tick *Webhook URL* and paste the address shown in Settings. This needs a TradingView plan that supports webhooks, an `access_key` in `config.json`, and an address TradingView can reach from the internet (for example a Cloudflare Tunnel or ngrok to your PC).

## Price action phase

For each of 15M to 1W the app labels the chart:

- **Continuation:** EMAs stacked in the trend direction, EMA 50 sloping, price on the trend side of the 20 EMA.
- **Pullback:** the trend is intact, but price has moved back through the 20 EMA (the app says if it reached the 50 EMA zone or went beyond the 100 EMA).
- **Ranging:** EMAs tangled or flat, or price has gone nowhere over the last 50 candles.

The overall phase is a weighted vote (1W and 1D count 3, 4H and 1H count 2, 30M and 15M count 1) with advice for the KSS entry.

## Alerts

Open the **Alerts** tab and press **Enable and test** once (browsers need a tap before they allow sound).

- **Setup ready:** a key level was broken by a big candlestick and retested, and the app is waiting for the fractal at the 50 EMA.
- **Order confirmed:** every KSS step is met. The alert gives Entry, SL, TP and the break-even level.
- Alerts follow the overall bias, fire once per setup, and work for the pairs you tick under "Pairs to watch".
- **Sound** (different tunes for setup and order), **vibration**, **notification**, and **Telegram**.
- Alerts only run while the app is open. For alerts while it is closed, use Telegram: message @BotFather on Telegram, create a bot, copy the token, send your bot a message, open `https://api.telegram.org/bot<TOKEN>/getUpdates` to find your `chat_id`, and put both in `config.json` under `telegram`. The PC server then sends the message.
- Phones may pause web pages with the screen off. Turn on **Keep screen on** in the Alerts tab, or use Telegram.

## MetaTrader 5 update check

Settings shows the MT5 terminal build and date, ping to Exness, and whether the MetaTrader5 Python package is the latest on PyPI.
MetaQuotes does not publish an official "latest build" feed, so the terminal warning is based on **how old your installed build is** (default: older than 180 days, change `mt5_max_build_age_days`). When it triggers you get a warning chip and an alert. Restart MT5 or use Help, About to let it update.

## MT5 and Exness notes

- The app uses the MetaTrader5 Python package, which only works on Windows with the MT5 terminal running and logged in.
- Exness adds a suffix to some account types (for example `EURUSDm`). The server finds the right name by itself.
  If a symbol is not found, add it to Market Watch in MT5 or set `symbol_suffix` in `config.json`.
- If candle times look shifted compared with real time, set `server_utc_offset_hours` in `config.json`.
- No MT5? The server falls back to Yahoo Finance candles (delayed, no live ticks). Set `"data_source": "demo"` for simulated practice prices, clearly labelled DEMO DATA.
- Optional: set `access_key` in `config.json` and enter the same key in the app Settings. It is required for the TradingView webhook.

## How the strategy is coded

- **Trend bias per timeframe:** bullish when price is above the EMAs, the 20/50/100 EMA are stacked 20 > 50 > 100 and the 50 EMA is rising. Bearish is the mirror. Anything else is neutral.
- **Overall bias:** weights 1W 3, 1D 3, 4H 2, 1H 2, 30M 1, 15M 1. Bullish at +0.35 or more, bearish at -0.35 or less. Neutral means no trade.
- **Entry signal on 1M and 5M, only with the overall bias:** a key level (support/resistance zone) is broken by one big candlestick (body 1.5 times the recent average or more), price retests the level, a fractal forms at the 50 EMA, SL goes on the 100 EMA, TP is 3 times the SL distance, and the app skips the trade if a zone sits inside 3R. At +1R move the SL to break even.
- **FVG:** a three-candle gap, shown while unfilled. **Order block:** the last opposite candle before a big move that breaks recent structure, shown while unbroken. **S/R zones:** clusters of two or more fractals.
- **Not automated:** the channel setup is drawn by hand on your TradingView chart, not detected by the app.
- **Back-test:** replays the signal on the candles loaded in the app. It replays the trend bias from the same chart only and leaves out spread and slippage, so treat it as a rough guide.

## Things to know

- The strategy engine, server, tick stream, alert logic and screens were tested with simulated data, and the MT5 code was tested against a fake MT5 terminal. **Your real MT5 terminal, Yahoo, Twelve Data, Telegram, TradingView and the Pine script could not be tested from where this was built.** If one fails, Settings, Test connection shows the reason.
- The Android project was generated here but **could not be compiled here** (no Android SDK). The cloud build is the standard Capacitor build; if it fails, open the failed run in the Actions tab and send me the error lines. The first APK is a *debug* build: fine for your own phone, not for the Play Store.
- The Pine script is written for TradingView Pine v5 but has not been compiled. If TradingView shows an error, send the message back.
- No strategy wins every trade. Test on an Exness demo account first. This is not financial advice.

## Troubleshooting (Windows)

- `python` opens the Microsoft Store: turn off the "python.exe" App execution alias (Settings, Apps, Advanced app settings, App execution aliases), or use `py`.
- PowerShell says scripts are disabled: use `start_windows.bat`, or run `Set-ExecutionPolicy -Scope Process Bypass` first.
- "MT5 initialize failed": open MetaTrader 5 and log in first, then press "Save and reload data" in the app.
- Phone cannot open the PC address: same Wi-Fi, Windows Firewall allowed on Private networks, and use the address the server window prints.
- No sound: tap "Enable and test" in the Alerts tab, and check the phone is not on silent.
- Yahoo or other sites do not load: switch network (some networks block them).
