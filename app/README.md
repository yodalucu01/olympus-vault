# Olympus Vault (desktop, offline)

The offline half of Olympus: an air-gapped post-quantum vault. A 24-word seed made on this computer gives three
post-quantum keys (ML-DSA-65, SLH-DSA-SHAKE-128s, ML-KEM-768), a hash chain (fast mode) and a Winternitz one-time key
tree (strict mode). Every action is decoded in plain words on this screen, signed here, and leaves as an animated QR
or a file. The online companion relays it; the vault contract checks the proof.

Electron + plain JS. All cryptography comes from the shared core, `core/index.mjs` (a verbatim copy of
`olympus-vault/core/index.mjs`; the build records its SHA-256 in `dist/build-info.json` and Settings → About shows it).

## The app functions

| # | Function | Where |
|---|---|---|
| 1 | Create a vault: 24 words shown once, 3 random words typed back, network (Robinhood Chain 4663 default, Ethereum 1, Base 8453, Arbitrum 42161, OP 10, BNB 56, Polygon 137), FAST/STRICT, optional Guardian + cold address, chain length / WOTS height (512 / 8), progress bar while keys and the tree build in a worker | Welcome → Create |
| 2 | Restore from the 24 words, or from any 2 of the 3 Shamir shares | Welcome |
| 3 | Backup: the words again, or Shamir 2-of-3 shares in a printable view (both need the password again) | Settings → Recovery |
| 4 | Password lock, encrypted local file (core `sealLocal`), duress password that opens a decoy vault with small balances, growing delay after wrong passwords (persisted), auto-lock when idle / on sleep / screen lock | Lock screen, Settings |
| 5 | Genesis: deploy QR (animated) + save as file; then enter the vault address (scan the companion's confirmation QR, or paste it) | Vault |
| 6 | Sync: scan the companion's status QR sealed to the vault's ML-KEM-768 key (`openSync`), or load a file: nonce, chain links used, next one-time key, mode, generation, balances | Vault |
| 7 | Send: stablecoin (USDG / the network's), network coin, or any token by address + decimals → plain-words review (`describe()`) → sign → animated QR + file | Send |
| 8 | Agents: allowance (agent, token, daily cap, total cap, expiry days, recipient anyone / fixed) → review → sign; revoke | Agents |
| 9 | Guardian: set Guardian + cold address | Guardian |
| 10 | Mode switch FAST / STRICT / NIST (NIST shows the companion-setup note and needs it reported or ticked) | Keys |
| 11 | Relayers: approve / remove | Keys |
| 12 | Rotate keys (SLH-DSA-signed); remaining links / one-time keys shown, warning at 10%, the last link is kept for the rotation | Keys |
| 13 | History of signed actions (re-show any kept QR); export state, encrypted with its own password, no secrets in it | History |
| 14 | Verify a genesis or bundle file locally: action hash, ML-DSA-65, commitment + hash-chain link, Winternitz + Merkle path, SLH-DSA on rotations; with the vault's genesis for someone else's bundle | History |
| 15 | Settings: Prove it's offline, lock now, auto-lock, change password, about (versions + SHA-256 of the app's own files and of app.asar), erase | Settings |

QR frames are the core's `OLY1/<i>/<n>/<crc32>/<base32>` (480 chars each). The app shows them at 8 fps with
"frame i / n · size", reads them with the camera (jsQR, any order, CRC-checked), from a pasted block or from a file.

## Offline guarantees

Each is a separate wall; any one of them alone stops a request.

1. **Page policy (CSP)** in `src/renderer/index.html`: `default-src 'self'; script-src 'self'; style-src 'self';
   img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none';
   base-uri 'none'; form-action 'none'`. No fetch, XHR, WebSocket or EventSource can be opened; no remote image, font or
   script loads. Fonts (Cinzel, Inter, DM Mono) are bundled woff2 files from `@fontsource`.
2. **Network layer** (`src/main/main.mjs`, `harden()`): `session.webRequest.onBeforeRequest` cancels every URL that is not
   `file:`, `devtools:`, `data:` or `blob:`; the count is shown in Prove it. A dead proxy (`0.0.0.0:0`) is set, and the
   resolver switch `host-resolver-rules=MAP * ~NOTFOUND` makes every host name fail to resolve.
3. **Window**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (plus `app.enableSandbox()`),
   `webSecurity: true`, no webview tag, no spellcheck (its dictionary download is off), devtools off in the installed app.
   The preload (`src/preload.cjs`) exposes only `olympus.call(cmd, args)` for a fixed list of commands, `saveFile`,
   `openFile`, `about`, `netStatus`, and progress / lock events. The main process accepts IPC only from its own page.
4. **No way out of the page**: `web-contents-created` denies `window.open`, blocks `will-navigate`, `will-redirect`,
   non-local frame navigation and webviews; downloads are cancelled; Chromium background networking, component
   updates, domain reliability, pings, translate, optimization hints and the media router are switched off. There is
   no auto-updater and no crash reporter; the legacy remote module doesn't exist in Electron 45 and its events are refused.
5. **Permissions**: the camera only, video only, only for the app's own page (QR scanning); clipboard write for the copy
   buttons; everything else (microphone, geolocation, notifications, HID/USB/serial, screen capture…) is denied.
6. **Packaged binary** (electron-builder `electronFuses`): RunAsNode off, NODE_OPTIONS and `--inspect` ignored,
   app only from the asar archive, asar integrity checked, cookie encryption on. (GrantFileProtocolExtraPrivileges stays
   on: with it off the page can't load its own bundled script from file://; the CSP and the network layer still apply.)

**Prove it** (Settings → Prove it's offline) tries `fetch()`, an image load and a WebSocket to the internet while the
Wi-Fi is on and shows each one refused, with the CSP directive that refused it, plus the network-layer count.
`npm run test:electron` runs the same proof headlessly and also sends a request from the session itself, below the
page policy, which the network layer must cancel (`net::ERR_BLOCKED_BY_CLIENT`).

## How it is put together

```
src/main/main.mjs        main process: hardening, IPC allowlist, file dialogs, about/hashes, self-test, screenshots (dev)
src/preload.cjs          the bridge: window.olympus.*
src/service/worker.mjs   worker thread running the service (post-quantum math never blocks the window)
src/service/service.mjs  every app function (create, unlock, sign, sync, verify, ...), also used by the headless test
src/service/fastcore.mjs signAction / makeGenesis / openSync mirrors that take already-derived keys (see below)
src/service/networks.mjs the seven networks and their stablecoins
src/renderer/            index.html, styles.css, app.js (plain DOM), fonts/, img/
core/index.mjs           the shared Olympus core, verbatim
scripts/build.mjs        esbuild → dist/ (main.cjs, preload.cjs, worker.cjs, renderer/app.js with qrcode + jsQR inlined)
scripts/icons.mjs        the gold laurel → build/icon.png (512), icon-256.png, icon.ico, renderer/img/mark.png
test/headless.mjs        end-to-end test of every function with a simulated companion
```

Why `fastcore.mjs`: in JavaScript, deriving the SLH-DSA-128s key takes ~9 s and the core's `signAction`, `makeGenesis`
and `openSync` re-derive all keys on each call. The app derives them once (at create) and keeps them in the sealed vault
file, so signing takes well under a second. Each function in `fastcore.mjs` is a line-for-line mirror of the core
function, built only from the core's own primitives; the test checks the outputs against the core (identical preimage,
commitment, Winternitz signature and Merkle path; both ML-DSA signatures verify; both open the same sealed status).

**Vault file** (`%APPDATA%/Olympus Vault/vault.olympus`, mode 0600): `{ app, v, slots: [sealed, sealed] }`. One slot is
the real vault, the other the decoy (duress password) or random filler, in random order, so the file never shows
whether a decoy exists. Each slot is `sealLocal(password, …)`: XChaCha20-Poly1305 under a key from 65,536 rounds of
SHAKE-256. Inside: the seed entropy, the derived keys, the vault state, the genesis, balances and kept bundles. Unlock
always tries both slots. `lockout.json` keeps the wrong-password count (no delay for 2 tries, then 5 s, 10 s, 20 s … 5 min).

**What the companion sends back**
- Deploy confirmation (QR or text): `{"type":"deployed","vault":"0x…","chain_id":4663,"identity":"0x…"}` or just the address.
  If `identity` or `chain_id` is present it must match this vault.
- Status: `sealSync(view, genesis.ml_kem_public, nonce24)` → `{"type":"sync-kem",ct,nonce,sealed}` (plain `{"type":"sync",…}`
  is accepted too, marked unsealed). `view = { vault, chain_id?, nonce, chain_used, next_leaf, mode, epoch, nist_ready?,
  guardian?, evacuate_to?, time?, block?, balances?: [{symbol, address, decimals, amount}] }`. A status for another
  vault or network, or older than the last one (generation, nonce or time), is refused. `next_leaf` never moves back
  (a one-time key is never reused); a generation one ahead applies the signed rotation.

## Build and run

```
npm install            # electron, electron-builder, esbuild, qrcode, jsqr, fonts, the core's @noble deps (all dev deps: everything is bundled)
npm run icons          # only when the logo changes
npm start              # build + run
npm test               # headless end-to-end test (about 4 minutes: SLH-DSA signs in pure JS)
npm run test:electron  # opens the real window hidden, runs Prove it + IPC + QR round trip + session-level block, exits 0/1
npm run dist:dir       # electron-builder --win --dir → release/win-unpacked/Olympus Vault.exe
npx electron-builder --win   # NSIS installer (unsigned)
```

The installed exe accepts `--selftest --selftest-out=<file>` to run the same check on the packaged build.
`electron . --shots=<dir>` (dev builds only) saves screenshots of every screen.

## Known gaps

- Not audited. Not code-signed (Windows SmartScreen will ask once).
- Pure-JS post-quantum math: making the genesis and signing a rotation take about a minute (SLH-DSA-128s signing);
  creating a vault ~15 s (+ ~12 s with a decoy). Everything else is under a second after unlock.
- Balances and agent spending come only from the companion's status; the app can't check them itself (it is offline).
- The decoy vault has its own real keys and a made-up address; it signs normally, but nothing exists on chain for it.
- Camera scanning was exercised with jsQR on rendered frames (self-test), not with a physical webcam in CI.
