# Methodology: creator fee accounting (`fee-accounting/1`)

- **Command:** `mavren fees` (offline, from the database `mavren sync` builds).
- **Code:** `src/fees/accounting.ts`; the escrow read is in `src/indexer/sync.ts` (`readEscrowOwed`).
- **Decisions:** D-012 (claim attribution, APPROVED), D-015 (Mavren never claims, APPROVED).

## How the money moves

1. Every KELD trade pays a 1% tax to the Clanker V5 hook.
2. The hook splits it between Clanker and the creator reward address.
   - It emits `CreatorTaxCredited(poolId, recipient, currency, amount)` for the creator's part, with this pool's ID.
   - It emits `ProtocolFeeCredited` for Clanker's part.
3. Both parts go into the Clanker FeeEscrow (`0x5dd2…FA61`). It emits `Credited(recipient, currency, amount)` and keeps one balance per recipient and currency, `owed(recipient, currency)`.
4. The escrow does not record which token a credit came from. So if one address earns from several tokens, its balance is pooled.
5. The recipient claims on clanker.world. The escrow pays the whole balance out and emits `Claimed(recipient, currency, destination, amount)`.

Mavren only reads these events and balances. It never claims (D-015).

## Inputs (all stored by `sync`)

- **`hook:CreatorTaxCredited`:** filtered by this pool's ID, from launch.
- **`escrow:Credited:<recipient>` and `escrow:Claimed:<recipient>`:** for every recipient that ever received creator tax from this pool. If the reward address changes, the new one is followed automatically.
- **Block timestamps** of claims (for dates and dollar values).
- **Chainlink ETH/USD** answers (D-017).
- **`owed(recipient, currency)`:** read from the official RPC at the synced block, on every sync, for every recipient and every currency seen in its escrow events (always including the pool's quote currency, ETH).

## Definitions

- **Earned (this market):** the sum of `CreatorTaxCredited` amounts. It is exact per trade, with no estimate.
- **This market's escrow credits:** each hook credit is matched to one escrow `Credited` event in the same transaction with the same recipient, currency and amount.
- **Other sources:** any escrow credit not matched this way, for example from another token the same address earns on.
- **Ledger balance:** for each recipient and currency, all credits minus all claims, in event order.
- **Earned by window:** 24h, 7d, 30d and all time, ending at the report block's timestamp, as in `market-metrics`. USD uses the ETH/USD answer in force at each credit's block.

## Claim attribution (D-012)

A claim pays the whole pooled balance, so it has to be split between this market and other sources. Mavren splits each claim **in proportion to each side's balance just before the claim**:

```
this market's part = floor(claim × this market's balance before ÷ total balance before)
other sources' part = claim − this market's part
```

- Both balances are then reduced by their part.
- Rounding down means any leftover wei is given to other sources, so this market is never over-credited.
- The report shows both the raw claim and the split.
- When this market is the only source, as for KELD today, the split is 100% this market.

**Unclaimed (this market)** = earned − this market's attributed claims.

## Checks

| Check | Fails when |
|---|---|
| `creator-credits-in-escrow` | a hook creator credit has no matching escrow credit |
| `claims-within-balance` | a claim is larger than the ledger balance just before it (it would mean a credit is missing) |
| `claim-attribution-sums` | a claim's two parts do not add up to the claim, or this market's part exceeds its balance |
| `escrow-balance-matches-chain` | at the synced block, credits minus claims differs from the escrow's onchain `owed` by even 1 wei, for any recipient and currency |
| `usd-price-fresh` | the ETH/USD answer is older than its heartbeat. This makes the status DEGRADED, not FAILED: the ETH figures stay exact |

When reporting an earlier block (`--to`), the onchain comparison is skipped, because the stored `owed` was read at the synced block.

## Worked example: KELD at block 73,523,703 (2026-12-21)

- **Reward address:** `0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726`, the only creator-tax recipient since launch.
- **Earned:** 1,428 credits totalling **0.442538684100473702 ETH**, matching the escrow credits one for one.
- **No other sources:** every escrow credit to this address is in a KELD trade transaction.
- **The only claim:** block 68,223,414 (2026-12-09 16:50:58 UTC), tx `0xa78036df…d11f`.
  - It paid **0.392064961492953879 ETH** to the reward address itself.
  - This is exactly the total credited up to that block. `owed` read onchain was 0.392064961492953879 ETH one block before and 0 at the claim block.
  - The balance was 100% KELD, so it is attributed 100% to KELD.
- **Unclaimed:** 0.442538684100473702 − 0.392064961492953879 = **0.050473722607519823 ETH** (about $74.69 at $1,479.77). This equals `owed` read onchain at block 73,523,703, to the wei.
- **Clanker's share of the same trades:** 0.442538684100473175 ETH, to `0x7a2E…3829`. That is 527 wei less in total than the creator's share, which is consistent with odd amounts being rounded in the creator's favour trade by trade. This is not confirmed from the contract source; Mavren reports both totals as recorded.

## Limitations

- **Other sources** are identified only as credits outside this market's trades. Mavren does not say which token they come from.
- **Other currencies:** a recipient can be credited in a currency other than ETH. Those ledgers are kept and checked separately and never mixed with ETH.
- **Ownership:** whether the reward address belongs to the founder is not something the chain can say. Mavren reports the address only.
