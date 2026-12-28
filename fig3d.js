// 3D athlete for Lift & Rehab.
// FIG.solve still works out every joint in 3D for each exercise; this module turns the athlete's bones to match,
// renders her with the same orthographic camera the canvas uses, and hands the picture back to FIG.draw,
// which layers it with the floor, equipment and motion arc.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from './vendor/jsm/environments/RoomEnvironment.js';

const SCALE = 108;                       // model metres -> rig units (the rig is about 180 tall)
const RED = new THREE.Color('#e2382c');
const MAXR = 6;                          // torso muscle regions per exercise

// Your own athletes: prepared .glb files kept only on this device (IndexedDB), never uploaded anywhere.
// Each is stored under 'a:<name>'; 'use' is the name of the one on show (none = the standard athlete).
const NEED = ['Hips', 'Spine02', 'Spine01', 'Spine', 'neck', 'Head'].concat(...['Left', 'Right'].map(s => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map(b => s + b)));
const db = (mode, fn) => new Promise((ok, no) => {
  const o = indexedDB.open('lift-rehab-athlete', 1); o.onerror = () => no(o.error);
  o.onupgradeneeded = () => o.result.createObjectStore('f');
  o.onsuccess = () => { const d = o.result, t = d.transaction('f', mode), r = fn(t.objectStore('f')); t.oncomplete = () => { d.close(); ok(r.result); }; t.onerror = t.onabort = () => { d.close(); no(t.error); }; };
});
const load = async () => {
  const old = await db('readonly', s => s.get('glb'));      // the first version kept a single file: carry it over
  if (old) await db('readwrite', s => { s.put(old, 'a:' + old.name); s.put(old.name, 'use'); return s.delete('glb'); });
  const list = (await db('readonly', s => s.getAllKeys())).filter(k => k.startsWith('a:')).map(k => k.slice(2)), use = await db('readonly', s => s.get('use'));
  return { list, own: list.includes(use) ? await db('readonly', s => s.get('a:' + use)) : null };
};
// Don't let slow phone storage hold up the app: after 5 seconds show the standard athlete.
const { list, own } = await Promise.race([load().catch(() => null), new Promise(ok => setTimeout(ok, 5000, null))]) || { list: [], own: null };
window.Athlete = {
  own: own ? own.name : null,
  list,
  async save(file) {
    const buf = await file.arrayBuffer(), v = new DataView(buf);
    if (buf.byteLength < 20 || v.getUint32(0, true) !== 0x46546C67) throw new Error("That isn't a .glb file");
    const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, v.getUint32(12, true))));
    const has = new Set((j.nodes || []).map(n => n.name)), skinned = (j.nodes || []).filter(n => n.skin !== undefined && n.mesh !== undefined);
    if (NEED.some(n => !has.has(n)) || skinned.length !== 1 || j.meshes[skinned[0].mesh].primitives.length !== 1) throw new Error("That athlete isn't prepared for this app yet");
    const name = file.name.replace(/\.glb$/i, '');
    await db('readwrite', s => { s.put({ name, buf }, 'a:' + name); return s.put(name, 'use'); });
  },
  use: name => db('readwrite', s => name ? s.put(name, 'use') : s.delete('use')),
  remove: name => db('readwrite', s => { s.delete('use'); return s.delete('a:' + name); }),
};
dispatchEvent(new Event('athlete-info'));

let renderer = null;
try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); } catch (e) {}

if (renderer) {
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.setClearColor(0x000000, 0);

  // Studio lighting: room reflections, a key light from the rig's light direction, a cool rim light.
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.8;
  const key = new THREE.DirectionalLight(0xffffff, 1.5); key.position.set(-0.55, 0.75, 0.6); scene.add(key);
  const rim = new THREE.DirectionalLight(0x88ccff, 2.2); rim.position.set(-2, 3, -2); scene.add(rim);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000);

  const root = new THREE.Group(); scene.add(root);
  // Equipment is built in 3D with her, so benches, bars, bands and weights overlap her correctly from every angle.
  const mats = {
    steel: new THREE.MeshStandardMaterial({ color: 0xd5d9df, metalness: 0.9, roughness: 0.28 }),
    cable: new THREE.MeshStandardMaterial({ color: 0xaeb4bd, metalness: 0.7, roughness: 0.4 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x3c414a, metalness: 0.6, roughness: 0.5 }),
    post: new THREE.MeshStandardMaterial({ color: 0x4a505a, metalness: 0.5, roughness: 0.5 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x2b2f37, metalness: 0, roughness: 0.75 }),
    box: new THREE.MeshStandardMaterial({ color: 0x2f343d, metalness: 0, roughness: 0.8 }),
    plate: new THREE.MeshStandardMaterial({ color: 0x22345e, metalness: 0.55, roughness: 0.35 }),
    water: new THREE.MeshStandardMaterial({ color: 0x2f8fd6, metalness: 0, roughness: 0.15, transparent: true, opacity: 0.45, depthWrite: false }),
    ball: new THREE.MeshStandardMaterial({ color: 0xd9621e, metalness: 0, roughness: 0.7 }),
    band: new THREE.MeshStandardMaterial({ color: 0xf0b400, metalness: 0, roughness: 0.55 }),
  };
  const yAxis = new THREE.Vector3(0, 1, 0), CYL = new THREE.CylinderGeometry(1, 1, 1, 28), BALL = new THREE.SphereGeometry(1, 20, 14), CUBE = new THREE.BoxGeometry(1, 1, 1), SEAM = new THREE.TorusGeometry(1, 0.03, 8, 40);
  const mk = (g, m) => new THREE.Mesh(g, m), v3 = a => new THREE.Vector3(a[0], a[1], a[2]);
  const build = {
    line: () => { const g = new THREE.Group(); g.add(mk(CYL, mats.iron), mk(BALL, mats.iron), mk(BALL, mats.iron)); return g; },
    slab: () => mk(CUBE, mats.pad), box: () => mk(CUBE, mats.box),
    band: () => mk(new THREE.BufferGeometry(), mats.band),
    plate: () => { const g = new THREE.Group(), c = mk(CYL, mats.plate), hub = mk(CYL, mats.steel); c.scale.set(1, 3, 1); hub.scale.set(0.16, 3.6, 0.16); g.add(c, hub); return g; },
    water: () => mk(CUBE, mats.water),
    ball: () => { const g = new THREE.Group(), b = mk(BALL, mats.ball); g.add(b); [[0, 0], [Math.PI / 2, 0], [0, Math.PI / 2]].forEach(([x, y]) => { const r = mk(SEAM, mats.pad); r.rotation.set(x, y, 0); g.add(r); }); return g; },
    db: () => {
      const g = new THREE.Group(), cyl = (r, h, y, m) => { const c = mk(CYL, m); c.scale.set(r, h, r); c.position.y = y; g.add(c); };
      cyl(1.3, 22, 0, mats.steel); [-1, 1].forEach(k => { cyl(7.4, 3, 8.5 * k, mats.plate); cyl(6.2, 2.4, 11.2 * k, mats.plate); }); return g;
    },
  };
  const place = {
    line: (g, q) => {
      const a = v3(q.a), b = v3(q.b), d = b.clone().sub(a), L = d.length() || 0.01, r = (q.w || 4) / 2, m = mats[q.c] || mats.iron, [c, e1, e2] = g.children;
      c.position.copy(a).addScaledVector(d, 0.5); c.quaternion.setFromUnitVectors(yAxis, d.multiplyScalar(1 / L)); c.scale.set(r, L, r);
      e1.position.copy(a); e2.position.copy(b); e1.scale.setScalar(r); e2.scale.setScalar(r); g.children.forEach(x => { x.material = m; });
    },
    slab: (g, q) => {      // a flat pad from a to b, q.wide across, with its face toward q.face
      const a = v3(q.a), d = v3(q.b).sub(a), L = d.length(), y = d.clone().normalize(), f = v3(q.face); f.sub(y.clone().multiplyScalar(f.dot(y))).normalize();
      g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, f), y, f));
      g.position.copy(a).addScaledVector(d, 0.5).addScaledVector(f, -3); g.scale.set(q.wide, L, 6);
    },
    box: (g, q) => { g.position.copy(v3(q.c3)); g.scale.set(q.sz[0] * 2, q.sz[1] * 2, q.sz[2] * 2); },
    band: (g, q) => {
      const a = v3(q.a), b = v3(q.b), L = a.distanceTo(b), mid = a.clone().add(b).multiplyScalar(0.5); mid.y -= Math.max(0, (q.slack || 62) - L) * 0.4;
      const ctl = mid.multiplyScalar(2).sub(a.clone().add(b).multiplyScalar(0.5));
      g.geometry.dispose(); g.geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, ctl, b), 18, Math.max(0.8, Math.min(1.9, 1.7 * 46 / Math.max(L, 20))), 8);
    },
    plate: (g, q) => { g.position.copy(v3(q.at)); g.quaternion.setFromUnitVectors(yAxis, v3(q.axis).normalize()); g.scale.set(q.r, 1, q.r); },
    water: (g, q) => { g.position.copy(v3(q.c3)); g.scale.set(q.sz[0] * 2, q.sz[1] * 2, q.sz[2] * 2); },
    ball: (g, q) => { g.position.copy(v3(q.at)); g.rotation.set(0.5, 0.4, 0.2); g.scale.setScalar(q.r); },
    db: (g, q) => { g.position.copy(v3(q.at)); g.quaternion.setFromUnitVectors(yAxis, v3(q.axis).normalize()); },
  };
  const pool = {};
  function drawProps(props) {
    const used = {};
    (props || []).forEach(q => {
      const t = q.t === 'line' && q.wide ? 'slab' : q.t; if (!build[t]) return;
      const list = pool[t] || (pool[t] = []), i = used[t] || 0; used[t] = i + 1;
      if (!list[i]) { list[i] = build[t](); list[i].traverse(o => { o.frustumCulled = false; }); scene.add(list[i]); }
      list[i].visible = true; place[t](list[i], q);
    });
    Object.keys(pool).forEach(t => pool[t].forEach((g, i) => { if (i >= (used[t] || 0)) g.visible = false; }));
  }
  const B = {}, rest = new Map(), boneIndex = {};
  let mesh = null;

  // Shader uniforms for the coral working muscles.
  const U = {
    limbB: { value: new Float32Array(32) },   // per-bone glow (arms, legs, shoulders)
    torsoB: { value: new Float32Array(32) },  // which bones count as torso, for the torso regions
    rC: { value: Array.from({ length: MAXR }, () => new THREE.Vector3()) },
    rA: { value: Array.from({ length: MAXR }, () => new THREE.Vector3()) },
    rB: { value: Array.from({ length: MAXR }, () => new THREE.Vector3()) },
    rN: { value: Array.from({ length: MAXR }, () => new THREE.Vector3()) },
    rS: { value: Array.from({ length: MAXR }, () => new THREE.Vector3()) },
    rCount: { value: 0 }, hlAmt: { value: 0 }, hlCol: { value: RED },
    // Finger curl, per hand (0 = left, 1 = right), in the mesh's own coordinates.
    fIdx: { value: [-1, -1] }, fO: { value: [new THREE.Vector3(), new THREE.Vector3()] }, fD: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    fN: { value: [new THREE.Vector3(), new THREE.Vector3()] }, fK: { value: new THREE.Vector4() }, fAmt: { value: [0, 0] },
  };

  const setup = (gltf, mine) => {
    const model = gltf.scene; model.scale.setScalar(SCALE); root.add(model);
    model.traverse((o) => {
      if (o.isBone) { B[o.name] = o; rest.set(o, o.quaternion.clone()); }
      if (o.isSkinnedMesh) {
        mesh = o; o.frustumCulled = false;
        const mat = new THREE.MeshPhysicalMaterial({ color: 0xe6e9ef, roughness: 0.35, metalness: 0.05, clearcoat: 0.35, clearcoatRoughness: 0.35, normalMap: o.material.normalMap || null });
        // Your own athlete keeps its colours; torn or see-through edges are cut out.
        if (mine && o.material.map) { mat.map = o.material.map; mat.color.set(0xb4b4b4); mat.envMapIntensity = 0.7; mat.roughness = 0.8; mat.clearcoat = 0; mat.alphaTest = 0.5; mat.side = THREE.DoubleSide; }
        mat.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, U);
          const w = a => `skinWeight.x * ${a}[int(skinIndex.x)] + skinWeight.y * ${a}[int(skinIndex.y)] + skinWeight.z * ${a}[int(skinIndex.z)] + skinWeight.w * ${a}[int(skinIndex.w)]`;
          const curlFn = `
uniform int fIdx[2]; uniform vec3 fO[2]; uniform vec3 fD[2]; uniform vec3 fN[2]; uniform vec4 fK; uniform float fAmt[2];
// Roll everything past the knuckles round a cylinder on the palm side: fingers wrap a handle.
float fTheta(int i) {
  float wgt = 0.0;
  if (int(skinIndex.x) == fIdx[i]) wgt += skinWeight.x; if (int(skinIndex.y) == fIdx[i]) wgt += skinWeight.y;
  if (int(skinIndex.z) == fIdx[i]) wgt += skinWeight.z; if (int(skinIndex.w) == fIdx[i]) wgt += skinWeight.w;
  return wgt * fAmt[i];
}
vec3 fCurlP(vec3 p, int i, float k) {
  vec3 q = p - fO[i]; float s = dot(q, fD[i]), h = dot(q, fN[i]);
  if (s <= fK.x || k <= 0.0) return p;
  float th = min((s - fK.x) / fK.z, fK.w) * k, c = fK.y + fK.z * (1.0 / k - 1.0), r = c - h;   // a looser curl is a wider arc, so fingers keep their length
  vec3 rest = q - s * fD[i] - h * fN[i];
  return fO[i] + rest + (fK.x + r * sin(th)) * fD[i] + (c - r * cos(th)) * fN[i];
}
vec3 fCurlN(vec3 nrm, vec3 p, int i, float k) {
  vec3 q = p - fO[i]; float s = dot(q, fD[i]);
  if (s <= fK.x || k <= 0.0) return nrm;
  float th = min((s - fK.x) / fK.z, fK.w) * k, ns = dot(nrm, fD[i]), nh = dot(nrm, fN[i]);
  return nrm - ns * fD[i] - nh * fN[i] + (ns * cos(th) - nh * sin(th)) * fD[i] + (ns * sin(th) + nh * cos(th)) * fN[i];
}`;
          sh.vertexShader = sh.vertexShader
            .replace('#include <skinning_pars_vertex>', '#include <skinning_pars_vertex>' + curlFn)
            .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n for (int i = 0; i < 2; i++) { float k = fTheta(i); objectNormal = fCurlN(objectNormal, position, i, k); }')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\n for (int i = 0; i < 2; i++) { float k = fTheta(i); transformed = fCurlP(transformed, i, k); }')
            .replace('#include <common>', '#include <common>\nuniform float limbB[32];\nuniform float torsoB[32];\nvarying float vLimb;\nvarying float vTorso;\nvarying vec3 vW;')
            .replace('#include <skinning_vertex>', `#include <skinning_vertex>\n vLimb = ${w('limbB')};\n vTorso = ${w('torsoB')};\n vW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', `#include <common>\nuniform float hlAmt;\nuniform vec3 hlCol;\nuniform int rCount;\nuniform vec3 rC[${MAXR}];\nuniform vec3 rA[${MAXR}];\nuniform vec3 rB[${MAXR}];\nuniform vec3 rN[${MAXR}];\nuniform vec3 rS[${MAXR}];\nvarying float vLimb;\nvarying float vTorso;\nvarying vec3 vW;`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 float g = smoothstep(0.25, 0.8, vLimb);
 for (int i = 0; i < ${MAXR}; i++) {
   if (i >= rCount) break;
   vec3 d = vW - rC[i];
   float e = length(vec3(dot(d, rA[i]) / rS[i].x, dot(d, rB[i]) / rS[i].y, dot(d, rN[i]) / rS[i].z));
   g = max(g, (1.0 - smoothstep(0.75, 1.0, e)) * smoothstep(0.3, 0.7, vTorso));
 }
 // Deep, matte red: shine would wash it out to pink.
 diffuseColor.rgb = mix(diffuseColor.rgb, hlCol * vec3(0.8, 0.25, 0.25), g * 0.95);
 totalEmissiveRadiance += hlCol * vec3(0.8, 0.25, 0.25) * g * hlAmt * 0.6;`)
            .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
 material.specularColor *= 1.0 - 0.8 * g;
#ifdef USE_CLEARCOAT
 material.clearcoat *= 1.0 - g;
#endif`);
        };
        o.material.dispose(); o.material = mat;
      }
    });
    if (!mesh || !B.Hips) return;
    mesh.skeleton.bones.forEach((b, i) => { boneIndex[b.name] = i; });
    root.updateMatrixWorld(true);
    ['LeftHand', 'RightHand'].forEach(n => { B[n].userData.restInv = B[n].getWorldQuaternion(new THREE.Quaternion()).invert(); });
    measureHands(mine);
    // Each limb bone's sideways (knees) or forward (elbows) direction at rest, so joints hinge the way the mesh was built.
    ['UpLeg', 'Leg'].forEach(b => ['Left', 'Right'].forEach(M => { const x = B[M + b]; x.userData.hinge = new THREE.Vector3(1, 0, 0).applyQuaternion(x.getWorldQuaternion(new THREE.Quaternion()).invert()); }));
    ['Left', 'Right'].forEach(M => { const x = B[M + 'Arm']; x.userData.hinge = new THREE.Vector3(0, 0, 1).applyQuaternion(x.getWorldQuaternion(new THREE.Quaternion()).invert());
      ['Foot', 'ToeBase'].forEach(b => { B[M + b].userData.rw = B[M + b].getWorldQuaternion(new THREE.Quaternion()); });
      B[M + 'Foot'].userData.toe = B[M + 'ToeBase'].getWorldPosition(new THREE.Vector3()).sub(B[M + 'Foot'].getWorldPosition(new THREE.Vector3()));
      LEN[M] = { ua: dist(M + 'Arm', M + 'ForeArm'), fa: dist(M + 'ForeArm', M + 'Hand'), th: dist(M + 'UpLeg', M + 'Leg'), sn: dist(M + 'Leg', M + 'Foot') }; });
    ['Hips', 'Spine02', 'Spine01', 'Spine'].forEach(n => { if (boneIndex[n] !== undefined) U.torsoB.value[boneIndex[n]] = 1; });
    // Extra headroom for tall hair, so the picture is framed to fit it.
    let tall = 0;
    if (mine) { const top = new THREE.Box3().setFromObject(mesh, true).max.y; tall = Math.max(0, top - wp(B.neck).y - 16); }
    // How far the back reaches behind the line from hips to neck, so a backrest can sit against it. Outliers (a belt knot, a tail) are left out.
    const behind = [], h0 = wp(B.LeftUpLeg).add(wp(B.RightUpLeg)).multiplyScalar(0.5), up = wp(B.neck).sub(h0), v = new THREE.Vector3(), { position: P, skinIndex: I, skinWeight: W } = mesh.geometry.attributes;
    for (let i = 0; i < P.count; i++) {
      let k = 0; for (let j = 1; j < 4; j++) if (W.getComponent(i, j) > W.getComponent(i, k)) k = j;
      if (!/Hips|Spine|Shoulder/.test(mesh.skeleton.bones[I.getComponent(i, k)].name)) continue;
      mesh.applyBoneTransform(i, v.fromBufferAttribute(P, i)).applyMatrix4(mesh.matrixWorld).sub(h0);
      if (Math.abs(v.x) < 12) behind.push(up.z * v.y / up.y - v.z);
    }
    const back = behind.sort((a, b) => b - a)[Math.floor(behind.length * 0.02)];
    // How far the front of the legs (muscle, boots, trousers) stands out from the bone, in 12 steps from hip to knee and from knee to ankle, so a bar can slide along it.
    // Goes over the whole surface, not just its corner points: some models have large flat pieces.
    const front = [Array(12).fill(0), Array(12).fill(0)], ix = mesh.geometry.index, nI = ix ? ix.count : P.count, at = i => ix ? ix.getX(i) : i;
    for (const M of ['Left', 'Right']) {
      const segs = [['UpLeg', 'Leg'], ['Leg', 'Foot']].map(([n, m]) => { const a = wp(B[M + n]), d = wp(B[M + m]).sub(a), l = d.length(), f = new THREE.Vector3(0, 0, 1); d.divideScalar(l); f.addScaledVector(d, -f.dot(d)).normalize(); return { a, d, l, f }; });
      const pt = Array(P.count).fill(undefined), mid = wp(B.Hips).x, sg = Math.sign(segs[0].a.x - mid), get = i => { if (pt[i] !== undefined) return pt[i];
        let k = 0; for (let j = 1; j < 4; j++) if (W.getComponent(i, j) > W.getComponent(i, k)) k = j;
        const b = mesh.skeleton.bones[I.getComponent(i, k)].name; let q = null;
        if (b === 'Hips' || (/Leg/.test(b) && b.startsWith(M))) { q = new THREE.Vector3().fromBufferAttribute(P, i); mesh.applyBoneTransform(i, q).applyMatrix4(mesh.matrixWorld); if (b === 'Hips' && (q.x - mid) * sg < 1) q = null; }
        return pt[i] = q; };
      for (let t = 0; t < nI; t += 3) {
        const A = get(at(t)), C = A && get(at(t + 1)), E = C && get(at(t + 2)); if (!E) continue;
        const n = Math.max(1, Math.min(12, Math.ceil(Math.max(A.distanceTo(C), C.distanceTo(E), E.distanceTo(A)) / 1.5)));
        for (let x = 0; x <= n; x++) for (let y = 0; x + y <= n; y++) {
          v.copy(A).multiplyScalar(x / n).addScaledVector(C, y / n).addScaledVector(E, (n - x - y) / n);
          segs.forEach((g, w) => { const X = v.x - g.a.x, Y = v.y - g.a.y, Z = v.z - g.a.z, u = (X * g.d.x + Y * g.d.y + Z * g.d.z) / g.l * 12; if (u < 0 || u >= 12) return; const q = u | 0; front[w][q] = Math.max(front[w][q], X * g.f.x + Y * g.f.y + Z * g.f.z); });
        }
      }
    }
    const arm = LEN.Left.ua + LEN.Left.fa + fistCentre('LeftHand').distanceTo(wp(B.LeftHand));      // shoulder to the middle of the fist
    window.Fig3D = { pose, render, tall, back, front, arm, leg: { th: LEN.Left.th, sn: LEN.Left.sn, an: BALL_Y - B.LeftFoot.userData.toe.y } };
    dispatchEvent(new Event('fig3d-ready'));
  };
  const loader = new GLTFLoader(), standard = () => loader.load(new URL('./athlete.glb', import.meta.url).href, g => setup(g, false), undefined, () => { /* model failed to load: the canvas mannequin stays */ });
  if (own) loader.parse(own.buf, '', g => { try { setup(g, true); } catch (e) { root.clear(); standard(); } }, standard); else standard();

  // ---- fingers ----
  // The model's hands have no finger bones. Measure each hand in the mesh's own coordinates (wrist, the way the
  // fingers point, the way the palm faces) so the shader can roll the fingers round a handle.
  const HAND = {}, LEN = {}, dist = (a, b) => B[a].getWorldPosition(new THREE.Vector3()).distanceTo(B[b].getWorldPosition(new THREE.Vector3()));
  function measureHands(mine) {
    const g = mesh.geometry, P = g.attributes.position, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
    const bindInv = mesh.bindMatrix.clone().invert(), toAttr = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld).invert();
    ['LeftHand', 'RightHand'].forEach((name, k) => {
      const bi = boneIndex[name], v = new THREE.Vector3(), pts = [];
      for (let i = 0; i < P.count; i++) {
        let w = 0; for (let c = 0; c < 4; c++) if (SI.getComponent(i, c) === bi) w += SW.getComponent(i, c);
        if (w > 0.6) pts.push(v.fromBufferAttribute(P, i).clone());
      }
      // wrist in mesh coordinates
      let core = pts;
      const o = new THREE.Vector3().applyMatrix4(mesh.skeleton.boneInverses[bi].clone().invert()).applyMatrix4(bindInv);
      // Your own athlete's thumbs may stick out: go by the fingers alone.
      if (mine) { const far = Math.max(...pts.map(p => p.distanceTo(o))) * 0.55; core = pts.filter(p => p.distanceTo(o) > far); }
      const mean = core.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / core.length);
      const d = mean.clone().sub(o).normalize();
      // palm normal: the thinnest direction across the hand, signed to face the rest-pose palm
      const e1 = new THREE.Vector3(1, 0, 0); if (Math.abs(e1.dot(d)) > 0.9) e1.set(0, 1, 0);
      e1.sub(d.clone().multiplyScalar(e1.dot(d))).normalize(); const e2 = new THREE.Vector3().crossVectors(d, e1);
      let a = 0, b = 0, c = 0; core.forEach(p => { const q = p.clone().sub(mean), x = q.dot(e1), y = q.dot(e2); a += x * x; b += x * y; c += y * y; });
      const ang = 0.5 * Math.atan2(2 * b, a - c) + Math.PI / 2;        // axis of least spread
      const n = e1.clone().multiplyScalar(Math.cos(ang)).add(e2.clone().multiplyScalar(Math.sin(ang)));
      if (n.dot(PALM.clone().applyMatrix3(toAttr).normalize()) < 0) n.negate();
      B[name].userData.palm = n.clone().transformDirection(mesh.matrixWorld);
      B[name].userData.fingers = d.clone().transformDirection(mesh.matrixWorld);
      let smax = 0, hm = 0; pts.forEach(p => { const q = p.clone().sub(o); smax = Math.max(smax, q.dot(d)); hm += q.dot(n); }); hm /= pts.length;
      // how far the palm's surface is from the hand's middle, for pressing it flat on things
      const th = pts.map(p => p.clone().sub(o)).filter(q => q.dot(d) > 0.25 * smax && q.dot(d) < 0.6 * smax).map(q => q.dot(n)).sort((x, y) => x - y);
      HAND[name] = { k, bi, o, d, n, smax, hm, th: th[Math.floor(th.length * 0.9)] };
    });
    const L = HAND.LeftHand;
    // knuckles at 52% of the hand; curl centre a little out from the palm; wrap up to ~230 degrees
    const sk = 0.52 * L.smax, R = 0.13 * L.smax;
    U.fK.value.set(sk, L.hm + R, R, 4.0);
    ['LeftHand', 'RightHand'].forEach(n => { const H = HAND[n]; U.fIdx.value[H.k] = H.bi; U.fO.value[H.k].copy(H.o); U.fD.value[H.k].copy(H.d); U.fN.value[H.k].copy(H.n); });
  }
  // A point given in a hand's mesh coordinates, where it is now in the world.
  const tmpM = new THREE.Matrix4();
  function handPoint(name, p) {
    const H = HAND[name]; mesh.updateMatrixWorld(true);
    tmpM.copy(mesh.matrixWorld).multiply(mesh.bindMatrixInverse).multiply(B[name].matrixWorld).multiply(mesh.skeleton.boneInverses[H.bi]).multiply(mesh.bindMatrix);
    return p.clone().applyMatrix4(tmpM);
  }
  // The middle of the curled fingers: where a handle sits.
  const fistCentre = name => { const H = HAND[name], K = U.fK.value; return handPoint(name, H.o.clone().addScaledVector(H.d, K.x).addScaledVector(H.n, K.y)); };

  // ---- posing ----
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
  const V = a => new THREE.Vector3(a[0], a[1], a[2]);
  function aim(bone, child, from, to) {
    if (!bone || !child || !from || !to) return;
    const d = V(to).sub(V(from)); if (d.lengthSq() < 1e-6) return; d.normalize();
    bone.getWorldPosition(v1); child.getWorldPosition(v2);
    const cur = v2.sub(v1); if (cur.lengthSq() < 1e-9) return; cur.normalize();
    q3.setFromUnitVectors(cur, d);
    bone.getWorldQuaternion(q1); bone.parent.getWorldQuaternion(q2);
    bone.quaternion.copy(q2.invert().multiply(q3.multiply(q1)));
    bone.updateMatrixWorld(true);
  }
  const wp = b => b.getWorldPosition(new THREE.Vector3());
  const CURL = 0.25, gripped = new Set(), PALM = new THREE.Vector3(0, -1, 0);   // palms face down in the rest pose
  // Close the hand round a handle running along axisW (or just close it, if there is no handle direction).
  // The forearm turns so the palm faces the handle, preferring palms toward `prefer` (e.g. forward on a bar).
  function curl(hand, fore, axisW, prefer) {
    const u = wp(hand).sub(wp(fore)).normalize();
    hand.getWorldQuaternion(q1);
    const n = (hand.userData.palm || PALM).clone().applyQuaternion(q1.clone().multiply(hand.userData.restInv)); n.sub(u.clone().multiplyScalar(n.dot(u))).normalize();
    let a = axisW ? V(axisW) : null;
    if (a) { a.sub(u.clone().multiplyScalar(a.dot(u))); if (a.lengthSq() < 1e-6) a = null; }
    if (!a && prefer) { a = new THREE.Vector3().crossVectors(u, V(prefer)); if (a.lengthSq() < 1e-4) a = null; }
    a = a ? a.normalize() : new THREE.Vector3().crossVectors(u, n).normalize();
    const f = new THREE.Vector3().crossVectors(a, u);            // the way the palm will face
    if (f.dot(prefer ? V(prefer) : n) < 0) { a.negate(); f.negate(); }
    const tw = Math.atan2(new THREE.Vector3().crossVectors(n, f).dot(u), n.dot(f));
    q3.setFromAxisAngle(u, tw); fore.getWorldQuaternion(q1); fore.parent.getWorldQuaternion(q2);
    fore.quaternion.copy(q2.invert().multiply(q3.multiply(q1))); fore.updateMatrixWorld(true);
    q3.setFromAxisAngle(a, CURL);
    hand.getWorldQuaternion(q1); hand.parent.getWorldQuaternion(q2);
    hand.quaternion.copy(q2.invert().multiply(q3.multiply(q1))); hand.updateMatrixWorld(true);
    gripped.add(hand); if (HAND[hand.name]) U.fAmt.value[HAND[hand.name].k] = 1; hand.userData.f = f.clone().applyAxisAngle(a, CURL); hand.userData.u = u.clone().applyAxisAngle(a, CURL);
    return tw;
  }
  // Where the hand holds things: in the palm. A hooked hand holds the bar just above and in front of the wrist.
  const grip = (hand, fore) => {
    const h = wp(hand);
    if (gripped.has(hand)) return fistCentre(hand.name);
    return h.clone().add(h.clone().sub(wp(fore)).normalize().multiplyScalar(0.075 * SCALE));
  };
  const arr = v => [v.x, v.y, v.z];
  const basis = new THREE.Matrix4();
  // Give a bone a world orientation.
  function orient(bone, q) { bone.parent.getWorldQuaternion(q2); bone.quaternion.copy(q2.invert().multiply(q)); bone.updateMatrixWorld(true); }
  // Turn a bone about its own length (axis) so its hinge direction lines up with want.
  function twistTo(bone, axis, want, amt, max) {
    const h = bone.userData.hinge.clone().applyQuaternion(bone.getWorldQuaternion(q1)); h.addScaledVector(axis, -h.dot(axis));
    const w = want.clone().addScaledVector(axis, -want.dot(axis)); if (h.lengthSq() < 1e-4 || w.lengthSq() < 1e-4) return;
    h.normalize(); w.normalize();
    let t = Math.atan2(new THREE.Vector3().crossVectors(h, w).dot(axis), h.dot(w)); t = Math.max(-max, Math.min(max, t)) * amt;
    bone.getWorldQuaternion(q1); orient(bone, new THREE.Quaternion().setFromAxisAngle(axis, t).multiply(q1));
  }
  const smooth = (x, a, b) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // Two-bone reach: bend A (length a) and B (length b) so the end lands on target, with the joint toward pole.
  function reach(A, M, a, b, target, pole) {
    const S = wp(A), d = target.clone().sub(S), L = Math.max(Math.abs(a - b) + 0.05, Math.min(a + b - 0.05, d.length())), u = d.normalize();
    const ca = Math.max(-1, Math.min(1, (a * a + L * L - b * b) / (2 * a * L))), sa = Math.sqrt(1 - ca * ca);
    const v = pole.clone().addScaledVector(u, -pole.dot(u)); if (v.lengthSq() < 1e-6) v.set(0, 0, 1).addScaledVector(u, -u.z); v.normalize();
    const mid = S.clone().addScaledVector(u, a * ca).addScaledVector(v, a * sa), end = S.clone().addScaledVector(u, L);
    aim(A, M, arr(S), arr(mid));
    return { mid, end, v, bend: sa };
  }
  // Lay a hand flat: palm facing n, fingers along d. The forearm rolls to match so the wrist only bends.
  function layFlat(hand, fore, n, d) {
    const N = V(n).normalize(), D = V(d); D.addScaledVector(N, -D.dot(N)).normalize();
    const u = wp(hand).sub(wp(fore)).normalize();
    hand.quaternion.copy(rest.get(hand)); hand.updateMatrixWorld(true); hand.getWorldQuaternion(q1);
    const now = hand.userData.palm.clone().applyQuaternion(q1.clone().multiply(hand.userData.restInv)); now.addScaledVector(u, -now.dot(u)).normalize();
    const f = N.clone().applyQuaternion(q3.setFromUnitVectors(D, u)); f.addScaledVector(u, -f.dot(u)).normalize();
    const tw = Math.atan2(new THREE.Vector3().crossVectors(now, f).dot(u), now.dot(f));
    fore.getWorldQuaternion(q1); orient(fore, new THREE.Quaternion().setFromAxisAngle(u, tw).multiply(q1));
    const d0 = hand.userData.fingers, n0 = hand.userData.palm.clone().addScaledVector(d0, -hand.userData.palm.dot(d0)).normalize();
    const A = new THREE.Matrix4().makeBasis(d0, n0, new THREE.Vector3().crossVectors(d0, n0)), C = new THREE.Matrix4().makeBasis(D, N, new THREE.Vector3().crossVectors(D, N));
    const q = new THREE.Quaternion().setFromRotationMatrix(C.multiply(A.transpose()));
    orient(hand, q.multiply(hand.userData.restInv.clone().invert()));
    return tw;
  }
  const palmPoint = name => { const H = HAND[name]; return handPoint(name, H.o.clone().addScaledVector(H.d, 0.4 * H.smax).addScaledVector(H.n, H.th)); };

  // The shoulder blade follows the arm up and forward, then the arm reaches so the fist (or flat palm) lands on target.
  // The targets are planned for a shorter arm, which would leave long arms bent. So a hand that is free to move goes out
  // along its line until the arm is stretched as far as planned (J.reach.far: 1 = straight).
  // Returns what is missing (slack) and the way the arm points (u), for hands that can't move.
  const SOFT = Math.cos(0.07), EASE = 0.04;        // never quite locked, and slowing down into straight
  const stretch = f => { const a = 1 - EASE, x = Math.min(EASE, f - a); return (f < a ? f : a + x - x * x / (2 * EASE)) / (1 - EASE / 2); };
  function arm3(J, n, M) {
    const cl = B[M + 'Shoulder'], arm = B[M + 'Arm'], fore = B[M + 'ForeArm'], hand = B[M + 'Hand'], L = LEN[M];
    const want = V(J['t3' + n]), pole = V(J.epole[n]), flat = J.flat[n], hold = J.holds[n], R = J.reach[n];
    // The right hand takes hold of the left upper arm, just above her real elbow.
    if (flat && flat.grab && M === 'Right') want.copy(wp(B.LeftForeArm)).lerp(wp(B.LeftArm), flat.grab).addScaledVector(V(flat.n).normalize(), -4.2);
    if (flat && flat.cup) U.fAmt.value[HAND[hand.name].k] = flat.cup;
    cl.quaternion.copy(rest.get(cl)); arm.quaternion.copy(rest.get(arm)); cl.updateMatrixWorld(true);
    const c0 = wp(arm).sub(wp(cl)).normalize(), u = want.clone().sub(wp(arm)).normalize(), up = u.dot(V(J.U)); if (up < 0) u.addScaledVector(V(J.U), -up);
    const c = c0.clone().addScaledVector(u, 0.28).addScaledVector(V(J.F), J.scap);
    aim(cl, arm, [0, 0, 0], arr(c));
    const S = wp(arm), wrist = want.clone(), fine = J.hang || R.at === 'slide' ? 0.02 : 0.15;
    let carry = 0;                                 // the upper arm's share of the forearm's turn when the arm is straight
    // Put the wrist there; returns where it should be instead for the fist to land on target, and the change in carry.
    const put = () => {
      arm.quaternion.copy(rest.get(arm)); arm.updateMatrixWorld(true);
      const r = reach(arm, fore, L.ua, L.fa, wrist, pole);
      const t = r.mid.clone().sub(wp(arm)).normalize();
      twistTo(arm, t, r.v.clone().negate(), 1, 4);      // the elbow always hinges away from its pole, even when the arm is straight
      if (carry) orient(arm, new THREE.Quaternion().setFromAxisAngle(t, carry).multiply(arm.getWorldQuaternion(q1)));
      fore.quaternion.copy(rest.get(fore)); fore.updateMatrixWorld(true);
      aim(fore, hand, arr(r.mid), arr(r.end));
      hand.quaternion.copy(rest.get(hand)); hand.updateMatrixWorld(true);
      let tw = 0;
      if (flat) tw = layFlat(hand, fore, flat.n, flat.d || arr(r.end.clone().sub(r.mid)));      // no direction: in line with the forearm
      else if (hold) tw = curl(hand, fore, Array.isArray(hold) ? hold : null, J.palm[n]);
      tw += carry; const c2 = 0.8 * Math.sin(tw) * (1 - smooth(r.bend, 0.35, 0.8));      // sin: no jump when the turn passes 180°
      return { next: wp(hand).add(want).sub(flat ? palmPoint(hand.name) : grip(hand, fore)), dc: c2 - carry };
    };
    const settle = () => {                         // turning the hand moves the fist, which moves the wrist
      let gain = 0.6, last = 1e9;
      for (let k = 0; k < 32; k++) {
        const q = put(), dw = q.next.sub(wrist);
        if (k > 2 && dw.length() < fine && Math.abs(q.dc) < 0.01) break;
        if (k > 2 && dw.length() > last * 0.9) gain = Math.max(0.06, gain * 0.5);      // overshooting (big hands): take smaller steps
        last = dw.length(); wrist.addScaledVector(dw, gain); carry += q.dc * gain;
      }
    };
    settle();
    const out = wrist.clone().sub(S), now = Math.min(out.length(), L.ua + L.fa); out.normalize();
    const slack = Math.max(0, SOFT * (L.ua + L.fa) * stretch(R.far) - now) * smooth(R.far, 0.72, 0.93);
    if (slack > 0.01 && R.at === 'free') {
      wrist.copy(S).addScaledVector(out, now + slack);
      for (let k = 0; k < 12; k++) { const q = put(); if (k && Math.abs(q.dc) < 0.004) break; carry += q.dc * 0.6; }
    } else if (slack > 0.01 && R.at === 'slide') {      // along the floor, until the hand is that much further from the shoulder
      const go = out.clone(); go.y = 0; go.normalize(); const side = go.dot(out) * now, step = Math.sqrt(side * side + 2 * now * slack + slack * slack) - side;
      want.addScaledVector(go, step); wrist.addScaledVector(go, step); settle();
    }
    return { slack, u: out };
  }

  // Pose her to the rig's frame: hips where the rig has them, spine along its curve, then hands and feet reach their
  // targets with her own limb lengths. Her real joint positions go back into J for equipment, glow and motion paths.
  const BALL_Y = 4.4;                              // height of the ball of the foot when she stands
  function pose(J) {
    rest.forEach((q, b) => b.quaternion.copy(q)); gripped.clear(); U.fAmt.value[0] = U.fAmt.value[1] = 0;
    root.position.set(0, 0, 0); root.updateMatrixWorld(true);
    const HF = J.hipsF || J;
    basis.makeBasis(V(HF.R), V(HF.U), V(HF.F));
    B.Hips.getWorldQuaternion(q1);
    orient(B.Hips, new THREE.Quaternion().setFromRotationMatrix(basis).multiply(q1.clone()));
    const O = [0, 0, 0];
    aim(B.Spine02, B.Spine01, O, J.spine[0]); aim(B.Spine01, B.Spine, O, J.spine[1]); aim(B.Spine, B.neck, O, J.spine[2]);
    aim(B.neck, B.Head, J.ch, J.head);
    const hipMid = () => wp(B.LeftUpLeg).add(wp(B.RightUpLeg)).multiplyScalar(0.5);
    root.position.copy(V(J.pel).sub(hipMid())); root.updateMatrixWorld(true);

    // Hands on a fixed bar, post or floor: the body moves away from them until the arms are as straight as planned.
    const moved = new THREE.Vector3(), hang = J.hang ? smooth(Math.min(J.reach.a.far, J.reach.b.far), 0.78, 1) : 0;
    if (hang) for (let i = 0; i < 2; i++) {
      const g = arm3(J, 'a', 'Left'), h = arm3(J, 'b', 'Right'), d = g.slack - h.slack, by = hang * Math.max(0, (g.slack + h.slack - Math.sqrt(d * d + 0.5)) / 2 + 0.35);      // the smaller of the two, without a corner
      const step = g.u.add(h.u).normalize().multiplyScalar(-by * Math.min(1, (g.slack + h.slack) * 2)); moved.add(step); root.position.add(step); root.updateMatrixWorld(true);
    }

    // Feet. A planted foot stands on its sole, or on the ball of the foot as the heel lifts.
    const Fh = V(J.Fh).normalize(), Rh = V(J.Rh).normalize(), feet = {};
    let drop = 0;
    for (const [n, M] of [['a', 'Left'], ['b', 'Right']]) {
      const g = J.foot[n], toe = B[M + 'Foot'].userData.toe, L = LEN[M];
      if (g.sole) {      // flat on a tilted plate: the way a planted foot stands, turned to face the plate
        const N = V(g.sole.n).normalize(), D = V(g.sole.d).normalize(), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(N, D), N, D));
        const t = toe.clone().applyQuaternion(q), up = t.dot(N);      // V(g.at): the planned ankle, 8 above the sole
        feet[n] = { ankle: V(g.at).addScaledVector(N, BALL_Y - 8 - up), q: q.clone().multiply(B[M + 'Foot'].userData.rw), toes: q.clone().multiply(B[M + 'ToeBase'].userData.rw) };
      } else if (g.plant) {
        const heel = g.heel != null ? g.heel : Math.max(0, Math.min(1.1, (g.at[1] - 8) * 0.085));
        const yaw = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Rh, yAxis, Fh)), tilt = new THREE.Quaternion().setFromAxisAngle(Rh, heel);
        const flatToe = toe.clone().applyQuaternion(yaw), q = tilt.clone().multiply(yaw);
        const ball = new THREE.Vector3(g.at[0], 0, g.at[2]).add(flatToe); ball.y = BALL_Y + g.air;
        feet[n] = { ankle: ball.clone().sub(toe.clone().applyQuaternion(q)), q: q.clone().multiply(B[M + 'Foot'].userData.rw), toes: yaw.clone().multiply(B[M + 'ToeBase'].userData.rw).slerp(q.clone().multiply(B[M + 'ToeBase'].userData.rw), smooth(g.air, 0, 7)) };
        const h = wp(B[M + 'UpLeg']), a = feet[n].ankle, max = (L.th + L.sn) * 0.998, dx = Math.hypot(h.x - a.x, h.z - a.z);
        if (h.distanceTo(a) > max && dx < max && h.y > a.y) drop = Math.max(drop, h.y - a.y - Math.sqrt(max * max - dx * dx));
      } else feet[n] = { ankle: V(J['f' + n]).add(moved) };      // a hanging foot goes with the body
    }
    root.position.y -= drop; root.updateMatrixWorld(true);
    for (const [n, M] of [['a', 'Left'], ['b', 'Right']]) {
      const up = B[M + 'UpLeg'], leg = B[M + 'Leg'], foot = B[M + 'Foot'], toeB = B[M + 'ToeBase'], L = LEN[M], ft = feet[n];
      const r = reach(up, leg, L.th, L.sn, ft.ankle, V(J.kpole[n]));
      const t = r.mid.clone().sub(wp(up)).normalize(), side = new THREE.Vector3().crossVectors(r.v, t), amt = smooth(r.bend, 0.12, 0.4);
      twistTo(up, t, side, amt, 1.4);
      aim(leg, foot, arr(r.mid), arr(r.end));
      const s = r.end.clone().sub(r.mid).normalize(); twistTo(leg, s, side, amt, 0.6);
      if (ft.q) { orient(foot, ft.q.clone()); if (ft.toes) orient(toeB, ft.toes.clone()); }
      else {
        // Free foot: toes along the rig's toe direction, sole square to the shin.
        const T = V(J['t' + n]).sub(V(J['f' + n])).normalize(); let X = new THREE.Vector3().crossVectors(T, s);
        if (X.length() < 0.25) X = side.clone(); X.addScaledVector(T, -X.dot(T)).normalize(); if (X.dot(side) < 0) X.negate();
        T.applyAxisAngle(X, 0.35);
        const t0 = foot.userData.toe.clone(); t0.x = 0; t0.normalize(); const x0 = new THREE.Vector3(1, 0, 0);
        const A = new THREE.Matrix4().makeBasis(x0, t0, new THREE.Vector3().crossVectors(x0, t0)), C = new THREE.Matrix4().makeBasis(X, T, new THREE.Vector3().crossVectors(X, T));
        orient(foot, new THREE.Quaternion().setFromRotationMatrix(C.multiply(A.transpose())).multiply(foot.userData.rw));
      }
    }

    // Arms.
    [['a', 'Left'], ['b', 'Right']].forEach(([n, M]) => arm3(J, n, M));
    // Her joints, back into the rig.
    for (const [n, M] of [['a', 'Left'], ['b', 'Right']]) {
      J['sh' + n] = arr(wp(B[M + 'Arm'])); J['e' + n] = arr(wp(B[M + 'ForeArm'])); J['h' + n] = arr(J.flat[n] ? palmPoint(M + 'Hand') : grip(B[M + 'Hand'], B[M + 'ForeArm']));
      J['hip' + n] = arr(wp(B[M + 'UpLeg'])); J['k' + n] = arr(wp(B[M + 'Leg'])); J['f' + n] = arr(wp(B[M + 'Foot'])); J['t' + n] = arr(wp(B[M + 'ToeBase']));
    }
    J.pel = arr(hipMid());
    J.ch = arr(wp(B.neck)); J.head = arr(wp(B.Head));
    return J;
  }

  // Limb muscles glow by bone; torso muscles (lats, pecs, cuff, abs, glutes...) by the regions FIG.muscle describes.
  const LIMB = { ua: [['Arm', 1]], fa: [['ForeArm', 1]], th: [['UpLeg', 1]], sn: [['Leg', 1]], delt: [['Shoulder', 1], ['Arm', 0.3]] };
  function limbWeights(hl) {
    const w = U.limbB.value; w.fill(0);
    hl.forEach(raw => {
      const m = raw.match(/^(\w+?)(?:_([ab]))?$/); if (!m || !LIMB[m[1]]) return;
      const sides = m[2] === 'a' ? ['Left'] : m[2] === 'b' ? ['Right'] : ['Left', 'Right'];
      LIMB[m[1]].forEach(([b, amt]) => sides.forEach(s => { const i = boneIndex[s + b]; if (i !== undefined) w[i] = Math.max(w[i], amt); }));
    });
  }

  // Render her for one canvas view. view = {W, H, dpr, cam:{Rs,Us,C}, c, s, ox, oy, hl:Set, regions:[[center, normal, axis, halfLen, halfWid]], p}
  function render(ctx, view) {
    const w = Math.max(1, Math.round(view.W * view.dpr)), h = Math.max(1, Math.round(view.H * view.dpr));
    const size = renderer.getSize(v1);
    if (size.x < w || size.y < h) renderer.setSize(Math.max(size.x, w), Math.max(size.y, h), false);
    const bufH = renderer.getSize(v1).y;
    renderer.setViewport(0, 0, w, h);
    // Same projection as the canvas: x = (P·Rs - c·Rs)·s + ox, y = -(P·Us - c·Us)·s + oy.
    const { Rs, Us, C } = view.cam, s = view.s;
    camera.left = -view.ox / s; camera.right = (view.W - view.ox) / s; camera.top = view.oy / s; camera.bottom = (view.oy - view.H) / s;
    camera.position.copy(V(view.c)).add(V(C).multiplyScalar(2000)); camera.up.copy(V(Us)); camera.lookAt(V(view.c));
    camera.updateProjectionMatrix();
    limbWeights(view.hl);
    const rg = view.regions.slice(0, MAXR);
    rg.forEach(([c, n, a, hl, hw], i) => {
      const A = V(a).normalize(), N = V(n).normalize(), Bv = new THREE.Vector3().crossVectors(N, A).normalize();
      U.rC.value[i].copy(V(c)); U.rA.value[i].copy(A); U.rB.value[i].copy(Bv); U.rN.value[i].copy(N); U.rS.value[i].set(hl * 1.35, hw * 1.45, 9);
    });
    U.rCount.value = rg.length;
    U.hlAmt.value = 0.25 + 0.75 * (view.p ?? 0.5);
    drawProps(view.props);
    renderer.render(scene, camera);
    ctx.drawImage(renderer.domElement, 0, bufH - h, w, h, 0, 0, view.W, view.H);
  }
}
