/* 첫 화면: 동네 버튼 또는 주소 검색 → 동네 정보 보기 → 후보로 저장 */
(function () {
  var NEAREST_FACILITY = 2;   // 편의시설 종류마다 보여 줄 개수
  var NEAREST_TRANSIT = 2;    // 버스정류장·지하철역 각각 보여 줄 개수
  var MAX_CANDIDATES = 3;
  var NO_DATA = '자료 없음';
  var NOT_FOUND_MSG = '주소를 찾지 못했어요. 도로명이나 건물 이름으로 적어 주세요';

  // 저장한 후보는 이 화면의 메모리에만 둔다(새로고침하면 사라짐).
  // CLAUDE.md: 사용자가 적은 장소는 DB·로그·파일에 저장하지 않는다.
  // current: 지금 보고 있는 것 { kind: 'area' | 'address', id, name }
  var DEFAULT_AREA_ID = 'sinchon-station';
  // lookupSeq: 버튼을 빨리 여러 번 눌렀을 때 늦게 온 옛 결과로 지도가 움직이지 않게 하는 번호
  // home: 지금 지도에 표시한 집 위치 { lat, lng } (못 찾았으면 null)
  // commute: 학교·직장 { dest: 찾은 위치, route: 경로 결과 } — 이 화면 메모리에만 둔다
  var state = { areas: [], current: null, candidates: [], lookupSeq: 0,
                home: null, commute: { dest: null, route: null }, commuteSeq: 0 };

  var el = {
    form: document.getElementById('address-form'),
    input: document.getElementById('address-input'),
    formMsg: document.getElementById('form-message'),
    result: document.getElementById('result'),
    areaButtons: document.getElementById('area-buttons'),
    resultKicker: document.getElementById('result-kicker'),
    resultName: document.getElementById('result-name'),
    sampleNote: document.getElementById('sample-note'),
    mapName: document.getElementById('map-name'),
    map: document.getElementById('map'),
    mapStatus: document.getElementById('map-status'),
    foundLabel: document.getElementById('found-label'),
    facilityNote: document.getElementById('facility-note'),
    transitNote: document.getElementById('transit-note'),
    stats: document.getElementById('stats'),
    facilities: document.getElementById('facilities'),
    transit: document.getElementById('transit'),
    saveBtn: document.getElementById('save-btn'),
    saveMsg: document.getElementById('save-message'),
    savedWrap: document.getElementById('saved'),
    savedList: document.getElementById('saved-list'),
    savedCount: document.getElementById('saved-count'),
    commuteForm: document.getElementById('commute-form'),
    commuteInput: document.getElementById('commute-input'),
    commuteDays: document.getElementById('commute-days'),
    commuteMsg: document.getElementById('commute-message'),
    commuteResult: document.getElementById('commute-result')
  };

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function sampleTag() {
    return make('span', 'tag-sample', '예시 데이터');
  }

  function sourceText(source) {
    if (!source) return '출처: ' + NO_DATA;
    return '출처: ' + (source.name || NO_DATA) + ' · 기준 시점: ' + (source.as_of || NO_DATA);
  }

  // 도보 시간이 짧은 순으로 n곳
  function nearest(places, n) {
    return (places || []).slice().sort(function (a, b) {
      return a.walk_min - b.walk_min;
    }).slice(0, n);
  }

  function placeList(places) {
    var ul = make('ul', 'place-list');
    if (!places.length) {
      ul.appendChild(make('li', 'no-data', NO_DATA));
      return ul;
    }
    places.forEach(function (p) {
      var li = make('li');
      var nameWrap = make('span', 'place-name', p.name);
      if (p.detail) nameWrap.appendChild(make('small', 'place-detail', ' ' + p.detail));
      li.appendChild(nameWrap);
      if (p.distance_m != null) {
        // 실제 데이터: 직선거리로 계산한 대략의 도보 시간 (계산은 서버 코드가 함)
        var time = make('span', 'place-time', '약 ' + p.walk_min + '분');
        time.appendChild(make('small', 'place-dist', '직선 ' + p.distance_m.toLocaleString('ko-KR') + 'm'));
        li.appendChild(time);
      } else {
        li.appendChild(make('span', 'place-time', '도보 ' + p.walk_min + '분'));
      }
      ul.appendChild(li);
    });
    return ul;
  }

  // 편의시설·교통 카드 하나: 제목 + 가까운 곳 목록 + 출처
  function placeCard(title, places, n, source, isSample) {
    var card = make('div', 'info-card');
    var head = make('div', 'card-head');
    head.appendChild(make('h4', 'info-title', title));
    if (isSample) head.appendChild(sampleTag());
    card.appendChild(head);
    card.appendChild(placeList(nearest(places, n)));
    card.appendChild(make('div', 'source', sourceText(source)));
    return card;
  }

  /* ---------- 숫자 정보 카드 ---------- */
  // 평균 월세 카드 (국토교통부 전월세 실거래가). data가 없으면 message를 보여 준다.
  function rentCard(data, message) {
    var card = make('div', 'stat-card');
    card.id = 'rent-card';
    var head = make('div', 'card-head');
    head.appendChild(make('span', 'stat-label', '평균 월세'));
    card.appendChild(head);

    if (!data) {
      card.appendChild(make('div', 'stat-value', NO_DATA));
      if (message) card.appendChild(make('div', 'stat-basis', message));
      card.appendChild(make('div', 'source', '출처: 국토교통부 전월세 실거래가'));
      return card;
    }

    var value = data.avg_monthly_rent == null ? NO_DATA : data.avg_monthly_rent.toLocaleString('ko-KR') + ' 만 원';
    card.appendChild(make('div', 'stat-value', value));
    if (data.count > 0) {
      card.appendChild(make('div', 'stat-sub', '평균 보증금 ' + data.avg_deposit.toLocaleString('ko-KR') + ' 만 원'));
    }
    card.appendChild(make('div', 'stat-basis',
      data.dong + ' 월세 계약 ' + data.count.toLocaleString('ko-KR') + '건 · ' + data.period.from + '~' + data.period.to + ' 계약'));
    card.appendChild(make('div', 'stat-basis',
      data.by_type.map(function (t) { return t.label + ' ' + t.count + '건'; }).join(' · ')));
    // 계약이 0건이면 '자료 없음'만, 1~9건이면 '참고만' 안내
    if (data.few && data.count > 0) card.appendChild(make('p', 'stat-warn', '계약이 적어 참고만 하세요'));
    if (data.failed_types.length) {
      card.appendChild(make('p', 'card-note', data.failed_types.join(', ') + ' 자료는 불러오지 못해서 빠졌어요.'));
    }
    card.appendChild(make('div', 'source', sourceText(data.source)));
    return card;
  }

  function setRentCard(data, message) {
    var old = document.getElementById('rent-card');
    var card = rentCard(data, message);
    if (old) old.replaceWith(card); else el.stats.insertBefore(card, el.stats.firstChild);
  }

  function loadRent(loc, seq) {
    setRentCard(null, '찾는 중…');
    return window.Api.getRent(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      setRentCard(data);
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      setRentCard(null, err.message);
    });
  }

  function renderStats(stats) {
    el.stats.textContent = '';
    el.stats.appendChild(rentCard(null, '찾는 중…'));
    stats.forEach(function (s) {
      var card = make('div', 'stat-card');
      var head = make('div', 'card-head');
      head.appendChild(make('span', 'stat-label', s.label));
      if (s.is_sample) head.appendChild(sampleTag());
      card.appendChild(head);

      var value = (s.value == null) ? NO_DATA : s.value.toLocaleString('ko-KR') + ' ' + s.unit;
      card.appendChild(make('div', 'stat-value', value));
      if (s.basis) card.appendChild(make('div', 'stat-basis', s.basis));
      card.appendChild(make('div', 'source', sourceText(s.source)));
      el.stats.appendChild(card);
    });
  }

  /* ---------- 편의시설 (카카오 장소 검색, 실시간) ---------- */
  var FACILITY_LABELS = ['마트', '편의점', '다이소', '올리브영', '스터디카페', '프린트카페', '세탁소'];

  function renderFacilities(groups) {
    el.facilities.textContent = '';
    groups.forEach(function (g) {
      el.facilities.appendChild(placeCard(g.label, g.places, NEAREST_FACILITY, g.source, g.is_sample));
    });
  }

  // 찾는 중이거나 위치를 못 찾았을 때: 종류마다 같은 문구를 보여 준다
  function renderFacilityMessage(text) {
    el.facilities.textContent = '';
    FACILITY_LABELS.forEach(function (label) {
      var card = make('div', 'info-card');
      var head = make('div', 'card-head');
      head.appendChild(make('h4', 'info-title', label));
      card.appendChild(head);
      var ul = make('ul', 'place-list');
      ul.appendChild(make('li', 'no-data', text));
      card.appendChild(ul);
      el.facilities.appendChild(card);
    });
  }

  // 위치 → 편의시설 카드와 지도 표시. seq: 그사이 다른 걸 눌렀으면 무시
  function loadFacilities(loc, seq) {
    renderFacilityMessage('찾는 중…');
    el.facilityNote.textContent = '';
    return window.Api.getFacilities(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      renderFacilities(data.facilities);
      el.facilityNote.textContent = '도보 시간은 ' + data.distance_basis + ' 기준이에요. 걷는 속도 시속 ' +
        data.walk_speed_kmh + 'km로 계산한 대략의 시간이라 실제 길로 걸으면 더 걸릴 수 있어요. ' +
        '반경 ' + (data.radius_m / 1000) + 'km 안에서 찾았어요.';
      window.MapView.showPlaces('facilities', data.facilities).catch(function () {});
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      renderFacilityMessage(NO_DATA);
      el.facilityNote.textContent = err.message;
    });
  }

  /* ---------- 학교·직장까지 (카카오 대중교통 경로) ---------- */
  var WEEKS_PER_MONTH = 4.3;

  function won(n) { return n.toLocaleString('ko-KR') + '원'; }

  // 집 위치가 바뀌면 등록한 학교·직장까지 경로를 다시 찾는다
  function setHome(loc) {
    state.home = loc ? { lat: loc.lat, lng: loc.lng } : null;
    if (state.commute.dest) loadCommuteRoute();
  }

  // 한 구간에 탈 수 있는 버스가 여럿이면 '버스 472·173 중 하나'
  function legText(leg) {
    var names = leg.names.join('·');
    if (leg.type !== 'BUS') return names;
    return '버스 ' + names + (leg.names.length > 1 ? ' 중 하나' : '');
  }

  function commuteStat(label, value) {
    var box = make('div', 'commute-stat');
    box.appendChild(make('span', 'commute-stat-label', label));
    box.appendChild(make('strong', 'commute-stat-value', value));
    return box;
  }

  // 한 달 예상 교통비 = 편도 요금 × 2(왕복) × 주 횟수 × 4.3주 (코드가 계산)
  function renderCommute() {
    var dest = state.commute.dest, route = state.commute.route;
    var box = el.commuteResult;
    box.textContent = '';
    if (!dest || !route) { box.hidden = true; return; }

    var head = make('div', 'card-head');
    head.appendChild(make('h4', 'info-title', '도착: ' + (dest.place_name || dest.label)));
    box.appendChild(head);
    if (dest.place_name) box.appendChild(make('p', 'commute-dest', dest.label));

    var stats = make('div', 'commute-stats');
    stats.appendChild(commuteStat('걸리는 시간', '약 ' + route.total_time_min + '분'));
    stats.appendChild(commuteStat('환승', route.transfers + '회'));
    stats.appendChild(commuteStat('편도 요금', route.fare_won == null ? NO_DATA : won(route.fare_won)));
    box.appendChild(stats);

    if (route.legs.length) box.appendChild(make('p', 'commute-legs', route.legs.map(legText).join(' → ')));

    var days = Number(el.commuteDays.value);
    var monthly = make('div', 'commute-monthly');
    monthly.appendChild(make('span', 'commute-stat-label', '한 달 예상 교통비'));
    if (route.fare_won == null) {
      monthly.appendChild(make('strong', 'commute-monthly-value', NO_DATA));
    } else {
      var total = Math.round(route.fare_won * 2 * days * WEEKS_PER_MONTH);
      monthly.appendChild(make('strong', 'commute-monthly-value', '약 ' + won(total)));
      monthly.appendChild(make('small', 'commute-formula',
        '편도 ' + won(route.fare_won) + ' × 2(왕복) × 주 ' + days + '일 × ' + WEEKS_PER_MONTH + '주'));
    }
    box.appendChild(monthly);

    box.appendChild(make('p', 'commute-note',
      '요금은 정가 기준이에요. 정기권이나 할인 요금은 반영하지 않았어요. ' +
      '경로 ' + route.route_count + '개 중 가장 빨리 가는 경로로 계산했어요.'));
    if (route.landing_url) {
      var link = make('a', 'commute-link', '카카오맵에서 경로 자세히 보기');
      link.href = route.landing_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      box.appendChild(link);
    }
    box.appendChild(make('div', 'source', sourceText(route.source)));
    box.hidden = false;
  }

  function loadCommuteRoute() {
    var seq = ++state.commuteSeq;
    var dest = state.commute.dest;
    state.commute.route = null;
    renderCommute();
    if (!state.home) {
      el.commuteMsg.textContent = '집 위치를 먼저 찾아야 경로를 볼 수 있어요.';
      return Promise.resolve();
    }
    el.commuteMsg.textContent = '경로를 찾는 중…';
    return window.Api.getTransitRoute(state.home, dest).then(function (route) {
      if (seq !== state.commuteSeq) return;
      if (route.noRoute) {
        el.commuteMsg.textContent = route.message;
        return;
      }
      el.commuteMsg.textContent = '';
      state.commute.route = route;
      renderCommute();
    }).catch(function (err) {
      if (seq !== state.commuteSeq) return;
      el.commuteMsg.textContent = err.message;
    });
  }

  el.commuteForm.addEventListener('submit', function (event) {
    event.preventDefault();   // 입력한 장소가 주소창(URL)에 남지 않게 한다
    var query = el.commuteInput.value.trim();
    if (!query) {
      el.commuteMsg.textContent = '학교나 직장 이름을 입력해 주세요.';
      el.commuteInput.focus();
      return;
    }
    var seq = ++state.commuteSeq;
    var btn = el.commuteForm.querySelector('button[type=submit]');
    btn.disabled = true;
    el.commuteMsg.textContent = '장소를 찾는 중…';
    window.Api.geocode(query).then(function (dest) {
      if (seq !== state.commuteSeq) return;
      if (dest.notFound) {
        el.commuteMsg.textContent = '장소를 찾지 못했어요. 학교·회사 이름이나 도로명 주소로 적어 주세요.';
        return;
      }
      state.commute.dest = dest;
      return loadCommuteRoute();
    }).catch(function (err) {
      if (seq !== state.commuteSeq) return;
      el.commuteMsg.textContent = err.message;
    }).then(function () {
      btn.disabled = false;
    });
  });

  // 주 횟수를 바꾸면 다시 부르지 않고 계산만 새로 한다
  el.commuteDays.addEventListener('change', renderCommute);

  function facilitiesNotAvailable() {
    setHome(null);
    renderFacilityMessage(NO_DATA);
    el.facilityNote.textContent = '위치를 찾지 못해서 편의시설을 찾을 수 없어요.';
    renderTransitMessage(NO_DATA);
    el.transitNote.textContent = '위치를 찾지 못해서 대중교통을 찾을 수 없어요.';
    setRentCard(null, '위치를 찾지 못해서 월세 자료를 찾을 수 없어요.');
    window.MapView.clearPlaces();
  }

  /* ---------- 가까운 대중교통 (지하철역: 카카오 / 버스정류장: 서울 열린데이터광장) ---------- */
  function transitCard(title, part, radiusText) {
    var card = placeCard(title, part.places, NEAREST_TRANSIT, part.source, false);
    var list = card.querySelector('.place-list');
    // 못 불러온 이유나 찾은 범위를 카드 안에 작게 적는다
    var note = part.error ? part.error : (part.places.length ? null : radiusText + ' 안에서 찾지 못했어요.');
    if (note) list.insertAdjacentElement('afterend', make('p', 'card-note', note));

    return card;
  }

  function renderTransitMessage(text) {
    el.transit.textContent = '';
    ['버스정류장', '지하철역'].forEach(function (label) {
      var card = make('div', 'info-card');
      var head = make('div', 'card-head');
      head.appendChild(make('h4', 'info-title', label));
      card.appendChild(head);
      var ul = make('ul', 'place-list');
      ul.appendChild(make('li', 'no-data', text));
      card.appendChild(ul);
      el.transit.appendChild(card);
    });
  }

  function loadTransit(loc, seq) {
    renderTransitMessage('찾는 중…');
    el.transitNote.textContent = '';
    return window.Api.getTransitNearby(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      el.transit.textContent = '';
      el.transit.appendChild(transitCard('버스정류장', data.bus, '반경 ' + data.bus.radius_m + 'm'));
      el.transit.appendChild(transitCard('지하철역', data.subway, '반경 ' + (data.subway.radius_m / 1000) + 'km'));
      el.transitNote.textContent = '도보 시간은 ' + data.distance_basis + ' 기준이에요(시속 ' + data.walk_speed_kmh + 'km로 계산).';
      window.MapView.showPlaces('transit', [
        { type: 'bus', label: '버스정류장', places: data.bus.places },
        { type: 'subway', label: '지하철역', places: data.subway.places }
      ]).catch(function () {});
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      renderTransitMessage(NO_DATA);
      el.transitNote.textContent = err.message;
    });
  }

  /* ---------- 정보 보여 주기 ---------- */
  function showInfo(current, info) {
    state.current = current;
    var isArea = current.kind === 'area';
    el.resultKicker.textContent = isArea ? '선택한 동네' : '검색한 주소';
    el.resultName.textContent = current.name;
    el.mapName.textContent = current.name;
    el.sampleNote.textContent = '평균 월세·편의시설·대중교통은 실제 데이터예요. 소음·경사도는 아직 예시 데이터라서 실제 동네 정보가 아니에요.';
    renderStats(info.stats);
    renderFacilityMessage('찾는 중…');
    renderTransitMessage('찾는 중…');
    renderAreaButtons();
    el.saveMsg.textContent = '';
    updateSaveButton();
  }

  /* ---------- 지도 ---------- */
  function foundText(loc) {
    var text = '찾은 위치: ' + (loc.place_name ? loc.place_name + ' · ' : '') + loc.label;
    return text + ' (출처: ' + loc.source + ')';
  }

  // 찾은 위치로 지도를 옮긴다. 결과는 화면에 보여 주기만 하고 저장하지 않는다.
  function moveMap(loc) {
    el.mapStatus.textContent = '';
    return window.MapView.show(el.map, loc.lat, loc.lng).catch(function (err) {
      el.mapStatus.textContent = err.message + ' 카카오 설정을 확인해 주세요.';
    });
  }

  /* ---------- 동네 버튼 ---------- */
  function renderAreaButtons() {
    el.areaButtons.textContent = '';
    state.areas.forEach(function (area) {
      var selected = !!state.current && state.current.kind === 'area' && state.current.id === area.id;
      var btn = make('button', 'area-btn', area.name);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.addEventListener('click', function () { selectArea(area); });
      el.areaButtons.appendChild(btn);
    });
  }

  // 동네 버튼: 정보 카드는 예시 데이터, 지도는 config/areas.js의 기준점(없으면 임시 검색어로 찾은 위치)
  function selectArea(area) {
    var seq = ++state.lookupSeq;
    el.formMsg.textContent = '';
    return window.Api.getAreaInfo(area.id).then(function (info) {
      showInfo({ kind: 'area', id: area.id, name: area.name }, info);
      el.foundLabel.textContent = '';
      el.mapStatus.textContent = '위치를 찾는 중…';
      return window.Api.getAreaLocation(area.id);
    }).then(function (loc) {
      if (seq !== state.lookupSeq) return;      // 그사이 다른 걸 눌렀으면 무시
      if (loc.notFound) {
        el.mapStatus.textContent = '‘' + area.name + '’ 위치를 찾지 못했어요.';
        facilitiesNotAvailable();
        return;
      }
      el.foundLabel.textContent = (loc.is_temporary ? '임시 위치(검색어 ‘' + loc.search_query + '’) · ' : '') + foundText(loc);
      moveMap(loc);
      setHome(loc);
      loadTransit(loc, seq);
      loadRent(loc, seq);
      return loadFacilities(loc, seq);
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      el.mapStatus.textContent = err.message;
      facilitiesNotAvailable();
    });
  }

  /* ---------- 주소 검색 ---------- */
  el.form.addEventListener('submit', function (event) {
    event.preventDefault();   // 주소가 주소창(URL)에 남지 않게 한다
    var address = el.input.value.trim();
    if (!address) {
      el.formMsg.textContent = '주소를 입력해 주세요.';
      el.input.focus();
      return;
    }
    var seq = ++state.lookupSeq;
    var submitBtn = el.form.querySelector('button[type=submit]');
    el.formMsg.textContent = '찾는 중…';
    submitBtn.disabled = true;

    var found;
    window.Api.geocode(address).then(function (loc) {
      if (seq !== state.lookupSeq) return;
      if (loc.notFound) {
        el.formMsg.textContent = NOT_FOUND_MSG;   // 지금 보던 화면은 그대로 둔다
        el.input.focus();
        return;
      }
      found = loc;
      return window.Api.getPlaceInfo(address).then(function (info) {
        if (seq !== state.lookupSeq) return;
        el.formMsg.textContent = '';
        showInfo({ kind: 'address', id: null, name: address }, info);   // 동네 버튼 선택은 풀린다
        el.foundLabel.textContent = foundText(found);
        moveMap(found);
        setHome(found);
        loadFacilities(found, seq);
        loadTransit(found, seq);
        loadRent(found, seq);
        // 휴대폰에서는 결과가 입력창 아래에 있으니 결과 쪽으로 옮겨 준다
        el.result.focus({ preventScroll: true });
        el.result.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      el.formMsg.textContent = err.message;
    }).then(function () {
      submitBtn.disabled = false;
    });
  });

  /* ---------- 후보로 저장 ---------- */
  function updateSaveButton() {
    var saved = !!state.current && state.candidates.indexOf(state.current.name) !== -1;
    el.saveBtn.textContent = saved ? '✓ 후보에 있어요' : '후보로 저장';
    el.saveBtn.disabled = saved;
  }

  function renderCandidates() {
    el.savedList.textContent = '';
    el.savedCount.textContent = state.candidates.length + ' / ' + MAX_CANDIDATES;
    el.savedWrap.hidden = state.candidates.length === 0;

    state.candidates.forEach(function (addr, i) {
      var li = make('li', 'saved-item');
      li.appendChild(make('span', 'saved-name', addr));
      var remove = make('button', 'link-btn', '빼기');
      remove.type = 'button';
      remove.setAttribute('aria-label', addr + ' 후보에서 빼기');
      remove.addEventListener('click', function () {
        state.candidates.splice(i, 1);
        el.saveMsg.textContent = '';
        renderCandidates();
        updateSaveButton();
      });
      li.appendChild(remove);
      el.savedList.appendChild(li);
    });
  }

  el.saveBtn.addEventListener('click', function () {
    if (!state.current || state.candidates.indexOf(state.current.name) !== -1) return;
    if (state.candidates.length >= MAX_CANDIDATES) {
      el.saveMsg.textContent = '후보는 ' + MAX_CANDIDATES + '곳까지 저장할 수 있어요. 하나를 빼고 저장해 주세요.';
      return;
    }
    state.candidates.push(state.current.name);
    el.saveMsg.textContent = '후보에 저장했어요.';
    renderCandidates();
    updateSaveButton();
  });

  /* ---------- 처음 들어왔을 때: '신촌역 앞'을 선택한 상태로 보여 준다 ---------- */
  window.Api.getAreas().then(function (areas) {
    state.areas = areas;
    var first = areas.filter(function (a) { return a.id === DEFAULT_AREA_ID; })[0] || areas[0];
    renderAreaButtons();
    if (first) return selectArea(first);
  }).catch(function (err) {
    el.formMsg.textContent = err.message;
  });
})();
