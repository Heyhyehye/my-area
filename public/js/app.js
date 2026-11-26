/* 시작 화면: 권역 고르기 → 생활권 2~3곳 고르기 → 비교하기 */
(function () {
  var MIN_PICK = 2;
  var MAX_PICK = 3;
  var NO_DATA = '자료 없음';

  var state = { region: null, areas: [], picked: [] };

  var el = {
    stepRegion: document.getElementById('step-region'),
    stepArea: document.getElementById('step-area'),
    regionList: document.getElementById('region-list'),
    areaList: document.getElementById('area-list'),
    areaTitle: document.getElementById('area-title'),
    message: document.getElementById('message'),
    count: document.getElementById('pick-count'),
    compare: document.getElementById('compare-btn'),
    mapBtn: document.getElementById('pick-on-map'),
    back: document.getElementById('back-btn')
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

  function showMessage(text) {
    el.message.textContent = text || '';
  }

  /* ---------- 1단계: 권역 ---------- */
  function renderRegions(regions) {
    el.regionList.textContent = '';

    regions.forEach(function (region) {
      var card = make('button', 'card');
      card.type = 'button';
      card.disabled = !region.available;

      var head = make('span', 'card-head');
      head.appendChild(make('span', 'card-title', region.name));
      if (region.is_sample) head.appendChild(sampleTag());
      card.appendChild(head);

      card.appendChild(make('span', 'card-desc', region.description));
      var dongs = region.dongs && region.dongs.length ? region.dongs.join(', ') : NO_DATA;
      card.appendChild(make('span', 'card-meta', '포함 동: ' + dongs));

      card.addEventListener('click', function () { chooseRegion(region); });
      el.regionList.appendChild(card);
    });

    // 아직 고를 수 없는 다른 권역
    var soon = make('div', 'card card-soon');
    soon.setAttribute('aria-disabled', 'true');
    soon.appendChild(make('span', 'card-title', '다른 권역 준비 중'));
    soon.appendChild(make('span', 'card-desc', '지금은 신촌권만 볼 수 있어요.'));
    el.regionList.appendChild(soon);
  }

  function chooseRegion(region) {
    state.region = region;
    state.picked = [];
    showMessage('');
    window.Api.getAreas(region.id).then(function (areas) {
      state.areas = areas;
      el.areaTitle.textContent = '2. ' + region.name + '에서 비교할 생활권 고르기';
      renderAreas();
      el.stepRegion.hidden = true;
      el.stepArea.hidden = false;
      el.areaTitle.focus();
    }).catch(function (err) {
      showMessage(err.message);
    });
  }

  /* ---------- 2단계: 생활권 ---------- */
  function renderAreas() {
    el.areaList.textContent = '';

    state.areas.forEach(function (area) {
      var selected = state.picked.indexOf(area.id) !== -1;
      var card = make('button', 'card' + (selected ? ' is-selected' : ''));
      card.type = 'button';
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');

      var head = make('span', 'card-head');
      head.appendChild(make('span', 'card-title', area.name));
      if (area.is_sample) head.appendChild(sampleTag());
      card.appendChild(head);

      card.appendChild(make('span', 'card-meta', '기준점 반경 ' + area.radius_m + 'm'));
      card.appendChild(make('span', 'card-check', selected ? '✓ 선택됨' : '고르기'));

      card.addEventListener('click', function () { toggleArea(area.id); });
      el.areaList.appendChild(card);
    });

    updateFooter();
  }

  function toggleArea(id) {
    var i = state.picked.indexOf(id);
    if (i !== -1) {
      state.picked.splice(i, 1);
      showMessage('');
    } else if (state.picked.length >= MAX_PICK) {
      showMessage('최대 ' + MAX_PICK + '곳까지 고를 수 있어요. 다른 곳을 빼고 골라 주세요.');
      return;
    } else {
      state.picked.push(id);
      showMessage('');
    }
    renderAreas();
  }

  function updateFooter() {
    var n = state.picked.length;
    el.count.textContent = n + ' / ' + MAX_PICK + '곳 선택';
    el.compare.disabled = n < MIN_PICK;
  }

  el.compare.addEventListener('click', function () {
    if (state.picked.length < MIN_PICK) return;
    window.location.href = 'compare.html?areas=' + state.picked.join(',');
  });

  el.mapBtn.addEventListener('click', function () {
    showMessage('지도에서 직접 찍기는 준비 중이에요.');
  });

  el.back.addEventListener('click', function () {
    state.region = null;
    state.picked = [];
    showMessage('');
    el.stepArea.hidden = true;
    el.stepRegion.hidden = false;
  });

  window.Api.getRegions().then(renderRegions).catch(function (err) {
    showMessage(err.message);
  });
})();
