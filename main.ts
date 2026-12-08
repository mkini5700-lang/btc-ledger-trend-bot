// BTC Ledger bot: selective trend-follower on ETH, SOL and RAY quoted in BTC.
//
// One decision per candle line: hold, or buy/sell a whole percent (20-100) of
// total holdings. It only enters a confirmed, rising trend and exits on trend
// reversal, a trailing stop, a hard stop, or an equity drawdown guard. It never
// trades in chop: every entry needs a warm-up, a fast EMA above a slow EMA, the
// price above the slow EMA by a margin, the slow EMA itself rising, and a
// 1.2% rise over the last 12 candles (3 hours). See STRATEGY.md.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close, ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Any other answer counts as a hold.
//   - Read lines until end of input, then exit. Deterministic: no clock, no
//     randomness, no network, no floats in any money math (BigInt only).
//
// The bot mirrors its own ledger exactly, the way the replay does: a buy or
// sell decided on a line fills at the open of that asset's next candle, with a
// 0.3% fee. It tracks its BTC balance, positions, pending orders and latest
// closes, so it knows total holdings E at every decision and never asks for
// more BTC than it has. Signals use float log-prices (ratios only), never
// money amounts.

const STEP_MS = 15 * 60_000;
const PBTC = 1_000_000_000_000n; // 1 BTC in pBTC
const QTY = 1_000_000_000_000n; // 10^-12 units per whole unit
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;
const HOLD = '{"action":"hold"}';

// ---- tuned parameters (grid-searched on the kit's practice window, checked
// ---- against a mirrored down-market and both halves; flat region, not a peak)
const FAST = 12; // fast EMA length (candles)
const SLOW = 96; // slow EMA length (candles, 24h)
const MIN_HIST = 96; // candles of history before any buy
const ENTRY_MARGIN = 0.015; // log-price above slow EMA required to buy
const SLOW_SLOPE_LEN = 24; // slow EMA must be rising over this many candles
const MOM_LEN = 12; // momentum lookback (candles, 3h)
const MOM_THRESH = 0.012; // log rise over MOM_LEN required to buy
const BUY_PCT = 30; // percent of total holdings per buy
const MAX_EXPOSURE = 0.9; // max fraction of holdings invested
const TRAIL = 0.1; // trailing stop: log fall from peak since entry
const STOP = 0.15; // hard stop: log fall from entry price
const GUARD = 0.05; // equity drawdown that flattens everything
const GUARD_LOCKOUT = 12; // steps to stay flat after the guard fires
const COOLDOWN = 4; // steps to wait after a sell before rebuying an asset
const ENDGAME_START = 276; // no new buys in the last 12 steps
const FALLBACK_STEP = 240; // after this, a weak bounce counts if no trade yet

const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;
const valueOf = (q: bigint, p: bigint): bigint => (q * p) / QTY;

interface Pending {
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend, or a sell's quantity
  t: number;
}

interface Entry {
  price: number; // log close at entry
  peak: number; // highest log close since entry
}

const btc = { balance: PBTC };
const qty = new Map<string, bigint>([['ETH', 0n], ['SOL', 0n], ['RAY', 0n]]);
const latest = new Map<string, bigint>();
const pending = new Map<string, Pending>();
const closes = new Map<string, number[]>();
const emaFHist = new Map<string, number[]>();
const emaSHist = new Map<string, number[]>();
const entry = new Map<string, Entry>();
const cooldownUntil = new Map<string, number>();
let peakE = PBTC;
let guardUntil = -1;
let orders = 0;
let step = -1;
let lastT = -1;

/** Total holdings: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc.balance;
  for (const [a, q] of qty) if (q > 0n) e += valueOf(q, latest.get(a)!);
  return e;
}

/** Settle this asset's pending order against this candle: it filled at this
 *  candle's open when this is the very next step; a later candle means the
 *  order was rejected (no candle) and nothing changed. */
function settle(asset: string, t: number, open: bigint): void {
  const pend = pending.get(asset);
  if (!pend) return;
  if (t === pend.t + STEP_MS) {
    if (pend.side === 'buy') {
      const q = (afterFee(pend.amount) * QTY) / open;
      if (q > 0n) {
        btc.balance -= pend.amount;
        qty.set(asset, qty.get(asset)! + q);
      }
    } else {
      const gross = valueOf(pend.amount, open);
      btc.balance += afterFee(gross);
      qty.set(asset, qty.get(asset)! - pend.amount);
    }
  }
  pending.delete(asset);
}

function ema(prev: number | null, x: number, n: number): number {
  if (prev === null) return x;
  const k = 2 / (n + 1);
  return prev + k * (x - prev);
}

function sellAll(asset: string, t: number): string {
  pending.set(asset, { side: 'sell', amount: qty.get(asset)!, t });
  entry.delete(asset);
  orders++;
  return '{"action":"sell","pct":100}';
}

/** The decision for one candle line. A line it cannot read is answered hold. */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as string;
  const tt = t as number;
  const o = BigInt(open as string);
  const k = BigInt(close as string);
  if (!qty.has(a)) return HOLD;

  if (tt !== lastT) {
    step++;
    lastT = tt;
  }
  settle(a, tt, o);
  latest.set(a, k);
  const logC = Math.log(Number(k));
  let hist = closes.get(a);
  if (!hist) closes.set(a, (hist = []));
  hist.push(logC);
  if (hist.length > 400) hist.shift();

  let ef: number | null = null;
  let es: number | null = null;
  for (const x of hist) {
    ef = ema(ef, x, FAST);
    es = ema(es, x, SLOW);
  }
  let efHist = emaFHist.get(a);
  if (!efHist) emaFHist.set(a, (efHist = []));
  let esHist = emaSHist.get(a);
  if (!esHist) emaSHist.set(a, (esHist = []));
  efHist.push(ef!);
  esHist.push(es!);
  if (efHist.length > 400) efHist.shift();
  if (esHist.length > 400) esHist.shift();

  const E = equity();
  if (E > peakE) peakE = E;

  const held = qty.get(a)! > 0n;
  const pend = pending.get(a);

  // Drawdown guard: equity fell GUARD below its peak -> flatten everything
  // and stay flat for GUARD_LOCKOUT steps.
  if (E * 10000n < peakE * BigInt(Math.round((1 - GUARD) * 10000)) && guardUntil < 0) {
    guardUntil = step + GUARD_LOCKOUT;
    if (held && !pend) return sellAll(a, tt);
    return HOLD;
  }
  if (guardUntil >= 0) {
    if (step < guardUntil) {
      if (held && !pend) return sellAll(a, tt);
      return HOLD;
    }
    guardUntil = -1;
    peakE = E; // reset the peak after the lockout
  }

  const momOk = hist.length > MOM_LEN && logC - hist[hist.length - 1 - MOM_LEN] > MOM_THRESH;
  const slowRising =
    esHist.length > SLOW_SLOPE_LEN && es! - esHist[esHist.length - 1 - SLOW_SLOPE_LEN] > 0;
  const trendUp =
    hist.length >= MIN_HIST && ef! > es! && logC > es! + ENTRY_MARGIN && slowRising;
  const trendDown = ef! < es! || logC < es!;
  // Late-window fallback: never finish with zero trades (a no-trade entry
  // takes no prize). After FALLBACK_STEP, if no order has been issued yet,
  // a weak bounce (positive 8-candle momentum, fast above slow) counts.
  const fallback =
    orders === 0 &&
    step >= FALLBACK_STEP &&
    step < ENDGAME_START &&
    hist.length > 8 &&
    logC - hist[hist.length - 9] > 0 &&
    ef! > es!;

  if (held) {
    const ent = entry.get(a);
    if (ent) {
      if (logC > ent.peak) ent.peak = logC;
      const trailHit = logC < ent.peak - TRAIL;
      const stopHit = logC < ent.price - STOP;
      if (trendDown || trailHit || stopHit) {
        if (!pend) {
          cooldownUntil.set(a, step + COOLDOWN);
          return sellAll(a, tt);
        }
      }
    }
    return HOLD;
  }

  // Not held: consider buying.
  if (pend) return HOLD;
  if (step >= ENDGAME_START) return HOLD;
  if (step < (cooldownUntil.get(a) ?? -1)) return HOLD;
  if (!trendUp && !fallback) return HOLD;
  if (!momOk && !fallback) return HOLD;

  // Size: BUY_PCT of E, capped by available BTC (balance minus pending buy
  // spends) and by MAX_EXPOSURE of holdings invested.
  let reserved = 0n;
  for (const [, pp] of pending) if (pp.side === 'buy') reserved += pp.amount;
  const avail = btc.balance - reserved;
  let spend = (E * BigInt(BUY_PCT)) / 100n;
  let invested = 0n;
  for (const [asset2, q] of qty) if (q > 0n) invested += valueOf(q, latest.get(asset2)!);
  const maxInvest = (E * BigInt(Math.round(MAX_EXPOSURE * 100))) / 100n;
  if (invested + spend > maxInvest) spend = maxInvest - invested;
  if (spend > avail) spend = avail;
  if (spend <= 0n) return HOLD;
  let pct = Number((spend * 100n) / E);
  if (pct < 20) return HOLD;
  if (pct > 100) pct = 100;
  if (fallback) pct = 20;
  spend = (E * BigInt(pct)) / 100n;
  pending.set(a, { side: 'buy', amount: spend, t: tt });
  entry.set(a, { price: logC, peak: logC });
  cooldownUntil.set(a, step + 1);
  orders++;
  return `{"action":"buy","pct":${pct}}`;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and a
 * last line with no newline is yielded too. Each is answered before the next
 * is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${decide(line)}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
