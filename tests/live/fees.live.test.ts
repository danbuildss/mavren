import { describe, expect, it } from 'vitest';
import { createReadOnlyChain } from '../../src/chain/readOnlyChain.js';
import { clankerV5FeeEscrowAbi } from '../../src/protocols/clanker-v5/abis.js';
import { fixtureEscrowCredits, KELD_PLAN, KELD_RECIPIENT } from '../unit/helpers/keldFixture.js';

/** The real claim (escrow `Claimed`, tx 0xa78036df…d11f) and the amount Mavren's ledger says it paid. */
const CLAIM_BLOCK = 68223414n;
const CLAIM_AMOUNT = 392064961492953879n;
const FIXTURE_END = 67825500n;

describe('live: KELD creator fee escrow', () => {
  it('owed equals the ledger before and after the real claim, and at the end of the recorded fixture', { timeout: 60_000 }, async () => {
    const official = createReadOnlyChain(process.env.MAVREN_RPC_URL || 'https://mainnet.base.org');
    const owed = (blockNumber: bigint) =>
      official.readContract({ address: KELD_PLAN.feeEscrow, abi: clankerV5FeeEscrowAbi, functionName: 'owed', args: [KELD_RECIPIENT, KELD_PLAN.quoteCurrency], blockNumber }) as Promise<bigint>;
    expect(await owed(FIXTURE_END)).toBe(fixtureEscrowCredits());
    expect(await owed(CLAIM_BLOCK - 1n)).toBe(CLAIM_AMOUNT);
    expect(await owed(CLAIM_BLOCK)).toBe(0n);
  });
});
