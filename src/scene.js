// One fixed WebGL canvas behind the page. Each sculpture is anchored to an empty
// "stage" element in the layout and follows it as the page scrolls, so the 3D
// world and the interface move as one. Shared glass + metal materials, one light rig.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RGBELoader} from 'three/addons/loaders/RGBELoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
const BASE = import.meta.env.BASE_URL;
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

const root = document.documentElement;
const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = matchMedia('(max-width: 760px)').matches;
const weak = small || (navigator.hardwareConcurrency || 8) <= 4;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({antialias: !weak, alpha: true, powerPreference: 'high-performance'});
  if (!renderer.getContext()) throw new Error('no gl');
} catch (e) { root.classList.add('no3d'); throw e; }
const canvas = renderer.domElement; canvas.id = 'gl'; canvas.setAttribute('aria-hidden', 'true');
document.body.prepend(canvas);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const EXPO = 1.0;
renderer.toneMappingExposure = reduce ? EXPO : 0;
const maxDpr = Math.min(devicePixelRatio || 1, weak ? 1.25 : 1.75);
let dpr = maxDpr;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
camera.position.set(0, 0, 14);
const VIS_H = 2 * 14 * Math.tan(THREE.MathUtils.degToRad(15)); // world height visible at z=0

/* ---------- studio environment: dark room, one big softbox, teal rim, faint crimson ---------- */
function makeEnv() {
  const s = new THREE.Scene();
  const g = new THREE.SphereGeometry(30, 48, 24), col = [], c = new THREE.Color();
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i) / 30; const k = Math.max(0, y); c.setRGB(.015 + .05 * k, .02 + .07 * k, .024 + .07 * k); col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({side: THREE.BackSide, vertexColors: true})));
  const panel = (w, h, hex, k, p) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide})); m.position.set(...p); m.lookAt(0, 0, 0); s.add(m); };
  panel(16, 6, 0xffffff, 4, [-8, 14, 8]);      // key softbox, upper left
  panel(3, 20, 0x46f0d8, 3, [17, 3, -6]);      // teal rim strip, right
  panel(14, 2.5, 0xffffff, 1.4, [0, -4, 17]);  // low front fill
  panel(5, 12, 0xff3d68, .7, [-17, 0, -8]);    // faint crimson kicker
  panel(6, 6, 0x9ff7ea, 1.2, [10, 12, 10]);    // small top-right accent
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(s, .03); pm.dispose();
  return rt.texture;
}
scene.environment = makeEnv();
const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-6, 9, 8); scene.add(key);
const rim = new THREE.DirectionalLight(0x5ff5e0, 2.4); rim.position.set(8, 2, -6); scene.add(rim);
scene.add(new THREE.AmbientLight(0x1b2a2c, .6));

/* ---------- shared materials ---------- */
// one material language with the hero bull: dark cast bronze and polished titanium. Turquoise is
// never a body colour here: it arrives only as a reflection of the studio's teal strip, plus one
// deliberate inlay (the shield's core, the «discipline» mark)
const glass = new THREE.MeshPhysicalMaterial({color: 0x3b2f26, metalness: .94, roughness: .36, clearcoat: .3, clearcoatRoughness: .3, envMapIntensity: .95});          // dark bronze
const glassSoft = new THREE.MeshPhysicalMaterial({color: 0x687074, metalness: 1, roughness: .27, clearcoat: .45, clearcoatRoughness: .18, envMapIntensity: .8, side: THREE.DoubleSide}); // polished titanium
const glassLit = new THREE.MeshPhysicalMaterial({color: 0x1d6a62, metalness: 1, roughness: .16, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: 1.3});         // the one teal inlay
const metal = new THREE.MeshStandardMaterial({color: 0x2a2f32, metalness: 1, roughness: .3, envMapIntensity: 1.2});
const metalSmooth = metal.clone(); metalSmooth.flatShading = false; metalSmooth.roughness = .18;
const glowMat = hex => new THREE.MeshBasicMaterial({color: hex, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false});
const candleUp = new THREE.MeshStandardMaterial({color: 0x0b3a35, emissive: 0x1fbfaa, emissiveIntensity: .55, metalness: .3, roughness: .4, transparent: true, opacity: .85});
const candleDn = new THREE.MeshStandardMaterial({color: 0x3a0b17, emissive: 0xd8325a, emissiveIntensity: .5, metalness: .3, roughness: .4, transparent: true, opacity: .8});

/* ---------- geometry helpers ---------- */
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function taperTube(points, r0, r1, mat = glass, seg = 40, rad = 7) {
  const curve = new THREE.CatmullRomCurve3(points), g = new THREE.TubeGeometry(curve, seg, 1, rad, false);
  const p = g.attributes.position, v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) { const t = i / seg, r = r0 + (r1 - r0) * t; curve.getPointAt(t, c); for (let j = 0; j <= rad; j++) { const k = i * (rad + 1) + j; v.fromBufferAttribute(p, k).sub(c).multiplyScalar(r); p.setXYZ(k, c.x + v.x, c.y + v.y, c.z + v.z); } }
  g.computeVertexNormals(); return new THREE.Mesh(g, mat);
}

/* ---------- glass wave for "Результат" ---------- */
function makeWave() {
  const g = new THREE.Group(), W = 7, H = 2.4, sx = weak ? 60 : 110, sy = weak ? 14 : 24;
  const geo = new THREE.PlaneGeometry(W, H, sx, sy), base = geo.attributes.position.array.slice();
  const m = new THREE.Mesh(geo, glassSoft); m.rotation.set(-1.0, .25, .12); g.add(m);
  const update = t => {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = base[i * 3], y = base[i * 3 + 1];
      p.setZ(i, .55 * Math.sin(x * 1.05 + t * .55) + .22 * Math.sin(x * 2.1 - t * .8 + y * 1.4) + .35 * (x / W) * (y / H) * 2);
    }
    p.needsUpdate = true; geo.computeVertexNormals();
  };
  update(0); g.userData = {update}; return g;
}

/* ---------- metal shield with glass core for "Дисциплина" ---------- */
function makeShield() {
  const g = new THREE.Group();
  const sh = new THREE.Shape(); sh.moveTo(0, 1.3); sh.bezierCurveTo(.5, 1.05, .85, 1.12, 1.1, 1.18); sh.bezierCurveTo(1.12, .25, .8, -.7, 0, -1.35); sh.bezierCurveTo(-.8, -.7, -1.12, .25, -1.1, 1.18); sh.bezierCurveTo(-.85, 1.12, -.5, 1.05, 0, 1.3);
  const outer = new THREE.ExtrudeGeometry(sh, {depth: .28, bevelEnabled: true, bevelThickness: .1, bevelSize: .08, bevelSegments: 2, curveSegments: 24}); outer.center();
  g.add(new THREE.Mesh(outer, metalSmooth));
  const inner = new THREE.ExtrudeGeometry(sh, {depth: .42, bevelEnabled: true, bevelThickness: .12, bevelSize: .06, bevelSegments: 3, curveSegments: 24}); inner.center();
  const im = new THREE.Mesh(inner, glassLit); im.scale.setScalar(.74); im.position.z = .22; g.add(im);
  const tick = taperTube([V(-.38, .02, .55), V(-.12, -.28, .6), V(.42, .42, .55)], .07, .07, glowMat(0x5ff5e0), 20, 6); g.add(tick);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, .035, 10, 120), metalSmooth); ring.rotation.set(1.2, .3, 0); g.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.05, .02, 8, 120), metalSmooth); ring2.rotation.set(1.05, .5, 0); g.add(ring2);
  g.userData = {ring, ring2}; return g;
}

/* ---------- prisms: candlestick sculpture + rings + data cubes ---------- */
function makePrisms() {
  const g = new THREE.Group(), bars = new THREE.Group(); g.add(bars);
  const hs = [.9, 1.4, 1.1, 1.9, 1.6, 2.4, 2.1, 2.9];
  hs.forEach((h, i) => {
    const a = (i / (hs.length - 1) - .5) * 1.6, x = Math.sin(a) * 2.2, z = Math.cos(a) * 1.2 - 1.2;
    const b = new THREE.Mesh(new RoundedBoxGeometry(.42, h, .42, 4, .06), i % 3 === 2 ? glass : i % 2 ? glassSoft : metal); b.position.set(x, h / 2 - 1.3, z); bars.add(b);
    const w = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, h + .7, 6), metalSmooth); w.position.copy(b.position); bars.add(w);
  });
  const r1 = new THREE.Mesh(new THREE.TorusGeometry(2.6, .09, 16, 140), glassSoft); r1.rotation.set(1.25, 0, .2); g.add(r1);
  const r2 = new THREE.Mesh(new THREE.TorusGeometry(3.1, .03, 8, 140), metalSmooth); r2.rotation.set(1.15, .35, .25); g.add(r2);
  const cubes = []; // the floating decorative cubes are gone: every object here stands for something
  g.userData = {r1, r2, cubes, bars}; return g;
}

/* ---------- AI sphere: glass core, orbiting shards, particles ---------- */
function makeAI() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 3), glassSoft); g.add(core);
  const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(.42, 1), glowMat(0x5ff5e0)); heart.material.opacity = .55; g.add(heart);
  const N = weak ? 28 : 56, shards = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(.16, 0), glass, N), seeds = [];
  for (let i = 0; i < N; i++) seeds.push({r: 1.7 + Math.random() * 1.3, a: Math.random() * 6.28, b: (Math.random() - .5) * 2.2, s: .4 + Math.random() * 1.2, k: .5 + Math.random() * .9, sp: .2 + Math.random() * .5});
  g.add(shards);
  const P = weak ? 300 : 700, pp = new Float32Array(P * 3);
  for (let i = 0; i < P; i++) { const r = 1.4 + Math.random() * 2.6, u = Math.random() * 6.28, v = Math.acos(2 * Math.random() - 1); pp.set([r * Math.sin(v) * Math.cos(u), r * Math.cos(v) * .7, r * Math.sin(v) * Math.sin(u)], i * 3); }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
  const pts = new THREE.Points(pg, new THREE.PointsMaterial({color: 0x9fd9d0, size: .032, transparent: true, opacity: .42, blending: THREE.AdditiveBlending, depthWrite: false})); g.add(pts);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, .025, 8, 160), metalSmooth); ring.rotation.x = 1.3; g.add(ring);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const update = (t, busy) => {
    for (let i = 0; i < N; i++) { const s = seeds[i], a = s.a + t * s.sp * (1 + busy * 3); ps.set(Math.cos(a) * s.r, s.b + Math.sin(t * .5 + i) * .12, Math.sin(a) * s.r); e.set(t * s.k, t * s.k * .7, 0); q.setFromEuler(e); sc.setScalar(s.s); m4.compose(ps, q, sc); shards.setMatrixAt(i, m4); }
    shards.instanceMatrix.needsUpdate = true;
    pts.rotation.y = t * (.05 + busy * .25);
    heart.material.opacity = .35 + .25 * Math.sin(t * (1.5 + busy * 5)) + busy * .3; heart.scale.setScalar(1 + busy * .25 + .05 * Math.sin(t * 2));
    core.rotation.y = t * .15; ring.rotation.z = t * (.1 + busy * .6);
  };
  update(0, 0); g.userData = {update}; return g;
}

/* ---------- anchors: each sculpture follows its stage element ---------- */
const objs = [
  {sel: '[data-3d=wave]', g: makeWave(), h: 3.0, w: 7.2},
  {sel: '[data-3d=shield]', g: makeShield(), h: 3.6, w: 4.4},
  {sel: '[data-3d=prisms]', g: makePrisms(), h: 5.8, w: 6.6},
  {sel: '[data-3d=cubes]', g: makePrisms(), h: 6.4, w: 7.0},
  {sel: '[data-3d=ai]', g: makeAI(), h: 5.2, w: 5.4}];
objs.forEach(o => { o.g.visible = false; scene.add(o.g); });

let W = 0, H = 0, running = false, last = performance.now(), t = 0, busy = 0, busyT = 0, born = performance.now();
const mouse = {x: 0, y: 0, tx: 0, ty: 0};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/* ---------- hero bull: a monument, not a figurine ----------
   A real sculpted model (CC0, Grab3D) on an endless honed-stone floor that dissolves into
   the page colour. Rendered into an area much larger than the hero stage (it bleeds to the
   right edge and under the text) with a lens shift that keeps the bull on the stage, so the
   scene has no box. Depth: dust and a low stone lip in front, the bronze in the middle,
   drifting haze and a cold light shaft behind. */
const bull = {cfg: {yaw: -.2, d: 6.4, dn: 6.9, camY: .3, lookY: .9, x: .3, scale: 1.35, fov: 21}, el: null, scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(21, 1, .1, 80), root: new THREE.Group(), pivot: new THREE.Group(), ready: false, p: .5, vis: false, lights: [], haze: [], fx: []};
bull.scene.add(bull.root); bull.root.add(bull.pivot);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const pageBg = new THREE.Color();
function readBg() {
  const m = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g);
  if (m) pageBg.setRGB(m[0] / 255, m[1] / 255, m[2] / 255, THREE.SRGBColorSpace);
  return pageBg;
}
const canvasTex = (n, draw) => { const c = document.createElement('canvas'); c.width = c.height = n; draw(c.getContext('2d'), n); const tx = new THREE.CanvasTexture(c); return tx; };
const softDot = canvasTex(128, (x, n) => { const g = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.35, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, n, n); });
{
  // light: one warm key from high front-left, a controlled teal edge from behind, a whisper of crimson
  const key = new THREE.SpotLight(0xffeedd, 60, 30, .42, .85, 1.6); key.position.set(-2.2, 8.4, 3.4); key.target.position.set(.2, .6, 0); key.castShadow = true;
  key.shadow.mapSize.set(weak ? 1024 : 2048, weak ? 1024 : 2048); key.shadow.bias = -.0003; key.shadow.normalBias = .03; key.shadow.radius = 5;
  key.shadow.camera.near = 3; key.shadow.camera.far = 18;
  const rimL = new THREE.DirectionalLight(0x3fe0c8, 3.2); rimL.position.set(3.8, 3.2, -3.6);
  const rimR = new THREE.DirectionalLight(0x3fe0c8, 1.1); rimR.position.set(-4.2, 1.6, -3);
  const kick = new THREE.PointLight(0xff3d68, .6, 7, 2); kick.position.set(-2.2, .6, -2);
  const fill = new THREE.HemisphereLight(0x8fb8b2, 0x050607, .22);
  bull.scene.add(key.target);
  for (const l of [key, rimL, rimR, kick, fill]) { l.userData.base = l.intensity; l.intensity = 0; bull.scene.add(l); bull.lights.push(l); }

  // honed dark stone floor: procedural grain + slab seams, alpha falls off to nothing so it meets the page
  const grain = canvasTex(512, (x, n) => {
    x.fillStyle = '#808080'; x.fillRect(0, 0, n, n);
    for (let i = 0; i < 9000; i++) { const v = 90 + Math.random() * 80 | 0, r = Math.random() * 2.2 + .3; x.fillStyle = `rgba(${v},${v},${v},${Math.random() * .35})`; x.beginPath(); x.arc(Math.random() * n, Math.random() * n, r, 0, 7); x.fill(); }
    x.strokeStyle = 'rgba(20,20,20,.55)'; x.lineWidth = 1.2; for (const k of [.25, .75]) { x.beginPath(); x.moveTo(k * n, 0); x.lineTo(k * n, n); x.moveTo(0, k * n); x.lineTo(n, k * n); x.stroke(); }
  });
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping; grain.repeat.set(2.4, 2.4); grain.colorSpace = THREE.NoColorSpace;
  const fade = canvasTex(256, (x, n) => { const g = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2); g.addColorStop(0, '#fff'); g.addColorStop(.32, '#fff'); g.addColorStop(.62, '#555'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, n, n); });
  const stone = new THREE.MeshStandardMaterial({color: 0x15191a, roughness: .96, bumpMap: grain, bumpScale: .35, metalness: 0, envMapIntensity: .03, alphaMap: fade, transparent: true, depthWrite: false, fog: false});
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), stone); floor.rotation.x = -Math.PI / 2; floor.position.z = -.8; floor.receiveShadow = true; floor.renderOrder = -2; bull.root.add(floor); bull.floor = floor;
  // shadow catcher so the key light's shadow lands even where the floor is translucent
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.ShadowMaterial({opacity: .5, transparent: true, depthWrite: false}));
  catcher.rotation.x = -Math.PI / 2; catcher.position.y = .003; catcher.receiveShadow = true; catcher.renderOrder = -1; bull.root.add(catcher); bull.catcher = catcher;
  // contact shadows: a wide soft pool plus a tight dark core under the hooves
  const pool = (w, d, o) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({map: softDot, color: 0x000000, transparent: true, opacity: o, depthWrite: false})); m.material.alphaMap = softDot; m.rotation.x = -Math.PI / 2; m.position.y = .005; m.renderOrder = -1; bull.pivot.add(m); return m; };
  pool(2.4, 4.6, .55); pool(1.1, 3.1, .7);
  // background: haze banks drifting slowly, and one cold shaft from the key side
  for (let i = 0; i < (weak ? 2 : 3); i++) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({map: softDot, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, fog: false}));
    const s = 3 + Math.random() * 1.5; m.scale.set(s * 1.7, s * .6, 1);
    m.position.set(-1.2 + i * 1.3, .9 + Math.random() * .6, -2.6 - i * .6);
    m.userData = {x: m.position.x, ph: Math.random() * 6, a: .07 + Math.random() * .05}; bull.root.add(m); bull.haze.push(m);
  }
  const shaftTex = canvasTex(128, (x, n) => { const g = x.createLinearGradient(0, 0, n, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, n, n); const v = x.createLinearGradient(0, 0, 0, n); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(.25, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,1)'); x.globalCompositeOperation = 'destination-out'; x.fillStyle = v; x.fillRect(0, 0, n, n); });
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 11), new THREE.MeshBasicMaterial({map: shaftTex, color: 0x9fe9de, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false}));
  shaft.position.set(-1.9, 4.2, -1.2); shaft.rotation.set(0, .35, .42); bull.root.add(shaft); bull.shaft = shaft;
  // god rays behind the sculpture: a fan of soft cold beams from high back-right, barely there
  bull.rays = [];
  for (const [x, z, w, rz, o] of [[2.4, -3.4, 1.6, -.34, .09], [1.2, -3.9, 2.4, -.2, .065], [3.4, -3, 1, -.46, .075], [-.2, -4.4, 3, -.08, .045]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 12), new THREE.MeshBasicMaterial({map: shaftTex, color: 0xa8efe4, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false}));
    m.position.set(x, 4.6, z); m.rotation.z = rz; m.userData = {rz, o, ph: Math.random() * 6}; bull.root.add(m); bull.rays.push(m);
  }
  // suspended dust catching the light, near and far
  const n = weak ? 90 : 220, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { pos[i * 3] = Math.random() * 6 - 2; pos[i * 3 + 1] = Math.random() * 3.6; pos[i * 3 + 2] = (Math.random() - .5) * 9; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dust = new THREE.Points(dg, new THREE.PointsMaterial({map: softDot, color: 0xbfeee6, size: .045, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false}));
  bull.root.add(dust); bull.dust = dust;
  bull.scene.fog = new THREE.FogExp2(0x050708, .05);
}
// dark patinated bronze: satin, not chrome; the teal only ever arrives as an edge light
const bronze = new THREE.MeshPhysicalMaterial({color: 0x3b2f26, metalness: .92, roughness: .46, clearcoat: .22, clearcoatRoughness: .4, envMapIntensity: .6, sheen: .25, sheenColor: new THREE.Color(0x1d3a36), sheenRoughness: .6});
function syncTheme() {
  const bg = readBg(), light = bg.getHSL({}).l > .5;
  bull.scene.fog.color.copy(bg); bull.scene.fog.density = light ? .035 : .05;
  // on the light page the stone would read as a grey smear; the shadows alone ground the bronze there
  bull.floor.visible = !light; bull.catcher.visible = !light;
  for (const h of bull.haze) h.material.color.copy(light ? new THREE.Color(0xffffff) : new THREE.Color(0x6f8d89));
  bull.light = light;
}
function loadBull() {
  root.classList.add('bull-loading');
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(BASE + (weak ? 'models/bull-lite.glb' : 'models/bull.glb'), gltf => {
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      const src = o.material;
      bronze.roughnessMap = src.roughnessMap || null; // keep the sculpt's own micro-variation
      o.material = bronze; o.castShadow = true; o.receiveShadow = true;
      src.map?.dispose(); src.dispose();
    });
    bull.pivot.add(gltf.scene); bull.model = gltf.scene;
    bull.ready = true; bull.t0 = performance.now(); root.classList.remove('bull-loading'); root.classList.add('bull-ready'); wake();
  }, undefined, err => { console.warn('bull model', err); root.classList.remove('bull-loading'); bull.el?.classList.add('fallback'); });
}
function placeBull() {
  bull.el = bull.el || document.querySelector('[data-3d=bull]');
  const el = bull.el; bull.vis = false;
  if (!el || !el.offsetParent || !bull.ready) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 10 || r.bottom < -40 || r.top > H + 40) return false;
  // the drawn area: stage grown left under the text, up, down, and out to the window's right edge
  const narrow = r.width / r.height > 0 && W < 900;
  // on phones the haze and rays would end in a hard line over the text above the stage, so draw from the window top
  const L = 0, R = W, T = narrow ? Math.min(0, r.top - r.height * .2) : r.top - r.height * .4, B = r.bottom + r.height * (narrow ? .5 : .9);
  bull.r = r; bull.e = {left: L, top: T, width: R - L, height: B - T}; bull.vis = true; bull.narrow = narrow;
  bull.p = clamp((H - r.top) / (H + r.height), 0, 1);
  return true;
}
function animateBull(dt) {
  const k = reduce ? 1 : Math.min(1, (performance.now() - bull.t0) / 2600), e = 1 - Math.pow(1 - k, 3);
  const p = reduce ? .5 : bull.p, c = bull.cfg, r = bull.r, E = bull.e, narrow = bull.narrow;
  // leaving the hero, the monument sinks into the page's own fog instead of being cut off by the fold
  const u0 = clamp((p - .6) / .35, 0, 1), d = u0 * u0 * (3 - 2 * u0), lit = e * (1 - .65 * d);
  for (const l of bull.lights) l.intensity = l.userData.base * lit;
  bronze.envMapIntensity = .6 * lit;
  bull.scene.fog.density = (bull.light ? .035 : .05) + d * .42;
  bull.floor.material.opacity = 1 - d;
  // keep the horns clear of the sticky header on short windows: lower and slightly widen the shot
  // the shot is sized by the stage's height but never wider than its width allows, and sits on the stage floor
  const hh = Math.min(r.height, r.width * (narrow ? .8 : .95)), bt = r.top + r.height - hh;
  const room = bt - hh * .14 - 84, deficit = narrow ? 0 : Math.max(0, -room);
  // frame as if the lens saw only the stage, then widen the frustum to the drawn area and shift it
  const cam = bull.cam, f = Math.tan(THREE.MathUtils.degToRad((narrow ? c.fov + 1 : c.fov) / 2)) * (1 + deficit / hh * .8);
  cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(f * E.height / hh)); cam.aspect = E.width / E.height;
  const sx = r.left + r.width / 2 - E.left, sy = bt + hh / 2 - E.top + deficit * .55;
  cam.setViewOffset(E.width, E.height, E.width / 2 - sx, E.height / 2 - sy, E.width, E.height);
  bull.pivot.scale.setScalar(c.scale);
  bull.pivot.rotation.y = c.yaw + (p - .5) * .7 + mouse.x * .1 + (reduce ? 0 : Math.sin(t * .15) * .035);
  // camera sits just above the floor and looks up at the shoulders; scroll lifts it a little
  cam.position.set(.2 + mouse.x * .18, c.camY - mouse.y * .05 + (p - .5) * .22, narrow ? c.dn : c.d);
  cam.lookAt(0, c.lookY, 0);
  bull.root.position.set(narrow ? 0 : c.x, 0, 0);
  // atmosphere
  for (const h of bull.haze) { const u = h.userData; h.position.x = u.x + (reduce ? 0 : Math.sin(t * .05 + u.ph) * .35); h.material.opacity = u.a * e * (bull.light ? 1.6 : 1) * (1 + d * 1.5); }
  const breathe = reduce ? 1 : .85 + Math.sin(t * .4) * .15;
  bull.shaft.material.opacity = (bull.light ? .05 : .085) * lit * breathe;
  for (const m of bull.rays) { const u = m.userData; m.material.opacity = u.o * (bull.light ? .5 : 1) * lit * (reduce ? 1 : .8 + Math.sin(t * .3 + u.ph) * .2); if (!reduce) m.rotation.z = u.rz + Math.sin(t * .08 + u.ph) * .025; }
  bull.dust.material.opacity = (bull.light ? 0 : .55) * lit;
  if (!reduce) { bull.dust.rotation.y = t * .012; bull.dust.position.y = Math.sin(t * .2) * .05; }
}
function renderBull() {
  const E = bull.e;
  renderer.setScissorTest(true);
  renderer.setViewport(E.left, H - E.top - E.height, E.width, E.height); renderer.setScissor(E.left, H - E.top - E.height, E.width, E.height);
  renderer.clearDepth(); renderer.render(bull.scene, bull.cam);
  renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H);
}
// HDRI studio for every reflective surface; the procedural softbox stays until it arrives
// 512x256 RGBE (tools/hdr-downscale.mjs): after PMREM prefiltering it looks the same as 1024x512 at a quarter of the bytes
async function loadHDRI() {
  try {
    const tex = await new RGBELoader().setDataType(THREE.HalfFloatType).loadAsync(BASE + 'env/studio.hdr');
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(tex).texture; pm.dispose(); tex.dispose();
    bull.scene.environment = env; bull.scene.environmentRotation = new THREE.Euler(0, 2.2, 0);
    scene.environment = env; scene.environmentRotation = new THREE.Euler(0, 2.2, 0); wake();
  } catch (err) { console.warn('hdri', err); }
}
bull.scene.environment = scene.environment;
syncTheme(); addEventListener('tj-theme', () => requestAnimationFrame(syncTheme));
function size() {
  const w = innerWidth, h = innerHeight;
  if (w !== W || h !== H) { W = w; H = h; renderer.setPixelRatio(dpr); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
}
function place() {
  const wpp = VIS_H / H; let any = false;
  for (const o of objs) {
    const el = document.querySelector(o.sel); let ok = false;
    if (el && el.offsetParent) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.bottom > -120 && r.top < H + 120) {
        ok = true;
        const cx = r.left + r.width * (.5 + (o.ox || 0)), cy = r.top + r.height / 2;
        o.g.position.set((cx - W / 2) * wpp, -(cy - H / 2) * wpp, 0);
        o.g.scale.setScalar(Math.min(r.height * wpp / o.h, r.width * wpp / o.w));
        o.p = clamp((H - r.top) / (H + r.height), 0, 1); // 0 entering from below → 1 leaving above
      }
    }
    o.g.visible = ok; any = any || ok;
  }
  return any;
}
function animate(dt) {
  if (!reduce) { t += dt; busy += ((busyT ? 1 : 0) - busy) * Math.min(1, dt * 2.5); }
  mouse.x += (mouse.tx - mouse.x) * Math.min(1, dt * 3); mouse.y += (mouse.ty - mouse.y) * Math.min(1, dt * 3);
  const [wave, shield, prisms, cubes, ai] = objs;
  if (wave.g.visible) { if (!reduce) wave.g.userData.update(t); wave.g.rotation.y = (wave.p - .5) * .6 + mouse.x * .1; }
  if (shield.g.visible) { const {ring, ring2} = shield.g.userData; shield.g.rotation.y = Math.sin(t * .4) * .35 + (shield.p - .5) * 1.2 + mouse.x * .2; shield.g.rotation.x = mouse.y * .1; shield.g.position.y += Math.sin(t * .8) * .05; ring.rotation.z = t * .3; ring2.rotation.z = -t * .22; }
  for (const o of [prisms, cubes]) if (o.g.visible) { const u = o.g.userData; o.g.rotation.y = (o.p - .5) * 1.1 + t * .06 + mouse.x * .15; o.g.rotation.x = .12 + mouse.y * .06; u.r1.rotation.z = t * .2; u.r2.rotation.z = -t * .14; u.cubes.forEach((c, i) => { c.rotation.set(t * (.3 + i * .1), t * (.4 + i * .07), 0); c.position.y += Math.sin(t + i) * .002; }); }
  if (ai.g.visible) { ai.g.userData.update(t, busy); ai.g.rotation.y = mouse.x * .25; ai.g.rotation.x = mouse.y * .12 + (ai.p - .5) * .4; }
}
// adaptive resolution: keep frames near 60 fps
let acc = 0, frames = 0;
function adapt(dt) {
  acc += dt; frames++;
  if (frames >= 45) { const ms = acc / frames * 1000; if (ms > 24 && dpr > .75) { dpr = Math.max(.75, dpr * .85); W = 0; } else if (ms < 13 && dpr < maxDpr) { dpr = Math.min(maxDpr, dpr * 1.1); W = 0; } acc = 0; frames = 0; }
}
let idle = 0;
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (root.dataset.mode && root.dataset.mode !== 'cinematic') { renderer.clear(); running = false; kick = false; return; }
  size();
  const anyObj = place(), anyBull = placeBull(), any = anyObj || anyBull;
  if (any) {
    if (!reduce && !(renderer.toneMappingExposure >= EXPO)) renderer.toneMappingExposure = Math.min(EXPO, EXPO * Math.pow(clamp((performance.now() - born) / 2200, 0, 1), 1.6));
    animate(dt); renderer.autoClear = false; renderer.clear();
    if (anyObj) renderer.render(scene, camera);
    if (anyBull) { animateBull(dt); renderBull(); }
    idle = 0; adapt(dt);
  }
  else if (idle++ === 0) renderer.clear();
  if (document.hidden || (reduce && idle > 1) || (!any && idle > 30) || (reduce && any && renderer.info.render.frame > 0 && !kick)) { running = false; kick = false; return; }
  kick = false;
  requestAnimationFrame(frame);
}
let kick = false;
function wake() { kick = true; if (running) return; running = true; last = performance.now(); requestAnimationFrame(frame); }
addEventListener('scroll', wake, {passive: true});
addEventListener('resize', () => { W = 0; wake(); });
addEventListener('hashchange', () => setTimeout(wake, 30));
addEventListener('tj-view', wake);
addEventListener('tj-theme', wake);
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
addEventListener('tj-ai', e => { busyT = e.detail ? 1 : 0; wake(); });
if (!reduce && matchMedia('(pointer: fine)').matches) addEventListener('pointermove', e => { mouse.tx = e.clientX / innerWidth * 2 - 1; mouse.ty = e.clientY / innerHeight * 2 - 1; }, {passive: true});
setInterval(wake, 1500); // layout can change without a scroll (data loads, views switch)
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); root.classList.add('no3d'); canvas.style.display = 'none'; });
root.classList.add('has3d');
loadHDRI(); loadBull();
wake();
