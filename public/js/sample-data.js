/* =====================================================================
 * 예시 데이터 (화면 확인용) — 실제 데이터가 아닙니다.
 *
 * - 화면에서 쓰는 예시 데이터는 이 파일 한 곳에만 둡니다.
 * - 모든 항목에 is_sample: true 를 붙입니다.
 * - 권역 정보는 나중에 config/regions.js 로 옮깁니다.
 * - 중심점 좌표·동 목록은 아직 팀이 정한 값이 없어서 null 로 둡니다.
 *   (CLAUDE.md 규칙: 좌표·법정동은 지어내지 않는다. 화면에는 '자료 없음'으로 표시)
 * ===================================================================== */
window.SAMPLE_DATA = {
  is_sample: true,

  // 권역: 여러 생활권을 묶은 큰 지역
  regions: [
    {
      id: 'sinchon',
      name: '신촌권',
      description: '연세대 주변, 시범 지역',
      available: true,
      dongs: null,      // 동 목록 — 팀 확정 전 (자료 없음)
      center: null,     // 중심점 { lat, lng } — 팀 확정 전 (자료 없음)
      radius_m: null,   // 권역 반경(m) — 팀 확정 전 (자료 없음)
      is_sample: true
    }
  ],

  // 생활권: 권역 안의 후보 동네. 기준점 반경 500m를 하나의 동네로 본다.
  areas: [
    { id: 'sinchon-station',  region_id: 'sinchon', name: '신촌역 앞', center: null, radius_m: 500, is_sample: true },
    { id: 'yeonhui',          region_id: 'sinchon', name: '연희동',    center: null, radius_m: 500, is_sample: true },
    { id: 'north-gate',       region_id: 'sinchon', name: '북문 쪽',   center: null, radius_m: 500, is_sample: true },
    { id: 'yeonnam-donggyo',  region_id: 'sinchon', name: '연남·동교', center: null, radius_m: 500, is_sample: true },
    { id: 'ewha',             region_id: 'sinchon', name: '이대 쪽',   center: null, radius_m: 500, is_sample: true }
  ]
};
