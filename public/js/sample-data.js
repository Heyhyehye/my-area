/* =====================================================================
 * 예시 데이터 (화면 확인용) — 실제 데이터가 아닙니다.
 *
 * - 화면에서 쓰는 예시 데이터는 이 파일 한 곳에만 둡니다.
 * - 모든 항목에 is_sample: true 를 붙입니다.
 * - 가게·정류장 이름은 실제 장소로 오해하지 않도록 '예시 ○○ A'처럼 씁니다.
 * - 중심점 좌표·동 목록은 아직 팀이 정한 값이 없어서 null 로 둡니다.
 *   (CLAUDE.md 규칙: 좌표·법정동은 지어내지 않는다. 화면에는 '자료 없음'으로 표시)
 * ===================================================================== */
(function () {
  var SAMPLE_SOURCE = { name: '예시 데이터', as_of: null, is_sample: true };

  function place(name, walkMin) {
    return { name: name, walk_min: walkMin, is_sample: true };
  }

  window.SAMPLE_DATA = {
    is_sample: true,

    // 권역·생활권 (나중에 config/ 로 옮긴다. 지금 화면에서는 쓰지 않음)
    regions: [
      { id: 'sinchon', name: '신촌권', description: '연세대 주변, 시범 지역', available: true,
        dongs: null, center: null, radius_m: null, is_sample: true }
    ],
    areas: [
      { id: 'sinchon-station', region_id: 'sinchon', name: '신촌역 앞', center: null, radius_m: 500, is_sample: true },
      { id: 'yeonhui',         region_id: 'sinchon', name: '연희동',    center: null, radius_m: 500, is_sample: true },
      { id: 'north-gate',      region_id: 'sinchon', name: '북문 쪽',   center: null, radius_m: 500, is_sample: true },
      { id: 'yeonnam-donggyo', region_id: 'sinchon', name: '연남·동교', center: null, radius_m: 500, is_sample: true },
      { id: 'ewha',            region_id: 'sinchon', name: '이대 쪽',   center: null, radius_m: 500, is_sample: true }
    ],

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
        { key: 'rent',  label: '평균 월세',          value: 58, unit: '만 원', source: SAMPLE_SOURCE, is_sample: true },
        { key: 'noise', label: '밤 소음 (평균)',      value: 52, unit: 'dB',   source: SAMPLE_SOURCE, is_sample: true },
        { key: 'slope', label: '경사도 (집 주변 평균)', value: 4,  unit: '%',    source: SAMPLE_SOURCE, is_sample: true }
      ]
    }
  };
})();
