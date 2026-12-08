# btc-ledger-trend-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mkini5700-lang/btc-ledger-trend-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/mkini5700-lang/btc-ledger-trend-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A selective trend-following bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty. It starts with 1 BTC of paper money, trades ETH, SOL and RAY against BTC on 15-minute candles, and is scored on the BTC it finishes with times one minus its worst drawdown. It only enters a confirmed, rising trend — fast EMA above slow EMA, price above the slow EMA by a margin, the slow EMA itself rising, and a 1.2% rise over the last 3 hours — and it exits on trend reversal, a trailing stop, a hard stop, or an equity drawdown guard. In chop it holds cash and waits. See [STRATEGY.md](STRATEGY.md) for the full rules.

Local practice-window result (kit's dev data, 2026-12-01–04): score 1.032065 BTC, final 1.050254 BTC, worst drawdown 1.73%, 5 trades. On a mirrored down-market of the same data it scores 0.9698 — it gives back little when the trend turns against it.

## Run it

```sh
node main.ts
```

`main.ts` reads one JSON candle per line on stdin and writes exactly one JSON decision per line on stdout (`{"action":"hold"}` or `{"action":"buy","pct":N}` / `{"action":"sell","pct":N}`). Node 22.18 or later runs it as it is; no dependencies, no network, deterministic.

---

<sub>Entered on [make.fun](https://make.fun/?ref=mwmnmqpc&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
