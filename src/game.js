// Hàm serverless (Vercel) lưu tài khoản + dữ liệu người chơi vào Neon. TỰ CHỨA: không import tương đối từ file khác,
// vì Vercel không đảm bảo đóng gói được file dùng chung trong thư mục api/.
//
// Biến môi trường (đặt trong Vercel, KHÔNG đưa vào mã client):
//   DATABASE_URL  chuỗi kết nối của Neon, dạng postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require
//
// Giao thức: mọi yêu cầu là POST JSON tới /api/game, có trường "action":
//   ping                                        -> { ok, db }
//   register { name, email, password, device }  -> { ok, token, pid, name }   tạo tài khoản + đăng nhập luôn
//   login    { name, password, device }         -> { ok, token, pid, name }   "name" nhận cả tên hoặc email
//   session  { token }                          -> { ok, pid, name }          kiểm tra phiên còn dùng được không
//   logout   { token }                          -> { ok }
//   load     { token }                          -> { ok, data|null, version }
//   save     { token, base, data, events }      -> { ok, version } | 409 { ok:false, error:'conflict', version, data }
// Mật khẩu: scrypt (có muối riêng từng người). Phiên: token ngẫu nhiên 256 bit, trong DB chỉ lưu bản băm SHA-256.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';

const SESSION_DAYS = 180; // đăng nhập 1 lần dùng được chừng này ngày trên cùng thiết bị
const MAX_FAILS = 5; // sai mật khẩu chừng này lần liên tiếp thì khoá tài khoản tạm thời
const LOCK_MINUTES = 15;
const MAX_DATA_CHARS = 120_000; // giới hạn kích thước 1 bản lưu
const MAX_EVENTS = 50; // số sự kiện tối đa mỗi lần lưu
const MAX_EVENT_CHARS = 1_000;
const NAME_RE = /^[\p{L}\p{N}_-]{3,20}$/u; // chữ (kể cả tiếng Việt), số, gạch dưới, gạch nối; 3-20 ký tự
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const TOKEN_RE = /^[0-9a-f]{64}$/i;
const TYPE_RE = /^[a-z_]{1,32}$/;

class ApiError extends Error {
  constructor(status, code, extra = null) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function parseBody(raw) {
  if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw)) return raw;
  try {
    return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? ''));
  } catch {
    throw new ApiError(400, 'bad_json');
  }
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const scryptAsync = (pw, salt) =>
  new Promise((resolve, reject) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? reject(e) : resolve(k))));

async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw, salt);
  return `s1$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(pw, stored) {
  const [v, saltHex, hashHex] = String(stored).split('$');
  if (v !== 's1' || !saltHex || !hashHex) return false;
  const key = await scryptAsync(pw, Buffer.from(saltHex, 'hex'));
  const a = Buffer.from(hashHex, 'hex');
  return a.length === key.length && timingSafeEqual(a, key);
}

let dummy = null; // bản băm giả: so sánh cả khi tên không tồn tại, để không lộ "tên này có tài khoản hay không" qua thời gian phản hồi
const dummyHash = () => (dummy ??= hashPassword('khong-co-nguoi-dung-nay'));

/** Làm sạch danh sách sự kiện từ client (không tin dữ liệu gửi lên). */
function cleanEvents(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const e of list.slice(0, MAX_EVENTS)) {
    if (!e || typeof e.type !== 'string' || !TYPE_RE.test(e.type)) continue;
    const payload = e.payload && typeof e.payload === 'object' ? e.payload : {};
    const json = JSON.stringify(payload);
    if (json.length > MAX_EVENT_CHARS) continue;
    out.push({ type: e.type, json });
  }
  return out;
}

/**
 * createHandler({ getSql, env, now }): tách riêng để kiểm thử được bằng "sql giả".
 * getSql() trả về hàm sql dạng tagged template của @neondatabase/serverless.
 */
export function createHandler({ getSql, env = process.env, now = () => Date.now() }) {
  const deviceOf = (d) => (typeof d === 'string' ? d.replace(/[\u0000-\u001f]/g, '').slice(0, 60) : null);

  async function createSession(sql, pid, device) {
    const token = randomBytes(32).toString('hex'); // chỉ trả về MỘT LẦN cho client; trong DB chỉ có bản băm
    const exp = new Date(now() + SESSION_DAYS * 86_400_000).toISOString();
    await sql`insert into sessions (token_hash, player_id, expires_at, device) values (${sha256(token)}, ${pid}, ${exp}::timestamptz, ${deviceOf(device)})`;
    return token;
  }

  async function authenticate(sql, token) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new ApiError(401, 'unauthorized');
    const rows = await sql`
      select s.player_id as pid, p.name as name
      from sessions s join players p on p.id = s.player_id
      where s.token_hash = ${sha256(token)} and s.expires_at > now()`;
    if (rows.length === 0) throw new ApiError(401, 'unauthorized');
    return rows[0];
  }

  async function register(sql, b) {
    const name = String(b.name ?? '').trim();
    const email = String(b.email ?? '').trim();
    const password = String(b.password ?? '');
    if (!NAME_RE.test(name)) throw new ApiError(400, 'bad_name');
    if (email.length > 254 || !EMAIL_RE.test(email)) throw new ApiError(400, 'bad_email');
    if (password.length < 8 || password.length > 128 || password.toLowerCase() === name.toLowerCase()) throw new ApiError(400, 'bad_password');
    const nameLower = name.toLowerCase();
    const emailLower = email.toLowerCase();

    const dup = await sql`select name_lower from players where name_lower = ${nameLower} or email_lower = ${emailLower}`;
    if (dup.some((r) => r.name_lower === nameLower)) throw new ApiError(409, 'name_taken');
    if (dup.length > 0) throw new ApiError(409, 'email_taken');

    const pid = randomUUID();
    const passHash = await hashPassword(password);
    try {
      await sql`insert into players (id, name, name_lower, email, email_lower, pass_hash, last_login)
                values (${pid}, ${name}, ${nameLower}, ${email}, ${emailLower}, ${passHash}, now())`;
    } catch (err) {
      if (err?.code === '23505') throw new ApiError(409, String(err.constraint ?? '').includes('email') ? 'email_taken' : 'name_taken'); // 2 người đăng ký trùng cùng lúc
      throw err;
    }
    return { ok: true, token: await createSession(sql, pid, b.device), pid, name };
  }

  async function login(sql, b) {
    const ident = String(b.name ?? '').trim().toLowerCase();
    const password = String(b.password ?? '');
    if (!ident || ident.length > 254 || !password || password.length > 128) throw new ApiError(400, 'bad_credentials');
    const rows = await sql`select id, name, pass_hash, failed_count, locked_until from players where name_lower = ${ident} or email_lower = ${ident} limit 1`;
    const p = rows[0];
    if (!p) {
      await verifyPassword(password, await dummyHash());
      throw new ApiError(401, 'invalid_credentials');
    }
    const lockedUntil = p.locked_until ? new Date(p.locked_until).getTime() : 0;
    if (lockedUntil > now()) throw new ApiError(429, 'locked', { retryAfter: Math.ceil((lockedUntil - now()) / 1000) });

    if (!(await verifyPassword(password, p.pass_hash))) {
      const fails = (lockedUntil ? 0 : p.failed_count) + 1; // khoá đã hết hạn thì đếm lại từ đầu
      const lock = fails >= MAX_FAILS ? new Date(now() + LOCK_MINUTES * 60_000).toISOString() : null;
      await sql`update players set failed_count = ${fails}, locked_until = ${lock}::timestamptz where id = ${p.id}`;
      if (lock) throw new ApiError(429, 'locked', { retryAfter: LOCK_MINUTES * 60 });
      throw new ApiError(401, 'invalid_credentials');
    }
    await sql`update players set failed_count = 0, locked_until = null, last_login = now() where id = ${p.id}`;
    await sql`delete from sessions where player_id = ${p.id} and expires_at < now()`; // dọn phiên hết hạn
    return { ok: true, token: await createSession(sql, p.id, b.device), pid: p.id, name: p.name };
  }

  return async function handler(req, res) {
    try {
      if (req.method !== 'POST') throw new ApiError(405, 'method_not_allowed');
      const body = parseBody(req.body);

      if (body.action === 'ping') return send(res, 200, { ok: true, db: Boolean(env.DATABASE_URL) });
      if (!env.DATABASE_URL) throw new ApiError(503, 'db_not_configured');
      const sql = getSql();

      if (body.action === 'register') return send(res, 200, await register(sql, body));
      if (body.action === 'login') return send(res, 200, await login(sql, body));

      if (body.action === 'session') {
        const { pid, name } = await authenticate(sql, body.token);
        return send(res, 200, { ok: true, pid, name });
      }

      if (body.action === 'logout') {
        if (typeof body.token === 'string' && TOKEN_RE.test(body.token)) await sql`delete from sessions where token_hash = ${sha256(body.token)}`;
        return send(res, 200, { ok: true });
      }

      if (body.action === 'load') {
        const { pid } = await authenticate(sql, body.token);
        const rows = await sql`select data, version, updated_at from saves where player_id = ${pid}`;
        if (rows.length === 0) return send(res, 200, { ok: true, data: null, version: 0 });
        return send(res, 200, { ok: true, data: rows[0].data, version: rows[0].version, updatedAt: rows[0].updated_at });
      }

      if (body.action === 'save') {
        const { pid } = await authenticate(sql, body.token);
        if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) throw new ApiError(400, 'bad_data');
        const json = JSON.stringify(body.data);
        if (json.length > MAX_DATA_CHARS) throw new ApiError(413, 'too_large');
        const base = Number.isInteger(body.base) && body.base >= 0 ? body.base : 0;

        // Ghi có điều kiện: chỉ cập nhật khi phiên bản trên máy chủ đúng bằng phiên bản client dựa vào.
        const rows = await sql`
          insert into saves (player_id, data, version)
          values (${pid}, ${json}::jsonb, 1)
          on conflict (player_id) do update
            set data = excluded.data, version = saves.version + 1, updated_at = now()
            where saves.version = ${base}
          returning version`;
        if (rows.length === 0) {
          const cur = await sql`select data, version from saves where player_id = ${pid}`;
          return send(res, 409, { ok: false, error: 'conflict', version: cur[0]?.version ?? 0, data: cur[0]?.data ?? null });
        }

        // Nhật ký sự kiện: lỗi ở đây không làm hỏng việc lưu; báo eventsOk=false để client gửi lại lần sau.
        let eventsOk = true;
        const events = cleanEvents(body.events);
        if (events.length > 0) {
          try {
            await sql.transaction(
              events.map((e) => sql`insert into events (player_id, type, payload) values (${pid}, ${e.type}, ${e.json}::jsonb)`),
            );
          } catch (err) {
            console.error('[api/game] ghi sự kiện lỗi:', err?.message);
            eventsOk = false;
          }
        }
        return send(res, 200, { ok: true, version: rows[0].version, eventsOk });
      }

      throw new ApiError(400, 'unknown_action');
    } catch (err) {
      if (err instanceof ApiError) return send(res, err.status, { ok: false, error: err.code, ...(err.extra ?? {}) });
      console.error('[api/game]', err); // không trả chi tiết lỗi về client
      return send(res, 500, { ok: false, error: 'server_error' });
    }
  };
}

let cachedHandler = null;

// Hàm Vercel gọi. Tạo handler thật 1 lần cho mỗi lần "khởi động nguội" (kết nối Neon được dùng lại).
export default async function handler(req, res) {
  if (!cachedHandler) {
    let sql = null;
    if (process.env.DATABASE_URL) {
      const { neon } = await import('@neondatabase/serverless'); // chỉ nạp khi có DATABASE_URL (ping không cần)
      sql = neon(process.env.DATABASE_URL);
    }
    cachedHandler = createHandler({ getSql: () => sql });
  }
  return cachedHandler(req, res);
}