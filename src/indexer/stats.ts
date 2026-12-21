import { createHash } from 'node:crypto';
import { formatEther, type Address, type Hex } from 'viem';
import type { Check } from '../discovery/passport.js';
import { getMeta, type Db } from '../store/db.js';
import { MavrenError } from '../util/errors.js';
import type { IndexPlan } from './plan.js';
import { computeBalances, type HolderCheck } from './sync.js';
import { joinTrades } from './trades.js';

export const HISTORY_METHODOLOGY = 'trade-history/1';

export interface HistoryStats {
  methodology: typeof HISTORY_METHODOLOGY;
  status: 'VERIFIED' | 'FAILED';
  market: { id: string; poolId: Hex; token: Address };
  range: { fromBlock: string; toBlock: string; syncedBlock: string; syncedBlockHash: string };
  swaps: { total: number; buys: number; sells: number; transactions: number };
  /** Quote currency (ETH for KELD), exact decimal strings. */
  volume: { gross: string; net: string; tax: string; buyGross: string; sellGross: string };
  credits: { protocol: string; creator: string; dividend: string; integrator: string; burnEvents: number };
  liquidityChanges: { block: string; txHash: string; liquidityDelta: string }[];
  transfers: number;
  holders: { withBalance: number; balanceSum: string };
  escrow: { recipient: string; credited: { count: number; amount: string }; claimed: { count: number; amount: string } }[];
  /** sha256 of every stored log up to toBlock, in chain order. Same data → same digest. */
  digest: string;
  checks: Check[];
}

export function loadPlan(db: Db): IndexPlan {
  const raw = getMeta(db, 'plan');
  if (!raw) throw new MavrenError('STORE_ERROR', 'the database has not completed a sync yet; run mavren sync first');
  const p = JSON.parse(raw) as Omit<IndexPlan, 'launchBlock'> & { launchBlock: string };
  return { ...p, launchBlock: BigInt(p.launchBlock) };
}

export function computeStats(db: Db, options: { toBlock?: bigint } = {}): HistoryStats {
  const plan = loadPlan(db);
  const syncedBlock = BigInt(getMeta(db, 'synced_block') ?? '-1');
  const toBlock = options.toBlock ?? syncedBlock;
  if (toBlock > syncedBlock) throw new MavrenError('USAGE', `data only reaches block ${syncedBlock}; cannot report up to ${toBlock}`);
  if (toBlock < plan.launchBlock) throw new MavrenError('USAGE', `block ${toBlock} is before the launch block ${plan.launchBlock}`);
  const to = Number(toBlock);
  const atSyncedBlock = toBlock === syncedBlock;

  const { trades, issues } = joinTrades(db, plan, to);
  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
  const buys = trades.filter((t) => t.side === 'buy');
  const sells = trades.filter((t) => t.side === 'sell');

  const count = (stream: string) => (db.prepare('SELECT COUNT(*) AS c FROM logs WHERE stream = ? AND block_number <= ?').get(stream, to) as { c: number }).c;
  /** Sum of `amount` over a stream's events, counting only amounts in the pool's quote currency (ETH for KELD). */
  const amountSum = (stream: string) =>
    sum(
      (db.prepare('SELECT args FROM logs WHERE stream = ? AND block_number <= ?').all(stream, to) as { args: string }[])
        .map((r) => JSON.parse(r.args) as { amount: string; currency?: string })
        .filter((a) => a.currency === undefined || a.currency.toLowerCase() === plan.quoteCurrency.toLowerCase())
        .map((a) => BigInt(a.amount)),
    );

  const liquidityChanges = (db.prepare("SELECT block_number, tx_hash, args FROM logs WHERE stream = 'pm:ModifyLiquidity' AND block_number <= ? ORDER BY block_number, log_index").all(to) as {
    block_number: number;
    tx_hash: string;
    args: string;
  }[]).map((r) => ({ block: String(r.block_number), txHash: r.tx_hash, liquidityDelta: (JSON.parse(r.args) as { liquidityDelta: string }).liquidityDelta }));

  const balances = computeBalances(db, to);
  const negative = [...balances.entries()].filter(([, v]) => v < 0n);
  const withBalance = [...balances.values()].filter((v) => v > 0n);
  const balanceSum = sum(withBalance);

  const recipients = (db.prepare("SELECT DISTINCT substr(stream, 17) AS r FROM cursors WHERE stream LIKE 'escrow:Credited:%' ORDER BY r").all() as { r: string }[]).map((x) => x.r);
  const escrow = recipients.map((r) => ({
    recipient: r,
    credited: { count: count(`escrow:Credited:${r}`), amount: formatEther(amountSum(`escrow:Credited:${r}`)) },
    claimed: { count: count(`escrow:Claimed:${r}`), amount: formatEther(amountSum(`escrow:Claimed:${r}`)) },
  }));

  // ---- checks
  const checks: Check[] = [];
  const add = (id: string, description: string, ok: boolean, detail: string) => checks.push({ id, description, status: ok ? 'pass' : 'fail', detail });

  const lagging = db.prepare('SELECT stream, synced_to FROM cursors WHERE synced_to < ? ORDER BY stream').all(to) as { stream: string; synced_to: number }[];
  add('coverage', 'Every stream is downloaded up to the report block', lagging.length === 0, lagging.length === 0 ? `all streams cover block ${to}` : `behind: ${lagging.map((l) => `${l.stream}@${l.synced_to}`).join(', ')}`);

  const byKind = (k: string) => issues.filter((i) => i.kind === k);
  const describe = (xs: typeof issues) => (xs.length === 0 ? '' : `; first: ${xs[0]!.txHash} ${xs[0]!.problem}`);
  add('swaps-match-trade-events', "Every Swap in the pool has the hook's Trade event in the same transaction", byKind('join').length === 0, `${count('pm:Swap')} swaps, ${count('hook:Trade')} Trade events, ${byKind('join').length} mismatched transaction(s)${describe(byKind('join'))}`);
  add('swap-direction-consistent', 'Quote and token amounts have opposite signs and the quote currency matches the pool', byKind('direction').length + byKind('currency').length === 0, `${byKind('direction').length + byKind('currency').length} problem(s)${describe([...byKind('direction'), ...byKind('currency')])}`);
  add('tax-matches-credits', 'In every transaction, the tax on trades equals what the hook credits to recipients', byKind('credits').length === 0, `${byKind('credits').length} transaction(s) differ${describe(byKind('credits'))}`);

  const afterLaunch = liquidityChanges.filter((c) => BigInt(c.block) !== plan.launchBlock);
  add(
    'liquidity-locked-history',
    'No liquidity was added to or removed from the pool after the launch block',
    afterLaunch.length === 0,
    afterLaunch.length === 0
      ? `${liquidityChanges.length} liquidity change(s), all in launch block ${plan.launchBlock}`
      : `${afterLaunch.length} change(s) after launch, first in block ${afterLaunch[0]!.block} tx ${afterLaunch[0]!.txHash}`,
  );

  const split = db.prepare('SELECT block_number FROM logs WHERE block_number <= ? GROUP BY block_number HAVING COUNT(DISTINCT block_hash) > 1 LIMIT 1').get(to) as
    | { block_number: number }
    | undefined;
  add('block-hashes-consistent', 'All logs from the same block carry the same block hash', !split, split ? `block ${split.block_number} has conflicting hashes` : 'consistent');

  add('no-negative-balances', 'No holder balance computed from transfers is negative (a sign of missing transfers)', negative.length === 0, negative.length === 0 ? `${balances.size} addresses` : `${negative.length} negative, first ${negative[0]![0]}`);

  if (atSyncedBlock) {
    const supply = BigInt(getMeta(db, 'total_supply') ?? '-1');
    add('balances-sum-to-supply', 'Balances computed from every transfer add up to the onchain total supply', balanceSum === supply, `sum ${balanceSum}, totalSupply ${supply}`);
    const hc = JSON.parse(getMeta(db, 'holder_check') ?? '{"checked":0,"mismatches":[]}') as HolderCheck;
    add('holders-match-chain', 'The largest computed balances match balanceOf on the official RPC', hc.checked > 0 && hc.mismatches.length === 0, `${hc.checked} checked at block ${hc.block}, ${hc.mismatches.length} mismatch(es)`);
  }

  return {
    methodology: HISTORY_METHODOLOGY,
    status: checks.every((c) => c.status === 'pass') ? 'VERIFIED' : 'FAILED',
    market: { id: plan.marketId, poolId: plan.poolId, token: plan.token },
    range: { fromBlock: plan.launchBlock.toString(), toBlock: toBlock.toString(), syncedBlock: syncedBlock.toString(), syncedBlockHash: getMeta(db, 'synced_block_hash') ?? '' },
    swaps: { total: trades.length + byKind('join').length, buys: buys.length, sells: sells.length, transactions: new Set(trades.map((t) => t.txHash)).size },
    volume: {
      gross: formatEther(sum(trades.map((t) => t.quoteGross))),
      net: formatEther(sum(trades.map((t) => t.quoteNet))),
      tax: formatEther(sum(trades.map((t) => t.quoteTax))),
      buyGross: formatEther(sum(buys.map((t) => t.quoteGross))),
      sellGross: formatEther(sum(sells.map((t) => t.quoteGross))),
    },
    credits: {
      protocol: formatEther(amountSum('hook:ProtocolFeeCredited')),
      creator: formatEther(amountSum('hook:CreatorTaxCredited')),
      dividend: formatEther(amountSum('hook:DividendTaxCredited')),
      integrator: formatEther(amountSum('hook:IntegratorTaxCredited')),
      burnEvents: count('hook:BurnTaxCredited'),
    },
    liquidityChanges,
    transfers: count('token:Transfer'),
    holders: { withBalance: withBalance.length, balanceSum: balanceSum.toString() },
    escrow,
    digest: logsDigest(db, to),
    checks,
  };
}

export function logsDigest(db: Db, toBlock: number): string {
  const hash = createHash('sha256');
  const rows = db.prepare('SELECT block_number, log_index, block_hash, tx_hash, address, stream, topics, data FROM logs WHERE block_number <= ? ORDER BY block_number, log_index').all(toBlock) as Record<string, unknown>[];
  for (const r of rows) hash.update(`${r.block_number}|${r.log_index}|${r.block_hash}|${r.tx_hash}|${r.address}|${r.stream}|${r.topics}|${r.data}\n`);
  return hash.digest('hex');
}

export function renderStats(s: HistoryStats): string {
  const passed = s.checks.filter((c) => c.status === 'pass').length;
  const lines = [
    `Mavren trade history — ${s.market.id}`,
    `Blocks ${s.range.fromBlock}–${s.range.toBlock} (synced to ${s.range.syncedBlock})`,
    '',
    `Swaps        ${s.swaps.total} (${s.swaps.buys} buys, ${s.swaps.sells} sells)`,
    `Volume ETH   gross ${s.volume.gross} · net of tax ${s.volume.net}`,
    `             buys ${s.volume.buyGross} · sells ${s.volume.sellGross} (gross)`,
    `Tax paid     ${s.volume.tax} ETH → Clanker ${s.credits.protocol} · creator side ${s.credits.creator}`,
    `Liquidity    ${s.liquidityChanges.length} change(s): ${s.liquidityChanges.map((c) => `block ${c.block}`).join(', ') || 'none'}`,
    `Transfers    ${s.transfers} · holders with a balance ${s.holders.withBalance}`,
    ...s.escrow.map((e) => `Escrow       ${e.recipient}: credited ${e.credited.count}× ${e.credited.amount} · claimed ${e.claimed.count}× ${e.claimed.amount} (ETH, from all of this recipient's tokens)`),
    `Digest       ${s.digest}`,
    '',
    `Checks (${passed}/${s.checks.length} passed):`,
    ...s.checks.map((c) => `  [${c.status === 'pass' ? 'PASS' : 'FAIL'}] ${c.id} — ${c.detail}`),
    '',
    `Status: ${s.status}`,
  ];
  return lines.join('\n');
}
