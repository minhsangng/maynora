/**
 * Nhật ký khởi động + màn hình lỗi nghiêm trọng.
 *  - boot.assets: từng file model đang chờ / đang tải / xong / lỗi (kèm dung lượng, thời gian)
 *  - boot.log: các mốc khởi động; hiện ở nút "Chi tiết" trên màn hình tải để biết game đang kẹt ở đâu
 *  - showFatal(): màn hình lỗi nằm TRÊN CÙNG mọi thứ (kể cả màn hình tải), có nút tải lại / xoá dữ liệu game
 */
export const fmtMB = (b) => `${(b / 1048576).toFixed(1)} MB`;

export const boot = {
  assets: new Map(), // key -> { url, state: 'wait'|'load'|'done'|'fail'|'timeout'|'skip', loaded, total, ms, error }
  log: [],
  listeners: new Set(),
  cancelers: new Set(), // hàm huỷ của các lượt tải đang chạy / đang xếp hàng
  skipped: false,
  startedAt: typeof performance !== 'undefined' ? performance.now() : 0,
  lastActivity: typeof performance !== 'undefined' ? performance.now() : 0,

  note(text) {
    const t = (performance.now() - this.startedAt) / 1000;
    this.log.push(`${t.toFixed(1)}s  ${text}`);
    if (this.log.length > 300) this.log.shift();
    console.log('[boot]', text);
    this.touch();
    this.emit();
  },
  touch() {
    this.lastActivity = performance.now();
  },
  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  },
  emit() {
    for (const f of this.listeners) {
      try {
        f(this);
      } catch {
        /* giao diện lỗi không được làm hỏng việc tải */
      }
    }
  },
  /** Đang tải / đang chờ: danh sách để hiển thị. */
  pending() {
    return [...this.assets.values()].filter((a) => a.state === 'wait' || a.state === 'load');
  },
  /** Bỏ qua mọi model chưa tải xong: các nơi gọi tự dùng hình tạm thay thế. */
  skipAll() {
    this.skipped = true;
    this.note('Người chơi chọn BỎ QUA các model chưa tải xong');
    for (const cancel of [...this.cancelers]) cancel();
  },
  /** Văn bản nhật ký để sao chép gửi cho người hỗ trợ. */
  dump() {
    const rows = [...this.assets.values()].map(
      (a) => `[${a.state}] ${a.url} ${a.total ? fmtMB(a.total) : a.loaded ? fmtMB(a.loaded) : ''} ${a.ms ? (a.ms / 1000).toFixed(1) + 's' : ''} ${a.error ?? ''}`,
    );
    return [`UA: ${typeof navigator !== 'undefined' ? navigator.userAgent : '?'}`, `URL: ${typeof location !== 'undefined' ? location.href : '?'}`, '--- nhật ký ---', ...this.log, '--- tài nguyên ---', ...rows].join('\n');
  },
};

/** Xoá dữ liệu game lưu trong trình duyệt (bản lưu, phiên đăng nhập, cài đặt) rồi tải lại trang. */
export function resetAllData(storage, prefixes = ['dao-mod-', 'infinite-terrain-']) {
  try {
    for (const k of storage.keys()) if (prefixes.some((p) => k.startsWith(p))) storage.removeItem(k);
  } catch {
    /* bỏ qua */
  }
  location.reload();
}

/** Màn hình lỗi nghiêm trọng, đè lên tất cả. */
export function showFatal(err, storage = null) {
  console.error('[fatal]', err);
  boot.note(`LỖI: ${err?.message ?? err}`);
  if (typeof document === 'undefined' || document.getElementById('dm-fatal')) return;
  const wrap = document.createElement('div');
  wrap.id = 'dm-fatal';
  wrap.style.cssText =
    'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:#3a2412;color:#fff3d6;font:600 15px/1.5 system-ui,sans-serif;padding:20px;overflow:auto';
  const box = document.createElement('div');
  box.style.cssText = 'max-width:720px;width:100%';
  const h = document.createElement('div');
  h.textContent = 'Không khởi động được game';
  h.style.cssText = 'font-size:26px;font-weight:800;margin-bottom:6px';
  const m = document.createElement('div');
  m.textContent = String(err?.message ?? err);
  m.style.cssText = 'margin-bottom:10px;color:#ffd56a';
  const pre = document.createElement('pre');
  pre.textContent = boot.dump();
  pre.style.cssText = 'max-height:42vh;overflow:auto;background:rgba(0,0,0,.35);padding:10px;border-radius:8px;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap;user-select:text';
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-top:12px';
  const btn = (label, fn, color) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = fn;
    b.style.cssText = `padding:8px 16px;border:3px solid #4d2e18;border-radius:10px;background:${color};color:#3a2412;font:800 14px system-ui;cursor:pointer`;
    row.appendChild(b);
  };
  btn('TẢI LẠI', () => location.reload(), '#ffd56a');
  if (storage) btn('XOÁ DỮ LIỆU GAME & TẢI LẠI', () => resetAllData(storage), '#e2736c');
  btn('SAO CHÉP NHẬT KÝ', () => navigator.clipboard?.writeText(boot.dump()), '#f7ebd0');
  box.append(h, m, pre, row);
  wrap.appendChild(box);
  document.body.appendChild(wrap);
}