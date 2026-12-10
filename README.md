# Olympus Vault

[![ci](https://github.com/yodalucu01/olympus-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/yodalucu01/olympus-vault/actions/workflows/ci.yml)
[![release](https://github.com/yodalucu01/olympus-vault/actions/workflows/release.yml/badge.svg)](https://github.com/yodalucu01/olympus-vault/releases)
[![npm](https://img.shields.io/npm/v/olympus-vault-cli)](https://www.npmjs.com/package/olympus-vault-cli)

An offline, post-quantum crypto vault for Robinhood Chain.

The seed and three NIST post-quantum keys (ML-DSA-65, SLH-DSA-128s, ML-KEM-768) are made and kept on a computer that never goes online. Approvals leave that computer as an animated QR code or a file. An on-chain contract (`OlympusVault`) checks every approval itself. AI agents can spend only inside allowances the vault signed, with daily and total caps, and a Guardian can only move funds to a cold address the owner fixed in advance.

Website: https://olympus-vault.xyz · X: [@olympusvaultxyz](https://x.com/olympusvaultxyz)

## Status

What exists today, and what does not yet. This table is kept honest on purpose.

| Part | State |
| --- | --- |
| Website | Live at https://olympus-vault.xyz |
| Desktop app 0.1.0 (macOS, Windows, Linux) | Built in public by GitHub Actions, published on [Releases](https://github.com/yodalucu01/olympus-vault/releases) with `SHA256SUMS` |
| Companion CLI | Published on npm as [`olympus-vault-cli`](https://www.npmjs.com/package/olympus-vault-cli) |
| Contracts (`OlympusVault`, `OlympusMLDSA65`, `OlympusPlans`) | Written and tested (see below). **On Robinhood Chain:** verifier `0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b` and OlympusPlans `0x9D9eD61a537A96278aCCdB04c86aD88743f587a9`, both source verified on Sourcify (exact match). A public demo vault is not deployed yet; see https://olympus-vault.xyz/proof/ |
| Token | Not launched yet. The contract address will be shown on the site and on X at launch |
| External audit | **None.** Everything here is tested by the team only |

## Repository

| Folder | What it is |
| --- | --- |
| `contracts/` | Solidity: the vault, the on-chain ML-DSA-65 verifier (with a SHAKE implementation) and the plans contract. Hardhat tests |
| `core/` | Shared JavaScript: key derivation, signing, QR frames, ML-KEM sealing. Used by the app and the companion |
| `app/` | The offline desktop app (Electron). It refuses to run with a network path open |
| `companion/` | The online half (`olympus-vault-cli`): relayer, sync, agents, Guardian, hosted plans and the owner panel |
| `web/` | The website and its deploy files |
| `launch/` | Scripts that deploy the contracts and record the public proof transactions |

## Tests

199 automated tests and checks, all passing on the `main` branch in CI:

```
cd contracts && npm ci && npx hardhat test        # 41 tests
cd app       && npm ci && node test/headless.mjs  # 104 checks, about 3 minutes
cd companion && npm ci && npm test                # 24 tests on a local chain
cd app       && node test/real-chain.mjs          # 30 checks: app -> QR -> companion -> contract
```

The last one runs the whole path on a local chain with Robinhood Chain's id: the offline app signs, the companion reads the QR frames and relays, and the contract accepts the real signature and rejects a changed one and a replay.

You can also try the cryptography in your browser at https://olympus-vault.xyz/try/: sign, flip one bit, and watch the check fail.

## Security model in one paragraph

Keys never exist on a networked machine. The contract, not the companion, decides whether an action is valid: in FAST mode by a hash-chain link, in STRICT mode by a one-time Winternitz key, and in NIST mode by an ML-DSA-65 signature verified on chain. The companion only carries messages and can't forge one. Agents hold hot keys whose power is limited by an allowance the vault signed. The Guardian can only call `evacuate()`, which sends funds to the cold address fixed at genesis. None of this has been reviewed by an outside auditor yet.

## Credits and license

MIT. Portions are derived from Vantyx (MIT, Copyright (c) 2026 Vantyx Labs); see `contracts/LICENSE.vantyx`. Photo credits for the website are on https://olympus-vault.xyz/credits.html.
