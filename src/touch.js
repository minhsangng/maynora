/**
 * Điều khiển cảm ứng cho điện thoại / máy tính bảng.
 *  - Cần gạt ảo (nửa trái màn hình): chạm ở đâu cần gạt hiện ở đó. Đi theo hướng nhìn, mọi hướng 360°.
 *  - Vuốt nửa phải màn hình: xoay camera. Chụm 2 ngón: zoom camera (góc nhìn thứ 3).
 *  - Nút: NHẢY (giữ), CHẠY (bật/tắt), ĂN [E], THÁCH ĐẤU [J], ĐỔI GÓC NHÌN [V], RÚT LUI [F] (khi đang đánh).
 *  - Hành trang / Nhiệm vụ / Tạm dừng dùng lại các nút có sẵn ở thanh trên cùng.
 *  - Luôn chơi ngang: Android khóa ngang (xoay trái/phải đều được, theo cảm biến) sau chạm đầu tiên; iPhone không khóa được
 *    nên hiện màn chắn "Xoay ngang" khi để dọc (có nút bỏ qua cho người đang khóa xoay màn hình).
 * Các nút gửi sự kiện bàn phím giả lên window nên mọi logic hiện có (main.js, player.js, menus) chạy y như bàn phím.
 * Chỉ bật khi thiết bị là cảm ứng chính (pointer: coarse). Thử trên máy tính: thêm ?touch=1 vào URL.
 */
import './css/touch.css';
import './css/responsive.css';

const forced = new URLSearchParams(location.search).get('touch');
const isTouch = forced === '1' || (forced !== '0' && !!window.matchMedia?.('(pointer: coarse)').matches);
if (isTouch) boot();

function boot() {
  const LOOK_SENS = 0.0045;
  const MAX_PITCH = Math.PI / 2 - 0.05;
  const STICK_R = 56;
  const DEADZONE = 0.16;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const game = () => window.game;

  document.body.classList.add('touch');

  Element.prototype.requestPointerLock = function () {
    return Promise.resolve();
  };

  const h = (tag, cls, html) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (html) e.innerHTML = html;
    return e;
  };
  const root = h('div', 'tc-root hidden');
  document.body.appendChild(root);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault()); // iOS: không zoom cả trang bằng 2 ngón

  const on = (type, fn) => window.addEventListener(type, fn);

  const fire = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
  const tapKey = (code) => {
    fire('keydown', code);
    fire('keyup', code);
  };

  const left = h('div', 'tc-zone tc-left');
  const right = h('div', 'tc-zone tc-right');
  const hint = h('div', 'tc-hint');
  const base = h('div', 'tc-base', '<div class="tc-knob"></div>');
  const knob = base.firstChild;
  root.append(left, right, hint, base);

  const setAxis = (x, y) => {
    const p = game()?.player;
    if (p) {
      p.moveAxis ??= { x: 0, y: 0 };
      p.moveAxis.x = x;
      p.moveAxis.y = y;
    }
  };
  let movePid = null;
  let ox = 0;
  let oy = 0;
  left.addEventListener('pointerdown', (e) => {
    if (movePid !== null) return;
    e.preventDefault();
    movePid = e.pointerId;
    ox = e.clientX;
    oy = e.clientY;
    base.style.left = `${ox}px`;
    base.style.top = `${oy}px`;
    knob.style.transform = 'translate(0, 0)';
    base.classList.add('on');
    root.classList.add('tc-stick');
  });
  on('pointermove', (e) => {
    if (e.pointerId !== movePid) return;
    let dx = e.clientX - ox;
    let dy = e.clientY - oy;
    const d = Math.hypot(dx, dy);
    if (d > STICK_R) {
      dx *= STICK_R / d;
      dy *= STICK_R / d;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    if (Math.hypot(dx, dy) / STICK_R < DEADZONE) setAxis(0, 0);
    else setAxis(dx / STICK_R, -dy / STICK_R);
  });
  const endMove = (e) => {
    if (e.pointerId !== movePid) return;
    movePid = null;
    base.classList.remove('on');
    root.classList.remove('tc-stick');
    setAxis(0, 0);
  };
  on('pointerup', endMove);
  on('pointercancel', endMove);

  const looks = new Map();
  let pinch = 0;
  const pinchDist = () => {
    const [a, b] = [...looks.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  right.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (looks.size === 2) pinch = pinchDist();
  });
  on('pointermove', (e) => {
    const p = looks.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    const pl = game()?.player;
    if (!pl || pl.locked) return;
    if (looks.size >= 2) {
      const d = pinchDist();
      if (pinch) pl.armLength = clamp(pl.armLength - (d - pinch) * 0.02, 2, 15); // giang tay ra = zoom vào
      pinch = d;
      return;
    }
    pl.yaw -= dx * LOOK_SENS * pl.sensitivity;
    pl.pitch = clamp(pl.pitch - dy * LOOK_SENS * pl.sensitivity, -MAX_PITCH, MAX_PITCH);
  });
  const endLook = (e) => {
    looks.delete(e.pointerId);
    pinch = 0;
  };
  on('pointerup', endLook);
  on('pointercancel', endLook);

  // --- nút bấm ----------------------------------------------------------------
  const btn = (cls, html) => {
    const b = h('button', `tc-btn ${cls}`, html);
    b.type = 'button';
    root.appendChild(b);
    return b;
  };
  const pressed = new Map(); // pointerId -> { b, onUp }
  const press = (b, onDown, onUp) => {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      b.classList.add('down');
      pressed.set(e.pointerId, { b, onUp });
      try {
        onDown?.();
      } catch (err) {
        console.error('[touch] nút lỗi:', err); // một nút lỗi không được làm hỏng các nút khác
      }
    });
  };
  const release = (e) => {
    const p = pressed.get(e.pointerId);
    if (!p) return;
    pressed.delete(e.pointerId);
    p.b.classList.remove('down');
    try {
      p.onUp?.();
    } catch (err) {
      console.error('[touch] nút lỗi:', err);
    }
  };
  on('pointerup', release);
  on('pointercancel', release);

  const jump = btn('tc-jump', '<b>⬆</b>NHẢY');
  const run = btn('tc-run', '<b>»</b>CHẠY');
  const eat = btn('tc-eat', '<b>🍖</b>ĂN');
  const fight = btn('tc-fight', '<b>⚔</b>ĐẤU');
  const view = btn('tc-view', '<b>👁</b>');
  const retreat = btn('tc-retreat', 'RÚT LUI');

  press(jump, () => fire('keydown', 'Space'), () => fire('keyup', 'Space'));
  let running = false;
  press(run, () => {
    running = !running;
    run.classList.toggle('on', running);
    fire(running ? 'keydown' : 'keyup', 'ShiftLeft'); // chạy tốn thể lực: bật/tắt, không cần giữ
  });
  press(eat, () => tapKey('KeyE'));
  press(fight, () => tapKey('KeyJ'));
  press(view, () => tapKey('KeyV'));
  press(retreat, () => tapKey('KeyF'));

  // --- thanh nhiệm vụ: mặc định thu gọn; chạm tiêu đề hoặc nút "Nhiệm vụ" để mở / đóng ---
  const TRACK_KEY = 'tc-tracker-open';
  let trackerOpen = false;
  try {
    trackerOpen = localStorage.getItem(TRACK_KEY) === '1';
  } catch {
    /* không đọc được localStorage: dùng mặc định */
  }
  const applyTracker = () => document.getElementById('m-tracker')?.classList.toggle('tc-min', !trackerOpen);
  document.addEventListener(
    'click',
    (e) => {
      if (!e.target.closest?.('#m-tracker .th, #m-hotbar [data-a="quests"]')) return;
      e.stopPropagation(); // chặn kiểu "chi tiết" cũ (quá to với màn hình điện thoại)
      trackerOpen = !trackerOpen;
      try {
        localStorage.setItem(TRACK_KEY, trackerOpen ? '1' : '0');
      } catch {
        /* bỏ qua */
      }
      applyTracker();
    },
    true,
  );

  // --- bảng HƯỚNG DẪN: thay các dòng "phím" bằng thao tác cảm ứng --------------------
  const TOUCH_HELP = [
    ['Cần gạt trái', 'Di chuyển (chạm ở nửa trái màn hình)'],
    ['Vuốt phải', 'Nhìn xung quanh · chụm 2 ngón để zoom'],
    ['NHẢY', 'Nhảy (giữ để nhảy tiếp)'],
    ['CHẠY', 'Bật / tắt chạy (tốn thể lực, đói nhanh hơn)'],
    ['ĂN', 'Ăn nhanh món phù hợp nhất'],
    ['ĐẤU', 'Thách đấu mod hoang dã đang ở gần'],
    ['👁', 'Đổi góc nhìn thứ nhất / thứ ba'],
    ['RÚT LUI', 'Rút lui khi đang đấu'],
    ['Thanh trên', 'Hành trang · Nhiệm vụ · Tạm dừng'],
  ];
  const fixHelp = () => {
    for (const keys of document.querySelectorAll('.pk-keys:not(.tc-help)')) {
      keys.classList.add('tc-help');
      keys.innerHTML = TOUCH_HELP.map(([k, d]) => `<span><i>${k}</i></span><span>${d}</span>`).join('');
    }
  };
  new MutationObserver(fixHelp).observe(document.body, { childList: true, subtree: true });

  // --- giữ màn hình sáng khi chơi ---------------------------------------------
  let wake = null;
  const keepAwake = async () => {
    try {
      wake = await navigator.wakeLock?.request('screen');
    } catch {
      /* trình duyệt không hỗ trợ / bị từ chối: bỏ qua */
    }
  };
  root.addEventListener('pointerdown', () => {
    if (!wake || wake.released) keepAwake();
  });

  // --- hiện / ẩn theo trạng thái game ----------------------------------------
  const releaseAll = () => {
    setAxis(0, 0);
    movePid = null;
    base.classList.remove('on');
    root.classList.remove('tc-stick');
    looks.clear();
    pinch = 0;
    if (running) {
      running = false;
      run.classList.remove('on');
      fire('keyup', 'ShiftLeft');
    }
    for (const p of pressed.values()) p.b.classList.remove('down');
    pressed.clear();
    fire('keyup', 'Space');
  };
  let wasLive = false;
  setInterval(() => {
    const g = game();
    const playing = !!g && g.status === 'playing' && !g.menus?.active && !g.screens?.active;
    const battle = playing && !!g.battle?.active;
    if (document.pointerLockElement) document.exitPointerLock?.(); // đang bị khóa từ trước thì nhả ra
    root.classList.toggle('hidden', !playing);
    applyTracker();
    root.classList.toggle('battle', battle);
    document.body.classList.toggle('tc-battle', battle);
    const live = playing && !battle;
    if (wasLive && !live) releaseAll(); // vào menu / trận đấu: nhả hết phím đang giữ
    wasLive = live;
  }, 100);
  window.addEventListener('blur', releaseAll);

  // --- luôn chơi ngang ----------------------------------------------------------
  // Android (Chrome...): vào toàn màn hình rồi screen.orientation.lock('landscape') = ngang theo cảm biến,
  // xoay trái hay phải đều được, máy tự lật theo tay người chơi (như Liên Quân). Phải gọi trong lúc người dùng chạm.
  // iPhone: Safari không cho khóa hướng và không có toàn màn hình -> dùng màn chắn nhắc xoay (bên dưới).
  const docEl = document.documentElement;
  const requestFs = docEl.requestFullscreen?.bind(docEl) ?? docEl.webkitRequestFullscreen?.bind(docEl);
  const inFullscreen = () => !!(document.fullscreenElement ?? document.webkitFullscreenElement);
  let lastLockTry = -Infinity;
  const lockLandscape = async () => {
    const now = Date.now();
    if (now - lastLockTry < 15000) return; // không nài nỉ liên tục nếu người chơi vừa thoát toàn màn hình
    lastLockTry = now;
    try {
      if (!inFullscreen() && requestFs) await requestFs({ navigationUI: 'hide' });
    } catch {
      /* bị từ chối: bỏ qua */
    }
    try {
      await screen.orientation?.lock?.('landscape');
    } catch {
      /* trình duyệt không cho khóa (iPhone, hoặc chưa toàn màn hình): bỏ qua */
    }
  };
  // pointerup (không phải pointerdown) mới được tính là "người dùng đã thao tác" với cảm ứng
  window.addEventListener('pointerup', () => {
    if (!inFullscreen() || !screen.orientation?.type?.startsWith('landscape')) lockLandscape();
  });
  screen.orientation?.addEventListener?.('change', () => {
    setTimeout(() => window.dispatchEvent(new Event('resize')), 250); // chắc chắn khung 3D đổi kích thước theo hướng mới
  });

  // màn chắn khi để dọc (nhất là iPhone). Tự tạm dừng để không bị đói/đánh nhau trong lúc chờ xoay.
  const portraitMQ = window.matchMedia('(orientation: portrait)');
  const shield = h(
    'div',
    'tc-portrait',
    '<div class="tc-phone"></div><b>Xoay ngang điện thoại để chơi</b>' +
      '<span>Xoay trái hay phải đều được. Nếu máy không tự xoay, hãy tắt "Khóa xoay màn hình" trong trung tâm điều khiển.</span>' +
      '<button type="button">Vẫn chơi ở chế độ dọc</button>',
  );
  document.body.appendChild(shield);
  let allowPortrait = false;
  shield.querySelector('button').addEventListener('click', () => {
    allowPortrait = true;
    syncOrientation();
  });
  function syncOrientation() {
    const show = portraitMQ.matches && !allowPortrait;
    const wasShown = shield.classList.contains('show');
    shield.classList.toggle('show', show);
    if (show && !wasShown) {
      releaseAll();
      const g = game();
      if (g?.status === 'playing') g.pause(); // quay lại ngang sẽ thấy màn Tạm dừng, bấm TIẾP TỤC
    }
  }
  portraitMQ.addEventListener?.('change', syncOrientation);
  syncOrientation();
}