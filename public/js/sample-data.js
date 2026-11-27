/* =====================================================================
 * 예시 데이터 (화면 확인용) — 실제 데이터가 아닙니다.
 *
 * - 화면에서 쓰는 예시 데이터는 이 파일 한 곳에만 둡니다.
 * - 모든 항목에 is_sample: true 를 붙입니다.
 * - 가게·정류장 이름은 실제 장소로 오해하지 않도록 '예시 ○○ A'처럼 씁니다.
 * - 출처의 기준 시점은 예시라서 null → 화면에 '자료 없음'으로 표시됩니다.
 * - 동네 이름·검색어·기준점은 config/areas.js 에 있습니다. 여기서는 동네 id로 예시 정보만 둡니다.
 * - 동네마다 값이 조금씩 다르게 보이도록 숫자를 다르게 넣었을 뿐, 실제 동네와는 관계없습니다.
 * ===================================================================== */
(function () {
  var SAMPLE_SOURCE = { name: '예시 데이터', as_of: null, is_sample: true };

  // v: { rent, noise, slope }
  // 편의시설·대중교통은 이제 실제 데이터라서 여기에 없다. 숫자 카드만 예시.
  function buildInfo(v) {
    return {
      is_sample: true,
      stats: [
        { key: 'rent',  label: '평균 월세', value: v.rent,  unit: '만 원', basis: '집 주변 500m 안 월세 계약 · 보증금 제외',
          source: SAMPLE_SOURCE, is_sample: true },
        { key: 'noise', label: '소음',      value: v.noise, unit: 'dB',   basis: '밤 시간대 평균 소음',
          source: SAMPLE_SOURCE, is_sample: true },
        { key: 'slope', label: '경사도',    value: v.slope, unit: '%',    basis: '집 주변 길의 평균 기울기',
          source: SAMPLE_SOURCE, is_sample: true }
      ]
    };
  }

  window.SAMPLE_DATA = {
    is_sample: true,

    // 동네별 정보 (예시)
    area_info: {
      'sinchon-station': buildInfo({ rent: 62, noise: 56, slope: 2 }),
      'yeonhui':         buildInfo({ rent: 55, noise: 45, slope: 7 }),
      'north-gate':      buildInfo({ rent: 50, noise: 47, slope: 9 }),
      'yeonnam-donggyo': buildInfo({ rent: 60, noise: 53, slope: 3 }),
      'ewha':            buildInfo({ rent: 57, noise: 51, slope: 5 })
    },

    // 주소로 검색했을 때의 정보. 예시라서 어떤 주소를 넣어도 같은 값이 나온다.
    address_info: buildInfo({ rent: 58, noise: 52, slope: 4 })
  };
})();
