import { readFile } from 'node:fs/promises';
import { loadPlan } from '../indexer/stats.js';
import { parseUnits } from '../metrics/market.js';
import { getMeta, type Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';
import { simulate, SIMULATION_METHODOLOGY, type SimConfig, type SimResult } from './engine.js';
import { doNothing, FEE_TIERS, hold, rangeId, rangeSpecs, rangeStrategy, type RangeSpec } from './strategies.js';

/**
 * M8 benchmark (D-027): every range strategy × start × capital × routing share, against "do nothing" and "hold"
 * from the same start with the same capital, plus a gas ×10 re-run. Deterministic: the same database and config
 * give byte-identical output.
 */
export const BENCHMARK_METHODOLOGY = 'benchmark/1';
export const DEFAULT_BENCHMARK = 'config/benchmark.json';

export interface BenchmarkFile {
  version: 'benchmark-config/1';
  starts: { label: string; at: string | 'launch' }[];
  capitalsEth: string[];
  routingSharePercents: string[];
  gasPerTransactionEth: string;
  gasSensitivityFactor: number;
  inventory: 'buy' | 'provided';
}

export async function loadBenchmarkFile(path: string): Promise<BenchmarkFile> {
  let c: Partial<BenchmarkFile>;
  try {
    c = JSON.parse(await readFile(path, 'utf8')) as Partial<BenchmarkFile>;
  } catch (e) {
    throw new MavrenError('CONFIG_INVALID', `cannot read benchmark config ${path}: ${(e as Error).message}`);
  }
  const dec = (v: unknown) => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v);
  const ok =
    c.version === 'benchmark-config/1' &&
    Array.isArray(c.starts) &&
    c.starts.length > 0 &&
    c.starts.every((s) => typeof s.label === 'string' && (s.at === 'launch' || !Number.isNaN(Date.parse(s.at)))) &&
    Array.isArray(c.capitalsEth) &&
    c.capitalsEth.length > 0 &&
    c.capitalsEth.every(dec) &&
    Array.isArray(c.routingSharePercents) &&
    c.routingSharePercents.length > 0 &&
    c.routingSharePercents.every((p) => dec(p) && Number(p) <= 100) &&
    dec(c.gasPerTransactionEth) &&
    Number.isInteger(c.gasSensitivityFactor) &&
    (c.gasSensitivityFactor ?? 0) >= 1 &&
    (c.inventory === 'buy' || c.inventory === 'provided');
  if (!ok) throw new MavrenError('CONFIG_INVALID', `${path} is not a valid benchmark-config/1 file`);
  return c as BenchmarkFile;
}

export interface BenchmarkRow {
  strategy: string;
  start: string;
  fromBlock: number;
  capitalEth: string;
  routingPercent: string;
  gasPerTransactionEth: string;
  valueEth: string;
  /** Value minus the "hold" run from the same start with the same capital. */
  vsHoldEth: string;
  vsHoldPercent: string;
  /** Fees earned in the second pool, collected or not, valued at the end price. */
  feesValueEth: string;
  /**
   * What the price moves took from the liquidity, re-centring included: vs hold, less fees, plus the extra tax and
   * gas this strategy paid beyond "hold". It is what arbitrage and real trades took from the ranges.
   */
  priceMoveLossEth: string;
  transactions: number;
  gasPaidEth: string;
  taxPaidEth: string;
  arbitrageTrades: number;
  routedToSecondEth: string;
  /**
   * The end price of this run against the end price of the "hold" run. Each run is valued at its own end price, so a
   * position large enough to hold the price up shows part of its gain here: a paper gain, not one it could sell into.
   */
  endPriceVsHoldPercent: string;
  /** Change in the creator's tax over the window, against history. */
  creatorTaxChangeEth: string;
  avgDepth5DownEth: string;
  avgDepth5UpEth: string;
  /** Average depth (down and up) against "do nothing" from the same start. */
  depthChangePercent: string;
  hourlySwingPercent: string;
  swingChangePercent: string;
}

export interface BenchmarkOutput {
  methodology: typeof BENCHMARK_METHODOLOGY;
  simulation: typeof SIMULATION_METHODOLOGY;
  toBlock: number;
  config: BenchmarkFile;
  baselines: { start: string; fromBlock: number; hourlySwingPercent: string; avgDepth5DownEth: string; avgDepth5UpEth: string; tradesReplayed: number; tradesEqualToHistory: number }[];
  holds: { start: string; capitalEth: string; valueEth: string }[];
  rows: BenchmarkRow[];
  gasSensitivity: BenchmarkRow[];
}

/** Decimal string (possibly negative) → wei. */
function wei(s: string): bigint {
  const neg = s.startsWith('-');
  const v = parseUnitsSigned(neg ? s.slice(1) : s);
  return neg ? -v : v;
}
function parseUnitsSigned(s: string): bigint {
  const [w, f = ''] = s.split('.');
  return BigInt(w! + f.padEnd(18, '0').slice(0, 18));
}
const pct = (num: bigint, den: bigint) => (den === 0n ? '0.00' : ratioToFixed(num * 100n, den, 2));

/** The last stored block at or before a time (blocks with a trade or transfer), not before launch. */
export function blockAt(db: Db, launchBlock: number, iso: string): number {
  const ts = Math.floor(Date.parse(iso) / 1000);
  const r = db.prepare('SELECT max(block_number) AS b FROM blocks WHERE timestamp <= ?').get(ts) as { b: number | null };
  return Math.max(r.b ?? launchBlock, launchBlock);
}

export type Progress = (done: number, total: number) => void;

/** One unit of work: one start and one capital. Units are independent, so they can run in parallel. */
export interface BenchmarkUnit {
  start: string;
  capitalEth: string;
}
export interface BenchmarkPart {
  baseline: BenchmarkOutput['baselines'][number];
  hold: BenchmarkOutput['holds'][number];
  rows: BenchmarkRow[];
  gasSensitivity: BenchmarkRow[];
}

export function benchmarkUnits(file: BenchmarkFile): BenchmarkUnit[] {
  return file.starts.flatMap((s) => file.capitalsEth.map((capitalEth) => ({ start: s.label, capitalEth })));
}

export function benchmarkToBlock(db: Db, toBlock?: number): number {
  const synced = Number(getMeta(db, 'synced_block') ?? '0');
  if (!synced) throw new MavrenError('USAGE', 'no history yet: run mavren sync first');
  if (toBlock !== undefined && toBlock > synced) throw new MavrenError('USAGE', `--to ${toBlock} is after the last synced block ${synced}`);
  return toBlock ?? synced;
}

/** Runs one start × capital: "do nothing", "hold", every range strategy at every routing share, and (at 1 ETH) gas × factor. */
export function runBenchmarkUnit(db: Db, file: BenchmarkFile, unit: BenchmarkUnit, toBlock: number, opts: { specs?: RangeSpec[]; onRun?: () => void } = {}): BenchmarkPart {
  const plan = loadPlan(db);
  const launchBlock = Number(plan.launchBlock);
  const gas = parseUnits(file.gasPerTransactionEth, 18);
  const specs = opts.specs ?? rangeSpecs();
  const st = file.starts.find((s) => s.label === unit.start);
  if (!st) throw new MavrenError('USAGE', `unknown start "${unit.start}"`);
  const fromBlock = st.at === 'launch' ? launchBlock : blockAt(db, launchBlock, st.at);
  const capital = parseUnits(unit.capitalEth, 18);
  const base = (g: bigint): SimConfig => ({ fromBlock, toBlock, capital, inventory: file.inventory, gasPerTransaction: g });
  const tick = () => opts.onRun?.();

  const dn = simulate(db, plan, base(gas), doNothing);
  tick();
  const baseline = { start: st.label, fromBlock, hourlySwingPercent: dn.market.hourlySwingPercent, avgDepth5DownEth: dn.market.avgDepth5DownEth, avgDepth5UpEth: dn.market.avgDepth5UpEth, tradesReplayed: dn.period.tradesReplayed, tradesEqualToHistory: dn.tradesEqualToHistory };
  const baseDepth = wei(dn.market.avgDepth5DownEth) + wei(dn.market.avgDepth5UpEth);
  const baseSwing = Number(dn.market.hourlySwingPercent);
  const row = (spec: RangeSpec, r: SimResult, routing: string, h: SimResult): BenchmarkRow => {
    const depth = wei(r.market.avgDepth5DownEth) + wei(r.market.avgDepth5UpEth);
    const value = wei(r.result.valueEth);
    const holdValue = wei(h.result.valueEth);
    const fees = wei(r.secondPool?.feesValueEth ?? '0');
    const extraCosts = wei(r.costs.taxPaidEth) - wei(h.costs.taxPaidEth) + (wei(r.costs.gasPaidEth) - wei(h.costs.gasPaidEth));
    return {
      strategy: rangeId(spec),
      start: st.label,
      fromBlock,
      capitalEth: unit.capitalEth,
      routingPercent: routing,
      gasPerTransactionEth: r.config.gasPerTransactionEth,
      valueEth: r.result.valueEth,
      vsHoldEth: unitsToFixed(value - holdValue, 18, 6),
      vsHoldPercent: pct(value - holdValue, holdValue),
      feesValueEth: unitsToFixed(fees, 18, 6),
      priceMoveLossEth: unitsToFixed(value - holdValue - fees + extraCosts, 18, 6),
      transactions: r.costs.transactions,
      gasPaidEth: r.costs.gasPaidEth,
      taxPaidEth: r.costs.taxPaidEth,
      arbitrageTrades: r.arbitrage.count,
      routedToSecondEth: r.routing.toSecondPoolEth,
      endPriceVsHoldPercent: pct(wei(r.price.endEth) - wei(h.price.endEth), wei(h.price.endEth)),
      creatorTaxChangeEth: r.tax.creatorChangeEth,
      avgDepth5DownEth: r.market.avgDepth5DownEth,
      avgDepth5UpEth: r.market.avgDepth5UpEth,
      depthChangePercent: pct(depth - baseDepth, baseDepth),
      hourlySwingPercent: r.market.hourlySwingPercent,
      // float64 statistic, as in metrics; shown with 2 decimals
      swingChangePercent: baseSwing === 0 ? '0.00' : (((Number(r.market.hourlySwingPercent) - baseSwing) / baseSwing) * 100).toFixed(2),
    };
  };
  const h = simulate(db, plan, base(gas), hold);
  tick();
  const rows: BenchmarkRow[] = [];
  for (const spec of specs) {
    for (const routing of file.routingSharePercents) {
      const cfg: SimConfig = { ...base(gas), secondPool: FEE_TIERS[spec.tier], ...(Number(routing) > 0 ? { routingSharePips: parseUnits(routing, 4) } : {}) };
      rows.push(row(spec, simulate(db, plan, cfg, rangeStrategy(spec)), routing, h));
      tick();
    }
  }
  const gasRows: BenchmarkRow[] = [];
  if (unit.capitalEth === '1') {
    const g = gas * BigInt(file.gasSensitivityFactor);
    const h10 = simulate(db, plan, base(g), hold);
    for (const spec of specs) {
      gasRows.push(row(spec, simulate(db, plan, { ...base(g), secondPool: FEE_TIERS[spec.tier] }, rangeStrategy(spec)), '0', h10));
      tick();
    }
  }
  return { baseline, hold: { start: st.label, capitalEth: unit.capitalEth, valueEth: h.result.valueEth }, rows, gasSensitivity: gasRows };
}

/** Runs needed for a unit, for progress. */
export function unitRuns(file: BenchmarkFile, unit: BenchmarkUnit, specs = rangeSpecs()): number {
  return 2 + specs.length * file.routingSharePercents.length + (unit.capitalEth === '1' ? specs.length : 0);
}

/** Puts the parts together in the order of the units: the output does not depend on how they were run. */
export function mergeBenchmark(file: BenchmarkFile, toBlock: number, units: BenchmarkUnit[], parts: BenchmarkPart[]): BenchmarkOutput {
  const baselines: BenchmarkOutput['baselines'] = [];
  for (const p of parts) if (!baselines.some((b) => b.start === p.baseline.start)) baselines.push(p.baseline);
  return {
    methodology: BENCHMARK_METHODOLOGY,
    simulation: SIMULATION_METHODOLOGY,
    toBlock,
    config: file,
    baselines,
    holds: parts.map((p) => p.hold),
    rows: parts.flatMap((p) => p.rows),
    gasSensitivity: parts.flatMap((p) => p.gasSensitivity),
  };
}

/** The whole grid in this process. */
export function runBenchmark(db: Db, file: BenchmarkFile, opts: { toBlock?: number; onProgress?: Progress; specs?: RangeSpec[] } = {}): BenchmarkOutput {
  const toBlock = benchmarkToBlock(db, opts.toBlock);
  const units = benchmarkUnits(file);
  const total = units.reduce((t, u) => t + unitRuns(file, u, opts.specs), 0);
  let done = 0;
  const parts = units.map((u) => runBenchmarkUnit(db, file, u, toBlock, { ...(opts.specs ? { specs: opts.specs } : {}), onRun: () => opts.onProgress?.(++done, total) }));
  return mergeBenchmark(file, toBlock, units, parts);
}

/** A readable summary: for each start and routing share, the strategies at 1 ETH (or the first capital), best first. */
export function renderBenchmark(o: BenchmarkOutput): string {
  const lines: string[] = [];
  lines.push(`Mavren benchmark (${o.methodology}, ${o.simulation}) — hypothetical, from real trades; nothing was sent`);
  lines.push(`Up to block ${o.toBlock}. Gas ${o.config.gasPerTransactionEth} ETH per transaction; KELD ${o.config.inventory === 'buy' ? 'bought on the launch pool' : 'provided at its price'}.`);
  lines.push('');
  lines.push('Baselines ("do nothing"): the market as it really was');
  for (const b of o.baselines) lines.push(`  ${b.start.padEnd(12)} block ${b.fromBlock}: hourly swing ${b.hourlySwingPercent}% · avg ETH to move 5%: down ${b.avgDepth5DownEth}, up ${b.avgDepth5UpEth} · ${b.tradesEqualToHistory}/${b.tradesReplayed} trades as history`);
  const cap = o.config.capitalsEth.includes('1') ? '1' : o.config.capitalsEth[0]!;
  for (const b of o.baselines) {
    for (const routing of o.config.routingSharePercents) {
      const hv = o.holds.find((h) => h.start === b.start && h.capitalEth === cap)!;
      lines.push('');
      lines.push(`Start ${b.start} · ${cap} ETH · routing ${routing}% · hold ends at ${hv.valueEth} ETH`);
      lines.push('  Strategy                    vs hold ETH  vs hold %   fees ETH  price-move ETH  end price vs hold %  depth chg %  swing chg %  creator tax chg ETH');
      const rs = o.rows.filter((r) => r.start === b.start && r.capitalEth === cap && r.routingPercent === routing).sort((x, y) => Number(wei(y.vsHoldEth) - wei(x.vsHoldEth)));
      for (const r of rs) lines.push(`  ${r.strategy.padEnd(26)} ${r.vsHoldEth.padStart(11)}  ${r.vsHoldPercent.padStart(9)}  ${r.feesValueEth.padStart(9)}  ${r.priceMoveLossEth.padStart(14)}  ${r.endPriceVsHoldPercent.padStart(19)}  ${r.depthChangePercent.padStart(11)}  ${r.swingChangePercent.padStart(11)}  ${r.creatorTaxChangeEth.padStart(19)}`);
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * The whole grid on `jobs` worker threads, each with its own database connection. The result is the same as
 * runBenchmark: units are merged in their fixed order.
 */
export async function runBenchmarkParallel(dbPath: string, db: Db, file: BenchmarkFile, opts: { toBlock?: number; jobs: number; onProgress?: Progress }): Promise<BenchmarkOutput> {
  if (opts.jobs <= 1) return runBenchmark(db, file, { ...(opts.toBlock === undefined ? {} : { toBlock: opts.toBlock }), ...(opts.onProgress ? { onProgress: opts.onProgress } : {}) });
  const { Worker } = await import('node:worker_threads');
  const toBlock = benchmarkToBlock(db, opts.toBlock);
  const units = benchmarkUnits(file);
  const total = units.reduce((t, u) => t + unitRuns(file, u), 0);
  // Longest first (the launch start covers the most history), so the threads finish together.
  const order = units.map((u, index) => ({ u, index })).sort((a, b) => file.starts.findIndex((s) => s.label === a.u.start) - file.starts.findIndex((s) => s.label === b.u.start) || unitRuns(file, b.u) - unitRuns(file, a.u));
  const parts: BenchmarkPart[] = new Array(units.length);
  let done = 0;
  let next = 0;
  const workerUrl = new URL('./benchmark-worker.js', import.meta.url);
  await new Promise<void>((resolve, reject) => {
    let active = 0;
    let failed = false;
    const workers = Array.from({ length: Math.max(1, Math.min(opts.jobs, units.length)) }, () => new Worker(workerUrl, { workerData: { dbPath, file, toBlock } }));
    const feed = (w: InstanceType<typeof Worker>) => {
      if (failed) return;
      if (next < order.length) {
        const { u, index } = order[next++]!;
        w.postMessage({ index, unit: u });
      } else {
        w.postMessage(null);
        if (--active === 0) resolve();
      }
    };
    for (const w of workers) {
      active++;
      w.on('message', (m: { run?: true; index?: number; part?: BenchmarkPart; error?: string }) => {
        if (m.run) return opts.onProgress?.(++done, total);
        if (m.error) {
          failed = true;
          for (const x of workers) void x.terminate();
          return reject(new MavrenError('USAGE', `benchmark unit failed: ${m.error}`));
        }
        parts[m.index!] = m.part!;
        feed(w);
      });
      w.on('error', (e) => {
        failed = true;
        for (const x of workers) void x.terminate();
        reject(e);
      });
      feed(w);
    }
  });
  return mergeBenchmark(file, toBlock, units, parts);
}
