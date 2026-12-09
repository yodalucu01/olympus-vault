// STL (binary) -> welded, simplified, quantized-free GLB (positions + uint16/32 indices). Normals are computed in the browser.
import fs from "node:fs"; import { MeshoptSimplifier } from "meshoptimizer";
const [inp, out, target = "60000"] = process.argv.slice(2);
let b = fs.readFileSync(inp); let n = b.readUInt32LE(80);
if (84 + n * 50 !== b.length) { // ASCII STL -> binary layout in memory
  const txt = b.toString("latin1"), re = /vertexs+(S+)s+(S+)s+(S+)/g, vs = []; let m;
  while ((m = re.exec(txt))) vs.push(+m[1], +m[2], +m[3]);
  n = vs.length / 9; const nb = Buffer.alloc(84 + n * 50); nb.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) nb.writeFloatLE(vs[t * 9 + k], 84 + t * 50 + 12 + k * 4);
  b = nb;
}
const map = new Map(), pos = [], idx = new Uint32Array(n * 3); const q = 1e4;
for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
  const o = 84 + t * 50 + 12 + k * 12, x = b.readFloatLE(o), y = b.readFloatLE(o + 4), z = b.readFloatLE(o + 8);
  const key = Math.round(x * q) + "," + Math.round(y * q) + "," + Math.round(z * q);
  let i = map.get(key); if (i === undefined) { i = pos.length / 3; map.set(key, i); pos.push(x, y, z); } idx[t * 3 + k] = i;
}
await MeshoptSimplifier.ready;
const P = new Float32Array(pos);
const tgt = Math.min(idx.length, +target * 3);
let [s, err] = MeshoptSimplifier.simplify(idx, P, 3, tgt, 0.02, ["LockBorder"]);
// compact vertices
const remap = new Int32Array(P.length / 3).fill(-1), np = []; const ni = new Uint32Array(s.length);
for (let i = 0; i < s.length; i++) { let v = remap[s[i]]; if (v < 0) { v = remap[s[i]] = np.length / 3; np.push(P[s[i]*3], P[s[i]*3+1], P[s[i]*3+2]); } ni[i] = v; }
const V = new Float32Array(np), big = V.length / 3 > 65535, I = big ? ni : Uint16Array.from(ni);
const min = [1e9,1e9,1e9], max = [-1e9,-1e9,-1e9]; for (let i = 0; i < V.length; i++) { min[i%3] = Math.min(min[i%3], V[i]); max[i%3] = Math.max(max[i%3], V[i]); }
const pad = (n) => (n + 3) & ~3, vb = Buffer.from(V.buffer), ib = Buffer.from(I.buffer), ibl = pad(ib.length);
const bin = Buffer.alloc(vb.length + ibl); vb.copy(bin, 0); ib.copy(bin, vb.length);
const json = { asset: { version: "2.0", generator: "olympus stl2glb" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  buffers: [{ byteLength: bin.length }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: vb.length, target: 34962 }, { buffer: 0, byteOffset: vb.length, byteLength: ib.length, target: 34963 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: V.length / 3, type: "VEC3", min, max }, { bufferView: 1, componentType: big ? 5125 : 5123, count: I.length, type: "SCALAR" }] };
let js = Buffer.from(JSON.stringify(json)); js = Buffer.concat([js, Buffer.alloc(pad(js.length) - js.length, 0x20)]);
const glb = Buffer.alloc(12 + 8 + js.length + 8 + bin.length);
glb.writeUInt32LE(0x46546c67, 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
glb.writeUInt32LE(js.length, 12); glb.writeUInt32LE(0x4e4f534a, 16); js.copy(glb, 20);
glb.writeUInt32LE(bin.length, 20 + js.length); glb.writeUInt32LE(0x004e4942, 24 + js.length); bin.copy(glb, 28 + js.length);
fs.writeFileSync(out, glb);
console.log(inp.split(/[\/]/).pop(), "tris", n, "->", I.length / 3, "verts", V.length / 3, "size", (glb.length / 1e6).toFixed(2) + "MB", "dims", max.map((m, i) => (m - min[i]).toFixed(1)).join("x"));
