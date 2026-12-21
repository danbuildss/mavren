# VISION

> Long-term direction. This describes where we want to go; it does not approve any scope. Scope lives in `PRODUCT.md` and `DECISIONS.md`.

## Mission

Build an open-source agent that understands onchain token markets accurately and, once it has proven itself, manages liquidity honestly and within strict limits.

**Keldrin provides verified financial intelligence. Mavren uses verified financial intelligence to manage liquidity.**

## Where it starts

Mavren starts as Dan's personal experiment. Its first research market is Keldrin ($KELD) on Base, a Clanker V5 token. KELD is small and transparent enough to study end to end.

## Where it could go

| Stage | Meaning |
|---|---|
| v0.1 | Understands and monitors the $KELD market accurately. |
| v0.2 | Produces auditable simulations and financial reports. |
| v0.3 | Demonstrates reliable risk management and accounting. |
| v1.0 | An open-source, configurable framework that independent operators can fork and run. Subject to security and execution-readiness reviews. |
| Later | Possibly a product in the Keldrin ecosystem for other token founders. Commercialisation comes after the product is proven. |

Liquidity venues may grow over time from Clanker V5 (monitoring and fee accounting) to Uniswap V4, Uniswap V3 and Aerodrome.

## What Mavren will never be

- A wash-trading, volume-faking or price-management tool.
- A black box. Every number must be traceable to onchain evidence and a documented method.
- An agent whose LLM can override financial or security controls.

## A known tension, stated honestly

Clanker V5 locks the launch liquidity and blocks every add and removal. Mavren therefore cannot provide liquidity in KELD's own pool. Whether and where Mavren ever makes markets for KELD is an open question (D-008). The simulation work exists to answer it with evidence.
