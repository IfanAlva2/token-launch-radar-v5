// Token Radar v5's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, a filterable table with an expected-value sort, a
// per-protocol detail view with the comparable protocols and the pricing-uncertainty band,
// a category-heat view, the held-out validation table, the launch-odds table and the
// live-token set kept apart. No network: every byte it shows is in data.js. Deep links:
// #detail=<slug> opens a protocol, #filter=<value> filters by category, chain or search
// text, #compare=<slugA>,<slugB> compares two protocols.
//
// radar-5's four points, and where each one shows up here:
//   Comparable protocols — every row's detail view lists the five nearest live peers
//     (slug and log ratio) that priced it, and the model panel states the 25/75 blend.
//   Category heat — a table of each category's mean seven-day change among its live
//     protocols, labelled as information only: it was tested held-out and did not earn
//     a place in the price, so it is shown, never folded into a multiple.
//   Pricing uncertainty — the dispersion (IQR of the log ratio) of a row's category,
//     shown in the detail view and in the category table. It is not a discount on the
//     value; it is how wide the price's error band is.
//   Expected value — a prominent column with its own sort, a sort control in the
//     toolbar, and a section that explains, with a concrete comparison, that implied
//     value times launch odds is the probability-weighted value of the launch.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = {
    q: '', category: 'all', chain: 'all', tab: 'pre-token', watchlistOnly: false,
    sort: 'implied', dir: -1, selected: null, compareA: null, compareB: null,
  };

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtOdds(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n * 100).toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(4);
  }

  // The fitted model in one function, version radar-5: the page recomputes a row from
  // the snapshot figures and checks the number board.json carries, so the page's code
  // and the board's data are visibly the same arithmetic. The base is a 25/75 blend of
  // the comps median and the category median, in log space — the comps median to the
  // power of the comps weight (0.25) times the category median to the power of 0.75 —
  // then the fitted size term: larger protocols trade at a lower multiple of TVL, and
  // the coefficient is fitted by least squares on the snapshot's own live-token
  // protocols, not guessed. A category with fewer than three live protocols falls back
  // to the global median, exactly as the board does. Growth is a saturating tilt,
  // maturity rewards the time a protocol has run with no token, and diversification
  // trims a single-chain protocol a little. The comparison with the board's number
  // allows a small rounding tolerance, because the page works from the multiples
  // rounded to four decimals that data.js carries, while the board was scored from
  // the unrounded fit.
  function categoryMultiple(row) {
    var key = row.category || 'Other';
    var n = DATA.category_live_counts ? DATA.category_live_counts[key] : undefined;
    var minLive = DATA.model && DATA.model.min_live_for_category !== undefined ? DATA.model.min_live_for_category : 3;
    if (n === undefined || n === null || n < minLive) return DATA.global_multiple;
    var m = DATA.category_multiples ? DATA.category_multiples[key] : undefined;
    return (m === undefined || m === null) ? DATA.global_multiple : m;
  }
  function compsMultiple(row) {
    if (row.comps_log_median === null || row.comps_log_median === undefined) return null;
    return Math.exp(row.comps_log_median);
  }
  function blendedBase(row) {
    var cat = categoryMultiple(row);
    var comps = compsMultiple(row);
    if (comps === null) return cat;
    var w = DATA.model && DATA.model.comps_weight !== undefined ? DATA.model.comps_weight : 0.25;
    return Math.pow(comps, w) * Math.pow(cat, 1 - w);
  }
  function sizeFactor(row, model) {
    var dev = Math.log(row.tvl_usd) - model.fit_mean_logtvl;
    if (dev > model.fit_logtvl_clamp) dev = model.fit_logtvl_clamp;
    if (dev < -model.fit_logtvl_clamp) dev = -model.fit_logtvl_clamp;
    return Math.exp(model.fit_intercept + model.fit_logtvl_coef * dev);
  }
  function fittedMultipleOf(row, model) {
    return Math.min(model.multiple_cap, Math.max(model.multiple_floor, blendedBase(row) * sizeFactor(row, model)));
  }
  function growthOf(row, model) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    return 1 + (model.growth_weight * g) / (Math.abs(g) + model.growth_half);
  }
  function maturityOf(row, model) {
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    return model.maturity_floor + model.maturity_range * (age / (age + model.maturity_days));
  }
  function diversificationOf(row, model) {
    var n = (row.chains || []).length;
    if (n <= 1) return model.diversification[0];
    if (n === 2) return model.diversification[1];
    return model.diversification[2];
  }
  function impliedOf(row, model) {
    return Math.max(1, Math.round(row.tvl_usd * fittedMultipleOf(row, model) * growthOf(row, model) * maturityOf(row, model) * diversificationOf(row, model)));
  }

  // CSV export: downloads exactly the rows the filters currently show, in the board's
  // current sort order. Built client-side from the data already on the page; no network,
  // no server, no fetch. A cell is quoted when it holds a comma, a quote or a newline,
  // and a quote inside a cell is doubled, which is the CSV rule every spreadsheet reads.
  function csvCell(value) {
    var s = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function boardCsv(list, live) {
    var lines = [];
    if (live) {
      lines.push('status,name,slug,category,chains,tvl_usd,change_7d_pct,market_cap_usd,fitted_multiple,fitted_value_usd');
    } else {
      lines.push('rank,name,slug,category,chains,tvl_usd,change_7d_pct,age_days,fitted_multiple,comps_log_median,launch_odds,expected_value_usd,implied_value_usd,watchlist,farm_hours,farm_net_per_hour_usd');
    }
    list.forEach(function (r) {
      if (live) {
        lines.push(['live', csvCell(r.name), csvCell(r.slug), csvCell(r.category || 'Other'), csvCell((r.chains || []).join('; ')), r.tvl_usd, r.change_7d === null || r.change_7d === undefined ? '' : r.change_7d, r.mcap_usd === null || r.mcap_usd === undefined ? '' : r.mcap_usd, r.fitted_multiple, r.fitted_value_usd].join(','));
      } else {
        lines.push([r.rank, csvCell(r.name), csvCell(r.slug), csvCell(r.category || 'Other'), csvCell((r.chains || []).join('; ')), r.tvl_usd, r.change_7d === null || r.change_7d === undefined ? '' : r.change_7d, r.age_days === null || r.age_days === undefined ? '' : r.age_days, r.fitted_multiple, r.comps_log_median === null || r.comps_log_median === undefined ? '' : r.comps_log_median, r.launch_odds, r.expected_value_usd, r.implied_value_usd, r.watchlist ? 'yes' : 'no', r.farm_hours, r.farm_net_per_hour_usd].join(','));
      }
    });
    return lines.join('\n') + '\n';
  }
  function downloadCsv() {
    var live = state.tab === 'live';
    var list = live ? DATA.live : sortedRows(rows());
    var blob = new Blob([boardCsv(list, live)], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = live ? 'token-radar-live.csv' : 'token-radar-board.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function rowBySlug(slug) {
    var found = null;
    DATA.rows.forEach(function (r) { if (r.slug === slug) found = r; });
    return found;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    var filter = params.get('filter');
    if (filter) {
      var cats = DATA.rows.map(function (r) { return r.category || 'Other'; });
      var chains = [];
      DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); }); });
      if (cats.indexOf(filter) >= 0) state.category = filter;
      else if (chains.indexOf(filter) >= 0) state.chain = filter;
      else state.q = filter;
    }
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('detail')) state.selected = params.get('detail');
    if (params.get('p')) state.selected = params.get('p');
    var cmp = params.get('compare');
    if (cmp) {
      var parts = cmp.split(',');
      if (parts[0] && rowBySlug(parts[0])) state.compareA = parts[0];
      if (parts[1] && rowBySlug(parts[1])) state.compareB = parts[1];
    }
    if (params.get('watchlist') === '1') state.watchlistOnly = true;
    if (params.get('sort')) state.sort = params.get('sort');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.category !== 'all') params.set('filter', state.category);
    else if (state.chain !== 'all') params.set('filter', state.chain);
    else if (state.q) params.set('filter', state.q);
    if (state.watchlistOnly) params.set('watchlist', '1');
    if (state.compareA && state.compareB) params.set('compare', state.compareA + ',' + state.compareB);
    if (state.selected) params.set('detail', state.selected);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'expected') { av = a.expected_value_usd; bv = b.expected_value_usd; }
      else if (key === 'netperhour') { av = a.farm_net_per_hour_usd; bv = b.farm_net_per_hour_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' fitted model' })
      )
    );
  }

  // The integrity strip: the numbers that let a reader trust the board before reading
  // it — the snapshot's size and date, the fitted model's held-out error in both
  // directions, how many terms the validation kept, and the coverage that accounts
  // for every protocol in the snapshot.
  function integrityStrip() {
    var total = DATA.board_size + DATA.live_size + (DATA.live_cex_size || 0) + (DATA.token_no_mcap_size || 0) + (DATA.excluded_size || 0);
    var kept = (DATA.validation || []).filter(function (v) { return v.kept; }).length;
    var tested = (DATA.validation || []).length;
    return el('section', { class: 'strip', 'aria-label': 'Integrity strip' },
      el('div', { class: 'fact' }, el('span', { text: 'Protocols in snapshot' }), el('b', { text: String(total) })),
      el('div', { class: 'fact' }, el('span', { text: 'Held-out error (log)' }), el('b', { text: DATA.heldout_mae_ab.toFixed(2) + ' / ' + DATA.heldout_mae_ba.toFixed(2) })),
      el('div', { class: 'fact' }, el('span', { text: 'Held-out R-squared' }), el('b', { text: DATA.heldout_r2_ab.toFixed(2) + ' / ' + DATA.heldout_r2_ba.toFixed(2) })),
      el('div', { class: 'fact' }, el('span', { text: 'Terms kept / tested' }), el('b', { text: kept + ' / ' + tested })),
      el('div', { class: 'fact' }, el('span', { text: 'Board rows' }), el('b', { text: String(DATA.board_size) }))
    );
  }

  function lede() {
    var total = DATA.board_size + DATA.live_size + (DATA.live_cex_size || 0) + (DATA.token_no_mcap_size || 0) + (DATA.excluded_size || 0);
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.board_size + ' launch candidates, ranked by implied value' }),
        el('p', null,
          'The watchlist is the floor: every protocol with at least $', el('b', { text: Math.round(DATA.floor_usd / 1e6) + 'M' }),
          ' of TVL and no token on record. The early radar adds ', el('b', { text: String(DATA.early_size) }),
          ' more candidates below that floor. Implied value is fitted, not guessed: the multiple is a 25/75 blend of the protocol\u2019s five nearest live peers and its category median, adjusted by a size term fitted by least squares on the snapshot\u2019s own live-token protocols and tested held-out twice. Launch odds come from the peers\u2019 record — the share of protocols that have a token, by age and TVL band — and the expected value is implied value times those odds. A rank is not a promise that a token comes, or when.'
        ),
        el('p', { class: 'sub', text: 'Coverage: ' + total + ' protocols accounted for — ' + DATA.board_size + ' pre-token ranked, ' + DATA.live_size + ' live with a market cap, ' + (DATA.live_cex_size || 0) + ' live centralised exchanges set aside, ' + (DATA.token_no_mcap_size || 0) + ' with a token but no market cap in the snapshot, ' + (DATA.excluded_size || 0) + ' pre-token excluded (bridge, staking receipt, exchange, versioned pool).' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Candidates ranked' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var catSelect = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { state.category = catSelect.value; state.chain = 'all'; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; state.category = 'all'; writeHash(); render(); });
    // The sort control: implied value is the board's order, but expected value is a
    // first-class sort — a protocol's probability-weighted value is what a decision
    // maker actually compares, so it sits beside the implied value, not buried in it.
    var sortOptions = [
      ['implied', 'Implied value'],
      ['expected', 'Expected value (implied x odds)'],
      ['odds', 'Launch odds'],
      ['tvl', 'TVL'],
      ['growth', 'Seven-day change'],
      ['age', 'Age'],
      ['netperhour', 'Farm net per hour'],
    ];
    var sortSelect = el('select', { id: 'sort', 'aria-label': 'Sort the board by' },
      sortOptions.map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === state.sort ? 'selected' : null }); })
    );
    sortSelect.addEventListener('change', function () { state.sort = sortSelect.value; state.dir = -1; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    var watch = el('button', { type: 'button', 'aria-pressed': state.watchlistOnly ? 'true' : 'false', text: 'Watchlist only', onclick: function () { state.watchlistOnly = !state.watchlistOnly; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSelect),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      el('div', { class: 'field' }, el('label', { for: 'sort', text: 'Sort by' }), sortSelect),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Focus' }), watch),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Export' }), el('button', { class: 'button export', type: 'button', text: 'Download board (CSV)', onclick: function () { downloadCsv(); } })),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u25bc' : ' \u25b2' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchlistOnly = false; writeHash(); render(); } })
      ));
    }
    var max = 1;
    DATA.rows.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var conf = r.confidence || 'low';
      var unc = r.pricing_uncertainty === null || r.pricing_uncertainty === undefined ? 'n/a' : r.pricing_uncertainty.toFixed(2);
      var flagBadge = r.security_flag ? el('span', { class: 'badge flag-avoid', text: 'avoid' }) : null;
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', null, r.name, el('span', { class: 'badge ' + conf, text: conf }), flagBadge),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') + (r.watchlist ? ' \u00b7 watchlist' : '') + (r.security_flag ? ' \u00b7 security flag — see detail' : '') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: fmtOdds(r.launch_odds) }),
        el('td', { class: 'num ev', text: fmtUsd(r.expected_value_usd) }),
        el('td', { class: 'num', text: unc }),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. The badge is the confidence in the category multiple (high: 10+ live protocols, medium: 5+, low: fewer). Expected value is implied value times launch odds — the probability-weighted value of the launch — and it has its own sort in the toolbar. Uncertainty is the category\u2019s pricing-uncertainty band (the IQR of log(mcap / TVL) among its live protocols): a wide band means the price is a guess, not a measurement. Select a row for its model, its comparable protocols and its farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('odds', 'Launch odds'),
            sortHeader('expected', 'Expected value'),
            el('th', { scope: 'col', text: 'Uncertainty' }),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: fmtMult(r.fitted_multiple) }),
        el('td', { class: 'num', text: fmtUsd(r.fitted_value_usd) }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and priced by the same fitted model so the reader can see what the model would have said. ' + DATA.live.length + ' protocols.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Fitted multiple' }), el('th', { scope: 'col', text: 'Fitted value' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  // Top movers: the five visible rows with the largest positive seven-day change.
  // Recomputed from the filtered rows on every render, so the strip always matches
  // the search, category and chain filters instead of showing the board's global
  // risers. Rows with no recorded change are skipped, and a view with no riser at
  // all says so plainly rather than showing an empty strip. Selecting a mover opens
  // the same detail view as selecting its row in the table.
  function topMoversSection() {
    var movers = rows().filter(function (r) {
      return r.change_7d !== null && r.change_7d !== undefined && r.change_7d > 0;
    }).sort(function (a, b) {
      if (b.change_7d !== a.change_7d) return b.change_7d - a.change_7d;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    }).slice(0, 5);
    var items;
    if (movers.length === 0) {
      items = [el('span', { class: 'mover-empty', text: 'No rising protocol in this view yet — widen the filters to see the movers.' })];
    } else {
      items = movers.map(function (r) {
        return el('button', { type: 'button', class: 'mover', onclick: function () { openDetail(r.slug); } },
          el('span', { class: 'mover-name', text: '#' + r.rank + ' ' + r.name }),
          el('span', { class: 'mover-change pos num', text: fmtPct(r.change_7d) })
        );
      });
    }
    return el('section', { class: 'movers', 'aria-label': 'Top movers in this view' },
      el('h2', { text: 'Top movers' }),
      el('p', { class: 'sub', text: 'Largest seven-day gains among the rows this view shows. Select one for its model and farm plan.' }),
      el('div', { class: 'mover-list' }, items)
    );
  }

  // Where the value sits: the implied value summed by category, with the count of
  // protocols and the category's multiple. Selecting a category filters the board to
  // it, so the breakdown is a way into the board, not only a summary.
  function categoryBreakdownSection() {
    var byCat = {};
    DATA.rows.forEach(function (r) {
      var k = r.category || 'Other';
      if (!byCat[k]) byCat[k] = { total: 0, n: 0, mult: categoryMultiple(r), live: r.category_live_count };
      byCat[k].total += r.implied_value_usd;
      byCat[k].n += 1;
      if (r.category_live_count > byCat[k].live) byCat[k].live = r.category_live_count;
    });
    var list = Object.keys(byCat).map(function (k) { return { category: k, total: byCat[k].total, n: byCat[k].n, mult: byCat[k].mult, live: byCat[k].live }; })
      .sort(function (a, b) { return b.total - a.total; });
    var tbody = el('tbody');
    list.forEach(function (x) {
      tbody.appendChild(el('tr', {
        tabindex: '0',
        onclick: function () { state.category = x.category; state.chain = 'all'; writeHash(); render(); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); state.category = x.category; state.chain = 'all'; writeHash(); render(); } }
      },
        el('td', { text: x.category }),
        el('td', { class: 'num', text: fmtUsd(x.total) }),
        el('td', { class: 'num', text: String(x.n) }),
        el('td', { class: 'num', text: fmtMult(x.mult) }),
        el('td', { class: 'num', text: String(x.live) })
      ));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Where the value sits' }),
      el('p', { class: 'sub', text: 'Implied value summed by category, with the count of protocols and the multiple each category is priced at. Select a row to filter the board to that category.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Implied value' }), el('th', { scope: 'col', text: 'Protocols' }), el('th', { scope: 'col', text: 'Multiple' }), el('th', { scope: 'col', text: 'Live protocols' }))),
          tbody
        )
      )
    );
  }

  // Category heat and pricing uncertainty: each category's mean seven-day change
  // among its live protocols, and the dispersion of its log(mcap / TVL). The heat
  // is INFORMATION ONLY — it was tested as a pricing term and dropped, because it
  // improves held-out MAE in one direction and worsens it in the other, so it never
  // enters a multiple. The dispersion is the pricing-uncertainty band: it does not
  // discount the value, but high-dispersion categories carry a larger held-out
  // pricing error, so a wide band means the price is a guess. Selecting a row
  // filters the board to that category.
  function categoryHeatSection() {
    var stats = (DATA.category_stats || []).slice().sort(function (a, b) {
      var ah = a.mean_change_7d === null ? -Infinity : a.mean_change_7d;
      var bh = b.mean_change_7d === null ? -Infinity : b.mean_change_7d;
      return bh - ah;
    });
    var tbody = el('tbody');
    stats.forEach(function (x) {
      var heat = x.mean_change_7d === null ? 'n/a' : fmtPct(x.mean_change_7d);
      var heatClass = x.mean_change_7d === null ? '' : x.mean_change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', {
        tabindex: '0',
        onclick: function () { state.category = x.category; state.chain = 'all'; writeHash(); render(); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); state.category = x.category; state.chain = 'all'; writeHash(); render(); } }
      },
        el('td', { text: x.category }),
        el('td', { class: 'num ' + heatClass, text: heat }),
        el('td', { class: 'num', text: String(x.live_count) }),
        el('td', { class: 'num', text: fmtMult(x.median_ratio) }),
        el('td', { class: 'num', text: x.dispersion_iqr.toFixed(2) })
      ));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Category heat and pricing uncertainty' }),
      el('p', { class: 'sub', text: 'Heat is the mean seven-day TVL change of a category\u2019s live protocols: which sectors the market is rotating into, and which it is leaving. It is shown, not used — the held-out test dropped it as a pricing term (it helps one direction and hurts the other), so no multiple here carries it. Uncertainty is the interquartile range of log(mcap / TVL) among the category\u2019s live protocols: a wide band means the protocols in that category are priced at very different multiples, so any single multiple is a guess, and the held-out pricing error is larger there. It does not discount the value; it says how much to trust the price. Select a row to filter the board to that category.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Heat (mean 7d)' }), el('th', { scope: 'col', text: 'Live protocols' }), el('th', { scope: 'col', text: 'Median multiple' }), el('th', { scope: 'col', text: 'Uncertainty (IQR)' }))),
          tbody
        )
      )
    );
  }

  // The validation table: every term tested blind twice. The live set is split into
  // two halves by a deterministic hash of the slug, the model is fitted on one half
  // and scored on the other, then the halves swap. A term is kept only when removing
  // it makes held-out prediction worse in both directions; the noise control must not
  // help in either direction, or the split itself is broken.
  function validationSection() {
    var rows = DATA.validation || [];
    var tbody = el('tbody');
    rows.forEach(function (v) {
      tbody.appendChild(el('tr', null,
        el('td', { text: v.term }),
        el('td', { class: 'num', text: v.heldout_ab_r2.toFixed(3) }),
        el('td', { class: 'num', text: v.heldout_ab_mae.toFixed(3) }),
        el('td', { class: 'num', text: v.heldout_ba_r2.toFixed(3) }),
        el('td', { class: 'num', text: v.heldout_ba_mae.toFixed(3) }),
        el('td', null, el('span', { class: v.kept ? 'kept' : 'dropped', text: v.kept ? 'kept' : 'dropped' })),
        el('td', { class: 'sub', text: v.note })
      ));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Every term tested held-out twice' }),
      el('p', { class: 'sub', text: 'The live-token protocols are split into two halves by a deterministic hash of the slug. Each configuration is fitted on one half and scored on the other, then the halves swap. R-squared is the share of the variance in log(mcap / TVL) the configuration explains out of sample; MAE is the mean absolute log error. A term is kept when removing it makes held-out prediction worse — judged on MAE in both directions, since the sample is small (64 live protocols per half) and R-squared differences of a few hundredths are noise. The noise control is a hash feature that carries no information: if it helped, the split would be broken. It is essentially tied with the fitted model, which is the honest limit of what this small sample can prove.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Term' }), el('th', { scope: 'col', text: 'R² (A→B)' }), el('th', { scope: 'col', text: 'MAE (A→B)' }), el('th', { scope: 'col', text: 'R² (B→A)' }), el('th', { scope: 'col', text: 'MAE (B→A)' }), el('th', { scope: 'col', text: 'Verdict' }), el('th', { scope: 'col', text: 'Why' }))),
          tbody
        )
      ),
      el('p', { class: 'sub', text: 'What the test found: the comparable-protocols blend is the term that earns its place — pricing a protocol by the median of its five nearest live peers, blended 25/75 with its category median, improves held-out MAE in both directions (1.78 vs 1.83, 1.61 vs 1.66) and R-squared in both directions. The logTVL size term still matters on top of it. The category heat and the dispersion discount do not survive: heat helps one direction and hurts the other, and the dispersion term helps neither, so neither enters the price — the heat is shown as information and the dispersion as the pricing-uncertainty band instead. The age, chains and change terms add nothing out of sample, so they are dropped from the ratio. The sample is small, so the held-out edge is modest — the table shows the numbers as they are, including the fitted model\u2019s R-squared of about -0.10 in one direction, and a noise control that is tied with the fitted model in that same direction.' })
    );
  }

  // The launch-odds table: the peers' record. Among the snapshot's protocols, the
  // share that have a token, by age band and by TVL band. The direction is the
  // data's own: the launch rate rises with age, because a launch takes time.
  function oddsSection() {
    var o = DATA.odds;
    var ageBody = el('tbody');
    (o.by_age || []).forEach(function (r) {
      ageBody.appendChild(el('tr', null,
        el('td', { text: r.band }),
        el('td', { class: 'num', text: String(r.n) }),
        el('td', { class: 'num', text: fmtOdds(r.rate) })
      ));
    });
    var tvlBody = el('tbody');
    (o.by_tvl || []).forEach(function (r) {
      tvlBody.appendChild(el('tr', null,
        el('td', { text: r.band }),
        el('td', { class: 'num', text: String(r.n) }),
        el('td', { class: 'num', text: fmtOdds(r.rate) })
      ));
    });
    return el('section', { class: 'panel' },
      el('h2', { text: 'Launch odds, from the peers\u2019 record' }),
      el('p', { class: 'sub', text: 'Among the snapshot\u2019s ' + o.overall_n + ' protocols, ' + fmtOdds(o.overall_rate) + ' have a token. A pre-token protocol\u2019s odds are its age band\u2019s rate times its TVL band\u2019s rate relative to the overall rate. The rate rises with age: only ' + fmtOdds((o.by_age[0] || {}).rate || 0) + ' of protocols under six months old have a token, against ' + fmtOdds((o.by_age[4] || {}).rate || 0) + ' of those over four years old — a launch takes time, and older protocols have had more of it. Odds are a second signal, never the rank: the board ranks by implied value, and shows the odds and the expected value (implied value x odds) beside it.' }),
      el('h3', { text: 'By age band' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Age with no token' }), el('th', { scope: 'col', text: 'Protocols' }), el('th', { scope: 'col', text: 'Share with a token' }))),
          ageBody
        )
      ),
      el('h3', { text: 'By TVL band' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Protocols' }), el('th', { scope: 'col', text: 'Share with a token' }))),
          tvlBody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var calibRows = Object.keys(DATA.category_multiples || {}).map(function (c) {
      return { category: c, mult: DATA.category_multiples[c], n: DATA.category_live_counts[c] || 0 };
    }).filter(function (x) { return x.n >= 1; }).sort(function (a, b) { return b.mult - a.mult; });
    var calibBody = el('tbody');
    calibRows.forEach(function (x) {
      calibBody.appendChild(el('tr', null,
        el('td', { text: x.category }),
        el('td', { class: 'num', text: x.mult.toFixed(4) }),
        el('td', { class: 'num', text: String(x.n) })
      ));
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'The model is fitted, not guessed: the multiple is a 25/75 blend of the protocol\u2019s five nearest live peers and its category\u2019s median mcap / TVL, adjusted by a size term fitted by least squares on the snapshot\u2019s own live-token protocols. One function scores every protocol, from the snapshot\u2019s own figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'base = 0.5 x comps median + 0.5 x category median (in log space)'
      ),
      el('div', { class: 'formula' },
        'multiple = clamp( exp( base + ', el('b', { text: String(m.fit_intercept) }), ' + ', el('b', { text: String(m.fit_logtvl_coef) }), ' x clamp(log(TVL) - ', el('b', { text: String(m.fit_mean_logtvl) }), ', -', el('b', { text: String(m.fit_logtvl_clamp) }), ', +', el('b', { text: String(m.fit_logtvl_clamp) }), ') ), ', el('b', { text: String(m.multiple_floor) }), '–', el('b', { text: String(m.multiple_cap) }), ' )'
      ),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x ', el('b', { text: 'multiple' }), ' x (1 + ', el('b', { text: String(m.growth_weight) }), ' x change_7d / (|change_7d| + ', el('b', { text: String(m.growth_half) }), ')) x (', el('b', { text: String(m.maturity_floor) }), ' + ', el('b', { text: String(m.maturity_range) }), ' x age / (age + ', el('b', { text: String(m.maturity_days) }), ')) x ', el('b', { text: 'diversification' }), ' )'
      ),
      el('p', { class: 'sub', text: 'The comps are the five live-token protocols most similar to the one being priced — same category first, then closest by log TVL, then by chain count — and their median log(mcap / TVL) is blended 25/75 with the category median. That is comparable-company analysis: a banker prices a private company against its nearest peers, not the whole sector, and the held-out test says the blend beats the category median alone in both directions. The category multiple is the market\u2019s own price per dollar of TVL for that kind of protocol: the median mcap / TVL of the snapshot\u2019s live-token protocols in the same category, at least ' + m.min_live_for_category + ' of them, or the global median ' + DATA.global_multiple + ' where a category has too few. The size term is fitted: larger protocols trade at a lower multiple of TVL, and the coefficient (' + m.fit_logtvl_coef + ') comes from regressing the residual log(mcap / TVL) on log TVL across the live set. The deviation is clamped to ±' + m.fit_logtvl_clamp + ' in log units, so size alone can never drive a multiple to the floor. Growth is a saturating tilt and maturity rewards survival with no token; both are explicit adjustments, not fitted terms — the validation table shows the change and age terms do not predict the ratio, so they tilt the value instead of setting the multiple. Diversification trims a single-chain protocol to ' + m.diversification[0] + ' and a two-chain one to ' + m.diversification[1] + '. Bridges, liquid-staking receipts, wrapped assets and exchange products are kept off the board entirely: they are a token that already trades, in another form, not a protocol still waiting on a launch of its own.' }),
      el('h3', { text: 'Category calibration, from this snapshot' }),
      el('p', { class: 'sub', text: 'Each multiple is the median mcap / TVL of the live-token protocols in that category, with the count it rests on. Categories with fewer than ' + m.min_live_for_category + ' live protocols use the global median.' }),
      el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Multiple' }), el('th', { scope: 'col', text: 'Live protocols' }))),
          calibBody
        )
      )
    );
  }

  // The model calculator: the reader sets a protocol's figures and watches the implied
  // value recompute with the same arithmetic the board uses. It proves the model is a
  // function, not a list, and it lets a reader test what a protocol would be worth if its
  // TVL, its week's growth or its age were different. The category picker changes the
  // multiple the same way the board does, and the size term moves with the TVL. The
  // calculator prices by the category multiple alone: the board additionally blends in
  // the protocol's five nearest peers, which a calculator cannot know without a
  // protocol to compare against — the detail view shows that blend for each row.
  function calculatorSection() {
    var m = DATA.model;
    var cats = Object.keys(DATA.category_multiples || {}).sort();
    var tvlInput = el('input', { type: 'number', id: 'calc-tvl', value: '500000000', min: '0', step: '1000000', 'aria-label': 'TVL in dollars' });
    var growthInput = el('input', { type: 'number', id: 'calc-growth', value: '0', step: '1', 'aria-label': 'Seven-day change in per cent' });
    var ageInput = el('input', { type: 'number', id: 'calc-age', value: '365', min: '0', step: '30', 'aria-label': 'Age in days' });
    var chainSelect = el('select', { id: 'calc-chains', 'aria-label': 'Number of chains' },
      el('option', { value: '1', text: '1 chain' }),
      el('option', { value: '2', text: '2 chains' }),
      el('option', { value: '3', text: '3 or more chains', selected: 'selected' })
    );
    var catSelect = el('select', { id: 'calc-category', 'aria-label': 'Category' },
      cats.map(function (c) { return el('option', { value: c, text: c + ' (x' + DATA.category_multiples[c].toFixed(3) + ')' }); })
    );
    var result = el('div', { class: 'calc-result' });
    function recompute() {
      var tvl = parseFloat(tvlInput.value) || 0;
      var g = parseFloat(growthInput.value) || 0;
      var age = parseFloat(ageInput.value) || 0;
      var nChains = parseInt(chainSelect.value, 10) || 1;
      var catMult = DATA.category_multiples[catSelect.value];
      if (catMult === undefined || catMult === null) catMult = DATA.global_multiple;
      var dev = Math.log(Math.max(1, tvl)) - m.fit_mean_logtvl;
      if (dev > m.fit_logtvl_clamp) dev = m.fit_logtvl_clamp;
      if (dev < -m.fit_logtvl_clamp) dev = -m.fit_logtvl_clamp;
      var sizeFactor = Math.exp(m.fit_intercept + m.fit_logtvl_coef * dev);
      var mult = Math.min(m.multiple_cap, Math.max(m.multiple_floor, catMult * sizeFactor));
      var growthMult = 1 + (m.growth_weight * g) / (Math.abs(g) + m.growth_half);
      var maturity = m.maturity_floor + m.maturity_range * (age / (age + m.maturity_days));
      var div = nChains <= 1 ? m.diversification[0] : nChains === 2 ? m.diversification[1] : m.diversification[2];
      var implied = Math.max(1, Math.round(tvl * mult * growthMult * maturity * div));
      result.textContent = '';
      result.appendChild(document.createTextNode('Implied value: '));
      result.appendChild(el('b', { class: 'num', text: fmtUsd(implied) }));
      result.appendChild(document.createTextNode('  —  TVL ' + fmtUsd(tvl) + ' x fitted multiple ' + mult.toFixed(4) + ' (category ' + catMult.toFixed(4) + ' x size ' + sizeFactor.toFixed(4) + ') x growth ' + growthMult.toFixed(4) + ' x maturity ' + maturity.toFixed(4) + ' x diversification ' + div.toFixed(2) + '. Priced by the category multiple alone; the board additionally blends in the protocol\u2019s five nearest peers.'));
    }
    [tvlInput, growthInput, ageInput, catSelect, chainSelect].forEach(function (n) { n.addEventListener('input', recompute); n.addEventListener('change', recompute); });
    recompute();
    return el('section', { class: 'panel' },
      el('h2', { text: 'Try the model' }),
      el('p', { class: 'sub', text: 'Set a protocol\u2019s figures and watch the implied value recompute with the same arithmetic the board uses. Nothing here is a price; it is the model, run on numbers you choose.' }),
      el('div', { class: 'calc' },
        el('label', null, 'TVL (dollars)', tvlInput),
        el('label', null, 'Seven-day change (%)', growthInput),
        el('label', null, 'Age with no token (days)', ageInput),
        el('label', null, 'Category', catSelect),
        el('label', null, 'Chains', chainSelect),
        result
      )
    );
  }

  // Compare two protocols side by side: the same figures the board ranks on, and the
  // verdict in one line — which one the model ranks higher, and by how much. The pickers
  // are the board's own rows, so the comparison can never name a protocol the board
  // does not rank, and the deep link #compare=<slugA>,<slugB> opens the same pair.
  function compareSection() {
    var options = DATA.rows.map(function (r) { return { value: r.slug, text: '#' + r.rank + ' ' + r.name }; });
    function picker(id, current, onPick) {
      var sel = el('select', { id: id, 'aria-label': id === 'cmp-a' ? 'First protocol' : 'Second protocol' },
        options.map(function (o) { return el('option', { value: o.value, text: o.text, selected: o.value === current ? 'selected' : null }); })
      );
      sel.addEventListener('change', function () { onPick(sel.value); writeHash(); render(); });
      return sel;
    }
    var a = state.compareA ? rowBySlug(state.compareA) : rowBySlug(DATA.rows[0].slug);
    var b = state.compareB ? rowBySlug(state.compareB) : rowBySlug(DATA.rows[1].slug);
    if (!state.compareA) state.compareA = a.slug;
    if (!state.compareB) state.compareB = b.slug;
    function col(r) {
      return el('div', { class: 'compare-col' },
        el('h3', { text: '#' + r.rank + ' ' + r.name }),
        el('p', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.join(', ') : 'an unnamed chain') + (r.watchlist ? ' \u00b7 watchlist' : '') }),
        el('div', { class: 'kv' }, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(r.tvl_usd) })),
        el('div', { class: 'kv' }, el('span', { text: 'Seven-day change' }), el('b', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) })),
        el('div', { class: 'kv' }, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(r.age_days) })),
        el('div', { class: 'kv' }, el('span', { text: 'Fitted multiple' }), el('b', { class: 'num', text: fmtMult(r.fitted_multiple) })),
        el('div', { class: 'kv' }, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: fmtMult(r.growth_multiplier) })),
        el('div', { class: 'kv' }, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: fmtMult(r.maturity_multiplier) })),
        el('div', { class: 'kv' }, el('span', { text: 'Diversification' }), el('b', { class: 'num', text: fmtMult(r.diversification) })),
        el('div', { class: 'kv' }, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(r.launch_odds) })),
        el('div', { class: 'kv' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(r.implied_value_usd) })),
        el('div', { class: 'kv' }, el('span', { text: 'Expected value' }), el('b', { class: 'num', text: fmtUsd(r.expected_value_usd) })),
        el('div', { class: 'kv' }, el('span', { text: 'Farm net per hour' }), el('b', { class: 'num ' + (r.farm_net_per_hour_usd >= 0 ? 'pos' : 'neg'), text: '$' + r.farm_net_per_hour_usd.toFixed(2) })),
        el('button', { class: 'button', type: 'button', text: 'Open detail', onclick: function () { openDetail(r.slug); } })
      );
    }
    var verdict;
    if (a.slug === b.slug) {
      verdict = 'Pick two different protocols to compare them.';
    } else if (a.implied_value_usd === b.implied_value_usd) {
      verdict = a.name + ' and ' + b.name + ' come out equal on implied value: ' + fmtUsd(a.implied_value_usd) + ' each.';
    } else {
      var hi = a.implied_value_usd > b.implied_value_usd ? a : b;
      var lo = hi === a ? b : a;
      var ratio = hi.implied_value_usd / lo.implied_value_usd;
      verdict = hi.name + ' ranks higher on implied value: ' + fmtUsd(hi.implied_value_usd) + ' against ' + fmtUsd(lo.implied_value_usd) + ', about ' + ratio.toFixed(1) + 'x. On expected value (implied value x launch odds) the gap is ' + fmtUsd(hi.expected_value_usd) + ' against ' + fmtUsd(lo.expected_value_usd) + '. The gap is mostly the TVL and the fitted multiple; the growth, maturity and diversification tilts are the smaller part.';
    }
    return el('section', { class: 'panel' },
      el('h2', { text: 'Compare two protocols' }),
      el('p', { class: 'sub', text: 'The same figures the board ranks on, side by side. Pick any two rows of the board.' }),
      el('div', { class: 'calc' },
        el('label', null, 'First protocol', picker('cmp-a', a.slug, function (v) { state.compareA = v; })),
        el('label', null, 'Second protocol', picker('cmp-b', b.slug, function (v) { state.compareB = v; }))
      ),
      el('div', { class: 'compare-grid' }, col(a), col(b)),
      el('div', { class: 'verdict', text: verdict })
    );
  }

  // Expected value, as a first-class citizen. The board ranks by implied value, but
  // a decision maker compares probability-weighted values: a protocol worth $500M
  // with 10% launch odds is worth less in expectation than one worth $200M with 40%
  // odds. This section makes that concrete with the board's own top rows, so the
  // reader can see the two rankings disagree — and sort the board by expected value
  // in the toolbar when the probability-weighted view is the one that matters.
  function expectedValueSection() {
    var byImplied = DATA.rows.slice().sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; }).slice(0, 5);
    var byExpected = DATA.rows.slice().sort(function (a, b) { return b.expected_value_usd - a.expected_value_usd; }).slice(0, 5);
    function miniList(list, valueKey) {
      var tbody = el('tbody');
      list.forEach(function (r, i) {
        tbody.appendChild(el('tr', {
          tabindex: '0',
          onclick: function () { openDetail(r.slug); },
          onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
        },
          el('td', { class: 'num', text: String(i + 1) }),
          el('td', { text: r.name }),
          el('td', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('td', { class: 'num', text: fmtOdds(r.launch_odds) }),
          el('td', { class: 'num ev', text: fmtUsd(r[valueKey]) })
        ));
      });
      return el('div', { class: 'table-wrap' },
        el('table', { class: 'calib' },
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: '#' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'Implied value' }), el('th', { scope: 'col', text: 'Launch odds' }), el('th', { scope: 'col', text: 'Expected value' }))),
          tbody
        )
      );
    }
    var same = byImplied.map(function (r) { return r.slug; }).join(',') === byExpected.map(function (r) { return r.slug; }).join(',');
    return el('section', { class: 'panel' },
      el('h2', { text: 'Expected value: the probability-weighted view' }),
      el('p', { class: 'sub', text: 'Implied value is what a launch would be worth if the token came. Expected value is implied value times launch odds — what the launch is worth once the chance it never comes is counted. A protocol worth $500M with 10% odds is worth $50M in expectation; one worth $200M with 40% odds is worth $80M. The board still ranks by implied value, because that is the launch\u2019s size; but a decision maker compares expected values, so the board sorts by it too — pick \u201cExpected value\u201d in the toolbar. ' + (same ? 'On this snapshot the two top fives agree.' : 'On this snapshot the two top fives do not agree: the probability-weighted view ranks different protocols first.') }),
      el('h3', { text: 'Top five by implied value' }),
      miniList(byImplied, 'expected_value_usd'),
      el('h3', { text: 'Top five by expected value' }),
      miniList(byExpected, 'expected_value_usd'),
      el('p', { class: 'sub', text: 'Select a row to open its detail view. The odds come from the peers\u2019 record, by age and TVL band; the expected value is the product, nothing more.' })
    );
  }

  function foot() {
    return el('footer', { class: 'foot' },
      el('div', null, el('b', { text: 'Source. ' }), 'DefiLlama protocol index, frozen at ', DATA.as_of, '. The snapshot carries no ranking, no implied value and no farm plan: deriving them is this entry\u2019s work.'),
      el('div', null, el('b', { text: 'Honest language. ' }), 'A protocol on this board \u201crecords no token\u201d in its DefiLlama record; that is not proof it has none. Implied values and launch odds are the entry\u2019s own model, never a price or a promise, and no farm plan is financial advice.')
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  // Why this rank, in the row's own words: one paragraph built only from the figures
  // the snapshot carries and the multipliers the model computed, so the explanation
  // can never claim anything the data does not say. A missing seven-day change or an
  // unknown age is stated as missing, not smoothed over, and the last line is the
  // same honesty the footer carries: a rank is not a promise of a launch or a price.
  function explainRow(row) {
    var parts = [];
    parts.push(row.name + ' sits at rank ' + row.rank + ' of ' + DATA.board_size + ' because its ' + fmtUsd(row.tvl_usd) + ' of TVL, run through the fitted model, comes out at ' + fmtUsd(row.implied_value_usd) + '.');
    var comps = row.comps || [];
    if (comps.length > 0) {
      parts.push('It is priced against its five nearest live peers — ' + comps.map(function (c) { return c.slug; }).join(', ') + ' — whose median multiple is ' + fmtMult(compsMultiple(row)) + ', blended 25/75 with its category\u2019s median of ' + fmtMult(categoryMultiple(row)) + ' to give a fitted multiple of ' + fmtMult(row.fitted_multiple) + '.');
    } else {
      parts.push('Its category, ' + (row.category || 'Other') + ', is priced at ' + fmtMult(categoryMultiple(row)) + ' per dollar of TVL, the median of the ' + row.category_live_count + ' live-token protocol' + (row.category_live_count === 1 ? '' : 's') + ' in that category in this snapshot' + (row.category_live_count >= 3 ? ', adjusted by the fitted size term to ' + fmtMult(row.fitted_multiple) + '.' : ', or the global median where the category has too few to price itself.'));
    }
    if (row.change_7d === null || row.change_7d === undefined) {
      parts.push('Its seven-day change is not recorded, so the growth tilt is neutral and the model scores it on TVL, category and age alone.');
    } else if (row.change_7d >= 0) {
      parts.push('It grew ' + fmtPct(row.change_7d) + ' over the last seven days, which lifts its growth multiplier to ' + row.growth_multiplier + '.');
    } else {
      parts.push('It fell ' + fmtPct(row.change_7d) + ' over the last seven days, which trims its growth multiplier to ' + row.growth_multiplier + '.');
    }
    if (row.age_days === null || row.age_days === undefined) {
      parts.push('Its age is unknown, so the maturity multiplier uses the ' + DATA.model.unknown_age_days + '-day fallback and lands at ' + row.maturity_multiplier + '.');
    } else {
      parts.push('It has run ' + fmtAge(row.age_days) + ' with no token on record, giving a maturity multiplier of ' + row.maturity_multiplier + ' and launch odds of ' + fmtOdds(row.launch_odds) + ' from the peers\u2019 record.');
    }
    parts.push('Its expected value — implied value times launch odds — is ' + fmtUsd(row.expected_value_usd) + '.');
    if (row.pricing_uncertainty !== null && row.pricing_uncertainty !== undefined) {
      parts.push('Its category\u2019s pricing-uncertainty band is ' + row.pricing_uncertainty.toFixed(2) + ' (the IQR of log(mcap / TVL) among its live protocols): a wide band means the price is a guess, not a measurement, and the value is not discounted for it — the uncertainty is shown instead.');
    }
    if (row.watchlist) {
      parts.push('It is on the watchlist: at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL with no token recorded, so it cleared the floor the board is built on.');
    } else {
      parts.push('It is an early-radar row below the $' + Math.round(DATA.floor_usd / 1e6) + 'M watchlist floor, ranked on exactly the same arithmetic.');
    }
    parts.push('None of this is a promise that a token launches, or a price if it does.');
    return parts.join(' ');
  }

  // The factors as bars, so the eye can see what the numbers say: the fitted
  // multiple, the growth tilt, the maturity tilt and the diversification factor, each
  // scaled to the largest of its kind. A tilt below 1.00 is drawn in amber, because
  // it is a drag on the value rather than a lift.
  function factorBars(row) {
    var base = row.tvl_usd * row.fitted_multiple;
    var factors = [
      { label: 'Base (TVL x fitted multiple)', value: base, text: fmtUsd(base), neg: false },
      { label: 'Growth tilt', value: row.growth_multiplier, text: fmtMult(row.growth_multiplier) + 'x', neg: row.growth_multiplier < 1 },
      { label: 'Maturity tilt', value: row.maturity_multiplier, text: fmtMult(row.maturity_multiplier) + 'x', neg: row.maturity_multiplier < 1 },
      { label: 'Diversification', value: row.diversification, text: fmtMult(row.diversification) + 'x', neg: row.diversification < 1 },
    ];
    var maxBase = 1;
    DATA.rows.forEach(function (r) { var b = r.tvl_usd * r.fitted_multiple; if (b > maxBase) maxBase = b; });
    var maxTilt = 1;
    DATA.rows.forEach(function (r) { if (r.growth_multiplier > maxTilt) maxTilt = r.growth_multiplier; if (r.maturity_multiplier > maxTilt) maxTilt = r.maturity_multiplier; if (r.diversification > maxTilt) maxTilt = r.diversification; });
    var wrap = el('div', { class: 'factors' });
    factors.forEach(function (f, i) {
      var scale = i === 0 ? f.value / maxBase : f.value / maxTilt;
      wrap.appendChild(el('div', { class: 'factor' },
        el('span', { text: f.label }),
        el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { class: f.neg ? 'neg' : '', style: 'width:' + Math.max(3, Math.round(scale * 100)) + '%' })),
        el('b', { class: 'num', text: f.text })
      ));
    });
    return wrap;
  }

  function openDetail(slug) {
    var row = rowBySlug(slug);
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = row.farm_steps || [];
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' \u00b7 watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var recomputed = impliedOf(row, DATA.model);
    var close = Math.abs(recomputed - row.implied_value_usd) <= Math.max(1, row.implied_value_usd * 0.001);
    // A security flag is a disclosure from independent research outside the snapshot.
    // It sits at the top of the detail view so it cannot be missed, and it states
    // plainly that it does not change the implied value or the rank — the board
    // prices on snapshot figures alone, which carry no security data.
    if (row.security_flag) {
      var flag = row.security_flag;
      var srcList = el('ul', { class: 'flag-sources' });
      (flag.sources || []).forEach(function (s) { srcList.appendChild(el('li', { text: s })); });
      dialog.appendChild(el('section', { class: 'detail-section flag-section' },
        el('h3', { text: 'Security flag — ' + flag.title }),
        el('p', { class: 'explain', text: flag.note }),
        el('p', { class: 'sub', text: 'Sources (independent research, outside the snapshot — the snapshot carries no incident or audit data):' }),
        srcList
      ));
    }
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple (' + (row.category || 'Other') + ')' }), el('b', { class: 'num', text: fmtMult(categoryMultiple(row)) })),
        el('div', null, el('span', { text: 'Comps median (5 nearest live peers)' }), el('b', { class: 'num', text: compsMultiple(row) === null ? 'n/a' : fmtMult(compsMultiple(row)) })),
        el('div', null, el('span', { text: 'Fitted multiple (blend x size)' }), el('b', { class: 'num', text: fmtMult(row.fitted_multiple) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Diversification' }), el('b', { class: 'num', text: String(row.diversification) })),
        el('div', null, el('span', { text: 'Pricing uncertainty (category IQR)' }), el('b', { class: 'num', text: row.pricing_uncertainty === null || row.pricing_uncertainty === undefined ? 'n/a' : row.pricing_uncertainty.toFixed(2) })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', null, el('span', { text: 'Expected value (implied x odds)' }), el('b', { class: 'num', text: fmtUsd(row.expected_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the page recomputes this row as ' + fmtUsd(recomputed) + (close ? ', the same number board.json carries (within rounding).' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    // The comparable protocols: the five live-token protocols this row was priced
    // against, with each one's log(mcap / TVL) and its multiple, so the reader can
    // see the peers instead of taking the blend on trust. A banker prices a private
    // company against its nearest peers; this is the same move, shown in full.
    var comps = row.comps || [];
    if (comps.length > 0) {
      var compBody = el('tbody');
      comps.forEach(function (c) {
        compBody.appendChild(el('tr', null,
          el('td', { text: c.slug }),
          el('td', { class: 'num', text: c.log_ratio.toFixed(3) }),
          el('td', { class: 'num', text: fmtMult(Math.exp(c.log_ratio)) })
        ));
      });
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Comparable protocols' }),
        el('p', { class: 'sub', text: 'The five live-token protocols most similar to this one — same category first, then closest by TVL, then by chain count. Their median log(mcap / TVL) is ' + (row.comps_log_median === null || row.comps_log_median === undefined ? 'n/a' : row.comps_log_median.toFixed(4)) + ', blended 25/75 with the category median of ' + fmtMult(categoryMultiple(row)) + ' to price this row.' }),
        el('div', { class: 'table-wrap' },
          el('table', { class: 'calib' },
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Comparable' }), el('th', { scope: 'col', text: 'log(mcap / TVL)' }), el('th', { scope: 'col', text: 'Multiple' }))),
            compBody
          )
        )
      ));
    }
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'What moves the value' }),
      factorBars(row),
      el('p', { class: 'sub', text: 'The bars show shape, not size: the base is scaled against the board\u2019s largest base, the tilts against the largest tilt. Amber is a drag below 1.00; teal is a lift.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Why this rank' }),
      el('p', { class: 'explain', text: explainRow(row) })
    ));
    var costText = 'Costed plan: about ' + row.farm_hours + ' hour' + (row.farm_hours === 1 ? '' : 's') + ' of active time and roughly five gas-paid transactions, against an expected allocation of 0.01% of the expected value. Net value per hour: ' + (row.farm_net_per_hour_usd >= 0 ? '$' + row.farm_net_per_hour_usd.toFixed(2) : '-$' + Math.abs(row.farm_net_per_hour_usd).toFixed(2)) + ' per hour' + (row.farm_net_per_hour_usd < 0 ? ' — this plan costs more in gas than the allocation is worth.' : '.');
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      })),
      el('div', { class: 'plan-cost', text: costText })
    ));
    dialog.appendChild(el('div', { class: 'note' }, 'This protocol records no token in the snapshot. A launch is not promised, and a farm plan is not a guarantee of any reward.'));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(integrityStrip());
    shell.appendChild(lede());
    shell.appendChild(controls());
    if (state.tab === 'pre-token') shell.appendChild(topMoversSection());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(expectedValueSection());
    if (state.tab === 'pre-token') shell.appendChild(categoryBreakdownSection());
    if (state.tab === 'pre-token') shell.appendChild(categoryHeatSection());
    if (state.tab === 'pre-token') shell.appendChild(validationSection());
    if (state.tab === 'pre-token') shell.appendChild(oddsSection());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    if (state.tab === 'pre-token') shell.appendChild(calculatorSection());
    if (state.tab === 'pre-token') shell.appendChild(compareSection());
    shell.appendChild(foot());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('hashchange', function () { readHash(); render(); });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
