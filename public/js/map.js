/* 카카오맵 표시
 * - JS 키는 코드에 적지 않고 서버(/api/config)에서 받아 온다.
 * - 공식 문서대로 autoload=false 로 불러온 뒤 kakao.maps.load(콜백) 안에서 지도를 만든다.
 * - 위치 결과는 지도에 표시만 하고 어디에도 저장하지 않는다. */
(function () {
  var SDK_URL = 'https://dapi.kakao.com/v2/maps/sdk.js';
  var DEFAULT_LEVEL = 4;
  // 지도 위 이름표는 짧게 (장소가 몰려 있으면 겹치기 쉬워서)
  var SHORT_LABEL = { mart: '마트', convenience: '편의', daiso: '다이소', oliveyoung: '올영',
                      studycafe: '스터디', printcafe: '프린트', laundry: '세탁' };

  var map = null;
  var marker = null;
  var center = null;     // 지금 표시한 위치
  var placeOverlays = [];  // 지도 위 편의시설 표시들
  var ready = null;   // SDK 불러오기 Promise (한 번만)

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

  // 위치로 지도 옮기고 표시하기
  function show(container, lat, lng) {
    return loadSdk().then(function () {
      var position = new kakao.maps.LatLng(lat, lng);   // 위도, 경도 순서
      center = position;
      clearPlaces();
      if (!map) {
        map = new kakao.maps.Map(container, { center: position, level: DEFAULT_LEVEL });
        marker = new kakao.maps.Marker({ map: map, position: position });
      } else {
        map.relayout();
        marker.setPosition(position);
        map.panTo(position);
      }
    });
  }

  function clearPlaces() {
    placeOverlays.forEach(function (o) { o.setMap(null); });
    placeOverlays = [];
  }

  // 편의시설을 지도에 작은 이름표로 표시하고, 위치와 장소들이 모두 보이게 맞춘다
  function showPlaces(groups) {
    return loadSdk().then(function () {
      if (!map) return;
      clearPlaces();
      var bounds = new kakao.maps.LatLngBounds();
      if (center) bounds.extend(center);
      var count = 0;

      groups.forEach(function (g) {
        g.places.forEach(function (p) {
          var position = new kakao.maps.LatLng(p.lat, p.lng);
          var chip = document.createElement('div');   // 글자는 textContent로만 넣는다
          chip.className = 'map-chip';
          chip.textContent = SHORT_LABEL[g.type] || g.label;
          chip.title = p.name;
          placeOverlays.push(new kakao.maps.CustomOverlay({
            map: map, position: position, content: chip, xAnchor: 0.5, yAnchor: 0.5, zIndex: 2
          }));
          bounds.extend(position);
          count++;
        });
      });

      if (count) map.setBounds(bounds);
    });
  }

  window.MapView = { show: show, showPlaces: showPlaces, clearPlaces: clearPlaces };
})();
