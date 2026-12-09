import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(1200, 400); document.body.appendChild(r.domElement);
const name = new URLSearchParams(location.search).get("m") || "athena";
new GLTFLoader().load(`/assets/3d/${name}.glb`, (g) => {
  const geo = g.scene.children[0].geometry; geo.computeVertexNormals(); geo.rotateX(-Math.PI / 2); geo.computeBoundingBox(); const c = new THREE.Vector3(); geo.boundingBox.getCenter(c); geo.translate(-c.x, -geo.boundingBox.min.y, -c.z);
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Scene(); s.background = new THREE.Color(0x222222); s.add(new THREE.HemisphereLight(0xffffff, 0x333333, 1.5)); const d = new THREE.DirectionalLight(0xffffff, 2); d.position.set(1, 2, 3); s.add(d);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xddd5c8, roughness: 0.6 })); m.rotation.y = (i * Math.PI) / 2; s.add(m);
    const cam = new THREE.PerspectiveCamera(30, 1, 1, 2000); cam.position.set(0, 65, 300); cam.lookAt(0, 65, 0);
    r.setViewport(i * 300, 0, 300, 400); r.setScissor(i * 300, 0, 300, 400); r.setScissorTest(true); cam.aspect = 300 / 400; cam.updateProjectionMatrix(); r.render(s, cam);
  }
  document.title = "done";
});
