import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSqrtPriceAtTick, mulDiv } from '../../src/protocols/uniswap-v4/math.js';
import { simulateSwap, liquidityMapFrom } from '../../src/protocols/uniswap-v4/swap.js';
import { arbitrage, simulate, type SimConfig, type Strategy } from '../../src/sim/engine.js';
import { fullRange, Q96, SimPool } from '../../src/sim/pool.js';
import { loadSimulationFile, runSimulation } from '../../src/sim/run.js';
import { doNothing, hold } from '../../src/sim/strategies.js';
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
  return db;
}

describe('swap maths reports the fee of each step (M7)', () => {
  it('a zero-fee swap reports no fee steps; a 0.3% swap reports fees that add up to amount in minus amount used', () => {
    const map = liquidityMapFrom(60, [{ ...fullRange(60), liquidityDelta: 10n ** 21n }]);
    const state = { sqrtPriceX96: Q96, tick: 0, liquidity: 10n ** 21n };
    expect(simulateSwap(state, map, { zeroForOne: true, amountSpecified: -E18 }).steps).toEqual([]);
    const r = simulateSwap(state, map, { zeroForOne: true, amountSpecified: -E18, feePips: 3000n });
    // computeSwapStep (exact in, target not reached): fee = amount remaining − amount the price move used (rounded up),
    // which the floor on the amount after fee makes 0.3% of 1e18 or a few wei more.
    expect(r.steps).toHaveLength(1);
    expect(r.steps[0]!.liquidity).toBe(10n ** 21n);
    // The price starts exactly on tick 0; a downward swap first crosses it (moving nothing), then trades at tick −1.
    expect(r.steps[0]!.tick).toBe(-1);
    expect(r.steps[0]!.feeAmount - 3n * 10n ** 15n).toBeGreaterThanOrEqual(0n);
    expect(r.steps[0]!.feeAmount - 3n * 10n ** 15n).toBeLessThanOrEqual(2n);
    expect(r.amount0).toBe(-E18); // exact input: the amount in is negative, as in the pool's Swap event
  });
});

describe('SimPool (simulation/1)', () => {
  const r = fullRange(60);

  it('credits fees to the active positions in proportion to their liquidity, rounded down', () => {
    const p = SimPool.empty('t', 60, 3000n, Q96);
    const a = p.addLiquidity('a', r.tickLower, r.tickUpper, 10n * E18, 10n * E18).position;
    const b = p.addLiquidity('b', r.tickLower, r.tickUpper, 30n * E18, 30n * E18).position;
    expect(b.liquidity - a.liquidity * 3n).toBeGreaterThanOrEqual(-3n);
    expect(b.liquidity - a.liquidity * 3n).toBeLessThanOrEqual(3n);
    const fee = p.swap(true, -E18).steps[0]!.feeAmount;
    const L = a.liquidity + b.liquidity;
    const growth = (fee << 128n) / L;
    expect(a.fees0).toBe((growth * a.liquidity) >> 128n);
    expect(b.fees0).toBe((growth * b.liquidity) >> 128n);
    expect(fee - a.fees0 - b.fees0).toBeGreaterThanOrEqual(0n);
    expect(fee - a.fees0 - b.fees0).toBeLessThanOrEqual(2n);
    expect(a.fees1).toBe(0n);
  });

  it('a position outside the price earns nothing; a narrow position at the price earns most of the fee', () => {
    const p = SimPool.empty('t', 60, 3000n, Q96);
    const wide = p.addLiquidity('w', r.tickLower, r.tickUpper, E18, E18).position;
    const above = p.addLiquidity('x', 600, 1200, E18, 0n).position;
    const narrow = p.addLiquidity('n', -60, 60, E18, E18).position;
    p.swap(false, -(10n ** 15n));
    expect(above.fees1).toBe(0n);
    expect(narrow.fees1 > wide.fees1 * 50n).toBe(true);
  });

  it('adding then removing with no trades returns the deposit, short by at most 1 unit of rounding each', () => {
    const p = SimPool.empty('t', 60, 3000n, getSqrtPriceAtTick(1234));
    const { position, used0, used1 } = p.addLiquidity('a', -6000, 6000, 5n * E18, 7n * E18);
    expect(used0 <= 5n * E18 && used1 <= 7n * E18).toBe(true);
    const out = p.removeLiquidity(position.id);
    expect(used0 - out.amount0).toBeGreaterThanOrEqual(0n);
    expect(used0 - out.amount0).toBeLessThanOrEqual(1n);
    expect(used1 - out.amount1).toBeGreaterThanOrEqual(0n);
    expect(used1 - out.amount1).toBeLessThanOrEqual(1n);
    expect(p.state.liquidity).toBe(0n);
  });

  it('amountToMovePrice moves the price by the asked factor', () => {
    const p = SimPool.empty('t', 60, 0n, Q96);
    p.addLiquidity('a', r.tickLower, r.tickUpper, 100n * E18, 100n * E18);
    const before = p.state.sqrtPriceX96;
    const x = p.amountToMovePrice(105n, 100n);
    p.swap(false, -x);
    const ratio = mulDiv(p.state.sqrtPriceX96 * p.state.sqrtPriceX96, 10n ** 9n, before * before);
    expect(ratio >= 1_049_999_999n && ratio <= 1_050_000_001n).toBe(true);
  });
});

describe('arbitrage between the launch pool and a second pool', () => {
  // Launch pool: KELD-like (ETH is currency0, 1% tax each way, no LP fee). Second pool: 0.3%.
  const plan = { ...KELD_PLAN };
  const range = fullRange(60);
  function pools(gapPercent: bigint) {
    const launch = SimPool.empty('launch', 60, 0n, Q96);
    launch.addLiquidity('lp', range.tickLower, range.tickUpper, 100n * E18, 100n * E18);
    const s = mulDiv(Q96, BigInt(Math.round(Math.sqrt(Number(100n + gapPercent) / 100) * 1e9)), 10n ** 9n);
    const second = SimPool.empty('second', 60, 3000n, s);
    second.addLiquidity('lp', range.tickLower, range.tickUpper, 100n * E18, 100n * E18);
    return { launch, second };
  }

  // The profitable route buys on the second pool (no tax) and sells on the launch pool: one 1% tax + 0.3% fee.
  it('does nothing when the gap is inside the cost band (1% < 1% tax + 0.3% fee)', () => {
    const { launch, second } = pools(1n);
    expect(arbitrage(plan, launch, second, 0n)).toBeNull();
  });

  it('closes a 10% gap down to the cost band, and the profit matches a hand re-run of the same trades', () => {
    const { launch, second } = pools(10n);
    // second pool: price of ETH in KELD is 10% higher, so ETH buys more KELD there: buy KELD on the second pool, sell on launch.
    const l0 = new SimPool('l', 60, 0n, launch.state, [{ ...range, liquidityDelta: launch.positions[0]!.liquidity }]);
    const s0 = new SimPool('s', 60, 3000n, second.state, [{ ...range, liquidityDelta: second.positions[0]!.liquidity }]);
    const a = arbitrage(plan, launch, second, 10n ** 13n)!;
    expect(a.direction).toBe('buy-second');
    const tokens = s0.swap(true, -a.ethIn).amount1;
    const gross = l0.swap(false, -tokens).amount0; // exact input: tokens in, gross ETH out
    const tax = (gross * 1_000_000n) / 100_000_000n;
    expect(a.profit).toBe(gross - tax - a.ethIn);
    expect(a.tax).toBe(tax);
    // after: the gap is inside the band, so a second arbitrage does not pay
    expect(arbitrage(plan, launch, second, 10n ** 13n)).toBeNull();
    const gap = mulDiv(second.state.sqrtPriceX96 * second.state.sqrtPriceX96, 10n ** 6n, launch.state.sqrtPriceX96 * launch.state.sqrtPriceX96);
    expect(gap > 1_000_000n && gap < 1_014_000n).toBe(true);
  });

  it('does not trade when the best profit is below the gas', () => {
    const { launch, second } = pools(10n);
    expect(arbitrage(plan, launch, second, 10n * E18)).toBeNull();
  });
});

describe('simulate on real KELD history (fixture: launch to block 67825500)', () => {
  it('"do nothing" reproduces every real trade and the tax to the wei', async () => {
    const db = await keld();
    const r = simulate(db, KELD_PLAN, BASE, doNothing);
    expect(r.period.tradesReplayed).toBeGreaterThan(50);
    expect(r.tradesEqualToHistory).toBe(r.period.tradesReplayed);
    expect(r.tax.counterfactualRealTradesEth).toBe(r.tax.historicalEth);
    expect(r.tax.changeEth).toBe('0.000000');
    expect(r.price.endEth).toBe(r.price.endHistoricalEth);
    expect(r.result.valueEth).toBe('1.000000');
    expect(r.costs).toEqual({ taxPaidEth: '0.000000', gasPaidEth: '0.00000000', transactions: 0 });
  });

  it('the same inputs give byte-identical output', async () => {
    const db = await keld();
    const a = toReportJson(simulate(db, KELD_PLAN, BASE, hold));
    const b = toReportJson(simulate(db, KELD_PLAN, BASE, hold));
    expect(a).toBe(b);
  });

  it('"hold" pays 1% tax and one gas on its buy, and its value equals its inventory at the end price', async () => {
    const db = await keld();
    const r = simulate(db, KELD_PLAN, BASE, hold);
    expect(r.costs).toEqual({ taxPaidEth: '0.005000', gasPaidEth: '0.00001000', transactions: 1 });
    expect(r.result.vsHoldEth).toBe('0.000000');
    expect(r.tax.fromStrategyEth).toBe('0.005000');
    // Its buy moves the price, so later real trades differ from history.
    expect(r.tradesEqualToHistory).toBeLessThan(r.period.tradesReplayed);
  });

  it('a strategy cannot spend more than its capital', async () => {
    const db = await keld();
    const greedy: Strategy = { id: 'greedy', description: 'test', start: (ctx) => void ctx.buyOnLaunch(2n * E18) };
    expect(() => simulate(db, KELD_PLAN, BASE, greedy)).toThrow(/spends more ETH than it has/);
  });

  it('a second-pool position earns fees from arbitrage and is measured against holding its deposit', async () => {
    const db = await keld();
    const lp: Strategy = {
      id: 'lp-test',
      description: 'test',
      start(ctx) {
        ctx.buyOnLaunch(ctx.config.capital / 2n);
        ctx.openSecondPool();
        const fr = fullRange(60);
        ctx.addLiquidity(fr.tickLower, fr.tickUpper, ctx.ledger.eth - 10n ** 15n, ctx.ledger.token);
      },
    };
    const r = simulate(db, KELD_PLAN, { ...BASE, secondPool: { feePips: 3000n, tickSpacing: 60 } }, lp);
    expect(r.arbitrage.count).toBeGreaterThan(0);
    expect(r.secondPool).not.toBeNull();
    expect(Number(r.secondPool!.feesValueEth)).toBeGreaterThan(0);
    expect(r.costs.transactions).toBe(2);
    expect(r.tax.fromArbitrageEth).toBe(r.arbitrage.taxGeneratedEth);
  });
});

describe('simulation config and command', () => {
  function file(content: unknown) {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-sim-'));
    const path = join(dir, 'sim.json');
    writeFileSync(path, JSON.stringify(content));
    return path;
  }

  it('loads the shipped config and refuses a bad one', async () => {
    const c = await loadSimulationFile('config/simulation.json');
    expect(c.version).toBe('simulation-config/1');
    await expect(loadSimulationFile(file({ ...c, inventory: 'borrow' }))).rejects.toThrow(/inventory/);
    await expect(loadSimulationFile(file({ ...c, version: 'x' }))).rejects.toThrow(/version/);
  });

  it('runs the chosen strategy, the references, and a gas ×10 re-run', async () => {
    const db = await keld();
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('market_plan', ?)").run(JSON.stringify(KELD_PLAN, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
    const out = await runSimulation(db, { strategy: 'hold', configFile: 'config/simulation.json', toBlock: BigInt(TO) });
    expect(out.runs.map((r) => r.strategy.id)).toEqual(['hold', 'do-nothing']);
    expect(out.gasSensitivity.config.gasPerTransactionEth).toBe('0.00010000');
    await expect(runSimulation(db, { strategy: 'yolo', configFile: 'config/simulation.json' })).rejects.toThrow(/unknown strategy/);
  });
});
