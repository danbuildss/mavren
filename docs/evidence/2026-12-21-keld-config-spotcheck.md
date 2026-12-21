# M0 research spot-check — KELD onchain configuration

- Date: 2026-12-21
- RPC: https://mainnet.base.org (public), chain id 0x2105 (8453)
- Block: 73300293 (every read pinned to this block)
- Tooling: viem 2.58.14, clanker-sdk 5.1.1 ABIs (scratch script, not project code)
- Purpose: research verification only. This is NOT M1; M1 will rebuild this as tested code.

## Raw output

```
block 73300293
isLaunchToken true
creatorRights {
 "originalCreator": "0x783fEea75434a8777008f3030212f7D7FC522b2e",
 "currentCreator": "0x783fEea75434a8777008f3030212f7D7FC522b2e",
 "pendingCreator": "0x0000000000000000000000000000000000000000",
 "creatorFeeRecipient": "0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726",
 "poolId": "0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97",
 "metadataEditable": true
}
poolConfig [
 true,
 false,
 "0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC",
 "0x0000000000000000000000000000000000000000",
 "0x783fEea75434a8777008f3030212f7D7FC522b2e",
 "0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726",
 {
  "protocolTaxShare": 10000000,
  "minimumProtocolFeeRate": 500000,
  "maximumProtocolFeeRate": 1000000,
  "protocolFeeRecipient": "0x7a2E54E3aa9C4D02F6C9B950DcD33054D2043829"
 },
 {
  "startTotalFeeRate": 99000000,
  "windowSeconds": 20
 },
 1796755061,
 true,
 "0x0000000000000000000000000000000000000000",
 "0x0000000000000000000000000000000000000000",
 {
  "buyTaxRate": 1000000,
  "sellTaxRate": 1000000,
  "creatorAllocationShare": 100000000,
  "burnAllocationShare": 0,
  "dividendAllocationShare": 0,
  "integratorAllocationShare": 0,
  "minimumDividendHolding": "0"
 }
]
feeSlots [
 {
  "recipient": "0x0AC6f85C955c1658570e9d3d1CB3b3e72A1A9726",
  "admin": "0x783fEea75434a8777008f3030212f7D7FC522b2e",
  "weightBps": 10000,
  "isCreator": true
 }
]
effectiveFeeRates isBuy=true [
 {
  "quoteRate": "10000000000000000000000",
  "burnRate": "0",
  "protocolRate": "5000000000000000000000",
  "creatorRate": "5000000000000000000000",
  "dividendRate": "0",
  "integratorRate": "0",
  "surchargeRate": "0"
 },
 false
]
effectiveFeeRates isBuy=false [
 {
  "quoteRate": "10000000000000000000000",
  "burnRate": "0",
  "protocolRate": "5000000000000000000000",
  "creatorRate": "5000000000000000000000",
  "dividendRate": "0",
  "integratorRate": "0",
  "surchargeRate": "0"
 },
 false
]
dividendOf 0x0000000000000000000000000000000000000000
name keldrin
symbol KELD
decimals 18
totalSupply 1000000000000000000000000000
slot0 1052199513667125927078821912094357 189890 0 0 liquidity 52773175673615602515063
price token1 per token0 (KELD per ETH, ETH is currency0) 176374999.6785954 => ETH per KELD 5.669737784959772e-9
```

## Reading the output

| Field | Value | Meaning |
|---|---|---|
| `isLaunchToken` | true | KELD was launched by the Base Clanker V5 factory |
| poolId | `0x4698741c…baac97` | Uniswap V4 pool ID |
| quote currency | `0x000…000` | Native ETH pair |
| buy / sell tax | 1,000,000 / 1e8 = 1% each | Clanker 0.5% of trade, creator side 0.5% |
| creator split | 100% to reward recipients | No dividends, burn or integrator |
| fee slots | 1 slot, weight 10,000 bps, `isCreator` | Single reward recipient |
| dividend contract | none | — |
| launch time | 1796755061 = 2026-12-08 18:37:41 UTC | Indexing start lies at or before this |
| supply / decimals | 1,000,000,000 / 18 | — |
| slot0 lpFee | 0 | Consistent with "tax, not LP fee" |
| price | ≈ 5.67e-9 ETH per KELD (float approximation) | Not a reported metric; M3 will compute it exactly |

Not checked here: the PoolKey → poolId recomputation, locked-liquidity event evidence, swap/tax semantics. These are part of M1.
