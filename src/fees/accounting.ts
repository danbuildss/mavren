import { getAddress } from 'viem';
import type { Check } from '../discovery/passport.js';
import { loadPlan } from '../indexer/stats.js';
import type { EscrowOwed } from '../indexer/sync.js';
import { loadUsdSeries, usdAnswerAt, WINDOWS } from '../metrics/flow.js';
import { usdAt } from '../metrics/usd.js';
import { getMeta, type Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';

/**
 * Creator fee accounting (methodology: docs/methodology/fee-accounting.md, `fee-accounting/1`).
 *
 * - Earned: the hook's `CreatorTaxCredited` events for this market's pool, exact per trade.
 * - Escrow ledger: per recipient and currency, every escrow `Credited` and `Claimed` event in order.
 *   Credits in the same transaction as a matching hook credit are this market's; any other credit is
 *   from another source (another token the recipient earns on).
 * - Claims pay the recipient's whole pooled balance. Each claim is attributed to this market in proportion
 *   to this market's share of the balance just before the claim (D-012), rounded down; the remainder is
 *   attributed to other sources. Raw and attributed figures are both reported.
 * - Read-only: Mavren never claims (D-015).
 */

export const FEES_METHODOLOGY = 'fee-accounting/1';

interface LedgerEvent {
  block: number;
  logIndex: number;
  txHash: string;
  kind: 'credit' | 'claim';
  amount: bigint;
  destination?: string;
  /** For credits: true if matched to this market's hook credit in the same transaction. */
  thisMarket?: boolean;
}

export interface ClaimRow {
  block: number;
  timestamp: string | null;
  txHash: string;
  recipient: string;
  currency: string;
  destination: string;
  amount: string;
  /** D-012: the part attributed to this market, and to other sources. */
  attributedThisMarket: string;
  attributedOther: string;
  balanceBefore: string;
  usd: string | null;
}

export interface RecipientLedger {
  recipient: string;
  currency: string;
  firstCreditBlock: number | null;
  lastCreditBlock: number | null;
  earnedThisMarket: string;
  creditedOther: string;
  claimed: string;
  claimedThisMarket: string;
  claimedOther: string;
  unclaimedThisMarket: string;
  unclaimedOther: string;
  /** All sources: credits − claims, from events. */
  ledgerBalance: string;
  /** `owed(recipient, currency)` read onchain by the last sync (only when reporting at the synced block). */
  onchainOwed: string | null;
}

export interface FeeReport {
  methodology: typeof FEES_METHODOLOGY;
  status: 'VERIFIED' | 'DEGRADED' | 'FAILED';
  market: { id: string; token: string; poolId: string };
  block: { number: string; timestamp: string | null; syncedBlock: string };
  quoteCurrency: string;
  /** Creator tax earned by this market, per window, with USD at each credit's block. */
  earned: { window: string; credits: number; amount: string; usd: string | null }[];
  recipients: RecipientLedger[];
  claims: ClaimRow[];
  totals: { earned: string; claimedThisMarket: string; unclaimedThisMarket: string; unclaimedUsd: string | null; usdPerQuote: string | null; usdFresh: boolean | null };
  /** For context: Clanker's protocol share from the same trades. */
  protocolShare: { recipients: string[]; amount: string };
  checks: Check[];
}

const parse = <T>(s: string) => JSON.parse(s) as T;

export function computeFees(db: Db, options: { toBlock?: bigint } = {}): FeeReport {
  const plan = loadPlan(db);
  const synced = BigInt(getMeta(db, 'synced_block') ?? '-1');
  const toBlock = options.toBlock ?? synced;
  if (toBlock > synced) throw new MavrenError('USAGE', `data only reaches block ${synced}; cannot report up to ${toBlock}`);
  if (toBlock < plan.launchBlock) throw new MavrenError('USAGE', `block ${toBlock} is before the launch block ${plan.launchBlock}`);
  const to = Number(toBlock);
  const atSynced = toBlock === synced;
  const q = (x: bigint) => unitsToFixed(x, plan.quoteDecimals, 18);
  const ts = (b: number) => (db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(b) as { timestamp: number } | undefined)?.timestamp ?? null;
  const iso = (t: number | null) => (t === null ? null : new Date(t * 1000).toISOString());
  const series = loadUsdSeries(db, plan, to);
  const usdOf = (amount: bigint, block: number): string | null => {
    if (!series) return null;
    const a = usdAnswerAt(series, block);
    return a === null ? null : ratioToFixed(amount * a, 10n ** BigInt(plan.quoteDecimals + series.decimals), 2);
  };

  // ---- hook credits for this market (the stream is filtered by pool id)
  const hook = (db.prepare("SELECT block_number, log_index, tx_hash, args FROM logs WHERE stream = 'hook:CreatorTaxCredited' AND block_number <= ? ORDER BY block_number, log_index").all(to) as {
    block_number: number;
    log_index: number;
    tx_hash: string;
    args: string;
  }[]).map((r) => {
    const a = parse<{ recipient: string; currency: string; amount: string }>(r.args);
    return { block: r.block_number, logIndex: r.log_index, txHash: r.tx_hash, recipient: getAddress(a.recipient), currency: getAddress(a.currency), amount: BigInt(a.amount) };
  });

  const checks: Check[] = [];
  const add = (id: string, description: string, ok: boolean, detail: string) => checks.push({ id, description, status: ok ? 'pass' : 'fail', detail });

  const owedMeta = atSynced ? (JSON.parse(getMeta(db, 'escrow_owed') ?? 'null') as EscrowOwed | null) : null;
  const recipients: RecipientLedger[] = [];
  const claims: ClaimRow[] = [];
  let unmatchedHook = 0;
  let claimOverBalance = 0;
  let attributionBroken = 0;
  let owedMismatch = 0;
  let owedMissing = 0;

  const pairs = [...new Set(hook.map((h) => `${h.recipient}|${h.currency}`))].sort();
  for (const pair of pairs) {
    const [recipient, currency] = pair.split('|') as [string, string];
    const mine = hook.filter((h) => h.recipient === recipient && h.currency === currency);

    // escrow events for this recipient and currency
    const credited = (db.prepare('SELECT block_number, log_index, tx_hash, args FROM logs WHERE stream = ? AND block_number <= ?').all(`escrow:Credited:${recipient}`, to) as {
      block_number: number;
      log_index: number;
      tx_hash: string;
      args: string;
    }[])
      .map((r) => ({ r, a: parse<{ currency: string; amount: string }>(r.args) }))
      .filter(({ a }) => getAddress(a.currency) === currency);
    const claimed = (db.prepare('SELECT block_number, log_index, tx_hash, args FROM logs WHERE stream = ? AND block_number <= ?').all(`escrow:Claimed:${recipient}`, to) as {
      block_number: number;
      log_index: number;
      tx_hash: string;
      args: string;
    }[])
      .map((r) => ({ r, a: parse<{ currency: string; destination: string; amount: string }>(r.args) }))
      .filter(({ a }) => getAddress(a.currency) === currency);

    // match each hook credit to one escrow credit in the same transaction with the same amount
    const pool = new Map<string, number[]>(); // key tx|amount → indexes of escrow credits
    credited.forEach(({ r, a }, i) => {
      const k = `${r.tx_hash}|${a.amount}`;
      pool.set(k, [...(pool.get(k) ?? []), i]);
    });
    const isMine = new Set<number>();
    for (const h of mine) {
      const list = pool.get(`${h.txHash}|${h.amount}`);
      if (list && list.length > 0) isMine.add(list.shift()!);
      else unmatchedHook++;
    }

    const events: LedgerEvent[] = [
      ...credited.map(({ r, a }, i) => ({ block: r.block_number, logIndex: r.log_index, txHash: r.tx_hash, kind: 'credit' as const, amount: BigInt(a.amount), thisMarket: isMine.has(i) })),
      ...claimed.map(({ r, a }) => ({ block: r.block_number, logIndex: r.log_index, txHash: r.tx_hash, kind: 'claim' as const, amount: BigInt(a.amount), destination: getAddress(a.destination) })),
    ].sort((x, y) => x.block - y.block || x.logIndex - y.logIndex);

    let balMine = 0n;
    let balOther = 0n;
    let earned = 0n;
    let creditedOther = 0n;
    let claimedAll = 0n;
    let claimedMine = 0n;
    for (const e of events) {
      if (e.kind === 'credit') {
        if (e.thisMarket) {
          balMine += e.amount;
          earned += e.amount;
        } else {
          balOther += e.amount;
          creditedOther += e.amount;
        }
        continue;
      }
      const before = balMine + balOther;
      if (e.amount > before) claimOverBalance++;
      // D-012: pro rata to this market's share of the balance just before the claim, rounded down
      const partMine = before === 0n ? 0n : (e.amount * balMine) / before;
      const partOther = e.amount - partMine;
      if (partMine + partOther !== e.amount || partMine < 0n || partMine > balMine) attributionBroken++;
      balMine -= partMine;
      balOther -= partOther;
      claimedAll += e.amount;
      claimedMine += partMine;
      claims.push({
        block: e.block,
        timestamp: iso(ts(e.block)),
        txHash: e.txHash,
        recipient,
        currency,
        destination: e.destination!,
        amount: q(e.amount),
        attributedThisMarket: q(partMine),
        attributedOther: q(partOther),
        balanceBefore: q(before),
        usd: usdOf(e.amount, e.block),
      });
    }

    const ledgerBalance = balMine + balOther;
    let onchain: string | null = null;
    if (owedMeta) {
      const row = owedMeta.balances.find((b) => getAddress(b.recipient) === recipient && getAddress(b.currency) === currency);
      if (!row) owedMissing++;
      else {
        onchain = q(BigInt(row.owed));
        if (BigInt(row.owed) !== ledgerBalance) owedMismatch++;
      }
    }
    recipients.push({
      recipient,
      currency,
      firstCreditBlock: mine[0]?.block ?? null,
      lastCreditBlock: mine.at(-1)?.block ?? null,
      earnedThisMarket: q(earned),
      creditedOther: q(creditedOther),
      claimed: q(claimedAll),
      claimedThisMarket: q(claimedMine),
      claimedOther: q(claimedAll - claimedMine),
      unclaimedThisMarket: q(balMine),
      unclaimedOther: q(balOther),
      ledgerBalance: q(ledgerBalance),
      onchainOwed: onchain,
    });
  }

  // ---- earned per window (this market, quote currency)
  const reportTs = ts(to);
  const quoteCredits = hook.filter((h) => h.currency === getAddress(plan.quoteCurrency));
  const earned = WINDOWS.map((w) => {
    const from = w.seconds === Infinity ? -Infinity : reportTs === null ? NaN : reportTs - w.seconds;
    const inWin = quoteCredits.filter((h) => {
      const t = ts(h.block);
      return w.seconds === Infinity || (t !== null && t > from);
    });
    const amount = inWin.reduce((s, h) => s + h.amount, 0n);
    let usdNum = 0n;
    let usdOk = !!series;
    for (const h of inWin) {
      const a = series ? usdAnswerAt(series, h.block) : null;
      if (a === null) usdOk = false;
      else usdNum += h.amount * a;
    }
    return {
      window: w.id,
      credits: inWin.length,
      amount: q(amount),
      usd: usdOk && series ? ratioToFixed(usdNum, 10n ** BigInt(plan.quoteDecimals + series.decimals), 2) : null,
    };
  });

  // ---- totals in the quote currency
  const quoteRows = recipients.filter((r) => r.currency === getAddress(plan.quoteCurrency));
  const sum = (k: keyof RecipientLedger) => quoteRows.reduce((s, r) => s + BigInt(String(r[k]).replace('.', '')), 0n);
  const totalEarned = sum('earnedThisMarket');
  const totalClaimedMine = sum('claimedThisMarket');
  const totalUnclaimed = sum('unclaimedThisMarket');
  const usdNow = usdAt(db, plan, to);
  const totals = {
    earned: q(totalEarned),
    claimedThisMarket: q(totalClaimedMine),
    unclaimedThisMarket: q(totalUnclaimed),
    unclaimedUsd: usdNow ? ratioToFixed(totalUnclaimed * usdNow.answer, 10n ** BigInt(plan.quoteDecimals + usdNow.decimals), 2) : null,
    usdPerQuote: usdNow ? ratioToFixed(usdNow.answer, 10n ** BigInt(usdNow.decimals), 2) : null,
    usdFresh: usdNow ? usdNow.fresh : null,
  };

  // ---- protocol share, for context
  const prot = (db.prepare("SELECT args FROM logs WHERE stream = 'hook:ProtocolFeeCredited' AND block_number <= ?").all(to) as { args: string }[]).map((r) =>
    parse<{ recipient: string; currency: string; amount: string }>(r.args),
  );
  const protocolShare = {
    recipients: [...new Set(prot.map((p) => getAddress(p.recipient)))].sort(),
    amount: q(prot.filter((p) => getAddress(p.currency) === getAddress(plan.quoteCurrency)).reduce((s, p) => s + BigInt(p.amount), 0n)),
  };

  // ---- checks
  add('creator-credits-in-escrow', "Every creator credit from the hook has a matching escrow credit (same transaction, recipient, currency and amount)", unmatchedHook === 0, `${hook.length - unmatchedHook}/${hook.length} matched`);
  add('claims-within-balance', 'No claim exceeds the escrow balance just before it', claimOverBalance === 0, `${claims.length} claim(s), ${claimOverBalance} over balance`);
  add('claim-attribution-sums', 'Each claim is split between this market and other sources so that the parts add up to the claim (D-012)', attributionBroken === 0, `${claims.length} claim(s) checked`);
  if (atSynced) {
    add(
      'escrow-balance-matches-chain',
      "Credits minus claims equals the escrow's owed balance read onchain at the synced block, for every recipient and currency",
      owedMeta !== null && owedMismatch === 0 && owedMissing === 0,
      owedMeta === null ? 'not read; run mavren sync' : `${recipients.length - owedMismatch - owedMissing}/${recipients.length} balances equal`,
    );
  }
  const usdCheckOk = !plan.usdFeed || (usdNow !== null && usdNow.fresh);
  const usdCheck: Check = { id: 'usd-price-fresh', description: "The USD price is no older than the feed's heartbeat", status: usdCheckOk ? 'pass' : 'fail', detail: usdNow ? `age ${usdNow.ageSeconds ?? 'unknown'} s` : plan.usdFeed ? 'no USD price stored' : 'no USD feed configured' };
  checks.push(usdCheck);
  const status = checks.some((c) => c !== usdCheck && c.status === 'fail') ? 'FAILED' : usdCheckOk ? 'VERIFIED' : 'DEGRADED';

  return {
    methodology: FEES_METHODOLOGY,
    status,
    market: { id: plan.marketId, token: plan.token, poolId: plan.poolId },
    block: { number: toBlock.toString(), timestamp: iso(reportTs), syncedBlock: synced.toString() },
    quoteCurrency: plan.quoteCurrency,
    earned,
    recipients,
    claims,
    totals,
    protocolShare,
    checks,
  };
}

export function renderFees(f: FeeReport): string {
  const passed = f.checks.filter((c) => c.status === 'pass').length;
  const d = (x: string, p = 6) => {
    const [w, fr = ''] = x.split('.');
    return fr ? `${w}.${fr.slice(0, p)}` : w!;
  };
  const usd = (x: string | null) => (x === null ? '' : ` ($${x})`);
  return [
    `Mavren creator fees — ${f.market.id}`,
    `Block ${f.block.number}${f.block.timestamp ? ` (${f.block.timestamp})` : ''}`,
    '',
    `Earned        ${f.totals.earned} ETH (creator tax from every trade, exact)`,
    `Claimed       ${f.totals.claimedThisMarket} ETH (attributed to this market)`,
    `Unclaimed     ${f.totals.unclaimedThisMarket} ETH${usd(f.totals.unclaimedUsd)} waiting in the Clanker escrow${f.totals.usdFresh === false ? ' (USD price STALE)' : ''}`,
    '',
    'Earned by window (USD at each trade)',
    ...f.earned.map((e) => `  ${e.window.padEnd(4)} ${String(e.credits).padStart(6)} trades  ${d(e.amount).padStart(12)} ETH${usd(e.usd)}`),
    '',
    'Recipients',
    ...f.recipients.flatMap((r) => [
      `  ${r.recipient} (currency ${r.currency === '0x0000000000000000000000000000000000000000' ? 'ETH' : r.currency})`,
      `    earned here ${r.earnedThisMarket} · from other sources ${r.creditedOther} · claimed ${r.claimed}`,
      `    in escrow ${r.ledgerBalance} (this market ${r.unclaimedThisMarket}, other ${r.unclaimedOther})${r.onchainOwed === null ? '' : ` · onchain owed ${r.onchainOwed}`}`,
    ]),
    '',
    `Claims (${f.claims.length})`,
    ...f.claims.map((c) => `  ${c.timestamp ?? `block ${c.block}`}  ${c.amount} ETH${usd(c.usd)} to ${c.destination}  [this market ${c.attributedThisMarket}, other ${c.attributedOther}]  tx ${c.txHash}`),
    '',
    `Clanker's share of the same trades: ${f.protocolShare.amount} ETH (to ${f.protocolShare.recipients.join(', ')})`,
    'Mavren only reads these balances. It never claims (D-015); claims are made by the recipient on clanker.world.',
    '',
    `Checks (${passed}/${f.checks.length} passed):`,
    ...f.checks.map((c) => `  [${c.status === 'pass' ? 'PASS' : 'FAIL'}] ${c.id} — ${c.detail}`),
    '',
    `Status: ${f.status}`,
  ].join('\n');
}
