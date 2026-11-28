/**
 * Cảnh nhỏ ở màn hình chính: Ốc Vọng Tinh lơ lửng ở khoảng 2/3 màn hình từ trái sang, xoay tại chỗ, nhấp nhô lên xuống.
 * Vòng lặp: chạy animation "Use_SuDung" (ốc toả sáng) -> tắt sáng, trở về "Idle" -> lại Use -> lại tắt ...
 *  - Gắn vào CAMERA nên luôn đứng yên ở vị trí đó trong khi nền bay vòng quanh đảo.
 *  - Ánh sáng là các vòng sáng cộng màu (additive) vẽ sau lưng ốc, không thêm đèn vào scene nên không làm game giật.
 *  - Tải SAU khi màn hình chính đã hiện (không làm chậm màn hình tải), chỉ tải 1 lần.
 *  - Tự bỏ qua khi: chất lượng "Thấp", bật Tiết kiệm dữ liệu, bật "giảm chuyển động", màn hình dọc, hoặc file model quá nặng.
 *  - Chỉ hiện ở màn hình chính; vào game là ẩn và ngừng cập nhật animation.
 * Cần window.game.scene và window.game.camera (xem main.js).
 */
import * as THREE from 'three';
import { makeLoader } from './loader.js';
import { loadSettings } from './settings.js';

const SHELL_URL = '/models/seashell.glb';
const MAX_BYTES = 8 * 1024 * 1024; // quá 8 MB thì bỏ qua (đề phòng quên thay bản nhẹ)
const DIST = 9; // khoảng cách từ camera tới cảnh
const DESIGN = 6.5; // kích thước cảnh (đơn vị model) dùng để canh khung hình: thân ốc ~4,4, cả vòng quanh ~8
const FRAME_H = 0.4; // thân ốc + vòng quanh chiếm tối đa ~50% chiều cao màn hình
const FRAME_W = 0.3; // và 30% chiều rộng
const POS_X = 0.5; // vị trí ngang: 2/3 từ trái sang
const POS_Y = 0; // vị trí dọc theo toạ độ -1 (đáy) .. +1 (đỉnh)
const OFF_TIME = 3; // giây ở trạng thái tắt sáng giữa hai lần Use
const START_OFF = 1.2; // giây đầu tiên để ốc tắt sáng, sau đó mới bật lần đầu
const SPIN = 0.7; // rad/giây (xoay tại chỗ)
const BOB_AMP = 0.45; // biên độ lên xuống (đơn vị model)
const BOB_SPEED = 1.4; // rad/giây

let phase = 'idle'; // idle | loading | ready | failed  (trạng thái tải)
let group = null;
let shellHolder = null;
let mixer = null;
let idleAction = null;
let useAction = null;
let useLen = 4;
let cycle = 'off'; // off | use
let cycleT = 0;
let glow = 0;
let halo = null;
let haloFront = null;
let violet = null;
let rays = null;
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

function canvasTexture(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  draw(c.getContext('2d'));
  return new THREE.CanvasTexture(c);
}

/** Quầng sáng tròn mờ dần ra ngoài. */
const glowTexture = () =>
  canvasTexture((g) => {
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  });

/** Các tia sáng toả ra từ tâm, mờ dần ở đầu tia. */
const raysTexture = () =>
  canvasTexture((g) => {
    g.translate(64, 64);
    const N = 12;
    for (let i = 0; i < N; i++) {
      g.save();
      g.rotate((i / N) * Math.PI * 2);
      const grd = g.createLinearGradient(0, 0, 64, 0);
      grd.addColorStop(0, 'rgba(255,255,255,0.8)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(0, -2.5);
      g.lineTo(64, -0.6);
      g.lineTo(64, 0.6);
      g.lineTo(0, 2.5);
      g.closePath();
      g.fill();
      g.restore();
    }
  });

function additiveSprite(map, color, size, z, order) {
  const sp = new THREE.Sprite(
    new THREE.SpriteMaterial({ map, color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  sp.scale.setScalar(size);
  sp.position.z = z;
  sp.renderOrder = order;
  sp.frustumCulled = false;
  return sp;
}

async function build(game) {
  await sizeOk(SHELL_URL);
  const gltf = await makeLoader().loadAsync(SHELL_URL);

  group = new THREE.Group();
  group.visible = false;

  // Ánh sáng: vòng vàng + vòng tím phía sau ốc, và một lớp rất mờ phía trước để ốc "bừng" lên; tia sáng xoay chậm
  const gTex = glowTexture();
  halo = additiveSprite(gTex, 0xffe9a8, 10, -1.5, 0);
  violet = additiveSprite(gTex, 0xb48cff, 7, -1.2, 0);
  rays = additiveSprite(raysTexture(), 0xfff2c8, 12, -1.3, 0);
  haloFront = additiveSprite(gTex, 0xfff0c0, 4, 1.8, 3);
  group.add(halo, violet, rays);

  // Ốc: xoay + lên xuống trên "shellHolder" (animation của model chạy ở bên trong, không bị ghi đè)
  const shell = gltf.scene;
  shell.traverse((o) => {
    o.frustumCulled = false; // vật thể gắn camera + có animation: bỏ kiểm tra khung nhìn cho chắc
  });
  shellHolder = new THREE.Group();
  shellHolder.add(shell);
  group.add(shellHolder);
  group.add(haloFront);

  mixer = new THREE.AnimationMixer(shell);
  const idleClip = gltf.animations.find((a) => a.name === 'Idle_BinhThuong') ?? gltf.animations[0];
  const useClip = gltf.animations.find((a) => a.name === 'Use_SuDung') ?? gltf.animations[1] ?? idleClip;
  idleAction = mixer.clipAction(idleClip);
  useAction = mixer.clipAction(useClip);
  useAction.setLoop(THREE.LoopOnce, 1);
  useAction.clampWhenFinished = true;
  useLen = useClip.duration || 4;
  setCycle('off', START_OFF - OFF_TIME); // vào cảnh: tắt sáng một lúc rồi mới bật Use lần đầu

  // Nhìn hơi từ trên xuống; camera phải nằm trong scene thì con của nó mới được vẽ
  if (!game.camera.parent) game.scene.add(game.camera);
  game.camera.add(group);
  phase = 'ready';
}

function setCycle(next, t0 = 0) {
  cycle = next;
  cycleT = t0;
  if (next === 'use') {
    idleAction.stop();
    useAction.reset().play();
  } else {
    useAction.stop();
    idleAction.reset().play();
  }
}

/** Độ sáng 0..1 theo giai đoạn: Use = sáng dần, giữ, tắt dần; Off = gần như tắt. */
function glowAt(c, t) {
  if (c === 'off') return 0.03;
  const up = Math.min(1, t / 0.7);
  const down = Math.min(1, Math.max(0, (useLen - t) / 0.7));
  return Math.min(up, down);
}

function layout(cam) {
  const visH = 2 * DIST * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
  const visW = visH * cam.aspect;
  const s = Math.min((FRAME_H * visH) / DESIGN, (FRAME_W * visW) / DESIGN);
  group.scale.setScalar(s);
  group.position.set((((POS_X * 2 - 1) * visW) / 2), (POS_Y * visH) / 2, -DIST);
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
  mixer.update(dt);

  // Use rồi tắt, Use rồi tắt...
  cycleT += dt;
  if (cycle === 'use' && cycleT >= useLen) setCycle('off');
  else if (cycle === 'off' && cycleT >= OFF_TIME) setCycle('use');

  // Xoay tại chỗ + lên xuống
  const t = now / 1000;
  shellHolder.rotation.y += dt * SPIN;
  shellHolder.position.y = Math.sin(t * BOB_SPEED) * BOB_AMP;

  // Ánh sáng (mượt dần về giá trị mục tiêu, nhấp nháy nhẹ theo nhịp)
  const target = glowAt(cycle, cycleT);
  glow += (target - glow) * Math.min(1, dt * 8);
  const pulse = 0.92 + 0.08 * Math.sin(t * 7);
  halo.material.opacity = 0.7 * glow * pulse;
  violet.material.opacity = 0.7 * glow;
  haloFront.material.opacity = 0.16 * glow * pulse;
  rays.material.opacity = 0.75 * glow;
  rays.material.rotation += dt * 0.5;
  const sc = 0.75 + 0.25 * glow;
  halo.scale.setScalar(10 * sc);
  violet.scale.setScalar(7 * sc);
  rays.scale.setScalar(12 * sc);
}

// chỉ để kiểm tra / gỡ lỗi
window.__titlescene = () => ({ phase, cycle, cycleT: +cycleT.toFixed(2), glow: +glow.toFixed(2), visible: !!group?.visible });

requestAnimationFrame(tick);