/* =====================================================================
 * 예시 데이터 (화면 확인용) — 실제 데이터가 아닙니다.
 *
 * - 화면에서 쓰는 예시 데이터는 이 파일 한 곳에만 둡니다.
 * - 모든 항목에 is_sample: true 를 붙입니다.
 * - 가게·정류장 이름은 실제 장소로 오해하지 않도록 '예시 ○○ A'처럼 씁니다.
 * - 출처의 기준 시점은 예시라서 null → 화면에 '자료 없음'으로 표시됩니다.
 * ===================================================================== */
(function () {
  var SAMPLE_SOURCE = { name: '예시 데이터', as_of: null, is_sample: true };

  function place(name, walkMin) {
    return { name: name, walk_min: walkMin, is_sample: true };
  }

  window.SAMPLE_DATA = {
    is_sample: true,

    // 주소 하나에 대한 동네 정보. 예시라서 어떤 주소를 넣어도 같은 값이 나온다.
    // 일부러 순서를 섞어 두었다. '가장 가까운 2곳'은 화면 코드가 도보 시간으로 정렬해서 고른다.
    place_info: {
      is_sample: true,

      facilities: [
        { type: 'mart',        label: '마트',       source: SAMPLE_SOURCE, is_sample: true,
          places: [place('예시 마트 A', 9), place('예시 마트 B', 5), place('예시 마트 C', 14)] },
        { type: 'convenience', label: '편의점',     source: SAMPLE_SOURCE, is_sample: true,
          places: [place('예시 편의점 A', 3), place('예시 편의점 B', 1), place('예시 편의점 C', 4)] },
        { type: 'daiso',       label: '다이소',     source: SAMPLE_SOURCE, is_sample: true,
          places: [place('예시 다이소 A', 12), place('예시 다이소 B', 18)] },
        { type: 'oliveyoung',  label: '올리브영',   source: SAMPLE_SOURCE, is_sample: true,
          places: [place('예시 올리브영 A', 7), place('예시 올리브영 B', 10), place('예시 올리브영 C', 6)] },
        { type: 'studycafe',   label: '스터디카페', source: SAMPLE_SOURCE, is_sample: true,
          places: [place('예시 스터디카페 A', 4), place('예시 스터디카페 B', 8)] },
        // 자료가 없는 경우를 화면에서 확인하려고 비워 둠 → '자료 없음'으로 표시돼야 한다
        { type: 'printcafe',   label: '프린트카페', source: SAMPLE_SOURCE, is_sample: true,
          places: [] },
        { type: 'laundry',     label: '세탁소',     source: SAMPLE_SOURCE, is_sample: true,
          places: [place('예시 세탁소 A', 6), place('예시 세탁소 B', 2), place('예시 세탁소 C', 11)] }
      ],

      transit: {
        source: SAMPLE_SOURCE,
        is_sample: true,
        bus: [place('예시 버스정류장 A', 3), place('예시 버스정류장 B', 2), place('예시 버스정류장 C', 6), place('예시 버스정류장 D', 9)],
        subway: [place('예시 지하철역 A', 8), place('예시 지하철역 B', 15)]
      },

      stats: [
        { key: 'rent',  label: '평균 월세', value: 58, unit: '만 원', basis: '집 주변 500m 안 월세 계약 · 보증금 제외',
          source: SAMPLE_SOURCE, is_sample: true },
        { key: 'noise', label: '소음',      value: 52, unit: 'dB',   basis: '밤 시간대 평균 소음',
          source: SAMPLE_SOURCE, is_sample: true },
        { key: 'slope', label: '경사도',    value: 4,  unit: '%',    basis: '집 주변 길의 평균 기울기',
          source: SAMPLE_SOURCE, is_sample: true }
      ]
    }
  };
})();
