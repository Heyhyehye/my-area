// S-DoT 센서 설치 위치 파일(xlsx) → 작은 JSON 으로 바꾸기
//
// 출처: 서울 열린데이터광장 '스마트서울 도시데이터 센서(S-DoT) 환경정보'(OA-15969)
//       파일 '서울시 도시데이터 센서(S-DoT) 환경정보 설치 위치정보.xlsx'
//       https://data.seoul.go.kr/dataList/OA-15969/S/1/datasetView.do
//
// 쓰는 법:
//   1) 위 페이지에서 위치 파일을 내려받아 data/raw/sdot-locations.xlsx 로 둔다 (원본은 커밋하지 않음)
//   2) node scripts/convert-sdot-locations.js [내려받은 날짜 YYYY-MM-DD]
//   → data/sdot-sensors.json 이 만들어진다 (이 파일만 커밋)
//
// 새 라이브러리 없이 Node 기본 기능(fs, zlib)으로 xlsx(zip 안의 xml)를 직접 읽는다.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SRC = path.join(__dirname, '..', 'data', 'raw', 'sdot-locations.xlsx');
const OUT = path.join(__dirname, '..', 'data', 'sdot-sensors.json');

/* ---------- zip 읽기 (xlsx는 zip 파일) ---------- */
function readZip(buf) {
  // 끝부분의 '중앙 디렉터리 끝' 표시(0x06054b50)를 찾는다
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip 형식이 아니에요.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);           // 중앙 디렉터리 시작 위치
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 목록을 읽지 못했어요.');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    files[name] = { method, compSize, localOffset };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return function read(name) {
    const f = files[name];
    if (!f) return null;
    const lh = f.localOffset;                    // 각 파일 앞의 머리말 다음부터 실제 내용
    const start = lh + 30 + buf.readUInt16LE(lh + 26) + buf.readUInt16LE(lh + 28);
    const data = buf.subarray(start, start + f.compSize);
    if (f.method === 0) return data.toString('utf8');
    if (f.method === 8) return zlib.inflateRawSync(data).toString('utf8');
    throw new Error('지원하지 않는 압축 방식이에요: ' + f.method);
  };
}

/* ---------- xlsx 안의 xml 읽기 ---------- */
function unescapeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function readSharedStrings(xml) {
  if (!xml) return [];
  return (xml.match(/<si>[\s\S]*?<\/si>/g) || []).map(si =>
    unescapeXml((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')));
}

// 'B12' → 1 (0부터 센 열 번호)
function colIndex(ref) {
  const letters = ref.replace(/\d+/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function readRows(sheetXml, shared) {
  const rows = [];
  for (const rowXml of sheetXml.match(/<row[^>]*>[\s\S]*?<\/row>/g) || []) {
    const row = [];
    for (const c of rowXml.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
      const ref = (c.match(/ r="([A-Z]+\d+)"/) || [])[1];
      const type = (c.match(/ t="([^"]+)"/) || [])[1];
      let v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      if (type === 's' && v != null) v = shared[Number(v)];
      else if (type === 'inlineStr') v = ((c.match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1]) || '';
      else if (v != null) v = unescapeXml(v);
      row[ref ? colIndex(ref) : row.length] = v == null ? '' : String(v).trim();
    }
    rows.push(row);
  }
  return rows;
}

/* ---------- 변환 ---------- */
function main() {
  if (!fs.existsSync(SRC)) {
    console.error('위치 파일이 없어요: data/raw/sdot-locations.xlsx 에 내려받아 주세요.');
    process.exit(1);
  }
  const downloadedAt = process.argv[2] || new Date(fs.statSync(SRC).mtime.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const read = readZip(fs.readFileSync(SRC));
  const shared = readSharedStrings(read('xl/sharedStrings.xml'));
  const sheet = read('xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('첫 번째 시트를 찾지 못했어요.');
  const rows = readRows(sheet, shared);

  // 머리글 이름으로 열을 찾는다 (열 순서가 바뀌어도 되게)
  const header = rows[0].map(h => (h || '').replace(/\s+/g, ' '));
  const col = name => header.findIndex(h => h === name);
  const C = {
    serial: col('모델 시리얼(*)'), address: col('주소'), crs: col('좌표 구분코드'),
    lat: col('위도'), lng: col('경도'), prev1: col('변경 전 시리얼'), prev2: col('변경 전 시리얼(데이터 상 표기)')
  };
  for (const [k, v] of Object.entries(C)) if (v < 0) throw new Error('머리글을 찾지 못했어요: ' + k);

  // '변경 전 시리얼(데이터 상 표기)'는 예전 시리얼을 11자로 자른 값이라 여러 센서가 같은 값을 가질 수 있다.
  // 어느 센서인지 가릴 수 없는 값(2개 이상 센서가 같이 쓰는 값)은 맞춤 기준에서 뺀다.
  const aliasCount = {};
  rows.slice(1).forEach(r => { [r[C.prev1], r[C.prev2]].filter(Boolean).forEach(v => { aliasCount[v] = (aliasCount[v] || 0) + 1; }); });
  const ambiguous = Object.keys(aliasCount).filter(v => aliasCount[v] > 1);

  const sensors = [];
  const skipped = [];
  for (const r of rows.slice(1)) {
    const serial = r[C.serial];
    if (!serial) continue;
    const lat = Number(r[C.lat]), lng = Number(r[C.lng]);
    const gu = ((r[C.address] || '').match(/([가-힣]+구)(?:\s|$)/) || [])[1] || null;   // '서울특별시 종로구 …' → '종로구'
    if (!(lat > 33 && lat < 39 && lng > 124 && lng < 132) || r[C.crs] !== 'W84' || !gu) {
      skipped.push(serial);
      continue;
    }
    const prev = [r[C.prev1], r[C.prev2]].filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i && v !== serial && aliasCount[v] === 1);
    sensors.push({
      serial,
      prev_serials: prev,
      lat: Math.round(lat * 1e6) / 1e6,         // 소수 6자리(약 0.1m)면 충분
      lng: Math.round(lng * 1e6) / 1e6,
      gu
    });
  }

  const out = {
    source: {
      name: '서울 열린데이터광장 스마트서울 도시데이터 센서(S-DoT) 환경정보 — 설치 위치정보',
      dataset: 'OA-15969',
      url: 'https://data.seoul.go.kr/dataList/OA-15969/S/1/datasetView.do',
      file: '서울시 도시데이터 센서(S-DoT) 환경정보 설치 위치정보.xlsx',
      downloaded_at: downloadedAt,
      crs: 'WGS84',
      note: '주소에 자치구가 없는 서울 밖 센서는 뺐다. 여러 센서가 같이 쓰는 변경 전 시리얼(데이터 상 표기)은 맞춤 기준에서 뺐다.'
    },
    count: sensors.length,
    sensors
  };
  fs.writeFileSync(OUT, JSON.stringify(out) + '\n');

  const byGu = {};
  sensors.forEach(s => { byGu[s.gu] = (byGu[s.gu] || 0) + 1; });
  console.log(`센서 ${sensors.length}개를 data/sdot-sensors.json 에 저장했어요. (원본 행 ${rows.length - 1}개, 건너뜀 ${skipped.length}개)`);
  console.log(`자치구 ${Object.keys(byGu).length}곳, 변경 전 시리얼이 있는 센서 ${sensors.filter(s => s.prev_serials.length).length}개`);
  if (skipped.length) console.log('건너뛴 시리얼(서울 밖·좌표 이상):', skipped.join(', '));
  if (ambiguous.length) console.log('여러 센서가 같이 써서 뺀 변경 전 시리얼:', ambiguous.join(', '));
}

main();
