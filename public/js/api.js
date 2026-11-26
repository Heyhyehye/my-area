/* 화면은 데이터를 이 파일의 함수로만 받습니다.
 * 지금은 useMock = true 로 예시 데이터(sample-data.js)를 돌려줍니다.
 * STEP 04에서 서버 호출로 바꿉니다. */
(function () {
  var useMock = true;

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function notReady() {
    return Promise.reject(new Error('서버 연결은 아직 만들지 않았습니다.'));
  }

  // 권역 목록
  function getRegions() {
    if (!useMock) return notReady();
    return Promise.resolve(copy(window.SAMPLE_DATA.regions));
  }

  // 한 권역 안의 생활권 목록
  function getAreas(regionId) {
    if (!useMock) return notReady();
    var list = window.SAMPLE_DATA.areas.filter(function (area) {
      return area.region_id === regionId;
    });
    return Promise.resolve(copy(list));
  }

  window.Api = { getRegions: getRegions, getAreas: getAreas };
})();
