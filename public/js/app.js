/* 동네 미리보기 화면
 * 메인: 주소 검색 · 동네 칩 · 지도 · 요약 카드 6개 (카드 한 장에 숫자 하나 + 한 줄)
 * 상세: 카드를 누르면 열린다 (휴대폰은 아래 시트, 컴퓨터는 오른쪽 패널). 지도는 계속 보인다.
 * 데이터를 불러오는 방식(api.js)과 계산은 그대로 두고, 여기서는 보여 주는 방식만 정한다.
 * 숫자는 모두 서버 코드나 이 파일의 코드가 계산한다. */
(function () {
  var MAX_CANDIDATES = 3;
  var NO_DATA = '자료 없음';
  var LOADING = '…';
  var NOT_FOUND_MSG = '주소를 찾지 못했어요. 도로명이나 건물 이름으로 적어 주세요';
  var WEEKS_PER_MONTH = 4.3;
  var NEAR_MIN = 5;            // 생활 편의 카드: '5분 안'
  var DEFAULT_AREA_ID = 'sinchon-station';
  var FACILITY_TYPES = [
    { type: 'mart', label: '마트' }, { type: 'convenience', label: '편의점' }, { type: 'daiso', label: '다이소' },
    { type: 'oliveyoung', label: '올리브영' }, { type: 'studycafe', label: '스터디카페' },
    { type: 'printcafe', label: '프린트카페' }, { type: 'laundry', label: '세탁소' },
    { type: 'pharmacy', label: '약국' }
  ];
  var VIEWS = {
    rent: '원룸 월세', commute: '주요 장소까지', life: '생활 편의', transit: '대중교통', noise: '밤 소음'
  };
  var FILES = { rent: '월세.zip', commute: '경로.zip', life: '생활편의.zip', transit: '교통.zip', noise: '소음.zip' };
  var PLACE_ICON = { '학교': '🏫', '직장': '💼', '알바': '🧋', '기타': '📍' };

  // 상태는 이 화면의 메모리에 둔다. 닉네임+PIN으로 들어온 사람만 정해진 내용(saveData 참고)을 서버에 저장한다.
  // lookupSeq: 버튼을 빨리 여러 번 눌렀을 때 늦게 온 옛 결과를 무시하는 번호
  var state = {
    areas: [], current: null, candidates: [], lookupSeq: 0,
    home: null,                 // 지금 집 위치 { lat, lng }
    location: null,             // 찾은 위치 결과 (ⓘ에 보여 줄 설명)
    info: null,                 // 예시 데이터(경사도)
    rent: { status: 'loading', data: null, message: '' },
    noise: { status: 'loading', data: null, message: '' },
    night: { status: 'loading', data: null, message: '' },   // 반경 300m 술집
    facilities: { status: 'loading', data: null, message: '' },
    transit: { status: 'loading', data: null, message: '' },
    // 주요 장소: [{ id, kind, query, days, dest, route, status, message, seq }] — 화면 메모리에만
    places: [], placeSeq: 0, placeView: null, nickname: '',
    account: null,              // 들어온 사람 { nickname } — 없으면 아무것도 저장하지 않는다
    routeMode: 'transit',       // 04에 보여 줄 경로: 'transit' 대중교통 최저 시간 / 'walk' 도보 최저 시간
    view: null,                 // 열린 상세 화면
    lifeType: null              // 생활 편의 상세에서 고른 종류
  };

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    form: $('address-form'), input: $('address-input'), formMsg: $('form-message'),
    areaButtons: $('area-buttons'),
    map: $('map'), mapStatus: $('map-status'), mapTitle: $('map-title'), mapWrap: document.querySelector('.map-wrap'),
    cards: { rent: $('card-rent'), life: $('card-life'), noise: $('card-noise'), slope: $('card-slope') },
    rowBus: $('row-bus'), rowSubway: $('row-subway'),
    detail: $('detail'), detailTitle: $('detail-title'), detailClose: $('detail-close'),
    detailInfoBtn: $('detail-info-btn'), detailInfo: $('detail-info'),
    rentDetail: $('rent-detail'), stats: $('stats'), noiseDetail: $('noise-detail'),
    lifeTiles: $('life-tiles'), transitTiles: $('transit-tiles'),
    commuteResult: $('commute-result'),
    placesList: $('places-list'), placesHint: $('places-hint'), placesAdd: $('places-add'),
    saveBtn: $('save-btn'), saveMsg: $('save-message'), noteTabs: $('note-tabs'),
    homeBtn: $('mb-home-btn'), homeDrop: $('mb-home-drop'), homeName: $('mb-home-name'), homeResults: $('home-results'),
    routeMode: $('route-mode')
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
  function dbText(v) { return v == null ? '–' : String(v); }
  function distText(m) { return m >= 1000 ? (m / 1000).toFixed(1) + 'km' : m + 'm'; }
  function noiseNoneText(d) {
    if (d.reason === 'far' && d.nearest_m != null) return '가장 가까운 센서가 ' + distText(d.nearest_m) + ' 떨어져 있어요';
    return d.max_m / 1000 + 'km 안 센서에 소음 값이 없어요';
  }
  // 한 달 예상 교통비 = 편도 × 2(왕복) × 주 횟수 × 4.3주 (코드가 계산)
  function monthlyFare(route, days) {
    return Math.round(route.fare_won * 2 * Number(days) * WEEKS_PER_MONTH);
  }
  function isDesktop() { return window.matchMedia('(min-width: 960px)').matches; }

  // 지도와 같은 아이콘 (흰 원 받침)
  function iconBubble(type, className) {
    var b = make('span', className || 'pt-icon');
    var info = window.MapView.iconFor(type);
    if (info.src) { var img = make('img'); img.src = info.src; img.alt = ''; b.appendChild(img); }
    else b.appendChild(make('span', 'pt-icon-text', info.text));
    return b;
  }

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
   * 메인: 요약 카드 6개 (숫자 하나 + 한 줄)
   * ========================================================= */
  function card(box, emoji, label, value, line, extra) {
    box.textContent = '';
    var lab = make('span', 'card-label');
    lab.appendChild(make('span', 'card-emoji', emoji));
    lab.appendChild(document.createTextNode(label));
    if (extra && extra.sample) { lab.appendChild(document.createTextNode(' ')); lab.appendChild(sampleTag()); }
    box.appendChild(lab);
    box.appendChild(make('strong', 'card-value' + (extra && extra.accent ? ' card-value-accent' : ''), value));
    box.appendChild(make('span', 'card-line', line || ''));
  }

  function lifeSummary() {
    var f = state.facilities;
    if (f.status !== 'ok') return null;
    var have = f.data.facilities.filter(function (g) { return g.places.length; });
    var near = have.filter(function (g) { return g.places[0].walk_min <= NEAR_MIN; });
    var far = have.slice().sort(function (a, b) { return b.places[0].walk_min - a.places[0].walk_min; })[0];
    var missing = f.data.facilities.filter(function (g) { return !g.places.length; });
    return { total: f.data.facilities.length, near: near.length, far: far, missing: missing };
  }

  function renderCards() {
    var c = el.cards;
    // 원룸 월세 (중간값)
    var r = state.rent;
    if (r.status === 'loading') card(c.rent, '🏠', '원룸 월세', LOADING, '찾는 중');
    else if (r.status === 'error' || !r.data || r.data.oneroom.rent.median == null) {
      card(c.rent, '🏠', '원룸 월세', NO_DATA, r.data ? r.data.dong + ' 원룸 계약 0건' : '잠시 뒤 다시 볼 수 있어요');
    } else {
      var o = r.data.oneroom;
      card(c.rent, '🏠', '원룸 월세', num(o.rent.median) + '만 원',
        r.data.dong + ' 중간값 · ' + num(o.count) + '건' + (o.few ? ' · 참고만' : ''));
    }

    // 생활 편의
    var f = state.facilities;
    if (f.status === 'loading') card(c.life, '🛒', '생활 편의', LOADING, '찾는 중');
    else if (f.status === 'error') card(c.life, '🛒', '생활 편의', NO_DATA, '잠시 뒤 다시 볼 수 있어요');
    else {
      var ls = lifeSummary();
      var value = ls.near === ls.total ? ls.total + '종 다 ' + NEAR_MIN + '분 안' : NEAR_MIN + '분 안 ' + ls.near + '종';
      var line = ls.missing.length ? ls.missing.map(function (g) { return g.label; }).join('·') + ' 자료 없음'
        : (ls.far ? '가장 먼 곳: ' + ls.far.label + ' ' + ls.far.places[0].walk_min + '분' : '');
      card(c.life, '🛒', '생활 편의', value, line);
    }

    // 밤 소음 (+ 300m 안 술집 수)
    var n = state.noise;
    if (n.status === 'loading') card(c.noise, '🌙', '밤 소음', LOADING, '찾는 중');
    else if (n.status === 'error') card(c.noise, '🌙', '밤 소음', NO_DATA, '잠시 뒤 다시 볼 수 있어요');
    else if (n.data.status !== 'ok') card(c.noise, '🌙', '밤 소음', '측정값 없음', noiseNoneText(n.data));
    else card(c.noise, '🌙', '밤 소음', dbText(n.data.night_avg_db) + 'dB', '센서 ' + distText(n.data.sensor.distance_m) + ' · 22~24시 평균');
    var nightText = nightCountText();
    if (nightText) {
      var nightExtra = make('span', 'card-extra');
      nightExtra.appendChild(iconBubble('bar', 'night-inline-icon'));
      nightExtra.appendChild(document.createTextNode(' 300m 안 술집 ' + nightText));
      c.noise.appendChild(nightExtra);
    }

    // 경사도 (아직 예시 데이터)
    var slope = state.info && state.info.stats.filter(function (x) { return x.key === 'slope'; })[0];
    if (slope) card(c.slope, '⛰️', '경사도', slope.value + ' ' + slope.unit, slope.basis, { sample: true });
    else card(c.slope, '⛰️', '경사도', LOADING, '');

    // 가까운 버스정류장·지하철역 (한 줄씩)
    var t = state.transit;
    function row(box, type, label, part) {
      box.textContent = '';
      box.appendChild(iconBubble(type, 'near-icon'));
      var txt = make('span', 'near-text');
      txt.appendChild(make('strong', null, label));
      var place = part && part.places[0];
      if (t.status === 'loading') txt.appendChild(make('span', null, '찾는 중…'));
      else if (!place) txt.appendChild(make('span', null, (part && part.error) || NO_DATA));
      else txt.appendChild(make('span', null, place.name));
      box.appendChild(txt);
      box.appendChild(make('span', 'near-time', place ? '도보 약 ' + place.walk_min + '분' : ''));
    }
    row(el.rowBus, 'bus', '가까운 버스정류장', t.status === 'ok' ? t.data.bus : null);
    row(el.rowSubway, 'subway', '가까운 지하철역', t.status === 'ok' ? t.data.subway : null);
  }

  /* =========================================================
   * 상세 화면 열기·닫기
   * ========================================================= */
  var lastCard = null;

  function openDetail(view, focusTarget) {
    state.view = view;
    // 창 제목: 폴더 이름 · 우리말 이름 (예: 월세.zip · 원룸 월세)
    el.detailTitle.textContent = FILES[view] + ' · ' + VIEWS[view];
    document.querySelectorAll('.view').forEach(function (v) { v.hidden = v.getAttribute('data-view') !== view; });
    el.detailInfo.hidden = true;
    el.detailInfoBtn.setAttribute('aria-expanded', 'false');
    el.detail.removeAttribute('inert');
    el.detail.classList.add('is-open');
    document.body.classList.add('detail-open');
    renderDetail();
    // 휴대폰: 지도가 시트 위에 보이게 지도 쪽으로 화면을 옮긴다
    if (!isDesktop()) window.scrollTo({ top: el.mapWrap.getBoundingClientRect().top + window.scrollY - 8, behavior: 'smooth' });
    (focusTarget || el.detailTitle).focus({ preventScroll: true });
  }

  function closeDetail() {
    if (!state.view) return;
    var wasLife = state.view === 'life' || state.view === 'transit';
    state.view = null;
    state.lifeType = null;
    el.detail.classList.remove('is-open');
    el.detail.setAttribute('inert', '');
    document.body.classList.remove('detail-open');
    // 상세에서 세부 종류만 보고 있었으면 지도를 '전체'로 되돌린다
    var f = window.MapView.getFilter();
    if (wasLife && f !== 'all') window.MapView.setFilter('all');
    if (lastCard) lastCard.focus({ preventScroll: true });
  }

  // 컴퓨터(1100px 이상): 상세 창을 가운데 칸 안에서 그 칸을 꽉 채워 연다(폴더를 그 자리에서 여는 느낌).
  // 그보다 좁으면 지금처럼 화면 오른쪽 패널(휴대폰은 아래 시트).
  var wideMq = window.matchMedia('(min-width: 1100px)');
  function placeDetail() {
    var home = wideMq.matches ? document.querySelector('.col-mid') : document.body;
    if (home && el.detail.parentNode !== home) home.appendChild(el.detail);
  }
  placeDetail();
  if (wideMq.addEventListener) wideMq.addEventListener('change', placeDetail);

  // 03의 칸·줄을 누르면 그 상세 창
  document.querySelectorAll('.s03 [data-view]').forEach(function (b) {
    b.addEventListener('click', function () { lastCard = b; openDetail(b.getAttribute('data-view')); });
  });
  el.detailClose.addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });
  el.detailInfoBtn.addEventListener('click', function () {
    var open = el.detailInfo.hidden;
    el.detailInfo.hidden = !open;
    el.detailInfoBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  /* =========================================================
   * 상세: 원룸 월세
   * ========================================================= */
  function rentCell(label, stat) {
    var cell = make('div', 'rent-cell');
    cell.appendChild(make('span', 'kpi-label', label));
    cell.appendChild(make('strong', 'kpi-value', '평균 ' + num(stat.avg) + '만'));
    cell.appendChild(make('span', 'kpi-sub', '중간값 ' + num(stat.median) + '만 원'));
    return cell;
  }

  function renderRentDetail() {
    var box = el.rentDetail;
    box.textContent = '';
    var r = state.rent;
    if (r.status === 'loading') { box.appendChild(make('p', 'rent-meta', '찾는 중…')); return; }
    if (r.status === 'error' || !r.data) {
      box.appendChild(make('strong', 'kpi-value', NO_DATA));
      if (r.message) box.appendChild(make('p', 'rent-meta', r.message));
      return;
    }
    var d = r.data, o = d.oneroom, all = d.all;
    var period = d.period.from + '~' + d.period.to.slice(5);   // 2026.05~10
    box.appendChild(make('p', 'rent-basis',
      d.dong + ' 전체 · ' + period + ' · 원룸(' + o.max_area_m2 + '㎡ 이하) ' + num(o.count) + '건'));
    if (o.count === 0) {
      box.appendChild(make('strong', 'kpi-value', '원룸 ' + NO_DATA));
    } else {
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
    if (all.count > 0) {
      box.appendChild(make('p', 'rent-meta rent-all',
        '전체 ' + num(all.count) + '건(면적 상관없이): 월세 평균 ' + num(all.rent.avg) + '만 · 중간값 ' + num(all.rent.median) +
        '만 / 보증금 평균 ' + num(all.deposit.avg) + '만 · 중간값 ' + num(all.deposit.median) + '만'));
    }
    box.appendChild(make('p', 'rent-meta',
      '원룸 ' + o.by_type.map(function (t) { return t.label + ' ' + t.count + '건'; }).join(' · ')));
    if (o.excluded_types.length) box.appendChild(make('p', 'rent-meta', o.excluded_types.join(', ') + '는 면적 항목이 없어 원룸 기준에서 뺐어요.'));
    if (d.failed_types.length) box.appendChild(make('p', 'rent-meta', d.failed_types.join(', ') + ' 자료는 불러오지 못해서 빠졌어요.'));
  }

  /* =========================================================
   * 상세: 밤 소음 (+ 경사도 예시)
   * ========================================================= */
  // 술집 수 글자 ('42곳', '45곳 이상'). 불러오는 중이거나 실패하면 빈 글자
  function nightCountText() {
    var g = state.night;
    if (g.status !== 'ok') return '';
    return g.data.count + '곳' + (g.data.capped ? ' 이상' : '');
  }

  function renderNightBox() {
    var m = make('div', 'rent-detail noise-box night-box');
    var label = make('span', 'kpi-label');
    label.appendChild(iconBubble('bar', 'night-inline-icon'));
    label.appendChild(document.createTextNode(' 밤에 붐비는 곳 · 집에서 300m 안 술집'));
    m.appendChild(label);
    var g = state.night;
    if (g.status === 'loading') m.appendChild(make('p', 'rent-meta', '찾는 중…'));
    else if (g.status === 'error') { m.appendChild(make('strong', 'kpi-value', NO_DATA)); m.appendChild(make('p', 'rent-meta', g.message)); }
    else {
      m.appendChild(make('strong', 'kpi-value', nightCountText()));
      if (g.data.places.length) {
        var list = make('ul', 'night-list');
        g.data.places.slice(0, 5).forEach(function (p) {
          var li = make('li');
          li.appendChild(placeButton(p, 'bar'));
          li.appendChild(make('span', 'kpi-sub', ' ' + distText(p.distance_m)));
          list.appendChild(li);
        });
        m.appendChild(list);
        m.appendChild(make('p', 'hint', '지도에서 \'밤\'을 누르면 모두 볼 수 있어요. 가게 수만 센 것이고, 실제로 붐비는 정도는 시간·요일마다 달라요.'));
      } else {
        m.appendChild(make('p', 'rent-meta', '카카오 장소 검색에서 \'술집\'으로 분류된 곳이 300m 안에 없어요.'));
      }
    }
    return m;
  }

  function renderNoiseDetail() {
    var box = el.noiseDetail;
    box.textContent = '';
    var m = make('div', 'rent-detail noise-box');
    var n = state.noise;
    if (n.status === 'loading') m.appendChild(make('p', 'rent-meta', '찾는 중…'));
    else if (n.status === 'error') { m.appendChild(make('strong', 'kpi-value', NO_DATA)); m.appendChild(make('p', 'rent-meta', n.message)); }
    else if (n.data.status !== 'ok') {
      m.appendChild(make('strong', 'kpi-value', '근처 측정값 없음'));
      m.appendChild(make('p', 'rent-meta', noiseNoneText(n.data)));
    } else {
      var d = n.data;
      m.appendChild(make('p', 'rent-basis', '센서까지 ' + distText(d.sensor.distance_m) + ' · ' +
        d.period.from.slice(5).replace('-', '.') + '~' + d.period.to.slice(5).replace('-', '.') + ' (' + d.period.days + '일) 평균'));
      var grid = make('div', 'rent-grid');
      [['밤 (' + d.hours.night + ')', d.night_avg_db, d.night_hours], ['낮 (' + d.hours.day + ')', d.day_avg_db, d.day_hours]].forEach(function (x) {
        var cell = make('div', 'rent-cell');
        cell.appendChild(make('span', 'kpi-label', x[0]));
        cell.appendChild(make('strong', 'kpi-value', dbText(x[1]) + ' dB'));
        cell.appendChild(make('span', 'kpi-sub', x[2] + '시간 평균'));
        grid.appendChild(cell);
      });
      m.appendChild(grid);
    }
    box.appendChild(m);
    box.appendChild(renderNightBox());

    el.stats.textContent = '';
    (state.info ? state.info.stats : []).forEach(function (s) {
      var ms = make('div', 'mini-stat');
      var lab = make('span', 'kpi-label', s.label + ' ');
      if (s.is_sample) lab.appendChild(sampleTag());
      ms.appendChild(lab);
      ms.appendChild(make('strong', 'kpi-value', s.value == null ? NO_DATA : s.value + ' ' + s.unit));
      if (s.basis) ms.appendChild(make('span', 'kpi-sub', s.basis));
      el.stats.appendChild(ms);
    });
  }

  /* =========================================================
   * 상세: 생활 편의 — 아이콘 타일 8개
   * ========================================================= */
  function placeButton(p, type, className) {
    var b = make('button', className || 'pl-link', p.name);
    b.type = 'button';
    b.setAttribute('aria-label', p.name + ' 지도에서 보기');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      window.MapView.focusPlace(type, p);
    });
    return b;
  }

  function renderLifeTiles() {
    var box = el.lifeTiles;
    box.textContent = '';
    var f = state.facilities;
    var byType = {};
    if (f.status === 'ok') f.data.facilities.forEach(function (g) { byType[g.type] = g.places; });

    // 맨 앞: 생활 전체 보기
    var allBtn = make('button', 'chip-all', '생활 전체 보기');
    allBtn.type = 'button';
    allBtn.setAttribute('aria-pressed', state.lifeType ? 'false' : 'true');
    allBtn.addEventListener('click', function () { state.lifeType = null; window.MapView.setFilter('life'); renderLifeTiles(); });
    box.appendChild(allBtn);

    FACILITY_TYPES.forEach(function (t) {
      var places = byType[t.type] || [];
      var selected = state.lifeType === t.type;
      var tile = make('div', 'tile' + (selected ? ' is-selected' : ''));
      var head = make('button', 'tile-head');
      head.type = 'button';
      head.setAttribute('aria-pressed', selected ? 'true' : 'false');
      head.appendChild(iconBubble(t.type, 'tile-icon'));
      head.appendChild(make('span', 'tile-type', t.label));
      if (f.status === 'loading') head.appendChild(make('strong', 'tile-time', LOADING));
      else if (!places.length) head.appendChild(make('strong', 'tile-time tile-none', NO_DATA));
      else head.appendChild(make('strong', 'tile-time', '도보 ' + places[0].walk_min + '분'));
      head.addEventListener('click', function () {
        state.lifeType = selected ? null : t.type;        // 다시 누르면 닫기
        window.MapView.setFilter(state.lifeType || 'life');
        renderLifeTiles();
      });
      tile.appendChild(head);
      if (places[0]) tile.appendChild(placeButton(places[0], t.type, 'tile-name'));
      if (places[0] && places[0].detail) tile.appendChild(make('span', 'tile-detail', places[0].detail));
      // 누르면: 두 번째 곳
      if (selected) {
        var more = make('div', 'tile-more');
        if (places[1]) {
          more.appendChild(make('span', 'tile-more-label', '두 번째로 가까운 곳'));
          var line = make('div', 'pl');
          var name = make('span', 'pl-name');
          name.appendChild(placeButton(places[1], t.type));
          line.appendChild(name);
          var time = make('span', 'pl-time', '도보 ' + places[1].walk_min + '분');
          time.appendChild(make('small', null, num(places[1].distance_m) + 'm'));
          line.appendChild(time);
          more.appendChild(line);
        } else {
          more.appendChild(make('span', 'tile-more-label', '반경 안에 한 곳만 있어요'));
        }
        if (places[0]) more.appendChild(make('span', 'tile-more-label', '가장 가까운 곳 직선 ' + num(places[0].distance_m) + 'm'));
        tile.appendChild(more);
      }
      box.appendChild(tile);
    });
  }

  /* =========================================================
   * 상세: 대중교통 — 지하철·버스 큰 타일
   * ========================================================= */
  function renderTransitTiles() {
    var box = el.transitTiles;
    box.textContent = '';
    var t = state.transit;
    [['subway', '지하철역'], ['bus', '버스정류장']].forEach(function (x) {
      var type = x[0], label = x[1];
      var part = t.status === 'ok' ? t.data[type] : null;
      var places = part ? part.places : [];
      var tile = make('div', 'tile tile-big');
      var head = make('button', 'tile-head');
      head.type = 'button';
      head.appendChild(iconBubble(type, 'tile-icon tile-icon-big'));
      var txt = make('span', 'tile-big-text');
      txt.appendChild(make('span', 'tile-type', label));
      if (t.status === 'loading') txt.appendChild(make('strong', 'tile-time', LOADING));
      else if (!places.length) {
        txt.appendChild(make('strong', 'tile-time tile-none', NO_DATA));
        var why = part && part.error ? part.error : (t.status === 'error' ? t.message : '반경 ' + (part ? distText(part.radius_m) : '') + ' 안에서 찾지 못했어요');
        txt.appendChild(make('span', 'tile-detail', why));
      } else {
        txt.appendChild(make('strong', 'tile-time', '도보 ' + places[0].walk_min + '분'));
        txt.appendChild(make('span', 'tile-name-plain', places[0].name + ' · ' + num(places[0].distance_m) + 'm'));
      }
      head.appendChild(txt);
      head.addEventListener('click', function () {
        if (!places[0]) return;
        window.MapView.setFilter(type);
        window.MapView.focusPlace(type, places[0]);
      });
      tile.appendChild(head);
      if (places[1]) {
        var line = make('div', 'pl tile-second');
        var name = make('span', 'pl-name');
        name.appendChild(placeButton(places[1], type));
        if (places[1].detail) name.appendChild(make('small', 'pl-detail', places[1].detail));
        line.appendChild(name);
        var time = make('span', 'pl-time', '도보 ' + places[1].walk_min + '분');
        time.appendChild(make('small', null, num(places[1].distance_m) + 'm'));
        line.appendChild(time);
        tile.appendChild(line);
      }
      box.appendChild(tile);
    });
  }

  /* =========================================================
   * 상세: 통학 (학교·직장 경로)
   * ========================================================= */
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
    var box = el.commuteResult;
    box.textContent = '';
    var p = state.places.filter(function (x) { return x.id === state.placeView; })[0];
    if (!p) { box.appendChild(make('p', 'rent-meta', '04에서 장소를 골라 주세요.')); return; }
    var dest = p.dest;
    var head = make('div', 'commute-dest', (PLACE_ICON[p.kind] || '📍') + ' ' + p.kind + ' · ' + (dest ? (dest.place_name || dest.label) : p.query));
    if (dest && dest.place_name) head.appendChild(make('small', null, dest.label));
    box.appendChild(head);

    // 주 횟수는 여기서도 바꿀 수 있다 (다시 부르지 않고 계산만)
    var daysSel = make('select', 'days-inline');
    daysSel.setAttribute('aria-label', '일주일에 가는 날');
    for (var d = 1; d <= 7; d++) { var o = make('option', null, '주 ' + d + '일'); o.value = d; if (d === p.days) o.selected = true; daysSel.appendChild(o); }
    daysSel.addEventListener('change', function () { p.days = Number(daysSel.value); renderAll(); });

    // 대중교통 / 도보: 04의 '표시 경로'와 같은 값을 쓴다 (여기서 바꿔도 04가 같이 바뀐다)
    var modeRow = make('div', 'mode-row');
    var seg = make('div', 'mode-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '경로 방식');
    [['transit', '🚇 대중교통'], ['walk', '🚶 도보']].forEach(function (m) {
      var b = make('button', 'mode-btn', m[1]);
      b.type = 'button';
      b.setAttribute('aria-pressed', state.routeMode === m[0] ? 'true' : 'false');
      b.addEventListener('click', function () { setRouteMode(m[0]); });
      seg.appendChild(b);
    });
    modeRow.appendChild(seg);
    if (state.routeMode === 'transit') modeRow.appendChild(daysSel);   // 교통비 계산에만 쓰는 주 횟수
    box.appendChild(modeRow);

    if (state.routeMode === 'walk') {
      var w = p.walk || {};
      if (w.status === 'loading' || !w.status) { box.appendChild(make('p', 'rent-meta', '도보 경로를 찾는 중…')); return; }
      if (w.status !== 'ok') { box.appendChild(make('p', 'rent-meta', w.message || '도보 경로를 찾지 못했어요.')); return; }
      var ws = make('div', 'commute-stats commute-stats-2');
      ws.appendChild(commuteStat('걸리는 시간', '약 ' + w.data.total_time_min + '분'));
      ws.appendChild(commuteStat('걷는 거리', distText(w.data.distance_m)));
      box.appendChild(ws);
      box.appendChild(make('p', 'commute-legs', '카카오 도보 경로 기준이에요. 걸어가면 교통비는 들지 않아요.'));
      if (w.data.landing_url) {
        var wl = make('a', 'commute-link', '카카오맵에서 도보 경로 자세히 보기 ↗');
        wl.href = w.data.landing_url;
        wl.target = '_blank';
        wl.rel = 'noopener noreferrer';
        box.appendChild(wl);
      }
      return;
    }

    if (p.status === 'loading') { box.appendChild(make('p', 'rent-meta', '경로를 찾는 중…')); return; }
    if (p.status !== 'ok') { box.appendChild(make('p', 'rent-meta', p.message || '대중교통 경로를 찾지 못했어요.')); return; }

    var route = p.route;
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
      monthly.appendChild(make('strong', 'kpi-value', '약 ' + won(monthlyFare(route, p.days))));
      monthly.appendChild(make('small', 'commute-formula',
        '편도 ' + won(route.fare_won) + ' × 2(왕복) × 주 ' + p.days + '일 × ' + WEEKS_PER_MONTH + '주 · 정가 기준'));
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
   * 04 주요 장소까지: 장소마다 핵심 한 줄 (시간 · 환승 · 한 달 교통비)
   * ========================================================= */
  function placeSummary(p) {
    if (!state.home) return '집 위치를 찾으면 계산해요';
    if (state.routeMode === 'walk') {
      var w = p.walk || {};
      if (w.status === 'loading' || p.status === 'loading') return '도보 경로를 찾는 중…';
      if (w.status !== 'ok') return w.message || '도보 경로를 찾지 못했어요';
      return '도보 약 ' + w.data.total_time_min + '분 · ' + distText(w.data.distance_m);
    }
    if (p.status === 'loading') return '경로를 찾는 중…';
    if (p.status !== 'ok') return p.message || '경로를 찾지 못했어요';
    var r = p.route;
    return '약 ' + r.total_time_min + '분 · 환승 ' + r.transfers + '회' +
      (r.fare_won == null ? '' : ' · 한 달 약 ' + won(monthlyFare(r, p.days)) + ' (주 ' + p.days + '일)');
  }

  function renderPlaces() {
    var box = el.placesList;
    box.textContent = '';
    el.placesHint.hidden = state.places.length > 0;
    state.places.forEach(function (p) {
      var li = make('li', 'place-row');
      var main = make('button', 'place-main');
      main.type = 'button';
      main.appendChild(make('span', 'place-icon', PLACE_ICON[p.kind] || '📍'));
      var txt = make('span', 'place-text');
      txt.appendChild(make('strong', null, p.kind + ' · ' + (p.dest ? (p.dest.place_name || p.dest.label) : p.query)));
      txt.appendChild(make('span', 'place-sum', placeSummary(p)));
      main.appendChild(txt);
      main.addEventListener('click', function () { state.placeView = p.id; lastCard = main; openDetail('commute'); });
      li.appendChild(main);
      var rm = make('button', 'link-btn', '✕');
      rm.type = 'button';
      rm.setAttribute('aria-label', p.kind + ' 장소 빼기');
      rm.addEventListener('click', function () {
        state.places.splice(state.places.indexOf(p), 1);
        if (state.placeView === p.id) { state.placeView = null; if (state.view === 'commute') closeDetail(); }
        renderAll(); renderSetupPlaces();
      });
      li.appendChild(rm);
      box.appendChild(li);
    });
    var pc = $('mb-places-count'); if (pc) pc.textContent = String(state.places.length);
  }

  /* =========================================================
   * 상세 화면 제목 옆 ⓘ: 출처·기준 시점·계산 방식
   * ========================================================= */
  function infoLines(view) {
    var loc = state.location;
    var locLine = ['위치', loc ? (loc.place_name ? loc.place_name + ' · ' : '') + loc.label + ' (' + loc.source + ')' +
      (loc.is_temporary ? ' · 동네 기준점이 정해지기 전이라 검색어 ‘' + loc.search_query + '’로 찾은 임시 위치예요' : '') : '카카오 로컬 API'];
    if (view === 'rent') {
      var rent = state.rent.data;
      return [
        ['출처', rent ? sourceLine(rent.source) : '국토교통부 전월세 실거래가(단독·다가구, 연립·다세대, 오피스텔)'],
        ['계산', '집이 있는 법정동의 최근 6개월 월세 계약(월세 0원인 전세는 뺌)으로 평균과 중간값을 내고 만 원 단위로 반올림했어요. 중간값은 금액 순으로 줄 세운 가운데 값이라 비싼 계약 몇 개에 덜 흔들려요. 원룸 계약이 10건보다 적으면 참고만 하세요.'],
        ['원룸 기준', (rent ? rent.oneroom.max_area_m2 : 33) + '㎡(약 10평) 이하 계약만 모았어요. 면적 항목: ' +
          (rent ? rent.oneroom.area_fields.map(function (f) { return f.label + '는 ' + f.field; }).join(', ') : '연립·다세대·오피스텔은 전용면적, 단독·다가구는 계약면적') +
          '. 단독·다가구의 면적 항목은 공식 이름이 ‘연면적’이지만 기술문서에 예전 이름이 ‘계약면적’으로 적혀 있고 값도 계약한 집 크기라서 그대로 썼어요.'],
        locLine
      ];
    }
    if (view === 'commute') {
      var vp = state.places.filter(function (x) { return x.id === state.placeView; })[0];
      if (state.routeMode === 'walk') {
        var wd = vp && vp.walk && vp.walk.data;
        return [
          ['출처', wd ? sourceLine(wd.source) : '카카오 도보 경로(실시간)'],
          ['계산', '카카오 도보 경로의 전체 시간(초)을 분으로 바꿨어요. 실제 걷는 속도에 따라 달라질 수 있어요.'],
          locLine
        ];
      }
      var route = vp && vp.route;
      return [
        ['출처', route ? sourceLine(route.source) : '카카오 대중교통 경로(실시간)'],
        ['계산', '경로 중 가장 빨리 가는 경로로 계산해요. 요금은 정가 기준이고 정기권·할인은 반영하지 않았어요. 한 달 교통비 = 편도 × 2 × 주 횟수 × ' + WEEKS_PER_MONTH + '주.'],
        locLine
      ];
    }
    if (view === 'life') {
      var f = state.facilities.data;
      var src = f && f.facilities[0] ? f.facilities[0].source : null;
      return [
        ['출처', src ? sourceLine(src) : '카카오 장소 검색(실시간)'],
        ['계산', f ? '반경 ' + (f.radius_m / 1000) + 'km 안에서 종류마다 가까운 2곳을 찾았어요. 도보 시간은 ' + f.distance_basis + '를 시속 ' + f.walk_speed_kmh + 'km로 걸었을 때의 대략적인 시간이라 실제 길로는 더 걸릴 수 있어요.' : '직선거리 기준 대략의 도보 시간이에요.'],
        ['요약 카드', '가장 가까운 곳이 ' + NEAR_MIN + '분 안인 종류 수를 세요.'],
        locLine
      ];
    }
    if (view === 'transit') {
      var t = state.transit.data;
      return [
        ['지하철역', t ? sourceLine(t.subway.source) : '카카오 장소 검색(실시간) · 지하철역 분류'],
        ['버스정류장', t ? sourceLine(t.bus.source) : '서울 열린데이터광장 서울시 버스정류소 위치정보'],
        ['계산', '도보 시간은 직선거리 기준 대략의 시간이에요. 같은 이름의 정류장(길 양쪽)은 하나로 합쳐 가까운 쪽을 보여 줘요.'],
        locLine
      ];
    }
    if (view === 'noise') {
      var nd = state.noise.data;
      var lines = [];
      if (nd && nd.status === 'ok') {
        lines.push(['출처', sourceLine(nd.source)]);
        lines.push(['계산', '집에서 가장 가까운 S-DoT 센서(' + nd.sensor.gu + ', ' + distText(nd.sensor.distance_m) + ')의 최근 ' + nd.period.days + '일 시간별 평균 소음을 낮(' + nd.hours.day + ')과 밤(' + nd.hours.night + ')으로 나눠 평균 냈어요. 소음 값이 비어 있는 센서는 건너뛰고, 1km보다 멀면 보여 주지 않아요.']);
      } else {
        lines.push(['출처', '서울 열린데이터광장 스마트서울 도시데이터 센서(S-DoT) 환경정보 · 집에서 1km 안 센서의 최근 7일 평균']);
      }
      lines.push(['센서 위치', nd ? nd.location_source.name + ' (' + nd.location_source.downloaded_at + ' 받음)' : 'S-DoT 설치 위치정보']);
      var ng = state.night.data;
      lines.push(['술집', (ng ? sourceLine(ng.source) : '카카오 장소 검색(실시간) · 음식점 > 술집') + ' · 집에서 직선 300m 안, 최대 45곳까지 세요. 결과는 저장하지 않아요.']);
      lines.push(['경사도', '아직 예시 데이터예요(화면 확인용, 실제 정보 아님).']);
      return lines;
    }
    return [
      ['AI 요약', '지금 화면의 수치(코드가 계산한 값)만 OpenAI에 보내 만들어요. 답에 넘긴 수치에 없는 숫자나 단정 표현이 있으면 다시 만들고, 그래도 안 되면 코드가 만든 기본 문장을 보여 줘요.'],
      ['내 메모', '이 화면에만 있고 AI나 서버로 보내지 않아요.']
    ];
  }

  /* =========================================================
   * 상세: 저장한 후보 (AI 요약 + 내 메모) — 기능은 그대로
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
    // 주요 장소 중 경로를 찾은 첫 번째 곳 (장소 이름은 보내지 않는다)
    var c = state.places.filter(function (x) { return x.status === 'ok'; })[0];
    if (c) {
      snap.commute = { minutes: c.route.total_time_min, transfers: c.route.transfers, days: c.days };
      if (c.route.fare_won != null) snap.commute.monthly_won = monthlyFare(c.route, c.days);
    }
    if (state.noise.status === 'ok' && state.noise.data.status === 'ok') {
      snap.noise = { day: state.noise.data.day_avg_db, night: state.noise.data.night_avg_db };
    }
    return snap;
  }

  function refreshCurrentSnapshot() {
    var cand = currentCandidate();
    if (cand) cand.snapshot = buildSnapshot();
  }

  function updateSaveButton() {
    var saved = !!currentCandidate();
    el.saveBtn.textContent = saved ? '✓ 후보에 저장됨 · 빼기' : '♡ 이 집 후보로 저장';
    el.saveBtn.classList.toggle('is-saved', saved);
    el.saveBtn.disabled = !state.current;
    updateMenubar();
  }

  /* =========================================================
   * 맨 위 메뉴 막대 + 지금 동네의 메모·AI 요약 창
   * 저장하지 않은 동네의 메모·요약은 '초안'(state.draft)으로 화면 메모리에만 둔다.
   * ========================================================= */
  var mb = {
    areaBtn: null, areaName: null, areaList: null, noteBtn: null, saveBtn: null,
    candsBtn: null, count: $('mb-cands-count'), placesBtn: $('mb-places-btn'), hello: $('mb-hello'),
    note: $('mb-note'), noteTitle: $('mb-note-title'), noteAi: $('mb-note-ai'), noteMemo: $('mb-note-memo'),
    noteSave: null, noteClose: null
  };
  // 👤 메뉴: 들어가기 · 나가기 · 내 정보 모두 지우기
  var acct = {
    drop: $('mb-acct-drop'), state: $('mb-acct-state'), login: $('mb-login'),
    logout: $('mb-logout'), del: $('mb-delete'), msg: $('mb-acct-msg')
  };

  function currentDraft() {
    if (!state.current) return null;
    var key = candidateKey(state.current);
    if (!state.draft || state.draft.key !== key) state.draft = { key: key, ai: { status: 'none' }, memo: '' };
    return state.draft;
  }
  // 메모 창이 다루는 대상: 저장한 동네면 그 후보, 아니면 초안
  function noteHolder() { return currentCandidate() || currentDraft(); }

  function updateMenubar() {
    if (mb.count) mb.count.textContent = String(state.candidates.length);
    if (el.homeName) el.homeName.textContent = state.current ? state.current.name : '…';
    if (mb.hello) mb.hello.textContent = state.account ? '👤 ' + state.account.nickname + '님 ▾' : '👤 들어가기 ▾';
    if (acct.state) acct.state.textContent = state.account
      ? state.account.nickname + '님으로 들어와 있어요. 주요 장소·저장한 집·메모·AI 요약이 저장돼요.'
      : '지금은 저장 없이 보는 중이에요. 새로고침하면 사라져요.';
    if (acct.login) acct.login.hidden = !!state.account;
    if (acct.logout) acct.logout.hidden = !state.account;
    if (acct.del) acct.del.hidden = !state.account;
    var nh = $('note-hint');
    if (nh) nh.textContent = (state.account
      ? '저장한 집의 메모와 AI 요약은 ' + state.account.nickname + '님 정보로 저장돼요(저장 전 집의 메모는 저장하지 않아요).'
      : '메모는 이 화면에만 있고 새로고침하면 사라져요. 👤 들어가기로 들어오면 저장돼요.') +
      ' 내 메모는 AI에 보내지 않아요. 후보는 3곳까지 저장할 수 있어요.';
    var ht = $('hero-title');
    if (ht) ht.textContent = state.nickname ? state.nickname + '님, 자취 전에 동네를 미리 살아 보세요' : '자취 전에 동네를 미리 살아 보세요';
  }

  var flashTimer = null;
  function flashMessage(text) {
    el.formMsg.textContent = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { if (el.formMsg.textContent === text) el.formMsg.textContent = ''; }, 3500);
  }

  function renderNote() {
    if (!mb.note || mb.note.hidden || !state.current) return;
    var holder = noteHolder();
    var saved = !!currentCandidate();
    mb.noteTitle.textContent = state.current.name + (saved ? '' : ' · 저장 전');
    var box = mb.noteAi;
    box.textContent = '';
    var head = make('div', 'cand-box-head');
    head.appendChild(make('span', 'badge-ai', '✨ AI가 만든 요약'));
    var btn = make('button', 'btn btn-soft btn-small', holder.ai.status === 'none' ? '요약 만들기' : '다시 만들기');
    btn.type = 'button';
    btn.disabled = holder.ai.status === 'loading';
    btn.addEventListener('click', noteSummary);
    head.appendChild(btn);
    box.appendChild(head);
    if (holder.ai.status === 'none') box.appendChild(make('p', 'cand-ai-empty', '버튼을 누르면 이 동네 수치로 한두 줄 요약을 만들어요.'));
    else if (holder.ai.status === 'loading') box.appendChild(make('p', 'cand-ai-empty', '요약을 만드는 중…'));
    else if (holder.ai.status === 'error') box.appendChild(make('p', 'cand-ai-empty', holder.ai.reason));
    else {
      box.appendChild(make('p', 'cand-ai-text', holder.ai.text));
      if (holder.ai.by === 'code') box.appendChild(make('p', 'cand-ai-note', '기본 문장 · ' + holder.ai.reason));
    }
    if (document.activeElement !== mb.noteMemo) mb.noteMemo.value = holder.memo || '';
  }

  // 메모 창에서 요약 만들기: 보내는 것은 수치뿐 (내 메모는 보내지 않는다)
  function noteSummary() {
    var holder = noteHolder();
    var cand = currentCandidate();
    holder.snapshot = buildSnapshot();
    var others = state.candidates.filter(function (c) { return c !== holder && c.snapshot; })
      .map(function (c) { return c.snapshot; });
    holder.ai = { status: 'loading' };
    renderNote();
    window.Api.getSummary(holder.snapshot, others).then(function (res) {
      holder.ai = { status: 'done', text: res.text, by: res.by, reason: res.reason || '' };
    }).catch(function (err) {
      holder.ai = { status: 'error', reason: err.message };
    }).then(function () {
      renderNote();
      renderCandidates();
    });
  }

  // 05 오른쪽 메모: 쓰는 대로 지금 동네(저장한 후보 또는 초안)에 붙는다
  mb.noteMemo.addEventListener('input', function () {
    var holder = noteHolder();
    if (holder) holder.memo = mb.noteMemo.value;
    var cand = currentCandidate();
    if (cand) renderCandidates();
  });
  if (mb.placesBtn) mb.placesBtn.addEventListener('click', function () { openSetup(true); });

  function renderAiBox(cand) {
    var box = cand.aiBox;
    if (!box) return;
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

  function candLine(c) {
    var s = c.snapshot || {}, parts = [];
    if (s.rent_median != null) parts.push('월세 ' + s.rent_median + '만');
    if (s.subway) parts.push('역 ' + s.subway.walk_min + '분');
    if (s.noise) parts.push('밤 ' + s.noise.night + 'dB');
    return parts.join(' · ') || '수치를 불러오는 중';
  }

  // 저장한 집으로 돌아가기: 저장할 때 기억해 둔 위치(화면 메모리)로 바로 이동
  function goToCandidate(c) {
    if (c.kind === 'area') {
      var area = state.areas.filter(function (a) { return a.id === c.id; })[0];
      if (area) selectArea(area);
    } else if (c.loc) {
      chooseHome(c.loc, c.name);
    } else {
      // 다시 들어와 불러온 집: 좌표는 저장하지 않으니 이름으로 다시 찾는다
      findByName(c.name).then(function (r) {
        if (!r) { flashMessage('‘' + c.name + '’ 위치를 다시 찾지 못했어요.'); return; }
        c.loc = r;
        chooseHome(r, c.name);
      }).catch(function (err) { flashMessage(err.message); });
    }
  }

  function removeCandidate(cand) {
    state.candidates.splice(state.candidates.indexOf(cand), 1);
    el.saveMsg.textContent = '';
    renderCandidates();
    updateSaveButton();
    renderNote();
  }

  // 메모장 위 탭: 저장한 집들 + (아직 저장 안 했으면) 지금 보는 곳
  function renderCandidates() {
    var box = el.noteTabs;
    if (!box) return;
    box.textContent = '';
    var cur = currentCandidate();
    var tabs = state.candidates.slice();
    if (state.current && !cur) tabs.push(null);   // null = 지금 보는 곳(저장 전)
    tabs.forEach(function (cand) {
      var isCur = cand ? cand === cur : true;
      var t = make('button', 'note-tab' + (isCur ? ' is-current' : '') + (cand ? '' : ' is-draft'));
      t.type = 'button';
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', isCur ? 'true' : 'false');
      // 저장한 집은 폴더(.zip), 저장 전인 지금 집은 문서(.txt)처럼
      t.appendChild(make('span', 'note-tab-name', cand ? '📁 ' + cand.name + '.zip' : '📄 ' + state.current.name + '.txt'));
      t.appendChild(make('span', 'note-tab-line', cand ? candLine(cand) : '저장 전'));
      t.title = cand ? cand.name + ' — ' + candLine(cand) : '지금 보는 곳';
      if (cand && !isCur) t.addEventListener('click', function () { goToCandidate(cand); });
      box.appendChild(t);
    });
    updateMenubar();
    scheduleSave();
  }

  // 지금 동네를 후보로 저장한다. 저장 전에 메모 창에서 쓴 메모·AI 요약(초안)이 있으면 그대로 옮긴다.
  function saveCurrent() {
    if (!state.current || currentCandidate()) return false;
    if (state.candidates.length >= MAX_CANDIDATES) {
      var full = '후보는 ' + MAX_CANDIDATES + '곳까지 저장할 수 있어요. 하나를 빼고 저장해 주세요.';
      el.saveMsg.textContent = full;
      flashMessage(full);
      return false;
    }
    var draft = currentDraft();
    state.candidates.push({
      kind: state.current.kind, id: state.current.id, name: state.current.name,
      loc: state.location,                 // 다시 돌아올 때 쓰는 위치 (화면 메모리에만)
      snapshot: buildSnapshot(),
      ai: draft && draft.ai ? draft.ai : { status: 'none' },
      memo: draft ? draft.memo : ''
    });
    state.draft = null;
    el.saveMsg.textContent = '';
    renderCandidates();
    updateSaveButton();
    renderNote();
    return true;
  }

  // 저장 버튼: 저장 전이면 저장, 저장했으면 후보에서 빼기
  el.saveBtn.addEventListener('click', function () {
    var cand = currentCandidate();
    if (cand) removeCandidate(cand); else saveCurrent();
  });

  /* =========================================================
   * 다시 그리기
   * ========================================================= */
  function renderDetail() {
    if (!state.view) return;
    setInfo(el.detailInfo, infoLines(state.view));
    if (state.view === 'rent') renderRentDetail();
    else if (state.view === 'noise') renderNoiseDetail();
    else if (state.view === 'life') renderLifeTiles();
    else if (state.view === 'transit') renderTransitTiles();
    else if (state.view === 'commute') renderCommute();
  }

  function renderAll() {
    if (state.current) refreshCurrentSnapshot();   // 저장한 후보의 수치를 최신으로 (화면 메모리)
    renderCards();
    renderPlaces();
    renderDetail();
    renderCandidates();
    renderNote();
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

  function loadNight(loc, seq) {
    state.night = { status: 'loading', data: null, message: '' };
    renderAll();
    return window.Api.getNightlife(loc.lat, loc.lng).then(function (data) {
      if (seq !== state.lookupSeq) return;
      state.night = { status: 'ok', data: data, message: '' };
      renderAll();
      window.MapView.showPlaces('night', [{ type: 'bar', label: '술집', places: data.places }]).catch(function () {});
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
      state.night = { status: 'error', data: null, message: err.message };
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

  // 집 위치가 바뀌면 등록한 주요 장소까지 경로를 모두 다시 찾는다
  function setHome(loc) {
    state.home = loc ? { lat: loc.lat, lng: loc.lng } : null;
    state.places.forEach(loadPlaceRoute);
  }

  function loadPlaceRoute(p) {
    var seq = p.seq = (p.seq || 0) + 1;
    p.route = null;
    if (!p.dest) return Promise.resolve();
    if (!state.home) { p.status = 'error'; p.message = '집 위치를 먼저 찾아야 경로를 볼 수 있어요.'; renderAll(); return Promise.resolve(); }
    p.status = 'loading';
    // 도보 경로도 함께 (04에서 '도보 최저 시간'을 고르면 바로 보이게)
    p.walk = { status: 'loading' };
    window.Api.getWalkRoute(state.home, p.dest).then(function (w) {
      if (seq !== p.seq) return;
      p.walk = w.noRoute ? { status: 'none', message: w.message } : { status: 'ok', data: w };
      renderAll();
    }).catch(function (err) {
      if (seq !== p.seq) return;
      p.walk = { status: 'error', message: err.message };
      renderAll();
    });
    renderAll();
    return window.Api.getTransitRoute(state.home, p.dest).then(function (route) {
      if (seq !== p.seq) return;
      if (route.noRoute) { p.status = 'noroute'; p.message = route.message; }
      else { p.status = 'ok'; p.route = route; p.message = ''; }
      renderAll();
    }).catch(function (err) {
      if (seq !== p.seq) return;
      p.status = 'error';
      p.message = err.message;
      renderAll();
    });
  }

  /* =========================================================
   * 시작 창: ① 닉네임 → ② 주요 장소 (＋로 다시 열면 ②만)
   * 닉네임·장소는 이 화면 메모리에만 둔다.
   * ========================================================= */
  var setup = {
    dlg: $('setup'), title: $('setup-title'), close: $('setup-close'),
    nick: $('setup-nick'), pin: $('setup-pin'), next: $('setup-next'), skip1: $('setup-skip1'),
    enterForm: $('enter-form'), msg1: $('setup-msg'),
    kicker2: $('setup-kicker2'), form: $('place-form'), query: $('place-query'), days: $('place-days'),
    msg: $('place-message'), list: $('setup-places'), done: $('setup-done'), kind: '학교',
    results: $('place-results')
  };

  // 검색 결과를 목록으로 보여 주고, 누른 것을 onPick으로 넘긴다
  function renderPickList(listEl, results, onPick) {
    listEl.textContent = '';
    results.forEach(function (r) {
      var li = make('li');
      var b = make('button', 'pick');
      b.type = 'button';
      b.appendChild(make('strong', null, r.name));
      if (r.sub) b.appendChild(make('span', null, r.sub));
      b.addEventListener('click', function () { onPick(r); });
      li.appendChild(b);
      listEl.appendChild(li);
    });
  }

  function showStep(n) {
    setup.dlg.querySelectorAll('.setup-step').forEach(function (s) { s.hidden = s.getAttribute('data-step') !== String(n); });
    (n === 1 ? setup.nick : setup.query).focus();
  }

  function openSetup(onlyPlaces) {
    setup.title.textContent = onlyPlaces ? '주요 장소 추가' : '시작하기';
    setup.kicker2.hidden = !!onlyPlaces;
    setup.done.textContent = onlyPlaces ? '다 넣었어요' : '동네 보러 가기';
    setup.msg.textContent = '';
    setup.results.textContent = '';
    renderSetupPlaces();
    if (!setup.dlg.open) setup.dlg.showModal();
    showStep(onlyPlaces ? 2 : 1);
  }

  function renderSetupPlaces() {
    setup.list.textContent = '';
    state.places.forEach(function (p) {
      setup.list.appendChild(make('li', null, (PLACE_ICON[p.kind] || '📍') + ' ' + p.kind + ' · ' +
        (p.dest ? (p.dest.place_name || p.dest.label) : p.query) + ' · 주 ' + p.days + '일'));
    });
  }

  setup.dlg.querySelectorAll('.kind-chip').forEach(function (b) {
    b.addEventListener('click', function () {
      setup.kind = b.getAttribute('data-kind');
      setup.dlg.querySelectorAll('.kind-chip').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      setup.query.focus();
    });
  });
  /* ---------- ① 닉네임 + PIN ---------- */
  var enterCreate = false;     // 처음 보는 닉네임이라 '새로 만들기'를 기다리는 중
  function resetEnter() {
    if (!enterCreate) return;
    enterCreate = false;
    setup.next.textContent = '들어가기';
    setup.msg1.textContent = '';
  }
  setup.nick.addEventListener('input', resetEnter);
  setup.pin.addEventListener('input', function () { setup.pin.value = setup.pin.value.replace(/\D/g, '').slice(0, 6); resetEnter(); });

  function submitEnter() {
    var nick = setup.nick.value.trim(), pin = setup.pin.value;
    if (!nick) { setup.msg1.textContent = '닉네임을 적어 주세요.'; setup.nick.focus(); return; }
    if (!/^\d{4,6}$/.test(pin)) { setup.msg1.textContent = 'PIN은 숫자 4~6자리로 적어 주세요.'; setup.pin.focus(); return; }
    setup.next.disabled = true;
    setup.msg1.textContent = enterCreate ? '만드는 중…' : '확인하는 중…';
    window.Api.enterAccount(nick, pin, enterCreate).then(function (res) {
      setup.pin.value = '';
      enterCreate = false;
      setup.next.textContent = '들어가기';
      setup.msg1.textContent = '';
      signedIn(res.nickname, res.data, !res.created);
      // 불러온 주요 장소가 없으면 ②로, 있으면 바로 동네 보기
      if (state.places.length) setup.dlg.close(); else showStep(2);
    }).catch(function (err) {
      if (err.code === 'NO_USER') {
        enterCreate = true;
        setup.next.textContent = '이 닉네임으로 새로 만들기';
      } else if (err.code === 'WRONG_PIN' || err.code === 'LOCKED') {
        setup.pin.value = '';
        setup.pin.focus();
      }
      setup.msg1.textContent = err.message;
    }).then(function () { setup.next.disabled = false; });
  }
  setup.next.addEventListener('click', submitEnter);
  setup.enterForm.addEventListener('submit', function (e) { e.preventDefault(); submitEnter(); });
  // 닉네임에서 엔터 → PIN 칸으로. 한글 조합 중(isComposing)이면 조합이 끝난 뒤에 넘어간다.
  // (조합 중에 다음 칸으로 넘어가면 마지막 글자가 다음 칸에 한 번 더 들어가던 문제)
  var nickEnterPending = false;
  function nickGoNext() { setup.pin.focus(); }
  setup.nick.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) { nickEnterPending = true; return; }
    nickGoNext();
  });
  setup.nick.addEventListener('compositionend', function () {
    if (!nickEnterPending) return;
    nickEnterPending = false;
    setTimeout(nickGoNext, 0);   // 조합이 완전히 끝난 다음 차례에 넘어간다
  });
  setup.skip1.addEventListener('click', function () { setup.msg1.textContent = ''; showStep(2); });
  setup.done.addEventListener('click', function () { setup.dlg.close(); });
  setup.close.addEventListener('click', function () { setup.dlg.close(); });
  // 창을 닫으면(Esc 포함) 지도 크기를 다시 맞춘다
  setup.dlg.addEventListener('close', function () { setTimeout(window.MapView.relayout, 50); });
  el.placesAdd.addEventListener('click', function () { openSetup(true); });
  // 경로 방식(대중교통/도보)을 바꾼다: 04 메뉴와 상세 창 버튼이 같은 값을 쓴다
  function setRouteMode(mode) {
    state.routeMode = mode;
    el.routeMode.value = mode;
    renderAll();
  }
  el.routeMode.addEventListener('change', function () { setRouteMode(el.routeMode.value); });

  // 엔터나 '검색'은 후보만 보여 준다. 목록에서 골라야 등록된다.
  setup.form.addEventListener('submit', function (event) {
    event.preventDefault();   // 입력한 장소가 주소창(URL)에 남지 않게 한다
    var query = setup.query.value.trim();
    if (!query) { setup.msg.textContent = '장소 이름이나 주소를 입력해 주세요.'; setup.query.focus(); return; }
    var btn = setup.form.querySelector('button[type=submit]');
    btn.disabled = true;
    setup.msg.textContent = '찾는 중…';
    setup.results.textContent = '';
    window.Api.searchPlaces(query).then(function (res) {
      if (!res.results.length) { setup.msg.textContent = '찾지 못했어요. 이름이나 도로명 주소로 적어 주세요.'; return; }
      setup.msg.textContent = '아래에서 맞는 곳을 골라 주세요.';
      renderPickList(setup.results, res.results, function (r) {
        var kind = setup.kind, days = Number(setup.days.value);
        var p = { id: ++state.placeSeq, kind: kind, query: query, days: days, dest: r, route: null, status: 'none', message: '' };
        state.places.push(p);
        setup.msg.textContent = '✓ ' + kind + ' · ' + r.name + ' 추가했어요. 더 넣거나 아래 버튼을 눌러 주세요.';
        setup.results.textContent = '';
        setup.query.value = '';
        setup.query.focus();
        renderSetupPlaces();
        loadPlaceRoute(p);
      });
    }).catch(function (err) {
      setup.msg.textContent = err.message;
    }).then(function () { btn.disabled = false; });
  });

  function locationNotAvailable(message) {
    state.location = null;
    setHome(null);
    var msg = '위치를 찾지 못해서 자료를 찾을 수 없어요.';
    state.rent = { status: 'error', data: null, message: msg };
    state.noise = { status: 'error', data: null, message: msg };
    state.night = { status: 'error', data: null, message: msg };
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
    state.lifeType = null;
    el.mapTitle.textContent = '🗺 지도.app > ' + current.name;
    closeHomeDrop();
    renderAreaButtons();
    el.saveMsg.textContent = '';
    updateSaveButton();
    renderNote();   // 메모 창이 열려 있으면 새 동네 기준으로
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
    loadNight(loc, seq);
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

  function openHomeDrop(open) {
    el.homeDrop.hidden = !open;
    el.homeBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) el.input.focus();
  }
  function closeHomeDrop() { if (el.homeDrop) openHomeDrop(false); }
  el.homeBtn.addEventListener('click', function (e) { e.stopPropagation(); openHomeDrop(el.homeDrop.hidden); });
  el.homeDrop.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('click', closeHomeDrop);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeHomeDrop(); });

  // 고른 위치를 집으로: 예시 데이터(경사도)만 받아 오고, 위치는 고른 결과를 그대로 쓴다
  function chooseHome(loc, name) {
    var seq = ++state.lookupSeq;
    return window.Api.getPlaceInfo(name).then(function (info) {
      if (seq !== state.lookupSeq) return;
      el.formMsg.textContent = '';
      el.homeResults.textContent = '';
      showCurrent({ kind: 'address', id: null, name: name }, info);   // 동네 칩 선택은 풀린다
      loadAll(loc, seq);
    });
  }

  // 엔터나 '검색'은 후보만 보여 준다. 목록에서 골라야 집이 바뀐다.
  el.form.addEventListener('submit', function (event) {
    event.preventDefault();   // 주소가 주소창(URL)에 남지 않게 한다
    var address = el.input.value.trim();
    if (!address) { el.formMsg.textContent = '주소나 건물 이름을 입력해 주세요.'; el.input.focus(); return; }
    var submitBtn = el.form.querySelector('button[type=submit]');
    el.formMsg.textContent = '찾는 중…';
    el.homeResults.textContent = '';
    submitBtn.disabled = true;
    window.Api.searchPlaces(address).then(function (res) {
      if (!res.results.length) { el.formMsg.textContent = NOT_FOUND_MSG; el.input.focus(); return; }
      el.formMsg.textContent = '아래에서 맞는 곳을 골라 주세요.';
      renderPickList(el.homeResults, res.results, function (r) { chooseHome(r, r.name); });
    }).catch(function (err) {
      el.formMsg.textContent = err.message;
    }).then(function () {
      submitBtn.disabled = false;
    });
  });

  /* ---------- 맨 위 메뉴 막대의 시계 ---------- */
  (function startClock() {
    var clock = $('menubar-clock');
    if (!clock) return;
    function tick() {
      clock.textContent = new Date().toLocaleString('ko-KR', {
        month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit'
      });
    }
    tick();
    setInterval(tick, 30000);
  })();

  /* =========================================================
   * 닉네임 + PIN으로 들어온 사람의 저장 내용
   * 저장하는 것: 경로 방식, 주요 장소(종류·이름·주 며칠), 저장한 집(이름·메모·AI 요약), 마지막으로 본 집 이름
   * 저장하지 않는 것: 좌표·경로·검색 목록(카카오 결과), 현재 위치, 저장 전 집의 메모
   * ========================================================= */
  var saveTimer = null, lastSavedJson = null, restoring = false;
  function saveData() {
    return {
      route_mode: state.routeMode,
      places: state.places.map(function (p) { return { kind: p.kind, days: p.days, name: p.dest ? p.dest.name : p.query }; }),
      candidates: state.candidates.map(function (c) {
        return {
          kind: c.kind, id: c.id, name: c.name, memo: c.memo || '',
          ai: c.ai && c.ai.status === 'done' ? { text: c.ai.text, by: c.ai.by, reason: c.ai.reason || '' } : null
        };
      }),
      home: state.current ? { kind: state.current.kind, id: state.current.id, name: state.current.name } : null
    };
  }
  function scheduleSave() {
    if (!state.account || restoring) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      if (!state.account || restoring) return;
      var data = saveData(), json = JSON.stringify(data);
      if (json === lastSavedJson) return;
      window.Api.saveMyData(data).then(function () { lastSavedJson = json; }).catch(function (err) {
        if (err.status === 401) { state.account = null; updateMenubar(); flashMessage('다시 들어와야 저장돼요. 👤 메뉴에서 들어가 주세요.'); }
        else flashMessage('저장이 잠시 안 돼요: ' + err.message);
      });
    }, 800);
  }

  // 저장해 둔 이름으로 위치를 다시 찾는다 (좌표는 저장하지 않으므로)
  function findByName(name) {
    return window.Api.searchPlaces(name).then(function (res) {
      return res.results.filter(function (r) { return r.name === name; })[0] || res.results[0] || null;
    });
  }

  function restoreData(data) {
    restoring = true;
    state.routeMode = data.route_mode === 'walk' ? 'walk' : 'transit';
    el.routeMode.value = state.routeMode;
    state.places = [];
    (data.places || []).forEach(function (sp) {
      var p = { id: ++state.placeSeq, kind: sp.kind, query: sp.name, days: sp.days, dest: null, route: null, status: 'loading', message: '' };
      state.places.push(p);
      findByName(sp.name).then(function (r) {
        if (state.places.indexOf(p) === -1) return;
        if (!r) { p.status = 'error'; p.message = '‘' + sp.name + '’ 위치를 다시 찾지 못했어요.'; renderAll(); return; }
        p.dest = r;
        loadPlaceRoute(p);
      }).catch(function (err) { p.status = 'error'; p.message = err.message; renderAll(); });
    });
    state.candidates = (data.candidates || []).map(function (c) {
      return {
        kind: c.kind, id: c.id, name: c.name, loc: null, snapshot: null, memo: c.memo || '',
        ai: c.ai ? { status: 'done', text: c.ai.text, by: c.ai.by, reason: c.ai.reason || '' } : { status: 'none' }
      };
    });
    renderSetupPlaces();
    renderAll();
    var h = data.home, go = Promise.resolve();
    if (h && h.kind === 'area') {
      var area = state.areas.filter(function (a) { return a.id === h.id; })[0];
      if (area) go = Promise.resolve(selectArea(area));
    } else if (h && h.name) {
      go = findByName(h.name).then(function (r) { if (r) return chooseHome(r, h.name); });
    }
    return go.catch(function () {}).then(function () { restoring = false; });
  }

  // 들어왔을 때: 저장해 둔 내용이 있으면 그것으로 바꾸고, 없으면(새 닉네임) 지금 화면의 내용을 저장한다
  function signedIn(nickname, data) {
    state.account = { nickname: nickname };
    state.nickname = nickname;
    lastSavedJson = null;
    data = data || {};
    var has = (data.places || []).length || (data.candidates || []).length || data.home;
    var p = has ? restoreData(data) : Promise.resolve();
    updateMenubar();
    return p.then(function () { scheduleSave(); });
  }

  // 나가거나 지우면 이 화면에 있던 내 정보도 비운다 (같은 컴퓨터를 다른 사람이 쓸 수 있으니)
  function signedOut(message) {
    clearTimeout(saveTimer);
    state.account = null;
    state.nickname = '';
    state.places = [];
    state.candidates = [];
    state.draft = null;
    state.placeView = null;
    if (state.view === 'commute') closeDetail();
    lastSavedJson = null;
    renderSetupPlaces();
    renderAll();
    renderNote();
    updateSaveButton();
    acct.msg.textContent = message;
  }

  function openAcct(open) {
    acct.drop.hidden = !open;
    mb.hello.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) acct.msg.textContent = '';
  }
  mb.hello.addEventListener('click', function (e) { e.stopPropagation(); closeHomeDrop(); openAcct(acct.drop.hidden); });
  acct.drop.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('click', function () { openAcct(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') openAcct(false); });
  acct.login.addEventListener('click', function () { openAcct(false); openSetup(false); });
  acct.logout.addEventListener('click', function () {
    window.Api.logout().catch(function () {}).then(function () { signedOut('나갔어요. 이 화면의 내 정보도 비웠어요.'); });
  });
  acct.del.addEventListener('click', function () {
    if (!window.confirm('저장해 둔 주요 장소·집·메모·AI 요약과 닉네임을 모두 지울까요? 되돌릴 수 없어요.')) return;
    acct.del.disabled = true;
    window.Api.deleteMe().then(function () { signedOut('내 정보를 모두 지웠어요.'); })
      .catch(function (err) { acct.msg.textContent = err.message; })
      .then(function () { acct.del.disabled = false; });
  });

  /* ---------- 처음 들어왔을 때: 들어와 있던 사람이면 저장 내용을, 아니면 '신촌역 앞'을 보여 준다 ---------- */
  window.MapView.mountFilters($('map-filters'));
  renderCandidates();
  renderAll();
  updateMenubar();
  Promise.all([
    window.Api.getAreas(),
    window.Api.getMe().catch(function () { return null; })   // 저장소에 연결이 안 되면 저장 없이 보기
  ]).then(function (r) {
    state.areas = r[0];
    var me = r[1];
    renderAreaButtons();
    var first = state.areas.filter(function (a) { return a.id === DEFAULT_AREA_ID; })[0] || state.areas[0];
    if (me) {
      if (!(me.data && me.data.home) && first) selectArea(first);
      return signedIn(me.nickname, me.data);
    }
    openSetup(false);   // 처음 들어오면 닉네임·PIN → 주요 장소 (저장 없이 볼 수도 있음)
    if (first) return selectArea(first);
  }).catch(function (err) {
    el.formMsg.textContent = err.message;
  });
})();
