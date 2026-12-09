# Deploying the Olympus Vault website

Two parts on one server:

1. **The static site**: `web/site/` copied to `/var/www/olympus-vault/site`, served by nginx (`nginx.conf` here).
2. **The companion in hosted mode**: `companion/` (`node bin/olympus.mjs companion`) on `127.0.0.1:5894`. nginx
   proxies `/api/*`, `/demo/*`, `/studio` and `/logo.svg` to it. In hosted mode it answers only `/api/token`,
   `/api/hosted/*`, `/api/holders/*`, `/api/support/*`, `/api/studio/*`, `/studio` and `/logo.svg` (everything
   else, `/demo/*` included, is 404: no relaying, agents or deployments for strangers).

The domain is not decided. `olympus-vault.xyz` is a placeholder in three places: `DOMAIN` in the page generator
(`memecoin/tmp/sub-gen.mjs`, then re-run it: it rewrites canonical/og:url, sitemap, robots, llms.txt),
`server_name`/certificate paths in `nginx.conf`, and `OLYMPUS_SITE` below.

## Before launch: what the site shows "at launch", and the file that fills it

| Shown "at launch" | Filled by | Notes |
| --- | --- | --- |
| Download buttons, file list, version, checksums | `site/download/latest.json` | Set `ready: true` and `sha256` per file only when that file and `SHA256SUMS` are online under `/download/v<version>/`. `signed.mac/win` change the first-launch note. |
| Evidence rows (home and /proof): GitHub, Sourcify links, verifier, plans, NIST tx, agent runs | `site/proof/evidence.json` | Real addresses and tx hashes only. Sourcify links are built from `chainId` + address. Re-run the generator after editing it so `/proof/agents.txt` is rebuilt. "7 networks", "one verifier address" switch from "at launch" wording to live wording when entries exist. |
| /try "live demo vault", action-hash compare, deployed ML-DSA-65 verifier check | `site/try/live.json` | `vault`, `verifier`, optional `txs[] {what, hash}`. If `rpc` changes, add it to `connect-src` in the CSP. |
| Token chip (CA, Buy link) | the companion: `/api/token` | Saved in the studio (or `OLYMPUS_TOKEN`). `buy` is the Pons launchpad link for the CA. |

## Run the companion (hosted mode)

Node 22+. Use a systemd unit with an `EnvironmentFile=` (the companion reads only the process environment):

```ini
# /etc/systemd/system/olympus-companion.service
[Service]
WorkingDirectory=/opt/olympus-vault/companion
EnvironmentFile=/etc/olympus/companion.env
ExecStart=/usr/bin/node bin/olympus.mjs companion
Restart=always
User=olympus
```

### Environment (hosted mode)

Required for the site to work:

| Variable | What it does |
| --- | --- |
| `OLYMPUS_HOSTED=1` | Hosted mode: only the hosted routes, holders re-check loop on, the site's origin allowed. |
| `OLYMPUS_SITE` | The site's origin, e.g. `https://olympus-vault.xyz` (default is that placeholder). Its origin is the one allowed to call the API. |
| `OLYMPUS_TRUST_PROXY=1` | Believe nginx's `X-Real-IP` / `X-Forwarded-For` for the rate limiters. Only behind this proxy. |
| `OLYMPUS_ALLOWED_HOSTS` | Comma-separated `Host` values to accept, e.g. `olympus-vault.xyz` (turns the Host check on in hosted mode). |
| `HOST`, `PORT` | Listen address; keep `127.0.0.1` and `5894` (nginx upstream). |
| `OLYMPUS_DATA` | Data folder (support chats, holders, studio, plans). Default `./data`; use e.g. `/var/lib/olympus`. |

Support chat (the Oracle):

| Variable | What it does |
| --- | --- |
| `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`) | The assistant. Without it the chat says the assistant is off and offers a person. |
| `OLYMPUS_ADMIN_HASH` | `salt:hex` from `node bin/admin-password.mjs`; the team's inbox (`/api/support/admin/*`). |
| `OLYMPUS_SUPPORT_DAILY_USD` (5), `OLYMPUS_SUPPORT_TTL_DAYS` (30), `OLYMPUS_SUPPORT_MAX_CONVS` (5000), `OLYMPUS_SUPPORT_STARTS_PER_HOUR` (300) | Spending cap, retention and limits. |

Token, holders and studio:

| Variable | What it does |
| --- | --- |
| `OLYMPUS_TOKEN` | Token CA; otherwise the CA saved in the studio is used. |
| `OLYMPUS_HOLDER_MIN` | Whole tokens needed for GitHub access and free Guardian Pro. `0`/unset keeps the gate closed. |
| `OLYMPUS_HOLDER_HOLD_SECONDS` (3600), `OLYMPUS_HOLDERS_RECHECK_MS` (300000) | How long the balance must have been held; re-check interval. |
| `GITHUB_HOLDERS_TOKEN` | GitHub token that can invite collaborators to the private repos. `GITHUB_API` overrides the API URL. |
| `OLYMPUS_HOLDERS_REPO` | Repos to invite to (default `olympusvault/olympus-vault,olympusvault/holders`). |
| `OLYMPUS_TOKEN_RPC`, `OLYMPUS_TOKEN_CHAIN_ID` (4663), `OLYMPUS_TOKEN_EXPLORER`, `RPC_URL` | Where the token lives. |
| `OLYMPUS_STUDIO_KEY` | Studio key (else generated into `<data>/studio/secrets.json`). |
| `OLYMPUS_BURN_SECRET`, `OLYMPUS_BURN_MAX_USD` (100), `OLYMPUS_BURN_DAY_USD` (300) | Studio buyback wallet passphrase and caps. |

Plans and the hosted Guardian:

| Variable | What it does |
| --- | --- |
| `OLYMPUS_PLANS`, `OLYMPUS_PLANS_FROM`, `OLYMPUS_PLANS_CHAIN` | OlympusPlans address, first block to scan, its chain (once deployed). |
| `OLYMPUS_REQUIRE_PLAN` | `0` turns the plan check off (tests only). |
| `OLYMPUS_GUARDIAN_KEY` | The hosted Guardian's hot key (can only evacuate to each vault's fixed cold address). |
| `OLYMPUS_EVACUATE_TOKENS`, `OLYMPUS_TOKEN_PRICES`, `OLYMPUS_NATIVE_USD` | Extra tokens to watch/evacuate and their prices. |
| `OLYMPUS_RPC`, `OLYMPUS_RPC_<chainId>`, `OLYMPUS_CHAIN_ID` (4663), `OLYMPUS_USDG`, `OLYMPUS_USDG_SYMBOL`, `OLYMPUS_USDG_DECIMALS`, `OLYMPUS_POLL_MS` | Chains and the stablecoin. |

Not used in hosted mode: `OLYMPUS_RELAYER_KEY`, `OLYMPUS_DEMO_*`, `OLYMPUS_AGENT_ALLOW_HOSTS`, `OLYMPUS_ALLOWED_ORIGIN`
(local companion and its demo API).

## Local preview

`node web/dev.mjs` serves `web/site` on http://127.0.0.1:5701 and proxies `/api/*` and `/demo/*` to
`http://127.0.0.1:5894` (`OLYMPUS_API=...` to change it), answering 502 JSON when the companion is down.
