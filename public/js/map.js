/* 카카오맵 표시
 * - JS 키는 코드에 적지 않고 서버(/api/config)에서 받아 온다.
 * - 공식 문서대로 autoload=false 로 불러온 뒤 kakao.maps.load(콜백) 안에서 지도를 만든다.
 * - 집 위치와 장소들은 3D 아이콘(public/icons/)을 커스텀 오버레이로 올린다. 지도에는 아이콘만 보인다.
 * - 화면에서 겹치는 아이콘은 하나로 묶어(귀퉁이에 개수) 보여 주고, 누르면 그 자리로 확대해 펼친다.
 * - 위 종류 버튼으로 한 종류만 볼 수 있다.
 * - 위치 결과는 지도에 표시만 하고 어디에도 저장하지 않는다.
 * 쓰는 카카오 기능(공식 문서 확인): Map, LatLng, LatLngBounds, CustomOverlay, setBounds, setLevel(anchor·animate),
 *   getLevel, panTo, getProjection().containerPointFromCoords, event.addListener/removeListener('idle', 'click') */
(function () {
  var SDK_URL = 'https://dapi.kakao.com/v2/maps/sdk.js';
  var DEFAULT_LEVEL = 4;
  var DROP_DELAY_MS = 60;        // 아이콘이 하나씩 떨어지는 간격
  var CLUSTER_PX = 46;           // 화면에서 이 거리(px)보다 가까우면 하나로 묶는다 (아이콘 40px + 여유)
  var CLUSTER_PX_LABEL = 60;     // '도보 N분' 글자를 같이 보여 줄 때('전체')는 글자까지 안 겹치게 더 넓게
  var FIT_NEAR_M = 700;          // 지도 범위는 집 둘레 이 거리 안의 장소만 보이게 맞춘다
  var FIT_MAX_LEVEL = 5;         // 그래도 이보다 멀리(축척 250m보다 넓게)는 축소하지 않는다
  function clusterPx() { return filter === 'all' ? CLUSTER_PX_LABEL : CLUSTER_PX; }
  var FOCUS_LEVEL = 2;           // 목록에서 가게를 눌렀을 때 확대 수준
  var MIN_LEVEL = 1;             // 일반 지도에서 가장 크게 확대한 수준 (공식 문서: ROADMAP 1~14)

  // 종류 → 아이콘 파일
  var ICONS = {
    mart: 'icons/mart.png',
    convenience: 'icons/convenience.png',
    daiso: 'icons/living.png',
    oliveyoung: 'icons/cosmetics.png',
    studycafe: 'icons/studycafe.png',
    printcafe: 'icons/printcafe.png',
    laundry: 'icons/laundry.png',
    pharmacy: 'icons/pharmacy.png',
    bus: 'icons/bus.png',
    subway: 'icons/subway.png',
    bar: 'icons/beer.png'
  };
  var HOME_ICON = 'icons/home.png';
  // 아이콘 파일이 없는 종류에 사용할 텍스트 대체 표시
  var TEXT_ICONS = { bus: '버스', subway: '지하철', bar: '술집' };

  // 지도 위 종류 버튼은 세 개만: 전체 · 생활 · 교통
  // 세부 종류(마트, 편의점 …)는 생활 편의 상세 화면에서 고른다 (setFilter('mart') 처럼).
  var FILTERS = [
    { key: 'all', label: '전체' },
    { key: 'life', label: '생활' },
    { key: 'transit', label: '교통', transit: true },
    { key: 'night', label: '밤' }      // 반경 300m 안 술집 ('전체'에는 넣지 않는다 — 너무 많아서)
  ];
  var TYPE_LABEL = { mart: '마트', convenience: '편의점', daiso: '다이소', oliveyoung: '올리브영',
                     studycafe: '스터디카페', printcafe: '프린트카페', laundry: '세탁소', pharmacy: '약국', bus: '버스', subway: '지하철', bar: '술집' };
  function groupOf(type) {
    if (type === 'bar') return 'night';
    return (type === 'bus' || type === 'subway') ? 'transit' : 'life';
  }

  var map = null;
  var center = null;         // 지금 표시한 집 위치
  var homeOverlay = null;    // 집 위치 아이콘
  var layers = {};           // 묶음 이름 → 장소 목록 [{ key, type, label, place, position }]
  var filter = 'all';
  var overlays = [];         // 지금 지도에 올린 아이콘(하나 또는 묶음)
  var dropped = {};          // 이미 떨어지는 효과를 보여 준 장소 (다시 그릴 때는 효과 없이)
  var popup = null;          // 말풍선 (하나만 씀)
  var openKey = null;        // 말풍선이 열린 장소
  // 눌러서 펼친 묶음: 이 장소들은 다시 묶지 않고, 그래도 겹치면 그 자리에서 동그랗게 둘러 펼친다.
  // 펼친 수준보다 더 축소하면 원래대로 묶는다.
  // pending: 펼치려고 옮기고 확대하는 중 (이동이 먼저 끝나도 펼침을 풀지 않게)
  var expanded = { keys: {}, level: null, pending: false };
  var filterBar = null;
  var ready = null;          // SDK 불러오기 Promise (한 번만)

  function loadSdk() {
    if (ready) return ready;
    ready = window.Api.getConfig().then(function (config) {
      return new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        script.src = SDK_URL + '?appkey=' + encodeURIComponent(config.kakaoJsKey) + '&autoload=false';
        script.onload = function () {
          if (!window.kakao || !window.kakao.maps) return reject(new Error('지도를 불러오지 못했어요.'));
          window.kakao.maps.load(resolve);
        };
        script.onerror = function () { reject(new Error('지도를 불러오지 못했어요.')); };
        document.head.appendChild(script);
      });
    });
    ready.catch(function () { ready = null; });   // 실패하면 다음에 다시 시도
    return ready;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;   // 글자는 textContent로만 넣는다
    return node;
  }

  function iconNode(type, label) {
    if (ICONS[type]) {
      var img = el('img');
      img.src = ICONS[type];
      img.alt = '';
      img.draggable = false;
      return img;
    }
    return el('span', 'map-icon-text', TEXT_ICONS[type] || label);
  }

  // 지도가 움직임을 마친 뒤(idle) 한 번만 실행
  function onceIdle(fn) {
    var handler = function () {
      kakao.maps.event.removeListener(map, 'idle', handler);
      fn();
    };
    kakao.maps.event.addListener(map, 'idle', handler);
  }

  /* ---------- 종류 버튼 ----------
   * 위 줄: 전체 · 생활 · 교통 (한 덩어리)
   * 아래 줄: '생활'이나 '교통'을 보고 있을 때만, 그 묶음의 세부 종류 칩이 쭉 나온다.
   *          칩을 누르면 그 종류만, 다시 누르면 묶음 전체로. */
  var SUB_TYPES = {
    life: ['mart', 'convenience', 'daiso', 'oliveyoung', 'studycafe', 'printcafe', 'laundry', 'pharmacy'],
    transit: ['subway', 'bus']
  };
  function activeGroup() {
    if (filter === 'all') return null;
    if (filter === 'life' || filter === 'transit' || filter === 'night') return filter;
    return groupOf(filter);
  }

  function renderFilters() {
    if (!filterBar) return;
    filterBar.textContent = '';
    var group = activeGroup();

    var seg = el('div', 'map-seg');
    FILTERS.forEach(function (f) {
      var b = el('button', 'map-seg-btn', f.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', (f.key === 'all' ? !group : group === f.key) ? 'true' : 'false');
      b.addEventListener('click', function () { setFilter(f.key, true); });
      seg.appendChild(b);
    });
    filterBar.appendChild(seg);

    if (!group || !SUB_TYPES[group]) return;
    var row = el('div', 'map-subs');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', group === 'life' ? '생활 편의 종류' : '교통 종류');
    SUB_TYPES[group].forEach(function (type) {
      var on = filter === type;
      var b = el('button', 'map-sub');
      b.type = 'button';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      var ic = el('span', 'map-sub-icon');
      ic.appendChild(iconNode(type, TYPE_LABEL[type]));
      b.appendChild(ic);
      b.appendChild(document.createTextNode(TYPE_LABEL[type]));
      b.addEventListener('click', function () { setFilter(on ? group : type, true); });
      row.appendChild(b);
    });
    filterBar.appendChild(row);
  }

  function setFilter(key, fit) {
    filter = key;
    clearExpanded();
    renderFilters();
    closePopup();
    if (!map) return;
    if (fit) fitVisible();
    render();
  }

  /* ---------- 집 위치 ---------- */
  function homeContent() {
    var wrap = el('div', 'map-home map-drop');
    wrap.setAttribute('aria-label', '집 위치');
    var circle = el('span', 'map-icon map-icon-home');
    var img = el('img');
    img.src = HOME_ICON;
    img.alt = '';
    circle.appendChild(img);
    wrap.appendChild(circle);
    return wrap;
  }

  // 위치로 지도 옮기고 집 아이콘 표시하기
  function show(container, lat, lng) {
    return loadSdk().then(function () {
      var position = new kakao.maps.LatLng(lat, lng);   // 위도, 경도 순서
      center = position;
      clearPlaces();
      if (!map) {
        map = new kakao.maps.Map(container, { center: position, level: DEFAULT_LEVEL });
        popup = new kakao.maps.CustomOverlay({ position: position, xAnchor: 0.5, yAnchor: 1, zIndex: 20, clickable: true });
        kakao.maps.event.addListener(map, 'click', closePopup);   // 지도 빈 곳을 누르면 말풍선 닫기
        kakao.maps.event.addListener(map, 'idle', render);        // 확대·이동이 끝나면 다시 묶기
      } else {
        map.relayout();
        map.panTo(position);
      }
      if (homeOverlay) homeOverlay.setMap(null);
      homeOverlay = new kakao.maps.CustomOverlay({
        map: map, position: position, content: homeContent(), xAnchor: 0.5, yAnchor: 0.5, zIndex: 8   // 집은 늘 맨 위(눌림은 통과)
      });
    });
  }

  /* ---------- 말풍선 ---------- */
  function openPopup(item) {
    var box = el('div', 'map-popup');
    box.appendChild(el('span', 'map-popup-type', item.label));
    box.appendChild(el('strong', 'map-popup-name', item.place.name));
    box.appendChild(el('span', 'map-popup-time',
      '약 ' + item.place.walk_min + '분 · 직선 ' + item.place.distance_m.toLocaleString('ko-KR') + 'm'));
    popup.setContent(box);
    popup.setPosition(item.shown || item.position);
    popup.setMap(map);
    openKey = item.key;
  }

  function closePopup() {
    if (popup) popup.setMap(null);
    openKey = null;
  }

  /* ---------- 장소 묶음 ---------- */
  function clearExpanded() { expanded = { keys: {}, level: null, pending: false }; }

  function clearPlaces() {
    closePopup();
    clearExpanded();
    layers = {};
    dropped = {};          // 새 동네에서는 다시 톡 떨어지게
    drawOverlays([]);
  }

  function visibleItems() {
    var all = [];
    Object.keys(layers).forEach(function (name) { all = all.concat(layers[name]); });
    return all.filter(function (it) {
      if (filter === 'all') return groupOf(it.type) !== 'night';
      if (filter === 'life' || filter === 'transit' || filter === 'night') return groupOf(it.type) === filter;
      return it.type === filter;
    });
  }

  // 집 위치와 지금 보이는 장소가 화면에 다 들어오게 맞춘다
  // 집과, 종류마다 가장 가까운 곳(700m 안)이 화면에 들어오게 맞춘다. 멀리 있는 곳까지 넣으려고 너무 축소하지 않는다.
  function fitVisible() {
    var items = visibleItems();
    if (!items.length) { if (center) map.panTo(center); return; }
    // 종류마다 가장 가까운 한 곳만 기준으로 (700m 안) — 생활 편의시설이 잘 보이는 만큼만 잡는다
    var nearestByType = {};
    items.forEach(function (it) {
      var cur = nearestByType[it.type];
      if (!cur || it.place.distance_m < cur.place.distance_m) nearestByType[it.type] = it;
    });
    var near = Object.keys(nearestByType).map(function (t) { return nearestByType[t]; })
      .filter(function (it) { return it.place.distance_m <= FIT_NEAR_M; });
    if (filter === 'night') near = items;   // 술집은 300m 안 전부가 보이게
    if (!near.length) {   // 700m 안에 없으면 가장 가까운 3곳만
      near = items.slice().sort(function (a, b) { return a.place.distance_m - b.place.distance_m; }).slice(0, 3);
    }
    var bounds = new kakao.maps.LatLngBounds();
    if (center) bounds.extend(center);
    near.forEach(function (it) { bounds.extend(it.position); });
    map.setBounds(bounds, 40, 32, 32, 32);   // 종류 칩은 지도 바깥(위)에 있어서 여백은 조금만
    if (map.getLevel() > FIT_MAX_LEVEL) map.setLevel(FIT_MAX_LEVEL, { anchor: center || near[0].position });
  }

  // 화면 좌표로 가까운 것끼리 묶는다 (가까운 곳부터 차례로)
  function clusterItems(items) {
    var proj = map.getProjection();
    var groups = [];
    items.forEach(function (it) {
      var p = proj.containerPointFromCoords(it.position);
      var hit = null;
      for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        var dx = g.x - p.x, dy = g.y - p.y;
        var px = clusterPx();
        if (dx * dx + dy * dy < px * px) { hit = g; break; }
      }
      if (hit) hit.items.push(Object.assign({ px: p.x, py: p.y }, it));
      else groups.push({ x: p.x, y: p.y, items: [Object.assign({ px: p.x, py: p.y }, it)] });
    });
    return groups;
  }

  function drawOverlays(list) {
    overlays.forEach(function (o) { o.setMap(null); });
    overlays = list;
  }

  // 겹친 장소들을 (x, y) 둘레에 동그랗게 놓는다 → 각 장소에 보여 줄 위치(shown)를 붙인다
  function spreadInRing(g) {
    var proj = map.getProjection();
    var n = g.items.length;
    var r = Math.max(clusterPx() + 8, (clusterPx() + 14) * n / (2 * Math.PI));   // 아이콘 40px + '도보 N분' 글자가 안 겹치게 58px 간격
    g.items.forEach(function (it, i) {
      var a = -Math.PI / 2 + 2 * Math.PI * i / n;
      it.shown = proj.coordsFromContainerPoint(new kakao.maps.Point(g.x + r * Math.cos(a), g.y + r * Math.sin(a)));
    });
  }

  function pinFor(item, order) {
    var pin = el('button', 'map-pin');
    pin.type = 'button';
    if (!dropped[item.key]) {                 // 처음 나타나는 장소만 톡 떨어지는 효과
      pin.classList.add('map-drop');
      pin.style.animationDelay = (order * DROP_DELAY_MS) + 'ms';
      dropped[item.key] = true;
    }
    var circle = el('span', 'map-icon');
    circle.appendChild(iconNode(item.type, item.label));
    pin.appendChild(circle);
    // '전체'에서만 아이콘 아래 도보 시간. '생활'·'교통'을 볼 때는 점(아이콘)만 그리고, 도보 시간은 눌렀을 때 말풍선에서.
    if (filter === 'all') pin.appendChild(el('span', 'map-pin-label', '도보 ' + item.place.walk_min + '분'));
    pin.setAttribute('aria-label', item.label + ' ' + item.place.name + ', 약 ' + item.place.walk_min + '분');
    if (openKey === item.key) pin.classList.add('is-open');
    pin.addEventListener('click', function (event) { event.stopPropagation(); selectItem(item); });
    var overlay = new kakao.maps.CustomOverlay({
      map: map, position: item.shown || item.position, content: pin, xAnchor: 0.5, yAnchor: 0.5, zIndex: 5, clickable: true
    });
    overlay.__key = item.key;    // 어느 장소의 아이콘인지 (이 화면 코드에서만 씀)
    return overlay;
  }

  // 묶음 아이콘: 원 안에 들어 있는 종류의 작은 아이콘(최대 4개, 많은 종류부터) + 귀퉁이에 작은 숫자
  function clusterPinFor(g, order) {
    var first = g.items[0];
    var counts = {};
    g.items.forEach(function (it) { counts[it.type] = (counts[it.type] || 0) + 1; });
    var types = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });

    var pin = el('button', 'map-pin map-cluster');
    pin.type = 'button';
    if (g.items.some(function (it) { return !dropped[it.key]; })) {
      pin.classList.add('map-drop');
      pin.style.animationDelay = (order * DROP_DELAY_MS) + 'ms';
      g.items.forEach(function (it) { dropped[it.key] = true; });
    }
    var circle = el('span', 'map-icon map-cluster-icons map-cluster-' + Math.min(types.length, 4));
    types.slice(0, 4).forEach(function (t) {
      var mini = el('span', 'map-mini');
      mini.appendChild(iconNode(t, TYPE_LABEL[t] || t));
      circle.appendChild(mini);
    });
    pin.appendChild(circle);
    pin.appendChild(el('span', 'map-badge', String(g.items.length)));
    var names = types.map(function (t) { return TYPE_LABEL[t] || t; });
    pin.setAttribute('aria-label', names.slice(0, 3).join('·') + (names.length > 3 ? ' 등' : '') + ' ' + g.items.length + '곳, 눌러서 펼치기');
    pin.addEventListener('click', function (event) { event.stopPropagation(); expandGroup(g); });
    return new kakao.maps.CustomOverlay({
      map: map, position: first.position, content: pin, xAnchor: 0.5, yAnchor: 0.5, zIndex: 7, clickable: true
    });
  }

  // 지금 확대 수준에서 아이콘(하나 또는 묶음)을 다시 그린다
  function render() {
    if (!map) return;
    if (!expanded.pending && expanded.level != null && map.getLevel() > expanded.level) clearExpanded();   // 다시 축소하면 원래대로 묶기
    var items = visibleItems().sort(function (a, b) { return a.place.distance_m - b.place.distance_m; });
    var normal = items.filter(function (it) { return !expanded.keys[it.key]; });
    var opened = items.filter(function (it) { return expanded.keys[it.key]; });
    var list = [], order = 0;

    clusterItems(normal).forEach(function (g) {
      list.push(g.items.length > 1 ? clusterPinFor(g, order++) : pinFor(g.items[0], order++));
    });
    // 펼친 묶음: 배지 없이 하나씩. 그래도 겹치는 것은 동그랗게 둘러 놓는다.
    clusterItems(opened).forEach(function (g) {
      if (g.items.length > 1) spreadInRing(g);
      g.items.forEach(function (it) { list.push(pinFor(it, order++)); });
    });
    drawOverlays(list);
    // 말풍선이 열린 장소가 묶음 안으로 들어가면 말풍선도 닫는다
    if (openKey && !list.some(function (o) { return o.__key === openKey; })) closePopup();
  }

  // 아이콘 하나: 그 위치로 부드럽게 옮기고 말풍선
  function selectItem(item) {
    if (openKey === item.key) { closePopup(); render(); return; }
    map.panTo(item.shown || item.position);
    openPopup(item);
    render();
  }

  // 묶음: 그 묶음의 장소는 모두 하나씩 펼친다(배지 없음).
  // 묶음 가운데로 옮겨 묶음 전체가 화면에 꽉 차게 확대하고, 그래도 겹치는 것은 동그랗게 둘러 놓는다.
  function expandGroup(g) {
    closePopup();
    g.items.forEach(function (it) { expanded.keys[it.key] = true; });
    var xs = g.items.map(function (it) { return it.px; }), ys = g.items.map(function (it) { return it.py; });
    var span = Math.max(Math.max.apply(null, xs) - Math.min.apply(null, xs), Math.max.apply(null, ys) - Math.min.apply(null, ys));
    var container = document.getElementById('map');
    var avail = Math.min(container.clientWidth, container.clientHeight) - 120;   // 종류 버튼·여백을 뺀 크기
    var level = map.getLevel();
    // 한 단계 확대할 때마다 화면 거리가 2배가 된다
    var steps = span > 0 ? Math.floor(Math.log2(Math.max(avail, 1) / span)) : level - MIN_LEVEL;
    var target = Math.max(MIN_LEVEL, level - Math.max(1, steps));

    expanded.level = target;
    if (target === level) {      // 더 확대할 수 없으면 이 자리에서 바로 둘러 펼친다
      render();
      return;
    }
    var bounds = new kakao.maps.LatLngBounds();
    g.items.forEach(function (it) { bounds.extend(it.position); });
    var mid = new kakao.maps.LatLng(
      (bounds.getSouthWest().getLat() + bounds.getNorthEast().getLat()) / 2,
      (bounds.getSouthWest().getLng() + bounds.getNorthEast().getLng()) / 2);
    expanded.pending = true;
    onceIdle(function () {
      onceIdle(function () { expanded.pending = false; render(); });   // 확대까지 끝나면 펼친 상태로 그리기
      map.setLevel(target, { anchor: mid, animate: true });
    });
    map.panTo(mid);
  }

  // 장소 묶음(편의시설, 대중교통 등)을 바꾸고, 집과 보이는 장소가 다 들어오게 맞춘다
  function showPlaces(layerName, groups) {
    return loadSdk().then(function () {
      if (!map) return;
      closePopup();
      var list = [];
      groups.forEach(function (g) {
        g.places.forEach(function (p) {
          list.push({
            key: g.type + ':' + p.name + ':' + p.lat + ',' + p.lng,
            type: g.type, label: g.label, place: p,
            position: new kakao.maps.LatLng(p.lat, p.lng)
          });
        });
      });
      layers[layerName] = list;
      fitVisible();
      render();
    });
  }

  // 아래 목록에서 가게를 눌렀을 때: 그 아이콘으로 가서 말풍선 열기
  function focusPlace(type, place) {
    if (!map) return;
    var key = type + ':' + place.name + ':' + place.lat + ',' + place.lng;
    var item = null;
    Object.keys(layers).forEach(function (name) {
      layers[name].forEach(function (it) { if (it.key === key) item = it; });
    });
    if (!item) return;
    // 지금 필터에 이 장소가 안 보이면 보이게 바꾼다 (전체·같은 묶음·같은 종류면 그대로)
    if (type === 'bar') { if (filter !== 'night') setFilter('night', false); }
    else if (filter !== 'all' && filter !== type && filter !== groupOf(type)) setFilter('all', false);
    closePopup();
    var go = function () {
      map.panTo(item.position);
      openPopup(item);
      render();
    };
    if (map.getLevel() > FOCUS_LEVEL) {
      onceIdle(go);
      map.setLevel(FOCUS_LEVEL, { anchor: item.position, animate: true });
    } else {
      go();
    }
  }

  // 지도 상자 안에 종류 버튼을 붙인다
  function mountFilters(container) {
    filterBar = container;
    renderFilters();
  }

  // 화면의 표에서도 지도와 같은 아이콘을 쓰도록 알려 준다
  function iconFor(type) {
    return ICONS[type] ? { src: ICONS[type] } : { text: TEXT_ICONS[type] || '' };
  }

  window.MapView = {
    show: show, showPlaces: showPlaces, clearPlaces: clearPlaces,
    iconFor: iconFor, mountFilters: mountFilters, focusPlace: focusPlace,
    setFilter: function (key) { setFilter(key, true); },
    getFilter: function () { return filter; },
    // 지도 상자 크기가 바뀐 뒤(창을 닫는 등) 카카오맵이 크기를 다시 맞추게 한다 (공식 문서: relayout)
    relayout: function () { if (map) { map.relayout(); if (center) map.setCenter(center); } }
  };
})();
