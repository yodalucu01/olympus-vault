// The support chat's answers when no Claude key is set: the common questions, answered from what the site and the
// code say, never more. Anything else goes to a person. Each entry: words that must appear (any of), and the answer.
const PERSON = "Press \"Talk to a person\" and the team will reply here.";
const FAQ = [
  [["seed", "private key", "recovery phrase", "24 words", "mnemonic"], "Never share your seed or any key with anyone, us included: no one on the team will ever ask for it. The seed lives only in the offline app. To recover a vault, enter your 24 words in the app on a new offline computer, or rebuild them from two of your three Shamir shares."],
  [["genuine", "sha256", "sha-256", "checksum", "hash", "verify the", "verify download", "fake"], "Every release has a SHA256SUMS file next to it on /download/. Windows: (Get-FileHash \".\\Olympus Vault Setup 0.1.0.exe\" -Algorithm SHA256).Hash, then compare it with the line in SHA256SUMS. Linux and macOS: sha256sum -c SHA256SUMS --ignore-missing. If anything differs, delete the file and tell us."],
  [["download", "install", "windows", "linux", "mac", "macos", "dmg", "exe", "appimage"], "Version 0.1.0 is out for Windows (Setup .exe) and Linux (portable .tar.gz) on /download/. The macOS build follows. The first builds are not signed by Microsoft or Apple yet, so the system asks once before the first launch; /download/ shows the steps."],
  [["offline", "internet", "network", "airgap", "air-gap", "air gap"], "The desktop app can't reach the network at all: its window may only talk to the app itself, so the seed and keys never leave that computer. Actions leave as animated QR codes or a file. /download/ shows how to check it yourself, including watching it in a firewall."],
  [["quantum", "ml-dsa", "slh-dsa", "ml-kem", "nist", "fips"], "Three NIST post-quantum keys come from your seed: ML-DSA-65 (FIPS 204) signs actions, SLH-DSA-128s (FIPS 205) signs the vault's birth and key changes, ML-KEM-768 (FIPS 203) seals the status the app reads back. There is no ECDSA key that a quantum computer could break."],
  [["fast", "strict", "mode", "modes", "proof"], "Each vault picks how the contract checks an action: Fast (a hash chain, cheapest), Strict (a one-time Winternitz signature checked on chain) or NIST (the ML-DSA-65 signature verified by the contract itself). Changing mode is itself a signed action."],
  [["agent", "agents", "x402", "allowance", "ai"], "An AI agent gets an allowance you sign once in the offline app: token, daily cap, total cap, expiry and, if you want, one fixed recipient. The contract enforces it: over the cap it refuses (OverLimit), after you revoke it refuses (NotAgent). The agent's own key only holds gas. You can try it on /try/."],
  [["guardian", "evacuate", "hacked", "stolen", "emergency"], "The Guardian watches your vault around the clock. It can do one thing only: move everything to the cold address you locked in at the start and cancel every agent. It can't choose where funds go, so it can't steal them."],
  [["shamir", "duress", "decoy", "backup", "lost"], "Backups: split your seed into three Shamir shares, any two rebuild it and one alone reveals nothing. A duress password opens a decoy vault instead of the real one. Both are in the desktop app."],
  [["how much", "guardian pro", "price", "pricing", "cost", "plan", "plans", "pro", "team", "subscribe", "subscription", "pay", "usdg", "free"], "Core is free for good: the offline vault and its keys. Guardian Pro is 19 USDG a month (190 a year), Team 79 USDG a month (790 a year), paid on Robinhood Chain to a plans contract with no owner and fixed prices. Holding the token minimum in your vault gives Pro for free. Payments open when the contract is live: see /subscribe/."],
  [["token", "ca", "contract address", "buy", "chart", "holder", "holders"], "The token's contract address shows at the top of the site the moment it is live, with a Buy link; until then any address you see elsewhere is not ours. Holders of the minimum get Pro free and read access to the private source: see /holders/."],
  [["audit", "audited", "safe", "secure", "trust", "tests", "test"], "The contracts and app have 198 automated tests, all passing, and an internal review published on /proof/. There is no external audit yet, so keep amounts you can afford to test with. /proof/ links every check."],
  [["chain", "robinhood", "network", "ethereum", "base", "arbitrum"], "Olympus Vault lives on Robinhood Chain: plans, the token and holder perks are there. A vault can also be made for Ethereum, Base, Arbitrum, OP, BNB Chain or Polygon with the same contract; each vault is fixed to the network in its signed genesis."],
  [["hello", "hi", "hey", "gm"], "Hi! Ask about downloading, how the offline keys work, agents, the Guardian, plans or the token. For anything about your own vault or a payment, press \"Talk to a person\"."],
];

/// The best answer for `text`, or a pointer to a person.
export function faqReply(text) {
  const t = " " + String(text || "").toLowerCase().replace(/[^a-z0-9.\-\s]/g, " ").replace(/\s+/g, " ") + " ";
  let best = null, score = 0;
  for (const [words, answer] of FAQ) {
    const s = words.reduce((n, w) => n + (t.includes(" " + w + " ") || (w.includes(" ") && t.includes(w)) ? w.length : 0), 0);
    if (s > score) { score = s; best = answer; }
  }
  return best ? best + (best.includes("Talk to a person") ? "" : "\n\nAnything else? " + PERSON) : "I can answer the basics: downloads, the offline keys, agents, the Guardian, plans and the token. For this one, " + PERSON.charAt(0).toLowerCase() + PERSON.slice(1);
}
