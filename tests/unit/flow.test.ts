import { describe, expect, it } from 'vitest';
import { fetchGeckoTerminalPool, type FetchLike } from '../../src/crosscheck/geckoterminal.js';
import { codeKind, fetchTradeSenders } from '../../src/indexer/enrich.js';
import { computeMetrics } from '../../src/metrics/market.js';
import { closes, logTokenPrice, markouts, stdev, usdAnswerAt, volatility, volumeWindows, type TradeRow } from '../../src/metrics/flow.js';
import { openDb, setMeta } from '../../src/store/db.js';
import { fixture, KELD_PLAN, syncFixture } from './helpers/keldFixture.js';
import { fakeHistory } from './helpers/fakeChain.js';

const E18 = 10n ** 18n;
const Q96 = 1n << 96n;

/** sqrtPriceX96 for a token (currency1) price of `p` ETH per token, both 18 decimals: price = 2^192 / s² ⇒ s = 2^96 / √p. */
const sqrtForPrice = (num: bigint, den: bigint) => {
  // s = Q96 · √(den/num)
  const x = (Q96 * Q96 * den) / num;
  let r = 1n << 100n;
  for (let i = 0; i < 200; i++) r = (r + x / r) >> 1n;
  return r;
};

function trade(p: Partial<TradeRow> & { timestamp: number; side: 'buy' | 'sell' }): TradeRow {
  return {
    block: p.timestamp,
    logIndex: 0,
    txHash: `0x${p.timestamp.toString(16).padStart(64, '0')}`,
    quoteGross: E18,
    quoteNet: (E18 * 99n) / 100n,
    quoteTax: E18 / 100n,
    tokens: E18,
    sqrtPriceX96: Q96,
    sender: '0xs',
    executor: '0xrouter',
    swapSender: '0xrouter',
    ...p,
  };
}

describe('account code kinds', () => {
  it('distinguishes plain accounts, EIP-7702 delegations and contracts', () => {
    expect(codeKind(undefined)).toBe('account');
    expect(codeKind('0x')).toBe('account');
    expect(codeKind(`0xef0100${'ab'.repeat(20)}`)).toBe('delegated');
    expect(codeKind(`0xef0100${'ab'.repeat(21)}`)).toBe('contract');
    expect(codeKind('0x6080604052')).toBe('contract');
  });
});

describe('trade senders', () => {
  it('fail closed when a transaction is in a different block than its swap log', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    db.prepare('DELETE FROM txs').run();
    const tampered = fixture.logs.map((l) => ({ ...l, blockHash: `0x${'99'.repeat(32)}` as `0x${string}` }));
    await expect(fetchTradeSenders(db, fakeHistory(tampered, { txs: fixture.txs }), () => {})).rejects.toThrow(/but its swap log is in block/);
  });
});

describe('USD series lookup', () => {
  it('returns the last answer at or before the block', () => {
    const s = { blocks: [10, 20, 20, 30], logIndexes: [0, 1, 2, 0], answers: [1n, 2n, 3n, 4n], decimals: 8 };
    expect(usdAnswerAt(s, 9)).toBeNull();
    expect(usdAnswerAt(s, 10)).toBe(1n);
    expect(usdAnswerAt(s, 25)).toBe(3n);
    expect(usdAnswerAt(s, 1000)).toBe(4n);
  });
});

describe('volume windows', () => {
  it('counts trades strictly after the window start, with USD at each trade block', () => {
    const now = 10 * 86_400;
    const trades = [
      trade({ timestamp: now - 86_400, side: 'buy' }), // exactly 24h before: outside 24h
      trade({ timestamp: now - 3600, side: 'sell', sender: '0xa' }),
      trade({ timestamp: now - 60, side: 'buy', sender: '0xa', quoteGross: 2n * E18 }),
    ];
    const wallets = new Map(trades.map((t, i) => [t.txHash, i === 0 ? '0xw0' : '0xw1']));
    const usd = { blocks: [0, now - 1000], logIndexes: [0, 0], answers: [100_000_000_000n, 200_000_000_000n], decimals: 8 };
    const [d, , , all] = volumeWindows(trades, wallets, now, KELD_PLAN, usd);
    expect(d).toMatchObject({ window: '24h', trades: 2, buys: 1, sells: 1, quoteGross: '3.000000000000000000', uniqueSenders: 1, uniqueWallets: 1 });
    // 1 ETH at $1,000 (sell, before the update) + 2 ETH at $2,000
    expect(d!.usdGross).toBe('5000.00');
    expect(all).toMatchObject({ window: 'all', trades: 3, usdGross: '6000.00', uniqueWallets: 2 });
  });
});

describe('volatility', () => {
  it('log price of the token from sqrtPriceX96 (token = currency1)', () => {
    expect(logTokenPrice(Q96, false)).toBeCloseTo(0, 12);
    expect(logTokenPrice(sqrtForPrice(1n, 4n), false)).toBeCloseTo(Math.log(0.25), 9);
  });

  it('carries the last price through empty buckets', () => {
    const t = [trade({ timestamp: 150, side: 'buy', sqrtPriceX96: sqrtForPrice(2n, 1n) })];
    expect(closes(t, 0, 400, 100, 0, false).map((x) => x.toFixed(6))).toEqual(['0.000000', (Math.log(2)).toFixed(6), Math.log(2).toFixed(6), Math.log(2).toFixed(6)]);
  });

  it('a price that alternates ×2 and ÷2 every hour has hourly volatility ln 2 · √(n/(n−1))', () => {
    const trades: TradeRow[] = [];
    for (let h = 0; h < 48; h++) trades.push(trade({ timestamp: h * 3600 + 1800, side: 'buy', sqrtPriceX96: h % 2 ? Q96 : sqrtForPrice(2n, 1n) }));
    const [hourly7d] = volatility(trades, 0, 48 * 3600, 0, false);
    // returns: +ln2, −ln2, … (48 of them, mean 0 ⇒ sample sd = ln2·√(48/47))
    expect(hourly7d!.returns).toBe(48);
    expect(Number(hourly7d!.stdevPercent)).toBeCloseTo(Math.log(2) * Math.sqrt(48 / 47) * 100, 3);
    expect(stdev([1])).toBeNull();
  });
});

describe('markouts', () => {
  it('buy: (mid later − price paid) / price paid; sell: (price received − mid later) / price received', () => {
    const p2 = sqrtForPrice(2n, 1n); // mid = 2 ETH per token
    const trades = [
      trade({ timestamp: 0, side: 'buy', quoteGross: E18, tokens: E18, sqrtPriceX96: Q96 }), // paid 1 per token
      trade({ timestamp: 100, side: 'sell', quoteNet: 4n * E18, tokens: E18, sqrtPriceX96: Q96 }), // received 4 per token
      trade({ timestamp: 200, side: 'buy', quoteGross: E18 / 1000n, tokens: E18 / 1000n, sqrtPriceX96: p2 }), // paid 1, moves mid to 2
      trade({ timestamp: 99_900, side: 'buy', sqrtPriceX96: p2 }), // its 5-minute horizon is after the report time
    ];
    const m = markouts(trades, 100_000, false);
    const get = (h: string, side: string) => m.find((x) => x.horizon === h && x.side === side)!;
    // 5 minutes after each of the first three trades the mid is 2: buys at 1 ⇒ +100%, the sell at 4 ⇒ 1 − 2/4 = +50%
    expect(get('5m', 'buy')).toMatchObject({ trades: 2, medianPercent: '100.0000', weightedMeanPercent: '100.0000', positiveShare: '100.00' });
    expect(get('5m', 'sell')).toMatchObject({ trades: 1, medianPercent: '50.0000' });
    expect(get('5m', 'all').trades).toBe(3);
    expect(get('24h', 'buy').trades).toBe(2); // 99,900 + 86,400 > 100,000
  });
});

describe('GeckoTerminal snapshot (cross-check only)', () => {
  const POOL = KELD_PLAN.poolId;
  const body = (address = POOL) => ({
    data: {
      attributes: {
        address,
        base_token_price_usd: '0.0000116319280217523',
        base_token_price_quote_token: '0.000000007902178698',
        quote_token_price_usd: '1471.99',
        reserve_in_usd: '9797.304',
        volume_usd: { h24: '3466.7071448305' },
        transactions: { h24: { buys: 25, sells: 24, unique_traders: 37 } },
      },
    },
  });
  const fake = (status: number, json: unknown): FetchLike => async () => ({ ok: status === 200, status, json: async () => json });
  const now = () => new Date('2026-12-21T23:00:00Z');

  it('parses the pool endpoint', async () => {
    const s = await fetchGeckoTerminalPool(8453, POOL, fake(200, body()), now);
    expect(s).toMatchObject({ ok: true, url: `https://api.geckoterminal.com/api/v2/networks/base/pools/${POOL}`, pool: { priceQuote: '0.000000007902178698', buys24h: 25, uniqueTraders24h: 37 } });
  });

  it('records failures instead of throwing', async () => {
    expect(await fetchGeckoTerminalPool(8453, POOL, fake(429, {}), now)).toMatchObject({ ok: false, error: 'HTTP 429' });
    expect(await fetchGeckoTerminalPool(8453, POOL, fake(200, { data: {} }), now)).toMatchObject({ ok: false, error: 'unexpected response shape' });
    expect(await fetchGeckoTerminalPool(8453, POOL, fake(200, body('0xother')), now)).toMatchObject({ ok: false });
    expect(await fetchGeckoTerminalPool(1, POOL, fake(200, body()), now)).toMatchObject({ ok: false, error: 'no GeckoTerminal network for chain 1' });
    const throwing: FetchLike = async () => {
      throw new Error('network down');
    };
    expect(await fetchGeckoTerminalPool(8453, POOL, throwing, now)).toMatchObject({ ok: false, error: 'network down' });
  });
});

describe('part B metrics on real KELD history (recorded)', () => {
  it('passes every check, with senders and holder kinds from the chain', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const m = computeMetrics(db);
    expect(m.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(m.status).toBe('VERIFIED');
    const all = m.volume.find((v) => v.window === 'all')!;
    expect(all.trades).toBe(64);
    expect(all.missingSenders).toBe(0);
    expect(all.uniqueSenders).toBe(new Set(Object.values(fixture.txs).map((t) => t.from)).size);
    expect(m.markouts.length).toBe(9);
    expect(m.crossCheck).toBeNull();
  });

  it('separates protocol addresses and computes concentration over circulating supply', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const m = computeMetrics(db);
    const h = m.holders;
    expect(h.protocol.map((p) => p.address).sort()).toEqual([KELD_PLAN.hook, KELD_PLAN.poolManager].sort());
    expect(h.counts.holders + h.protocol.length).toBe(h.totalHolders);
    expect(h.counts.accounts + h.counts.delegated + h.counts.contracts).toBe(h.counts.holders);
    expect(h.counts.contracts).toBe(Object.keys(fixture.code).filter((a) => fixture.code[a]!.length !== 48 && a !== KELD_PLAN.hook && a !== KELD_PLAN.poolManager).length);
    // circulating = supply − PoolManager − hook, and the PoolManager balance equals the fixture's balanceOf
    expect(h.protocol.find((p) => p.address === KELD_PLAN.poolManager)!.balance).toBe('450978443.466794'); // 450978443.466793846… rounded to 6 places
    expect(h.top10).toHaveLength(10);
    expect(h.top10[0]!.address).toBe('0xaB5Bda3b3b06c4ca448ae79c6F317d3A2dcdd009');
    // the first trade (0.1 ETH, 20 s after launch) is the only buy in the launch window
    expect(m.holderFacts.launchWindow).toMatchObject({ buys: 1, wallets: 1, tokensBought: '34327227.099859' });
  });

  it('shows GeckoTerminal figures side by side, without changing any metric or the status', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const before = computeMetrics(db);
    const ts = Number(fixture.blocks[fixture.target.number]!.timestamp);
    setMeta(
      db,
      'crosscheck_geckoterminal',
      JSON.stringify({ source: 'geckoterminal', url: 'x', fetchedAt: new Date((ts + 60) * 1000).toISOString(), ok: true, pool: { priceUsd: '1', priceQuote: before.price.quotePerToken, quoteUsd: '1', reserveUsd: '1', volumeUsd24h: '1', buys24h: 1, sells24h: 2, uniqueTraders24h: null } }),
    );
    const m = computeMetrics(db);
    expect(m.status).toBe(before.status);
    expect(m.price).toEqual(before.price);
    expect(m.crossCheck).toMatchObject({ ok: true, secondsAfterBlock: 60 });
    expect(m.crossCheck!.rows[0]).toMatchObject({ item: 'price (ETH per token), Mavren mid price', differencePercent: '0.00' });
  });
});
