# olympus-vault-cli

The online half of Olympus Vault. The vault's keys live on an offline machine. That machine signs actions and shows them as QR codes. This companion reads those codes and does the online work:

- **Relayer**: deploys a vault from its genesis QR and puts signed actions on chain. FAST mode is commit then reveal. STRICT mode is a Winternitz one-time signature. NIST mode is ML-DSA-65 checked on chain. The relayer also runs the one-time NIST setup: it deploys the shared verifier through CREATE2 at `0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b`, stores the key data, binds it in 7 parts and calls `setDsaKey`.
- **Sync**: sends the vault's on-chain state back to the offline machine as a QR, sealed with ML-KEM to that vault's key.
- **Agents**: hot keys that spend only inside an allowance the vault signed. There are two kinds: scheduled payments, and x402 agents that pay HTTP 402 invoices. The demo paid API is at `/demo/premium`.
- **Guardian**: watches outflows against dollar rules (max single, max daily, unknown owner). When a rule is broken it calls `evacuate()`, which sends everything to the vault's fixed cold address. It runs locally, or hosted for Guardian Pro subscribers.
- **Hosted services**: plans and holder checks (`OlympusPlans`), a holders gate that gives GitHub repo access to token holders, studio buyback and burn, and a support bot (Claude, `claude-opus-5-5`).
- **Dashboard and CLI**: a dashboard and a command-line tool. Networks: Robinhood Chain (home, 4663), Ethereum, Base, Arbitrum, Optimism, BNB Chain and Polygon.

## Install

```
npm install -g olympus-vault-cli     # once published; from this folder: npm install && npm link
olympus companion                    # http://127.0.0.1:5894, the link printed carries the local token
```

Requires Node 22 or newer. Data is stored in `~/.olympus` (change it with `OLYMPUS_DATA`).

## Commands

```
olympus companion [--port 5894]          dashboard + relayer + agents + guardian
olympus token                            print the dashboard link (with this machine's local token)
olympus status <vault>                   a vault's network, mode, counters and balances
olympus networks                         the networks a vault can live on
olympus submit <frames.txt>              relay an action signed offline (fast, strict or NIST)
olympus nist <vault>                     one-time NIST setup (gas only)
olympus register <vault> <genesis.txt>   learn a vault's keys from its deploy QR
olympus agents                           list agents and what they may still spend
olympus agent new <vault> scheduled --to 0x… --amount 25 --every-hours 24
olympus agent new <vault> x402 --max 1
olympus agent fetch <id> <url> --max 0.25
olympus agent pause|resume <id>
olympus guardian <vault> [--max-single 1000] [--max-daily 2500] [--unknown-owner]
```

Add `--chain <id>` to any command to choose the network.

`node bin/admin-password.mjs [.env]` writes `OLYMPUS_ADMIN_HASH`, the password for the support inbox.

## Environment

| Variable | Meaning |
|---|---|
| `OLYMPUS_RELAYER_KEY` | hot key that pays gas for deploys and relays |
| `OLYMPUS_GUARDIAN_KEY` | hot key that may only call `evacuate()` |
| `OLYMPUS_RPC`, `OLYMPUS_RPC_<chainId>` | RPC endpoints |
| `OLYMPUS_CHAIN_ID` | the configured network (default 4663) |
| `OLYMPUS_USDG`, `OLYMPUS_USDG_SYMBOL`, `OLYMPUS_USDG_DECIMALS` | stablecoin of the configured network |
| `OLYMPUS_DATA` | data folder |
| `PORT`, `HOST` | listen address (default `127.0.0.1:5894`) |
| `OLYMPUS_ALLOWED_HOSTS`, `OLYMPUS_ALLOWED_ORIGIN` | extra Host / Origin values to accept |
| `OLYMPUS_TRUST_PROXY=1` | believe `X-Real-IP` / `X-Forwarded-For` (only behind your own proxy) |
| `OLYMPUS_POLL_MS` | agent / guardian loop interval |
| `OLYMPUS_HOSTED=1` | hosted mode (public routes only, holder re-checks) |
| `OLYMPUS_SITE` | site link (placeholder `https://olympus-vault.xyz`) |
| `OLYMPUS_NATIVE_USD`, `OLYMPUS_TOKEN_PRICES` | fixed prices for guardian rules (`0xToken=1.5,…`); otherwise native coins use Coinbase spot and stablecoins count as $1 |
| `OLYMPUS_EVACUATE_TOKENS` | extra tokens the guardian evacuates and counts |
| `OLYMPUS_AGENT_ALLOW_HOSTS` | `host:port` list that x402 agents may call even when it is private |
| `OLYMPUS_PLANS`, `OLYMPUS_PLANS_CHAIN`, `OLYMPUS_PLANS_FROM` | the plans contract, its chain, and the first block to scan |
| `OLYMPUS_REQUIRE_PLAN=0` | no Guardian Pro needed for agents (self-hosting) |
| `OLYMPUS_DEMO_PAYEE`, `OLYMPUS_DEMO_PRICE`, `OLYMPUS_DEMO_VAULTS` | demo x402 API: payee, price, and an allowlist of payer vaults |
| `OLYMPUS_TOKEN`, `OLYMPUS_TOKEN_RPC`, `OLYMPUS_TOKEN_CHAIN_ID`, `OLYMPUS_TOKEN_EXPLORER` | the project token (holders gate, studio) |
| `OLYMPUS_HOLDER_MIN`, `OLYMPUS_HOLDER_HOLD_SECONDS`, `OLYMPUS_HOLDERS_RECHECK_MS`, `OLYMPUS_HOLDERS_REPO` | holders gate |
| `GITHUB_HOLDERS_TOKEN`, `GITHUB_API` | GitHub token for repo invites |
| `OLYMPUS_STUDIO_KEY` | studio page password (otherwise generated in `studio/secrets.json`) |
| `OLYMPUS_BURN_SECRET` | encrypts the buyback wallet; without it the studio asks for a passphrase every time |
| `OLYMPUS_BURN_MAX_USD`, `OLYMPUS_BURN_DAY_USD` | buyback limits |
| `ANTHROPIC_API_KEY` | support bot |
| `OLYMPUS_SUPPORT_DAILY_USD`, `OLYMPUS_SUPPORT_TTL_DAYS`, `OLYMPUS_SUPPORT_MAX_CONVS`, `OLYMPUS_SUPPORT_STARTS_PER_HOUR` | support limits |
| `OLYMPUS_ADMIN_HASH` | support inbox password hash |

## Security model

- **The vault's keys never come online.** Every action is signed offline. The contract checks a hash-chain link, a Winternitz signature or an ML-DSA-65 signature. The companion checks each bundle locally too (action hash, identity signature) before it spends gas.
- **The online keys can do very little.** The relayer key only pays gas. An agent key spends only within its signed daily, total, expiry and recipient limits. The guardian key can only move everything to the owner's cold address, which is fixed at deploy time. An evacuation also cancels all agents.
- **The local API needs a token.** State-changing routes require `x-olympus-token`. Requests also need a matching `Host` and `Origin`, so other websites and DNS rebinding cannot drive the companion. The dashboard gets the token through the `#token=` link printed at start.
- **Outbound calls are guarded.** Agent HTTP calls cannot reach private, loopback or link-local addresses, including names that resolve to them. Redirects are not followed. Responses are size-capped.

## Fixes over the original

Each fix is marked `Olympus fix:` in the code.

1. Hosted Guardian rules can be set only by the vault's cold (evacuate-to) address. Paying for a plan does not give control over the rules.
2. The holders gate stays closed unless `OLYMPUS_HOLDER_MIN` is greater than 0.
3. Holders gate against token-moving:
   - the balance must have been held `OLYMPUS_HOLDER_HOLD_SECONDS` back on chain;
   - every holder is re-checked every 5 minutes, and access is revoked if the balance drops;
   - each wallet binds to one GitHub user and each GitHub user to one wallet;
   - a wallet cannot switch to another account within 24 h.
4. The Guardian re-arms after an evacuation (when funds return or rules are saved). It counts every tracked asset, including the native coin, in dollars.
5. Proxy headers are trusted only with `OLYMPUS_TRUST_PROXY=1`. Lockout maps evict their oldest entry instead of being wiped.
6. Support bot limits:
   - a daily dollar cap on model spend;
   - per-IP limits on starts, messages and polls;
   - a time-to-live and a cap on stored conversations;
   - admin password attempts are rate-limited before scrypt runs.
7. A local auth token is required for state-changing routes, and the Host and Origin headers are checked.
8. Agent fetch blocks SSRF (private, loopback and link-local addresses, DNS-resolved names included) and needs an explicit `max` per call.
9. The demo x402 verifier accepts a payment only if:
   - the paying contract is a genuine Olympus vault (code check) or on the allowlist;
   - the token, amount and payee are the expected ones;
   - the invoice is one it issued;
   - neither the invoice nor the transaction has been used before.
10. `olympus submit` records the relayed action locally, so the Guardian's "unknown owner" rule does not trip on the owner's own CLI relays.
11. The studio buyback wallet is encrypted with `OLYMPUS_BURN_SECRET` or a passphrase. The secret is never written to disk.

Also fixed along the way:

- Background loops (agents, Guardian) never overlap. The next pass starts only after the last one ends, so one breach cannot fire several evacuations.
- The holders hold-period check uses the chain's clock, not the server's.
- The companion exits with a clear message when its port is already in use.

## Tests

```
npm test
```

The tests run fully offline. They start a local Hardhat node on port 8549 from `../contracts`, inject the CREATE2 deployer, deploy mock USDG and the plans contract, and run the companion against them using the public Hardhat test accounts.

## License

MIT. See `LICENSE` and `NOTICE` for credits.
