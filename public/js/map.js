/* 카카오맵 표시
 * - JS 키는 코드에 적지 않고 서버(/api/config)에서 받아 온다.
 * - 공식 문서대로 autoload=false 로 불러온 뒤 kakao.maps.load(콜백) 안에서 지도를 만든다.
 * - 집 위치와 편의시설은 3D 아이콘(public/icons/)을 커스텀 오버레이로 올린다.
 * - 위치 결과는 지도에 표시만 하고 어디에도 저장하지 않는다. */
(function () {
  var SDK_URL = 'https://dapi.kakao.com/v2/maps/sdk.js';
  var DEFAULT_LEVEL = 4;
  var DROP_DELAY_MS = 70;        // 아이콘이 하나씩 떨어지는 간격

  // 편의시설 종류 → 아이콘 파일
  var ICONS = {
    mart: 'icons/mart.png',
    convenience: 'icons/convenience.png',
    daiso: 'icons/living.png',
    oliveyoung: 'icons/cosmetics.png',
    studycafe: 'icons/studycafe.png',
    printcafe: 'icons/printcafe.png',
    laundry: 'icons/laundry.png'
  };
  var HOME_ICON = 'icons/home.png';
  // 아이콘 파일이 아직 없는 종류: 흰 원 받침에 글자로 임시 표시
  var TEXT_ICONS = { bus: '버스', subway: '지하철' };

  var map = null;
  var center = null;         // 지금 표시한 위치
  var homeOverlay = null;    // 집 위치 아이콘
  var layers = {};           // 이름별 아이콘 묶음 { facilities: { overlays, positions }, transit: ... }
  var popup = null;          // 누르면 나오는 설명 말풍선 (하나만 씀)
  var openPin = null;        // 지금 말풍선이 열린 아이콘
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

  function iconImg(src) {
    var img = el('img');
    img.src = src;
    img.alt = '';
    img.draggable = false;
    return img;
  }

  function homeContent() {
    var wrap = el('div', 'map-home map-drop');
    wrap.setAttribute('aria-label', '집 위치');
    var circle = el('span', 'map-icon map-icon-home');
    circle.appendChild(iconImg(HOME_ICON));
    wrap.appendChild(circle);
    return wrap;
  }

  // 겹칠 때: 말풍선(20) > 집 아이콘(6) > 편의시설 아이콘(5).
  // 집 아이콘은 늘 보이게 위에 두되, 눌림은 통과시켜(CSS pointer-events: none) 아래 아이콘을 누를 수 있게 한다.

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
      } else {
        map.relayout();
        map.panTo(position);
      }
      if (homeOverlay) homeOverlay.setMap(null);
      homeOverlay = new kakao.maps.CustomOverlay({
        map: map, position: position, content: homeContent(), xAnchor: 0.5, yAnchor: 0.5, zIndex: 6
      });
    });
  }

  /* ---------- 누르면 나오는 말풍선 ---------- */
  function openPopup(pin, place, position) {
    if (openPin === pin) return closePopup();     // 같은 아이콘을 다시 누르면 닫기
    closePopup();
    var box = el('div', 'map-popup');
    box.appendChild(el('strong', 'map-popup-name', place.name));
    box.appendChild(el('span', 'map-popup-time',
      '약 ' + place.walk_min + '분 · 직선 ' + place.distance_m.toLocaleString('ko-KR') + 'm'));
    popup.setContent(box);
    popup.setPosition(position);
    popup.setMap(map);
    openPin = pin;
    pin.setAttribute('aria-expanded', 'true');
  }

  function closePopup() {
    if (popup) popup.setMap(null);
    if (openPin) openPin.setAttribute('aria-expanded', 'false');
    openPin = null;
  }

  function clearLayer(name) {
    var layer = layers[name];
    if (!layer) return;
    layer.overlays.forEach(function (o) { o.setMap(null); });
    delete layers[name];
  }

  function clearPlaces() {
    closePopup();
    Object.keys(layers).forEach(clearLayer);
  }

  // 집 위치와 모든 묶음의 장소가 화면에 다 들어오게 맞춘다
  function fitAll() {
    var bounds = new kakao.maps.LatLngBounds();
    var count = 0;
    if (center) bounds.extend(center);
    Object.keys(layers).forEach(function (name) {
      layers[name].positions.forEach(function (p) { bounds.extend(p); count++; });
    });
    if (count) map.setBounds(bounds, 48, 32, 48, 32);
  }

  // 편의시설 아이콘 하나: 흰 원 받침 + 3D 아이콘 + '도보 N분'
  function pinContent(type, label, place, order) {
    var pin = el('button', 'map-pin map-drop');
    pin.type = 'button';
    pin.style.animationDelay = (order * DROP_DELAY_MS) + 'ms';
    pin.setAttribute('aria-label', label + ' ' + place.name + ', 약 ' + place.walk_min + '분');
    pin.setAttribute('aria-expanded', 'false');
    var circle = el('span', 'map-icon');
    if (ICONS[type]) circle.appendChild(iconImg(ICONS[type]));
    else circle.appendChild(el('span', 'map-icon-text', TEXT_ICONS[type] || label));
    pin.appendChild(circle);
    pin.appendChild(el('span', 'map-pin-label', '도보 ' + place.walk_min + '분'));
    return pin;
  }

  // 장소 묶음(편의시설, 대중교통 등)을 지도에 아이콘으로 표시하고, 모두 보이게 맞춘다.
  // 같은 이름의 묶음은 새로 바꾸고, 다른 묶음은 그대로 둔다.
  function showPlaces(layerName, groups) {
    return loadSdk().then(function () {
      if (!map) return;
      closePopup();
      clearLayer(layerName);
      var layer = { overlays: [], positions: [] };
      layers[layerName] = layer;

      // 가까운 곳부터 차례로 떨어지게 한 줄로 모은다
      var items = [];
      groups.forEach(function (g) {
        g.places.forEach(function (p) { items.push({ type: g.type, label: g.label, place: p }); });
      });
      items.sort(function (a, b) { return a.place.distance_m - b.place.distance_m; });

      items.forEach(function (item, i) {
        var position = new kakao.maps.LatLng(item.place.lat, item.place.lng);
        var pin = pinContent(item.type, item.label, item.place, i);
        pin.addEventListener('click', function (event) {
          event.stopPropagation();
          openPopup(pin, item.place, position);
        });
        layer.overlays.push(new kakao.maps.CustomOverlay({
          map: map, position: position, content: pin, xAnchor: 0.5, yAnchor: 0.5, zIndex: 5, clickable: true
        }));
        layer.positions.push(position);
      });

      fitAll();
    });
  }

  // 화면의 표에서도 지도와 같은 아이콘을 쓰도록 알려 준다
  function iconFor(type) {
    return ICONS[type] ? { src: ICONS[type] } : { text: TEXT_ICONS[type] || '' };
  }

  window.MapView = { show: show, showPlaces: showPlaces, clearPlaces: clearPlaces, iconFor: iconFor };
})();
