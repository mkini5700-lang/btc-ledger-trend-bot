# Strategy: selective trend-following with a drawdown guard

## Goal

The score is `final BTC × (1 − worst drawdown)`. A 5% drawdown costs as much
as giving back 5% of the final balance, so the bot is built to lose little
first and to ride real trends second. Every trade pays 0.3% each way and must
be at least 20% of total holdings, so churning is expensive: the bot trades
rarely (5 trades on the 288-step practice window) and only when the trend is
confirmed on several independent checks.

## State

The bot mirrors its own ledger exactly, the way the replay does: BTC
balance, positions, pending orders and latest closes. A buy or sell decided
on a line fills at the open of that asset's next candle with a 0.3% fee, so
the bot settles each pending order when that asset's next line arrives and
knows total holdings `E` (BTC plus positions at latest closes) at every
decision. It never asks for more BTC than it has: a buy's spend is capped by
the balance minus pending buy spends and by a maximum invested fraction.
Signals use float log-prices (ratios only); all money math is exact BigInt.

## Entry (per asset, independently)

All of these must hold:

1. **Warm-up** — at least 96 candles (24 h) of history, so the slow EMA is
   meaningful and the bot does not trade on noise at the open.
2. **Trend** — fast EMA (12 candles) above slow EMA (96 candles).
3. **Above trend** — the close is above the slow EMA by at least 1.5% (log).
4. **Rising trend** — the slow EMA is higher than it was 24 candles ago.
5. **Momentum** — the close is at least 1.2% above the close 12 candles
   (3 h) ago.

Then it buys **30% of total holdings**, up to 90% invested across the three
assets. One buy per asset per trend episode; after a sell it waits 4 steps
before rebuying that asset.

## Exit (per asset)

It sells the whole position when any of these fires:

- **Trend reversal** — fast EMA below slow EMA, or the close below the slow
  EMA.
- **Trailing stop** — the close falls 10% (log) below the highest close
  since entry.
- **Hard stop** — the close falls 15% (log) below the entry close.

## Drawdown guard (portfolio-wide)

If total holdings fall 5% below their peak, the bot flattens every position
and stays flat for 12 steps, then resets its peak. This is what keeps a
down market cheap: on a mirrored (inverted) copy of the practice window —
a −9% market with the same volatility — the bot scores 0.9698 with 4 trades,
against ~0.91 for buy-and-hold.

## Endgame and the no-trade bar

- No new buys in the last 12 steps (an order decided on the last step never
  fills, and a late entry cannot earn its fee back).
- An entry with no filled trade takes no prize, however good its score, so
  after step 240, if the bot has issued no order yet, it accepts a weak
  bounce (positive 8-candle momentum, fast EMA above slow EMA) at the
  minimum 20% size. This only fires in a market flat enough that no real
  trend ever appeared.

## Why not buy-and-hold

Buy-and-hold scores ~1.055–1.068 on the practice window (a steady +7–10%
rally in all three assets), a little above this bot's 1.032. It also loses
~9% in the mirrored market. The final window is a different three days
whose direction nobody knows; this bot trades ~0.03 of practice score for
~0.06 of downside protection, and it still finishes the rally with 1.050
BTC. That is the better bet for the final's single unknown window.

## Parameters

| Parameter | Value |
| --- | --- |
| Fast / slow EMA | 12 / 96 candles |
| Warm-up (min history) | 96 candles |
| Entry margin above slow EMA | 1.5% |
| Slow EMA rising lookback | 24 candles |
| Momentum lookback / threshold | 12 candles / 1.2% |
| Buy size / max invested | 30% of holdings / 90% |
| Trailing stop / hard stop | 10% / 15% |
| Drawdown guard / lockout | 5% / 12 steps |
| Sell cooldown / endgame | 4 steps / last 12 steps |

Parameters were grid-searched on the kit's practice window and checked
against a mirrored down-market and both halves of the window; the chosen
point sits in a flat region (neighbouring values score within ~0.005), not
on a sharp peak.
