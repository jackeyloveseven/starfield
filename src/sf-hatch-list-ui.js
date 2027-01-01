
(function(){
  var root=null;
  function render(){
    var H=window.StarfieldHatch, TIERS=(H&&H.tiers)||{}, list=(H&&H.list)?H.list():[];
    var cores = (H&&H.getUnopenedCores)?H.getUnopenedCores():0;
    var escorts = (H&&H.getEscorts)?H.getEscorts():[];
    if(!root){
      root=document.createElement('div'); root.id='sf-hatch-list';
      document.body.appendChild(root);
    }
    root.innerHTML = `
      <div class="sf-hl-head">
        <div>
          <span class="sf-hl-title">我的深空领地 · 星球图鉴</span>
          <span class="sf-hl-count">已探索 ${list.length} 颗</span>
        </div>
        <button class="sf-hl-close">✕ 关闭</button>
      </div>

      <div class="sf-hl-core-banner">
        <div class="sf-hl-core-left">
          <div class="sf-hl-core-icon"></div>
          <div>
            <div class="sf-hl-core-title">
              待孵化星核 <span class="sf-hl-core-badge">${cores} 颗</span>
            </div>
            <div class="sf-hl-core-desc">初次探索默认赠送 3 颗 · 随时点亮新星体</div>
          </div>
        </div>
        <div class="sf-hl-core-actions">
          <button class="sf-hl-btn-open ${cores > 0 ? 'pulse' : ''}" id="sf-hl-btn-open-core">
            ${cores > 0 ? `✦ 立即孵化 (${cores})` : '暂无星核'}
          </button>
          <button class="sf-hl-btn-gift" id="sf-hl-btn-add-core" title="深空补给：领取 3 颗待孵化星核">+3 星核补给</button>
        </div>
      </div>

      <div class="sf-hl-escort-bar">
        <div class="sf-hl-escort-bar-left">
          <span>旗舰随行护航编队</span>
          <span class="sf-hl-escort-badge">${escorts.length} / 3 编队</span>
        </div>
        <div class="sf-hl-escort-bar-right">${escorts.length > 0 ? '✦ 巡天自动牵引星尘与跃迁充能' : '在卡片中编入星球可获得随行护航'}</div>
      </div>

      <div class="sf-hl-grid"></div>
    `;

    root.querySelector('.sf-hl-close').addEventListener('click', function(){
      closeList();
    });

    var btnOpen = root.querySelector('#sf-hl-btn-open-core');
    if (btnOpen) {
      btnOpen.addEventListener('click', function() {
        if (H && H.openNextCore) {
          root.classList.remove('on');
          H.openNextCore();
        }
      });
    }

    var btnAdd = root.querySelector('#sf-hl-btn-add-core');
    if (btnAdd) {
      btnAdd.addEventListener('click', function() {
        if (H && H.addCores) {
          H.addCores(3);
          render();
        }
      });
    }

    var g = root.querySelector('.sf-hl-grid');
    if (!list.length) {
      var emptyBox = document.createElement('div');
      emptyBox.className = 'sf-hl-empty sf-hl-empty-box';
      var curCores = (H && H.getUnopenedCores) ? H.getUnopenedCores() : 0;
      emptyBox.innerHTML = `
        <div class="sf-hl-empty-icon"></div>
        <div class="sf-hl-empty-title">星图尚待点亮</div>
        <div class="sf-hl-empty-sub">${curCores > 0 ? `已为你备妥 ${curCores} 颗赠送星核，立即孵化你的第一颗深空世界！` : '暂无待孵化星核，开启专注远征即可凝聚第一颗深空世界！'}</div>
        <button class="sf-hl-btn-open pulse" id="sf-hl-empty-open-btn">${curCores > 0 ? `✦ 开启第 1 颗星球 (${curCores})` : '✦ 开启专注远征以凝聚星核 ↗'}</button>
      `;
      var emptyBtn = emptyBox.querySelector('#sf-hl-empty-open-btn');
      if (emptyBtn) {
        emptyBtn.addEventListener('click', function() {
          root.classList.remove('on');
          if (curCores > 0) {
            if (H && H.openNextCore) H.openNextCore();
          } else {
            if (window.StarfieldFocusEngine && window.StarfieldFocusEngine.openDashboard) {
              window.StarfieldFocusEngine.openDashboard();
            }
          }
        });
      }
      g.appendChild(emptyBox);
      return;
    }

    // Build 212 战役 2: 列表里标出每张卡的词条，以及该词条当前是否吃到羁绊
    var _bondInfo = (H && H.getTraitBonuses) ? H.getTraitBonuses() : null;
    var _bondLv = {};
    if (_bondInfo && _bondInfo.bonds) {
      for (var _bi = 0; _bi < _bondInfo.bonds.length; _bi++) _bondLv[_bondInfo.bonds[_bi].id] = _bondInfo.bonds[_bi].level;
    }
    list.slice().reverse().forEach(function(it){
      var t = TIERS[it.tier] || { color: '#8ea9c4', cn: '常见' };
      var isEsc = H && H.isEscorted && H.isEscorted(it.id);
      var _traitMark = '';
      if (H && H.traitOf && H.formatTrait) {
        var _tr = H.traitOf(it);
        if (_tr) {
          _traitMark = ' · ' + H.formatTrait(it);
          var _lv = _bondLv[_tr.id];
          if (_lv) _traitMark += (isEsc ? ' \u00b7 \u7f81\u7eca' : ' ') + (_lv === 2 ? '\u2161' : '\u2160');
        }
      }
      var d = document.createElement('div');
      d.className = 'sf-hl-item' + (isEsc ? ' escorted' : '');
      d.style.setProperty('--tier', t.color);
      d.style.setProperty('--hue', String(it.hue | 0));
      d.title = '点击检视星球档案与自命名 · ' + it.name;
      d.innerHTML = `
        <div class="sf-hl-orb-wrap" style="--tier:${t.color}; --hue:${String(it.hue | 0)};">
          <div class="sf-hl-orb">
            <canvas class="sf-hl-canvas" width="116" height="116" style="width:58px;height:58px;"></canvas>
          </div>
          ${isEsc ? '<span class="sf-hl-escort-tag">护航中</span>' : ''}
          <span class="sf-hl-tier-badge" style="color:${t.color};border-color:${t.color}55;">${t.cn}</span>
        </div>
        <div class="sf-hl-meta-wrap">
          <div class="sf-hl-name">${it.name}</div>
          <div class="sf-hl-date">${window.SFEvolution ? window.SFEvolution.shortText(it) : (it.at || '')}${_traitMark}</div>
        </div>
      `;
      var cvs = d.querySelector('.sf-hl-canvas');
      if (cvs && H && H.drawPlanetPreview) {
        H.drawPlanetPreview(cvs, it);
      }
      d.addEventListener('click', function() {
        if (H && H.openFor) {
          root.classList.remove('on');
          H.openFor(it);
        }
      });
      g.appendChild(d);
    });
  }
  function closeList(){
    if (root) root.classList.remove('on');
    if (document.body) {
      var stillOpen = !!(window.Starfield && typeof window.Starfield.isModalOpen === 'function' && window.Starfield.isModalOpen());
      if (!stillOpen) {
        document.body.classList.remove('sf-modal-open');
        document.body.classList.remove('modal-open');
      }
    }
  }
  function openList(){
    render();
    root.classList.add('on');
    var mt = document.getElementById('sf-touch-more-tray');
    if (mt) mt.classList.remove('open');
    if (document.body) {
      document.body.classList.remove('sf-tray-open');
      document.body.classList.add('sf-modal-open');
      document.body.classList.add('modal-open');
    }
  }
  window.StarfieldHatch=Object.assign(window.StarfieldHatch||{},{openList:openList,closeList:closeList});
})();
