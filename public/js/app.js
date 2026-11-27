/* 첫 화면: 동네 버튼 또는 주소 검색 → 요약(핵심 숫자 4개) · 지도 · 자세히 → 후보로 저장
 * 데이터를 불러오는 방식(api.js)은 그대로 두고, 여기서는 보여 주는 방식만 정한다.
 * 숫자는 모두 서버 코드나 이 파일의 코드가 계산한다. */
(function () {
  var MAX_CANDIDATES = 3;
  var NO_DATA = '자료 없음';
  var LOADING = '…';
  var NOT_FOUND_MSG = '주소를 찾지 못했어요. 도로명이나 건물 이름으로 적어 주세요';
  var WEEKS_PER_MONTH = 4.3;
  var DEFAULT_AREA_ID = 'sinchon-station';
  var FACILITY_TYPES = [
    { type: 'mart', label: '마트' }, { type: 'convenience', label: '편의점' }, { type: 'daiso', label: '다이소' },
    { type: 'oliveyoung', label: '올리브영' }, { type: 'studycafe', label: '스터디카페' },
    { type: 'printcafe', label: '프린트카페' }, { type: 'laundry', label: '세탁소' }
  ];

  // 모든 상태는 이 화면의 메모리에만 둔다(새로고침하면 사라짐). 사용자가 적은 장소는 저장하지 않는다.
  // lookupSeq: 버튼을 빨리 여러 번 눌렀을 때 늦게 온 옛 결과를 무시하는 번호
  var state = {
    areas: [], current: null, candidates: [], lookupSeq: 0,
    home: null,                 // 지금 집 위치 { lat, lng }
    location: null,             // 찾은 위치 결과 (ⓘ에 보여 줄 설명)
    info: null,                 // 예시 데이터(소음·경사도)
    rent: { status: 'loading', data: null, message: '' },
    noise: { status: 'loading', data: null, message: '' },
    facilities: { status: 'loading', data: null, message: '' },
    transit: { status: 'loading', data: null, message: '' },
    commute: { dest: null, route: null, status: 'none', message: '' },
    commuteSeq: 0
  };

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    form: $('address-form'), input: $('address-input'), formMsg: $('form-message'),
    areaButtons: $('area-buttons'),
    commuteForm: $('commute-form'), commuteInput: $('commute-input'), commuteDays: $('commute-days'),
    commuteMsg: $('commute-message'),
    result: $('result'), resultKicker: $('result-kicker'), resultName: $('result-name'),
    saveBtn: $('save-btn'), saveMsg: $('save-message'),
    savedWrap: $('saved'), savedList: $('saved-list'), savedCount: $('saved-count'),
    kpiRent: $('kpi-rent'), kpiTime: $('kpi-time'), kpiFare: $('kpi-fare'), kpiNoise: $('kpi-noise'),
    map: $('map'), mapName: $('map-name'), mapStatus: $('map-status'),
    rentDetail: $('rent-detail'), stats: $('stats'),
    facilities: $('facilities'), transit: $('transit'), commuteResult: $('commute-result'),
    infoLocation: $('info-location'), infoNumbers: $('info-numbers'),
    infoFacilities: $('info-facilities'), infoTransit: $('info-transit'),
    sourceList: $('source-list')
  };

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function sampleTag() { return make('span', 'tag-sample', '예시 데이터'); }
  function won(n) { return n.toLocaleString('ko-KR') + '원'; }
  function num(n) { return n.toLocaleString('ko-KR'); }
  function sourceLine(source) {
    if (!source) return NO_DATA;
    return (source.name || NO_DATA) + ' · 기준 시점: ' + (source.as_of || NO_DATA);
  }

  /* =========================================================
   * ⓘ 버튼: 누르면 섹션의 출처·기준 시점·계산 방식이 펼쳐진다
   * ========================================================= */
  document.querySelectorAll('.info-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var box = $(btn.getAttribute('data-info'));
      var open = box.hidden;
      box.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  });

  // lines: [ [굵은 앞말, 설명], ... ]
  function setInfo(box, lines) {
    box.textContent = '';
    lines.forEach(function (l) {
      var p = make('p');
      if (l[0]) { p.appendChild(make('b', null, l[0])); p.appendChild(document.createTextNode(' ')); }
      p.appendChild(document.createTextNode(l[1]));
      box.appendChild(p);
    });
  }

  /* =========================================================
   * 요약: 핵심 숫자 4개
   * ========================================================= */
  function kpi(box, label, value, sub, extra) {
    box.textContent = '';
    var lab = make('span', 'kpi-label', label + ' ');
    if (extra && extra.sample) lab.appendChild(sampleTag());
    box.appendChild(lab);
    if (value != null) box.appendChild(make('strong', 'kpi-value' + (extra && extra.small ? ' kpi-value-sm' : ''), value));
    if (sub) box.appendChild(make('span', 'kpi-sub', sub));
    if (extra && extra.button) box.appendChild(extra.button);
  }

  function dbText(v) { return v == null ? '–' : String(v); }
  function distText(m) { return m >= 1000 ? (m / 1000).toFixed(1) + 'km' : m + 'm'; }
  function noiseNoneText(d) {
    if (d.reason === 'far' && d.nearest_m != null) return '가장 가까운 센서가 ' + distText(d.nearest_m) + ' 떨어져 있어요';
    return d.max_m / 1000 + 'km 안 센서에 소음 값이 없어요';
  }

  function registerButton() {
    var b = make('button', 'btn btn-soft btn-small', '학교 등록하기');
    b.type = 'button';
    b.addEventListener('click', function () {
      el.commuteInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.commuteInput.focus({ preventScroll: true });
    });
    return b;
  }

  function monthlyFare(route) {
    return Math.round(route.fare_won * 2 * Number(el.commuteDays.value) * WEEKS_PER_MONTH);
  }

  function renderKpis() {
    // 평균 월세
    // 평균 월세: 원룸(33㎡ 이하) 기준이 메인
    var r = state.rent;
    if (r.status === 'loading') kpi(el.kpiRent, '원룸 평균 월세', LOADING);
    else if (r.status === 'error' || !r.data || r.data.oneroom.rent.avg == null) {
      kpi(el.kpiRent, '원룸 평균 월세', NO_DATA, r.data ? r.data.dong + ' 원룸 계약 0건' : null);
    } else {
      var o = r.data.oneroom;
      kpi(el.kpiRent, '원룸 평균 월세', num(o.rent.avg) + '만 원',
        '중간값 ' + num(o.rent.median) + '만 · ' + num(o.count) + '건' + (o.few ? ' · 참고만' : ''));
    }

    // 학교·직장까지 / 한 달 교통비
    var c = state.commute;
    if (c.status === 'none') {
      kpi(el.kpiTime, '학교·직장까지', null, null, { button: registerButton() });
      kpi(el.kpiFare, '한 달 교통비', '—', '학교를 등록하면 보여요');
    } else if (c.status === 'loading') {
      kpi(el.kpiTime, '학교·직장까지', LOADING);
      kpi(el.kpiFare, '한 달 교통비', LOADING);
    } else if (c.status === 'ok') {
      kpi(el.kpiTime, '학교·직장까지', '약 ' + c.route.total_time_min + '분', '환승 ' + c.route.transfers + '회');
      if (c.route.fare_won == null) kpi(el.kpiFare, '한 달 교통비', NO_DATA);
      else kpi(el.kpiFare, '한 달 교통비', '약 ' + won(monthlyFare(c.route)), '주 ' + el.commuteDays.value + '일 왕복 · 정가');
    } else {
      kpi(el.kpiTime, '학교·직장까지', '경로 없음', c.message ? '아래 교통에서 확인' : null);
      kpi(el.kpiFare, '한 달 교통비', '—');
    }

    // 소음 (아직 예시 데이터)
    // 소음 (S-DoT 센서, 최근 7일 낮·밤 평균)
    var n = state.noise;
    if (n.status === 'loading') kpi(el.kpiNoise, '소음', LOADING);
    else if (n.status === 'error') kpi(el.kpiNoise, '소음', NO_DATA, n.message);
    else if (n.data.status !== 'ok') kpi(el.kpiNoise, '소음', '근처 측정값 없음', noiseNoneText(n.data), { small: true });
    else {
      kpi(el.kpiNoise, '소음', '낮 ' + dbText(n.data.day_avg_db) + ' · 밤 ' + dbText(n.data.night_avg_db),
        'dB · 센서까지 ' + distText(n.data.sensor.distance_m), { small: true });
    }
  }

  /* =========================================================
   * 숫자 자세히: 평균 월세 + 소음·경사도(예시)
   * ========================================================= */
  function renderNumbers() {
    var box = el.rentDetail;
    box.textContent = '';
    var r = state.rent;
    if (r.status === 'loading') {
      box.appendChild(make('div', 'kpi-label', '평균 월세'));
      box.appendChild(make('p', 'rent-meta', '찾는 중…'));
    } else if (r.status === 'error' || !r.data) {
      box.appendChild(make('div', 'kpi-label', '평균 월세'));
      box.appendChild(make('strong', 'kpi-value', NO_DATA));
      if (r.message) box.appendChild(make('p', 'rent-meta', r.message));
    } else {
      var d = r.data, o = d.oneroom, all = d.all;
      var period = d.period.from + '~' + d.period.to.slice(5);   // 2026.05~10

      // 기준 한 줄: '창천동 전체 · 2026.05~10 · 원룸(33㎡ 이하) N건'
      box.appendChild(make('p', 'rent-basis',
        d.dong + ' 전체 · ' + period + ' · 원룸(' + o.max_area_m2 + '㎡ 이하) ' + num(o.count) + '건'));

      if (o.count === 0) {
        box.appendChild(make('strong', 'kpi-value', '원룸 ' + NO_DATA));
      } else {
        // 쉬운 한 줄 요약 (중간값으로, 코드가 만든 문장)
        if (!o.few) {
          box.appendChild(make('p', 'rent-say',
            d.dong + ' 원룸은 보통 보증금 ' + num(o.deposit.median) + '만 원에 월세 ' + num(o.rent.median) + '만 원쯤이에요'));
        }
        var grid = make('div', 'rent-grid');
        grid.appendChild(rentCell('원룸 월세', o.rent));
        grid.appendChild(rentCell('원룸 보증금', o.deposit));
        box.appendChild(grid);
        if (o.few) box.appendChild(make('p', 'stat-warn', '계약이 적어 참고만 하세요'));
      }

      // 전체(면적 상관없이)는 작게
      if (all.count > 0) {
        box.appendChild(make('p', 'rent-meta rent-all',
          '전체 ' + num(all.count) + '건(면적 상관없이): 월세 평균 ' + num(all.rent.avg) + '만 · 중간값 ' + num(all.rent.median) +
          '만 / 보증금 평균 ' + num(all.deposit.avg) + '만 · 중간값 ' + num(all.deposit.median) + '만'));
      }
      box.appendChild(make('p', 'rent-meta',
        '원룸 ' + o.by_type.map(function (t) { return t.label + ' ' + t.count + '건'; }).join(' · ')));
      if (o.excluded_types.length) {
        box.appendChild(make('p', 'rent-meta', o.excluded_types.join(', ') + '는 면적 항목이 없어 원룸 기준에서 뺐어요.'));
      }
      if (d.failed_types.length) box.appendChild(make('p', 'rent-meta', d.failed_types.join(', ') + ' 자료는 불러오지 못해서 빠졌어요.'));
    }

    el.stats.textContent = '';
    el.stats.appendChild(noiseStat());
    (state.info ? state.info.stats : []).forEach(function (s) {
      var m = make('div', 'mini-stat');
      var lab = make('span', 'kpi-label', s.label + ' ');
      if (s.is_sample) lab.appendChild(sampleTag());
      m.appendChild(lab);
      m.appendChild(make('strong', 'kpi-value', s.value == null ? NO_DATA : s.value + ' ' + s.unit));
      if (s.basis) m.appendChild(make('span', 'kpi-sub', s.basis));
      el.stats.appendChild(m);
    });
  }

  // 소음 칸 (실제 데이터: S-DoT)
  function noiseStat() {
    var m = make('div', 'mini-stat');
    m.appendChild(make('span', 'kpi-label', '소음'));
    var n = state.noise;
    if (n.status === 'loading') { m.appendChild(make('span', 'kpi-sub', '찾는 중…')); return m; }
    if (n.status === 'error') {
      m.appendChild(make('strong', 'kpi-value', NO_DATA));
      m.appendChild(make('span', 'kpi-sub', n.message));
      return m;
    }
    var d = n.data;
    if (d.status !== 'ok') {
      m.appendChild(make('strong', 'kpi-value kpi-value-sm', '근처 측정값 없음'));
      m.appendChild(make('span', 'kpi-sub', noiseNoneText(d)));
      return m;
    }
    m.appendChild(make('strong', 'kpi-value', '낮 ' + dbText(d.day_avg_db) + ' · 밤 ' + dbText(d.night_avg_db) + ' dB'));
    m.appendChild(make('span', 'kpi-sub', '센서까지 ' + distText(d.sensor.distance_m) + ' · ' +
      d.period.from.slice(5).replace('-', '.') + '~' + d.period.to.slice(5).replace('-', '.') + ' 평균'));
    return m;
  }

  // 평균과 중간값을 나란히 (비싼 계약 몇 개가 평균을 끌어올릴 수 있어서)
  function rentCell(label, stat) {
    var cell = make('div', 'rent-cell');
    cell.appendChild(make('span', 'kpi-label', label));
    cell.appendChild(make('strong', 'kpi-value', '평균 ' + num(stat.avg) + '만'));
    cell.appendChild(make('span', 'kpi-sub', '중간값 ' + num(stat.median) + '만 원'));
    return cell;
  }

  /* =========================================================
   * 편의시설·교통 표: [아이콘] 종류 | 가장 가까운 곳 약 N분 / 두 번째 곳 약 N분
   * ========================================================= */
  function typeCell(type, label) {
    var th = make('th');
    th.scope = 'row';
    var wrap = make('span', 'pt-type');
    var icon = make('span', 'pt-icon');
    var info = window.MapView.iconFor(type);
    if (info.src) { var img = make('img'); img.src = info.src; img.alt = ''; icon.appendChild(img); }
    else icon.appendChild(make('span', 'pt-icon-text', info.text));
    wrap.appendChild(icon);
    wrap.appendChild(make('span', null, label));
    th.appendChild(wrap);
    return th;
  }

  // 가게 이름을 누르면 지도가 그 아이콘으로 가서 말풍선이 열린다
  function placeLine(p, type) {
    var line = make('div', 'pl');
    var name = make('span', 'pl-name');
    var link = make('button', 'pl-link', p.name);
    link.type = 'button';
    link.setAttribute('aria-label', p.name + ' 지도에서 보기');
    link.addEventListener('click', function () {
      // 휴대폰에서는 지도가 위에 있으니 지도 쪽으로 옮겨 준다 (컴퓨터는 지도가 옆에 고정)
      if (!window.matchMedia('(min-width: 960px)').matches) {
        document.querySelector('.map-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      window.MapView.focusPlace(type, p);
    });
    name.appendChild(link);
    if (p.detail) name.appendChild(make('small', 'pl-detail', p.detail));
    line.appendChild(name);
    var time = make('span', 'pl-time', '약 ' + p.walk_min + '분');
    time.appendChild(make('small', null, num(p.distance_m) + 'm'));
    line.appendChild(time);
    return line;
  }

  // rows: [{ type, label, places, empty }]
  function renderPlaceTable(table, rows) {
    table.textContent = '';
    var tbody = make('tbody');
    rows.forEach(function (r) {
      var tr = make('tr');
      tr.appendChild(typeCell(r.type, r.label));
      var td = make('td');
      if (r.places && r.places.length) r.places.slice(0, 2).forEach(function (p) { td.appendChild(placeLine(p, r.type)); });
      else td.appendChild(make('span', 'pt-empty', r.empty || NO_DATA));
      tr.appendChild(td);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
  }

  function renderFacilities() {
    var f = state.facilities;
    var byType = {};
    if (f.status === 'ok') f.data.facilities.forEach(function (g) { byType[g.type] = g.places; });
    var empty = f.status === 'loading' ? '찾는 중…' : (f.status === 'error' ? (f.message || NO_DATA) : NO_DATA);
    renderPlaceTable(el.facilities, FACILITY_TYPES.map(function (t) {
      return { type: t.type, label: t.label, places: byType[t.type], empty: empty };
    }));
  }

  function renderTransit() {
    var t = state.transit;
    var loading = t.status === 'loading';
    function part(p, radiusText) {
      if (loading) return { places: [], empty: '찾는 중…' };
      if (t.status === 'error') return { places: [], empty: t.message || NO_DATA };
      if (p.error) return { places: [], empty: p.error };
      return { places: p.places, empty: radiusText + ' 안에서 찾지 못했어요' };
    }
    var bus = part(t.data && t.data.bus, t.data ? '반경 ' + t.data.bus.radius_m + 'm' : '');
    var subway = part(t.data && t.data.subway, t.data ? '반경 ' + (t.data.subway.radius_m / 1000) + 'km' : '');
    renderPlaceTable(el.transit, [
      { type: 'bus', label: '버스정류장', places: bus.places, empty: bus.empty },
      { type: 'subway', label: '지하철역', places: subway.places, empty: subway.empty }
    ]);
  }

  /* =========================================================
   * 학교·직장 경로 카드 (교통 섹션 안)
   * ========================================================= */
  // 한 구간에 탈 수 있는 버스가 여럿이면 '버스 472·173 중 하나'
  function legText(leg) {
    var names = leg.names.join('·');
    if (leg.type !== 'BUS') return names;
    return '버스 ' + names + (leg.names.length > 1 ? ' 중 하나' : '');
  }

  function commuteStat(label, value) {
    var box = make('div', 'commute-stat');
    box.appendChild(make('span', 'kpi-label', label));
    box.appendChild(make('strong', 'kpi-value', value));
    return box;
  }

  function renderCommute() {
    var c = state.commute, box = el.commuteResult;
    box.textContent = '';
    if (c.status === 'none') {
      var empty = make('div', 'commute-empty');
      empty.appendChild(make('span', null, '학교·직장을 등록하면 걸리는 시간과 한 달 교통비가 보여요.'));
      empty.appendChild(registerButton());
      box.appendChild(empty);
      return;
    }
    var dest = c.dest;
    var head = make('div', 'commute-dest', '🏫 ' + (dest.place_name || dest.label));
    if (dest.place_name) head.appendChild(make('small', null, dest.label));
    box.appendChild(head);

    if (c.status === 'loading') { box.appendChild(make('p', 'rent-meta', '경로를 찾는 중…')); return; }
    if (c.status !== 'ok') { box.appendChild(make('p', 'rent-meta', c.message || '대중교통 경로를 찾지 못했어요.')); return; }

    var route = c.route;
    var stats = make('div', 'commute-stats');
    stats.appendChild(commuteStat('걸리는 시간', '약 ' + route.total_time_min + '분'));
    stats.appendChild(commuteStat('환승', route.transfers + '회'));
    stats.appendChild(commuteStat('편도 (정가)', route.fare_won == null ? NO_DATA : won(route.fare_won)));
    box.appendChild(stats);
    if (route.legs.length) box.appendChild(make('p', 'commute-legs', route.legs.map(legText).join(' → ')));

    var monthly = make('div', 'commute-monthly');
    monthly.appendChild(make('span', 'kpi-label', '한 달 예상 교통비'));
    if (route.fare_won == null) {
      monthly.appendChild(make('strong', 'kpi-value', NO_DATA));
    } else {
      monthly.appendChild(make('strong', 'kpi-value', '약 ' + won(monthlyFare(route))));
      monthly.appendChild(make('small', 'commute-formula',
        '편도 ' + won(route.fare_won) + ' × 2(왕복) × 주 ' + el.commuteDays.value + '일 × ' + WEEKS_PER_MONTH + '주 · 정가 기준'));
    }
    box.appendChild(monthly);
    if (route.landing_url) {
      var link = make('a', 'commute-link', '카카오맵에서 경로 자세히 보기 ↗');
      link.href = route.landing_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      box.appendChild(link);
    }
  }

  /* =========================================================
   * ⓘ 내용과 맨 아래 출처 모음
   * ========================================================= */
  function renderSources() {
    var loc = state.location;
    var locLines = [];
    if (loc) {
      locLines.push(['찾은 위치', (loc.place_name ? loc.place_name + ' · ' : '') + loc.label]);
      if (loc.is_temporary) locLines.push(['임시 위치', '동네 기준점이 정해지기 전이라 검색어 ‘' + loc.search_query + '’로 찾은 위치예요.']);
      locLines.push(['출처', loc.source + ' (볼 때마다 새로 조회) · 지도: 카카오맵']);
    } else {
      locLines.push(['출처', '카카오 로컬 API · 지도: 카카오맵']);
    }
    setInfo(el.infoLocation, locLines);

    var rent = state.rent.data;
    var numLines = [['평균 월세', rent ? sourceLine(rent.source) : '국토교통부 전월세 실거래가']];
    numLines.push(['계산', '집이 있는 법정동의 최근 6개월 월세 계약(월세 0원인 전세는 뺌)으로 평균과 중간값을 내고 만 원 단위로 반올림했어요. 중간값은 계약을 금액 순으로 줄 세웠을 때 가운데 값이라, 비싼 계약 몇 개에 덜 흔들려요. 원룸 계약이 10건보다 적으면 참고만 하세요.']);
    numLines.push(['원룸 기준', (rent ? rent.oneroom.max_area_m2 : 33) + '㎡(약 10평) 이하 계약만 모았어요. 면적 항목: ' +
      (rent ? rent.oneroom.area_fields.map(function (f) { return f.label + '는 ' + f.field; }).join(', ') : '연립·다세대·오피스텔은 전용면적, 단독·다가구는 계약면적') +
      '. 단독·다가구의 면적 항목은 공식 이름이 ‘연면적’이지만 기술문서에 예전 이름이 ‘계약면적’으로 적혀 있고 값도 계약한 집 크기라서 그대로 썼어요.']);
    var nd = state.noise.data;
    if (nd && nd.status === 'ok') {
      numLines.push(['소음', sourceLine(nd.source)]);
      numLines.push(['소음 계산', '집에서 가장 가까운 S-DoT 센서(' + nd.sensor.gu + ', ' + distText(nd.sensor.distance_m) + ')의 최근 ' + nd.period.days + '일 시간별 평균 소음을 낮(' + nd.hours.day + ')과 밤(' + nd.hours.night + ')으로 나눠 평균 냈어요. 소음 값이 비어 있는 센서는 건너뛰고, 1km보다 멀면 보여 주지 않아요.']);
    } else {
      numLines.push(['소음', '서울 열린데이터광장 스마트서울 도시데이터 센서(S-DoT) 환경정보 · 집에서 1km 안 센서의 최근 7일 평균']);
    }
    numLines.push(['센서 위치', nd ? nd.location_source.name + ' (' + nd.location_source.downloaded_at + ' 받음)' : 'S-DoT 설치 위치정보']);
    numLines.push(['경사도', '아직 예시 데이터예요(화면 확인용).']);
    setInfo(el.infoNumbers, numLines);

    var f = state.facilities.data;
    var facSrc = f && f.facilities[0] ? f.facilities[0].source : null;
    setInfo(el.infoFacilities, [
      ['출처', facSrc ? sourceLine(facSrc) : '카카오 장소 검색(실시간)'],
      ['계산', f ? '반경 ' + (f.radius_m / 1000) + 'km 안에서 찾았어요. 도보 시간은 ' + f.distance_basis + '를 시속 ' + f.walk_speed_kmh + 'km로 걸었을 때의 대략적인 시간이라, 실제 길로는 더 걸릴 수 있어요.' : '직선거리 기준 대략의 도보 시간이에요.']
    ]);

    var t = state.transit.data, route = state.commute.route;
    var trLines = [];
    trLines.push(['버스정류장', t ? sourceLine(t.bus.source) : '서울 열린데이터광장 서울시 버스정류소 위치정보']);
    trLines.push(['지하철역', t ? sourceLine(t.subway.source) : '카카오 장소 검색(실시간)']);
    if (route) {
      trLines.push(['학교·직장 경로', sourceLine(route.source)]);
      trLines.push(['계산', '경로 ' + route.route_count + '개 중 가장 빨리 가는 경로예요. 요금은 정가 기준이고 정기권·할인은 반영하지 않았어요. 한 달 교통비 = 편도 × 2 × 주 횟수 × ' + WEEKS_PER_MONTH + '주.']);
    }
    trLines.push(['도보 시간', '정류장·역까지는 직선거리 기준 대략의 시간이에요. 같은 이름의 정류장(길 양쪽)은 하나로 합쳐 가까운 쪽을 보여 줘요.']);
    setInfo(el.infoTransit, trLines);

    // 맨 아래 출처 모음
    var all = [
      ['위치·지도', loc ? loc.source + ', 카카오맵' : '카카오 로컬 API, 카카오맵'],
      ['평균 월세', rent ? sourceLine(rent.source) : '국토교통부 전월세 실거래가(단독·다가구, 연립·다세대, 오피스텔)'],
      ['편의시설', facSrc ? sourceLine(facSrc) : '카카오 장소 검색(실시간)'],
      ['버스정류장', t ? sourceLine(t.bus.source) : '서울 열린데이터광장 서울시 버스정류소 위치정보'],
      ['지하철역', t ? sourceLine(t.subway.source) : '카카오 장소 검색(실시간)']
    ];
    if (route) all.push(['학교·직장 경로', sourceLine(route.source)]);
    all.push(['소음', nd && nd.source.as_of ? sourceLine(nd.source) : '서울 열린데이터광장 스마트서울 도시데이터 센서(S-DoT) 환경정보']);
    all.push(['소음 센서 위치', nd ? nd.location_source.name + ' · ' + nd.location_source.downloaded_at + ' 받음' : 'S-DoT 설치 위치정보']);
    all.push(['경사도', '예시 데이터(화면 확인용, 실제 정보 아님)']);
    el.sourceList.textContent = '';
    all.forEach(function (a) {
      var li = make('li');
      li.appendChild(make('b', null, a[0] + ': '));
      li.appendChild(document.createTextNode(a[1]));
      el.sourceList.appendChild(li);
    });
  }

  function renderAll() {
    if (state.current) refreshCurrentSnapshot();   // 저장한 후보의 수치를 최신으로 (화면 메모리)
    renderKpis();
    renderNumbers();
    renderFacilities();
    renderTransit();
    renderCommute();
    renderSources();
  }

  /* =========================================================
   * 데이터 불러오기 (api.js 호출 방식은 그대로)
   * ========================================================= */
  function loadRent(loc, seq) {
    state.rent = { status: 'loading', data: null, message: '' };
    renderAll();
    return window.Api.getRent(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      state.rent = { status: 'ok', data: data, message: '' };
      renderAll();
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      state.rent = { status: 'error', data: null, message: err.message };
      renderAll();
    });
  }

  function loadNoise(loc, seq) {
    state.noise = { status: 'loading', data: null, message: '' };
    renderAll();
    return window.Api.getNoise(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      state.noise = { status: 'ok', data: data, message: '' };
      renderAll();
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      state.noise = { status: 'error', data: null, message: err.message };
      renderAll();
    });
  }

  function loadFacilities(loc, seq) {
    state.facilities = { status: 'loading', data: null, message: '' };
    renderAll();
    return window.Api.getFacilities(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      state.facilities = { status: 'ok', data: data, message: '' };
      renderAll();
      window.MapView.showPlaces('facilities', data.facilities).catch(function () {});
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      state.facilities = { status: 'error', data: null, message: err.message };
      renderAll();
    });
  }

  function loadTransit(loc, seq) {
    state.transit = { status: 'loading', data: null, message: '' };
    renderAll();
    return window.Api.getTransitNearby(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      state.transit = { status: 'ok', data: data, message: '' };
      renderAll();
      window.MapView.showPlaces('transit', [
        { type: 'bus', label: '버스정류장', places: data.bus.places },
        { type: 'subway', label: '지하철역', places: data.subway.places }
      ]).catch(function () {});
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      state.transit = { status: 'error', data: null, message: err.message };
      renderAll();
    });
  }

  // 집 위치가 바뀌면 등록한 학교·직장까지 경로를 다시 찾는다
  function setHome(loc) {
    state.home = loc ? { lat: loc.lat, lng: loc.lng } : null;
    if (state.commute.dest) loadCommuteRoute();
  }

  function loadCommuteRoute() {
    var seq = ++state.commuteSeq;
    var c = state.commute;
    c.route = null;
    if (!state.home) {
      c.status = 'error';
      c.message = '집 위치를 먼저 찾아야 경로를 볼 수 있어요.';
      renderAll();
      return Promise.resolve();
    }
    c.status = 'loading';
    renderAll();
    return window.Api.getTransitRoute(state.home, c.dest).then(function (route) {
      if (seq !== state.commuteSeq) return;
      if (route.noRoute) { c.status = 'noroute'; c.message = route.message; }
      else { c.status = 'ok'; c.route = route; c.message = ''; }
      renderAll();
    }).catch(function (err) {
      if (seq !== state.commuteSeq) return;
      c.status = 'error';
      c.message = err.message;
      renderAll();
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
      el.commuteMsg.textContent = '';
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
  el.commuteDays.addEventListener('change', renderAll);

  function locationNotAvailable(message) {
    state.location = null;
    setHome(null);
    var msg = '위치를 찾지 못해서 자료를 찾을 수 없어요.';
    state.rent = { status: 'error', data: null, message: msg };
    state.noise = { status: 'error', data: null, message: msg };
    state.facilities = { status: 'error', data: null, message: msg };
    state.transit = { status: 'error', data: null, message: msg };
    el.mapStatus.textContent = message;
    window.MapView.clearPlaces();
    renderAll();
  }

  /* =========================================================
   * 동네 이름 · 지도
   * ========================================================= */
  function showCurrent(current, info) {
    state.current = current;
    state.info = info;
    el.resultKicker.textContent = current.kind === 'area' ? '선택한 동네' : '검색한 주소';
    el.resultName.textContent = current.name;
    el.mapName.textContent = current.name;
    renderAreaButtons();
    el.saveMsg.textContent = '';
    updateSaveButton();
  }

  function moveMap(loc) {
    el.mapStatus.textContent = '';
    return window.MapView.show(el.map, loc.lat, loc.lng).catch(function (err) {
      el.mapStatus.textContent = err.message + ' 카카오 설정을 확인해 주세요.';
    });
  }

  function loadAll(loc, seq) {
    state.location = loc;
    moveMap(loc);
    setHome(loc);
    loadRent(loc, seq);
    loadNoise(loc, seq);
    loadFacilities(loc, seq);
    loadTransit(loc, seq);
  }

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

  function selectArea(area) {
    var seq = ++state.lookupSeq;
    el.formMsg.textContent = '';
    return window.Api.getAreaInfo(area.id).then(function (info) {
      showCurrent({ kind: 'area', id: area.id, name: area.name }, info);
      el.mapStatus.textContent = '위치를 찾는 중…';
      return window.Api.getAreaLocation(area.id);
    }).then(function (loc) {
      if (seq !== state.lookupSeq) return;
      if (loc.notFound) return locationNotAvailable('‘' + area.name + '’ 위치를 찾지 못했어요.');
      loadAll(loc, seq);
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      locationNotAvailable(err.message);
    });
  }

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

    window.Api.geocode(address).then(function (loc) {
      if (seq !== state.lookupSeq) return;
      if (loc.notFound) {
        el.formMsg.textContent = NOT_FOUND_MSG;   // 지금 보던 화면은 그대로 둔다
        el.input.focus();
        return;
      }
      return window.Api.getPlaceInfo(address).then(function (info) {
        if (seq !== state.lookupSeq) return;
        el.formMsg.textContent = '';
        showCurrent({ kind: 'address', id: null, name: address }, info);   // 동네 버튼 선택은 풀린다
        loadAll(loc, seq);
        // 휴대폰에서는 요약이 입력창 아래에 있으니 그쪽으로 옮겨 준다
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

  /* =========================================================
   * 후보로 저장 (이 화면 메모리에만) + AI 요약 + 내 메모
   * 후보 = { kind, id, name, snapshot(수치), ai: { status, text, by, reason }, memo }
   * ========================================================= */
  function candidateKey(c) { return c.kind + ':' + (c.id || c.name); }
  function currentCandidate() {
    if (!state.current) return null;
    var key = candidateKey(state.current);
    return state.candidates.filter(function (c) { return candidateKey(c) === key; })[0] || null;
  }

  // 지금 화면의 수치를 AI에 넘길 모양으로 정리한다 (숫자는 이미 코드가 계산한 값)
  // 사용자가 입력한 주소·학교 이름은 넣지 않는다. 검색한 주소는 법정동 이름으로만 부른다.
  function buildSnapshot() {
    var snap = {};
    var rent = state.rent.status === 'ok' ? state.rent.data : null;
    var dong = rent ? rent.dong : null;
    snap.label = state.current.kind === 'area'
      ? state.current.name + (dong && state.current.name.indexOf(dong) === -1 ? '(' + dong + ')' : '')
      : '검색한 주소' + (dong ? '(' + dong + ')' : '');
    if (rent && rent.oneroom.count > 0) {
      snap.rent_median = rent.oneroom.rent.median;
      snap.deposit_median = rent.oneroom.deposit.median;
      snap.rent_count = rent.oneroom.count;
    }
    if (state.facilities.status === 'ok') {
      snap.facilities = {};
      state.facilities.data.facilities.forEach(function (g) {
        if (g.places.length) snap.facilities[g.type] = g.places[0].walk_min;
      });
    }
    if (state.transit.status === 'ok') {
      var sw = state.transit.data.subway.places[0], bus = state.transit.data.bus.places[0];
      if (sw) snap.subway = { name: sw.name, walk_min: sw.walk_min, distance_m: sw.distance_m };
      if (bus) snap.bus = { walk_min: bus.walk_min, distance_m: bus.distance_m };
    }
    var c = state.commute;
    if (c.status === 'ok') {
      snap.commute = { minutes: c.route.total_time_min, transfers: c.route.transfers, days: Number(el.commuteDays.value) };
      if (c.route.fare_won != null) snap.commute.monthly_won = monthlyFare(c.route);
    }
    if (state.noise.status === 'ok' && state.noise.data.status === 'ok') {
      snap.noise = { day: state.noise.data.day_avg_db, night: state.noise.data.night_avg_db };
    }
    return snap;
  }

  // 지금 보고 있는 동네가 저장한 후보면, 그 후보의 수치를 최신으로
  function refreshCurrentSnapshot() {
    var cand = currentCandidate();
    if (cand) cand.snapshot = buildSnapshot();
  }

  function updateSaveButton() {
    var saved = !!currentCandidate();
    el.saveBtn.textContent = saved ? '✓ 저장됨' : '♡ 후보로 저장';
    el.saveBtn.disabled = saved;
  }

  // AI 요약 칸 (사용자가 고칠 수 없는 글)
  function renderAiBox(cand) {
    var box = cand.aiBox;
    box.textContent = '';
    var head = make('div', 'cand-box-head');
    head.appendChild(make('span', 'badge-ai', '✨ AI가 만든 요약'));
    var btn = make('button', 'btn btn-soft btn-small', cand.ai.status === 'none' ? '요약 만들기' : '다시 만들기');
    btn.type = 'button';
    btn.disabled = cand.ai.status === 'loading';
    btn.addEventListener('click', function () { makeSummary(cand); });
    head.appendChild(btn);
    box.appendChild(head);

    if (cand.ai.status === 'none') box.appendChild(make('p', 'cand-ai-empty', '버튼을 누르면 이 동네 수치로 한두 줄 요약을 만들어요.'));
    else if (cand.ai.status === 'loading') box.appendChild(make('p', 'cand-ai-empty', '요약을 만드는 중…'));
    else if (cand.ai.status === 'error') box.appendChild(make('p', 'cand-ai-empty', cand.ai.reason));
    else {
      box.appendChild(make('p', 'cand-ai-text', cand.ai.text));
      if (cand.ai.by === 'code') box.appendChild(make('p', 'cand-ai-note', '기본 문장 · ' + cand.ai.reason));
    }
  }

  function makeSummary(cand) {
    if (cand === currentCandidate()) cand.snapshot = buildSnapshot();
    var others = state.candidates.filter(function (c) { return c !== cand && c.snapshot; })
      .map(function (c) { return c.snapshot; });
    cand.ai = { status: 'loading' };
    renderAiBox(cand);
    // 보내는 것은 수치(snapshot)뿐. 내 메모(cand.memo)는 보내지 않는다.
    window.Api.getSummary(cand.snapshot, others).then(function (res) {
      cand.ai = { status: 'done', text: res.text, by: res.by, reason: res.reason || '' };
    }).catch(function (err) {
      cand.ai = { status: 'error', reason: err.message };
    }).then(function () {
      if (state.candidates.indexOf(cand) !== -1) renderAiBox(cand);
    });
  }

  function renderCandidates() {
    el.savedList.textContent = '';
    el.savedCount.textContent = state.candidates.length + '/' + MAX_CANDIDATES;
    el.savedWrap.hidden = state.candidates.length === 0;
    state.candidates.forEach(function (cand) {
      var li = make('li', 'cand');
      var head = make('div', 'cand-head');
      head.appendChild(make('strong', 'cand-name', cand.name));
      var remove = make('button', 'link-btn', '✕ 빼기');
      remove.type = 'button';
      remove.setAttribute('aria-label', cand.name + ' 후보에서 빼기');
      remove.addEventListener('click', function () {
        state.candidates.splice(state.candidates.indexOf(cand), 1);
        el.saveMsg.textContent = '';
        renderCandidates();
        updateSaveButton();
      });
      head.appendChild(remove);
      li.appendChild(head);

      // 위: AI 요약 (버튼으로만 바뀜)
      cand.aiBox = make('div', 'cand-box cand-ai');
      li.appendChild(cand.aiBox);
      renderAiBox(cand);

      // 아래: 내 메모 (자유롭게). AI 요약과 다른 칸이라 덮어쓰지 않는다.
      var memo = make('label', 'cand-box cand-memo');
      memo.appendChild(make('span', 'badge-memo', '✏️ 내 메모'));
      var ta = make('textarea');
      ta.rows = 2;
      ta.maxLength = 300;
      ta.placeholder = '예: 대중교통이 잘 되어 있는데 소음이 심했어요';
      ta.value = cand.memo;
      ta.addEventListener('input', function () { cand.memo = ta.value; });
      memo.appendChild(ta);
      li.appendChild(memo);

      el.savedList.appendChild(li);
    });
  }

  el.saveBtn.addEventListener('click', function () {
    if (!state.current || currentCandidate()) return;
    if (state.candidates.length >= MAX_CANDIDATES) {
      el.saveMsg.textContent = '후보는 ' + MAX_CANDIDATES + '곳까지 저장할 수 있어요. 하나를 빼고 저장해 주세요.';
      return;
    }
    state.candidates.push({
      kind: state.current.kind, id: state.current.id, name: state.current.name,
      snapshot: buildSnapshot(), ai: { status: 'none' }, memo: ''
    });
    el.saveMsg.textContent = '';
    renderCandidates();
    updateSaveButton();
  });

  /* ---------- 처음 들어왔을 때: '신촌역 앞'을 선택한 상태로 보여 준다 ---------- */
  window.MapView.mountFilters($('map-filters'));
  renderAll();
  window.Api.getAreas().then(function (areas) {
    state.areas = areas;
    var first = areas.filter(function (a) { return a.id === DEFAULT_AREA_ID; })[0] || areas[0];
    renderAreaButtons();
    if (first) return selectArea(first);
  }).catch(function (err) {
    el.formMsg.textContent = err.message;
  });
})();
