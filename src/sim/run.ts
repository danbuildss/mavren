import { readFile } from 'node:fs/promises';
import { loadPlan } from '../indexer/stats.js';
import { getMeta, type Db } from '../store/db.js';
import { parseUnits } from '../metrics/market.js';
import { MavrenError } from '../util/errors.js';
import { simulate, SIMULATION_METHODOLOGY, type SimConfig, type SimResult } from './engine.js';
import { FEE_TIERS, rangeId, rangeSpecs, STRATEGIES, strategyById } from './strategies.js';

export const DEFAULT_SIMULATION = 'config/simulation.json';
export const GAS_SENSITIVITY_FACTOR = 10n;

export interface SimulationFile {
  version: 'simulation-config/1';
  capitalEth: string;
  inventory: 'buy' | 'provided';
  gasPerTransactionEth: string;
  gasNote?: string;
  secondPool?: { feePercent: string; tickSpacing: number };
  /** Share of each real trade a best-price router may split between the pools (M8); default 0. */
  routingSharePercent?: string;
}

export async function loadSimulationFile(path: string): Promise<SimulationFile> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    throw new MavrenError('CONFIG_INVALID', `cannot read simulation config ${path}: ${(e as Error).message}`);
  }
  const c = raw as Partial<SimulationFile>;
  const decimal = (v: unknown) => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v);
  if (c.version !== 'simulation-config/1') throw new MavrenError('CONFIG_INVALID', `${path}: version must be "simulation-config/1"`);
  if (!decimal(c.capitalEth) || !decimal(c.gasPerTransactionEth)) throw new MavrenError('CONFIG_INVALID', `${path}: capitalEth and gasPerTransactionEth must be decimal strings`);
  if (c.inventory !== 'buy' && c.inventory !== 'provided') throw new MavrenError('CONFIG_INVALID', `${path}: inventory must be "buy" or "provided"`);
  if (c.secondPool && (!decimal(c.secondPool.feePercent) || !Number.isInteger(c.secondPool.tickSpacing) || c.secondPool.tickSpacing < 1)) throw new MavrenError('CONFIG_INVALID', `${path}: secondPool needs feePercent (decimal string) and a positive integer tickSpacing`);
  if (c.routingSharePercent !== undefined && (!decimal(c.routingSharePercent) || Number(c.routingSharePercent) > 100)) throw new MavrenError('CONFIG_INVALID', `${path}: routingSharePercent must be a decimal string from 0 to 100`);
  return c as SimulationFile;
}

/** Every strategy id `simulate` accepts. */
export function strategyIds(): string[] {
  return [...Object.keys(STRATEGIES), ...rangeSpecs().map(rangeId)];
}

export interface SimulationOutput {
  methodology: typeof SIMULATION_METHODOLOGY;
  /** The chosen strategy, then the references, each at the configured gas. */
  runs: SimResult[];
  /** The chosen strategy with gas × GAS_SENSITIVITY_FACTOR. */
  gasSensitivity: SimResult;
}

export async function runSimulation(db: Db, opts: { strategy: string; configFile: string; fromBlock?: bigint; toBlock?: bigint }): Promise<SimulationOutput> {
  const strategy = strategyById(opts.strategy);
  if (!strategy) throw new MavrenError('USAGE', `unknown strategy "${opts.strategy}"; choose one of: ${strategyIds().join(', ')}`);
  // A range strategy brings its own fee tier; the file's secondPool is used for anything else.
  const spec = rangeSpecs().find((s) => rangeId(s) === opts.strategy);
  const file = await loadSimulationFile(opts.configFile);
  const plan = loadPlan(db);
  const synced = getMeta(db, 'synced_block');
  if (!synced) throw new MavrenError('USAGE', 'no history yet: run mavren sync first');
  const toBlock = Number(opts.toBlock ?? BigInt(synced));
  if (toBlock > Number(synced)) throw new MavrenError('USAGE', `--to ${toBlock} is after the last synced block ${synced}`);
  const config: SimConfig = {
    fromBlock: Number(opts.fromBlock ?? plan.launchBlock),
    toBlock,
    capital: parseUnits(file.capitalEth, 18),
    inventory: file.inventory,
    gasPerTransaction: parseUnits(file.gasPerTransactionEth, 18),
    ...(spec ? { secondPool: FEE_TIERS[spec.tier] } : file.secondPool ? { secondPool: { feePips: parseUnits(file.secondPool.feePercent, 4), tickSpacing: file.secondPool.tickSpacing } } : {}),
    ...(file.routingSharePercent && file.routingSharePercent !== '0' ? { routingSharePips: parseUnits(file.routingSharePercent, 4) } : {}),
  };
  const order = [strategy, ...Object.values(STRATEGIES).filter((s) => s.id !== strategy.id)];
  const runs = order.map((s) => simulate(db, plan, config, s));
  const gasSensitivity = simulate(db, plan, { ...config, gasPerTransaction: config.gasPerTransaction * GAS_SENSITIVITY_FACTOR }, strategy);
  return { methodology: SIMULATION_METHODOLOGY, runs, gasSensitivity };
}

export function renderSimulation(o: SimulationOutput): string {
  const main = o.runs[0]!;
  const c = main.config;
  const lines: string[] = [];
  lines.push(`Mavren simulation (${o.methodology}) — hypothetical, from real trades; nothing was sent`);
  lines.push(`Window: blocks ${c.fromBlock}–${c.toBlock} (${main.period.from ?? '—'} to ${main.period.to ?? '—'}), ${main.period.tradesReplayed} real trades re-run`);
  lines.push(`Capital ${c.capitalEth} ETH · inventory ${c.inventory === 'buy' ? 'bought on the launch pool (tax and price impact)' : 'provided at the launch price'} · gas ${c.gasPerTransactionEth} ETH per transaction`);
  lines.push('');
  lines.push(`${'Strategy'.padEnd(26)} End value ETH   vs capital     vs hold        Tax paid   Gas paid     Real trades unchanged`);
  for (const r of o.runs) {
    lines.push(
      `${r.strategy.id.padEnd(26)} ${r.result.valueEth.padStart(13)}   ${r.result.vsCapitalEth.padStart(12)}   ${r.result.vsHoldEth.padStart(12)}   ${r.costs.taxPaidEth.padStart(8)}   ${r.costs.gasPaidEth.padStart(10)}   ${r.tradesEqualToHistory}/${r.period.tradesReplayed}`,
    );
  }
  lines.push('');
  lines.push(`Price (ETH per KELD): start ${main.price.startEth} · end ${main.price.endEth} (history: ${main.price.endHistoricalEth})`);
  lines.push(`Creator tax in the window: history ${main.tax.historicalEth} ETH · in this run ${main.tax.totalEth} ETH (change ${main.tax.changeEth}; creator's ${main.tax.creatorSharePercent}% share: ${main.tax.creatorChangeEth})`);
  if (main.secondPool) {
    lines.push(`Second pool: fees ${main.secondPool.feesValueEth} ETH · price-move effect ${main.secondPool.priceMoveEffectEth} ETH · arbitrage trades ${main.arbitrage.count}`);
  }
  lines.push(`Depth to move the launch price 5%: down ${main.depth5.launchDownEth} ETH · up ${main.depth5.launchUpEth} ETH`);
  lines.push(`Gas ×${GAS_SENSITIVITY_FACTOR} (${o.gasSensitivity.config.gasPerTransactionEth} ETH): end value ${o.gasSensitivity.result.valueEth} ETH (vs hold ${o.gasSensitivity.result.vsHoldEth})`);
  lines.push('');
  lines.push('Limits: only arbitrageurs use a second pool; real trades keep the same amount in; gas is a fixed setting. See docs/methodology/simulation.md.');
  return lines.join('\n');
}
