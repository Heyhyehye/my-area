// 닉네임 + PIN 로그인 (선택). 건너뛰면 지금처럼 아무것도 저장하지 않는다.
// - PIN은 원래 숫자를 저장하지 않고 scrypt(무작위 salt)로 바꾼 값만 저장한다.
// - 로그인 상태는 무작위 값 쿠키(HttpOnly)로 두고, DB에는 그 값을 sha256으로 바꾼 것만 둔다.
// - 닉네임·PIN·저장 내용은 로그에 남기지 않는다.
const crypto = require('crypto');
const express = require('express');
const db = require('./db');

const router = express.Router();
const COOKIE = 'mrb_sid';
const SESSION_DAYS = 30;
const MAX_FAILS = 5;            // PIN을 5번 틀리면
const LOCK_MINUTES = 15;        // 15분 동안 막는다
const NICK_RE = /^[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9_]{2,12}$/;
const PIN_RE = /^\d{4,6}$/;
const MAX_DATA_BYTES = 32 * 1024;

const bigJson = express.json({ limit: '40kb' });

function scrypt(pin, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(pin, salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function isHttps(req) { return req.secure || req.headers['x-forwarded-proto'] === 'https'; }
function setCookie(req, res, value, maxAgeSec) {
  const parts = [`${COOKIE}=${value}`, 'Path=/api', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO app_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`,
    [sha256(token), userId]
  );
  // 오래된 로그인 기록은 지운다
  await db.query('DELETE FROM app_sessions WHERE expires_at < now()');
  setCookie(req, res, token, SESSION_DAYS * 86400);
}

async function currentUser(req) {
  const token = readCookie(req);
  if (!token) return null;
  const r = await db.query(
    `SELECT u.id, u.nickname FROM app_sessions s JOIN app_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(token)]);
  return r.rows[0] || null;
}

async function loadData(userId) {
  const r = await db.query('SELECT data FROM app_user_data WHERE user_id = $1', [userId]);
  return r.rows[0] ? r.rows[0].data : {};
}

function dbFail(res, err, what) {
  console.error(what, err.code || err.name);
  if (err.code === 'NO_DB') return res.status(503).json({ error: 'NO_DB', message: '저장 기능을 아직 쓸 수 없어요.' });
  return res.status(502).json({ error: 'DB_ERROR', message: '잠시 저장소에 연결이 안 돼요. 잠시 뒤 다시 해 주세요.' });
}

// 저장 내용은 정해진 모양만 받는다 (카카오 좌표·경로, 현재 위치는 받지 않는다)
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
function cleanData(d) {
  if (!d || typeof d !== 'object') return null;
  const KINDS = ['학교', '직장', '알바', '기타'];
  const out = {
    v: 1,
    route_mode: d.route_mode === 'walk' ? 'walk' : 'transit',
    places: (Array.isArray(d.places) ? d.places : []).slice(0, 10).map((p) => ({
      kind: KINDS.includes(p && p.kind) ? p.kind : '기타',
      days: Math.min(7, Math.max(1, Math.round(Number(p && p.days)) || 5)),
      name: str(p && p.name, 100)
    })).filter((p) => p.name),
    candidates: (Array.isArray(d.candidates) ? d.candidates : []).slice(0, 3).map((c) => ({
      kind: c && c.kind === 'area' ? 'area' : 'address',
      id: c && c.kind === 'area' ? str(c.id, 40) : null,
      name: str(c && c.name, 100),
      memo: str(c && c.memo, 500),
      ai: c && c.ai && typeof c.ai.text === 'string'
        ? { text: str(c.ai.text, 400), by: c.ai.by === 'code' ? 'code' : 'ai', reason: str(c.ai.reason, 200) }
        : null
    })).filter((c) => c.name),
    home: d.home && typeof d.home === 'object' && str(d.home.name, 100)
      ? { kind: d.home.kind === 'area' ? 'area' : 'address', id: d.home.kind === 'area' ? str(d.home.id, 40) : null, name: str(d.home.name, 100) }
      : null
  };
  return out;
}

// 들어가기: 있는 닉네임이면 PIN 확인, 없으면 create=true일 때 새로 만든다
router.post('/auth/enter', async (req, res) => {
  const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname.trim() : '';
  const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
  const create = req.body?.create === true;
  if (!NICK_RE.test(nickname)) return res.status(400).json({ error: 'BAD_NICK', message: '닉네임은 한글·영문·숫자 2~12자로 적어 주세요.' });
  if (!PIN_RE.test(pin)) return res.status(400).json({ error: 'BAD_PIN', message: 'PIN은 숫자 4~6자리로 적어 주세요.' });
  try {
    const found = await db.query('SELECT id, nickname, pin_hash, pin_salt, failed_count, locked_until FROM app_users WHERE nickname = $1', [nickname]);
    let user = found.rows[0];
    let created = false;
    if (!user) {
      if (!create) return res.status(404).json({ error: 'NO_USER', message: '처음 보는 닉네임이에요. 이 닉네임과 PIN으로 새로 만들까요?' });
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = (await scrypt(pin, salt)).toString('hex');
      const ins = await db.query(
        'INSERT INTO app_users (nickname, pin_hash, pin_salt) VALUES ($1, $2, $3) ON CONFLICT (nickname) DO NOTHING RETURNING id, nickname',
        [nickname, hash, salt]);
      if (!ins.rows[0]) return res.status(409).json({ error: 'TAKEN', message: '방금 다른 사람이 쓴 닉네임이에요. 다른 닉네임을 적어 주세요.' });
      user = ins.rows[0];
      created = true;
    } else {
      if (user.locked_until && new Date(user.locked_until) > new Date()) {
        const min = Math.ceil((new Date(user.locked_until) - Date.now()) / 60000);
        return res.status(429).json({ error: 'LOCKED', message: `PIN을 여러 번 틀려서 ${min}분 뒤에 다시 할 수 있어요.` });
      }
      const hash = await scrypt(pin, user.pin_salt);
      const ok = crypto.timingSafeEqual(hash, Buffer.from(user.pin_hash, 'hex'));
      if (!ok) {
        const fails = user.failed_count + 1;
        if (fails >= MAX_FAILS) {
          await db.query(`UPDATE app_users SET failed_count = 0, locked_until = now() + interval '${LOCK_MINUTES} minutes' WHERE id = $1`, [user.id]);
          return res.status(429).json({ error: 'LOCKED', message: `PIN을 ${MAX_FAILS}번 틀려서 ${LOCK_MINUTES}분 동안 막아 둘게요.` });
        }
        await db.query('UPDATE app_users SET failed_count = $2 WHERE id = $1', [user.id, fails]);
        return res.status(401).json({ error: 'WRONG_PIN', message: `PIN이 맞지 않아요. (${MAX_FAILS - fails}번 더 틀리면 잠시 막혀요)` });
      }
      await db.query('UPDATE app_users SET failed_count = 0, locked_until = NULL WHERE id = $1', [user.id]);
    }
    await startSession(req, res, user.id);
    res.json({ nickname: user.nickname, created, data: created ? {} : await loadData(user.id) });
  } catch (err) {
    dbFail(res, err, '로그인 처리 실패:');
  }
});

router.get('/me', async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'NOT_LOGGED_IN' });
    res.json({ nickname: user.nickname, data: await loadData(user.id) });
  } catch (err) {
    if (err.code === 'NO_DB') return res.status(401).json({ error: 'NOT_LOGGED_IN' });
    dbFail(res, err, '내 정보 불러오기 실패:');
  }
});

router.put('/me/data', bigJson, async (req, res) => {
  const data = cleanData(req.body?.data);
  if (!data) return res.status(400).json({ error: 'BAD_DATA', message: '저장할 내용이 올바르지 않아요.' });
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > MAX_DATA_BYTES) return res.status(413).json({ error: 'TOO_BIG', message: '저장할 내용이 너무 많아요.' });
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'NOT_LOGGED_IN', message: '다시 들어와 주세요.' });
    await db.query(
      `INSERT INTO app_user_data (user_id, data, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [user.id, json]);
    res.json({ ok: true });
  } catch (err) {
    dbFail(res, err, '내 정보 저장 실패:');
  }
});

router.post('/auth/logout', async (req, res) => {
  const token = readCookie(req);
  try {
    if (token) await db.query('DELETE FROM app_sessions WHERE token_hash = $1', [sha256(token)]);
  } catch (err) {
    console.error('로그아웃 처리 실패:', err.code || err.name);
  }
  setCookie(req, res, '', 0);
  res.json({ ok: true });
});

// 내 정보 모두 지우기: 계정·로그인 기록·저장 내용을 함께 지운다
router.delete('/me', async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'NOT_LOGGED_IN', message: '다시 들어와 주세요.' });
    await db.query('DELETE FROM app_users WHERE id = $1', [user.id]);   // 세션·저장 내용은 CASCADE로 함께 지워진다
    setCookie(req, res, '', 0);
    res.json({ ok: true });
  } catch (err) {
    dbFail(res, err, '내 정보 지우기 실패:');
  }
});

module.exports = router;
