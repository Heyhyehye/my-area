/* =====================================================================
 * 예시 데이터 (화면 확인용) — 실제 데이터가 아닙니다.
 *
 * - 화면에서 쓰는 예시 데이터는 이 파일 한 곳에만 둡니다.
 * - 모든 항목에 is_sample: true 를 붙입니다.
 * - 가게·정류장 이름은 실제 장소로 오해하지 않도록 '예시 ○○ A'처럼 씁니다.
 * - 출처의 기준 시점은 예시라서 null → 화면에 '자료 없음'으로 표시됩니다.
 * - 동네 이름 5곳은 사용자가 정해 준 이름입니다. 기준점 좌표는 팀이 정하기 전이라
 *   null 로 둡니다(지어내지 않음). 나중에 config/areas.js 로 옮깁니다.
 * - 동네마다 값이 조금씩 다르게 보이도록 숫자를 다르게 넣었을 뿐, 실제 동네와는 관계없습니다.
 * ===================================================================== */
(function () {
  var SAMPLE_SOURCE = { name: '예시 데이터', as_of: null, is_sample: true };

  function place(name, walkMin) {
    return { name: name, walk_min: walkMin, is_sample: true };
  }

  // 종류 하나의 장소 목록. 도보 시간에 shift 만큼 더해 동네마다 다르게 보이게 한다.
  // 일부러 순서를 섞어 둔다. '가장 가까운 2곳'은 화면 코드가 도보 시간으로 정렬해서 고른다.
  function places(prefix, minutes, shift) {
    return minutes.map(function (m, i) {
      return place(prefix + ' ' + 'ABCD'.charAt(i), Math.max(1, m + shift));
    });
  }

  // v: { shift, rent, noise, slope, emptyType }
  function buildInfo(v) {
    function facility(type, label, prefix, minutes) {
      return {
        type: type, label: label, source: SAMPLE_SOURCE, is_sample: true,
        // emptyType 종류는 비워 둔다 → 화면에 '자료 없음'이 나오는지 확인용
        places: type === v.emptyType ? [] : places('예시 ' + prefix, minutes, v.shift)
      };
    }

    return {
      is_sample: true,
      facilities: [
        facility('mart',        '마트',       '마트',       [9, 5, 14]),
        facility('convenience', '편의점',     '편의점',     [3, 1, 4]),
        facility('daiso',       '다이소',     '다이소',     [12, 18]),
        facility('oliveyoung',  '올리브영',   '올리브영',   [7, 10, 6]),
        facility('studycafe',   '스터디카페', '스터디카페', [4, 8]),
        facility('printcafe',   '프린트카페', '프린트카페', [11, 7]),
        facility('laundry',     '세탁소',     '세탁소',     [6, 2, 11])
      ],
      transit: {
        source: SAMPLE_SOURCE,
        is_sample: true,
        bus: places('예시 버스정류장', [3, 2, 6, 9], v.shift),
        subway: places('예시 지하철역', [8, 15], v.shift)
      },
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

    // 동네 버튼 5개 (화면에 보이는 순서)
    areas: [
      { id: 'sinchon-station', name: '신촌역 앞', center: null, radius_m: 500, is_sample: true },
      { id: 'yeonhui',         name: '연희동',    center: null, radius_m: 500, is_sample: true },
      { id: 'north-gate',      name: '북문 쪽',   center: null, radius_m: 500, is_sample: true },
      { id: 'yeonnam-donggyo', name: '연남·동교', center: null, radius_m: 500, is_sample: true },
      { id: 'ewha',            name: '이대 쪽',   center: null, radius_m: 500, is_sample: true }
    ],

    // 동네별 정보 (예시)
    area_info: {
      'sinchon-station': buildInfo({ shift: 0,  rent: 62, noise: 56, slope: 2 }),
      'yeonhui':         buildInfo({ shift: 3,  rent: 55, noise: 45, slope: 7 }),
      'north-gate':      buildInfo({ shift: 2,  rent: 50, noise: 47, slope: 9, emptyType: 'printcafe' }),
      'yeonnam-donggyo': buildInfo({ shift: 1,  rent: 60, noise: 53, slope: 3 }),
      'ewha':            buildInfo({ shift: -1, rent: 57, noise: 51, slope: 5 })
    },

    // 주소로 검색했을 때의 정보. 예시라서 어떤 주소를 넣어도 같은 값이 나온다.
    address_info: buildInfo({ shift: 1, rent: 58, noise: 52, slope: 4, emptyType: 'printcafe' })
  };
})();
