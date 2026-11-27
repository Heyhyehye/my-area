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

// 보통 요청 본문은 2kb까지. 로그인한 사람의 저장 내용(/api/me/data)만 lib/account.js에서 조금 더 크게 받는다.
const smallJson = express.json({ limit: '2kb' });
app.use((req, res, next) => (req.path === '/api/me/data' ? next() : smallJson(req, res, next)));
app.use(express.static(path.join(__dirname, 'public')));

// API 응답은 브라우저·중간 서버에 저장되지 않게 한다
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// 닉네임 + PIN 로그인(선택)과 그 사람의 저장 내용
app.use('/api', require('./lib/account'));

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

/* ---------- 편의시설 (카카오 장소 검색, 실시간) ---------- */
// 종류마다 검색어와 거르는 조건. category_name은 카카오가 붙인 분류 이름이다.
// 검색어만으로는 주차장·신발 가게 같은 엉뚱한 곳이 섞여서 분류로 한 번 더 거른다.
const FACILITY_TYPES = [
  { type: 'mart',        label: '마트',       query: '마트',       extra: { category_group_code: 'MT1' } },   // 대형마트·대형슈퍼
  { type: 'convenience', label: '편의점',     query: '편의점',     extra: { category_group_code: 'CS2' } },
  { type: 'daiso',       label: '다이소',     query: '다이소',     category: '다이소' },
  { type: 'oliveyoung',  label: '올리브영',   query: '올리브영',   category: '올리브영' },
  { type: 'studycafe',   label: '스터디카페', query: '스터디카페', category: '스터디카페' },
  { type: 'printcafe',   label: '프린트카페', query: '프린트카페', category: '인쇄,복사' },
  { type: 'laundry',     label: '세탁소',     query: '세탁소',     category: '세탁소' },
  { type: 'pharmacy',    label: '약국',       query: '약국',       extra: { category_group_code: 'PM9' } }
];
const FACILITY_RADIUS_M = 2000;      // 이 반경 안에서 찾는다
const FACILITY_PER_TYPE = 2;         // 종류마다 가장 가까운 2곳
const WALK_M_PER_MIN = 4000 / 60;    // 걷는 속도 시속 4km로 계산

// 두 좌표 사이 직선거리(m) — 하버사인 공식
function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = d => d * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
            Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// 지금 시각을 한국 시간 'YYYY-MM-DD HH:mm'으로
function nowKst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

async function findFacility(t, lat, lng) {
  const params = { x: String(lng), y: String(lat), radius: String(FACILITY_RADIUS_M), sort: 'distance', size: '15', ...t.extra };
  const found = [];
  // 거르고 나서 2곳이 안 되면 다음 쪽(page)을 한 번 더 본다
  for (let page = 1; page <= 2 && found.length < FACILITY_PER_TYPE; page++) {
    const url = `${KAKAO_LOCAL}/keyword.json?` + new URLSearchParams({ query: t.query, page: String(page), ...params });
    const res = await fetch(url, {
      headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) { const err = new Error('KAKAO_ERROR'); err.status = res.status; throw err; }
    const body = await res.json();
    for (const d of body.documents || []) {
      if (t.category && !(d.category_name || '').includes(t.category)) continue;
      if (/\(예정\)/.test(d.place_name)) continue;            // 아직 열지 않은 곳
      found.push(d);
    }
    if (body.meta?.is_end) break;
  }

  return found
    .map(d => {
      const pLat = Number(d.y), pLng = Number(d.x);
      const m = distanceM(lat, lng, pLat, pLng);
      return {
        name: d.place_name,
        detail: t.type === 'laundry' && (d.category_name || '').includes('셀프빨래방') ? '셀프빨래방' : null,
        lat: pLat,
        lng: pLng,
        distance_m: Math.round(m),
        walk_min: Math.max(1, Math.ceil(m / WALK_M_PER_MIN)),
        place_url: d.place_url
      };
    })
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, FACILITY_PER_TYPE);
}

// 위치 → 종류마다 가까운 편의시설 2곳. 위치·결과는 저장하지 않는다(POST 본문으로 받음).
app.post('/api/facilities', async (req, res) => {
  const lat = Number(req.body?.lat), lng = Number(req.body?.lng);
  // 대한민국 안의 좌표만 받는다
  if (!(lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132)) {
    return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  }
  if (!process.env.KAKAO_REST_API_KEY) {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '장소 검색 설정이 아직 없어요.' });
  }

  try {
    const lists = await Promise.all(FACILITY_TYPES.map(t => findFacility(t, lat, lng)));
    const source = { name: '카카오 장소 검색(실시간)', as_of: `${nowKst()} 조회`, is_sample: false };
    res.json({
      radius_m: FACILITY_RADIUS_M,
      walk_speed_kmh: 4,
      distance_basis: '직선거리',
      facilities: FACILITY_TYPES.map((t, i) => ({
        type: t.type, label: t.label, places: lists[i], source, is_sample: false
      }))
    });
  } catch (err) {
    return kakaoFailed(res, err);
  }
});

/* ---------- 밤에 붐비는 곳: 반경 300m 안 술집 (카카오 장소 검색, 실시간) ---------- */
// 카카오 키워드 검색 '술집' + 음식점 분류(FD6) 중 분류 이름에 '술집'이 들어간 곳만 센다.
// 한 번에 15곳씩 최대 3쪽(45곳)까지 보고, 그보다 많으면 '45곳 이상'으로 알린다. 결과는 저장하지 않는다.
const NIGHTLIFE_RADIUS_M = 300;
const NIGHTLIFE_MAX_PAGES = 3;

app.post('/api/nightlife', async (req, res) => {
  const from = validLatLng(req.body);
  if (!from) return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  if (!process.env.KAKAO_REST_API_KEY) {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '장소 검색 설정이 아직 없어요.' });
  }
  try {
    const seen = new Map();
    let capped = false;
    for (let page = 1; page <= NIGHTLIFE_MAX_PAGES; page++) {
      const url = `${KAKAO_LOCAL}/keyword.json?` + new URLSearchParams({
        query: '술집', category_group_code: 'FD6', x: String(from.lng), y: String(from.lat),
        radius: String(NIGHTLIFE_RADIUS_M), sort: 'distance', size: '15', page: String(page)
      });
      const r = await fetch(url, {
        headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` },
        signal: AbortSignal.timeout(5000)
      });
      if (!r.ok) { const err = new Error('KAKAO_ERROR'); err.status = r.status; throw err; }
      const body = await r.json();
      for (const d of body.documents || []) {
        if (!(d.category_name || '').includes('술집')) continue;
        if (/\(예정\)/.test(d.place_name)) continue;
        seen.set(d.id, d);
      }
      if (body.meta?.is_end) break;
      if (page === NIGHTLIFE_MAX_PAGES) capped = true;
    }
    const places = [...seen.values()]
      .map(d => {
        const lat = Number(d.y), lng = Number(d.x);
        const m = distanceM(from.lat, from.lng, lat, lng);
        return { name: d.place_name, lat, lng, distance_m: Math.round(m), walk_min: Math.max(1, Math.ceil(m / WALK_M_PER_MIN)), place_url: d.place_url };
      })
      .filter(p => p.distance_m <= NIGHTLIFE_RADIUS_M)
      .sort((a, b) => a.distance_m - b.distance_m);
    res.json({
      radius_m: NIGHTLIFE_RADIUS_M,
      count: places.length,
      capped,
      places,
      source: { name: '카카오 장소 검색(실시간) · 음식점 > 술집', as_of: `${nowKst()} 조회`, is_sample: false }
    });
  } catch (err) {
    return kakaoFailed(res, err);
  }
});

/* ---------- 가까운 대중교통 (지하철역: 카카오 / 버스정류장: 서울 열린데이터광장) ---------- */
const TRANSIT_PER_TYPE = 2;
const SUBWAY_SEARCH = { type: 'subway', label: '지하철역', query: '지하철역', extra: { category_group_code: 'SW8' } };
// 버스정류장: 서울 열린데이터광장 '서울시 버스정류소 위치정보'(OA-15067), 서비스명 busStopLocationXyInfo
// 공식 페이지: data.seoul.go.kr/dataList/OA-15067/S/1/datasetView.do
// - 반경 검색 기능이 없어서, 처음 필요할 때 서울 정류장 전체(약 1만 1천 곳)를 받아 메모리에 두고 하루에 한 번 새로 받는다.
// - 공식 주소가 http(openapi.seoul.go.kr:8088)라서 SEOUL_ALLOW_HTTP=true일 때만 부른다(CLAUDE.md 예외).
// - 정류장 위치는 공공데이터라 메모리에 두지만, 사용자 위치는 저장하지 않는다.
const SEOUL_OPENAPI = 'http://openapi.seoul.go.kr:8088';
const SEOUL_BUS_SERVICE = 'busStopLocationXyInfo';
const SEOUL_PAGE = 1000;                         // 한 번에 최대 1000건(공식 문서)
const BUS_CACHE_MS = 24 * 60 * 60 * 1000;        // 하루
const BUS_RADIUS_M = 500;
const BUS_EXCLUDE_TYPES = ['한강선착장'];          // 버스정류장이 아닌 곳

// 이름·좌표 → 직선거리와 대략의 도보 시간을 붙인 장소 (계산은 코드가 한다)
function toPlace(name, lat, lng, fromLat, fromLng) {
  const m = distanceM(fromLat, fromLng, lat, lng);
  return { name, lat, lng, distance_m: Math.round(m), walk_min: Math.max(1, Math.ceil(m / WALK_M_PER_MIN)) };
}

let busCache = { stops: null, loadedAt: 0, asOf: null, loading: null };

async function seoulPage(start, end) {
  const url = `${SEOUL_OPENAPI}/${encodeURIComponent(process.env.SEOUL_API_KEY)}/json/${SEOUL_BUS_SERVICE}/${start}/${end}/`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const body = await res.json().catch(() => null);
  const data = body?.[SEOUL_BUS_SERVICE];
  if (!res.ok || !data || data.RESULT?.CODE !== 'INFO-000') {
    const err = new Error('SEOUL_ERROR');
    err.code = data?.RESULT?.CODE || body?.RESULT?.CODE || String(res.status);   // 키·주소는 남기지 않는다
    throw err;
  }
  return data;
}

async function loadAllBusStops() {
  const first = await seoulPage(1, SEOUL_PAGE);
  const total = first.list_total_count;
  const rest = [];
  for (let start = SEOUL_PAGE + 1; start <= total; start += SEOUL_PAGE) {
    rest.push(seoulPage(start, Math.min(start + SEOUL_PAGE - 1, total)));
  }
  const pages = [first, ...(await Promise.all(rest))];
  return pages.flatMap(p => p.row || [])
    .filter(r => !BUS_EXCLUDE_TYPES.includes(r.STOPS_TYPE))
    .map(r => ({ name: r.STOPS_NM, lat: Number(r.YCRD), lng: Number(r.XCRD) }))   // XCRD = 경도, YCRD = 위도
    .filter(r => r.name && Number.isFinite(r.lat) && Number.isFinite(r.lng));
}

// 메모리에 있는 정류장 목록을 돌려준다. 하루가 지났으면 새로 받는다(동시에 여러 요청이 와도 한 번만 받음).
async function getBusStops() {
  const fresh = busCache.stops && Date.now() - busCache.loadedAt < BUS_CACHE_MS;
  if (fresh) return busCache;
  if (!busCache.loading) {
    busCache.loading = loadAllBusStops()
      .then(stops => { busCache = { stops, loadedAt: Date.now(), asOf: `${nowKst()} 받음`, loading: null }; })
      .catch(err => { busCache.loading = null; throw err; });
  }
  try {
    await busCache.loading;
  } catch (err) {
    if (busCache.stops) return busCache;          // 새로 받기에 실패하면 전에 받은 목록을 그대로 쓴다
    throw err;
  }
  return busCache;
}

async function findBusStops(lat, lng) {
  if (!process.env.SEOUL_API_KEY) {
    const err = new Error('CONFIG_MISSING'); err.userMessage = '버스정류장 설정이 아직 없어요.'; throw err;
  }
  if (process.env.SEOUL_ALLOW_HTTP !== 'true') {
    const err = new Error('HTTP_NOT_ALLOWED'); err.userMessage = '버스정류장 자료 주소(http)를 쓸 수 있게 설정되어 있지 않아요.'; throw err;
  }
  let cache;
  try {
    cache = await getBusStops();
  } catch (err) {
    err.userMessage = err.code === 'INFO-100'
      ? '버스정류장 자료의 인증키가 유효하지 않아요.'
      : '버스정류장 자료를 불러오지 못했어요.';
    throw err;
  }

  // 직선거리로 가까운 순 정렬 (반경 안만)
  const sorted = cache.stops
    .map(st => toPlace(st.name, st.lat, st.lng, lat, lng))
    .filter(p => p.distance_m <= BUS_RADIUS_M)
    .sort((a, b) => a.distance_m - b.distance_m);

  // 길 양쪽 정류장처럼 이름이 같은 곳은 하나로 합치고 가까운 쪽을 남긴다
  const byName = new Map();
  for (const p of sorted) {
    const same = byName.get(p.name);
    if (same) same.merged += 1;
    else byName.set(p.name, { ...p, merged: 1 });
  }
  const places = [...byName.values()]
    .slice(0, TRANSIT_PER_TYPE)
    .map(({ merged, ...p }) => ({ ...p, detail: merged > 1 ? `같은 이름 ${merged}곳 중 가까운 곳` : null }));
  return { places, asOf: cache.asOf };
}

// 위치 → 가까운 지하철역 2곳, 버스정류장 2곳. 위치·결과는 저장하지 않는다(POST 본문으로 받음).
// 한쪽이 실패해도 다른 쪽은 보여 줄 수 있게 따로 처리한다.
app.post('/api/transit-nearby', async (req, res) => {
  const from = validLatLng(req.body);
  if (!from) return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  const asOf = `${nowKst()} 조회`;

  const [subway, bus] = await Promise.allSettled([
    process.env.KAKAO_REST_API_KEY ? findFacility(SUBWAY_SEARCH, from.lat, from.lng)
                                   : Promise.reject(Object.assign(new Error('CONFIG_MISSING'), { userMessage: '지하철역 검색 설정이 아직 없어요.' })),
    findBusStops(from.lat, from.lng)
  ]);
  if (subway.status === 'rejected') console.error('지하철역 검색 실패:', subway.reason.status || subway.reason.message);
  if (bus.status === 'rejected') console.error('버스정류장 조회 실패:', bus.reason.code || bus.reason.name);

  res.json({
    walk_speed_kmh: 4,
    distance_basis: '직선거리',
    subway: {
      radius_m: FACILITY_RADIUS_M,
      places: subway.status === 'fulfilled' ? subway.value : [],
      error: subway.status === 'rejected' ? (subway.reason.userMessage || '지하철역을 불러오지 못했어요.') : null,
      source: { name: '카카오 장소 검색(실시간) · 지하철역 분류', as_of: asOf, is_sample: false }
    },
    bus: {
      radius_m: BUS_RADIUS_M,
      places: bus.status === 'fulfilled' ? bus.value.places : [],
      error: bus.status === 'rejected' ? (bus.reason.userMessage || '버스정류장 자료를 불러오지 못했어요.') : null,
      source: {
        name: '서울 열린데이터광장 서울시 버스정류소 위치정보',
        // 정류장 목록은 하루에 한 번 받아 두므로, 받은 시각을 기준 시점으로 보여 준다
        as_of: bus.status === 'fulfilled' ? bus.value.asOf : null,
        is_sample: false
      }
    }
  });
});

/* ---------- 평균 월세 (국토교통부 전월세 실거래가) ---------- */
// 공식 문서(공공데이터포털 기술문서·명세):
//   단독/다가구 data.go.kr/data/15126472 → RTMSDataSvcSHRent/getRTMSDataSvcSHRent
//   연립다세대  data.go.kr/data/15126473 → RTMSDataSvcRHRent/getRTMSDataSvcRHRent
//   오피스텔    data.go.kr/data/15126475 → RTMSDataSvcOffiRent/getRTMSDataSvcOffiRent
//   요청: serviceKey, LAWD_CD(법정동코드 앞 5자리), DEAL_YMD(계약년월 6자리), pageNo, numOfRows / 응답: XML
// 법정동은 카카오 '좌표로 행정구역정보 변환'(coord2regioncode)의 region_type 'B' 결과로 찾는다.
// areaField: 원룸 기준에 쓰는 면적 항목(공식 명세 기준)
//   단독/다가구: totalFloorAr — 명세 이름은 '연면적'이지만, 기술문서의 항목 변경표에 예전 이름이 '계약면적'으로 적혀 있고
//               실제 값도 계약한 집 크기(창천동 중간값 약 20㎡)라서 계약면적으로 쓴다.
//   연립다세대·오피스텔: excluUseAr — '전용면적'
//   areaField가 null인 종류는 원룸 기준에서 빼고 화면에 뺐다고 표시한다.
const RENT_TYPES = [
  { key: 'sh',   label: '단독·다가구', svc: 'RTMSDataSvcSHRent',   areaField: 'totalFloorAr', areaLabel: '계약면적(연면적 항목)' },
  { key: 'rh',   label: '연립·다세대', svc: 'RTMSDataSvcRHRent',   areaField: 'excluUseAr',   areaLabel: '전용면적' },
  { key: 'offi', label: '오피스텔',     svc: 'RTMSDataSvcOffiRent', areaField: 'excluUseAr',   areaLabel: '전용면적' }
];
const ONEROOM_MAX_M2 = 33;      // 원룸 기준: 33㎡(약 10평) 이하
const RENT_MONTHS = 6;          // 최근 6개월
const RENT_PAGE_ROWS = 1000;
const RENT_FEW = 10;            // 이보다 적으면 '참고만' 안내

// 지난달부터 거꾸로 6개월 (이번 달은 신고가 다 들어오지 않아 뺀다). 한국 시간 기준.
function recentMonths(n) {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  let y = now.getUTCFullYear(), m = now.getUTCMonth() + 1;
  const out = [];
  for (let i = 0; i < n; i++) {
    m -= 1; if (m === 0) { m = 12; y -= 1; }
    out.unshift(`${y}${String(m).padStart(2, '0')}`);
  }
  return out;
}

// 응답 XML의 <item> 하나하나를 { 태그: 값 } 으로 (항목이 평평해서 간단히 읽는다)
function parseItems(xml) {
  return (xml.match(/<item>[\s\S]*?<\/item>/g) || []).map(block => {
    const row = {};
    for (const m of block.matchAll(/<(\w+)>([^<]*)<\/\1>/g)) row[m[1]] = m[2].trim();
    return row;
  });
}

async function rentPage(svc, lawdCd, ymd, pageNo) {
  const url = `https://apis.data.go.kr/1613000/${svc}/get${svc}?` + new URLSearchParams({
    serviceKey: process.env.DATA_GO_KR_API_KEY, LAWD_CD: lawdCd, DEAL_YMD: ymd,
    pageNo: String(pageNo), numOfRows: String(RENT_PAGE_ROWS)
  });
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const xml = await res.text();
  const code = (xml.match(/<resultCode>([^<]*)<\/resultCode>/) || [])[1];
  if (!res.ok || code !== '000') {
    const err = new Error('RENT_ERROR');
    err.code = code || (xml.match(/<returnReasonCode>([^<]*)/) || [])[1] || String(res.status);   // 키·주소는 남기지 않는다
    throw err;
  }
  return { items: parseItems(xml), total: Number((xml.match(/<totalCount>(\d+)/) || [])[1] || 0) };
}

async function rentMonth(svc, lawdCd, ymd) {
  const first = await rentPage(svc, lawdCd, ymd, 1);
  let items = first.items;
  for (let page = 2; (page - 1) * RENT_PAGE_ROWS < first.total; page++) {
    items = items.concat((await rentPage(svc, lawdCd, ymd, page)).items);
  }
  return items;
}

function toNumber(v) {
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : NaN;
}

async function kakaoRegionB(lat, lng) {
  const url = 'https://dapi.kakao.com/v2/local/geo/coord2regioncode.json?' + new URLSearchParams({ x: String(lng), y: String(lat) });
  const res = await fetch(url, {
    headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) { const err = new Error('KAKAO_ERROR'); err.status = res.status; throw err; }
  const body = await res.json();
  return (body.documents || []).find(d => d.region_type === 'B') || null;
}

// 평균·중간값 (만 원, 반올림). 계산은 코드가 한다.
function average(xs) { return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null; }
function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}
function rentStats(list, types) {
  const rents = list.map(c => c.rent), deposits = list.map(c => c.deposit);
  return {
    count: list.length,
    few: list.length < RENT_FEW,
    rent: { avg: average(rents), median: median(rents) },
    deposit: { avg: average(deposits), median: median(deposits) },
    by_type: types.map(t => ({ label: t.label, count: list.filter(c => c.type === t.key).length }))
  };
}

// 위치 → 그 법정동의 최근 6개월 월세 계약 평균. 위치·결과는 저장하지 않는다(POST 본문으로 받음).
app.post('/api/rent', async (req, res) => {
  const from = validLatLng(req.body);
  if (!from) return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  if (!process.env.KAKAO_REST_API_KEY || !process.env.DATA_GO_KR_API_KEY) {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '월세 자료 설정이 아직 없어요.' });
  }

  let region;
  try {
    region = await kakaoRegionB(from.lat, from.lng);
  } catch (err) {
    return kakaoFailed(res, err);
  }
  if (!region || !/^\d{10}$/.test(region.code || '')) {
    return res.status(404).json({ error: 'NO_REGION', message: '이 위치의 법정동을 찾지 못했어요.' });
  }
  const lawdCd = region.code.slice(0, 5);
  const dong = region.region_3depth_name;
  const months = recentMonths(RENT_MONTHS);

  // 3종류 × 6개월. 한 종류라도 실패하면 그 종류를 알려 준다.
  const results = await Promise.all(RENT_TYPES.map(async t => {
    try {
      const lists = await Promise.all(months.map(ymd => rentMonth(t.svc, lawdCd, ymd)));
      return { type: t, items: lists.flat(), ok: true };
    } catch (err) {
      console.error('전월세 실거래가 조회 실패:', t.svc, err.code || err.name);
      return { type: t, items: [], ok: false };
    }
  }));

  // 같은 법정동 + 월세가 있는 계약만 (월세 0원은 전세)
  const contracts = [];
  for (const r of results) {
    r.items
      .filter(it => it.umdNm === dong)
      .map(it => ({
        type: r.type.key,
        rent: toNumber(it.monthlyRent),
        deposit: toNumber(it.deposit),
        area: r.type.areaField ? toNumber(it[r.type.areaField]) : NaN
      }))
      .filter(c => c.rent > 0 && Number.isFinite(c.deposit))
      .forEach(c => contracts.push(c));
  }
  const failed = results.filter(r => !r.ok).map(r => r.type.label);
  if (failed.length === RENT_TYPES.length) {
    return res.status(502).json({ error: 'RENT_ERROR', message: '월세 자료를 불러오지 못했어요. 잠시 뒤 다시 해 주세요.' });
  }

  // 원룸: 면적 항목이 있는 종류에서 33㎡ 이하 계약만
  const oneroomTypes = RENT_TYPES.filter(t => t.areaField);
  const oneroom = contracts.filter(c => Number.isFinite(c.area) && c.area > 0 && c.area <= ONEROOM_MAX_M2);
  const fmt = ymd => `${ymd.slice(0, 4)}.${ymd.slice(4)}`;
  res.json({
    dong,
    dong_full: region.address_name,
    period: { from: fmt(months[0]), to: fmt(months[months.length - 1]) },
    oneroom: {
      max_area_m2: ONEROOM_MAX_M2,
      ...rentStats(oneroom, oneroomTypes),
      excluded_types: RENT_TYPES.filter(t => !t.areaField).map(t => t.label),
      area_fields: oneroomTypes.map(t => ({ label: t.label, field: t.areaLabel }))
    },
    all: rentStats(contracts, RENT_TYPES),
    failed_types: failed,
    source: {
      name: '국토교통부 전월세 실거래가(단독·다가구, 연립·다세대, 오피스텔)',
      as_of: `${fmt(months[0])}~${fmt(months[months.length - 1])} 계약, ${nowKst()} 조회`,
      is_sample: false
    }
  });
});

/* ---------- 소음 (서울 열린데이터광장 S-DoT, 최근 7일) ---------- */
// 공식 페이지: data.seoul.go.kr/dataList/OA-15969 — '스마트서울 도시데이터 센서(S-DoT) 환경정보', 서비스명 IotVdata017
//   요청: /{KEY}/json/IotVdata017/{START}/{END}/{CGG 자치구}/{REG_DT yyyy-mm-dd}, 한 번에 최대 1000건, 최근 한 달만 제공
//   응답: SN(시리얼), MSRMT_HR(측정시간 'YYYY-MM-DD_HH:mm:ss'), CGG, AVG_NIS(소음 평균 dB) …  — 좌표는 없다
// 센서 좌표는 같은 페이지의 설치 위치 파일을 scripts/convert-sdot-locations.js 로 바꾼 data/sdot-sensors.json 에서 읽는다.
// 공식 주소가 http(openapi.seoul.go.kr:8088)라서 SEOUL_ALLOW_HTTP=true일 때만 부른다(CLAUDE.md 예외).
const SDOT = require('./data/sdot-sensors.json');
const SDOT_SERVICE = 'IotVdata017';
const NOISE_DAYS = 7;
const NOISE_MAX_M = 1000;                   // 가장 가까운 센서가 이보다 멀면 '근처 측정값 없음'
const NOISE_CACHE_MS = 24 * 60 * 60 * 1000; // 같은 자치구·같은 날짜 자료는 하루 동안 메모리에 둔다
const NIGHT_HOURS = [22, 23];               // 밤: 22~24시
const DAY_FROM = 6, DAY_TO = 21;            // 낮: 06:00~21:59 (소음 법규의 주간 기준)
// API의 자치구(CGG) 값은 영어 이름이다 — 25개 모두 실제 호출로 확인함
const GU_EN = {
  '종로구': 'Jongno-gu', '중구': 'Jung-gu', '용산구': 'Yongsan-gu', '성동구': 'Seongdong-gu', '광진구': 'Gwangjin-gu',
  '동대문구': 'Dongdaemun-gu', '중랑구': 'Jungnang-gu', '성북구': 'Seongbuk-gu', '강북구': 'Gangbuk-gu', '도봉구': 'Dobong-gu',
  '노원구': 'Nowon-gu', '은평구': 'Eunpyeong-gu', '서대문구': 'Seodaemun-gu', '마포구': 'Mapo-gu', '양천구': 'Yangcheon-gu',
  '강서구': 'Gangseo-gu', '구로구': 'Guro-gu', '금천구': 'Geumcheon-gu', '영등포구': 'Yeongdeungpo-gu', '동작구': 'Dongjak-gu',
  '관악구': 'Gwanak-gu', '서초구': 'Seocho-gu', '강남구': 'Gangnam-gu', '송파구': 'Songpa-gu', '강동구': 'Gangdong-gu'
};
const noiseCache = new Map();               // '자치구|날짜' → { expires, promise(시리얼 → [{hour, nis}]) }

// 어제부터 거꾸로 N일 (오늘 자료는 아직 다 들어오지 않는다). 한국 시간 기준 'YYYY-MM-DD'
function recentDays(n) {
  const out = [];
  const today = new Date(Date.now() + 9 * 3600 * 1000);
  for (let i = n; i >= 1; i--) out.push(new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10));
  return out;
}

async function sdotPage(cgg, day, start, end) {
  const url = `${SEOUL_OPENAPI}/${encodeURIComponent(process.env.SEOUL_API_KEY)}/json/${SDOT_SERVICE}/${start}/${end}/${encodeURIComponent(cgg)}/${day}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => null);
  const data = body?.[SDOT_SERVICE];
  const code = data?.RESULT?.CODE || body?.RESULT?.CODE;
  if (code === 'INFO-200') return { total: 0, rows: [] };          // 그날 자료 없음
  if (!res.ok || code !== 'INFO-000') {
    const err = new Error('SDOT_ERROR'); err.code = code || String(res.status); throw err;   // 키·주소는 남기지 않는다
  }
  return { total: data.list_total_count, rows: data.row || [] };
}

// 한 자치구의 하루치 → 시리얼별 [{hour, nis}] (소음 값이 있는 시간만). 하루 동안 메모리에 둔다.
function loadGuDay(cgg, day) {
  const key = `${cgg}|${day}`;
  const hit = noiseCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const promise = (async () => {
    const first = await sdotPage(cgg, day, 1, 1000);
    let rows = first.rows;
    for (let start = 1001; start <= first.total; start += 1000) {
      rows = rows.concat((await sdotPage(cgg, day, start, Math.min(start + 999, first.total))).rows);
    }
    const bySerial = new Map();
    for (const r of rows) {
      const nis = r.AVG_NIS === '' ? NaN : Number(r.AVG_NIS);
      const hour = Number((r.MSRMT_HR || '').slice(11, 13));
      if (!Number.isFinite(nis) || !Number.isInteger(hour) || (r.MSRMT_HR || '').slice(0, 10) !== day) continue;
      if (!bySerial.has(r.SN)) bySerial.set(r.SN, []);
      bySerial.get(r.SN).push({ hour, nis });
    }
    return bySerial;
  })();
  noiseCache.set(key, { expires: Date.now() + NOISE_CACHE_MS, promise });
  promise.catch(() => noiseCache.delete(key));    // 실패한 날은 다음에 다시 부른다
  return promise;
}

function avg1(xs) { return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null; }

// 위치 → 소음 값이 있는 가장 가까운 센서의 최근 7일 낮·밤 평균. 위치·결과는 저장하지 않는다(POST 본문).
app.post('/api/noise', async (req, res) => {
  const from = validLatLng(req.body);
  if (!from) return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  if (!process.env.SEOUL_API_KEY || process.env.SEOUL_ALLOW_HTTP !== 'true') {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '소음 자료 설정이 아직 없어요.' });
  }
  const source = { name: '서울 열린데이터광장 스마트서울 도시데이터 센서(S-DoT) 환경정보', is_sample: false };
  const locationSource = { name: SDOT.source.name, downloaded_at: SDOT.source.downloaded_at };

  const ranked = SDOT.sensors
    .map(s => ({ ...s, distance_m: Math.round(distanceM(from.lat, from.lng, s.lat, s.lng)) }))
    .sort((a, b) => a.distance_m - b.distance_m);
  const nearestM = ranked.length ? ranked[0].distance_m : null;
  const candidates = ranked.filter(s => s.distance_m <= NOISE_MAX_M && GU_EN[s.gu]);
  if (!candidates.length) {
    return res.json({ status: 'none', reason: 'far', nearest_m: nearestM, max_m: NOISE_MAX_M, source, location_source: locationSource });
  }

  const days = recentDays(NOISE_DAYS);
  try {
    for (const s of candidates) {
      const cgg = GU_EN[s.gu];
      const perDay = await Promise.allSettled(days.map(d => loadGuDay(cgg, d)));
      if (perDay.every(p => p.status === 'rejected')) throw perDay[0].reason;
      const serials = [s.serial, ...s.prev_serials];       // 시리얼이 바뀐 센서는 예전 시리얼로도 맞춘다
      const dayVals = [], nightVals = [], usedDays = [];
      perDay.forEach((p, i) => {
        if (p.status !== 'fulfilled') return;
        let any = false;
        for (const sn of serials) {
          for (const v of p.value.get(sn) || []) {
            any = true;
            if (NIGHT_HOURS.includes(v.hour)) nightVals.push(v.nis);
            else if (v.hour >= DAY_FROM && v.hour <= DAY_TO) dayVals.push(v.nis);
          }
        }
        if (any) usedDays.push(days[i]);
      });
      if (!dayVals.length && !nightVals.length) continue;  // 소음 값이 비어 있는 센서는 건너뛴다
      return res.json({
        status: 'ok',
        day_avg_db: avg1(dayVals), night_avg_db: avg1(nightVals),
        day_hours: dayVals.length, night_hours: nightVals.length,
        sensor: { serial: s.serial, gu: s.gu, distance_m: s.distance_m },
        skipped_sensors: candidates.indexOf(s),
        period: { from: usedDays[0], to: usedDays[usedDays.length - 1], days: usedDays.length },
        hours: { day: `${String(DAY_FROM).padStart(2, '0')}~${DAY_TO + 1}시`, night: '22~24시' },
        source: { ...source, as_of: `${usedDays[0]}~${usedDays[usedDays.length - 1]} 측정, ${nowKst()} 조회` },
        location_source: locationSource
      });
    }
    return res.json({ status: 'none', reason: 'no_values', nearest_m: nearestM, max_m: NOISE_MAX_M, source, location_source: locationSource });
  } catch (err) {
    console.error('S-DoT 소음 조회 실패:', err.code || err.name);
    return res.status(502).json({ error: 'SDOT_ERROR', message: '소음 자료를 불러오지 못했어요. 잠시 뒤 다시 해 주세요.' });
  }
});

/* ---------- AI 동네 요약 (OpenAI) ---------- */
// - 숫자는 코드가 계산한 값만 넘기고, AI 답에 나온 숫자는 코드가 넘긴 값과 대조한다(CLAUDE.md).
// - 사용자가 쓴 메모·주소·학교 이름은 받지도, 보내지도, 로그에 남기지도 않는다.
//   화면이 보낸 값 중 아래에서 정한 수치 항목만 골라 쓰고 나머지는 버린다.
// 공식 문서: OpenAI API reference — POST https://api.openai.com/v1/chat/completions
//   요청: model, messages[{ role: 'developer' | 'user', content }] / 응답: choices[0].message.content
const fsSync = require('fs');
const SUMMARY_PROMPT = fsSync.readFileSync(path.join(__dirname, 'prompts', 'neighborhood-summary.md'), 'utf8');
const BANNED_WORDS = /위험|안전|치안|범죄|우범|무섭|위협/;
const FACILITY_KO = { mart: '마트', convenience: '편의점', daiso: '다이소', oliveyoung: '올리브영',
                      studycafe: '스터디카페', printcafe: '프린트카페', laundry: '세탁소', pharmacy: '약국' };

function cleanNum(v) { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 1e8 ? Math.round(n * 10) / 10 : undefined; }
function cleanStr(v, max) { return typeof v === 'string' ? v.replace(/[\r\n\t]/g, ' ').trim().slice(0, max) : undefined; }
function pruned(obj) {
  // 값이 없는 항목은 지운다 (입력에 없는 항목 = 자료 없음)
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v === undefined || v === null) delete obj[k];
    else if (typeof v === 'object' && !Array.isArray(v)) { pruned(v); if (!Object.keys(v).length) delete obj[k]; }
  }
  return obj;
}

// 화면이 보낸 수치 → AI에 넘길 한국어 항목 (정한 항목만)
function toFacts(snap) {
  if (!snap || typeof snap !== 'object') return null;
  const f = {
    '동네': cleanStr(snap.label, 20),
    '원룸 월세 중간값(만 원)': cleanNum(snap.rent_median),
    '원룸 보증금 중간값(만 원)': cleanNum(snap.deposit_median),
    '원룸 계약 건수': cleanNum(snap.rent_count),
    '가까운 편의시설 도보(분)': {},
    '가까운 지하철역': { '이름': cleanStr(snap.subway?.name, 20), '도보(분)': cleanNum(snap.subway?.walk_min), '직선거리(m)': cleanNum(snap.subway?.distance_m) },
    '가까운 버스정류장': { '도보(분)': cleanNum(snap.bus?.walk_min), '직선거리(m)': cleanNum(snap.bus?.distance_m) },
    '학교·직장까지': { '대중교통(분)': cleanNum(snap.commute?.minutes), '환승(회)': cleanNum(snap.commute?.transfers),
                       '한 달 교통비(원)': cleanNum(snap.commute?.monthly_won), '주 횟수(일)': cleanNum(snap.commute?.days) },
    '소음(dB)': { '낮 평균': cleanNum(snap.noise?.day), '밤 평균(22~24시)': cleanNum(snap.noise?.night) }
  };
  for (const [type, ko] of Object.entries(FACILITY_KO)) f['가까운 편의시설 도보(분)'][ko] = cleanNum(snap.facilities?.[type]);
  return pruned(f);
}

// 넘긴 자료에서 허용할 숫자를 모은다.
//  - plain: 단위 없이 쓴 숫자 (항목 이름·이름 안의 숫자 포함)
//  - withUnit: '60만', '1분', '58dB', '64500원' 처럼 단위가 붙은 숫자 — 항목 단위와 같아야 한다
//    (그래서 '2만 원 싸요'처럼 AI가 계산한 차이는 '2'가 다른 곳에 있어도 걸러진다)
const UNIT_OF_KEY = [[/\(만 원\)/, '만'], [/\(분\)/, '분'], [/\(m\)/, 'm'], [/\(원\)/, '원'], [/\(회\)/, '회'], [/\(일\)/, '일'], [/건수/, '건']];
const OUT_UNITS = '만|분|dB|km|m|원|회|일|호선|시|건|%|층';
function allowedNumbers(value, unit = null, acc = { plain: new Set(), withUnit: new Set() }) {
  const addText = str => {
    const t = String(str);
    (t.match(/\d+(?:\.\d+)?/g) || []).forEach(n => acc.plain.add(String(Number(n))));
    for (const m of t.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${OUT_UNITS})`, 'g'))) acc.withUnit.add(String(Number(m[1])) + m[2]);
  };
  if (Array.isArray(value)) value.forEach(v => allowedNumbers(v, unit, acc));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      addText(k);
      const u = (UNIT_OF_KEY.find(([re]) => re.test(k)) || [])[1] || (k.startsWith('소음') ? 'dB' : unit);
      allowedNumbers(v, u, acc);
    }
  } else if (value !== undefined && value !== null) {
    addText(value);
    if (typeof value === 'number' && unit) acc.withUnit.add(String(value) + unit);
  }
  return acc;
}

function checkSummary(text, allowed, hasOthers) {
  if (!text) return '빈 답';
  if (text.length > 200) return '너무 긺';
  if (BANNED_WORDS.test(text)) return '단정 표현';
  if (!hasOthers && /후보/.test(text)) return '비교할 후보가 없는데 비교함';
  const t = text.replace(/(\d),(?=\d{3})/g, '$1');                 // 64,500 → 64500
  for (const m of t.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${OUT_UNITS})?`, 'g'))) {
    const n = String(Number(m[1]));
    if (m[2] ? !allowed.withUnit.has(n + m[2]) : !allowed.plain.has(n)) return '넘기지 않은 숫자';
  }
  return null;
}

// AI가 두 번 다 실패했을 때 코드가 만드는 기본 문장
function fallbackSummary(f) {
  const parts = [];
  if (f['원룸 월세 중간값(만 원)'] != null) parts.push(`원룸 월세 중간값 ${f['원룸 월세 중간값(만 원)']}만 원`);
  if (f['가까운 지하철역']?.['도보(분)'] != null) parts.push(`지하철 ${f['가까운 지하철역']['도보(분)']}분`);
  if (f['가까운 버스정류장']?.['도보(분)'] != null) parts.push(`버스 ${f['가까운 버스정류장']['도보(분)']}분`);
  if (f['학교·직장까지']?.['대중교통(분)'] != null) parts.push(`학교·직장 ${f['학교·직장까지']['대중교통(분)']}분`);
  if (f['학교·직장까지']?.['한 달 교통비(원)'] != null) parts.push(`한 달 교통비 약 ${f['학교·직장까지']['한 달 교통비(원)'].toLocaleString('ko-KR')}원`);
  if (f['소음(dB)']?.['밤 평균(22~24시)'] != null) parts.push(`밤 소음 ${f['소음(dB)']['밤 평균(22~24시)']}dB`);
  return parts.length ? parts.join(' · ') : '아직 정리할 수치가 없어요.';
}

async function askOpenAI(input) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL,
      messages: [
        { role: 'developer', content: SUMMARY_PROMPT },
        { role: 'user', content: JSON.stringify(input) }
      ]
    }),
    signal: AbortSignal.timeout(30000)
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) { const err = new Error('OPENAI_ERROR'); err.status = res.status; err.code = body?.error?.code; throw err; }
  return (body?.choices?.[0]?.message?.content || '').replace(/\s+/g, ' ').trim();
}

app.post('/api/summary', async (req, res) => {
  const target = toFacts(req.body?.target);
  if (!target || Object.keys(target).length <= 1) {
    return res.status(400).json({ error: 'NO_FACTS', message: '요약할 수치가 아직 없어요. 정보가 다 뜬 뒤에 눌러 주세요.' });
  }
  const others = (Array.isArray(req.body?.others) ? req.body.others : []).slice(0, 2).map(toFacts).filter(Boolean);
  const input = { '이 후보': target, '다른 저장 후보': others };
  const allowed = allowedNumbers(input);
  const fallback = fallbackSummary(target);

  if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) {
    return res.json({ text: fallback, by: 'code', reason: 'AI 설정이 없어 기본 문장으로 보여 줘요.' });
  }
  // 한 번 만들고, 검사에 걸리면 한 번 더. 또 걸리면 코드가 만든 기본 문장.
  const problems = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const text = await askOpenAI(input);
      const problem = checkSummary(text, allowed, others.length > 0);
      if (!problem) return res.json({ text, by: 'ai', attempts: attempt });
      problems.push(problem);
    } catch (err) {
      console.error('AI 요약 실패:', err.status || err.name, err.code || '');   // 입력 내용은 남기지 않는다
      problems.push('AI 호출 실패');
    }
  }
  console.error('AI 요약 검사 통과 못 함:', problems.join(', '));
  const reason = problems.every(p => p === 'AI 호출 실패')
    ? 'AI 요약을 만들지 못해 기본 문장으로 보여 줘요.'
    : 'AI 요약이 검사를 통과하지 못해 기본 문장으로 보여 줘요.';
  return res.json({ text: fallback, by: 'code', reason });
});

/* ---------- 장소 후보 검색 (집 주소·주요 장소 고르기) ---------- */
// 엔터 한 번에 첫 결과로 정하지 않고, 후보를 여러 개 보여 주고 사용자가 고르게 한다.
// 공식 문서: 카카오 로컬 — 주소 검색(size 최대 30), 키워드 검색(size 최대 15). 결과는 저장하지 않는다.
const PLACE_SEARCH_MAX = 6;
app.post('/api/place-search', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!query || query.length > MAX_QUERY_LENGTH) return res.status(400).json({ error: 'BAD_QUERY', message: '이름이나 주소를 입력해 주세요.' });
  if (!process.env.KAKAO_REST_API_KEY) return res.status(500).json({ error: 'CONFIG_MISSING', message: '위치 검색 설정이 아직 없어요.' });
  const get = async (kind, size) => {
    const url = `${KAKAO_LOCAL}/${kind}.json?` + new URLSearchParams({ query, size: String(size) });
    const r = await fetch(url, { headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) { const err = new Error('KAKAO_ERROR'); err.status = r.status; throw err; }
    return (await r.json()).documents || [];
  };
  try {
    const [addrs, places] = await Promise.all([get('address', 3), get('keyword', 6)]);
    const list = [];
    addrs.forEach(d => list.push({
      name: d.road_address?.address_name || d.address_name,
      sub: d.road_address ? d.address_name : '주소',
      lat: Number(d.y), lng: Number(d.x),
      label: d.road_address?.address_name || d.address_name, source: '카카오 로컬 API(주소 검색)'
    }));
    places.forEach(d => list.push({
      name: d.place_name,
      sub: d.road_address_name || d.address_name,
      lat: Number(d.y), lng: Number(d.x),
      place_name: d.place_name, label: d.road_address_name || d.address_name, source: '카카오 로컬 API(키워드 검색)'
    }));
    res.json({ results: list.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng)).slice(0, PLACE_SEARCH_MAX) });
  } catch (err) {
    return kakaoFailed(res, err);
  }
});

/* ---------- 주요 장소까지 도보 (카카오 도보 경로, 실시간) ---------- */
// 공식 문서: developers.kakao.com/docs/ko/kakaomap/rest-api (도보 경로 조회)
//   GET https://dapi.kakao.com/v2/routing/walk  start_x,start_y,end_x,end_y
//   응답: status, route.properties.totalDistance(m)·totalTime(초)·landingUrl
const WALK_MESSAGES = {
  SAME_POINT: '집과 같은 위치예요.',
  TOO_FAR_AWAY: '걸어가기에는 너무 멀어요.',
  START_LINK_NOT_FOUND: '집 근처 길을 찾지 못했어요.',
  END_LINK_NOT_FOUND: '도착지 근처 길을 찾지 못했어요.'
};
app.post('/api/walk-route', async (req, res) => {
  const from = validLatLng(req.body?.from), to = validLatLng(req.body?.to);
  if (!from || !to) return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  if (!process.env.KAKAO_REST_API_KEY) return res.status(500).json({ error: 'CONFIG_MISSING', message: '경로 검색 설정이 아직 없어요.' });
  try {
    const url = 'https://dapi.kakao.com/v2/routing/walk?' + new URLSearchParams({
      start_x: String(from.lng), start_y: String(from.lat), end_x: String(to.lng), end_y: String(to.lat)
    });
    const r = await fetch(url, { headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { const err = new Error('KAKAO_ERROR'); err.status = r.status; throw err; }
    const body = await r.json();
    if (body.status !== 'OK' || !body.route) {
      return res.status(404).json({ error: 'NO_ROUTE', status: body.status, message: WALK_MESSAGES[body.status] || '도보 경로를 찾지 못했어요.' });
    }
    const pr = body.route.properties;
    res.json({
      total_time_min: Math.max(1, Math.round(pr.totalTime / 60)),   // 초 → 분 (코드가 계산)
      distance_m: pr.totalDistance,
      landing_url: pr.landingUrl || null,
      source: { name: '카카오 도보 경로(실시간)', as_of: `${nowKst()} 조회`, is_sample: false }
    });
  } catch (err) {
    console.error('카카오 도보 경로 실패:', err.status || err.name);
    return res.status(502).json({ error: 'KAKAO_ERROR', message: '도보 경로 검색이 잠시 안 돼요.' });
  }
});

/* ---------- 학교·직장까지 대중교통 (카카오 대중교통 경로, 실시간) ---------- */
// 공식 문서: developers.kakao.com/docs/ko/kakaomap/rest-api (대중교통 경로 조회)
const ROUTE_MESSAGES = {
  EQUAL_POINTS: '집과 같은 위치라서 경로를 찾을 수 없어요.',
  NO_RESULTS: '대중교통 경로를 찾지 못했어요. 걸어서 갈 만큼 가깝거나, 대중교통으로 가기 어려운 곳일 수 있어요.',
  STARTNODES_NULL: '집 근처에서 탈 수 있는 대중교통을 찾지 못했어요.',
  ENDNODES_NULL: '도착지 근처에서 내릴 수 있는 대중교통을 찾지 못했어요.',
  INVALID_REQUEST: '경로를 찾지 못했어요. 장소를 다시 입력해 주세요.'
};

function validLatLng(p) {
  const lat = Number(p?.lat), lng = Number(p?.lng);
  return (lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132) ? { lat, lng } : null;
}

// 경로 단계 → 'BUS 7738', '3호선' 같은 짧은 이름 (걷는 단계는 뺀다)
function legSummary(step) {
  const p = step.properties || {};
  if (p.type !== 'BUS' && p.type !== 'SUBWAY') return null;
  const names = (p.vehicles || []).map(v => v.name).filter(Boolean);
  return { type: p.type, names };
}

// 위치·결과는 저장하지 않는다(POST 본문으로 받음)
app.post('/api/transit-route', async (req, res) => {
  const from = validLatLng(req.body?.from), to = validLatLng(req.body?.to);
  if (!from || !to) return res.status(400).json({ error: 'BAD_LOCATION', message: '위치가 올바르지 않아요.' });
  if (!process.env.KAKAO_REST_API_KEY) {
    return res.status(500).json({ error: 'CONFIG_MISSING', message: '경로 검색 설정이 아직 없어요.' });
  }

  try {
    const url = 'https://dapi.kakao.com/v2/routing/publictraffic?' + new URLSearchParams({
      start_x: String(from.lng), start_y: String(from.lat),   // x = 경도, y = 위도
      end_x: String(to.lng), end_y: String(to.lat)
    });
    const kres = await fetch(url, {
      headers: { Authorization: `KakaoAK ${process.env.KAKAO_REST_API_KEY}` },
      signal: AbortSignal.timeout(8000)
    });
    if (!kres.ok) { const err = new Error('KAKAO_ERROR'); err.status = kres.status; throw err; }
    const body = await kres.json();

    if (body.status !== 'OK' || !Array.isArray(body.routes) || !body.routes.length) {
      return res.status(404).json({
        error: 'NO_ROUTE', status: body.status,
        message: ROUTE_MESSAGES[body.status] || '대중교통 경로를 찾지 못했어요.'
      });
    }

    // 여러 경로 중 가장 빨리 가는 것 하나를 코드가 고른다
    const best = body.routes.reduce((a, b) => (b.properties.totalTime < a.properties.totalTime ? b : a));
    const bp = best.properties;
    res.json({
      total_time_min: Math.round(bp.totalTime / 60),        // 초 → 분
      transfers: bp.transfers,
      fare_won: bp.fare && Number.isFinite(bp.fare.value) ? bp.fare.value : null,
      route_type: bp.type,
      legs: (best.steps || []).map(legSummary).filter(Boolean),
      route_count: body.routes.length,
      landing_url: body.properties?.landingURL || null,
      source: { name: '카카오 대중교통 경로(실시간)', as_of: `${nowKst()} 조회`, is_sample: false }
    });
  } catch (err) {
    console.error('카카오 대중교통 경로 실패:', err.status || err.name);
    return res.status(502).json({ error: 'KAKAO_ERROR', message: '경로 검색이 잠시 안 돼요. 잠시 뒤 다시 해 주세요.' });
  }
});

// 로컬(npm run dev / npm start)에서 직접 실행할 때만 포트를 연다.
// Vercel은 이 파일을 불러와 아래 export 한 app을 함수로 돌린다(공식 문서: Express on Vercel).
// 화면 파일은 Vercel에서는 express.static 대신 public/ 을 CDN이 그대로 내보낸다.
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`동네 미리보기 서버가 켜졌어요: http://localhost:${PORT}`);
  });
}

module.exports = app;
