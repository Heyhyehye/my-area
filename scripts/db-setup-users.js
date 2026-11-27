// 닉네임+PIN 로그인에 쓰는 표 3개를 만든다 (이미 있으면 그대로 둔다).
// 쓰는 법: node scripts/db-setup-users.js
//
// - app_users     : 닉네임, PIN을 scrypt로 바꾼 값(원래 PIN은 저장하지 않음), 틀린 횟수·잠금 시각
// - app_sessions  : 로그인 상태. 브라우저 쿠키의 무작위 값을 sha256으로 바꾼 값만 저장
// - app_user_data : 그 사람이 남긴 정보(주요 장소 이름·주 며칠, 저장한 집 이름, 메모, AI 요약, 경로 방식)
//                   카카오 결과(좌표·경로·검색 목록)는 넣지 않는다.
const path = require('path');
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (err) { if (err.code !== 'ENOENT') throw err; }
const db = require('../lib/db');

const SQL = `
CREATE TABLE IF NOT EXISTS app_users (
  id            SERIAL PRIMARY KEY,
  nickname      TEXT NOT NULL UNIQUE,
  pin_hash      TEXT NOT NULL,
  pin_salt      TEXT NOT NULL,
  failed_count  INTEGER NOT NULL DEFAULT 0,
  locked_until  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS app_sessions_user_idx ON app_sessions(user_id);
CREATE TABLE IF NOT EXISTS app_user_data (
  user_id     INTEGER PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

db.query(SQL).then(() => db.query(
  "SELECT table_name FROM information_schema.tables WHERE table_name IN ('app_users','app_sessions','app_user_data') ORDER BY 1"
)).then((r) => {
  console.log('표 준비 완료:', r.rows.map((x) => x.table_name).join(', '));
  return db.getPool().end();
}).catch((err) => {
  console.error('표 만들기 실패:', err.code || err.name, err.message);
  process.exit(1);
});
