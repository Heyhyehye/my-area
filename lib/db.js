// Neon(PostgreSQL) 연결 하나를 함께 쓴다. DATABASE_URL 값은 화면·로그에 내보내지 않는다.
const { Pool } = require('pg');

let pool = null;

function getPool() {
  if (!process.env.DATABASE_URL) {
    const err = new Error('DATABASE_URL이 없어요.');
    err.code = 'NO_DB';
    throw err;
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,                       // Vercel 함수 여러 개가 동시에 떠도 연결이 너무 많아지지 않게
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 8000
    });
    pool.on('error', (err) => console.error('DB 연결 오류:', err.code || err.name));
  }
  return pool;
}

function query(text, params) {
  return getPool().query(text, params);
}

module.exports = { query, getPool };
