// 동네 미리보기 — 서버
// - public/ 폴더의 화면 파일을 보여 준다.
// - 카카오 API는 화면이 아니라 이 서버를 거쳐 부른다(REST 키는 화면에 보내지 않는다).
// - 사용자가 적은 주소와 카카오 결과는 저장하지도, 로그에 남기지도 않는다.
const path = require('path');
const express = require('express');
const AREAS = require('./config/areas');

// .env 읽기 (Node 기본 기능). Vercel처럼 .env 파일이 없는 곳에서는 환경 변수를 그대로 쓴다.
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const KAKAO_LOCAL = 'https://dapi.kakao.com/v2/local/search';
const MAX_QUERY_LENGTH = 100;

app.use(express.json({ limit: '2kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// API 응답은 브라우저·중간 서버에 저장되지 않게 한다
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// 화면에 넘겨줄 설정: 지도를 그릴 카카오 JavaScript 키만 보낸다.
app.get('/api/config', (req, res) => {
  const kakaoJsKey = process.env.KAKAO_JS_KEY;
  if (!kakaoJsKey) return res.status(500).json({ error: 'CONFIG_MISSING', message: '지도 설정이 아직 없어요.' });
  res.json({ kakaoJsKey });
});

// 카카오 로컬 API 한 번 부르기 (공식 문서: developers.kakao.com/docs/latest/ko/local/dev-guide)
// extra: 추가 요청 변수 (예: 지하철역 분류 { category_group_code: 'SW8' })
async function kakaoLocal(kind, query, extra = {}) {
  const url = `${KAKAO_LOCAL}/${kind}.json?` + new URLSearchParams({ query, size: '1', ...extra });
  const res = await fetch(url, {
    headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) {
    const err = new Error('KAKAO_ERROR');
    err.status = res.status;
    throw err;
  }
  const body = await res.json();
  return body.documents && body.documents[0];
}

// 카카오 결과에서 화면에 필요한 것만 골라 돌려준다(저장하지 않음)
async function searchAddress(query) {
  const doc = await kakaoLocal('address', query);
  if (!doc) return null;
  return {
    lat: Number(doc.y),                  // y = 위도
    lng: Number(doc.x),                  // x = 경도
    label: doc.road_address?.address_name || doc.address_name,
    source: '카카오 로컬 API(주소 검색)'
  };
}

async function searchKeyword(query, extra) {
  const doc = await kakaoLocal('keyword', query, extra);
  if (!doc) return null;
  return {
    lat: Number(doc.y),
    lng: Number(doc.x),
    label: doc.road_address_name || doc.address_name,
    place_name: doc.place_name,
    category: doc.category_name,
    source: extra && extra.category_group_code === 'SW8'
      ? '카카오 로컬 API(키워드 검색 · 지하철역 분류)'
      : '카카오 로컬 API(키워드 검색)'
  };
}

function kakaoFailed(res, err) {
  // 검색어는 로그에 남기지 않는다
  console.error('카카오 위치 검색 실패:', err.status || err.name);
  return res.status(502).json({ error: 'KAKAO_ERROR', message: '위치 검색이 잠시 안 돼요. 잠시 뒤 다시 해 주세요.' });
}

// 주소(또는 건물·장소 이름) → 위치
// 1) 주소 검색으로 찾고, 2) 못 찾으면 키워드(장소 이름) 검색으로 한 번 더 찾는다.
// 주소가 URL·접속 기록에 남지 않도록 POST 본문으로 받는다.
app.post('/api/geocode', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!query || query.length > MAX_QUERY_LENGTH) {
    return res.status(400).json({ error: 'BAD_QUERY', message: '주소를 입력해 주세요.' });
  }
  if (!process.env.KAKAO_REST_API_KEY) {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '위치 검색 설정이 아직 없어요.' });
  }

  try {
    const loc = (await searchAddress(query)) || (await searchKeyword(query));
    if (!loc) return res.status(404).json({ error: 'NOT_FOUND' });
    return res.json(loc);
  } catch (err) {
    return kakaoFailed(res, err);
  }
});

// 동네 버튼 목록 (버튼 이름만 보낸다)
app.get('/api/areas', (req, res) => {
  res.json(AREAS.map(a => ({ id: a.id, name: a.name, radius_m: a.radius_m })));
});

// 동네 버튼 → 위치
// 팀이 정한 기준점(center)이 있으면 그걸 쓰고, 없으면 config/areas.js의 임시 검색어로 그때그때 검색한다.
app.get('/api/areas/:id/location', async (req, res) => {
  const area = AREAS.find(a => a.id === req.params.id);
  if (!area) return res.status(404).json({ error: 'NO_AREA', message: '동네를 찾을 수 없어요.' });

  if (area.center) {
    return res.json({ lat: area.center.lat, lng: area.center.lng, label: `${area.name} 기준점`,
      source: '팀이 정한 기준점(config/areas.js)', is_temporary: false });
  }
  if (!process.env.KAKAO_REST_API_KEY) {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '위치 검색 설정이 아직 없어요.' });
  }

  const { method, query } = area.search;
  try {
    let loc = null;
    if (method === 'address') loc = await searchAddress(query);
    else if (method === 'keyword') loc = await searchKeyword(query);
    else if (method === 'subway') loc = await searchKeyword(query, { category_group_code: 'SW8' });
    if (!loc) return res.status(404).json({ error: 'NOT_FOUND' });
    return res.json({ ...loc, search_query: query, is_temporary: true });
  } catch (err) {
    return kakaoFailed(res, err);
  }
});

app.listen(PORT, () => {
  console.log(`동네 미리보기 서버가 켜졌어요: http://localhost:${PORT}`);
});
