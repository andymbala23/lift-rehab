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
  };

  new GLTFLoader().load(new URL('./athlete.glb', import.meta.url).href, (gltf) => {
    const model = gltf.scene; model.scale.setScalar(SCALE); root.add(model);
    model.traverse((o) => {
      if (o.isBone) { B[o.name] = o; rest.set(o, o.quaternion.clone()); }
      if (o.isSkinnedMesh) {
        mesh = o; o.frustumCulled = false;
        const mat = new THREE.MeshPhysicalMaterial({ color: 0xe6e9ef, roughness: 0.35, metalness: 0.05, clearcoat: 0.35, clearcoatRoughness: 0.35, normalMap: o.material.normalMap || null });
        mat.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, U);
          const w = a => `skinWeight.x * ${a}[int(skinIndex.x)] + skinWeight.y * ${a}[int(skinIndex.y)] + skinWeight.z * ${a}[int(skinIndex.z)] + skinWeight.w * ${a}[int(skinIndex.w)]`;
          sh.vertexShader = sh.vertexShader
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
 diffuseColor.rgb = mix(diffuseColor.rgb, hlCol, g * 0.85);
 totalEmissiveRadiance += hlCol * g * hlAmt;`);
        };
        o.material.dispose(); o.material = mat;
      }
    });
    if (!mesh || !B.Hips) return;
    mesh.skeleton.bones.forEach((b, i) => { boneIndex[b.name] = i; });
    ['Hips', 'Spine02', 'Spine01', 'Spine'].forEach(n => { if (boneIndex[n] !== undefined) U.torsoB.value[boneIndex[n]] = 1; });
    window.Fig3D = { pose, render };
    dispatchEvent(new Event('fig3d-ready'));
  }, undefined, () => { /* model failed to load: the canvas mannequin stays */ });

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
  const grip = (hand, fore) => { const h = wp(hand); return h.clone().add(h.clone().sub(wp(fore)).normalize().multiplyScalar(0.075 * SCALE)); };
  const arr = v => [v.x, v.y, v.z];
  const basis = new THREE.Matrix4(), restHips = new THREE.Quaternion();

  // Pose her to the rig's joints, pin her to the rig's still point, then write her real joint
  // positions back into J so dumbbells, bars and bands are drawn where her hands and feet are.
  function pose(J, anchor) {
    rest.forEach((q, b) => b.quaternion.copy(q));
    root.position.set(0, 0, 0); root.updateMatrixWorld(true);
    // Pelvis and torso orientation from the rig's frame (R = her left, U = up the spine, F = forward).
    basis.makeBasis(V(J.R), V(J.U), V(J.F));
    q3.setFromRotationMatrix(basis);
    B.Hips.parent.getWorldQuaternion(q2); restHips.copy(rest.get(B.Hips));
    q1.copy(q2).multiply(restHips);                  // her rest world orientation (facing +Z)
    B.Hips.quaternion.copy(q2.clone().invert().multiply(q3.multiply(q1)));
    B.Hips.updateMatrixWorld(true);
    const ch = J.ch;
    aim(B.Spine02, B.Spine01, J.pel, ch); aim(B.Spine01, B.Spine, J.pel, ch); aim(B.Spine, B.neck, J.pel, ch);
    aim(B.neck, B.Head, ch, J.head);
    for (const [n, M] of [['a', 'Left'], ['b', 'Right']]) {
      aim(B[M + 'Arm'], B[M + 'ForeArm'], J['sh' + n], J['e' + n]);
      aim(B[M + 'ForeArm'], B[M + 'Hand'], J['e' + n], J['h' + n]);
      aim(B[M + 'UpLeg'], B[M + 'Leg'], J['hip' + n], J['k' + n]);
      aim(B[M + 'Leg'], B[M + 'Foot'], J['k' + n], J['f' + n]);
      aim(B[M + 'Foot'], B[M + 'ToeBase'], J['f' + n], J['t' + n]);
    }
    // Pin: feet on the floor, hands on the bar, or hips on the bench, whichever the exercise keeps still.
    let have, want;
    if (anchor === 'hands') { have = grip(B.LeftHand, B.LeftForeArm).add(grip(B.RightHand, B.RightForeArm)).multiplyScalar(0.5); want = V(J.ha).add(V(J.hb)).multiplyScalar(0.5); }
    else if (anchor === 'pel') { have = wp(B.LeftUpLeg).add(wp(B.RightUpLeg)).multiplyScalar(0.5); want = V(J.pel); }
    else { have = wp(B.LeftFoot).add(wp(B.RightFoot)).multiplyScalar(0.5); want = V(J.fa).add(V(J.fb)).multiplyScalar(0.5); }
    root.position.copy(want.sub(have)); root.updateMatrixWorld(true);
    // Her joints, back into the rig.
    for (const [n, M] of [['a', 'Left'], ['b', 'Right']]) {
      J['sh' + n] = arr(wp(B[M + 'Arm'])); J['e' + n] = arr(wp(B[M + 'ForeArm'])); J['h' + n] = arr(grip(B[M + 'Hand'], B[M + 'ForeArm']));
      J['hip' + n] = arr(wp(B[M + 'UpLeg'])); J['k' + n] = arr(wp(B[M + 'Leg'])); J['f' + n] = arr(wp(B[M + 'Foot'])); J['t' + n] = arr(wp(B[M + 'ToeBase']));
    }
    J.pel = arr(wp(B.LeftUpLeg).add(wp(B.RightUpLeg)).multiplyScalar(0.5));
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
    renderer.render(scene, camera);
    ctx.drawImage(renderer.domElement, 0, bufH - h, w, h, 0, 0, view.W, view.H);
  }
}
