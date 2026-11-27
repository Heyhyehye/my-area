// 생활권(동네 버튼) 설정 — 팀이 정한 값만 적는다. 지어내지 않는다.
//
// - id: 화면·데이터에서 쓰는 이름표 (바꾸지 않는다)
// - name: 버튼에 보이는 이름
// - search: 기준점이 정해지기 전까지 쓰는 임시 검색어. 찾은 좌표는 저장하지 않고 누를 때마다 검색한다.
//     method 'address' : 카카오 주소 검색
//     method 'keyword' : 카카오 키워드(장소 이름) 검색
//     method 'subway'  : 카카오 키워드 검색 + 지하철역 분류(SW8)로만 찾기
// - center: 팀이 정한 기준점 { lat: 위도, lng: 경도 }. 정해지면 여기에 적는다.
//     center가 있으면 검색하지 않고 이 좌표를 쓴다. 지금은 모두 null(아직 안 정함).
// - radius_m: 동네로 보는 반경 (기준점에서 500m)

module.exports = [
  { id: 'sinchon-station', name: '신촌역 앞', search: { method: 'subway',  query: '신촌역 2호선' },          center: null, radius_m: 500 },
  { id: 'yeonhui',         name: '연희동',    search: { method: 'address', query: '서울 서대문구 연희동' },  center: null, radius_m: 500 },
  { id: 'north-gate',      name: '북문 쪽',   search: { method: 'keyword', query: '연세대학교 북문' },      center: null, radius_m: 500 },
  { id: 'yeonnam-donggyo', name: '연남·동교', search: { method: 'address', query: '서울 마포구 연남동' },    center: null, radius_m: 500 },
  { id: 'ewha',            name: '이대 쪽',   search: { method: 'subway',  query: '이대역 2호선' },          center: null, radius_m: 500 }
];
