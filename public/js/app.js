/* 주소 보기 화면: 주소 입력 → 동네 정보 보기 → 후보로 저장 */
(function () {
  var NEAREST_FACILITY = 2;   // 편의시설 종류마다 보여 줄 개수
  var NEAREST_BUS = 3;
  var NEAREST_SUBWAY = 2;
  var MAX_CANDIDATES = 3;
  var NO_DATA = '자료 없음';

  // 저장한 후보는 이 화면의 메모리에만 둔다(새로고침하면 사라짐).
  // CLAUDE.md: 사용자가 적은 장소는 DB·로그·파일에 저장하지 않는다.
  var state = { address: '', candidates: [] };

  var el = {
    form: document.getElementById('address-form'),
    input: document.getElementById('address-input'),
    formMsg: document.getElementById('form-message'),
    result: document.getElementById('result'),
    resultAddress: document.getElementById('result-address'),
    stats: document.getElementById('stats'),
    facilities: document.getElementById('facilities'),
    transit: document.getElementById('transit'),
    saveBtn: document.getElementById('save-btn'),
    saveMsg: document.getElementById('save-message'),
    savedWrap: document.getElementById('saved'),
    savedList: document.getElementById('saved-list'),
    savedCount: document.getElementById('saved-count')
  };

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function sampleTag() {
    return make('span', 'tag-sample', '예시 데이터');
  }

  function sourceText(source) {
    if (!source) return '출처: ' + NO_DATA;
    return '출처: ' + (source.name || NO_DATA) + ' · 기준 시점: ' + (source.as_of || NO_DATA);
  }

  // 도보 시간이 짧은 순으로 n곳
  function nearest(places, n) {
    return (places || []).slice().sort(function (a, b) {
      return a.walk_min - b.walk_min;
    }).slice(0, n);
  }

  function placeList(places) {
    var ul = make('ul', 'place-list');
    if (!places.length) {
      ul.appendChild(make('li', 'no-data', NO_DATA));
      return ul;
    }
    places.forEach(function (p) {
      var li = make('li');
      li.appendChild(make('span', 'place-name', p.name));
      li.appendChild(make('span', 'place-time', '도보 ' + p.walk_min + '분'));
      ul.appendChild(li);
    });
    return ul;
  }

  // 편의시설·교통 카드 하나: 제목 + 가까운 곳 목록 + 출처
  function placeCard(title, places, n, source, isSample) {
    var card = make('div', 'info-card');
    var head = make('div', 'card-head');
    head.appendChild(make('h4', 'info-title', title));
    if (isSample) head.appendChild(sampleTag());
    card.appendChild(head);
    card.appendChild(placeList(nearest(places, n)));
    card.appendChild(make('div', 'source', sourceText(source)));
    return card;
  }

  /* ---------- 숫자 정보 카드 ---------- */
  function renderStats(stats) {
    el.stats.textContent = '';
    stats.forEach(function (s) {
      var card = make('div', 'stat-card');
      var head = make('div', 'card-head');
      head.appendChild(make('span', 'stat-label', s.label));
      if (s.is_sample) head.appendChild(sampleTag());
      card.appendChild(head);

      var value = (s.value == null) ? NO_DATA : s.value.toLocaleString('ko-KR') + ' ' + s.unit;
      card.appendChild(make('div', 'stat-value', value));
      if (s.basis) card.appendChild(make('div', 'stat-basis', s.basis));
      card.appendChild(make('div', 'source', sourceText(s.source)));
      el.stats.appendChild(card);
    });
  }

  /* ---------- 편의시설 ---------- */
  function renderFacilities(groups) {
    el.facilities.textContent = '';
    groups.forEach(function (g) {
      el.facilities.appendChild(placeCard(g.label, g.places, NEAREST_FACILITY, g.source, g.is_sample));
    });
  }

  /* ---------- 교통 ---------- */
  function renderTransit(transit) {
    el.transit.textContent = '';
    el.transit.appendChild(placeCard('버스정류장', transit.bus, NEAREST_BUS, transit.source, transit.is_sample));
    el.transit.appendChild(placeCard('지하철역', transit.subway, NEAREST_SUBWAY, transit.source, transit.is_sample));
  }

  /* ---------- 보기 ---------- */
  el.form.addEventListener('submit', function (event) {
    event.preventDefault();   // 주소가 주소창(URL)에 남지 않게 한다
    var address = el.input.value.trim();
    if (!address) {
      el.formMsg.textContent = '주소를 입력해 주세요.';
      el.input.focus();
      return;
    }
    el.formMsg.textContent = '';
    el.saveMsg.textContent = '';

    window.Api.getPlaceInfo(address).then(function (info) {
      state.address = address;
      el.resultAddress.textContent = address;
      renderStats(info.stats);
      renderFacilities(info.facilities);
      renderTransit(info.transit);
      el.result.hidden = false;
      updateSaveButton();
      // 휴대폰에서는 결과가 입력창 아래에 있으니 결과 쪽으로 옮겨 준다
      el.result.focus({ preventScroll: true });
      el.result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (err) {
      el.formMsg.textContent = err.message;
    });
  });

  /* ---------- 후보로 저장 ---------- */
  function updateSaveButton() {
    var saved = state.candidates.indexOf(state.address) !== -1;
    el.saveBtn.textContent = saved ? '✓ 후보에 있어요' : '후보로 저장';
    el.saveBtn.disabled = saved;
  }

  function renderCandidates() {
    el.savedList.textContent = '';
    el.savedCount.textContent = state.candidates.length + ' / ' + MAX_CANDIDATES;
    el.savedWrap.hidden = state.candidates.length === 0;

    state.candidates.forEach(function (addr, i) {
      var li = make('li', 'saved-item');
      li.appendChild(make('span', 'saved-name', addr));
      var remove = make('button', 'link-btn', '빼기');
      remove.type = 'button';
      remove.setAttribute('aria-label', addr + ' 후보에서 빼기');
      remove.addEventListener('click', function () {
        state.candidates.splice(i, 1);
        el.saveMsg.textContent = '';
        renderCandidates();
        updateSaveButton();
      });
      li.appendChild(remove);
      el.savedList.appendChild(li);
    });
  }

  el.saveBtn.addEventListener('click', function () {
    if (!state.address || state.candidates.indexOf(state.address) !== -1) return;
    if (state.candidates.length >= MAX_CANDIDATES) {
      el.saveMsg.textContent = '후보는 ' + MAX_CANDIDATES + '곳까지 저장할 수 있어요. 하나를 빼고 저장해 주세요.';
      return;
    }
    state.candidates.push(state.address);
    el.saveMsg.textContent = '후보에 저장했어요.';
    renderCandidates();
    updateSaveButton();
  });
})();
