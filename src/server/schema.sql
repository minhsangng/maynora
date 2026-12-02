-- Chạy file này 1 lần trong Neon: SQL Editor -> dán -> Run.
--
-- NẾU BẠN ĐÃ CHẠY BẢN SCHEMA CŨ (tài khoản ẩn danh) và muốn bỏ hết dữ liệu thử nghiệm đó, hãy BỎ DẤU "--" ở dòng dưới
-- rồi chạy. Lệnh này XOÁ SẠCH các bảng cũ (tất cả tài khoản, bản lưu, sự kiện):
-- drop table if exists events, saves, sessions, players cascade;

-- Tài khoản người chơi. Mật khẩu chỉ lưu dạng băm scrypt (không bao giờ lưu mật khẩu thật).
create table if not exists players (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,                  -- tên hiển thị (giữ nguyên hoa/thường người dùng nhập)
  name_lower    text not null,                  -- bản chữ thường để kiểm tra trùng tên
  email         text not null,
  email_lower   text not null,
  pass_hash     text not null,                  -- s1$<muối>$<băm scrypt>
  failed_count  integer not null default 0,     -- số lần sai mật khẩu liên tiếp
  locked_until  timestamptz,                    -- bị khoá tạm thời đến lúc này (nếu sai quá nhiều lần)
  created_at    timestamptz not null default now(),
  last_login    timestamptz
);
create unique index if not exists players_name_lower_idx  on players (name_lower);
create unique index if not exists players_email_lower_idx on players (email_lower);

-- Phiên đăng nhập trên từng thiết bị. Chỉ lưu bản băm của token (token thật nằm trong trình duyệt của người chơi).
create table if not exists sessions (
  token_hash  text primary key,
  player_id   uuid not null references players(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  device      text
);
create index if not exists sessions_player_idx on sessions (player_id);

-- Bản lưu hiện tại của mỗi người chơi (1 dòng / người). version tăng mỗi lần lưu, dùng để phát hiện xung đột.
create table if not exists saves (
  player_id   uuid primary key references players(id) on delete cascade,
  data        jsonb not null,
  version     integer not null default 1,
  updated_at  timestamptz not null default now()
);

-- Nhật ký sự kiện (chỉ thêm, không sửa): hoàn thành nhiệm vụ, trận đấu, nhận mod, đổi đảo...
create table if not exists events (
  id          bigserial primary key,
  player_id   uuid not null references players(id) on delete cascade,
  type        text not null,
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists events_player_time_idx on events (player_id, created_at desc);

-- Ví dụ truy vấn: các trận thắng gần đây của 1 người chơi
--   select created_at, payload from events where player_id = '...' and type = 'battle' and payload->>'result' = 'win' order by id desc limit 20;
-- Dọn dẹp: phiên hết hạn và sự kiện cũ hơn 90 ngày
--   delete from sessions where expires_at < now();
--   delete from events where created_at < now() - interval '90 days';