// 3D athlete for the exercise cards.
// One WebGL renderer draws every card in turn, then copies the picture into that card's own canvas.
// Poses come from the same joint maths as the 2D figures (window.YazPose), so equipment drawn in SVG still lines up.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from './vendor/jsm/environments/RoomEnvironment.js';

const VW = 300, VH = 204;            // the cards' SVG viewBox
const RW = 720, RH = 490;            // render size (same aspect)
const SCALE = 102;                   // model metres -> SVG units
const CORAL = new THREE.Color('#e5484d');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
} catch (e) { renderer = null; }

if (renderer) {
  renderer.setPixelRatio(1);
  renderer.setSize(RW, RH, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0);

  // Studio lighting: soft room reflections, a key light and a cool rim light.
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.75;
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(-3, 4, 3); scene.add(key);
  const rim = new THREE.DirectionalLight(0x88ccff, 2.2); rim.position.set(2, 3, -2); scene.add(rim);

  // Orthographic cameras whose frame matches the SVG viewBox in world units.
  const side = new THREE.OrthographicCamera(0, VW, 0, -VH, -2000, 2000); side.position.set(-1000, 0, 0); side.lookAt(0, 0, 0); // screen right = +Z, the way she faces
  const front = new THREE.OrthographicCamera(0, VW, 0, -VH, -2000, 2000); front.position.set(0, 0, 1000); front.lookAt(0, 0, 0); // screen right = +X, her left

  // Muscle glow: each bone gets a weight; the vertex shader blends them by skin weights.
  const uHl = { value: new Float32Array(32) }, uAmt = { value: 0 }, uCol = { value: CORAL };
  const root = new THREE.Group(); scene.add(root);
  const B = {}, rest = new Map();
  let mesh = null, boneIndex = {};

  new GLTFLoader().load(new URL('./athlete.glb', import.meta.url).href, (gltf) => {
    const model = gltf.scene; model.scale.setScalar(SCALE); root.add(model);
    model.traverse((o) => {
      if (o.isBone) { B[o.name] = o; rest.set(o, o.quaternion.clone()); }
      if (o.isSkinnedMesh) {
        mesh = o; o.frustumCulled = false;
        const mat = new THREE.MeshPhysicalMaterial({ color: 0xe6e9ef, roughness: 0.35, metalness: 0.05, clearcoat: 0.35, clearcoatRoughness: 0.4, normalMap: o.material.normalMap || null });
        mat.onBeforeCompile = (sh) => {
          Object.assign(sh.uniforms, { hlB: uHl, hlAmt: uAmt, hlCol: uCol });
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nuniform float hlB[32];\nvarying float vHl;')
            .replace('#include <skinning_vertex>', '#include <skinning_vertex>\n vHl = skinWeight.x * hlB[int(skinIndex.x)] + skinWeight.y * hlB[int(skinIndex.y)] + skinWeight.z * hlB[int(skinIndex.z)] + skinWeight.w * hlB[int(skinIndex.w)];');
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float hlAmt;\nuniform vec3 hlCol;\nvarying float vHl;')
            .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n float hlx = smoothstep(0.2, 0.8, vHl);\n diffuseColor.rgb = mix(diffuseColor.rgb, hlCol, hlx * 0.8);\n totalEmissiveRadiance += hlCol * hlx * hlAmt;');
        };
        o.material.dispose(); o.material = mat;
      }
    });
    if (!mesh || !B.Hips) return;
    mesh.skeleton.bones.forEach((b, i) => { boneIndex[b.name] = i; });
    window.Fig3D = { pose: poseJoints, render: draw };
    dispatchEvent(new Event('fig3d-ready'));
  }, undefined, () => { /* model failed to load: the 2D figures stay */ });

  // ---- posing ----
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
  // Turn `bone` so the line to `child` points along world direction d.
  function aim(bone, child, d) {
    if (!bone || !child || !d || d.lengthSq() < 1e-6) return;
    bone.getWorldPosition(v1); child.getWorldPosition(v2);
    const cur = v2.sub(v1); if (cur.lengthSq() < 1e-9) return; cur.normalize();
    q3.setFromUnitVectors(cur, d);
    bone.getWorldQuaternion(q1); bone.parent.getWorldQuaternion(q2);
    bone.quaternion.copy(q2.invert().multiply(q3.multiply(q1)));
    bone.updateMatrixWorld(true);
  }
  // SVG vector -> world direction. Side view: x is forward (+Z). Front view: x is her left (+X), k = foreshortening.
  const dirSide = (a, b) => (a && b) ? new THREE.Vector3(0, -(b[1] - a[1]), b[0] - a[0]).normalize() : null;
  const dirFront = (a, b, k = 1) => { if (!a || !b) return null; const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; k = Math.min(1, k); return new THREE.Vector3(x / l * k, -y / l * k, Math.sqrt(Math.max(0, 1 - k * k))).normalize(); };
  const qb = (A, C, Bp, t) => [(1 - t) * (1 - t) * A[0] + 2 * (1 - t) * t * C[0] + t * t * Bp[0], (1 - t) * (1 - t) * A[1] + 2 * (1 - t) * t * C[1] + t * t * Bp[1]];

  function pose(ex, J, p) {
    rest.forEach((q, b) => b.quaternion.copy(q));
    root.position.set(0, 0, 0); root.updateMatrixWorld(true);
    if (ex.view === 'front') {
      const ks = p.as || [1, 1], kl = p.ls || [1, 1];
      for (const [s, M] of [['r', 'Left'], ['l', 'Right']]) {           // screen right is her left
        aim(B[M + 'Arm'], B[M + 'ForeArm'], dirFront(J[s + 'Sh'], J[s + 'Elbow'], ks[0]));
        aim(B[M + 'ForeArm'], B[M + 'Hand'], dirFront(J[s + 'Elbow'], J[s + 'Hand'], ks[1]));
        aim(B[M + 'UpLeg'], B[M + 'Leg'], dirFront(J[s + 'Hip'], J[s + 'Knee'], kl[0]));
        aim(B[M + 'Leg'], B[M + 'Foot'], dirFront(J[s + 'Knee'], J[s + 'Ankle'], kl[1]));
      }
    } else {
      const c = J.torsoCtl || [(J.hip[0] + J.sh[0]) / 2, (J.hip[1] + J.sh[1]) / 2];
      const s0 = J.hip, s1 = qb(J.hip, c, J.sh, 1 / 3), s2 = qb(J.hip, c, J.sh, 2 / 3), s3 = J.sh;
      aim(B.Spine02, B.Spine01, dirSide(s0, s1));
      aim(B.Spine01, B.Spine, dirSide(s1, s2));
      aim(B.Spine, B.neck, dirSide(s2, s3));
      aim(B.neck, B.Head, dirSide(J.sh, J.head));
      for (const [s, M] of [['n', 'Right'], ['f', 'Left']]) {           // the camera sees her right side
        aim(B[M + 'Arm'], B[M + 'ForeArm'], dirSide(J.sh, J[s + 'Elbow']));
        aim(B[M + 'ForeArm'], B[M + 'Hand'], dirSide(J[s + 'Elbow'], J[s + 'Hand']));
        aim(B[M + 'UpLeg'], B[M + 'Leg'], dirSide(J.hip, J[s + 'Knee']));
        aim(B[M + 'Leg'], B[M + 'Foot'], dirSide(J[s + 'Knee'], J[s + 'Ankle']));
        aim(B[M + 'Foot'], B[M + 'ToeBase'], dirSide(J[s + 'Ankle'], J[s + 'Toe']));
      }
    }
    // Pin the same joint the 2D figure is anchored by (hand on the bar, hips on the bench, feet on the floor).
    const j = ex.anchor.j, at = ex.anchor.at;
    const map = ex.view === 'front' ? { rHand: 'LeftHand', lHand: 'RightHand' } : { nHand: 'RightHand', nAnkle: 'RightFoot', nToe: 'RightToeBase', nKnee: 'RightLeg', nElbow: 'RightForeArm' };
    const P = new THREE.Vector3();
    if (j === 'hip') { B.LeftUpLeg.getWorldPosition(v1); B.RightUpLeg.getWorldPosition(v2); P.addVectors(v1, v2).multiplyScalar(0.5); }
    else (B[map[j]] || B.Hips).getWorldPosition(P);
    if (ex.view === 'front') root.position.set(at[0] - P.x, -at[1] - P.y, 0);
    else root.position.set(0, -at[1] - P.y, at[0] - P.z);
    root.updateMatrixWorld(true);
  }

  // Where the posed athlete's joints land in the card's SVG coordinates. Hands are the middle of the grip, just past the wrist.
  const toSvg = (v, fr) => fr ? [v.x, -v.y] : [v.z, -v.y];
  const grip = (hand, fore) => { hand.getWorldPosition(v1); fore.getWorldPosition(v2); return v1.clone().add(v1.clone().sub(v2).normalize().multiplyScalar(0.075 * SCALE)); };
  function poseJoints(ex, J, p) {
    pose(ex, J, p);
    const fr = ex.view === 'front', o = Object.assign({}, J), at = b => toSvg(b.getWorldPosition(new THREE.Vector3()), fr);
    const sides = fr ? [['r', 'Left'], ['l', 'Right']] : [['n', 'Right'], ['f', 'Left']];
    for (const [s, M] of sides) {
      o[s + 'Hand'] = toSvg(grip(B[M + 'Hand'], B[M + 'ForeArm']), fr);
      o[s + 'Elbow'] = at(B[M + 'ForeArm']); o[s + 'Knee'] = at(B[M + 'Leg']); o[s + 'Ankle'] = at(B[M + 'Foot']);
      if (!fr) o[s + 'Toe'] = at(B[M + 'ToeBase']);
    }
    B.LeftUpLeg.getWorldPosition(v1); B.RightUpLeg.getWorldPosition(v2); o.hip = toSvg(v1.add(v2).multiplyScalar(0.5), fr);
    o.head = at(B.Head);
    return o;
  }

  // Bones that glow for each muscle key the exercises use. n./f. = near (right) / far (left) side only.
  const HL = { torso: [['Spine02', 1], ['Spine01', 1], ['Spine', 1]], ua: [['Arm', 1]], fa: [['ForeArm', 1]], th: [['UpLeg', 1]], sh: [['Leg', 1]], glute: [['Hips', 1]], delt: [['Shoulder', 1], ['Arm', 0.35]] };
  const SIDED = new Set(['Arm', 'ForeArm', 'UpLeg', 'Leg', 'Shoulder']);
  const cache = new Map();
  function weights(ex) {
    if (cache.has(ex)) return cache.get(ex);
    const w = new Float32Array(32);
    for (const raw of ex.hl || []) {
      const [pre, key] = raw.includes('.') ? raw.split('.') : ['', raw];
      const sides = pre === 'n' ? ['Right'] : pre === 'f' ? ['Left'] : ['Left', 'Right'];
      for (const [b, amt] of HL[key] || []) {
        const names = SIDED.has(b) ? sides.map(s => s + b) : [b];
        names.forEach(n => { const i = boneIndex[n]; if (i !== undefined) w[i] = Math.max(w[i], amt); });
      }
    }
    cache.set(ex, w); return w;
  }

  // Draw one card: render, copy into the card's canvas, letterboxed like the SVG.
  // (poseJoints has just posed her for this card.)
  function draw(canvas, ex, k) {
    const r = Math.min(2, devicePixelRatio || 1), cw = Math.round(canvas.clientWidth * r), ch = Math.round(canvas.clientHeight * r);
    if (!cw || !ch) return;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    uHl.value.set(weights(ex)); uAmt.value = 0.25 + 0.75 * k;
    renderer.render(scene, ex.view === 'front' ? front : side);
    const g = canvas.getContext('2d'), s = Math.min(cw / VW, ch / VH), dw = VW * s, dh = VH * s;
    g.clearRect(0, 0, cw, ch);
    g.drawImage(renderer.domElement, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
  }
}
