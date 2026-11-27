/**
 * Cảnh nhỏ ở màn hình chính: Ốc Vọng Tinh lơ lửng cạnh Cây Hắc Ám.
 *  - Gắn vào CAMERA nên luôn nằm ở góc phải màn hình, không bị trôi theo vòng bay quanh đảo của nền.
 *  - Tải SAU khi màn hình chính đã hiện (không làm chậm màn hình tải), và chỉ tải 1 lần.
 *  - Tự bỏ qua khi: chất lượng "Thấp", bật Tiết kiệm dữ liệu, bật "giảm chuyển động", màn hình dọc, hoặc file model quá nặng
 *    (đề phòng quên thay bản nhẹ: bản gốc evil_tree.glb nặng 41 MB).
 *  - Chỉ hiện ở màn hình chính; vào game là ẩn và ngừng cập nhật animation.
 * Cần window.game.scene và window.game.camera (xem main.js).
 */
import * as THREE from 'three';
import { makeLoader } from './loader.js';
import { loadSettings } from './settings.js';

const TREE_URL = '/models/evil_tree.glb';
const SHELL_URL = '/models/seashell.glb';
const MAX_BYTES = 8 * 1024 * 1024; // mỗi file tối đa 8 MB
const DIST = 9; // khoảng cách từ camera tới cảnh
const DESIGN = 4.6; // kích thước cảnh (đơn vị model) dùng để canh khung hình
const FRAME_H = 0.42; // chiếm tối đa 42% chiều cao màn hình
const FRAME_W = 0.45; // và 45% chiều rộng
const BASE_Y = 2.1; // dịch cả cảnh xuống để tâm hình học nằm ở giữa

let phase = 'idle'; // idle | loading | ready | failed
let group = null;
let shellHolder = null;
let shellModel = null;
const mixers = [];
const smoke = [];
let allowed = true;
let allowedCheckedAt = -Infinity;
let last = performance.now();

const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

function canShow(now) {
  if (now - allowedCheckedAt > 2000) {
    allowedCheckedAt = now;
    allowed = loadSettings().tier > 0 && !reduceMotion?.matches && !navigator.connection?.saveData;
  }
  return allowed;
}

async function sizeOk(url) {
  const res = await fetch(url, { method: 'HEAD' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const n = Number(res.headers.get('content-length'));
  if (n && n > MAX_BYTES) throw new Error(`${url} nặng ${(n / 1048576).toFixed(1)} MB (> 8 MB): hãy dùng bản nhẹ`);
}

function smokeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * Cảnh game không có môi trường phản chiếu (chỉ có đèn trời + mặt trời) nên vật liệu PBR có độ kim loại cao sẽ đen thui.
 * Giảm độ kim loại và thêm chút tự phát sáng (theo chính ảnh màu) để cây không bị tối.
 */
function brighten(root, glow) {
  root.traverse((o) => {
    for (const m of [o.material].flat()) {
      if (!m || !m.isMeshStandardMaterial) continue;
      m.metalness = Math.min(m.metalness, 0.05);
      if (m.map) {
        m.emissive = new THREE.Color(0xffffff);
        m.emissiveMap = m.map;
        m.emissiveIntensity = glow;
      }
    }
  });
}

function noCull(obj) {
  obj.traverse((o) => {
    o.frustumCulled = false; // vật thể gắn camera + có animation: bỏ kiểm tra khung nhìn cho chắc
  });
}

async function build(game) {
  await Promise.all([sizeOk(TREE_URL), sizeOk(SHELL_URL)]);
  const loader = makeLoader();
  const [treeGltf, shellGltf] = await Promise.all([loader.loadAsync(TREE_URL), loader.loadAsync(SHELL_URL)]);

  group = new THREE.Group();
  group.visible = false;
  group.renderOrder = 1;

  // Cây Hắc Ám (gốc ở đáy, cao ~2,25)
  const tree = treeGltf.scene;
  tree.rotation.y = 0.45;
  brighten(tree, 0.35);
  noCull(tree);
  group.add(tree);
  const treeClip = treeGltf.animations[0];
  if (treeClip) {
    const m = new THREE.AnimationMixer(tree);
    m.clipAction(treeClip).play();
    mixers.push(m);
  }

  // Ốc Vọng Tinh: gốc ở giữa, rộng ~8 -> thu nhỏ (x0,26); lơ lửng phía trên bên trái cây
  shellModel = shellGltf.scene;
  shellModel.scale.setScalar(0.26);
  noCull(shellModel);
  shellHolder = new THREE.Group();
  shellHolder.position.set(-1.05, 3.2, 0.35);
  shellHolder.add(shellModel);
  group.add(shellHolder);
  const shellClip = shellGltf.animations.find((a) => a.name === 'Idle_BinhThuong') ?? shellGltf.animations[0];
  if (shellClip) {
    const m = new THREE.AnimationMixer(shellModel);
    m.clipAction(shellClip).play();
    mixers.push(m);
  }

  // Sương đen quanh gốc cây
  const tex = smokeTexture();
  for (let i = 0; i < 8; i++) {
    const mat = new THREE.SpriteMaterial({ map: tex, color: 0x150a1f, transparent: true, opacity: 0.4, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    const a = (i / 8) * Math.PI * 2;
    const r = 1.3 + (i % 3) * 0.35;
    sp.position.set(Math.cos(a) * r, 0.15 + (i % 2) * 0.2, Math.sin(a) * r * 0.8);
    sp.userData = { a, r, ph: i * 0.9, s: 1.6 + (i % 3) * 0.5 };
    noCull(sp);
    group.add(sp);
    smoke.push(sp);
  }

  // Nhìn từ trên xuống một chút; gắn vào camera (camera phải nằm trong scene thì con của nó mới được vẽ)
  group.rotation.x = -0.3;
  if (!game.camera.parent) game.scene.add(game.camera);
  game.camera.add(group);
  phase = 'ready';
}

function layout(cam) {
  const visH = 2 * DIST * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  const visW = visH * cam.aspect;
  const s = Math.min((FRAME_H * visH) / DESIGN, (FRAME_W * visW) / DESIGN);
  const cx = 1 - 0.06 - (DESIGN * s) / visW; // tâm theo toạ độ -1..1: sát mép phải
  const cy = 0.1;
  group.scale.setScalar(s);
  group.position.set((cx * visW) / 2, (cy * visH) / 2, -DIST);
}

function tick(now) {
  requestAnimationFrame(tick);
  const game = window.game;
  const onTitle = !!game?.scene && !!game?.camera && game.status === 'title';

  if (onTitle && phase === 'idle' && game.camera.aspect >= 1 && canShow(now)) {
    phase = 'loading';
    setTimeout(
      () =>
        build(game).catch((e) => {
          phase = 'failed';
          console.warn('[titlescene] bỏ qua cảnh màn hình chính:', e.message);
        }),
      700, // cho màn hình chính hiện xong rồi mới tải
    );
  }
  if (!group) return;

  const show = onTitle && phase === 'ready' && game.camera.aspect >= 1 && canShow(now);
  group.visible = show;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!show) return;

  layout(game.camera);
  for (const m of mixers) m.update(dt);
  const t = now / 1000;
  shellHolder.position.y = 3.2 + Math.sin(t * 1.3) * 0.1;
  shellModel.rotation.y += dt * 0.35;
  for (const sp of smoke) {
    const d = sp.userData;
    const k = Math.sin(t * 0.5 + d.ph);
    sp.scale.setScalar(d.s * (1 + k * 0.15));
    sp.material.opacity = 0.33 + k * 0.1;
    sp.position.x = Math.cos(d.a + t * 0.05) * d.r;
    sp.position.z = Math.sin(d.a + t * 0.05) * d.r * 0.8;
  }
}

requestAnimationFrame(tick);