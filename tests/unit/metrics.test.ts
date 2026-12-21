import { describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { computeMetrics, parseUnits, renderMetrics } from '../../src/metrics/market.js';
import { buildPoolModel, buyToPrice, grossForNet, midPriceRaw, replaySwaps, sellCeiling, sellToPrice, simulateBuy, simulateSell, taxOn, type PoolModel } from '../../src/metrics/pool.js';
import { toUsd, usdAt } from '../../src/metrics/usd.js';
import { planToJson, type IndexPlan } from '../../src/indexer/plan.js';
import { getSqrtPriceAtTick, MAX_TICK } from '../../src/protocols/uniswap-v4/math.js';
import { liquidityMapFrom, simulateSwap } from '../../src/protocols/uniswap-v4/swap.js';
import { getMeta, openDb, setMeta, type Db } from '../../src/store/db.js';
import { isqrt, ratioToFixed } from '../../src/util/decimal.js';
import { fixture, KELD_PLAN, syncFixture } from './helpers/keldFixture.js';

const E18 = 10n ** 18n;
const Q96 = 2n ** 96n;

describe('decimal helpers', () => {
  it('isqrt is the exact floor square root, for small and 256-bit inputs', () => {
    for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 30n, 2n ** 255n - 19n, (2n ** 128n - 1n) ** 2n]) {
      const r = isqrt(n);
      expect(r * r <= n && (r + 1n) * (r + 1n) > n).toBe(true);
    }
  });

  it('ratioToFixed rounds half away from zero and keeps the sign', () => {
    expect(ratioToFixed(1n, 3n, 4)).toBe('0.3333');
    expect(ratioToFixed(2n, 3n, 4)).toBe('0.6667');
    expect(ratioToFixed(-1n, 8n, 2)).toBe('-0.13');
    expect(ratioToFixed(5n, 1n, 0)).toBe('5');
    expect(ratioToFixed(-1n, 1000n, 2)).toBe('0.00');
  });

  it('parseUnits accepts plain decimals only', () => {
    expect(parseUnits('0.05', 18)).toBe(5n * 10n ** 16n);
    expect(parseUnits('1', 18)).toBe(E18);
    for (const bad of ['-1', '1e18', '0', '.5', '1.0000000000000000001', 'abc']) expect(() => parseUnits(bad, 18)).toThrow();
  });
});

describe('Clanker tax arithmetic', () => {
  const rate = 1_000_000n;
  const scale = 100_000_000n;
  it('tax is floor(gross / 100) at 1%', () => {
    expect(taxOn(99n, rate, scale)).toBe(0n);
    expect(taxOn(100n, rate, scale)).toBe(1n);
    expect(taxOn(E18, rate, scale)).toBe(E18 / 100n);
  });
  it('grossForNet is the smallest gross whose remainder after tax covers net', () => {
    for (const net of [1n, 99n, 100n, 12345678901234567n, E18]) {
      const g = grossForNet(net, rate, scale);
      expect(g - taxOn(g, rate, scale)).toBeGreaterThanOrEqual(net);
      expect(g - 1n - taxOn(g - 1n, rate, scale)).toBeLessThan(net);
    }
  });
});

/** A hand-checkable pool: ETH is currency0, the token currency1, one full-range position of 1e18 liquidity at price 1. */
function toyModel(): PoolModel {
  const plan: IndexPlan = { ...KELD_PLAN, initialSqrtPriceX96: Q96, initialTick: 0 };
  const lower = -887200;
  const positions = [{ tickLower: lower, tickUpper: -lower, liquidityDelta: E18 }];
  return { plan, block: 1, state: { sqrtPriceX96: Q96, tick: 0, liquidity: E18 }, map: liquidityMapFrom(200, positions), positions };
}

describe('pool model on a hand-checkable pool', () => {
  it('mid price is 1 ETH per token', () => {
    expect(midPriceRaw(toyModel())).toEqual({ numerator: 2n ** 192n, denominator: 2n ** 192n });
  });

  it('+4% depth: ETH into the pool equals L × (√1.04 − 1), and the buyer also pays 1% tax', () => {
    const m = toyModel();
    const r = buyToPrice(m, 104n, 100n);
    // Constant liquidity: Δx = L·(1/√P_new − 1/√P_old). Token price ×1.04 ⇒ √P (ETH/token reciprocal) ÷ √1.04.
    const expected = (E18 * (isqrt(104n * 10n ** 34n) - 10n ** 18n)) / 10n ** 18n; // L·(√1.04 − 1), L = 1e18
    expect(r.hitLimit).toBe(true);
    expect(r.quoteNet - expected <= 2n && expected - r.quoteNet <= 2n).toBe(true);
    expect(r.quoteGross).toBe(grossForNet(r.quoteNet, 1_000_000n, 100_000_000n));
    // the price really is 4% higher (within rounding of the integer sqrt)
    const after = midPriceRaw({ ...m, state: r.after });
    expect(Number(ratioToFixed(after.numerator, after.denominator, 6))).toBeCloseTo(1.04, 5);
  });

  it('−4% depth sells tokens and pays out ETH, less 1% tax', () => {
    const r = sellToPrice(toyModel(), 96n, 100n);
    const expected = E18 - (E18 * isqrt(96n * 10n ** 34n)) / 10n ** 18n; // L·(1 − √0.96)
    expect(r.quoteGross - expected <= 2n && expected - r.quoteGross <= 2n).toBe(true);
    expect(r.quoteTax).toBe(r.quoteGross / 100n);
    expect(r.quoteNet).toBe(r.quoteGross - r.quoteTax);
  });

  it('a buy of 0.01 ETH matches the constant-product formula', () => {
    const r = simulateBuy(toyModel(), E18 / 100n);
    expect(r.quoteTax).toBe(E18 / 10000n);
    // y_out = L·(√P_old − √P_new) with x_in = net; for L = 1e18 at P = 1: y_out = x·L/(L + x)
    const x = r.quoteNet;
    const ideal = (x * E18) / (E18 + x);
    expect(ideal - r.tokensOut >= 0n && ideal - r.tokensOut <= 2n).toBe(true);
  });

  it('selling the tokens just bought returns less ETH (tax both ways, never a profit)', () => {
    const m = toyModel();
    const b = simulateBuy(m, E18 / 10n);
    const s = simulateSell({ ...m, state: b.after }, b.tokensOut);
    expect(s.quoteNet).toBeLessThan(b.quoteGross);
  });

  it('sell ceiling drains the full-range position down to the price limit', () => {
    const r = sellCeiling(toyModel());
    expect(r.hitLimit).toBe(true);
    // all ETH the position holds at price 1: L·(1 − √P_min) ≈ L
    expect(r.quoteGross).toBeLessThanOrEqual(E18);
    expect(r.quoteGross).toBeGreaterThan(E18 - 10n ** 12n);
  });

  it('a swap crosses an initialised tick and changes liquidity there', () => {
    const map = liquidityMapFrom(200, [
      { tickLower: -887200, tickUpper: 887200, liquidityDelta: E18 },
      { tickLower: 200, tickUpper: 400, liquidityDelta: E18 },
    ]);
    const r = simulateSwap({ sqrtPriceX96: Q96, tick: 0, liquidity: E18 }, map, { zeroForOne: false, amountSpecified: -E18, sqrtPriceLimitX96: getSqrtPriceAtTick(300) });
    expect(r.ticksCrossed).toBe(1);
    expect(r.state.liquidity).toBe(2n * E18);
    expect(r.state.tick).toBe(300); // exactly at tick 300's price
    expect(getSqrtPriceAtTick(MAX_TICK)).toBeGreaterThan(r.state.sqrtPriceX96);
  });
});

describe('pool model on real KELD history (recorded)', () => {
  async function load(): Promise<Db> {
    const db = openDb(':memory:');
    await syncFixture(db);
    return db;
  }

  it('replays every recorded swap exactly, as exact-input swaps', async () => {
    const db = await load();
    const swaps = fixture.logs.filter((l) => l.topics[0] === '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f').length;
    const r = replaySwaps(db, KELD_PLAN, Number(fixture.target.number));
    expect(swaps).toBe(64);
    expect(r).toEqual({ swaps, exact: swaps, exactInput: swaps, exactOutput: 0, mismatches: [] });
  });

  it('the modelled state equals the pool state read onchain at the fixture block', async () => {
    const db = await load();
    const m = buildPoolModel(db, KELD_PLAN, Number(fixture.target.number));
    expect(m.state).toEqual({ sqrtPriceX96: BigInt(fixture.poolState.sqrtPriceX96), tick: fixture.poolState.tick, liquidity: BigInt(fixture.poolState.liquidity) });
    expect(m.positions).toEqual([{ tickLower: -887200, tickUpper: 197000, liquidityDelta: 52773175673615602515063n }]);
  });

  it('computes VERIFIED metrics with every check passing; the sell ceiling equals net ETH paid in, less rounding', async () => {
    const db = await load();
    const m = computeMetrics(db);
    expect(m.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(m.status).toBe('VERIFIED');
    expect(m.usd).toBeNull();
    expect(BigInt(m.sellCeiling.roundingRemainder)).toBeGreaterThanOrEqual(0n);
    expect(BigInt(m.sellCeiling.roundingRemainder)).toBeLessThanOrEqual(2n * BigInt(m.replay.swaps));
    expect(m.depth.map((d) => d.move)).toEqual(['+2%', '-2%', '+5%', '-5%', '+10%', '-10%']);
    expect(m.impact).toHaveLength(10);
    // bigger trades cost more
    const buys = m.impact.filter((r) => r.side === 'buy').map((r) => Number(r.impactPercent));
    expect([...buys].sort((a, b) => a - b)).toEqual(buys);
    expect(renderMetrics(m)).toContain('Status: VERIFIED');
  });

  it('refuses a block beyond the synced data or before launch', async () => {
    const db = await load();
    expect(() => computeMetrics(db, { toBlock: BigInt(fixture.target.number) + 1n })).toThrow(/only reaches/);
    expect(() => computeMetrics(db, { toBlock: KELD_PLAN.launchBlock - 1n })).toThrow(/before the launch/);
  });

  it('fails the replay check if a stored swap is altered', async () => {
    const db = await load();
    const row = db.prepare("SELECT block_number, log_index, args FROM logs WHERE stream = 'pm:Swap' ORDER BY block_number LIMIT 1 OFFSET 5").get() as { block_number: number; log_index: number; args: string };
    const args = JSON.parse(row.args) as { amount1: string };
    args.amount1 = (BigInt(args.amount1) + 1n).toString();
    db.prepare('UPDATE logs SET args = ? WHERE block_number = ? AND log_index = ?').run(JSON.stringify(args), row.block_number, row.log_index);
    const m = computeMetrics(db);
    expect(m.checks.find((c) => c.id === 'pool-replay-exact')?.status).toBe('fail');
    expect(m.status).toBe('FAILED');
  });
});

describe('USD prices (Chainlink AnswerUpdated)', () => {
  const FEED = { proxy: getAddress('0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70'), aggregator: getAddress('0x05c84a58FE042275b37db038bAAcD15F410c7bB0'), decimals: 8, description: 'ETH / USD', heartbeatSeconds: 1200 };
  const PLAN = { ...KELD_PLAN, usdFeed: FEED };

  function addAnswer(db: Db, block: number, logIndex: number, answer: bigint, updatedAt: number) {
    db.prepare("INSERT INTO logs (block_number, log_index, block_hash, tx_hash, tx_index, address, stream, event, topics, data, args) VALUES (?, ?, '0x', '0x', 0, ?, 'usd:AnswerUpdated', 'AnswerUpdated', '[]', '0x', ?)").run(
      block,
      logIndex,
      FEED.aggregator,
      JSON.stringify({ current: answer.toString(), roundId: '1', updatedAt: String(updatedAt) }),
    );
  }

  it('uses the last update at or before the block and flags staleness by the heartbeat', () => {
    const db = openDb(':memory:');
    addAnswer(db, 100, 0, 150000000000n, 1000);
    addAnswer(db, 200, 3, 148000000000n, 2000);
    addAnswer(db, 200, 1, 147000000000n, 1990);
    db.prepare('INSERT INTO blocks (block_number, block_hash, timestamp) VALUES (?, ?, ?), (?, ?, ?)').run(250, '0x', 2500, 300, '0x', 4000);
    expect(usdAt(db, PLAN, 99)).toBeNull();
    expect(usdAt(db, PLAN, 150)?.answer).toBe(150000000000n);
    const p = usdAt(db, PLAN, 250)!;
    expect(p).toMatchObject({ answer: 148000000000n, block: 200, ageSeconds: 500, fresh: true });
    expect(usdAt(db, PLAN, 300)).toMatchObject({ ageSeconds: 2000, fresh: false });
    expect(usdAt(db, PLAN, 210)).toMatchObject({ ageSeconds: null, fresh: false }); // no stored timestamp: not fresh
    // 0.5 ETH at $1,480.00 = $740.00
    expect(toUsd(E18 / 2n, 18, p)).toBe('740.00');
    expect(usdAt(db, KELD_PLAN, 250)).toBeNull(); // no feed configured
  });

  it('reports DEGRADED (not FAILED) when only the USD price is stale; ETH figures are unchanged', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const before = computeMetrics(db);
    const t = Number(fixture.target.number);
    const ts = Number(fixture.blocks[fixture.target.number]!.timestamp);
    setMeta(db, 'plan', planToJson(PLAN));
    addAnswer(db, t - 5000, 0, 250000000000n, ts - 5000);
    const online = JSON.parse(getMeta(db, 'online_checks')!) as Record<string, unknown>;
    setMeta(db, 'online_checks', JSON.stringify({ ...online, usdFeed: { matches: true, onchain: { answer: '250000000000' }, aggregatorAtTarget: FEED.aggregator } }));
    const m = computeMetrics(db);
    expect(m.status).toBe('DEGRADED');
    expect(m.checks.find((c) => c.id === 'usd-price-fresh')?.status).toBe('fail');
    expect(m.price.quotePerToken).toBe(before.price.quotePerToken);
    expect(m.usd).toMatchObject({ usdPerQuote: '2500.00000000', ageSeconds: 5000, fresh: false });
  });
});
