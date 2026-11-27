// 동네 미리보기 — 서버
// - public/ 폴더의 화면 파일을 보여 준다.
// - 카카오 API는 화면이 아니라 이 서버를 거쳐 부른다(REST 키는 화면에 보내지 않는다).
// - 사용자가 적은 주소와 카카오 결과는 저장하지도, 로그에 남기지도 않는다.
const path = require('path');
const express = require('express');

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
async function kakaoLocal(kind, query) {
  const url = `${KAKAO_LOCAL}/${kind}.json?` + new URLSearchParams({ query, size: '1' });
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
    const addr = await kakaoLocal('address', query);
    if (addr) {
      return res.json({
        lat: Number(addr.y),               // y = 위도
        lng: Number(addr.x),               // x = 경도
        label: addr.road_address?.address_name || addr.address_name,
        source: '카카오 로컬 API(주소 검색)'
      });
    }
    const place = await kakaoLocal('keyword', query);
    if (place) {
      return res.json({
        lat: Number(place.y),
        lng: Number(place.x),
        label: place.road_address_name || place.address_name,
        place_name: place.place_name,
        source: '카카오 로컬 API(키워드 검색)'
      });
    }
    return res.status(404).json({ error: 'NOT_FOUND' });
  } catch (err) {
    // 검색어는 로그에 남기지 않는다
    console.error('카카오 위치 검색 실패:', err.status || err.name);
    return res.status(502).json({ error: 'KAKAO_ERROR', message: '위치 검색이 잠시 안 돼요. 잠시 뒤 다시 해 주세요.' });
  }
});

app.listen(PORT, () => {
  console.log(`동네 미리보기 서버가 켜졌어요: http://localhost:${PORT}`);
});
