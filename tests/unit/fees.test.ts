import { describe, expect, it } from 'vitest';
import { computeFees } from '../../src/fees/accounting.js';
import { getMeta, openDb, setMeta, type Db } from '../../src/store/db.js';
import { unitsToFixed } from '../../src/util/decimal.js';
import { fixture, fixtureEscrowCredits, KELD_PLAN, KELD_RECIPIENT, syncFixture } from './helpers/keldFixture.js';

const ETH = KELD_PLAN.quoteCurrency;
const OTHER_TOKEN = '0x1111111111111111111111111111111111111111';
const eth = (x: bigint) => unitsToFixed(x, 18, 18);
const TARGET = Number(fixture.target.number);

function check(f: ReturnType<typeof computeFees>, id: string) {
  return f.checks.find((c) => c.id === id)!.status;
}

/** Add an escrow event for the KELD recipient at the synced block (synthetic: the fixture ends before the real claim). */
function addEscrow(db: Db, logIndex: number, kind: 'Credited' | 'Claimed', amount: bigint, txHash: string) {
  const args = kind === 'Credited' ? { recipient: KELD_RECIPIENT, currency: ETH, amount: amount.toString() } : { recipient: KELD_RECIPIENT, currency: ETH, destination: KELD_RECIPIENT, amount: amount.toString() };
  db.prepare('INSERT INTO logs (block_number, log_index, block_hash, tx_hash, tx_index, address, stream, event, topics, data, args) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    TARGET,
    logIndex,
    fixture.target.hash,
    txHash,
    0,
    KELD_PLAN.feeEscrow,
    `escrow:${kind}:${KELD_RECIPIENT}`,
    kind,
    '[]',
    '0x',
    JSON.stringify(args),
  );
}

function setOwed(db: Db, owed: bigint) {
  setMeta(db, 'escrow_owed', JSON.stringify({ block: fixture.target.number, balances: [{ recipient: KELD_RECIPIENT, currency: ETH, owed: owed.toString() }] }));
}

const tx = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

describe('creator fee accounting on real KELD history (recorded)', () => {
  it('earned equals the escrow credits and the onchain owed balance; every check passes', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const f = computeFees(db);
    const credits = fixtureEscrowCredits();
    expect(credits > 0n).toBe(true);
    expect(f.totals.earned).toBe(eth(credits));
    expect(f.totals.unclaimedThisMarket).toBe(eth(credits));
    expect(f.totals.claimedThisMarket).toBe(eth(0n));
    expect(f.claims).toHaveLength(0);
    expect(f.recipients).toHaveLength(1);
    expect(f.recipients[0]).toMatchObject({ recipient: KELD_RECIPIENT, currency: ETH, onchainOwed: eth(credits), creditedOther: eth(0n) });
    // the escrow read is stored by sync
    expect(JSON.parse(getMeta(db, 'escrow_owed')!).balances[0].owed).toBe(credits.toString());
    // Clanker's share is reported for context, and equal up to rounding
    expect(f.protocolShare.recipients).toHaveLength(1);
    for (const c of f.checks.filter((c) => c.id !== 'usd-price-fresh')) expect(c.status, c.id).toBe('pass');
  });

  it('fails when the onchain owed balance differs from the ledger by even 1 wei', async () => {
    const db = openDb(':memory:');
    await syncFixture(db, fixtureEscrowCredits() - 1n);
    const f = computeFees(db);
    expect(check(f, 'escrow-balance-matches-chain')).toBe('fail');
    expect(f.status).toBe('FAILED');
  });

  it('fails when a hook credit has no matching escrow credit', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    db.prepare("DELETE FROM logs WHERE rowid = (SELECT rowid FROM logs WHERE stream LIKE 'escrow:Credited:%' ORDER BY block_number LIMIT 1)").run();
    const f = computeFees(db);
    expect(check(f, 'creator-credits-in-escrow')).toBe('fail');
    expect(f.status).toBe('FAILED');
  });

  it('reports a historical block without the onchain comparison', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const f = computeFees(db, { toBlock: 67824000n });
    expect(f.checks.some((c) => c.id === 'escrow-balance-matches-chain')).toBe(false);
    expect(BigInt(f.totals.earned.replace('.', '')) < fixtureEscrowCredits()).toBe(true);
  });
});

describe('claims and attribution (D-012, synthetic events on top of the real history)', () => {
  it('a claim of the whole balance is attributed pro rata between this market and another token', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const mine = fixtureEscrowCredits();
    const other = 3n * mine; // another token's credit: this market holds 1/4 of the balance
    const claim = 2n * mine; // claim half of the balance
    addEscrow(db, 100000, 'Credited', other, tx(1));
    addEscrow(db, 100001, 'Claimed', claim, tx(2));
    setOwed(db, mine + other - claim);
    const f = computeFees(db);
    const expectedMine = (claim * mine) / (mine + other); // = mine / 2, rounded down
    expect(f.claims).toHaveLength(1);
    expect(f.claims[0]).toMatchObject({
      amount: eth(claim),
      balanceBefore: eth(mine + other),
      attributedThisMarket: eth(expectedMine),
      attributedOther: eth(claim - expectedMine),
      destination: KELD_RECIPIENT,
      txHash: tx(2),
    });
    const r = f.recipients[0]!;
    expect(r.creditedOther).toBe(eth(other));
    expect(r.unclaimedThisMarket).toBe(eth(mine - expectedMine));
    expect(r.unclaimedOther).toBe(eth(other - (claim - expectedMine)));
    expect(r.ledgerBalance).toBe(eth(mine + other - claim));
    expect(f.totals.earned).toBe(eth(mine)); // earned is unchanged by claims or other tokens
    for (const id of ['creator-credits-in-escrow', 'claims-within-balance', 'claim-attribution-sums', 'escrow-balance-matches-chain']) expect(check(f, id), id).toBe('pass');
  });

  it('a claim when only this market has a balance is 100% this market (KELD today)', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const mine = fixtureEscrowCredits();
    addEscrow(db, 100000, 'Claimed', mine, tx(3));
    setOwed(db, 0n);
    const f = computeFees(db);
    expect(f.claims[0]!.attributedThisMarket).toBe(eth(mine));
    expect(f.claims[0]!.attributedOther).toBe(eth(0n));
    expect(f.totals.unclaimedThisMarket).toBe(eth(0n));
    expect(f.status === 'FAILED').toBe(false);
  });

  it('fails when a claim exceeds the balance before it', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const mine = fixtureEscrowCredits();
    addEscrow(db, 100000, 'Claimed', mine + 1n, tx(4));
    setOwed(db, 0n);
    const f = computeFees(db);
    expect(check(f, 'claims-within-balance')).toBe('fail');
    expect(f.status).toBe('FAILED');
  });

  it('ignores other currencies when attributing ETH claims', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    db.prepare('INSERT INTO logs (block_number, log_index, block_hash, tx_hash, tx_index, address, stream, event, topics, data, args) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      TARGET,
      100000,
      fixture.target.hash,
      tx(5),
      0,
      KELD_PLAN.feeEscrow,
      `escrow:Credited:${KELD_RECIPIENT}`,
      'Credited',
      '[]',
      '0x',
      JSON.stringify({ recipient: KELD_RECIPIENT, currency: OTHER_TOKEN, amount: '5' }),
    );
    const f = computeFees(db);
    expect(f.recipients[0]!.creditedOther).toBe(eth(0n));
    expect(check(f, 'escrow-balance-matches-chain')).toBe('pass');
  });
});
