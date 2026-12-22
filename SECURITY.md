# SECURITY

Security, permissions and financial boundaries. These rules are not overridden by any note, agent suggestion or LLM output.

## 1. Read-only (D-002, APPROVED)

Mavren v0.x must not:

- hold or load a private key, seed phrase or signing credential
- sign or submit any transaction or signed message
- swap, transfer, approve, claim fees, add or remove liquidity, or create pools or tokens
- call any write endpoint of any provider (Bankr wallet writes, Clanker deploy API)
- spend money on paid services without founder approval

Enforcement, built in from M1:

- The RPC adapter exposes **read methods only** (`eth_call`, `eth_getLogs`, `eth_getBlockByNumber`, `eth_blockNumber`, `eth_chainId`, …). `eth_sendRawTransaction` and signing methods are not implemented. A test asserts this.
- No wallet client and no account object exist in the codebase.
- Bankr keys, when used later, must be **read-only** keys. Mavren checks the key's capabilities at startup and refuses to run if it can write.

## 2. Market integrity

No wash trading, artificial volume, price management or coordinated trading. This also applies to simulations. A strategy that only "works" by inflating volume or recycling creator tax is rejected.

## 3. Secrets

- Secrets live only in environment variables or the host's secret store. They are never in the repository, logs, reports, fixtures or chat.
- `config/example.env` contains placeholders only.
- Logs redact URLs that contain API keys.
- GitHub secret scanning and push protection are enabled on the repository (seen 2026-12-21).
- **Telegram (M6):** `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are GitHub repository secrets. The bot key is part of every Telegram request URL, so Mavren never prints request URLs, and Telegram errors have the key removed. The chat ID is never printed either, because Actions logs of a public repository are public. The bot is send-only (D-020).

## 4. Future execution (not in scope)

Any execution capability needs all of the following, each recorded in `DECISIONS.md`:

1. A separately approved scope.
2. Legal and compliance review, especially since the operator is the token's creator.
3. A security review.
4. Deterministic limits (per-trade, daily, slippage, inventory) enforced in code **outside** the LLM and **outside** the wallet provider. Bankr's own limits are not sufficient alone: raw transactions are priced only on native value.
5. Pre-trade transaction simulation and validation.
6. A kill switch, disabled-by-default configuration, and readiness evidence.

## 5. LLM boundary

The LLM may only explain numbers that deterministic code has already produced. It cannot change a number, a threshold, a configuration or a control. Narrative output is checked against the source JSON (D-010).

## 6. Data safety

- Stale-data checks: every report states the block, the time and how old its data is. If the age passes a threshold, the report is marked degraded.
- Cross-source checks: an RPC chain-ID check, and block-hash continuity for reorgs.
- Inputs from external APIs are validated with schemas, and unexpected shapes fail closed.

## 7. Repository visibility

The repository is public, and Notes.MD is committed to it (D-007 APPROVED). Founder-private notes, operational details and wallet labels that should stay private must not be committed anywhere in it.
