/* 화면은 데이터를 이 파일의 함수로만 받습니다.
 * - 동네 정보 카드(편의시설·교통·숫자): 아직 useMock = true 로 예시 데이터(sample-data.js)
 * - 위치 검색·지도 설정: 실제 서버(/api/...) 호출 */
(function () {
  var useMock = true;

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function notReady() {
    return Promise.reject(new Error('서버 연결은 아직 만들지 않았습니다.'));
  }

  // 동네 하나의 정보 (편의시설·교통·숫자 정보) — 아직 예시 데이터
  function getAreaInfo(areaId) {
    if (!useMock) return notReady();
    var info = window.SAMPLE_DATA.area_info[areaId];
    if (!info) return Promise.reject(new Error('동네 정보를 찾을 수 없어요.'));
    return Promise.resolve(copy(info));
  }

  // 주소 하나의 동네 정보
  // 주소는 결과를 만드는 데만 쓰고 어디에도 저장하지 않는다.
  // 예시 데이터 단계에서는 주소와 상관없이 같은 값을 돌려준다.
  function getPlaceInfo(address) {
    if (!useMock) return notReady();
    return Promise.resolve(copy(window.SAMPLE_DATA.address_info));
  }

  /* ---------- 실제 서버 호출 (카카오는 서버를 거쳐 부른다) ---------- */

  // 지도용 설정 (카카오 JS 키)
  function getConfig() {
    return fetch('/api/config').then(function (res) {
      if (!res.ok) throw new Error('지도 설정을 불러오지 못했어요.');
      return res.json();
    });
  }

  // 주소·장소 이름 → 위치. 주소가 URL에 남지 않게 POST 본문으로 보낸다.
  // 못 찾으면 { notFound: true } 를 돌려준다.
  function geocode(query) {
    return fetch('/api/geocode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query })
    }).then(function (res) {
      if (res.status === 404) return { notFound: true };
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '위치 검색이 잠시 안 돼요.');
        return body;
      });
    });
  }

  // 위치 → 종류마다 가까운 편의시설 (카카오 장소 검색, 실시간)
  // 위치가 URL·접속 기록에 남지 않게 POST 본문으로 보낸다.
  function getFacilities(lat, lng) {
    return fetch('/api/facilities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: lat, lng: lng })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '편의시설을 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 집 → 학교·직장 대중교통 경로 (카카오, 실시간). 위치는 POST 본문으로 보낸다.
  // 경로가 없으면 { noRoute: true, message } 를 돌려준다.
  function getTransitRoute(from, to) {
    return fetch('/api/transit-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (res.status === 404 && body.error === 'NO_ROUTE') return { noRoute: true, message: body.message };
        if (!res.ok) throw new Error(body.message || '경로를 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 위치 → 가까운 지하철역(카카오)·버스정류장(서울 열린데이터광장). 위치는 POST 본문으로 보낸다.
  function getTransitNearby(lat, lng) {
    return fetch('/api/transit-nearby', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: lat, lng: lng })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '대중교통 정보를 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 위치 → 그 법정동의 최근 6개월 월세 계약 평균 (국토교통부 전월세 실거래가). 위치는 POST 본문으로 보낸다.
  function getRent(lat, lng) {
    return fetch('/api/rent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: lat, lng: lng })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '월세 자료를 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 위치 → 가까운 S-DoT 센서의 최근 7일 낮·밤 소음 평균. 위치는 POST 본문으로 보낸다.
  function getNoise(lat, lng) {
    return fetch('/api/noise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: lat, lng: lng })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '소음 자료를 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 위치 → 반경 300m 안 술집 (카카오 장소 검색, 실시간). 위치는 POST 본문으로 보낸다.
  function getNightlife(lat, lng) {
    return fetch('/api/nightlife', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: lat, lng: lng })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '술집 자료를 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 후보 수치 → AI 한두 줄 요약. 수치만 보낸다(내 메모·입력한 주소는 보내지 않음).
  function getSummary(target, others) {
    return fetch('/api/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: target, others: others })
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || 'AI 요약을 만들지 못했어요.');
        return body;
      });
    });
  }

  // 이름·주소 → 후보 여러 개 (사용자가 고른다). 입력은 POST 본문으로 보낸다.
  function postJson(url, body, fallbackMsg) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) {
        return res.json().then(function (b) {
          if (res.status === 404 && b.error === 'NO_ROUTE') return { noRoute: true, message: b.message };
          if (!res.ok) throw new Error(b.message || fallbackMsg);
          return b;
        });
      });
  }
  function searchPlaces(query) { return postJson('/api/place-search', { query: query }, '장소를 찾지 못했어요.'); }
  function getWalkRoute(from, to) {
    return postJson('/api/walk-route', { from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } }, '도보 경로를 불러오지 못했어요.');
  }

  /* ---------- 닉네임 + PIN (선택) : 로그인 상태는 HttpOnly 쿠키라 화면 코드는 값을 볼 수 없다 ---------- */
  function sendJson(method, url, body) {
    return fetch(url, {
      method: method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (b) {
        if (!res.ok) { var e = new Error(b.message || '잠시 연결이 안 돼요.'); e.code = b.error; e.status = res.status; throw e; }
        return b;
      });
    });
  }
  function enterAccount(nickname, pin, create) { return sendJson('POST', '/api/auth/enter', { nickname: nickname, pin: pin, create: !!create }); }
  // 로그인 안 했으면 null
  function getMe() { return sendJson('GET', '/api/me').catch(function (e) { if (e.status === 401) return null; throw e; }); }
  function saveMyData(data) { return sendJson('PUT', '/api/me/data', { data: data }); }
  function logout() { return sendJson('POST', '/api/auth/logout'); }
  function deleteMe() { return sendJson('DELETE', '/api/me'); }

  function getJson(url) {
    return fetch(url).then(function (res) {
      if (res.status === 404) return res.json().then(function (body) {
        if (body.error === 'NOT_FOUND') return { notFound: true };
        throw new Error(body.message || '자료를 불러오지 못했어요.');
      });
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(body.message || '자료를 불러오지 못했어요.');
        return body;
      });
    });
  }

  // 동네 버튼 목록 (config/areas.js)
  function getAreas() {
    return getJson('/api/areas');
  }

  // 동네 버튼의 위치 (기준점, 없으면 임시 검색어로 그때그때 검색)
  function getAreaLocation(areaId) {
    return getJson('/api/areas/' + encodeURIComponent(areaId) + '/location');
  }

  window.Api = {
    searchPlaces: searchPlaces, getWalkRoute: getWalkRoute,
    enterAccount: enterAccount, getMe: getMe, saveMyData: saveMyData, logout: logout, deleteMe: deleteMe,
    getAreas: getAreas, getAreaLocation: getAreaLocation, getAreaInfo: getAreaInfo,
    getPlaceInfo: getPlaceInfo, getConfig: getConfig, geocode: geocode,
    getFacilities: getFacilities, getTransitRoute: getTransitRoute,
    getTransitNearby: getTransitNearby, getRent: getRent,
    getNoise: getNoise, getNightlife: getNightlife, getSummary: getSummary
  };
})();
