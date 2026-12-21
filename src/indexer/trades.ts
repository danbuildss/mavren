import { getAddress } from 'viem';
import type { Db } from '../store/db.js';
import type { IndexPlan } from './plan.js';

/**
 * Tax-aware trades (methodology: docs/methodology/trade-history.md).
 *
 * The PoolManager `Swap` event reports amounts from the swapper's side (negative = paid in). For a Clanker V5
 * tax pool it EXCLUDES the tax on buys and INCLUDES it on sells (verified on transactions, 2026-12-21).
 * Every swap is therefore joined to the hook's `Trade` event in the same transaction, which carries the tax:
 *   buy  (quote paid in):  net = |quote amount|, gross = net + tax
 *   sell (quote paid out): gross = quote amount, net = gross − tax
 * Within a transaction, swaps and Trade events are paired in log order.
 */

export interface Trade {
  blockNumber: number;
  logIndex: number;
  txHash: string;
  side: 'buy' | 'sell';
  quoteNet: bigint;
  quoteTax: bigint;
  quoteGross: bigint;
  tokenAmount: bigint;
  sqrtPriceX96: bigint;
  tick: number;
  swapSender: string;
  executor: string;
  referrer: string;
}

export interface TradeIssue {
  txHash: string;
  kind: 'join' | 'currency' | 'direction' | 'credits';
  problem: string;
}

interface LogRow {
  block_number: number;
  log_index: number;
  tx_hash: string;
  stream: string;
  args: string;
}

const QUOTE_CREDIT_STREAMS = ['hook:ProtocolFeeCredited', 'hook:CreatorTaxCredited', 'hook:DividendTaxCredited', 'hook:IntegratorTaxCredited'];

export function joinTrades(db: Db, plan: IndexPlan, toBlock?: number): { trades: Trade[]; issues: TradeIssue[] } {
  const rows = db
    .prepare(
      `SELECT block_number, log_index, tx_hash, stream, args FROM logs
       WHERE stream IN ('pm:Swap', 'hook:Trade', ${QUOTE_CREDIT_STREAMS.map(() => '?').join(', ')}) AND block_number <= ?
       ORDER BY block_number, log_index`,
    )
    .all(...QUOTE_CREDIT_STREAMS, toBlock ?? Number.MAX_SAFE_INTEGER) as unknown as LogRow[];

  const byTx = new Map<string, LogRow[]>();
  for (const r of rows) {
    const list = byTx.get(r.tx_hash);
    if (list) list.push(r);
    else byTx.set(r.tx_hash, [r]);
  }

  const trades: Trade[] = [];
  const issues: TradeIssue[] = [];
  const quote = getAddress(plan.quoteCurrency);

  for (const [txHash, list] of byTx) {
    const swaps = list.filter((r) => r.stream === 'pm:Swap');
    const hookTrades = list.filter((r) => r.stream === 'hook:Trade');
    if (swaps.length !== hookTrades.length) {
      issues.push({ txHash, kind: 'join', problem: `${swaps.length} swap(s) but ${hookTrades.length} Trade event(s)` });
      continue;
    }

    let taxInTx = 0n;
    swaps.forEach((s, i) => {
      const t = hookTrades[i]!;
      const sa = JSON.parse(s.args) as { sender: string; amount0: string; amount1: string; sqrtPriceX96: string; tick: number };
      const ta = JSON.parse(t.args) as { executor: string; referrer: string; quoteCurrency: string; quoteFeeAmount: string };
      const quoteAmount = BigInt(plan.tokenIsCurrency0 ? sa.amount1 : sa.amount0);
      const tokenSide = BigInt(plan.tokenIsCurrency0 ? sa.amount0 : sa.amount1);
      const tax = BigInt(ta.quoteFeeAmount);
      taxInTx += tax;

      if (getAddress(ta.quoteCurrency) !== quote) {
        issues.push({ txHash, kind: 'currency', problem: `Trade quote currency ${ta.quoteCurrency} is not the pool's quote currency` });
        return;
      }
      if (quoteAmount === 0n || tokenSide === 0n || quoteAmount > 0n === tokenSide > 0n) {
        issues.push({ txHash, kind: 'direction', problem: `swap amounts do not have opposite signs (quote ${quoteAmount}, token ${tokenSide})` });
        return;
      }
      const side = quoteAmount < 0n ? 'buy' : 'sell';
      const quoteNet = side === 'buy' ? -quoteAmount : quoteAmount - tax;
      const quoteGross = side === 'buy' ? -quoteAmount + tax : quoteAmount;
      if (quoteNet < 0n) {
        issues.push({ txHash, kind: 'direction', problem: `tax ${tax} is larger than the sell amount ${quoteAmount}` });
        return;
      }
      trades.push({
        blockNumber: s.block_number,
        logIndex: s.log_index,
        txHash,
        side,
        quoteNet,
        quoteTax: tax,
        quoteGross,
        tokenAmount: side === 'buy' ? tokenSide : -tokenSide,
        sqrtPriceX96: BigInt(sa.sqrtPriceX96),
        tick: Number(sa.tick),
        swapSender: sa.sender,
        executor: ta.executor,
        referrer: ta.referrer,
      });
    });

    // The tax a trade pays must be exactly what the hook credits to recipients in the quote currency.
    const credited = list
      .filter((r) => QUOTE_CREDIT_STREAMS.includes(r.stream))
      .map((r) => JSON.parse(r.args) as { currency: string; amount: string })
      .filter((c) => getAddress(c.currency) === quote)
      .reduce((sum, c) => sum + BigInt(c.amount), 0n);
    if (credited !== taxInTx) {
      issues.push({ txHash, kind: 'credits', problem: `tax ${taxInTx} but credits ${credited}` });
    }
  }
  return { trades, issues };
}

/** Replaces the trades table with a fresh join of the stored logs. Deterministic: same logs, same rows. */
export function rebuildTrades(db: Db, plan: IndexPlan): TradeIssue[] {
  const { trades, issues } = joinTrades(db, plan);
  db.exec('DELETE FROM trades');
  const insert = db.prepare(
    'INSERT INTO trades (block_number, log_index, tx_hash, side, quote_net, quote_tax, quote_gross, token_amount, sqrt_price_x96, tick, swap_sender, executor, referrer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const t of trades) {
    insert.run(
      t.blockNumber,
      t.logIndex,
      t.txHash,
      t.side,
      t.quoteNet.toString(),
      t.quoteTax.toString(),
      t.quoteGross.toString(),
      t.tokenAmount.toString(),
      t.sqrtPriceX96.toString(),
      t.tick,
      t.swapSender,
      t.executor,
      t.referrer,
    );
  }
  return issues;
}
