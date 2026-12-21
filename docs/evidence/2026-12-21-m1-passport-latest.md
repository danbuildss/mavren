# M1 evidence — KELD market passport at the latest block

- Date: 2026-12-21
- Command: `npm run build && node dist/cli/index.js verify --out docs/evidence`
- RPC: https://mainnet.base.org (public), chain 8453
- Raw passport: [passport-keld-base-73493405.json](passport-keld-base-73493405.json)

```
Reading Keldrin on chain 8453 via https://mainnet.base.org …
Mavren market passport · Keldrin (KELD)
Status: VERIFIED   (12/12 checks passed)
Read at block 73493405 (2026-12-21T21:37:36.000Z) on chain 8453

Token        0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC  keldrin / KELD, 18 decimals, supply 1,000,000,000
Pool ID      0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97
Pair         KELD / ETH   fee 0, tick spacing 200
Hook         0x5E320eA6278107968C119942E57d876c5F922AcC
Launched     block 67823431 (2026-12-08T18:37:41.000Z), tx 0x6dfe0e4869ac24b778359eec829576125a1882ab9eb3c027d2169f16d1220a43

Tax          buy 1% · sell 1%
  per trade  Clanker 0.5% · creator side 0.5% · burn 0% · dividends 0% · integrator 0%
Reward slots 0x0AC6…9726 100% (creator slot)
Creator      0x783fEea75434a8777008f3030212f7D7FC522b2e
Dividends    none

Liquidity    adds/removals gated by hook: yes
Price        0.000000007978503708747973 ETH per KELD  (tick 186474)

Checks
  [PASS] The Clanker V5 factory launched this token
  [PASS] Factory and hook point at the configured hook and PoolManager
  [PASS] The hook has this pool registered for this token
  [PASS] keccak256(PoolKey) equals the pool ID
  [PASS] PoolKey currencies and hook match the token, its quote currency and the configured hook
  [PASS] The launch block timestamp equals the launch time stored by the hook
  [PASS] The hook's declared permissions match the permission bits in its address
  [PASS] Every liquidity add and removal must pass through the hook
  [PASS] Current effective tax equals the configured tax (no anti-snipe surcharge active)
  [PASS] Reward slot weights add up to 100%
  [PASS] The creator's reward slot pays the creator fee recipient on the factory
  [PASS] Factory and hook agree on the dividend contract

Passport written to docs/evidence/passport-keld-base-73493405.json
```
