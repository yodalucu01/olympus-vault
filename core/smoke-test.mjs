// Quick smoke test of the shared core: checksums, key derivation, Winternitz, hash chain, QR frames,
// Shamir, genesis, ML-KEM sync sealing and ML-DSA-65. Run: node core/smoke-test.mjs
import * as C from './index.mjs';
const t0=Date.now();
console.log('checksum', C.checksum('0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359')==='0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359');
const m=C.newMnemonic(); const master=C.masterFromMnemonic(m); const k=C.deriveKeys(master);
const k2=C.deriveKeys(C.masterFromMnemonic(m)); console.log('deterministic',C.hex(k.dsa.publicKey)===C.hex(k2.dsa.publicKey), 'pk',k.dsa.publicKey.length,'slh',k.slh.publicKey.length,'kem',k.kem.publicKey.length);
const ah=C.keccakHex('0x1234');
const tree=C.wotsTree(master,0,4); const sig=C.wotsSign(master,0,5,ah); console.log('wots ok',C.wotsVerify(ah,5,sig,tree.path(5),tree.root),'wots bad',C.wotsVerify(C.keccakHex('0x99'),5,sig,tree.path(5),tree.root));
const ch=C.chainOf(master,0,8); console.log('chain link0 hashes to head', C.keccakHex(ch.link(0))===ch.head);
const fr=C.toFrames({a:'x'.repeat(2000),n:5}); const col=C.frameCollector(); let r; for(const f of fr.reverse()) r=col.add(f); console.log('frames',fr.length,r.done&&r.value.n===5);
const sh=C.shamirSplit(m,C.keccak('0xabcd')); console.log('shamir', C.shamirJoin(sh[0],sh[2])===m.trim(), C.shamirJoin(sh[1],sh[2])===m.trim());
const st=C.newVaultState({mnemonic:m,chainId:4663,chainLen:16,wotsHeight:3}); const g=C.makeGenesis(m,st); console.log('genesis',C.verifyGenesis(g,4663));
const sy=C.sealSync({nonce:3},g.ml_kem_public,C.keccak('0x01').slice(0,24)); console.log('sync',C.openSync(m,sy).nonce===3);
const s=C.dsaSign(k.dsa.secretKey,ah); console.log('dsa',C.dsaVerify(s,ah,k.dsa.publicKey),s.length);
const pc=C.precompute(k.dsa.publicKey); console.log('precompute',pc.A.length,pc.B.length);
console.log(C.describe(2,C.hex(C.actionData.setAllowance({agent:'0x'+'11'.repeat(20),token:'0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',daily:5000000n,total:50000000n,expiry:1800000000,recipient:null}))));
console.log('ms',Date.now()-t0);
