const SESSION_KEY = 'dao-mod-session-v1';

export class CloudError extends Error {
  constructor(message, status = 0, code = null, extra = null) {
    super(message);
    this.status = status; // 0 = lỗi mạng / không tới được máy chủ
    this.code = code; // mã lỗi của máy chủ (name_taken, invalid_credentials...)
    this.extra = extra;
  }
}

const ERROR_TEXT = {
  name_taken: 'Tên này đã có người dùng.',
  email_taken: 'Gmail này đã được đăng ký.',
  bad_name: 'Tên gồm 3–20 ký tự: chữ, số, _ hoặc - (không có dấu cách).',
  bad_email: 'Gmail không hợp lệ.',
  bad_password: 'Mật khẩu 8–128 ký tự và không được trùng với tên.',
  bad_credentials: 'Hãy nhập tên (hoặc Gmail) và mật khẩu.',
  invalid_credentials: 'Sai tên hoặc mật khẩu.',
  unauthorized: 'Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.',
  db_not_configured: 'Máy chủ chưa cấu hình cơ sở dữ liệu.',
  too_large: 'Dữ liệu quá lớn.',
  server_error: 'Máy chủ gặp lỗi, thử lại sau.',
};

/** Câu báo lỗi tiếng Việt cho người chơi. */
export function describeError(err) {
  if (err?.code === 'locked') return `Sai quá nhiều lần. Thử lại sau ${Math.max(1, Math.ceil((err.extra?.retryAfter ?? 900) / 60))} phút.`;
  if (err?.code && ERROR_TEXT[err.code]) return ERROR_TEXT[err.code];
  if (err?.status === 0) return 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.';
  return err?.message ?? 'Có lỗi xảy ra.';
}

function deviceLabel() {
  try {
    const ua = navigator.userAgent ?? '';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Trình duyệt';
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    return `${browser}${os ? ' / ' + os : ''}`;
  } catch {
    return 'Trình duyệt';
  }
}

/**
 * Client gọi máy chủ tài khoản + lưu trữ (api/game.js, chạy serverless và nói chuyện với Neon). Trình duyệt KHÔNG
 * nối thẳng vào Postgres được: chuỗi kết nối phải nằm trong biến môi trường của máy chủ.
 * Đăng nhập bằng tên + mật khẩu; máy chủ trả về 1 token phiên, cất trong storage của THIẾT BỊ NÀY nên lần sau mở lại web
 * vẫn dùng tiếp tài khoản đó. Mật khẩu không bao giờ được lưu ở máy.
 */
export class CloudClient {
  constructor({ endpoint = '/api/game', timeoutMs = 10000, storage, fetchFn = null } = {}) {
    this.endpoint = endpoint;
    this.timeoutMs = timeoutMs;
    this.storage = storage;
    this.fetchFn = fetchFn;
  }

  /** { token, pid, name } hoặc null nếu thiết bị này chưa đăng nhập. */
  get session() {
    try {
      const s = JSON.parse(this.storage.getItem(SESSION_KEY));
      return s?.token && s?.pid ? s : null;
    } catch {
      return null;
    }
  }

  isLoggedIn() {
    return this.session !== null;
  }

  setSession(s) {
    this.storage.setItem(SESSION_KEY, JSON.stringify({ token: s.token, pid: s.pid, name: s.name }));
  }

  clearSession() {
    try {
      this.storage.removeItem(SESSION_KEY);
    } catch {
      /* bỏ qua */
    }
  }

  async call(body) {
    const doFetch = this.fetchFn ?? globalThis.fetch;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl?.abort(), this.timeoutMs);
    try {
      const res = await doFetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl?.signal,
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        /* không phải JSON (ví dụ trang HTML do máy chủ không có /api) */
      }
      if (res.status === 409 && json?.error === 'conflict') return { ...json, conflict: true };
      if (!res.ok || !json?.ok) throw new CloudError(json?.error ?? `HTTP ${res.status}`, res.status, json?.error ?? null, json);
      return json;
    } catch (err) {
      if (err instanceof CloudError) throw err;
      throw new CloudError(err?.name === 'AbortError' ? 'hết thời gian chờ' : 'không kết nối được máy chủ', 0);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Máy chủ có chạy không và đã cấu hình cơ sở dữ liệu chưa. */
  ping() {
    return this.call({ action: 'ping' });
  }

  async register({ name, email, password }) {
    const r = await this.call({ action: 'register', name, email, password, device: deviceLabel() });
    this.setSession(r);
    return r;
  }

  /** `name` nhận cả tên lẫn Gmail. */
  async login({ name, password }) {
    const r = await this.call({ action: 'login', name, password, device: deviceLabel() });
    this.setSession(r);
    return r;
  }

  /**
   * Kiểm tra phiên đã lưu còn dùng được không. Trả về session; phiên hết hạn (401) thì xoá và ném lỗi;
   * lỗi mạng thì ném lỗi status 0 (nơi gọi quyết định giữ nguyên phiên).
   */
  async restore() {
    const s = this.session;
    if (!s) return null;
    try {
      const r = await this.call({ action: 'session', token: s.token });
      if (r.name !== s.name) this.setSession({ ...s, name: r.name });
      return this.session;
    } catch (err) {
      if (err.status === 401) this.clearSession();
      throw err;
    }
  }

  async logout() {
    const s = this.session;
    this.clearSession();
    if (!s) return;
    try {
      await this.call({ action: 'logout', token: s.token });
    } catch {
      /* mất mạng cũng không sao: phiên đã bị xoá ở máy này */
    }
  }

  /** => { data: bản lưu | null, version } */
  load() {
    const s = this.session;
    if (!s) throw new CloudError('chưa đăng nhập', 401, 'unauthorized');
    return this.call({ action: 'load', token: s.token });
  }

  /** base = phiên bản bản lưu mà client đang dựa trên. Trả { version } hoặc { conflict: true, version, data } */
  save({ data, base, events = [] }) {
    const s = this.session;
    if (!s) throw new CloudError('chưa đăng nhập', 401, 'unauthorized');
    return this.call({ action: 'save', token: s.token, base, data, events });
  }

  /** Gửi bản lưu lúc đóng tab (sendBeacon không chờ phản hồi, không đọc được kết quả). */
  beacon({ data, base, events = [] }) {
    const s = this.session;
    if (!s || typeof navigator === 'undefined' || !navigator.sendBeacon) return false;
    const blob = new Blob([JSON.stringify({ action: 'save', token: s.token, base, data, events })], { type: 'application/json' });
    return navigator.sendBeacon(this.endpoint, blob);
  }
}