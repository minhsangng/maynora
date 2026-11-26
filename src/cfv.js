import * as THREE from 'three';

/**
 * Hiệu ứng hình ảnh TỰ TẠO bằng code (không cần file): hạt, vệt chém, sóng xung kích, chữ bay, cổng sao, rung màn hình...
 * Một bộ hạt duy nhất (1 draw call) cho mọi tia lửa / khói / bụi. Số lượng hạt nhân với `density` theo mức chất lượng.
 * Giữ lại giao diện cũ của Effects: ring(), adopt(), clear(), update().
 */
const MAXP = 2400;
const UP = new THREE.Vector3(0, 1, 0);
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const easeOut = (u) => 1 - (1 - u) ** 3;
const easeOutBack = (u) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2;
};
const hexRGB = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const mixRGB = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const WHITE = [1, 1, 1];

const VERT = `attribute float size; attribute vec4 pcolor; varying vec4 vColor; uniform float uScale;
void main(){ vColor = pcolor; vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(size * uScale / max(0.1, -mv.z), 1.0, 220.0); gl_Position = projectionMatrix * mv; }`;
const FRAG = `varying vec4 vColor;
void main(){ float d = length(gl_PointCoord - vec2(0.5)); float a = smoothstep(0.5, 0.04, d); gl_FragColor = vec4(vColor.rgb, vColor.a * a); }`;

/** Bộ hạt dùng chung: mảng cố định, ghi đè vòng tròn khi đầy. */
class Particles {
  constructor(scene) {
    const N = MAXP;
    this.N = N;
    this.pos = new Float32Array(N * 3);
    this.col = new Float32Array(N * 4);
    this.size = new Float32Array(N);
    this.vel = new Float32Array(N * 3);
    this.life = new Float32Array(N);
    this.maxLife = new Float32Array(N);
    this.s0 = new Float32Array(N);
    this.s1 = new Float32Array(N);
    this.a0 = new Float32Array(N);
    this.base = new Float32Array(N * 3);
    this.grav = new Float32Array(N);
    this.drag = new Float32Array(N);
    this.cursor = 0;
    this.count = 0;
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.colAttr = new THREE.BufferAttribute(this.col, 4);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1);
    for (const a of [this.posAttr, this.colAttr, this.sizeAttr]) a.setUsage?.(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('pcolor', this.colAttr);
    this.geo.setAttribute('size', this.sizeAttr);
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uScale: { value: 500 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, life, s0, s1, rgb, alpha, gravity = 0, drag = 0) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.N;
    if (i >= this.count) this.count = i + 1;
    const p = i * 3;
    this.pos[p] = x;
    this.pos[p + 1] = y;
    this.pos[p + 2] = z;
    this.vel[p] = vx;
    this.vel[p + 1] = vy;
    this.vel[p + 2] = vz;
    this.base[p] = rgb[0];
    this.base[p + 1] = rgb[1];
    this.base[p + 2] = rgb[2];
    this.life[i] = life;
    this.maxLife[i] = life;
    this.s0[i] = s0;
    this.s1[i] = s1;
    this.a0[i] = alpha;
    this.grav[i] = gravity;
    this.drag[i] = drag;
  }

  update(dt) {
    let any = false;
    for (let i = 0; i < this.count; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const p = i * 3;
      const c = i * 4;
      if (this.life[i] <= 0) {
        this.col[c + 3] = 0;
        this.size[i] = 0;
        continue;
      }
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[p] *= k;
      this.vel[p + 1] = this.vel[p + 1] * k - this.grav[i] * dt;
      this.vel[p + 2] *= k;
      this.pos[p] += this.vel[p] * dt;
      this.pos[p + 1] += this.vel[p + 1] * dt;
      this.pos[p + 2] += this.vel[p + 2] * dt;
      const u = 1 - this.life[i] / this.maxLife[i];
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * u;
      this.col[c] = this.base[p];
      this.col[c + 1] = this.base[p + 1];
      this.col[c + 2] = this.base[p + 2];
      this.col[c + 3] = this.a0[i] * (1 - u * u);
    }
    while (this.count > 0 && this.life[this.count - 1] <= 0) this.count--;
    if (any) {
      this.posAttr.needsUpdate = true;
      this.colAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
    }
    this.geo.setDrawRange(0, this.count);
  }

  dispose() {
    this.points.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}

export class Vfx {
  constructor(scene, camera, { ui = null } = {}) {
    this.scene = scene;
    this.camera = camera;
    this.ui = ui;
    this.density = 1; // 0..1 theo mức chất lượng
    this.particles = new Particles(scene);
    this.fx = []; // hiệu ứng dạng mesh: { mesh, mat, t, dur, tick(u) }
    this.texts = [];
    this.portals = [];
    this.actors = []; // mod đang biến mất / gục: tự dọn khi xong (giữ từ Effects cũ)
    this.textCache = new Map();
    this.shakeAmp = 0;
    this.shakeT = 0;
    this.shakeDur = 1;
    this.stopT = 0;
    this.ambientT = 0;
    this.groundRingGeo = new THREE.RingGeometry(0.35, 0.5, 48).rotateX(-Math.PI / 2);
    this.ringGeo = new THREE.RingGeometry(0.42, 0.5, 48);
    this.arcGeo = new THREE.RingGeometry(0.55, 1, 28, 1, 0, Math.PI * 0.85);
    this.pillarGeo = new THREE.CylinderGeometry(0.5, 0.9, 1, 18, 1, true).translate(0, 0.5, 0);
    this.portalTex = null;
  }

  setDensity(d) {
    this.density = Math.max(0, Math.min(1, d));
  }

  /** Cập nhật kích thước hạt theo độ phân giải thật (gọi khi đổi cỡ cửa sổ / độ phân giải). */
  resize(heightPx, fovDeg = 70) {
    this.particles.mat.uniforms.uScale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  /** Hệ số thời gian cho gameplay: gần 0 trong khoảnh khắc "khựng hình" khi trúng đòn mạnh. */
  get timeScale() {
    return this.stopT > 0 ? 0.04 : 1;
  }

  hitStop(ms) {
    this.stopT = Math.max(this.stopT, ms / 1000);
  }

  shake(power, dur = 0.35) {
    this.shakeAmp = Math.max(this.shakeAmp * (this.shakeT / this.shakeDur), power);
    this.shakeT = dur;
    this.shakeDur = dur;
  }

  /** Áp rung lên camera (gọi SAU khi mọi thứ đã đặt camera xong). */
  applyCamera(camera = this.camera) {
    if (this.shakeT <= 0) return;
    const a = this.shakeAmp * (this.shakeT / this.shakeDur) ** 1.5;
    camera.position.x += rnd(-a, a);
    camera.position.y += rnd(-a, a) * 0.7;
    camera.position.z += rnd(-a, a);
  }

  flash(color = '#fff', strength = 0.35) {
    this.ui?.flash?.(color, strength);
  }

  // ---------------------------------------------------------------- hạt

  /** Phát n hạt. o: { n, color, speed, spread, up, life, size, size1, gravity, drag, alpha, radius, ring } */
  burst(pos, o = {}) {
    const n = Math.round((o.n ?? 16) * (o.dense === false ? 1 : this.density));
    const c = Array.isArray(o.color) ? o.color : hexRGB(o.color ?? 0xffffff);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const e = rnd(-0.2, 1) * (o.spread ?? 1); // góc ngẩng
      const sp = (o.speed ?? 5) * rnd(0.4, 1);
      const cr = Math.cos(e);
      const r = o.radius ?? 0;
      this.particles.emit(
        pos.x + Math.cos(a) * r,
        pos.y + rnd(0, o.height ?? 0),
        pos.z + Math.sin(a) * r,
        Math.cos(a) * cr * sp,
        Math.sin(e) * sp + (o.up ?? 0),
        Math.sin(a) * cr * sp,
        rnd(0.6, 1.2) * (o.life ?? 0.6),
        (o.size ?? 0.2) * rnd(0.7, 1.2),
        o.size1 ?? 0.02,
        o.jitter ? mixRGB(c, WHITE, rnd(0, 0.5)) : c,
        o.alpha ?? 0.9,
        o.gravity ?? 0,
        o.drag ?? 1.2,
      );
    }
  }

  sparks(pos, color, n = 20, speed = 6) {
    this.burst(pos, { n, color, speed, life: 0.5, size: 0.14, gravity: 9, drag: 0.8, jitter: true });
  }

  dust(pos, n = 3, color = 0xe2cfa6) {
    this.burst({ x: pos.x, y: pos.y + 0.1, z: pos.z }, { n, color, speed: 1.4, spread: 0.4, up: 0.8, life: 0.55, size: 0.28, size1: 0.6, alpha: 0.3, gravity: -0.3, drag: 2.4 });
  }

  smoke(pos, n = 10, color = 0xb9b3aa) {
    this.burst(pos, { n, color, speed: 1.6, up: 1.1, life: 1.1, size: 0.4, size1: 1.3, alpha: 0.28, gravity: -0.6, drag: 1.5 });
  }

  /** Hạt nhỏ bay lơ lửng quanh người chơi cho có không khí. */
  ambient(dt, center) {
    if (this.density < 0.4) return;
    this.ambientT -= dt;
    if (this.ambientT > 0) return;
    this.ambientT = 0.22 / this.density;
    const a = rnd(0, Math.PI * 2);
    const r = rnd(3, 20);
    this.particles.emit(center.x + Math.cos(a) * r, center.y + rnd(0.5, 5), center.z + Math.sin(a) * r, rnd(-0.3, 0.3), rnd(-0.05, 0.25), rnd(-0.3, 0.3), rnd(5, 8), 0.08, 0.1, [1, 0.95, 0.7], 0.32, 0, 0.2);
  }

  // ---------------------------------------------------------------- mesh động

  fxMat(color, opacity = 1) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  }

  addFx(mesh, mat, dur, tick, delay = 0) {
    mesh.renderOrder = 9;
    mesh.visible = delay <= 0;
    this.scene.add(mesh);
    this.fx.push({ mesh, mat, t: -delay, dur, tick });
  }

  /** Vòng sóng nằm trên mặt đất (giữ từ Effects cũ). */
  ring(pos, color = 0xffffff, size = 3) {
    const mat = this.fxMat(color, 0.9);
    const m = new THREE.Mesh(this.groundRingGeo, mat);
    m.position.set(pos.x, pos.y + 0.15, pos.z);
    this.addFx(m, mat, 0.7, (u) => {
      m.scale.setScalar(1 + u * size * 2);
      mat.opacity = 0.9 * (1 - u);
    });
  }

  /** Sóng xung kích dựng đứng, quay mặt về camera. */
  shockwave(pos, color = 0xffffff, size = 2, dur = 0.4) {
    const mat = this.fxMat(color, 0.95);
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.position.copy(pos);
    m.lookAt(this.camera.position);
    this.addFx(m, mat, dur, (u) => {
      m.scale.setScalar(0.3 + easeOut(u) * size * 2);
      mat.opacity = 0.95 * (1 - u) ** 1.5;
    });
  }

  /** Vệt chém hình cung. */
  slash(pos, color = 0xffffff, { scale = 1, rot = null, delay = 0, dur = 0.26 } = {}) {
    const mat = this.fxMat(color, 1);
    const m = new THREE.Mesh(this.arcGeo, mat);
    m.position.copy(pos);
    m.lookAt(this.camera.position);
    m.rotateZ(rot ?? rnd(0, Math.PI * 2));
    this.addFx(
      m,
      mat,
      dur,
      (u) => {
        m.scale.setScalar(scale * (0.55 + easeOut(u) * 0.9));
        mat.opacity = (1 - u) ** 2;
      },
      delay,
    );
  }

  /** Cột sáng (lên cấp, vật phẩm rơi, hải đăng...). */
  pillar(pos, color = 0xffd54a, height = 14, dur = 1.1) {
    const mat = this.fxMat(color, 0.6);
    const m = new THREE.Mesh(this.pillarGeo, mat);
    m.position.set(pos.x, pos.y, pos.z);
    this.addFx(m, mat, dur, (u) => {
      m.scale.set(1 - u * 0.7, height * Math.min(1, u * 6), 1 - u * 0.7);
      mat.opacity = 0.6 * (1 - u);
    });
  }

  // ---------------------------------------------------------------- chữ bay

  textTexture(str, color, stroke) {
    const key = `${str}|${color}|${stroke}`;
    if (this.textCache.has(key)) return this.textCache.get(key);
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 96;
    const g = c.getContext('2d');
    g.font = '800 58px "Baloo 2", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 12;
    g.strokeStyle = stroke;
    g.strokeText(str, 128, 50);
    g.fillStyle = color;
    g.fillText(str, 128, 50);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this.textCache.size > 80) {
      const first = this.textCache.keys().next().value;
      this.textCache.get(first).dispose?.();
      this.textCache.delete(first);
    }
    this.textCache.set(key, tex);
    return tex;
  }

  /** Chữ nổi bay lên rồi mờ dần (sát thương, "TRƯỢT", "+1 Táo"...). */
  text(pos, str, { color = '#ffffff', stroke = '#4d2e18', size = 1, dur = 1.1, rise = 1.6 } = {}) {
    const mat = new THREE.SpriteMaterial({ map: this.textTexture(str, color, stroke), transparent: true, depthTest: false, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(2 * size, 0.75 * size, 1);
    sp.position.set(pos.x, pos.y, pos.z);
    sp.renderOrder = 30;
    this.scene.add(sp);
    this.texts.push({ sp, mat, t: 0, dur, rise, y0: pos.y, vx: rnd(-0.35, 0.35), size });
  }

  // ---------------------------------------------------------------- hiệu ứng ghép sẵn

  /** Va chạm chung khi trúng đòn. power 0..1. */
  impact(pos, color = 0xffffff, power = 0.5) {
    this.sparks(pos, color, 12 + Math.round(power * 22), 4 + power * 6);
    this.burst(pos, { n: 1, dense: false, color: 0xffffff, speed: 0, size: 1.4 + power, size1: 0.2, life: 0.16, alpha: 0.9 }); // chớp sáng
    this.shockwave(pos, color, 0.7 + power * 1.3, 0.35);
    if (power > 0.45) this.smoke(pos, 5, 0xcfc8bd);
  }

  /** Hiệu ứng riêng cho từng loại chiêu (khai báo `fx` trong moves của mods.js). */
  moveImpact(kind, pos, color = 0xffffff, power = 0.5) {
    const P = { x: pos.x, y: pos.y, z: pos.z };
    switch (kind) {
      case 'claw':
        for (let i = 0; i < 3; i++) this.slash({ x: P.x + (i - 1) * 0.25, y: P.y + (1 - i) * 0.1, z: P.z }, color, { scale: 1.1, rot: 0.9 + i * 0.12, delay: i * 0.06 });
        this.sparks(P, 0xffffff, 18, 7);
        break;
      case 'fire':
        this.burst(P, { n: 34, color: 0xff7a2a, speed: 4.5, up: 2.2, life: 0.9, size: 0.45, size1: 0.05, gravity: -2, drag: 1.4, jitter: true });
        this.burst(P, { n: 18, color: 0xffd24a, speed: 6, up: 3, life: 0.7, size: 0.2, size1: 0.02, gravity: 4, drag: 0.8 });
        this.burst(P, { n: 1, dense: false, color: 0xffb060, speed: 0, size: 2.6, size1: 0.4, life: 0.3, alpha: 0.8 });
        this.ring(P, 0xff7a2a, 1.4);
        this.flash('#ff9a40', 0.18);
        break;
      case 'bite':
        this.slash({ x: P.x, y: P.y + 0.25, z: P.z }, 0xffffff, { scale: 0.9, rot: 0.5, dur: 0.22 });
        this.slash({ x: P.x, y: P.y - 0.15, z: P.z }, 0xffffff, { scale: 0.9, rot: 0.5 + Math.PI, dur: 0.22, delay: 0.04 });
        this.sparks(P, 0xffffff, 14, 5);
        this.burst(P, { n: 6, color, speed: 3, life: 0.5, size: 0.16, gravity: 8 });
        break;
      case 'slam':
        this.ring(P, color, 3.2);
        this.dust(P, 14, 0xcdb88c);
        this.burst({ x: P.x, y: P.y + 0.1, z: P.z }, { n: 12, color: 0x7a5a3a, speed: 5, spread: 0.6, up: 2, life: 0.8, size: 0.22, size1: 0.1, gravity: 14, drag: 0.4, alpha: 0.95 });
        this.shake(0.28 + power * 0.25, 0.4);
        break;
      case 'ghost':
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          this.particles.emit(P.x, P.y, P.z, Math.cos(a) * 3.2 - Math.sin(a) * 2.5, rnd(0.5, 2.2), Math.sin(a) * 3.2 + Math.cos(a) * 2.5, rnd(0.8, 1.3), 0.35, 0.05, mixRGB(hexRGB(color), [0.7, 0.9, 1], rnd(0, 1)), 0.85, -0.5, 1.2);
        }
        this.shockwave(P, 0xb98cff, 1.6, 0.5);
        this.flash('#9b7bff', 0.14);
        break;
      case 'tail':
        this.slash(P, color, { scale: 1.8, rot: 0.2, dur: 0.3 });
        this.dust(P, 8, 0xcdb88c);
        this.sparks(P, 0xffffff, 10, 5);
        this.shake(0.18, 0.25);
        break;
      case 'roar':
        for (let i = 0; i < 3; i++) this.shockwave(P, color, 1.6 + i * 0.7, 0.5 + i * 0.1);
        this.ring(P, color, 2.6);
        this.shake(0.3, 0.5);
        break;
      default:
        this.impact(P, color, power);
    }
  }

  /** Mod gục: khói + linh hồn bay lên. */
  faint(pos, color = 0xffffff) {
    this.smoke(pos, 14);
    this.burst({ x: pos.x, y: pos.y + 0.6, z: pos.z }, { n: 16, color, speed: 0.8, up: 2.2, life: 1.5, size: 0.28, size1: 0.04, gravity: -1.2, drag: 0.6, alpha: 0.8, radius: 0.5, height: 0.8 });
  }

  /** Chiến thắng: pháo giấy + vòng vàng. */
  victory(pos) {
    this.ring(pos, 0xffd54a, 3);
    this.pillar(pos, 0xffd54a, 10, 1.0);
    const n = Math.round(46 * this.density);
    for (let i = 0; i < n; i++) {
      const c = hexRGB([0xff6a6a, 0xffd54a, 0x6ad1ff, 0x7aff8a, 0xff8ae6][i % 5]);
      this.particles.emit(pos.x, pos.y + 1, pos.z, rnd(-4, 4), rnd(5, 9), rnd(-4, 4), rnd(1.6, 2.4), 0.17, 0.12, c, 0.95, 9, 0.5);
    }
  }

  levelUp(pos) {
    this.pillar(pos, 0x9dff7a, 13, 1.3);
    this.ring(pos, 0x9dff7a, 2.6);
    const n = Math.round(48 * this.density);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 6;
      const r = 0.9;
      this.particles.emit(pos.x + Math.cos(a) * r, pos.y + (i / n) * 0.4, pos.z + Math.sin(a) * r, -Math.sin(a) * 1.8, 2.5 + (i / n) * 2, Math.cos(a) * 1.8, 1.3, 0.2, 0.03, mixRGB([0.6, 1, 0.45], [1, 0.9, 0.4], i / n), 0.95, -0.5, 0.3);
    }
  }

  pickup(pos, color = 0xffe9a0) {
    this.burst({ x: pos.x, y: pos.y + 0.3, z: pos.z }, { n: 14, color, speed: 2.8, up: 1.5, life: 0.7, size: 0.16, gravity: -1, drag: 1.3, jitter: true });
    this.ring(pos, color, 0.9);
  }

  spawnPuff(pos, color = 0x9be28a) {
    this.burst({ x: pos.x, y: pos.y + 0.4, z: pos.z }, { n: 12, color, speed: 2.4, up: 1.2, life: 0.7, size: 0.22, gravity: -0.4, drag: 1.5, jitter: true });
  }

  teleportSwirl(pos) {
    this.pillar(pos, 0xbfa0ff, 16, 1.4);
    const n = Math.round(60 * this.density);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 8;
      this.particles.emit(pos.x + Math.cos(a) * 2.4, pos.y + (i / n) * 3, pos.z + Math.sin(a) * 2.4, -Math.cos(a) * 2.2, 3, -Math.sin(a) * 2.2, 1.1, 0.22, 0.03, mixRGB([0.7, 0.5, 1], [1, 1, 1], i / n), 0.9, -0.5, 0.6);
    }
  }

  // ---------------------------------------------------------------- cổng sao (triệu hồi)

  /** Hoạ tiết cổng: đĩa đen có ngôi sao 5 cánh phát sáng + vòng rune + viền tím. */
  makePortalTexture() {
    if (this.portalTex) return this.portalTex;
    const S = 512;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const cx = S / 2;
    const R = 200;
    // quầng sáng ngoài viền
    const halo = g.createRadialGradient?.(cx, cx, R * 0.9, cx, cx, S / 2);
    if (halo) {
      halo.addColorStop(0, 'rgba(185,140,255,0.85)');
      halo.addColorStop(1, 'rgba(185,140,255,0)');
      g.fillStyle = halo;
      g.fillRect(0, 0, S, S);
    }
    g.fillStyle = '#04000a'; // vòng tròn ĐEN
    g.beginPath();
    g.arc(cx, cx, R, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#d9b8ff';
    g.shadowColor = '#b98cff';
    g.shadowBlur = 22;
    g.lineWidth = 7;
    g.beginPath();
    g.arc(cx, cx, R - 4, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cx, R * 0.78, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 6; // ngôi sao 5 cánh (vẽ nét liền qua các đỉnh cách nhau 2)
    g.beginPath();
    for (let i = 0; i <= 5; i++) {
      const a = -Math.PI / 2 + ((i * 2) % 5) * ((Math.PI * 2) / 5);
      const x = cx + Math.cos(a) * R * 0.74;
      const y = cx + Math.sin(a) * R * 0.74;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.fillStyle = '#e9d6ff';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.beginPath();
      g.arc(cx + Math.cos(a) * R * 0.9, cx + Math.sin(a) * R * 0.9, 4, 0, Math.PI * 2);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.portalTex = tex;
    return tex;
  }

  /**
   * Mở một cổng sao trên mặt đất tại pos. Trả về { close(dur), group, state, done }.
   * opts: { radius, color, normal } - normal = pháp tuyến mặt đất để cổng nằm sát sườn dốc.
   * Cổng nở ra (xoay), hạt tím bay lên từ viền; gọi close() thì khép lại và biến mất.
   */
  portal(pos, { radius = 1.3, color = 0xb98cff, normal = null } = {}) {
    const rgb = hexRGB(color);
    const root = new THREE.Group();
    root.position.set(pos.x, pos.y + 0.07, pos.z);
    if (normal) root.quaternion.setFromUnitVectors(UP, normal);
    const spin = new THREE.Group();
    root.add(spin);
    const discMat = new THREE.MeshBasicMaterial({ map: this.makePortalTexture(), transparent: true, depthWrite: true, side: THREE.DoubleSide });
    discMat.polygonOffset = true;
    discMat.polygonOffsetFactor = -2;
    discMat.polygonOffsetUnits = -2;
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2.5, radius * 2.5).rotateX(-Math.PI / 2), discMat);
    spin.add(disc);
    const glowMat = this.fxMat(color, 0.6);
    const glow = new THREE.Mesh(new THREE.RingGeometry(radius * 0.97, radius * 1.18, 56).rotateX(-Math.PI / 2), glowMat);
    glow.position.y = 0.02;
    root.add(glow);
    root.scale.setScalar(0.01);
    this.scene.add(root);

    const h = { group: root, state: 'opening', t: 0, openDur: 0.75, closeDur: 0.8, done: false, radius, rgb, discMat, glowMat, disc, glow, spin, emit: 0 };
    h.close = (dur = 0.8) => {
      if (h.state === 'closing' || h.done) return;
      h.state = 'closing';
      h.t = 0;
      h.closeDur = dur;
    };
    this.portals.push(h);
    return h;
  }

  updatePortal(h, dt) {
    h.t += dt;
    let s = 1;
    if (h.state === 'opening') {
      const u = Math.min(1, h.t / h.openDur);
      s = easeOutBack(u);
      h.spin.rotation.y += dt * (6 - u * 4.5);
      if (u >= 1) h.state = 'open';
    } else if (h.state === 'open') {
      h.spin.rotation.y += dt * 1.4;
    } else if (h.state === 'closing') {
      const u = Math.min(1, h.t / h.closeDur);
      s = Math.max(0.001, 1 - u * u);
      h.spin.rotation.y += dt * (1.4 + u * 9);
      h.glowMat.opacity = 0.6 * (1 - u);
      if (u >= 1) {
        h.done = true;
        h.group.removeFromParent();
        h.disc.geometry.dispose();
        h.glow.geometry.dispose();
        h.discMat.dispose();
        h.glowMat.dispose();
        return;
      }
    }
    h.group.scale.setScalar(Math.max(0.01, s));
    if (h.state !== 'closing') h.glowMat.opacity = 0.45 + Math.sin(h.t * 6) * 0.15;
    // hạt tím bay lên từ viền (đổ vào trong khi đang khép)
    h.emit -= dt;
    if (h.emit <= 0) {
      h.emit = 0.035 / Math.max(0.3, this.density);
      const a = rnd(0, Math.PI * 2);
      const r = h.radius * rnd(0.55, 1.05) * Math.max(0.2, s);
      const p = h.group.position;
      const inward = h.state === 'closing' ? -1.6 : 0.4;
      this.particles.emit(p.x + Math.cos(a) * r, p.y + 0.1, p.z + Math.sin(a) * r, -Math.cos(a) * inward, rnd(1, 3), -Math.sin(a) * inward, rnd(0.6, 1.1), 0.16, 0.02, mixRGB(h.rgb, WHITE, rnd(0, 0.6)), 0.9, -0.3, 0.8);
    }
  }

  // ---------------------------------------------------------------- vòng đời

  adopt(actor) {
    this.actors.push(actor);
  }

  update(dt) {
    this.particles.update(dt);
    this.stopT = Math.max(0, this.stopT - dt);
    this.shakeT = Math.max(0, this.shakeT - dt);

    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      if (f.t < 0) continue;
      f.mesh.visible = true;
      const u = Math.min(1, f.t / f.dur);
      f.tick(u);
      if (u >= 1) {
        f.mesh.removeFromParent();
        f.mat.dispose();
        this.fx.splice(i, 1);
      }
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const x = this.texts[i];
      x.t += dt;
      const u = Math.min(1, x.t / x.dur);
      x.sp.position.y = x.y0 + x.rise * easeOut(u);
      x.sp.position.x += x.vx * dt;
      const pop = u < 0.12 ? 0.6 + (u / 0.12) * 0.6 : 1.2 - Math.min(0.2, (u - 0.12) * 0.4);
      x.sp.scale.set(2 * x.size * pop, 0.75 * x.size * pop, 1);
      x.mat.opacity = u < 0.65 ? 1 : 1 - (u - 0.65) / 0.35;
      if (u >= 1) {
        x.sp.removeFromParent();
        x.mat.dispose();
        this.texts.splice(i, 1);
      }
    }
    for (let i = this.portals.length - 1; i >= 0; i--) {
      this.updatePortal(this.portals[i], dt);
      if (this.portals[i].done) this.portals.splice(i, 1);
    }
    for (let i = this.actors.length - 1; i >= 0; i--) {
      const a = this.actors[i];
      a.update(dt);
      if (a.gone) {
        a.dispose();
        this.actors.splice(i, 1);
      }
    }
  }

  /** Dọn sạch (khi chuyển đảo). */
  clear() {
    for (const f of this.fx) {
      f.mesh.removeFromParent();
      f.mat.dispose();
    }
    this.fx = [];
    for (const x of this.texts) {
      x.sp.removeFromParent();
      x.mat.dispose();
    }
    this.texts = [];
    for (const h of this.portals) {
      h.group.removeFromParent();
      h.discMat.dispose();
      h.glowMat.dispose();
    }
    this.portals = [];
    for (const a of this.actors) a.dispose();
    this.actors = [];
    this.particles.life.fill(0);
    this.particles.count = 0;
    this.particles.geo.setDrawRange(0, 0);
  }
}