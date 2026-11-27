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
    { type: 'printcafe', label: '프린트카페' }, { type: 'laundry', label: '세탁소' }
  ];
  var VIEWS = {
    rent: '원룸 월세', commute: '통학', life: '생활 편의', transit: '대중교통', noise: '밤 소음', saved: '저장한 후보'
  };

  // 모든 상태는 이 화면의 메모리에만 둔다(새로고침하면 사라짐). 사용자가 적은 장소는 저장하지 않는다.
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
    commute: { dest: null, route: null, status: 'none', message: '' },
    commuteSeq: 0,
    view: null,                 // 열린 상세 화면
    lifeType: null              // 생활 편의 상세에서 고른 종류
  };

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    form: $('address-form'), input: $('address-input'), formMsg: $('form-message'),
    areaButtons: $('area-buttons'),
    map: $('map'), mapStatus: $('map-status'), mapTitle: $('map-title'), mapWrap: document.querySelector('.map-wrap'),
    cards: { rent: $('card-rent'), commute: $('card-commute'), life: $('card-life'),
             transit: $('card-transit'), noise: $('card-noise'), saved: $('card-saved') },
    detail: $('detail'), detailTitle: $('detail-title'), detailClose: $('detail-close'),
    detailInfoBtn: $('detail-info-btn'), detailInfo: $('detail-info'),
    rentDetail: $('rent-detail'), stats: $('stats'), noiseDetail: $('noise-detail'),
    lifeTiles: $('life-tiles'), transitTiles: $('transit-tiles'),
    commuteForm: $('commute-form'), commuteInput: $('commute-input'), commuteDays: $('commute-days'),
    commuteMsg: $('commute-message'), commuteResult: $('commute-result'),
    saveBtn: $('save-btn'), saveMsg: $('save-message'), savedEmpty: $('saved-empty'), savedList: $('saved-list')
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
  function monthlyFare(route) {
    return Math.round(route.fare_won * 2 * Number(el.commuteDays.value) * WEEKS_PER_MONTH);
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

    // 통학
    var cm = state.commute;
    if (cm.status === 'none') card(c.commute, '🎒', '통학', '학교 등록', '시간과 한 달 교통비를 알려 줘요', { accent: true });
    else if (cm.status === 'loading') card(c.commute, '🎒', '통학', LOADING, '경로를 찾는 중');
    else if (cm.status === 'ok') {
      card(c.commute, '🎒', '통학', cm.route.total_time_min + '분',
        cm.route.fare_won == null ? '한 달 교통비 자료 없음' : '한 달 약 ' + won(monthlyFare(cm.route)) + ' · 주 ' + el.commuteDays.value + '일');
    } else card(c.commute, '🎒', '통학', '경로 없음', '눌러서 확인');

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

    // 대중교통
    var t = state.transit;
    if (t.status === 'loading') card(c.transit, '🚇', '대중교통', LOADING, '찾는 중');
    else if (t.status === 'error') card(c.transit, '🚇', '대중교통', NO_DATA, '잠시 뒤 다시 볼 수 있어요');
    else {
      var sw = t.data.subway.places[0], bus = t.data.bus.places[0];
      if (sw) card(c.transit, '🚇', '대중교통', '역 ' + sw.walk_min + '분', (bus ? '버스 ' + bus.walk_min + '분 · ' : '') + sw.name);
      else if (bus) card(c.transit, '🚇', '대중교통', '버스 ' + bus.walk_min + '분', '가까운 지하철역 자료 없음');
      else card(c.transit, '🚇', '대중교통', NO_DATA, '가까운 역·정류장을 찾지 못했어요');
    }

    // 밤 소음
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

    // 저장한 후보
    var count = state.candidates.length;
    card(c.saved, '💜', '저장한 후보', count + '곳',
      count ? 'AI 요약·내 메모 보기' : (state.current ? '지금 동네 저장하기' : ''));
  }

  /* =========================================================
   * 상세 화면 열기·닫기
   * ========================================================= */
  var lastCard = null;

  function openDetail(view, focusTarget) {
    state.view = view;
    // 창 제목: 폴더 이름 · 우리말 이름 (예: 월세.zip · 원룸 월세)
    el.detailTitle.textContent = el.cards[view].getAttribute('data-file') + ' · ' + VIEWS[view];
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

  Object.keys(el.cards).forEach(function (view) {
    el.cards[view].addEventListener('click', function () {
      lastCard = el.cards[view];
      // 학교를 아직 안 넣었으면 통학 상세를 열고 입력칸으로 바로
      openDetail(view, view === 'commute' && state.commute.status === 'none' ? el.commuteInput : null);
    });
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
   * 상세: 생활 편의 — 아이콘 타일 7개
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
    var c = state.commute, box = el.commuteResult;
    box.textContent = '';
    if (c.status === 'none') return;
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
      var route = state.commute.route;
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

  function refreshCurrentSnapshot() {
    var cand = currentCandidate();
    if (cand) cand.snapshot = buildSnapshot();
  }

  function updateSaveButton() {
    var saved = !!currentCandidate();
    el.saveBtn.textContent = saved ? '✓ ' + state.current.name + ' 저장됨' : '♡ ' + (state.current ? state.current.name + ' ' : '') + '후보로 저장';
    el.saveBtn.disabled = saved || !state.current;
    updateMenubar();
  }

  /* =========================================================
   * 맨 위 메뉴 막대 + 지금 동네의 메모·AI 요약 창
   * 저장하지 않은 동네의 메모·요약은 '초안'(state.draft)으로 화면 메모리에만 둔다.
   * ========================================================= */
  var mb = {
    areaBtn: $('mb-area-btn'), areaName: $('mb-area-name'), areaList: $('mb-area-list'),
    noteBtn: $('mb-note-btn'), saveBtn: $('mb-save-btn'), candsBtn: $('mb-cands-btn'), count: $('mb-cands-count'),
    note: $('mb-note'), noteTitle: $('mb-note-title'), noteAi: $('mb-note-ai'), noteMemo: $('mb-note-memo'),
    noteSave: $('mb-note-save'), noteClose: $('mb-note-close')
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
    if (!mb || !mb.areaName) return;
    mb.areaName.textContent = state.current ? (state.current.kind === 'area' ? state.current.name : '검색한 주소') : '…';
    var saved = !!currentCandidate();
    mb.saveBtn.textContent = saved ? '✓ 저장됨' : '♡ 저장';
    mb.saveBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
    mb.saveBtn.disabled = !state.current;
    mb.count.textContent = String(state.candidates.length);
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
    mb.noteTitle.textContent = '메모 > ' + state.current.name;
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
    mb.noteSave.textContent = saved ? '✓ ' + state.current.name + ' 저장됨' : '♡ ' + state.current.name + ' 후보로 저장';
    mb.noteSave.disabled = saved;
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
      if (cand && cand.aiBox && state.candidates.indexOf(cand) !== -1) renderAiBox(cand);
    });
  }

  function setOpen(btn, panel, open) {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function closeMenus() {
    if (mb.areaList) setOpen(mb.areaBtn, mb.areaList, false);
  }
  function closeNote() {
    if (!mb.note || mb.note.hidden) return;
    setOpen(mb.noteBtn, mb.note, false);
    if (state.view === 'saved') renderCandidates();   // 메모 창에서 고친 메모를 후보 목록에도
  }

  if (mb.areaBtn) {
    mb.areaBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      setOpen(mb.areaBtn, mb.areaList, mb.areaList.hidden);
    });
    mb.areaList.addEventListener('click', function (e) {
      if (e.target.closest('.area-btn')) closeMenus();   // 동네를 고르면 목록을 닫는다
      e.stopPropagation();
    });
    mb.noteBtn.addEventListener('click', function () {
      if (mb.note.hidden) { setOpen(mb.noteBtn, mb.note, true); renderNote(); mb.noteMemo.focus({ preventScroll: true }); }
      else closeNote();
    });
    mb.noteClose.addEventListener('click', closeNote);
    mb.noteMemo.addEventListener('input', function () {
      var holder = noteHolder();
      if (holder) holder.memo = mb.noteMemo.value;
    });
    mb.noteSave.addEventListener('click', saveCurrent);
    mb.saveBtn.addEventListener('click', function () {
      if (currentCandidate()) { openDetail('saved'); return; }   // 이미 저장했으면 후보 창을 연다
      if (saveCurrent()) flashMessage('♡ ' + state.current.name + '을(를) 후보로 저장했어요');
    });
    mb.candsBtn.addEventListener('click', function () { openDetail('saved'); });
    document.addEventListener('click', closeMenus);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeMenus(); closeNote(); }
    });
  }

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
    el.savedEmpty.hidden = state.candidates.length > 0;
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
        renderCards();
      });
      head.appendChild(remove);
      li.appendChild(head);

      cand.aiBox = make('div', 'cand-box cand-ai');
      li.appendChild(cand.aiBox);
      renderAiBox(cand);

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
      snapshot: buildSnapshot(),
      ai: draft && draft.ai ? draft.ai : { status: 'none' },
      memo: draft ? draft.memo : ''
    });
    state.draft = null;
    el.saveMsg.textContent = '';
    renderCandidates();
    updateSaveButton();
    renderCards();
    renderNote();
    return true;
  }

  el.saveBtn.addEventListener('click', saveCurrent);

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
    else if (state.view === 'saved') updateSaveButton();
  }

  function renderAll() {
    if (state.current) refreshCurrentSnapshot();   // 저장한 후보의 수치를 최신으로 (화면 메모리)
    renderCards();
    renderDetail();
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
    el.mapTitle.textContent = '지도 > ' + current.name;   // 지도 창 제목에 지금 보는 동네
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
        showCurrent({ kind: 'address', id: null, name: address }, info);   // 동네 칩 선택은 풀린다
        loadAll(loc, seq);
      });
    }).catch(function (err) {
      if (seq !== state.lookupSeq) return;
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

  /* ---------- 처음 들어왔을 때: '신촌역 앞'을 선택한 상태로 보여 준다 ---------- */
  window.MapView.mountFilters($('map-filters'));
  renderCandidates();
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
