import type { Db } from '../store/db.js';
import { protocolAddresses } from '../indexer/enrich.js';
import type { IndexPlan } from '../indexer/plan.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';

/**
 * Wallet stories and the market read (methodology `market-read/1`, D-021 follow-up).
 * Deterministic: every figure is computed from stored Transfers, trades and block timestamps; no estimates,
 * no LLM. The read's phase is chosen by fixed rules (see `docs/methodology/market-read.md`).
 */
export const MARKET_READ_METHODOLOGY = 'market-read/1';

/** "New" means the wallet first received the token within this window before the report time. */
export const NEW_WALLET_SECONDS = 48 * 3600;
/** A seller whose ETH out is at least this multiple of the cost of what it sold counts as taking profit. */
export const PROFIT_MULTIPLE = 1.5;

export interface WalletStory {
  address: string;
  /** First time the wallet received the token (block timestamp, ISO). */
  firstSeen: string | null;
  bought: { tokens: string; eth: string; trades: number; first: string | null; percentOfSupply: string };
  sold: { tokens: string; eth: string; trades: number; first: string | null; last: string | null };
  /** Tokens received and sent outside pool trades (gifts, airdrops, moves between own wallets). */
  transferredIn: string;
  transferredOut: string;
  /** The address that sent it the most tokens outside pool trades, and the one it sent the most to. */
  mainSource: string | null;
  mainDestination: string | null;
  balance: string;
  balancePercentOfSupply: string;
  /** ETH received for what was sold ÷ the cost of those tokens at the wallet's average buy price (2 dp); null without both. */
  multiple: string | null;
  /** Sold everything it had (balance now zero after selling). */
  exited: boolean;
  /** ETH received from sales ≥ ETH spent on buys. */
  costRecovered: boolean;
}

interface Flow {
  tx: string;
  block: number;
  ts: number | null;
  /** Positive: tokens in. */
  tokens: bigint;
  counterparty: string;
  trade: { side: 'buy' | 'sell'; ethPaidOrReceived: bigint; tokenAmount: bigint } | null;
}

/** Every token movement of one address up to a block, with the pool trade (if any) in the same transaction. */
function flows(db: Db, address: string, toBlock: number): Flow[] {
  const rows = db
    .prepare(
      `SELECT l.tx_hash AS tx, l.block_number AS b, l.args AS args, k.timestamp AS ts,
              t.side AS side, t.quote_gross AS gross, t.quote_net AS net, t.token_amount AS amount
       FROM logs l LEFT JOIN blocks k ON k.block_number = l.block_number LEFT JOIN trades t ON t.tx_hash = l.tx_hash
       WHERE l.stream = 'token:Transfer' AND l.block_number <= ? AND (json_extract(l.args, '$.from') = ? OR json_extract(l.args, '$.to') = ?)
       ORDER BY l.block_number, l.log_index`,
    )
    .all(toBlock, address, address) as { tx: string; b: number; args: string; ts: number | null; side: 'buy' | 'sell' | null; gross: string | null; net: string | null; amount: string | null }[];
  return rows.map((r) => {
    const a = JSON.parse(r.args) as { from: string; to: string; value: string };
    const v = BigInt(a.value);
    const tokens = a.to === address && a.from === address ? 0n : a.to === address ? v : -v;
    // A buy costs the gross ETH (tax included); a sell pays out the net ETH (after tax).
    const trade = r.side ? { side: r.side, ethPaidOrReceived: BigInt(r.side === 'buy' ? r.gross! : r.net!), tokenAmount: BigInt(r.amount!) } : null;
    return { tx: r.tx, block: r.b, ts: r.ts, tokens, counterparty: a.to === address ? a.from : a.to, trade };
  });
}

const largest = (m: Map<string, bigint>) => [...m.entries()].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : a[0].localeCompare(b[0])))[0]?.[0] ?? null;
const iso = (ts: number | null) => (ts === null ? null : new Date(ts * 1000).toISOString());
/** ETH for `tokens` of a trade's `tokenAmount` (a router may pass part of a trade on). */
const share = (eth: bigint, tokens: bigint, of: bigint) => (of === 0n ? 0n : (eth * (tokens < of ? tokens : of)) / of);

export function walletStory(db: Db, plan: IndexPlan, address: string, toBlock: number, supply: bigint): WalletStory {
  const list = flows(db, address, toBlock);
  let bTok = 0n, bEth = 0n, bN = 0, sTok = 0n, sEth = 0n, sN = 0, tin = 0n, tout = 0n, bal = 0n;
  const sources = new Map<string, bigint>();
  const dests = new Map<string, bigint>();
  let firstSeen: number | null = null, firstBuy: number | null = null, firstSell: number | null = null, lastSell: number | null = null;
  for (const f of list) {
    bal += f.tokens;
    if (f.tokens > 0n && firstSeen === null) firstSeen = f.ts;
    if (f.tokens > 0n && f.trade?.side === 'buy') {
      bTok += f.tokens; bEth += share(f.trade.ethPaidOrReceived, f.tokens, f.trade.tokenAmount); bN++;
      firstBuy ??= f.ts;
    } else if (f.tokens < 0n && f.trade?.side === 'sell') {
      sTok += -f.tokens; sEth += share(f.trade.ethPaidOrReceived, -f.tokens, f.trade.tokenAmount); sN++;
      firstSell ??= f.ts; lastSell = f.ts;
    } else if (f.tokens > 0n) {
      tin += f.tokens;
      sources.set(f.counterparty, (sources.get(f.counterparty) ?? 0n) + f.tokens);
    } else if (f.tokens < 0n) {
      tout += -f.tokens;
      dests.set(f.counterparty, (dests.get(f.counterparty) ?? 0n) - f.tokens);
    }
  }
  // multiple = sEth / (sTok × bEth / bTok)
  const multiple = bTok > 0n && bEth > 0n && sTok > 0n ? ratioToFixed(sEth * bTok, sTok * bEth, 2) : null;
  const d = plan.tokenDecimals;
  const q = plan.quoteDecimals;
  return {
    address,
    firstSeen: iso(firstSeen),
    bought: { tokens: unitsToFixed(bTok, d, 0), eth: unitsToFixed(bEth, q, 6), trades: bN, first: iso(firstBuy), percentOfSupply: supply > 0n ? ratioToFixed(bTok * 100n, supply, 2) : '0.00' },
    sold: { tokens: unitsToFixed(sTok, d, 0), eth: unitsToFixed(sEth, q, 6), trades: sN, first: iso(firstSell), last: iso(lastSell) },
    transferredIn: unitsToFixed(tin, d, 0),
    transferredOut: unitsToFixed(tout, d, 0),
    mainSource: largest(sources),
    mainDestination: largest(dests),
    balance: unitsToFixed(bal, d, 0),
    balancePercentOfSupply: supply > 0n ? ratioToFixed(bal * 100n, supply, 2) : '0.00',
    multiple,
    exited: bal === 0n && sN > 0,
    costRecovered: bN > 0 && sEth >= bEth,
  };
}

export type Phase = 'too-early' | 'quiet' | 'momentum' | 'sell-off' | 'accumulation' | 'profit-taking' | 'distribution' | 'balanced';

export interface MarketRead {
  methodology: typeof MARKET_READ_METHODOLOGY;
  phase: Phase;
  buys24hEth: string;
  sells24hEth: string;
  /** Share of 24h buy ETH that came from wallets new in the last 48 hours (percent, 0 dp); null without buys. */
  newBuyerSharePercent: string | null;
  sellers24h: number;
  /** Sellers in 24h at a multiple of at least PROFIT_MULTIPLE. */
  profitTakers24h: number;
  /** Sellers in 24h that now hold nothing. */
  exits24h: number;
  /** Of the 10 largest non-protocol holders, how many first received the token in the last 48 hours. */
  top10New48h: number;
  /** The hour (of the last 24) with the widest price range, and its range and net change (percent, 1 dp). */
  busiestHour: { start: string; rangePercent: string; changePercent: string; trades: number } | null;
}

const PHASE_RULES = { bigMove: 20, smallMove: 5, busier: 1.5, newBuyerMajority: 50, imbalance: 1.2 } as const;

/** Squared sqrtPriceX96 (proportional to the price, or to its inverse, depending on the token's side). */
const sq = (s: bigint) => s * s;

export function marketRead(
  db: Db,
  plan: IndexPlan,
  input: { toBlock: number; at: number; supply: bigint; priceChange24hPercent: string | null; volume24hEth: string; previousVolume24hEth: string | null },
): MarketRead {
  const { toBlock, at, supply } = input;
  const since = at - 86_400;
  const protocol = protocolAddresses(plan);
  const trades = db
    .prepare(
      `SELECT t.tx_hash AS tx, t.side AS side, t.quote_gross AS gross, t.quote_net AS net, t.sqrt_price_x96 AS sqrt, k.timestamp AS ts
       FROM trades t JOIN blocks k ON k.block_number = t.block_number WHERE t.block_number <= ? AND k.timestamp > ? ORDER BY t.block_number, t.log_index`,
    )
    .all(toBlock, since) as { tx: string; side: 'buy' | 'sell'; gross: string; net: string; sqrt: string; ts: number }[];

  // Who traded: the non-protocol address with a net token gain (buy) or loss (sell) in the transaction.
  const netInTx = db.prepare("SELECT args FROM logs WHERE stream = 'token:Transfer' AND tx_hash = ?");
  const party = (tx: string, side: 'buy' | 'sell'): string | null => {
    const net = new Map<string, bigint>();
    for (const { args } of netInTx.all(tx) as { args: string }[]) {
      const a = JSON.parse(args) as { from: string; to: string; value: string };
      net.set(a.from, (net.get(a.from) ?? 0n) - BigInt(a.value));
      net.set(a.to, (net.get(a.to) ?? 0n) + BigInt(a.value));
    }
    const cands = [...net.entries()].filter(([a, v]) => !protocol.has(a) && (side === 'buy' ? v > 0n : v < 0n)).sort((x, y) => x[0].localeCompare(y[0]));
    return cands[0]?.[0] ?? null;
  };
  const firstSeen = db.prepare(
    `SELECT MIN(k.timestamp) AS ts FROM logs l JOIN blocks k ON k.block_number = l.block_number
     WHERE l.stream = 'token:Transfer' AND l.block_number <= ? AND json_extract(l.args, '$.to') = ?`,
  );
  const isNew = (a: string) => {
    const r = firstSeen.get(toBlock, a) as { ts: number | null } | undefined;
    return r?.ts != null && r.ts > at - NEW_WALLET_SECONDS;
  };

  let buyEth = 0n, sellEth = 0n, newBuyEth = 0n;
  const sellers = new Set<string>();
  for (const t of trades) {
    const who = party(t.tx, t.side);
    if (t.side === 'buy') {
      buyEth += BigInt(t.gross);
      if (who && isNew(who)) newBuyEth += BigInt(t.gross);
    } else {
      sellEth += BigInt(t.net);
      if (who) sellers.add(who);
    }
  }
  let profitTakers = 0, exits = 0;
  for (const s of [...sellers].sort()) {
    const st = walletStory(db, plan, s, toBlock, supply);
    if (st.multiple !== null && Number(st.multiple) >= PROFIT_MULTIPLE) profitTakers++;
    if (st.exited) exits++;
  }

  // Top 10 holders that are new.
  const bal = new Map<string, bigint>();
  for (const { args } of db.prepare("SELECT args FROM logs WHERE stream = 'token:Transfer' AND block_number <= ?").all(toBlock) as { args: string }[]) {
    const a = JSON.parse(args) as { from: string; to: string; value: string };
    bal.set(a.from, (bal.get(a.from) ?? 0n) - BigInt(a.value));
    bal.set(a.to, (bal.get(a.to) ?? 0n) + BigInt(a.value));
  }
  const top10 = [...bal.entries()]
    .filter(([a, v]) => v > 0n && !protocol.has(a))
    .sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : x[0].localeCompare(y[0])))
    .slice(0, 10);
  const top10New = top10.filter(([a]) => isNew(a)).length;

  // Busiest hour: widest price range over hours [since + k·3600, +3600), starting from the price before the hour.
  let busiest: MarketRead['busiestHour'] = null;
  const before = db
    .prepare('SELECT t.sqrt_price_x96 AS sqrt FROM trades t JOIN blocks k ON k.block_number = t.block_number WHERE t.block_number <= ? AND k.timestamp <= ? ORDER BY t.block_number DESC, t.log_index DESC LIMIT 1')
    .get(toBlock, since) as { sqrt: string } | undefined;
  let last = before ? BigInt(before.sqrt) : null;
  let bestRange = -1n;
  for (let h = 0; h < 24; h++) {
    const start = since + h * 3600;
    const inHour = trades.filter((t) => t.ts > start && t.ts <= start + 3600);
    if (inHour.length === 0) continue;
    const s = [...(last === null ? [] : [last]), ...inHour.map((t) => BigInt(t.sqrt))];
    const open = s[0]!;
    const close = s[s.length - 1]!;
    last = close;
    const lo = s.reduce((a, b) => (b < a ? b : a));
    const hi = s.reduce((a, b) => (b > a ? b : a));
    // Price (quote per token) ∝ sqrt² when the token is currency0 and ∝ 1/sqrt² when it is currency1; either way the
    // highest price ÷ the lowest − 1 equals hi² ÷ lo² − 1.
    const range = ((sq(hi) - sq(lo)) * 10n ** 6n) / sq(lo);
    if (range > bestRange) {
      bestRange = range;
      const change = plan.tokenIsCurrency0 ? ratioToFixed((sq(close) - sq(open)) * 100n, sq(open), 1) : ratioToFixed((sq(open) - sq(close)) * 100n, sq(close), 1);
      busiest = { start: new Date(start * 1000).toISOString(), rangePercent: ratioToFixed(range * 100n, 10n ** 6n, 1), changePercent: change, trades: inHour.length };
    }
  }

  // Phase (fixed rules).
  const c = input.priceChange24hPercent === null ? null : Number(input.priceChange24hPercent);
  const share = buyEth > 0n ? Number(ratioToFixed(newBuyEth * 100n, buyEth, 0)) : null;
  const ratio = input.previousVolume24hEth !== null && Number(input.previousVolume24hEth) > 0 ? Number(input.volume24hEth) / Number(input.previousVolume24hEth) : null;
  let phase: Phase;
  if (c === null) phase = 'too-early';
  else if (c >= PHASE_RULES.bigMove) phase = 'momentum';
  else if (c <= -PHASE_RULES.bigMove) phase = 'sell-off';
  else if (Math.abs(c) < PHASE_RULES.smallMove && (ratio === null || ratio < PHASE_RULES.busier)) phase = 'quiet';
  else if (Number(buyEth) > Number(sellEth) * PHASE_RULES.imbalance) phase = 'accumulation';
  else if (Number(sellEth) > Number(buyEth) * PHASE_RULES.imbalance) phase = c >= 0 ? 'profit-taking' : 'distribution';
  else phase = 'balanced';

  return {
    methodology: MARKET_READ_METHODOLOGY,
    phase,
    buys24hEth: unitsToFixed(buyEth, plan.quoteDecimals, 6),
    sells24hEth: unitsToFixed(sellEth, plan.quoteDecimals, 6),
    newBuyerSharePercent: share === null ? null : String(share),
    sellers24h: sellers.size,
    profitTakers24h: profitTakers,
    exits24h: exits,
    top10New48h: top10New,
    busiestHour: busiest,
  };
}
