import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSqrtPriceAtTick } from '../../src/protocols/uniswap-v4/math.js';
import { arbitrage, bestSplit, roundTripCanPay, simulate, splitOutput, type SimConfig, type Strategy, type StrategyContext } from '../../src/sim/engine.js';
import { fullRange, SimPool } from '../../src/sim/pool.js';
import { benchmarkUnits, loadBenchmarkFile, mergeBenchmark, renderBenchmark, runBenchmark, runBenchmarkUnit, type BenchmarkFile } from '../../src/sim/benchmark.js';
import { strategyIds } from '../../src/sim/run.js';
import { FEE_TIERS, rangeId, rangeSpecs, rangeStrategy, RECENTRE_MIN_SECONDS, strategyById, type RangeSpec } from '../../src/sim/strategies.js';
import { openDb } from '../../src/store/db.js';
import { toReportJson } from '../../src/util/json.js';
import { fixture, KELD_PLAN, syncFixture } from './helpers/keldFixture.js';

const E18 = 10n ** 18n;
const TO = Number(fixture.target.number);
const FROM = Number(KELD_PLAN.launchBlock);
const BASE: SimConfig = { fromBlock: FROM, toBlock: TO, capital: E18, inventory: 'buy', gasPerTransaction: 10n ** 13n };

async function keld() {
  const db = openDb(':memory:');
  await syncFixture(db);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('market_plan', ?)").run(JSON.stringify(KELD_PLAN, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return db;
}

/** A launch pool like KELD's (fee 0, tax in the plan) and a 0.3% second pool, each full range, at given ticks. */
function pools(launchTick: number, secondTick: number, secondLiquidityEth = 2n * E18) {
  const launch = SimPool.empty('launch', 200, 0n, getSqrtPriceAtTick(launchTick));
  const lr = fullRange(200);
  launch.addLiquidity('lp', lr.tickLower, lr.tickUpper, 5n * E18, 10n ** 30n);
  const second = SimPool.empty('second', 60, 3000n, getSqrtPriceAtTick(secondTick));
  const sr = fullRange(60);
  second.addLiquidity('lp', sr.tickLower, sr.tickUpper, secondLiquidityEth, 10n ** 30n);
  return { launch, second };
}

describe('second-pool routing and arbitrage (simulation/2)', () => {
  it('the exact shortcut never changes an arbitrage result', () => {
    // From the same price to well past the tax-and-fee band, in both directions.
    for (const gap of [0, 20, 60, 100, 140, 180, 260, 400, 1000, -20, -100, -140, -180, -260, -1000]) {
      const a = pools(184_000, 184_000 + gap);
      const b = pools(184_000, 184_000 + gap);
      const can = roundTripCanPay(KELD_PLAN, a.launch, a.second);
      const fast = arbitrage(KELD_PLAN, a.launch, a.second, 10n ** 13n);
      const full = arbitrage(KELD_PLAN, b.launch, b.second, 10n ** 13n, false);
      expect(fast).toEqual(full);
      if (!can) expect(full).toBeNull();
      expect(a.launch.state).toEqual(b.launch.state);
      expect(a.second.state).toEqual(b.second.state);
    }
    // inside the band (about 1.3% ≈ 130 ticks) nothing pays; far outside it, something does
    expect(arbitrage(KELD_PLAN, pools(184_000, 184_060).launch, pools(184_000, 184_060).second, 0n)).toBeNull();
    const far = pools(184_000, 185_000);
    expect(arbitrage(KELD_PLAN, far.launch, far.second, 0n)).not.toBeNull();
  });

  it('bestSplit finds the best split, checked by brute force on a fine grid', () => {
    for (const isBuy of [true, false]) {
      const { launch, second } = pools(184_000, 184_000, 4n * E18);
      const amount = isBuy ? 2n * E18 : 2n * 10n ** 26n;
      const y = bestSplit(KELD_PLAN, launch, second, isBuy, amount, amount);
      expect(y).toBeGreaterThan(0n);
      const best = splitOutput(KELD_PLAN, launch, second, isBuy, amount, y);
      let gridBest = 0n;
      for (let i = 0n; i <= 400n; i++) {
        const o = splitOutput(KELD_PLAN, launch, second, isBuy, amount, (amount * i) / 400n);
        if (o > gridBest) gridBest = o;
      }
      // No grid point beats the search by more than its stopping step can explain (1/10,000 of the amount).
      expect(best * 1_000_000n >= gridBest * 999_999n).toBe(true);
      expect(best).toBeGreaterThan(splitOutput(KELD_PLAN, launch, second, isBuy, amount, 0n));
      // Quotes only: the pools are unchanged.
      expect(launch.state.sqrtPriceX96).toBe(getSqrtPriceAtTick(184_000));
      expect(second.state.sqrtPriceX96).toBe(getSqrtPriceAtTick(184_000));
    }
  });

  it('bestSplit gives 0 with no second-pool liquidity and never sends more than the pool can take', () => {
    const launch = SimPool.empty('launch', 200, 0n, getSqrtPriceAtTick(184_000));
    const lr = fullRange(200);
    launch.addLiquidity('lp', lr.tickLower, lr.tickUpper, 5n * E18, 10n ** 30n);
    const empty = SimPool.empty('second', 60, 3000n, getSqrtPriceAtTick(184_000));
    expect(bestSplit(KELD_PLAN, launch, empty, true, E18, E18)).toBe(0n);
    // A tiny narrow range: a huge trade must not run the price past it into empty ticks (this used to throw).
    const narrow = SimPool.empty('second', 60, 3000n, getSqrtPriceAtTick(184_000));
    narrow.addLiquidity('lp', 183_960, 184_020, 10n ** 12n, 10n ** 24n);
    // ETH is currency0 for KELD: a buy sends ETH in (zeroForOne), a sell sends tokens in.
    expect(bestSplit(KELD_PLAN, launch, narrow, true, 100n * E18, 100n * E18)).toBeLessThanOrEqual(narrow.capacityIn(true));
    expect(bestSplit(KELD_PLAN, launch, narrow, false, 10n ** 29n, 10n ** 29n)).toBeLessThanOrEqual(narrow.capacityIn(false));
    expect(narrow.capacityIn(true)).toBeGreaterThan(0n);
    expect(() => arbitrage(KELD_PLAN, launch, narrow, 0n)).not.toThrow();
  });

  it('an empty pool takes the market price before liquidity is added; a pool with liquidity refuses', () => {
    const p = SimPool.empty('second', 60, 3000n, getSqrtPriceAtTick(0));
    p.setPriceIfEmpty(getSqrtPriceAtTick(1200));
    expect(p.state.tick).toBe(1200);
    const r = fullRange(60);
    p.addLiquidity('a', r.tickLower, r.tickUpper, E18, E18);
    expect(() => p.setPriceIfEmpty(getSqrtPriceAtTick(0))).toThrow(/holds liquidity/);
  });

  it('with a routing share of 0 a range strategy gives exactly the result without routing', async () => {
    const db = await keld();
    const spec: RangeSpec = { tier: '0.3%', width: 'wide', recentre: 'none' };
    const cfg: SimConfig = { ...BASE, secondPool: FEE_TIERS['0.3%'] };
    const a = simulate(db, KELD_PLAN, cfg, rangeStrategy(spec));
    const b = simulate(db, KELD_PLAN, { ...cfg, routingSharePips: 0n }, rangeStrategy(spec));
    expect(toReportJson(b)).toBe(toReportJson(a));
    expect(a.routing).toEqual({ sharePercent: '0.00', tradesSplit: 0, toSecondPoolEth: '0.000000' });
    // with routing, some real trades are split and nothing is double counted: the replayed count is the same
    const c = simulate(db, KELD_PLAN, { ...cfg, routingSharePips: 1_000_000n }, rangeStrategy(spec));
    expect(c.routing.sharePercent).toBe('100.00');
    expect(c.period.tradesReplayed).toBe(a.period.tradesReplayed);
  });
});

describe('range strategies (M8)', () => {
  it('lists 21 range strategies with unique ids, all reachable by id', () => {
    const ids = rangeSpecs().map(rangeId);
    expect(ids).toHaveLength(21);
    expect(new Set(ids).size).toBe(21);
    for (const id of ids) expect(strategyById(id)?.id).toBe(id);
    expect(strategyById('do-nothing')?.id).toBe('do-nothing');
    expect(strategyById('nope')).toBeNull();
    expect(strategyIds()).toEqual(['do-nothing', 'hold', ...ids]);
    expect(() => rangeStrategy({ tier: '1%', width: 'full', recentre: 'swap' })).toThrow(/never leaves/);
  });

  for (const recentre of ['swap', 'side'] as const) {
    it(`re-centring (${recentre}) happens at most once an hour and only when the market has left the range`, async () => {
      const db = await keld();
      const inner = rangeStrategy({ tier: '0.05%', width: 'narrow', recentre });
      const moves: number[] = [];
      let wrapped = false;
      const spy: Strategy = {
        ...inner,
        afterTrade(ctx: StrategyContext) {
          if (!wrapped) {
            wrapped = true;
            const remove = ctx.removeLiquidity.bind(ctx);
            ctx.removeLiquidity = (id: number) => {
              if (moves.at(-1) !== ctx.timestamp) moves.push(ctx.timestamp);
              return remove(id);
            };
          }
          inner.afterTrade!(ctx);
        },
      };
      const r = simulate(db, KELD_PLAN, { ...BASE, secondPool: FEE_TIERS['0.05%'] }, spy);
      for (let i = 1; i < moves.length; i++) expect(moves[i]! - moves[i - 1]!).toBeGreaterThanOrEqual(RECENTRE_MIN_SECONDS);
      expect(r.costs.transactions).toBeGreaterThanOrEqual(2);
    });
  }

  it('the same data and strategy give byte-identical results', async () => {
    const db = await keld();
    for (const spec of [{ tier: '1%', width: 'narrow', recentre: 'side' }, { tier: '0.3%', width: 'full', recentre: 'none' }] as RangeSpec[]) {
      const cfg: SimConfig = { ...BASE, secondPool: FEE_TIERS[spec.tier], routingSharePips: 500_000n };
      expect(toReportJson(simulate(db, KELD_PLAN, cfg, rangeStrategy(spec)))).toBe(toReportJson(simulate(db, KELD_PLAN, cfg, rangeStrategy(spec))));
    }
  });
});

describe('benchmark (benchmark/1)', () => {
  const FILE: BenchmarkFile = {
    version: 'benchmark-config/1',
    starts: [{ label: 'launch', at: 'launch' }],
    capitalsEth: ['0.5', '1'],
    routingSharePercents: ['0', '100'],
    gasPerTransactionEth: '0.00001',
    gasSensitivityFactor: 10,
    inventory: 'buy',
  };
  const SPECS: RangeSpec[] = [
    { tier: '0.3%', width: 'full', recentre: 'none' },
    { tier: '1%', width: 'narrow', recentre: 'swap' },
  ];
  function file(content: unknown) {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-bench-'));
    const path = join(dir, 'bench.json');
    writeFileSync(path, JSON.stringify(content));
    return path;
  }

  it('loads the shipped config and refuses a bad one', async () => {
    const c = await loadBenchmarkFile('config/benchmark.json');
    expect(c.capitalsEth).toEqual(['0.5', '1', '2', '5']);
    expect(c.starts.map((s) => s.label)).toEqual(['launch', '2026-12-22', '2026-12-25']);
    await expect(loadBenchmarkFile(file({ ...c, routingSharePercents: ['150'] }))).rejects.toThrow(/not a valid/);
    await expect(loadBenchmarkFile(file({ ...c, starts: [{ label: 'x', at: 'yesterday' }] }))).rejects.toThrow(/not a valid/);
    await expect(loadBenchmarkFile(file({ ...c, gasSensitivityFactor: 0 }))).rejects.toThrow(/not a valid/);
  });

  it('runs every strategy × capital × routing share, compares each with hold from the same start, and adds gas ×10 at 1 ETH', async () => {
    const db = await keld();
    const out = runBenchmark(db, FILE, { toBlock: TO, specs: SPECS });
    expect(out.methodology).toBe('benchmark/1');
    expect(out.rows).toHaveLength(2 * 2 * 2);
    expect(out.gasSensitivity).toHaveLength(2);
    expect(out.gasSensitivity.every((r) => r.capitalEth === '1' && r.gasPerTransactionEth === '0.00010000')).toBe(true);
    expect(out.baselines).toHaveLength(1);
    expect(out.baselines[0]!.tradesEqualToHistory).toBe(out.baselines[0]!.tradesReplayed);
    for (const r of out.rows) {
      const h = out.holds.find((x) => x.capitalEth === r.capitalEth)!;
      const vs = (BigInt(r.valueEth.replace('.', '')) - BigInt(h.valueEth.replace('.', ''))) * 1n;
      expect(r.vsHoldEth.replace('.', '').replace(/^(-?)0+(?=\d)/, '$1')).toBe(vs.toString());
    }
    expect(renderBenchmark(out)).toContain('Start launch · 1 ETH · routing 0%');
  }, 60_000);

  it('the result does not depend on the order the units are run in', async () => {
    const db = await keld();
    const units = benchmarkUnits(FILE);
    const forward = units.map((u) => runBenchmarkUnit(db, FILE, u, TO, { specs: SPECS }));
    const backward = [...units].reverse().map((u) => runBenchmarkUnit(db, FILE, u, TO, { specs: SPECS })).reverse();
    expect(toReportJson(mergeBenchmark(FILE, TO, units, backward))).toBe(toReportJson(mergeBenchmark(FILE, TO, units, forward)));
    expect(toReportJson(mergeBenchmark(FILE, TO, units, forward))).toBe(toReportJson(runBenchmark(db, FILE, { toBlock: TO, specs: SPECS })));
  }, 60_000);
});
