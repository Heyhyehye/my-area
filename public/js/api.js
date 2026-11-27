/* 화면은 데이터를 이 파일의 함수로만 받습니다.
 * 지금은 useMock = true 로 예시 데이터(sample-data.js)를 돌려줍니다.
 * 나중에 서버 호출로 바꿉니다. */
(function () {
  var useMock = true;

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function notReady() {
    return Promise.reject(new Error('서버 연결은 아직 만들지 않았습니다.'));
  }

  // 동네 버튼 목록
  function getAreas() {
    if (!useMock) return notReady();
    return Promise.resolve(copy(window.SAMPLE_DATA.areas));
  }

  // 동네 하나의 정보 (편의시설·교통·숫자 정보)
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

  window.Api = { getAreas: getAreas, getAreaInfo: getAreaInfo, getPlaceInfo: getPlaceInfo };
})();
