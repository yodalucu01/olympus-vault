# Launch Olympus Vault on Robinhood Chain

One script puts everything the site's proof sections need on chain, then fills them in. It was rehearsed end to end
on a local chain with Robinhood Chain's id (`node launch/rehearse.mjs`, passes in about a minute).

Robinhood Chain's RPC is blocked on some home networks: run it from the VPS (Node 22+).

1. `node launch/launch.mjs --treasury 0xYOUR_WALLET`
   The first run makes a deployer key in `launch/state/` (never printed) and stops with one line:
   `FUND ME: send at least 0.006 ETH and 0.2 USDG on Robinhood Chain to 0x…`
   (measured: about 52 million gas for the whole run, about 0.001 ETH at 0.02 gwei; the rest is margin and agent gas).
2. Send that from your wallet, then run the same command again. It deploys and records, in order:
   the ML-DSA-65 verifier (CREATE2, salt 0), OlympusPlans (your wallet as treasury), a demo vault made offline,
   a FAST transfer, an x402 invoice paid by an agent, the OverLimit and NotAgent refusals as real reverted
   transactions with `cast` replays, NIST mode with a transfer verified on chain, and Sourcify verification.
3. It writes `web/site/proof/evidence.json`, `proof/agents.txt`, `try/live.json` and `launch/state/companion.env`
   (append that to the production companion's environment so the subscribe page knows the Plans contract).
   Add `--github https://github.com/<org>/<repo>` once the public repository exists.

If anything stops it, run the same command again: every finished step is kept in `launch/state/state.json`.
Keep `launch/state/` private (the deployer key and the demo vault's files are in it).

## The verifier on six more networks (like the reference: Ethereum, Arbitrum, Base, OP, BNB, Polygon)

`launch/verifiers.mjs` puts the same ML-DSA-65 verifier, at the same CREATE2 address
`0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b`, on Ethereum, Arbitrum One, Base, OP Mainnet, BNB Chain and Polygon,
verifies it on Sourcify and adds each network to `web/site/proof/evidence.json`. It uses the same deployer key.

1. `node launch/verifiers.mjs --check` is read-only: CREATE2 deployer present, verifier already there, and the gas
   cost right now. Measured 2026-12-09 (with 50% margin): Ethereum 0.0020 ETH, Arbitrum 0.00008 ETH, Base 0.00002 ETH,
   OP 0.000004 ETH, BNB 0.0002 BNB, Polygon 1.04 POL.
2. Send that much to the deployer on each network, then `node launch/verifiers.mjs` (or `--only 8453,10`).
3. Rehearsed on local chains with those six ids: `node launch/rehearse-verifiers.mjs` (about 20 s).
