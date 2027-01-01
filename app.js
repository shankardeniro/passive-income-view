'use strict';

const READ_ONLY = Boolean(window.SNAPSHOT_MODE);
if (READ_ONLY) document.body.classList.add('readonly');

const $ = (sel, root = document) => root.querySelector(sel);
const COMPANY_CURRENCIES = ['SEK', 'INR', 'USD', 'EUR', 'GBP', 'GBX', 'JPY', 'HKD', 'SGD', 'AUD', 'CAD', 'CHF',
  'CNY', 'KRW', 'NOK', 'DKK', 'ZAR', 'BRL', 'NZD', 'MYR', 'THB', 'IDR'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let state = null;
let openCompanyId = null;
let currencyTouched = false;
let searchedFor = null;

// ---------------------------------------------------------------- helpers

const esc = (v) => String(v ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function money(value, cur, maxDigits = 2) {
  if (value == null) return '—';
  if (cur === 'GBX') return value.toLocaleString('en-GB', { maximumFractionDigits: maxDigits }) + 'p';
  try {
    return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, maxDigits),
    }).format(value);
  } catch {
    return `${cur} ${value.toFixed(2)}`;
  }
}
// Companies added by name only have no real ticker symbol to show.
const hasSymbol = (o) => o.symbol !== o.name.toUpperCase();
const symTag = (o) => (hasSymbol(o) ? `<span class="sym">${esc(o.symbol)}</span>` : '');
const perShare = (v, cur) => money(v, cur, 4);
const qty = (v) => v == null ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 4 });

function fmtDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
function inDays(n) {
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  return `in ${n} days`;
}

let toastTimer;
// An open modal dialog sits above the page, so a toast is shown inside the topmost one.
function placeToast() {
  const open = [...document.querySelectorAll('dialog[open]')];
  (open[open.length - 1] || document.body).appendChild($('#toast'));
}
// A dialog that closes would take its toast with it ("Saved…" was never seen after
// saving from a dialog), so a toast that is still showing moves out to where it can be seen.
document.addEventListener('close', () => { if (!$('#toast').hidden) placeToast(); }, true);
/** done = true for "this was saved": shown with a tick. */
function toast(message, done = false) {
  const el = $('#toast');
  placeToast();
  el.textContent = message;
  el.classList.toggle('ok', done);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

async function api(method, path, body) {
  if (READ_ONLY) {
    if (method === 'GET' && path === '/api/state') return window.__snapshotState;
    throw new Error('This is a view-only snapshot');
  }
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.reload(); throw new Error('Sign in again to continue'); }   // back to the sign-in or pairing page
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Design styles (static/themes.css). Swatch colours: page, card, accent.
const THEMES = [
  ['evergreen', 'Evergreen', 'The current look: calm green, soft cards', ['#f5f6f8', '#ffffff', '#0f7b5f']],
  ['cupertino', 'Cupertino', 'Apple-like: system type, blue, borderless cards', ['#f2f2f7', '#ffffff', '#007aff']],
  ['material', 'Material', 'Google-like: orange accent, pill buttons', ['#f6f6f7', '#ffffff', '#b93f06']],
  ['carbon', 'Carbon', 'IBM-like: square, dense, dark header, blue', ['#f4f4f4', '#ffffff', '#0f62fe']],
  ['ledger', 'Ledger', 'Printed report: serif headings, paper and ink', ['#faf7f0', '#fffdf8', '#1e3a5f']],
  ['terminal', 'Terminal', 'Trading desk: always dark, monospace, green', ['#0b0e11', '#12161c', '#00c087']],
  ['fluent', 'Fluent', 'Microsoft-like: soft shadows, small corners, blue', ['#f5f5f5', '#ffffff', '#0f6cbd']],
  ['primer', 'Primer', 'GitHub-like: crisp borders, compact, green button', ['#f6f8fa', '#ffffff', '#1f883d']],
  ['polaris', 'Polaris', 'Shopify-like: dark header, black buttons, soft cards', ['#f1f1f1', '#ffffff', '#303030']],
  ['mono', 'Mono', 'Vercel-like: black and white, hairlines, mono figures', ['#fafafa', '#ffffff', '#000000']],
  ['midnight', 'Midnight', 'Modern tool: always dark, indigo with a violet glow', ['#0d0e14', '#151722', '#8b7bff']],
];

function applyTheme(theme) {
  if (window.previewTheme) return;   // a lab preview keeps the style it was opened with
  if (theme && theme !== 'evergreen') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('theme', theme || 'evergreen'); } catch { /* storage unavailable */ }
}

function renderThemes() {
  const current = state.settings.theme;
  $('#themeGrid').innerHTML = THEMES.map(([id, name, blurb, sw]) => `
    <button type="button" class="theme-option" data-action="set-theme" data-theme-id="${id}" aria-pressed="${id === current}">
      <span class="theme-swatch">${sw.map((c) => `<i style="background:${c}"></i>`).join('')}</span>
      <strong>${name}</strong><small>${blurb}</small></button>`).join('');
}

async function load() {
  state = await api('GET', '/api/state');
  if (READ_ONLY) {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch { /* storage unavailable */ }
    if (saved && THEMES.some(([id]) => id === saved)) state.settings.theme = saved;
  }
  applyTheme(state.settings.theme);
  render();
}

/** Run an action, reload, and report problems to the user. */
async function run(fn, successMessage) {
  try {
    await fn();
    await load();
    if (successMessage) toast(successMessage, true);
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

// ---------------------------------------------------------------- rendering

const MARKETS = [['IN', 'Indian companies'], ['INTL', 'International companies']];

// Whether the by-year chart is folded away; remembered between visits.
let yearsHidden = false;
let splitHidden = false;
/** Label for a button that folds a section away: an eye with "Show", a struck-out eye with "Hide". */
function showHide(hidden, what = '') {
  const eye = '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="1.9"/>';
  return `<svg class="btn-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${eye}${hidden ? '' : '<path d="M2.5 13.5l11-11"/>'}</svg>${hidden ? 'Show' : 'Hide'}${what}`;
}

let historyCell = null;   // the figure picked in the Received dividends grid: { company, month } (null = any)
let openCell = null;   // the figure picked in an account's grid: { source, name, month } (null = any)
let editingPayment = null;   // id of the interest entry being edited in place
let entriesHidden = new Set();   // ids of the interest accounts whose list of entries is folded away
try { entriesHidden = new Set(JSON.parse(localStorage.getItem('entriesHidden') || '[]')); } catch { /* storage unavailable */ }
let splitYear = null;   // null: every year together
let monthsAll = false;      // the interest leaderboard shows every month, not just the top ten
let interestTiles = null;   // which tiles the Interest page shows: an account's id, or 'month'
try { splitHidden = localStorage.getItem('splitHidden') === '1'; } catch { /* storage unavailable */ }
let openYear = null;   // the year whose months are showing under the by-year chart
try { yearsHidden = localStorage.getItem('yearsHidden') === '1'; } catch { /* storage unavailable */ }

// Whether the received dividends history is folded away; remembered between visits.
let historyHidden = false;
try { historyHidden = localStorage.getItem('historyHidden') === '1'; } catch { /* storage unavailable */ }

// Whether the upcoming dividends list is folded away; remembered between visits.
// Three states: 'none' (header only), 'partial' (the next 7 dates), 'all'.
const PARTIAL_DATES = 7;
let upcomingView = 'all';
try {
  upcomingView = localStorage.getItem('upcomingView')
    || (localStorage.getItem('upcomingHidden') === '1' ? 'none' : 'all');   // carries over the old Hide/Show choice
} catch { /* storage unavailable */ }
if (!['none', 'partial', 'all'].includes(upcomingView)) upcomingView = 'all';

// Whether the companies table is folded away; remembered between visits.
// Two pages, picked by the address: the dividends home ("#") and the companies list ("#companies").
// '#' is the overview of all passive income; each kind of income has its own page.
const PAGES = { '#dividends': 'home', '#companies': 'companies', '#interest': 'interest' };
const currentPage = () => PAGES[location.hash] || 'overview';
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

// Which market the home screen shows; remembered between visits.
let activeMarket = null;
try { activeMarket = localStorage.getItem('market'); } catch { /* storage unavailable */ }

function renderMarketSwitch() {
  if (!MARKETS.some(([m]) => m === activeMarket)) {
    // First visit: open on a market that has companies.
    const withCompanies = MARKETS.find(([m]) => state.companies.some((c) => c.market === m));
    activeMarket = (withCompanies || MARKETS[0])[0];
  }
  $('#marketSwitch').innerHTML = MARKETS.map(([m, title]) => {
    const count = state.companies.filter((c) => c.market === m).length;
    return `<button type="button" data-action="set-market" data-market="${m}" aria-pressed="${m === activeMarket}">
      ${title.replace(' companies', '')} <span class="seg-meta">${state.markets[m].currency} · ${count}</span></button>`;
  }).join('');
}

/** "today 19:44" or "22 Nov 19:44" from a stored timestamp. */
function when(stamp) {
  if (!stamp) return 'never';
  const day = stamp.slice(0, 10);
  return `${day === state.today ? 'today' : fmtDate(day).replace(/ \d{4}$/, '')} ${stamp.slice(11, 16)}`;
}

/** Tells you whether the dividend data is current, and what is wrong if it is not. */
function renderFreshness() {
  if (READ_ONLY) {
    $('#freshness').innerHTML = `<div class="fresh-row"><span class="fresh-summary"><span class="dot-status ok"></span>View-only snapshot · saved ${when(state.snapshot_at || state.today)}</span></div>`;
    return;
  }
  const f = state.freshness;
  const problems = [
    ...f.failed.map((c) => `<li><button class="btn link plain" data-action="open-company" data-id="${c.id}">${esc(c.name)}</button>:
      last check failed (${esc(c.error)}). Showing data from ${when(c.last_fetched)}.</li>`),
    ...f.stale.map((c) => `<li><button class="btn link plain" data-action="open-company" data-id="${c.id}">${esc(c.name)}</button>:
      not checked since ${when(c.last_fetched)}.</li>`),
  ];
  let summary;
  if (!f.linked) summary = '<span class="dot-status off"></span>No companies linked to a data source yet';
  else if (problems.length) summary = `<span class="dot-status warn"></span><strong>${problems.length} of ${f.linked} companies may be out of date</strong>`;
  else summary = `<span class="dot-status ok"></span>All ${f.linked} companies up to date · checked ${when(f.oldest)}`;
  const unlinked = f.unlinked.length
    ? `<p class="hint">Not linked to a data source, so never checked: ${f.unlinked.map((c) => esc(c.name)).join(', ')}.</p>` : '';
  $('#freshness').innerHTML = `<div class="fresh-row"><span class="fresh-summary">${summary}</span>
      ${f.linked ? '<button class="btn small" data-action="check-now">Check now</button>' : ''}</div>
    ${problems.length ? `<ul class="fresh-list">${problems.join('')}</ul>` : ''}${unlinked}`;
}

function renderBell() {
  const badge = $('#bellCount');
  badge.hidden = !state.unread;
  badge.textContent = state.unread > 99 ? '99+' : state.unread;
  document.querySelector('.bell').setAttribute('aria-label',
    state.unread ? `Notifications, ${state.unread} unread` : 'Notifications');
}

function renderNotifications() {
  $('#notifClear').hidden = !state.notifications.length;
  $('#notifList').innerHTML = state.notifications.length ? state.notifications.map((n) => `
    <button type="button" class="notif ${n.read ? '' : 'unread'}" data-action="open-notification" data-id="${n.company_id ?? ''}">
      <span class="notif-title">${esc(n.title)}${n.read ? '' : ' <span class="badge soon">New</span>'}</span>
      <span class="notif-body">${esc(n.body)}</span>
      <span class="sub">${fmtDate(n.created_at.slice(0, 10))} · ${esc(n.created_at.slice(11, 16))}</span>
    </button>`).join('')
    : '<p class="empty">No announcements yet. When one of your companies declares a dividend, it shows up here.</p>';
}

// Header panels (notifications, settings) drop down under their button, like a menu.
const HEADER_PANELS = [
  ['#notifDialog', '.bell'],
  ['#settingsDialog', '[data-action="open-settings"]'],
  ['#addDialog', '[data-action="open-add"]'],
];

function placePanels() {
  for (const [panel, button] of HEADER_PANELS) {
    const dlg = $(panel);
    if (!dlg.open) continue;
    const anchor = $(button).getBoundingClientRect();
    const top = Math.round(anchor.bottom + 8);
    dlg.style.top = `${top}px`;
    dlg.style.right = `${Math.max(8, Math.round(window.innerWidth - anchor.right))}px`;
    dlg.style.maxHeight = `${Math.max(240, window.innerHeight - top - 16)}px`;
  }
}
window.addEventListener('resize', placePanels);

async function openNotifications() {
  renderNotifications();   // drawn first, so new items still look new while you read them
  const dlg = $('#notifDialog');
  dlg.showModal();
  placePanels();
  if (state.unread && !READ_ONLY) {
    try {
      await api('POST', '/api/notifications/read');
      state.unread = 0;
      renderBell();
    } catch (err) { toast(err.message); }
  }
}

function render() {
  const page = currentPage();
  document.body.dataset.page = page;
  for (const a of document.querySelectorAll('.page-nav a')) {
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  renderAlerts();
  renderBell();
  renderFreshness();
  renderMarketSwitch();
  renderSummary();
  renderUpcomingHome();
  $('#markets').innerHTML = marketSection(activeMarket);
  $('#historyHome').innerHTML = historyHtml(activeMarket);
  $('#yearsHome').innerHTML = yearsHtml(state.markets[activeMarket], state.markets[activeMarket].currency);
  $('#splitHome').innerHTML = splitHtml(activeMarket);
  $('#overviewPage').innerHTML = overviewHtml(activeMarket);
  renderInterest();
  const yearBars = $('#yearsHome .years');
  if (yearBars) yearBars.scrollLeft = yearBars.scrollWidth;   // when years overflow, start at the newest
  if (openCompanyId != null) renderDetail();
  if (datePop && !dateInput(datePop.key)) closeDatePicker();
}

function eventPhrase(ev) {
  if (ev.stage === 'ex') return `goes ex-dividend ${inDays(ev.days)}`;
  return ev.pay_estimated ? 'should pay its dividend by then' : `pays its dividend ${inDays(ev.days)}`;
}

function renderAlerts() {
  const box = $('#alerts');
  box.hidden = state.alerts.length === 0;
  if (!state.alerts.length) { box.innerHTML = ''; return; }
  // A calendar tile for the day, what happens, and the money expected on the right.
  const line = (ev) => {
    const soon = ev.days === 0 || ev.days === 1;
    const phrase = soon ? eventPhrase(ev).replace(/ (today|tomorrow)$/, '') : eventPhrase(ev);   // the pill says which day
    return `<div class="alert-date" aria-hidden="true"><span>${MONTHS[Number(ev.event_date.slice(5, 7)) - 1]}</span><b>${Number(ev.event_date.slice(8, 10))}</b></div>
      <div class="alert-main"><div><strong>${esc(ev.name)}</strong> <span>${phrase}</span>
          ${soon ? `<span class="alert-soon">${ev.days === 0 ? 'Today' : 'Tomorrow'}</span>` : ''}</div>
        <div class="muted">${fmtDate(ev.event_date)}${ev.amount ? ` · ${perShare(ev.amount, ev.currency)} per share` : ''}</div></div>
      <div class="alert-amt">${ev.amount ? `<span class="muted">Expected</span><b class="num">${money(ev.total, ev.currency)}</b>` : '<span class="muted">Amount to be announced</span>'}</div>`;
  };
  // One box for all updates: a single line on its own, a bulleted list when there are several.
  const many = state.alerts.length > 1;
  box.innerHTML = `
    <div class="alert-box card">
      <h2 class="alert-title">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>
        </svg>
        ${many ? 'Updates' : 'Update'}
      </h2>
      ${many
        ? `<ul class="alert-list">${state.alerts.map((ev) => `<li><div class="alert">${line(ev)}</div></li>`).join('')}</ul>`
        : `<div class="alert">${line(state.alerts[0])}</div>`}
    </div>`;
}

/** The home screen leads with what is coming next, split by market. */
function renderUpcomingHome() {
  const folded = upcomingView === 'none';
  const partial = upcomingView === 'partial';
  let estimatesShown = false;
  const blocks = MARKETS.filter(([m]) => m === activeMarket).map(([market, title]) => {
    const mk = state.markets[market];
    const companies = state.companies.filter((c) => c.market === market);
    if (!companies.length) return '';
    const upcoming = state.upcoming.filter((e) => e.market === market);
    const confirmed = upcoming.filter((e) => !e.estimated);
    const waiting = upcoming.filter((e) => e.needs_confirmation).length;
    // Folded away, the one-line summary stays, plus a nudge if something needs confirming.
    const summary = [
      confirmed.length ? `${confirmed.length} confirmed · ${money(mk.upcoming, mk.currency)}` : 'Nothing confirmed yet',
      folded && waiting ? `<strong>${waiting} waiting for your confirmation</strong>` : '',
    ].filter(Boolean).join(' · ');
    let body = '';
    if (!folded) {
      const dates = timelineDates(upcoming);
      const hiddenDates = partial ? Math.max(0, dates.length - PARTIAL_DATES) : 0;
      const lastShown = dates[Math.min(dates.length, partial ? PARTIAL_DATES : dates.length) - 1];
      estimatesShown = estimatesShown || timelineEntries(upcoming).some((e) => e.ev.estimated && e.date <= lastShown);
      body = confirmHtml(upcoming, mk.currency)
        + upcomingHtml(upcoming, mk.currency, partial ? PARTIAL_DATES : Infinity)
        + (hiddenDates ? `<button class="tl-more" data-action="set-upcoming-view" data-view="all">Show ${hiddenDates} more ${hiddenDates === 1 ? 'date' : 'dates'}</button>` : '');
    }
    return `<div class="up-block">
      <div class="up-head"><h3>${title.replace(' companies', '')} <span class="badge ${market === 'IN' ? 'in' : ''}">${mk.currency}</span></h3>
        <span class="muted">${summary}</span></div>${body}</div>`;
  }).join('');
  const views = [['none', 'Collapsed', 'Header only'], ['partial', 'Next 7', 'The next 7 dates in the list'], ['all', 'Expanded', 'Everything, including estimates']];
  const toggle = `<div class="view-switch" role="group" aria-label="How much of the list to show">${views.map(([id, label, tip]) =>
    `<button type="button" data-action="set-upcoming-view" data-view="${id}" aria-pressed="${id === upcomingView}" title="${tip}">${label}</button>`).join('')}</div>`;
  $('#upcomingHome').innerHTML = `<div class="card-head up-title"><h2>Upcoming dividends</h2>${toggle}</div>${blocks
    || '<p class="empty">Add a company to see its upcoming dividends here.</p>'}
    ${estimatesShown ? '<p class="hint pad">"Estimated" rows repeat last year\'s dividend and are not confirmed.</p>' : ''}`;
}

/** One block per market: Indian totals in INR, international totals in SEK. */
function marketSection(market) {
  const mk = state.markets[market];
  const base = mk.currency;
  const companies = state.companies.filter((c) => c.market === market);
  // Only show a converted column when some company pays in another currency.
  const mixed = companies.some((c) => c.currency !== base);
  if (!companies.length) {
    return `<section class="market">
      <div class="card empty-art">${market === 'IN' ? ART_BUILDINGS : ART_GLOBE}<p class="empty solo">No ${market === 'IN' ? 'Indian' : 'international'} companies yet. Use "+ Add company" to add one.</p></div></section>`;
  }
  return `<section class="market">
    <div class="card"><div class="card-head history-head">${asHead(market === 'IN' ? ART_BUILDINGS : ART_GLOBE)}<h2>Your companies</h2>
      <span class="muted">${companies.length} ${companies.length === 1 ? 'company' : 'companies'}</span></div>
      ${holdingsHtml(companies, mk, base, mixed)}</div>
  </section>`;
}

/** The overview cards at the top of the page, for the selected market. */
function renderSummary() {
  const mk = state.markets[activeMarket];
  const companies = state.companies.filter((c) => c.market === activeMarket);
  const upcoming = state.upcoming.filter((e) => e.market === activeMarket);
  $('#summary').hidden = !companies.length;
  $('#summary').innerHTML = companies.length ? statsHtml(mk, mk.currency, companies, upcoming) : '';
}

// Small pixel drawings for the summary boxes: one letter per pixel, '.' is empty.
const PIXEL_COLOURS = { o: 'currentColor', g: '#f2b632', h: '#ffe08a', s: '#c98a1a', b: '#a9652a', d: '#7a4317', a: 'var(--accent)', l: '#3faf6c', p: '#f29bb0', q: '#d9728c', m: '#9aa3ad', n: '#6b7480', w: '#4a90d9' };
function pixelArt(rows, cls = 'pix') {
  const rects = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      let end = x + 1;
      while (end < row.length && row[end] === row[x]) end += 1;
      if (row[x] !== '.') rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${PIXEL_COLOURS[row[x]]}"/>`);
      x = end;
    }
  });
  return `<svg class="${cls}" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges" aria-hidden="true">${rects.join('')}</svg>`;
}
const ART_CHEST = pixelArt([
  '................',
  '......oooo......',
  '....ooghhgoo....',
  '...oghggggsgo...',
  '..oooooooooooo..',
  '.obbbbbbbbbbbbo.',
  '.obddddddddddbo.',
  '.ooooossssooooo.',
  '.obbboshhsobbbo.',
  '.obbbossssobbbo.',
  '.obbbboooobbbbo.',
  '.obddddddddddbo.',
  '.obbbbbbbbbbbbo.',
  '.oooooooooooooo.',
  '................',
  '................',
]);
const ART_CALENDAR = pixelArt([
  '................',
  '...oo......oo...',
  '.oooooooooooooo.',
  '.oaaaaaaaaaaaao.',
  '.oaaaaaaaaaaaao.',
  '.oooooooooooooo.',
  '.o............o.',
  '.o.o..o..o..o.o.',
  '.o............o.',
  '.o.o..o....oooo.',
  '.o........oghhgo',
  '.o.o..o...oggggo',
  '.o........oggsgo',
  '.oooooooooogssgo',
  '...........oooo.',
  '................',
]);

const ART_HOURGLASS = pixelArt([
  '................',
  '..oooooooooooo..',
  '..oddddddddddo..',
  '..oooooooooooo..',
  '...o........o...',
  '...oggggggggo...',
  '....oggggggo....',
  '.....oggggo.....',
  '......oggo......',
  '.....o.gg.o.....',
  '....o..gg..o....',
  '...o..gggg..o...',
  '...oggggggggo...',
  '..oooooooooooo..',
  '..oddddddddddo..',
  '..oooooooooooo..',
]);
const ART_BUILDINGS = pixelArt([
  '................',
  '..oooooooo......',
  '..o......o......',
  '..ogg..ggo......',
  '..ogg..ggo......',
  '..o......o......',
  '..ogg..ggoooooo.',
  '..ogg..ggo....o.',
  '..o......o.aa.o.',
  '..ogg..ggo.aa.o.',
  '..ogg..ggo....o.',
  '..o......o.aa.o.',
  '..o..dd..o.aa.o.',
  '..o..dd..o....o.',
  '..ooooooooooooo.',
  '................',
]);
const ART_MONEYBAG = pixelArt([
  '................',
  '.....oooooo.....',
  '.....obbbbo.....',
  '......obbo......',
  '.....oooooo.....',
  '....obbbbbbo....',
  '...obbbbbbbbo...',
  '..obbbggggbbbo..',
  '..obbghhggsbbo..',
  '..obbghggssbbo..',
  '..obbbggssbbbo..',
  '..obbbbbbbbbbo..',
  '...obddddddbo...',
  '....oooooooo....',
  '................',
  '................',
]);
const ART_SPROUT = pixelArt([
  '................',
  '..........ooo...',
  '.........olllo..',
  '..ooo...ollllo..',
  '.olllo..olllo...',
  '.ollllo.ollo....',
  '..olllloolo.....',
  '...oooollo......',
  '......olo.......',
  '......olo.......',
  '...ooooooooo....',
  '...obbbbbbbo....',
  '....obbbbbo.....',
  '....obdddbo.....',
  '....ooooooo.....',
  '................',
]);
const HEAD = 'pix head-pix';
const ART_PIGGY = pixelArt([
  '................',
  '................',
  '..........oo....',
  '....ooooooopo...',
  '...oppppddpppo..',
  '..oppppppppppoo.',
  '.oopppppppopppo.',
  '.o.opppppppppqqo',
  '...opppppppppqqo',
  '...oppppppppppo.',
  '....oqqqqqqqqo..',
  '....oqqoooqqo...',
  '....oqqo.oqqo...',
  '....oooo.oooo...',
  '................',
  '................',
], HEAD);
const ART_BANK = pixelArt([
  '................',
  '.......oo.......',
  '.....oobboo.....',
  '...oobbbbbboo...',
  '.oobbbbbbbbbboo.',
  '.oooooooooooooo.',
  '.gs..gs..gs..gs.',
  '.gs..gs..gs..gs.',
  '.gs..gs..gs..gs.',
  '.gs..gs..gs..gs.',
  '.gs..gs..gs..gs.',
  '.oooooooooooooo.',
  'oddddddddddddddo',
  'oooooooooooooooo',
  '................',
  '................',
], HEAD);
const ART_BOND = pixelArt([
  '................',
  '.oooooooooooooo.',
  '.o............o.',
  '.o.oooooooo...o.',
  '.o............o.',
  '.o.oooooo.....o.',
  '.o............o.',
  '.o.oooo..gggg.o.',
  '.o......ghhggso.',
  '.o.ooo..ggggsso.',
  '.o.......gggg.o.',
  '.o.......a..a.o.',
  '.o.......a..a.o.',
  '.oooooooooooooo.',
  '................',
  '................',
], HEAD);
const ART_SAFE = pixelArt([
  '................',
  '.oooooooooooooo.',
  '.ommmmmmmmmmmmo.',
  '.ommmmmmmmmmmmo.',
  '.ommmmoooommmmo.',
  '.ommmogggsommmo.',
  '.ommoghggssommo.',
  '.ommogggsssommo.',
  '.ommmogsssommmo.',
  '.ommmmoooommmmo.',
  '.ommmmmmmmmmmmo.',
  '.onnnnnnnnnnnno.',
  '.oooooooooooooo.',
  '..oo........oo..',
  '................',
  '................',
], HEAD);
const ART_GLOBE = pixelArt([
  '................',
  '.....oooooo.....',
  '...oowwllwwoo...',
  '..owwllllwwwwo..',
  '..owlllllwwlwo..',
  '.owwllllwwwllwo.',
  '.owwwllwwwwlllo.',
  '.owwwwlwwwwwllo.',
  '.owwwwllwwwwwlo.',
  '.owwwwlllwwwwwo.',
  '..owwwlllwwwwo..',
  '..owwwwllwwwwo..',
  '...oowwlwwwoo...',
  '.....oooooo.....',
  '................',
  '................',
]);
const asHead = (art) => art.replace('class="pix"', 'class="pix head-pix"');
// Bonds get a certificate, deposits a safe, anything else a bank.
const accountArt = (name) => (/bond|debenture|ncd/i.test(name) ? ART_BOND
  : /\bfd\b|\brd\b|deposit/i.test(name) ? ART_SAFE : ART_BANK);
const ART_COIN = pixelArt([
  '....oooo....',
  '..oohhhgoo..',
  '.ohhggggggo.',
  '.ohggssgggo.',
  'ohgggssggggo',
  'ohgggssgggso',
  'oggggssgggso',
  'oggggssggsso',
  '.ogggssggso.',
  '.oggggggsso.',
  '..oossssoo..',
  '....oooo....',
]);
// The title: the coin, then the name in the theme's own lettering.
function drawTitle() {
  const h1 = document.querySelector('.top h1');
  const name = h1.getAttribute('aria-label') || h1.textContent.trim();
  h1.setAttribute('aria-label', name);
  h1.innerHTML = ART_COIN + esc(name);
}
drawTitle();
// Clicking the coin in the title spins it round like a tossed coin.
document.querySelector('.top h1').addEventListener('click', (e) => {
  const coin = e.target.closest('.pix');
  if (!coin) return;
  coin.classList.remove('spin');
  coin.getBoundingClientRect();   // lets the spin start again if it is clicked mid-spin
  coin.classList.add('spin');
});
document.querySelector('.top h1').addEventListener('animationend', (e) => e.target.classList.remove('spin'));
// The page links stick just under the header, whatever its height in this theme.
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--top-h', `${entry.target.offsetHeight}px`);
}).observe(document.querySelector('.top'));
// The row of page links is tinted part-way between the header's colour and the page's.
function syncHeaderColour() {
  document.documentElement.style.setProperty('--top-bg', getComputedStyle(document.querySelector('.top')).backgroundColor);
}
syncHeaderColour();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncHeaderColour);
new MutationObserver(() => { drawTitle(); syncHeaderColour(); redrawSplit(); })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(max-width: 760px)').addEventListener('change', drawTitle);

function statsHtml(mk, base, companies, upcoming) {
  const fxNote = mk.missing_fx.length
    ? `Excludes ${esc(mk.missing_fx.join(', '))} (no exchange rate)`
    : (mk.fx_date ? `Converted to ${base} at rates from ${fmtDate(mk.fx_date)}` : `In ${base}`);
  const declared = upcoming.filter((e) => !e.estimated).length;
  return `<div class="stats joined card has-art">
    <div class="stat art"><div><div class="label">Total dividends earned</div>
      <div class="value">${money(mk.earned, base)}</div><div class="sub">${fxNote}</div></div>${ART_CHEST}</div>
    <div class="stat art"><div><div class="label">Earned in the last 12 months</div>
      <div class="value">${money(mk.last_12m, base)}</div></div>${ART_CALENDAR}</div>
    <div class="stat art"><div><div class="label">Upcoming (declared)</div>
      <div class="value">${money(mk.upcoming, base)}</div>
      <div class="sub">${declared} declared${mk.estimated ? ` · plus about ${money(mk.estimated, base)} estimated` : ''}</div></div>${ART_HOURGLASS}</div>
    <div class="stat art"><div><div class="label">Companies tracked</div>
      <div class="value">${companies.length}</div></div>${ART_BUILDINGS}</div></div>`;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function daysUntil(iso) {
  return Math.round((Date.parse(iso) - Date.parse(state.today)) / 86400000);
}

/**
 * Each dividend becomes up to two timeline entries: its ex-date (a reminder to
 * hold the shares, no money) and its payment (the money, counted in that month).
 */
function timelineEntries(upcoming) {
  const entries = [];
  for (const ev of upcoming) {
    if (ev.needs_confirmation) continue;   // shown in their own list above the timeline
    // No payment date from the source: the app estimates one from how long this
    // company has usually taken to pay after its ex-date.
    const payDate = ev.stage === 'pay' ? ev.event_date : (ev.pay_date || ev.pay_expected || addDays(ev.ex_date, 30));
    const payAssumed = ev.stage === 'pay' ? Boolean(ev.pay_estimated) : !ev.pay_date;
    if (ev.stage === 'ex') entries.push({ ev, kind: 'ex', date: ev.ex_date, payDate, payAssumed });
    entries.push({ ev, kind: 'pay', date: payDate, payDate, payAssumed });
  }
  return entries.sort((x, y) => x.date.localeCompare(y.date) || (x.kind === y.kind ? 0 : x.kind === 'ex' ? -1 : 1)
    || x.ev.name.localeCompare(y.ev.name));
}

/** Monthly timeline: what happens each month, with the money that arrives in it. */
/** "4 Feb" from "2027-02-04". */
const dayMonth = (iso) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** Dividends whose expected payment date has passed: ask whether the money arrived. */
function confirmHtml(upcoming, base) {
  const waiting = upcoming.filter((ev) => ev.needs_confirmation);
  if (!waiting.length) return '';
  return `<div class="tl-month confirm"><span>Waiting for your confirmation</span>
      <span>${READ_ONLY ? 'Expected date has passed' : 'Expected date has passed. Has the money arrived?'}</span></div>
    ${waiting.map((ev) => `<div class="tl-row" data-action="open-company" data-id="${ev.company_id}">
      <div class="tl-date pay due"><b>${dayMonth(ev.event_date)}</b><span>Was due</span></div>
      <div class="tl-main"><div class="co">${esc(ev.name)}</div>
        <span class="sub">${perShare(ev.amount, ev.currency)} × ${qty(ev.shares)} shares · ex-date ${fmtDate(ev.ex_date)} · expected by ${fmtDate(ev.event_date)}</span></div>
      ${READ_ONLY ? '' : `<button class="btn small primary" data-action="mark-received" data-id="${ev.dividend_id}">Mark received</button>
      <button class="btn small" data-action="dismiss-dividend" data-id="${ev.dividend_id}" title="You did not receive this dividend">Not mine</button>`}
      <div class="tl-amt"><strong>${money(ev.currency === base ? ev.total : ev.total_display, base)}</strong>${ev.currency === base ? '' : `<span class="sub">${money(ev.total, ev.currency)}</span>`}</div>
    </div>`).join('')}`;
}

/** Distinct dates in the timeline, in order. */
function timelineDates(upcoming) {
  return [...new Set(timelineEntries(upcoming).map((e) => e.date))];
}

/** maxDates limits the rows to the first N dates; month totals still cover the whole month. */
function upcomingHtml(upcoming, base, maxDates = Infinity) {
  if (!upcoming.length) return '<p class="empty">No upcoming dividends yet.</p>';
  const months = new Map();
  for (const entry of timelineEntries(upcoming)) {
    const key = entry.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(entry);
  }
  const allowed = new Set(timelineDates(upcoming).slice(0, maxDates));
  return [...months].map(([key, all]) => {
    const list = all.filter((e) => allowed.has(e.date));
    if (!list.length) return '';
    const [y, m] = key.split('-').map(Number);
    const payments = all.filter((e) => e.kind === 'pay');
    const confirmed = payments.filter((e) => !e.ev.estimated).length;
    const counts = [confirmed && `${confirmed} confirmed`, payments.length - confirmed && `${payments.length - confirmed} estimated`]
      .filter(Boolean).join(', ');
    const total = payments.reduce((t, e) => t + (e.ev.total_display || 0), 0);
    const summary = payments.length ? `${money(total, base)} arriving · ${counts}` : 'No payments this month';
    return `<div class="tl-month"><span>${MONTH_NAMES[m - 1]} ${y}</span><span>${summary}</span></div>
      ${list.map(({ ev, kind, date, payDate, payAssumed }) => {
        const days = daysUntil(date);
        const badge = ev.estimated
          ? '<span class="badge dash">Estimated</span>'
          : `<span class="badge ${days <= state.settings.alert_days ? 'soon' : 'ok'}">Confirmed · ${inDays(days)}</span>`;
        const perShareText = ev.amount ? `${perShare(ev.amount, ev.currency)} × ${qty(ev.shares)} shares` : `Amount not announced yet · ${qty(ev.shares)} shares`;
        const payText = `${payAssumed ? 'by about ' : 'on '}${fmtDate(payDate)}`;
        if (kind === 'ex') {
          return `<div class="tl-row" data-action="open-company" data-id="${ev.company_id}">
            <div class="tl-date ex"><b>${dayMonth(date)}</b><span>Ex-date</span></div>
            <div class="tl-main"><div class="co">${esc(ev.name)}</div>
              <span class="sub">Own the shares before this day to receive ${ev.amount ? money(ev.total, ev.currency) : 'the dividend'} ${payText}</span></div>
            ${badge}<div class="tl-amt"></div></div>`;
        }
        const amount = !ev.amount ? '<strong>To be announced</strong>' : ev.currency === base
          ? `<strong>${money(ev.total, base)}</strong>`
          : `<strong>${money(ev.total_display, base)}</strong><span class="sub">${money(ev.total, ev.currency)}</span>`;
        return `<div class="tl-row" data-action="open-company" data-id="${ev.company_id}">
          <div class="tl-date pay"><b>${dayMonth(date)}</b><span>${payAssumed ? 'Expected' : 'Payment'}</span></div>
          <div class="tl-main"><div class="co">${esc(ev.name)}</div>
            <span class="sub">${perShareText} · ex-date ${fmtDate(ev.ex_date)}</span></div>
          ${badge}${!READ_ONLY && ev.stage === 'pay' && !ev.estimated && ev.dividend_id
            ? `<button class="btn small" data-action="mark-received" data-id="${ev.dividend_id}" title="The money has arrived">Mark received</button>` : ''}
          <div class="tl-amt">${amount}</div></div>`;
      }).join('')}`;
  }).join('');
}

function nextCell(c) {
  if (!c.next) return '<span class="muted">—</span>';
  const label = c.next.stage === 'pay' ? 'Payment' : 'Ex-date';
  return `${label} ${fmtDate(c.next.event_date)}${c.next.estimated ? ' <span class="badge est">Estimated</span>' : ''}`;
}

function holdingsHtml(companies, mk, base, mixed) {
  return `<div class="scroll"><table class="m-nofoot">
    <thead><tr><th>Company</th><th class="num">Shares</th><th class="num m-hide">Dividends earned</th>
      ${mixed ? `<th class="num m-hide">In ${base}</th>` : ''}<th>Next dividend</th></tr></thead>
    <tbody>${companies.map((c) => `
      <tr class="click" data-action="open-company" data-id="${c.id}">
        <td>${esc(c.name)} ${symTag(c)}</td>
        <td class="num">${READ_ONLY ? qty(c.shares) : `<input class="shares-input" type="number" min="0" step="any" value="${c.shares}"
          data-shares-for="${c.id}" aria-label="Shares of ${esc(c.name)}">`}</td>
        <td class="num m-hide">${money(c.earned, c.currency)}</td>
        ${mixed ? `<td class="num m-hide">${money(c.earned_display, base)}</td>` : ''}
        <td>${nextCell(c)}</td>
      </tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="${mixed ? 3 : 2}">Total earned</td><td class="num">${money(mk.earned, base)}</td><td></td></tr></tfoot>
  </table></div>`;
}

/** The permanent record: every dividend received in this market, newest first. */
function historyHtml(market) {
  const base = state.markets[market].currency;
  const rows = [];
  for (const c of state.companies.filter((x) => x.market === market)) {
    for (const d of c.dividends) if (d.status === 'received') rows.push({ c, d, paid: d.pay_date || d.ex_date });
  }
  const anyCompany = state.companies.some((x) => x.market === market);
  if (!rows.length && !anyCompany) return '';
  const addPast = '<button class="btn small" data-action="add-past-dividend"><span aria-hidden="true">+ </span>Add past dividend</button>';
  if (!rows.length) {
    return `<div class="card"><div class="card-head history-head"><h2>Received dividends</h2><span class="muted">None yet</span>
      ${READ_ONLY ? '' : `<span class="row">${addPast}</span>`}</div>
      <p class="hint pad">${READ_ONLY ? 'Nothing recorded as received yet.' : 'Nothing recorded as received yet. Use "Add past dividend" for money that has already reached your account.'}</p></div>`;
  }
  rows.sort((a, b) => b.paid.localeCompare(a.paid) || a.c.name.localeCompare(b.c.name));
  const mixed = rows.some(({ c }) => c.currency !== base);
  const total = rows.reduce((t, { d }) => t + (d.total_display || 0), 0);
  const head = `<div class="card-head history-head"><h2>Received dividends</h2>
      <span class="muted">${rows.length} ${rows.length === 1 ? 'dividend' : 'dividends'} · ${money(total, base)}</span>
      <span class="row">${READ_ONLY ? '' : `${addPast}<a class="btn small with-icon" href="/received.csv" download><svg class="btn-icon" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13h10"/></svg>Download CSV</a>`}
        <button class="btn small with-icon" data-action="toggle-history" aria-expanded="${!historyHidden}">${showHide(historyHidden)}</button></span></div>`;
  if (historyHidden) return `<div class="card">${head}</div>`;
  const listHtml = (list) => `<div class="scroll"><table class="m-nofoot">
      <thead><tr><th>Received</th><th>Company</th><th class="num m-hide">Shares</th><th class="num m-hide">Before tax</th>
        <th class="num">Amount<span class="m-hide"> received</span></th>${mixed ? `<th class="num m-hide">In ${base}</th>` : ''}<th class="m-hide">Recorded</th>${READ_ONLY ? '' : '<th></th>'}</tr></thead>
      <tbody>${list.map(({ c, d, paid }) => `<tr class="click" data-action="open-company" data-id="${c.id}">
        <td class="nowrap">${fmtDate(paid)}</td><td>${esc(c.name)}</td><td class="num m-hide">${qty(d.shares)}</td>
        <td class="num m-hide">${d.shares == null ? '—' : money(d.gross, c.currency)}</td>
        <td class="num">${receivedParts(d, c).amount}</td>
        ${mixed ? `<td class="num m-hide">${money(d.total_display, base)}</td>` : ''}
        <td class="nowrap muted m-hide">${d.received_at ? `${fmtDate(d.received_at.slice(0, 10))} ${esc(d.received_at.slice(11, 16))}` : 'pending'}</td>
        ${READ_ONLY ? '' : `<td class="num"><button class="btn small" data-action="mark-received" data-id="${d.id}">Edit</button></td>`}</tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="${mixed ? 5 : 4}">Total received</td><td class="num">${money(list.reduce((t, { d }) => t + (d.total_display || 0), 0), base)}</td><td colspan="${READ_ONLY ? 1 : 2}"></td></tr></tfoot>
    </table></div>`;
  // Companies down, months across (newest first); clicking a figure lists the dividends behind it underneath.
  const sumOf = (list) => list.reduce((t, { d }) => t + (d.total_display || 0), 0);
  const byCompany = new Map();
  for (const r of rows) { if (!byCompany.has(r.c.id)) byCompany.set(r.c.id, { c: r.c, list: [] }); byCompany.get(r.c.id).list.push(r); }
  const lines = [...byCompany.values()].sort((x, y) => sumOf(y.list) - sumOf(x.list));
  const cols = [...new Set(rows.map((r) => r.paid.slice(0, 7)))].sort().reverse();   // newest month first
  const manyYears = new Set(cols.map((k) => k.slice(0, 4))).size > 1;
  const colLabel = (k) => `${MONTHS[Number(k.slice(5)) - 1]}${manyYears ? ` ${k.slice(2, 4)}` : ''}`;
  const colFull = (k) => `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`;
  const whole = (v) => Math.round(v).toLocaleString(base === 'INR' ? 'en-IN' : 'en-US');
  const inCell = (list, k) => list.filter((r) => r.paid.startsWith(k));
  const peak = Math.max(...lines.flatMap((l) => cols.map((k) => sumOf(inCell(l.list, k)))), 0) || 1;
  const sel = historyCell;
  const isSel = (company, month) => !!sel && sel.company === company && sel.month === month;
  const pick = (company, month, text, aria) => `<button type="button" class="cell-btn" data-action="open-history-cell"
      data-company="${company ?? ''}" data-month="${month ?? ''}" aria-pressed="${isSel(company, month)}" aria-label="${esc(aria)}">${text}</button>`;
  const grid = `<div class="table-wrap entry-grid-wrap"><table class="entry-grid">
      <thead><tr><th>Company</th>${cols.map((k) => `<th class="num" title="${colFull(k)}">${colLabel(k)}</th>`).join('')}<th class="num">Total</th></tr></thead>
      <tbody>${lines.map((l) => `<tr><th scope="row">${pick(l.c.id, null, esc(l.c.name), `All dividends of ${l.c.name}`)}</th>${cols.map((k) => {
        const list = inCell(l.list, k);
        if (!list.length) return '<td class="num none">·</td>';
        const v = sumOf(list);
        return `<td class="num on${isSel(l.c.id, k) ? ' picked' : ''}" style="--share:${(0.25 + 0.75 * v / peak).toFixed(2)}" title="${money(v, base)}${list.length > 1 ? ` · ${list.length} dividends` : ''}">${pick(l.c.id, k, whole(v), `${l.c.name}, ${colFull(k)}, ${money(v, base)}`)}</td>`;
      }).join('')}<td class="num total">${money(sumOf(l.list), base)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">${pick(null, null, 'Total received', 'All dividends')}</th>${cols.map((k) => {
        const v = sumOf(inCell(rows, k));
        return `<td class="num${isSel(null, k) ? ' picked' : ''}" title="${money(v, base)}">${pick(null, k, whole(v), `All dividends in ${colFull(k)}`)}</td>`;
      }).join('')}<td class="num total">${money(total, base)}</td></tr></tfoot>
    </table></div>`;
  let opened = '';
  if (sel) {
    const list = rows.filter((r) => (sel.company === null || r.c.id === sel.company) && (sel.month === null || r.paid.startsWith(sel.month)));
    if (list.length) {
      const what = [sel.company === null ? null : byCompany.get(sel.company)?.c.name, sel.month === null ? null : colFull(sel.month)].filter(Boolean).join(' · ') || 'All dividends';
      opened = `<div class="cell-entries"><div class="cell-entries-head"><b>${esc(what)}</b>
          <span class="muted">${list.length} ${list.length === 1 ? 'dividend' : 'dividends'}</span>
          <button class="btn small" data-action="close-history-cell">Close</button></div>${listHtml(list)}</div>`;
    }
  }
  return `<div class="card">${head}${grid}${opened || `<p class="hint pad">Figures in the months are in ${base}, rounded to whole numbers. ${READ_ONLY ? 'Click any figure, company or total to see its dividends.' : 'Click any figure, company or total to see its dividends, and to edit them.'}</p>`}</div>`;
}

// ---------------------------------------------------------------- overview and interest

const ALL_KINDS = [['dividends', 'Dividends', '#dividends'], ['interest', 'Interest', '#interest']];
// Interest is only earned in India, so the International side shows dividends alone.
const INTEREST_MARKET = 'IN';
const kindsFor = (market) => ALL_KINDS.filter(([k]) => k !== 'interest' || market === INTEREST_MARKET);

/** Per kind of income in one market: total, last 12 months and a {year: total} map. */
function incomeByKind(market) {
  const mk = state.markets[market];
  const years = (list) => Object.fromEntries(list.map((y) => [y.year, y.total]));
  return {
    dividends: { total: mk.earned, last_12m: mk.last_12m, years: years(mk.by_year) },
    interest: { total: mk.income.interest.total, last_12m: mk.income.interest.last_12m, years: years(mk.income.interest.by_year) },
  };
}

function overviewHtml(market) {
  const mk = state.markets[market];
  const base = mk.currency;
  const kinds = incomeByKind(market);
  const KINDS = kindsFor(market);
  const sum = (f) => KINDS.reduce((t, [k]) => t + f(kinds[k]), 0);
  const total = sum((k) => k.total);
  const thisYear = Number(state.today.slice(0, 4));
  if (total < 0.005) {
    return `<div class="card"><div class="card-head"><h2>Passive income</h2></div>
      <p class="hint pad">Nothing received in ${base} yet. Add companies under <a href="#companies">Companies</a> for dividends${market === INTEREST_MARKET ? ', or accounts under <a href="#interest">Interest</a>' : ''}.</p></div>`;
  }
  // Month by month, one column per instrument: dividends, then each interest account (Bond, FD, …).
  const sources = market === INTEREST_MARKET ? state.income.filter((x) => x.kind === 'interest' && x.market === market && x.payments.length).sort((a, b) => a.id - b.id) : [];
  const cols = [{ label: 'Dividends', href: '#dividends' }, ...sources.map((x) => ({ label: x.name.replace(/\s*interest\s*$/i, '').trim() || x.name, href: '#interest' }))];
  // One colour per column on every page; the Interest page's .k0, .k1… are the same ones.
  const hue = (i) => `var(--series-${Math.min(i, 7) + 1})`;
  const mix = (vals, tot) => `<span class="mix" aria-hidden="true">${vals.map((v, i) => (v > 0.005 ? `<span style="flex-grow:${(v / tot).toFixed(4)};background:${hue(i)}"></span>` : '')).join('')}</span>`;
  const colSums = [kinds.dividends.total, ...sources.map((x) => x.payments.reduce((t, p) => t + p.amount, 0))];
  const max = Math.max(...KINDS.map(([k]) => kinds[k].total), 0) || 1;
  const byType = `<div class="card"><div class="card-head history-head"><h2>By type of income</h2>
      <span class="muted">All years · ${money(total, base)}</span></div>
    <ul class="split-list one-line">${KINDS.map(([k, label, href]) => `<li>
      <a class="split-name" href="${href}">${label}</a>
      <span class="num split-amt">${money(kinds[k].total, base)}</span>
      <span class="muted num split-pct">${(kinds[k].total / total * 100).toFixed(0)}%</span>
      <span class="split-track"><span style="display:block;height:100%;width:${(kinds[k].total / max * 100).toFixed(1)}%">${
        mix(colSums.map((v, i) => ((i === 0) === (k === 'dividends') ? v : 0)), kinds[k].total || 1)}</span></span></li>`).join('')}</ul></div>`;
  // One column a year, its height against the best year, with a block per type.
  const years = new Map();   // year -> amount per column
  const putYear = (y, col, amount) => {
    if (!years.has(y)) years.set(y, cols.map(() => 0));
    years.get(y)[col] += amount;
  };
  for (const [y, v] of Object.entries(kinds.dividends.years)) putYear(Number(y), 0, v);
  sources.forEach((x, i) => { for (const p of x.payments) putYear(Number(p.paid_on.slice(0, 4)), i + 1, p.amount); });
  const add = (vals) => vals.reduce((t, v) => t + v, 0);
  const yearRows = [...years].filter(([, vals]) => add(vals) > 0.005).sort((a, b) => b[0] - a[0]);
  const bestYear = Math.max(...yearRows.map(([, vals]) => add(vals)), 0);
  const short = (v) => {
    if (base === 'INR' && v >= 1e5) return `${(v / 1e5).toFixed(v >= 1e6 ? 0 : 1)}L`;
    if (base !== 'INR' && v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`;
    return String(Math.round(v));
  };
  const tall = 230;   // px, for the best year
  const byYear = `<div class="card"><div class="card-head history-head"><h2>By year</h2>
      <span class="muted">In ${base}</span></div>
    ${cols.length > 1 ? `<ul class="mc-legend yb-key" aria-hidden="true">${cols.map((c, i) => `<li><span class="mc-swatch" style="background:${hue(i)}"></span>${esc(c.label)}</li>`).join('')}</ul>` : ''}
    <div class="yb-stage">${YB_SCENE}<ul class="year-blocks">${yearRows.map(([y, vals]) => `<li>
      <div class="yb-col" aria-hidden="true">${vals.map((v, i) => {
        const h = v / bestYear * tall;
        return v > 0.005 ? `<span style="height:${Math.max(h, 3).toFixed(1)}px;background:${hue(i)}">${h >= 15 ? short(v) : ''}</span>` : '';
      }).join('')}</div>
      <div class="yb-head"><b>${y}</b><span class="num">${money(add(vals), base)}</span></div>
      ${cols.length > 1 ? `<div class="yb-parts">${vals.map((v, i) => (v > 0.005 ? `<div><span class="dot" style="background:${hue(i)}"></span><span class="yb-name">${esc(cols[i].label)}</span><span class="num">${money(v, base)}</span></div>` : '')).join('')}</div>` : ''}</li>`).join('')}</ul></div></div>`;
  const months = new Map();   // 'YYYY-MM' (or 'YYYY-00' when the month is not known) -> amount per column
  const put = (key, col, amount) => {
    if (amount < 0.005) return;
    if (!months.has(key)) months.set(key, cols.map(() => 0));
    months.get(key)[col] += amount;
  };
  for (const y of mk.by_year) {
    y.months.forEach((v, i) => put(`${y.year}-${String(i + 1).padStart(2, '0')}`, 0, v));
    put(`${y.year}-00`, 0, y.undated || 0);
  }
  sources.forEach((x, i) => { for (const p of x.payments) put(p.paid_on.slice(0, 7), i + 1, p.amount); });
  const keys = [...months.keys()].sort((a, b) => b.localeCompare(a));
  const colTotals = cols.map((_, i) => keys.reduce((t, k) => t + months.get(k)[i], 0));
  const cellOf = (v) => (v > 0.005 ? money(v, base) : '<span class="muted">—</span>');
  // The same months as a chart: one bar a month, newest on the left, each instrument a colour in the bar.
  const rowTotal = (k) => months.get(k).reduce((t, v) => t + v, 0);
  const moneySplit = (v, cur) => {
    try {
      const parts = new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', {
        style: 'currency', currency: cur, minimumFractionDigits: 2, maximumFractionDigits: 2,
      }).formatToParts(v);
      let main = '';
      let dec = '';
      let inDec = false;
      for (const p of parts) {
        if (p.type === 'decimal') { inDec = true; dec += p.value; }
        else if (inDec && p.type === 'fraction') dec += p.value;
        else { inDec = false; main += p.value; }
      }
      return dec ? `${esc(main)}<span class="ov-dec">${esc(dec)}</span>` : esc(main);
    } catch { return esc(money(v, cur)); }
  };
  const moneyWhole = (v, cur) => {
    try {
      return esc(new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', {
        style: 'currency', currency: cur, minimumFractionDigits: 0, maximumFractionDigits: 0,
      }).format(v));
    } catch { return esc(money(v, cur)); }
  };
  const companyCount = state.companies.filter((c) => c.market === market).length;
  const yearNums = yearRows.map(([y]) => y);
  const yearSpan = yearNums.length > 1
    ? `${Math.min(...yearNums)}–${Math.max(...yearNums)}`
    : yearNums.length === 1 ? String(yearNums[0]) : '';
  const heroFoot = KINDS.length > 1
    ? `<div class="ov-mix" aria-hidden="true">${KINDS.map(([k], i) => (kinds[k].total > 0.005
      ? `<span style="flex-grow:${(kinds[k].total / total).toFixed(4)};background:${hue(i)}"></span>` : '')).join('')}</div>
      <div class="ov-mix-labels">${KINDS.map(([k, label], i) => `<span><i style="background:${hue(i)}"></i>${esc(label)} <b>${(kinds[k].total / total * 100).toFixed(0)}%</b></span>`).join('')}</div>`
    : `<div class="ov-meta">${[yearSpan, `${companyCount} ${companyCount === 1 ? 'company' : 'companies'}`].filter(Boolean).join(' · ')}</div>`;
  const thisYearTotal = sum((k) => k.years[thisYear] || 0);
  const prevTotal = sum((k) => k.years[thisYear - 1] || 0);
  let yearFoot;
  if (prevTotal > 0.005) {
    const diff = thisYearTotal - prevTotal;
    const pct = Math.round((diff / prevTotal) * 100);
    const up = diff >= 0;
    const sign = up ? '+' : '−';
    const trackPeak = Math.max(thisYearTotal, prevTotal) || 1;
    yearFoot = `<div class="ov-delta-row">
        <span class="ov-delta ${up ? 'up' : 'down'}">${up ? '▲' : '▼'} ${sign}${Math.abs(pct)}%</span>
        <span class="ov-sub">${sign}${moneyWhole(Math.abs(diff), base)} vs ${thisYear - 1}</span>
      </div>
      <div class="ov-track" aria-hidden="true"><span style="width:${(thisYearTotal / trackPeak * 100).toFixed(1)}%"></span></div>`;
  } else {
    yearFoot = `<div class="ov-sub">${thisYearTotal > 0.005 ? 'First tracked year' : `Nothing received in ${thisYear} yet`}</div>`;
  }
  const last12Total = sum((k) => k.last_12m);
  const [curY, curM] = state.today.slice(0, 7).split('-').map(Number);
  const sparkMonths = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(curY, curM - 1 - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const val = months.has(key) ? rowTotal(key) : 0;
    sparkMonths.push({ key, label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, val, cur: i === 0 });
  }
  const sparkPeak = Math.max(...sparkMonths.map((m) => m.val), 0) || 1;
  const sparkHtml = `<div class="ov-spark" aria-hidden="true">${sparkMonths.map((m) => {
    const h = m.val > 0.005 ? Math.max(Math.round((m.val / sparkPeak) * 100), 14) : 10;
    return `<span class="${m.cur ? 'cur' : ''}${m.val <= 0.005 ? ' zero' : ''}" style="height:${h}%" title="${esc(m.label)}: ${esc(money(m.val, base))}"></span>`;
  }).join('')}</div>`;
  const stats = `<section class="ov-kpi" aria-label="Passive income summary">
    <article class="card ov-card ov-hero">
      <div class="ov-top">
        <div class="ov-eyebrow">Total passive income<span class="ov-pill">${base}</span></div>
        <span class="ov-icon" aria-hidden="true">${ART_MONEYBAG}</span>
      </div>
      <div class="ov-val">${moneySplit(total, base)}</div>
      <div class="ov-foot">${heroFoot}</div>
    </article>
    <article class="card ov-card ov-year">
      <div class="ov-top">
        <div class="ov-eyebrow">Received in ${thisYear}</div>
        <span class="ov-icon" aria-hidden="true">${ART_SPROUT}</span>
      </div>
      <div class="ov-val">${moneySplit(thisYearTotal, base)}</div>
      <div class="ov-foot">${yearFoot}</div>
    </article>
    <article class="card ov-card ov-12m">
      <div class="ov-top">
        <div class="ov-eyebrow">Last 12 months</div>
        <span class="ov-icon" aria-hidden="true">${ART_CALENDAR}</span>
      </div>
      <div class="ov-val">${moneySplit(last12Total, base)}</div>
      <div class="ov-foot">
        <div class="ov-pace"><b>${moneyWhole(last12Total / 12, base)}</b> <span class="ov-sub">/ month avg</span></div>
        ${sparkHtml}
      </div>
    </article>
  </section>`;
  const monthName = (k) => (k.endsWith('-00') ? `${k.slice(0, 4)}, month not known` : `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`);
  // The chart runs over every month from the first to the latest, empty ones included, so
  // the bars are evenly spaced in time. Amounts with no known month have no place on it.
  const dated = keys.filter((k) => !k.endsWith('-00')).reverse();
  const undatedKeys = keys.filter((k) => k.endsWith('-00'));
  const asc = [];
  if (dated.length) {
    let [y, m] = dated[0].split('-').map(Number);
    const last = dated[dated.length - 1];
    for (let k = dated[0]; k <= last; k = `${y}-${String(m).padStart(2, '0')}`) {
      asc.push(k);
      if (!months.has(k)) months.set(k, cols.map(() => 0));
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  const leftOut = undatedKeys.reduce((t, k) => t + rowTotal(k), 0);
  const peak = Math.max(...asc.map(rowTotal), 0) || 1;
  const monthChart = asc.length > 1 ? `<div class="month-chart">
      ${cols.length > 1 ? `<ul class="mc-legend">${cols.map((c, i) => `<li><span class="mc-swatch" style="background:${hue(i)}"></span>${esc(c.label)}</li>`).join('')}</ul>` : ''}
      <div class="mc-scroll" tabindex="0"><ol class="mc-bars">${[...asc].reverse().map((k, n) => {
        const vals = months.get(k);
        const tot = rowTotal(k);
        const lastSeg = vals.reduce((last, v, i) => (v > 0.005 ? i : last), -1);
        return `<li class="mc-col${n >= asc.length / 2 ? ' right' : ''}" tabindex="0" aria-label="${esc(monthName(k))}: ${esc(money(tot, base))}">
          <div class="mc-plot">${tot > 0.005 ? `<span class="mc-total num">${short(tot)}</span>` : ''}
            <div class="mc-stack${tot > 0.005 ? '' : ' none'}" style="height:calc((100% - 26px) * ${(tot / peak).toFixed(4)})">${vals.map((v, i) => (v > 0.005
              ? `<span class="mc-seg${i === lastSeg ? ' cap' : ''}" style="flex-grow:${(v / tot).toFixed(4)};background:${hue(i)}"></span>` : '')).join('')}</div></div>
          <div class="mc-month">${k.endsWith('-00') ? '?' : MONTHS[Number(k.slice(5)) - 1]}<span class="muted">${k.endsWith('-00') || k.endsWith('-12') || n === 0 ? k.slice(0, 4) : ''}</span></div>
          <div class="mc-tip" role="tooltip"><b>${esc(monthName(k))}</b>
            ${tot > 0.005 ? '' : '<div class="mc-tip-none">Nothing received</div>'}
            ${vals.map((v, i) => (v > 0.005 ? `<div><span class="mc-swatch" style="background:${hue(i)}"></span><span>${esc(cols[i].label)}</span><span class="num">${money(v, base)}</span></div>` : '')).join('')}
            ${cols.length > 1 && tot > 0.005 ? `<div class="mc-tip-total"><span></span><span>Total</span><span class="num">${money(tot, base)}</span></div>` : ''}</div></li>`;
      }).join('')}</ol></div>
      <p class="hint">Each bar is one month, with the total on top. Point at a bar to see ${cols.length > 1 ? 'what made it up' : 'the exact amount'}.${asc.length > 14 ? ' Scroll right for earlier months.' : ''}${leftOut > 0.005 ? ` ${money(leftOut, base)} with no known month (${undatedKeys.map((k) => k.slice(0, 4)).sort().join(', ')}) is not in the chart; it is counted in By year above.` : ''}</p></div>` : '';
  const byMonth = keys.length ? `<div class="card"><div class="card-head history-head"><h2>By month</h2>
      <span class="muted">${asc.length > 1 ? `${MONTHS[Number(asc[0].slice(5)) - 1]} ${asc[0].slice(0, 4)} to ${MONTHS[Number(asc[asc.length - 1].slice(5)) - 1]} ${asc[asc.length - 1].slice(0, 4)}` : `${keys.length} ${keys.length === 1 ? 'month' : 'months'}`} · in ${base}</span></div>
    ${monthChart || `<div class="table-wrap"><table class="income-years">
      <thead><tr><th>Month</th>${cols.map((c) => `<th class="num">${esc(c.label)}</th>`).join('')}${cols.length > 1 ? '<th class="num">Total</th>' : ''}</tr></thead>
      <tbody>${keys.map((k) => `<tr><td class="nowrap">${k.endsWith('-00') ? `${k.slice(0, 4)} <span class="muted">· month not known</span>` : `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`}</td>
        ${months.get(k).map((v) => `<td class="num">${cellOf(v)}</td>`).join('')}
        ${cols.length > 1 ? `<td class="num"><b>${money(months.get(k).reduce((t, v) => t + v, 0), base)}</b></td>` : ''}</tr>`).join('')}</tbody>
      <tfoot><tr><td>All months</td>${colTotals.map((v) => `<td class="num">${money(v, base)}</td>`).join('')}
        ${cols.length > 1 ? `<td class="num">${money(colTotals.reduce((t, v) => t + v, 0), base)}</td>` : ''}</tr></tfoot>
    </table></div>`}</div>` : '';
  return stats + byType + byYear + byMonth;
}

function interestHtml(market) {
  const mk = state.markets[market];
  const base = mk.currency;
  const sources = state.income.filter((s) => s.kind === 'interest' && s.market === market);
  const agg = mk.income.interest;
  const head = `<div class="card"><div class="card-head history-head lone">${ART_PIGGY}<h2>Interest received</h2></div>
    <div class="head-figures">
      <div><div class="label">Total received</div><div class="value">${money(agg.total, base)}</div></div>
      ${agg.last_12m ? `<div><div class="label">In the last 12 months</div><div class="value">${money(agg.last_12m, base)}</div></div>` : ''}
      <div><div class="label">Accounts</div><div class="value">${sources.length}</div></div>
    </div>
    ${READ_ONLY ? '' : `<form class="income-form" data-form="income-source" data-keep="new-source">
      <label>Account, deposit or bond<input name="name" required maxlength="80" autocomplete="off" placeholder="For example: savings account"></label>
      <button class="btn primary" type="submit">Add account</button>
    </form>`}
    <p class="hint pad">Interest is tracked for Indian accounts only, in ${base}.</p></div>`;
  const all = sources.flatMap((s) => s.payments);
  // With one account the combined chart would just repeat that account's own.
  const combined = sources.filter((s) => s.payments.length).length > 1 ? `<div class="card"><div class="card-head history-head">
      <h2>All interest by month</h2><span class="muted">${sources.length} accounts together</span></div>
    ${stripsHtml(paymentsByYear(all), base)}</div>` : '';
  if (!sources.length) {
    return `${head}<div class="card"><p class="hint pad">${READ_ONLY ? 'No accounts recorded yet.' : 'No accounts yet. Add one above, then record the interest each time it is paid.'}</p></div>`;
  }
  // "Bond" is shown as "Bond interest"; a name that already says interest is left alone.
  const title = (name) => (/interest/i.test(name) ? name : `${name} interest`);
  // Label for the name box: "Bond" and "FD interest" both give "Bond name" / "FD name".
  const itemLabel = (name) => `${name.replace(/\s*interest\s*$/i, '').trim() || name} name`;
  return head + interestTilesHtml(market) + sources.map((s) => `<div class="card income-src">
    <div class="card-head history-head">${accountArt(s.name)}<h2>${esc(title(s.name))}</h2>
      <span class="muted">${s.payments.length} ${s.payments.length === 1 ? 'payment' : 'payments'}</span>
      ${s.payments.length ? `<button class="btn small with-icon" data-action="toggle-entries" data-id="${s.id}" aria-expanded="${!entriesHidden.has(s.id)}">${showHide(entriesHidden.has(s.id), ' entries')}</button>` : ''}</div>
    ${READ_ONLY ? '' : `<form class="income-form entry-box" data-form="income-payment" data-id="${s.id}" data-keep="pay-${s.id}">
      <span class="box-label">Add an entry</span>
      <label class="grow">${esc(itemLabel(s.name))}<input name="item" maxlength="80" autocomplete="off" ${comboAttrs(s)} placeholder="Choose or type a new name"></label>
      <label>Date received${dateField(`pay-${s.id}`, state.today, state.today)}</label>
      <label>Amount (${base})<input name="amount" required inputmode="decimal" autocomplete="off" placeholder="0.00"></label>
      <label class="grow">Note (optional)<input name="note" maxlength="120" autocomplete="off"></label>
      <button class="btn primary" type="submit">Record interest</button>
    </form>`}
    ${s.payments.length ? `<p class="section-label">Received so far</p>${stripsHtml(paymentsByYear(s.payments), base)}${entriesHidden.has(s.id)
      ? `<ul class="split-list entries-folded"><li class="split-total"><span class="split-name">Total <span class="muted">· ${s.payments.length} ${s.payments.length === 1 ? 'entry' : 'entries'} hidden</span></span><span class="num split-amt">${money(s.total, base)}</span></li></ul>`
      : entriesGridHtml(s, base, itemLabel(s.name))}` : '<p class="hint pad">No interest recorded for this account yet.</p>'}</div>`).join('') + combined;
}

/** The usual list of entries (date, name, note, amount, Edit, Delete) for some of an account's payments. */
function paymentsTableHtml(s, list, base, label) {
  const itemLabel = () => label;
  return `<div class="table-wrap"><table>
      <thead><tr><th>Received</th><th>${esc(label)}</th><th>Note</th><th class="num">Amount</th>${READ_ONLY ? '' : '<th></th>'}</tr></thead>
      <tbody>${list.map((p) => (!READ_ONLY && p.id === editingPayment ? `<tr class="editing">
        <td>${dateField(`edit-${p.id}`, p.paid_on, state.today, `form="edit-pay-${p.id}"`)}</td>
        <td><input form="edit-pay-${p.id}" name="item" maxlength="80" autocomplete="off" ${comboAttrs(s)} value="${esc(p.item || '')}" placeholder="${esc(itemLabel(s.name))}" aria-label="${esc(itemLabel(s.name))}"></td>
        <td><input form="edit-pay-${p.id}" name="note" maxlength="120" autocomplete="off" value="${esc(p.note || '')}" placeholder="Note (optional)" aria-label="Note"></td>
        <td class="num"><input form="edit-pay-${p.id}" class="num" name="amount" required inputmode="decimal" autocomplete="off" value="${p.amount}" placeholder="Amount (${base})" aria-label="Amount in ${base}"></td>
        <td class="num row-actions"><form id="edit-pay-${p.id}" data-form="income-payment-edit" data-id="${p.id}" data-keep="edit-${p.id}">
          <button class="btn small primary" type="submit">Save</button>
          <button class="btn small" type="button" data-action="cancel-edit-income-payment">Cancel</button></form></td></tr>`
        : `<tr><td>${fmtDate(p.paid_on)}</td><td>${p.item ? esc(p.item) : '<span class="muted">—</span>'}</td><td>${p.note ? esc(p.note) : '<span class="muted">—</span>'}</td>
        <td class="num">${money(p.amount, base)}</td>
        ${READ_ONLY ? '' : `<td class="num row-actions"><button class="btn small" data-action="edit-income-payment" data-id="${p.id}" aria-label="Edit the entry of ${fmtDate(p.paid_on)}">Edit</button>
          <button class="btn small link danger" data-action="delete-income-payment" data-id="${p.id}" aria-label="Delete the entry of ${fmtDate(p.paid_on)}">Delete</button></td>`}</tr>`)).join('')}</tbody>
      <tfoot><tr><td colspan="3">Total</td><td class="num">${money(list.reduce((t, p) => t + p.amount, 0), base)}</td>${READ_ONLY ? '' : '<td></td>'}</tr></tfoot>
    </table></div>`;
}

const nameKey = (p) => ((p.item || '').trim() || 'No name given').toLowerCase();

/**
 * An account's entries as a grid: names down, months across (newest first), the amount in each
 * cell. Clicking any figure lists the entries behind it underneath, where they
 * can be edited or deleted.
 */
function entriesGridHtml(s, base, label) {
  const names = new Map();
  for (const p of s.payments) {
    const key = nameKey(p);
    if (!names.has(key)) names.set(key, { key, name: (p.item || '').trim() || 'No name given', list: [] });
    names.get(key).list.push(p);
  }
  const sumOf = (list) => list.reduce((t, p) => t + p.amount, 0);
  const rows = [...names.values()].sort((a, b) => sumOf(b.list) - sumOf(a.list));
  const cols = [...new Set(s.payments.map((p) => p.paid_on.slice(0, 7)))].sort().reverse();   // newest month first
  const manyYears = new Set(cols.map((k) => k.slice(0, 4))).size > 1;
  const colLabel = (k) => `${MONTHS[Number(k.slice(5)) - 1]}${manyYears ? ` ${k.slice(2, 4)}` : ''}`;
  const colFull = (k) => `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}`;
  const whole = (v) => Math.round(v).toLocaleString(base === 'INR' ? 'en-IN' : 'en-US');
  const inCell = (list, k) => list.filter((p) => p.paid_on.startsWith(k));
  const peak = Math.max(...rows.flatMap((r) => cols.map((k) => sumOf(inCell(r.list, k)))), 0) || 1;
  const sel = openCell && openCell.source === s.id ? openCell : null;
  const isSel = (name, month) => !!sel && sel.name === name && sel.month === month;
  const pick = (name, month, text, aria) => `<button type="button" class="cell-btn" data-action="open-cell" data-id="${s.id}"
      data-name="${esc(name ?? '')}" data-month="${month ?? ''}" aria-pressed="${isSel(name, month)}" aria-label="${esc(aria)}">${text}</button>`;
  const grid = `<div class="table-wrap entry-grid-wrap"><table class="entry-grid">
      <thead><tr><th>${esc(label)}</th>${cols.map((k) => `<th class="num" title="${colFull(k)}">${colLabel(k)}</th>`).join('')}<th class="num">Total</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row">${pick(r.key, null, esc(r.name), `All entries of ${r.name}`)}</th>${cols.map((k) => {
        const list = inCell(r.list, k);
        if (!list.length) return '<td class="num none">·</td>';
        const v = sumOf(list);
        return `<td class="num on${isSel(r.key, k) ? ' picked' : ''}" style="--share:${(0.25 + 0.75 * v / peak).toFixed(2)}" title="${money(v, base)}${list.length > 1 ? ` · ${list.length} entries` : ''}">${pick(r.key, k, whole(v), `${r.name}, ${colFull(k)}, ${money(v, base)}`)}</td>`;
      }).join('')}<td class="num total">${money(sumOf(r.list), base)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">${pick(null, null, 'Total', 'All entries')}</th>${cols.map((k) => {
        const v = sumOf(inCell(s.payments, k));
        return `<td class="num${isSel(null, k) ? ' picked' : ''}" title="${money(v, base)}">${pick(null, k, whole(v), `All entries in ${colFull(k)}`)}</td>`;
      }).join('')}<td class="num total">${money(s.total, base)}</td></tr></tfoot>
    </table></div>`;
  let opened = '';
  if (sel) {
    const list = s.payments.filter((p) => (sel.name === null || nameKey(p) === sel.name) && (sel.month === null || p.paid_on.startsWith(sel.month)));
    if (list.length) {
      const what = [sel.name === null ? null : names.get(sel.name)?.name, sel.month === null ? null : colFull(sel.month)].filter(Boolean).join(' · ') || 'All entries';
      opened = `<div class="cell-entries"><div class="cell-entries-head"><b>${esc(what)}</b>
          <span class="muted">${list.length} ${list.length === 1 ? 'entry' : 'entries'}</span>
          <button class="btn small" data-action="close-cell">Close</button></div>
        ${paymentsTableHtml(s, list, base, label)}</div>`;
    }
  }
  return `${grid}${opened || `<p class="hint pad">Figures in the months are rounded to whole numbers. ${READ_ONLY ? 'Click any figure, name or total to see its entries.' : 'Click any figure, name or total to see its entries, and to edit or delete them.'}</p>`}`;
}

/** An account's interest split by the names in it (each bond), as horizontal bars, biggest first. */
function nameBarsHtml(source, base) {
  const totals = new Map();
  for (const p of source.payments) {
    const name = (p.item || '').trim() || 'No name given';
    const key = name.toLowerCase();
    if (!totals.has(key)) totals.set(key, { name, total: 0, count: 0 });
    totals.get(key).total += p.amount;
    totals.get(key).count += 1;
  }
  const rows = [...totals.values()].filter((r) => r.total > 0.005).sort((a, b) => b.total - a.total);
  if (!rows.length) return '';
  const sum = rows.reduce((t, r) => t + r.total, 0);
  const max = rows[0].total;
  return `<ul class="split-list one-line names">${rows.map((r) => {
      const share = r.total / sum * 100;
      return `<li><span class="split-name" title="${esc(r.name)} · ${r.count} ${r.count === 1 ? 'payment' : 'payments'}">${esc(r.name)}</span>
      <span class="num split-amt">${money(r.total, base)}</span>
      <span class="muted num split-pct">${share.toFixed(share < 10 ? 1 : 0)}%</span>
      <span class="split-track"><span class="bar" style="width:${(r.total / max * 100).toFixed(1)}%"></span></span></li>`;
    }).join('')}
      <li class="split-total"><span class="split-name">Total</span><span class="num split-amt">${money(sum, base)}</span><span class="muted num split-pct">100%</span></li></ul>`;
}

// ---------------------------------------------------------------- Confirmation
// The app's own "are you sure" box. The browser's built-in one is not shown
// everywhere (it is silently answered "Cancel"), which made Delete do nothing.
function askConfirm(title, detail, okLabel = 'Delete') {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm-dialog';
    dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p class="hint">${esc(detail)}</p>
      <div class="dialog-actions"><button class="btn" value="no" autofocus>Cancel</button>
        <button class="btn danger-fill" value="yes">${esc(okLabel)}</button></div></form>`;
    dlg.addEventListener('submit', (e) => e.stopPropagation());   // not one of the app's data forms
    dlg.addEventListener('close', () => { const yes = dlg.returnValue === 'yes'; dlg.remove(); resolve(yes); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// ---------------------------------------------------------------- Name picker
// ---------------------------------------------------------------- Dropdowns
/** Put an open list or calendar against its box so that the two share one outline: below it,
 *  or above when only that fits. `up` keeps the side it is already on. Returns true when above. */
function joinPop(el, box, { min = 0, up } = {}) {
  if (up === undefined) box.classList.remove('pop-up', 'pop-loose');
  const at = box.getBoundingClientRect();
  const inDialog = Boolean(box.closest('dialog'));
  const width = Math.min(Math.max(at.width, min), innerWidth - 16);
  const left = Math.max(8, Math.min(at.left, innerWidth - width - 8));
  el.style.width = `${width}px`;
  el.style.setProperty('--r', getComputedStyle(box).getPropertyValue(up ? 'border-bottom-left-radius' : 'border-top-left-radius'));
  const tall = el.offsetHeight;
  const below = at.bottom + tall <= innerHeight;
  const above = at.top >= tall;
  const goUp = up ?? (!below && above);
  const loose = up === undefined && !below && !above;   // fits on neither side: it lies over the box
  const top = loose ? Math.max(8, innerHeight - tall - 8) : goUp ? at.top - tall + 1 : at.bottom - 1;
  el.style.left = `${left + (inDialog ? 0 : scrollX)}px`;
  el.style.top = `${top + (inDialog ? 0 : scrollY)}px`;
  el.classList.toggle('wide', width > at.width + 1);
  el.classList.toggle('shifted', left < at.left - 1);
  el.classList.toggle('up', goUp);
  el.classList.toggle('loose', loose);
  box.classList.toggle('pop-up', goUp);
  box.classList.toggle('pop-loose', loose);
  return goUp;
}

// The menus (<select>) open the same list as the name boxes. The real <select> stays in charge of
// the value, so the forms work as before. On a touch screen the <select> takes no taps itself (see
// style.css), which would bring up the phone's own picker: its label gets them and opens the list.
const finePointer = () => matchMedia('(pointer: fine)').matches;
function tappedSelect(e) {
  const label = e.target.closest?.('label');
  if (!label || finePointer()) return null;
  const hit = [...label.querySelectorAll('select')].find((s) => {
    const r = s.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }) || (label.control?.tagName === 'SELECT' ? label.control : null);
  return hit && !hit.disabled ? hit : null;
}
let menu = null;   // { sel, el, active, typed, typedAt }
function closeMenu() {
  if (!menu) return;
  menu.sel.setAttribute('aria-expanded', 'false');
  menu.el.remove();
  menu = null;
}
function markMenu(i) {
  const opts = [...menu.el.children];
  menu.active = Math.max(0, Math.min(i, opts.length - 1));
  opts.forEach((o, n) => o.classList.toggle('active', n === menu.active));
  opts[menu.active]?.scrollIntoView({ block: 'nearest' });
  menu.sel.setAttribute('aria-activedescendant', `menu-opt-${menu.active}`);
}
function openMenu(sel) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'combo-pop menu';
  el.id = 'menu-pop';
  el.setAttribute('role', 'listbox');
  el.innerHTML = [...sel.options].map((o, i) => `<button type="button" class="combo-opt" role="option" tabindex="-1" id="menu-opt-${i}" data-index="${i}" aria-selected="${i === sel.selectedIndex}">${esc(o.text)}</button>`).join('');
  const dialog = sel.closest('dialog');
  (dialog || document.body).append(el);
  if (dialog) el.classList.add('in-dialog');
  menu = { sel, el, active: -1, typed: '', typedAt: 0 };
  sel.setAttribute('aria-controls', 'menu-pop');
  sel.setAttribute('aria-expanded', 'true');
  joinPop(el, sel);
  markMenu(sel.selectedIndex);
}
function pickMenu(i) {
  const { sel } = menu;
  const changed = i >= 0 && i !== sel.selectedIndex;
  if (changed) sel.selectedIndex = i;
  closeMenu();
  if (finePointer()) sel.focus();
  if (changed) for (const type of ['input', 'change']) sel.dispatchEvent(new Event(type, { bubbles: true }));
}
document.addEventListener('mousedown', (e) => {
  const opt = menu && e.target.closest?.('.combo-opt');
  if (menu && menu.el.contains(e.target)) { e.preventDefault(); if (opt && finePointer()) pickMenu(Number(opt.dataset.index)); return; }
  if (!finePointer()) return;   // touch: see below
  const sel = e.target.closest?.('select');
  if (sel && !sel.disabled && e.button === 0) {
    e.preventDefault();   // not the system's own menu
    const open = menu?.sel === sel;
    sel.focus();
    if (open) closeMenu(); else openMenu(sel);
  } else closeMenu();
});
// Touch: a tap opens, picks or shuts; a drag inside the list only scrolls it.
document.addEventListener('pointerdown', (e) => {
  if (menu && !finePointer() && !menu.el.contains(e.target) && tappedSelect(e) !== menu.sel) closeMenu();
});
document.addEventListener('click', (e) => {
  if (finePointer()) return;
  if (menu?.el.contains(e.target)) {
    const opt = e.target.closest('.combo-opt');
    if (opt) pickMenu(Number(opt.dataset.index));
    return;
  }
  const sel = tappedSelect(e);
  if (!sel) return;
  e.preventDefault();   // the label would hand the tap to the phone's picker
  if (menu?.sel === sel) { closeMenu(); return; }
  document.activeElement?.blur();   // puts the keyboard away
  openMenu(sel);
});
document.addEventListener('focusout', (e) => { if (menu && e.target === menu.sel) setTimeout(() => { if (menu && document.activeElement !== menu.sel) closeMenu(); }, 0); });
document.addEventListener('close', closeMenu, true);
document.addEventListener('keydown', (e) => {
  const sel = e.target;
  if (sel.tagName !== 'SELECT' || !finePointer() || e.metaKey || e.ctrlKey) return;
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (menu?.sel !== sel) {
    if (['ArrowDown', 'ArrowUp', ' ', 'Enter'].includes(e.key)) { stop(); openMenu(sel); }
    return;
  }
  const move = { ArrowDown: menu.active + 1, ArrowUp: menu.active - 1, Home: 0, End: sel.options.length - 1 }[e.key];
  if (move !== undefined) { stop(); markMenu(move); }
  else if (e.key === 'Escape') { stop(); closeMenu(); }
  else if (e.key === 'Enter' || e.key === ' ') { stop(); pickMenu(menu.active); }
  else if (e.key.length === 1) {   // typing a name jumps to it
    stop();
    menu.typed = (Date.now() - menu.typedAt < 900 ? menu.typed : '') + e.key.toLowerCase();
    menu.typedAt = Date.now();
    const i = [...sel.options].findIndex((o) => o.text.toLowerCase().startsWith(menu.typed));
    if (i >= 0) markMenu(i);
  }
}, true);
// An open list or calendar stays with its box while the window or a dialog moves underneath it.
function rejoinPops(e) {
  if (e?.type === 'scroll' && [menu?.el, combo?.el, datePop?.el].includes(e.target)) return;
  if (menu) joinPop(menu.el, menu.sel, { up: menu.el.classList.contains('up') });
  if (combo) joinPop(combo.el, combo.input, { min: 200, up: false });
  if (datePop) placeDatePicker();
}
addEventListener('scroll', rejoinPops, true);
addEventListener('resize', rejoinPops);

// A name box that lists the names already used in that account: pick one, or keep
// typing to enter a new one. Works the same in the browser and the Mac app.
const comboAttrs = (s) => `data-combo="${esc(JSON.stringify([...new Set(s.payments.map((p) => (p.item || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b))))}" role="combobox" aria-autocomplete="list" aria-expanded="false"`;
let combo = null;   // { input, el, active }
function closeCombo() {
  if (!combo) return;
  combo.input.setAttribute('aria-expanded', 'false');
  combo.el.remove();
  combo = null;
}
function drawCombo(input, showAll = false) {
  let names = [];
  try { names = JSON.parse(input.dataset.combo || '[]'); } catch { /* no list */ }
  const typed = input.value.trim();
  const match = showAll || !typed ? names : names.filter((n) => n.toLowerCase().includes(typed.toLowerCase()));
  const isNew = typed && !names.some((n) => n.toLowerCase() === typed.toLowerCase());
  if (!combo || combo.input !== input) {
    closeCombo();
    const el = document.createElement('div');
    el.className = 'combo-pop';
    el.setAttribute('role', 'listbox');
    document.body.append(el);
    combo = { input, el, active: -1 };
    input.setAttribute('aria-expanded', 'true');
  }
  combo.active = -1;
  combo.el.innerHTML = `${match.length ? `<div class="combo-head">Used before</div>${match.map((n) => `<button type="button" class="combo-opt" role="option" tabindex="-1" data-value="${esc(n)}">${esc(n)}</button>`).join('')}` : ''}${
    isNew ? `<button type="button" class="combo-opt new" role="option" tabindex="-1" data-value="${esc(typed)}">Add "${esc(typed)}" as a new name</button>` : ''}${
    !match.length && !isNew ? `<div class="combo-head">${names.length ? 'No match. Keep typing to add a new name.' : 'No names yet. Type one to add it.'}</div>` : ''}`;
  joinPop(combo.el, input, { min: 200, up: false });
}
document.addEventListener('focusin', (e) => { if (e.target.matches?.('input[data-combo]')) drawCombo(e.target, true); });
document.addEventListener('click', (e) => {
  if (e.target.matches?.('input[data-combo]')) { if (!combo) drawCombo(e.target, true); return; }
  if (combo && !combo.el.contains(e.target)) closeCombo();
});
document.addEventListener('input', (e) => { if (e.target.matches?.('input[data-combo]')) drawCombo(e.target); });
// Pressing on a choice must not take the cursor out of the box first.
document.addEventListener('mousedown', (e) => {
  const opt = combo && e.target.closest?.('.combo-opt');
  if (!opt) return;
  e.preventDefault();
  const { input } = combo;
  input.value = opt.dataset.value;
  closeCombo();
  input.focus();
});
document.addEventListener('focusout', (e) => { if (combo && e.target === combo.input) setTimeout(() => { if (combo && document.activeElement !== combo.input) closeCombo(); }, 0); });
document.addEventListener('keydown', (e) => {
  if (!e.target.matches?.('input[data-combo]')) return;
  if (e.key === 'Escape' && combo) { e.preventDefault(); e.stopPropagation(); closeCombo(); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
  if (!combo) { if (e.key !== 'Enter') { e.preventDefault(); drawCombo(e.target, true); } return; }
  const opts = [...combo.el.querySelectorAll('.combo-opt')];
  if (e.key === 'Enter') {
    if (combo.active < 0) { closeCombo(); return; }   // nothing highlighted: the form is submitted as typed
    e.preventDefault();
    e.target.value = opts[combo.active].dataset.value;
    closeCombo();
    return;
  }
  if (!opts.length) return;
  e.preventDefault();
  combo.active = (combo.active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length + (combo.active < 0 && e.key === 'ArrowUp' ? 1 : 0)) % opts.length;
  opts.forEach((o, i) => o.classList.toggle('active', i === combo.active));
  opts[combo.active].scrollIntoView({ block: 'nearest' });
}, true);

// ---------------------------------------------------------------- Date picker
// A date box that reads "Fri, 11 Dec 2026" and opens a month grid with Today and
// Yesterday shortcuts. The real value sits in a hidden field, so forms work as before.
// Pressing the month's name zooms out to the twelve months of that year, and pressing
// the year there zooms out to a page of years, so a date years back is a few clicks away.
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const weekdayOf = (iso) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;   // Monday = 0
const dateLabel = (iso) => `${WEEKDAYS[weekdayOf(iso)]}, ${fmtDate(iso)}`;
// With a keyboard the date can also be typed into the box ("14/3/23", "14 Mar", "2023-03-14");
// the calendar follows what is typed. On a touch screen the box only opens the calendar.
let datePop = null;   // { key, max, min, month: 'YYYY-MM', view: 'days' | 'months' | 'years', typed, el }
const canTypeDates = finePointer;

/** A typed date as 'YYYY-MM-DD', or null. Day comes first, as in 14/3/2023; a year first means 2023-03-14. */
function parseTypedDate(text, max) {
  let t = text.trim().toLowerCase();
  if (t === 'today') return state.today;
  if (t === 'yesterday') return addDays(state.today, -1);
  t = t.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,\s]+/, '');   // "Tue, 14 Mar 2023", the way the box shows it
  const monthOf = (word) => MONTH_NAMES.findIndex((n) => n.toLowerCase().startsWith(word)) + 1;
  let d; let m; let y; let r;
  if ((r = t.match(/^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})$/))) [y, m, d] = [r[1], +r[2], +r[3]];                       // 2023-03-14
  else if ((r = t.match(/^(\d{1,2})[-/. ]+(\d{1,2})(?:[-/. ]+(\d{4}|\d{2}))?$/))) [d, m, y] = [+r[1], +r[2], r[3]];        // 14/3/2023, 14.3.23, 14/3
  else if ((r = t.match(/^(\d{2})(\d{2})(\d{4}|\d{2})?$/))) [d, m, y] = [+r[1], +r[2], r[3]];                           // 14032023, 140323, 1403
  else if ((r = t.match(/^(\d{1,2})(?:st|nd|rd|th)?[-/. ]*([a-z]{3,9})\.?,?[-/. ]*(\d{4}|\d{2})?$/))) [d, m, y] = [+r[1], monthOf(r[2]), r[3]];   // 14 Mar 2023, 14mar23
  else if ((r = t.match(/^([a-z]{3,9})\.?[-/. ]*(\d{1,2})(?:st|nd|rd|th)?(?:,?[-/. ]+(\d{4}))?$/))) [m, d, y] = [monthOf(r[1]), +r[2], r[3]];     // Mar 14, 2023
  else return null;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const iso = (yy) => `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const real = (yy) => {
    const date = new Date(Date.UTC(yy, m - 1, d));
    return yy >= 1900 && yy <= 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  };
  if (y === undefined) {
    // No year typed: this year, or last year when this year's day is still to come and cannot be picked.
    y = Number(state.today.slice(0, 4));
    if (max && (!real(y) || iso(y) > max) && real(y - 1)) y -= 1;
  } else {
    y = Number(y);
    if (y < 100) y += y < 70 ? 2000 : 1900;
  }
  return real(y) ? iso(y) : null;
}
/** What the typed text amounts to for this box: { iso }, { empty } or { error }. */
function readTypedDate(text, { max, min }) {
  if (!text.trim()) return { empty: true };
  const iso = parseTypedDate(text, max);
  if (!iso) return { error: 'Not a date yet. Try 14/3/2023 or 14 Mar' };
  if (max && iso > max) return { error: max === state.today ? `${fmtDate(iso)} has not come yet` : `Must be ${fmtDate(max)} or earlier` };
  if (min && iso < min) return { error: `Must be ${fmtDate(min)} or later` };
  return { iso };
}
function setDateValue(input, iso) {
  input.value = iso;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  syncDateFields(input.parentElement.parentElement);
}
/** Finish with whatever was typed into a box: use it if it is a date (and wanted), then show the real value again. */
function settleTypedDate(field, keep = true) {
  if (!field || !('typed' in field.dataset)) return;
  delete field.dataset.typed;
  const input = field.querySelector('input[type="hidden"]');
  const typed = readTypedDate(field.querySelector('.date-btn').value, field.dataset);
  if (keep && typed.iso && typed.iso !== input.value) { setDateValue(input, typed.iso); return; }
  if (keep && typed.empty && 'optional' in field.dataset && input.value) { setDateValue(input, ''); return; }
  if (keep && typed.error) toast('Could not read that date, so it was left as it was');
  syncDateFields(field.parentElement);
}

const dateAria = (label, iso) => `${label}, ${iso ? dateLabel(iso) : 'not set'}. ${canTypeDates() ? 'Type a date, or press the down arrow for the calendar' : 'Press to change'}`;
function dateField(key, value, max, attrs = '', { name = 'paid_on', label = 'Date received', optional = false } = {}) {
  return `<span class="datefield" data-key="${key}" data-max="${max || ''}" data-label="${label}" ${optional ? 'data-optional' : ''}>
    <input type="hidden" name="${name}" value="${value}" ${attrs}>
    <input type="text" class="date-btn" ${canTypeDates() ? 'autocomplete="off" spellcheck="false" placeholder="Type or pick a date"' : 'readonly inputmode="none" role="button" placeholder="Choose a date"'} aria-haspopup="dialog"
      aria-label="${dateAria(label, value)}" value="${value ? dateLabel(value) : ''}">
    <svg class="date-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span>`;
}
const dateInput = (key) => document.querySelector(`.datefield[data-key="${key}"] input[type="hidden"]`);
function syncDateFields(root) {
  for (const field of root.querySelectorAll('.datefield')) {
    const iso = field.querySelector('input[type="hidden"]').value;
    const shown = field.querySelector('.date-btn');
    shown.value = iso ? dateLabel(iso) : '';
    shown.setAttribute('aria-label', dateAria(field.dataset.label, iso));
  }
}
function closeDatePicker(refocus = false, keepTyped = true) {
  if (!datePop) return;
  const field = dateInput(datePop.key)?.parentElement;
  const shown = field?.querySelector('.date-btn');
  shown?.setAttribute('aria-expanded', 'false');
  datePop.el.remove();
  datePop = null;
  settleTypedDate(field, keepTyped);
  if (refocus && shown) {
    shown.focus();
    if (!shown.readOnly) shown.select();   // ready to be typed over
  }
}
function drawDatePicker() {
  const { key, max, min, optional, month, el } = datePop;
  const off = (iso) => (max && iso > max) || (min && iso < min);
  const typed = datePop.typed;
  const chosen = typed?.iso ?? dateInput(key).value;   // a date being typed is shown as it will be picked
  const [y, m] = month.split('-').map(Number);
  const first = `${month}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Array.from({ length: weekdayOf(first) }, () => '<span></span>');
  for (let d = 1; d <= days; d += 1) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const cls = [iso === chosen ? 'sel' : '', iso === state.today ? 'today' : ''].join(' ').trim();
    cells.push(`<button type="button" data-date="${iso}" class="${cls}" ${off(iso) ? 'disabled' : ''}
      aria-label="${dateLabel(iso)}" ${iso === chosen ? 'aria-current="date"' : ''}>${d}</button>`);
  }
  const yesterday = addDays(state.today, -1);
  const chip = (iso, text) => `<button type="button" class="date-chip ${iso === chosen ? 'sel' : ''}" data-date="${iso}" ${off(iso) ? 'disabled' : ''}>${text}</button>`;
  const hint = !canTypeDates() ? '' : `<p class="date-hint${typed?.error ? ' bad' : ''}" aria-live="polite">${
    typed?.iso ? `<b>${dateLabel(typed.iso)}</b> · press Enter to use it`
    : typed?.error ? esc(typed.error)
    : typed?.empty ? (optional ? 'Press Enter to clear the date' : 'Type a date, like 14/3/2023 or 14 Mar')
    : 'Or type it in the box: 14/3/23, 14 Mar, 2023-03-14'}</p>`;
  const chips = `<div class="date-chips">${chip(state.today, 'Today')}${chip(yesterday, 'Yesterday')}${optional && chosen ? '<button type="button" class="date-chip" data-date="">Clear</button>' : ''}</div>${hint}`;
  // A whole year (or month) is closed when no day in it can be picked.
  const yearOff = (yy) => (max && `${yy}-01-01` > max) || (min && `${yy}-12-31` < min);
  const head = (title, prev, next, prevOff, nextOff) => `<div class="date-head">
      <button type="button" class="date-nav" data-month="-1" aria-label="${prev}" ${prevOff ? 'disabled' : ''}>‹</button>
      ${title}
      <button type="button" class="date-nav" data-month="1" aria-label="${next}" ${nextOff ? 'disabled' : ''}>›</button></div>`;
  if (datePop.view === 'months') {
    const months = MONTHS.map((name, i) => {
      const mm = `${y}-${String(i + 1).padStart(2, '0')}`;
      const last = `${mm}-${new Date(Date.UTC(y, i + 1, 0)).getUTCDate()}`;
      const cls = [chosen.startsWith(mm) ? 'sel' : '', state.today.startsWith(mm) ? 'today' : ''].join(' ').trim();
      return `<button type="button" data-pick-month="${mm}" class="${cls}" ${(max && `${mm}-01` > max) || (min && last < min) ? 'disabled' : ''}
        aria-label="${MONTH_NAMES[i]} ${y}">${name}</button>`;
    });
    el.innerHTML = `${head(`<button type="button" class="date-title" data-view="years" aria-label="${y}. Press to choose another year"><span aria-live="polite">${y}</span></button>`,
      'Previous year', 'Next year', yearOff(y - 1), yearOff(y + 1))}
      <div class="date-big">${months.join('')}</div>${chips}`;
    return;
  }
  if (datePop.view === 'years') {
    const base = Math.floor(y / 12) * 12;   // a page of twelve years
    const years = Array.from({ length: 12 }, (_, i) => base + i).map((yy) => {
      const cls = [chosen.startsWith(`${yy}-`) ? 'sel' : '', state.today.startsWith(`${yy}-`) ? 'today' : ''].join(' ').trim();
      return `<button type="button" data-pick-year="${yy}" class="${cls}" ${yearOff(yy) ? 'disabled' : ''}>${yy}</button>`;
    });
    el.innerHTML = `${head(`<strong aria-live="polite">${base} – ${base + 11}</strong>`,
      'Earlier years', 'Later years', yearOff(base - 1), yearOff(base + 12))}
      <div class="date-big">${years.join('')}</div>${chips}`;
    return;
  }
  el.innerHTML = `${head(`<button type="button" class="date-title" data-view="months" aria-label="${MONTH_NAMES[m - 1]} ${y}. Press to choose another month or year"><span aria-live="polite">${MONTH_NAMES[m - 1]} ${y}</span></button>`,
    'Previous month', 'Next month', min && first <= min, max && addDays(first, days) > max)}
    <div class="date-grid date-dow" aria-hidden="true">${WEEKDAYS.map((w) => `<span>${w.slice(0, 2)}</span>`).join('')}</div>
    <div class="date-grid">${cells.join('')}</div>${chips}`;
}
/** Joined to its box; the side it opens on is chosen once, so it does not jump while it is in use. */
function placeDatePicker() {
  const shown = dateInput(datePop.key)?.parentElement.querySelector('.date-btn');
  if (!shown) return;
  const up = joinPop(datePop.el, shown, { min: 280, up: datePop.up });
  if (!datePop.el.classList.contains('loose')) datePop.up = up;
}
function openDatePicker(field, focusGrid = true) {
  closeDatePicker();
  const el = document.createElement('div');
  el.className = 'date-pop';
  el.addEventListener('mousedown', (e) => e.preventDefault());   // clicking the calendar leaves the typing box in charge
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Choose a date');
  // Inside a dialog the calendar has to live in the dialog, or it would sit underneath it.
  const dialog = field.closest('dialog');
  (dialog || document.body).appendChild(el);
  if (dialog) el.classList.add('in-dialog');
  const value = field.querySelector('input[type="hidden"]').value;
  const { key, max, min } = field.dataset;
  const start = value || (max && state.today > max ? max : min && state.today < min ? min : state.today);
  datePop = { key, max, min, optional: 'optional' in field.dataset, month: start.slice(0, 7), view: 'days', el };
  drawDatePicker();
  field.querySelector('.date-btn').setAttribute('aria-expanded', 'true');
  datePop.up = undefined;
  placeDatePicker();
  if (focusGrid) (el.querySelector('.date-grid .sel') || el.querySelector('.date-grid button:not(:disabled)'))?.focus({ preventScroll: true });
}
document.addEventListener('click', (e) => {
  const field = e.target.closest('.datefield');
  if (field) {
    const shown = field.querySelector('.date-btn');
    const open = datePop && datePop.key === field.dataset.key;
    if (shown.readOnly) {
      if (open) closeDatePicker(); else openDatePicker(field);
    } else if (!open) {
      // A box that takes typing: the calendar opens beside it and the text is selected, ready to be typed over.
      openDatePicker(field, false);
      shown.focus();
      shown.select();
    }
    return;
  }
  if (!datePop) return;
  if (!datePop.el.contains(e.target)) { closeDatePicker(); return; }
  const day = e.target.closest('[data-date]');
  const nav = e.target.closest('[data-month]');
  const inPop = datePop.el.contains(document.activeElement);   // keyboard use: keep the focus in the calendar
  if (day && !day.disabled) {
    const input = dateInput(datePop.key);
    delete input.parentElement.dataset.typed;   // a day that is clicked wins over anything half-typed
    setDateValue(input, day.dataset.date);
    closeDatePicker(true);
  } else if (nav && !nav.disabled) {
    // The arrows move by what is on show: a month, a year, or a page of twelve years.
    const step = { days: 1, months: 12, years: 144 }[datePop.view] * Number(nav.dataset.month);
    const [y, m] = datePop.month.split('-').map(Number);
    datePop.month = new Date(Date.UTC(y, m - 1 + step, 1)).toISOString().slice(0, 7);
    drawDatePicker();
    placeDatePicker();
    if (inPop) (datePop.el.querySelector(`[data-month="${nav.dataset.month}"]:not(:disabled)`) || datePop.el.querySelector('.date-nav:not(:disabled)'))?.focus();
  } else {
    const zoom = e.target.closest('[data-view]');
    const month = e.target.closest('[data-pick-month]');
    const year = e.target.closest('[data-pick-year]');
    if (zoom) datePop.view = zoom.dataset.view;
    else if (month && !month.disabled) { datePop.month = month.dataset.pickMonth; datePop.view = 'days'; }
    else if (year && !year.disabled) { datePop.month = `${year.dataset.pickYear}-${datePop.month.slice(5)}`; datePop.view = 'months'; }
    else return;
    drawDatePicker();
    placeDatePicker();
    const pop = datePop.el;
    if (inPop) (pop.querySelector('.date-big .sel:not(:disabled), .date-grid .sel:not(:disabled)')
      || pop.querySelector('.date-big .today:not(:disabled)')
      || pop.querySelector('.date-big button:not(:disabled), .date-grid button:not(:disabled)'))?.focus({ preventScroll: true });
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && datePop) { e.preventDefault(); e.stopPropagation(); closeDatePicker(true, false); return; }   // drops anything half-typed
  const shown = e.target.closest?.('.date-btn');
  if (!shown) return;
  const field = shown.closest('.datefield');
  const open = datePop && datePop.key === field.dataset.key;
  if (shown.readOnly) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); openDatePicker(field); }
  } else if (e.key === 'Enter') {
    e.preventDefault();   // Enter settles the date; it never sends the form from here
    if ('typed' in field.dataset) {
      if (readTypedDate(shown.value, field.dataset).error) return;   // not a date yet: the calendar says why
      closeDatePicker();
      shown.select();
    } else if (open) closeDatePicker(); else openDatePicker(field, false);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!open) openDatePicker(field);
    else (datePop.el.querySelector('.date-grid .sel:not(:disabled)') || datePop.el.querySelector('.date-grid button:not(:disabled), .date-big button:not(:disabled)'))?.focus({ preventScroll: true });
  }
}, true);
// Typing in the box: the calendar opens if it was shut and follows along.
document.addEventListener('input', (e) => {
  const shown = e.target.closest?.('.date-btn');
  if (!shown || shown.readOnly) return;
  const field = shown.closest('.datefield');
  if (!datePop || datePop.key !== field.dataset.key) openDatePicker(field, false);
  field.dataset.typed = '';
  datePop.typed = readTypedDate(shown.value, field.dataset);
  if (datePop.typed.iso) { datePop.month = datePop.typed.iso.slice(0, 7); datePop.view = 'days'; }
  drawDatePicker();
  placeDatePicker();
});
// Moving on to another field with Tab uses what was typed and shuts the calendar.
document.addEventListener('focusout', (e) => {
  const shown = e.target.closest?.('.date-btn');
  if (!shown || shown.readOnly || !datePop) return;
  const field = shown.closest('.datefield');
  const to = e.relatedTarget;
  if (datePop.key === field.dataset.key && to && !datePop.el.contains(to) && !field.contains(to)) closeDatePicker();
});

document.addEventListener('close', () => closeDatePicker(), true);   // a dialog closed around it
{
  const old = document.querySelector('#receiveForm input[name="pay_date"]');
  old.outerHTML = dateField('receive', '', '', '', { name: 'pay_date' });
}

// Re-rendering replaces the forms, so anything half-typed is carried across.
function renderInterest() {
  const box = $('#interestPage');
  const kept = {};
  let focus = null;
  for (const form of box.querySelectorAll('form[data-keep]')) {
    kept[form.dataset.keep] = Object.fromEntries(new FormData(form));
    if (form.contains(document.activeElement)) focus = [form.dataset.keep, document.activeElement.name];
  }
  box.innerHTML = interestHtml(INTEREST_MARKET);
  if (combo && !combo.input.isConnected) closeCombo();
  for (const form of box.querySelectorAll('form[data-keep]')) {
    for (const [name, value] of Object.entries(kept[form.dataset.keep] || {})) {
      // Looked up by hand: form.elements.item is a built-in method, not the "item" field.
      const field = [...form.elements].find((el) => el.name === name);
      if (field && value !== '') field.value = value;
    }
    if (focus && focus[0] === form.dataset.keep) [...form.elements].find((el) => el.name === focus[1])?.focus();
  }
  syncDateFields(box);
  if (datePop && !dateInput(datePop.key)) closeDatePicker();
}

// Money received per company: imported history plus the receipts recorded here,
// for one year or for all of them.
function splitHtml(market) {
  const mk = state.markets[market];
  const base = mk.currency;
  if (!mk.by_year.length) return '';
  const years = mk.by_year.map((y) => y.year);
  if (splitYear !== null && !years.includes(splitYear)) splitYear = null;
  const inYear = (y) => splitYear === null || Number(y) === splitYear;
  const rows = state.companies.filter((c) => c.market === market).map((c) => {
    let total = c.history.filter((h) => inYear(h.year)).reduce((t, h) => t + h.amount, 0);
    for (const d of c.dividends) {
      if (d.status !== 'received' || d.total_display == null) continue;
      if (inYear((d.pay_date || d.ex_date).slice(0, 4))) total += d.total_display;
    }
    return { id: c.id, name: c.name, total };
  });
  for (const [name, byYear] of Object.entries(mk.untracked || {})) {
    const total = Object.entries(byYear).filter(([y]) => inYear(y)).reduce((t, [, a]) => t + a, 0);
    rows.push({ id: null, name, total });
  }
  const shown = rows.filter((r) => r.total > 0.005).sort((a, b) => b.total - a.total);
  const sum = shown.reduce((t, r) => t + r.total, 0);
  const max = shown.length ? shown[0].total : 1;
  const head = `<div class="card-head history-head"><h2>Dividends received by company</h2>
      <span class="muted">${shown.length} ${shown.length === 1 ? 'company' : 'companies'}${splitHidden ? ` · ${money(sum, base)}` : ''}</span>
      <button class="btn small with-icon" data-action="toggle-split" aria-expanded="${!splitHidden}">${showHide(splitHidden)}</button></div>`;
  if (splitHidden) return `<div class="card">${head}</div>`;
  const picker = `<div class="split-years"><div class="view-switch" role="group" aria-label="Year to show">${
    [[null, 'All years'], ...[...years].sort((a, b) => b - a).map((y) => [y, String(y)])].map(([y, label]) =>
      `<button type="button" data-action="set-split-year" data-year="${y ?? ''}" aria-pressed="${y === splitYear}">${label}</button>`).join('')}</div></div>`;
  if (!shown.length) return `<div class="card">${head}${picker}<p class="hint pad">Nothing received in this period.</p></div>`;
  // Tiles: one per company, sized by what it paid. The box is wider than tall on a
  // desktop and nearly square on a phone, which decides which way each cut goes.
  const boxW = Math.max(($('#splitHome').clientWidth || 1032) - 32, 200);
  const boxH = boxW < 520 ? 380 : 300;
  const boxes = [];
  layTiles(shown, 0, 0, 100, 100, boxW / boxH, boxes);
  const colour = tileColours();
  const tilesHtml = boxes.map((t) => {
    const share = t.total / sum;
    const pct = `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
    const { bg, ink, figure, edge } = colour(shown.indexOf(t.row));
    const says = `${t.name}: ${money(t.total, base)} (${pct})${t.id ? '' : ', no longer tracked'}`;
    const inside = `<span class="tile-name">${esc(t.name)}${t.id ? '' : ' <span class="tile-note">· no longer tracked</span>'}</span>
      <span class="tile-foot"><span class="tile-amt">${money(t.total, base)}</span><span class="tile-pct">${pct}</span></span>`;
    const place = `left:${t.x.toFixed(2)}%;top:${t.y.toFixed(2)}%;width:${t.w.toFixed(2)}%;height:${t.h.toFixed(2)}%`;
    const paint = `background:${bg};color:${ink};border-color:${edge};--figure:${figure}`;
    return `<div class="tile" style="${place}">${t.id
      ? `<button type="button" class="tile-in" style="${paint}" data-action="open-company" data-id="${t.id}" title="${esc(says)}" aria-label="${esc(says)}">${inside}</button>`
      : `<div class="tile-in" style="${paint}" title="${esc(says)}" role="img" aria-label="${esc(says)}">${inside}</div>`}</div>`;
  }).join('');
  return `<div class="card">${head}${picker}
    <div class="tiles" style="height:${boxH}px">${tilesHtml}</div>
    <ul class="split-list"><li class="split-total"><span class="split-name">Total</span><span class="num split-amt">${money(sum, base)}</span><span class="muted num split-pct">100%</span></li></ul></div>`;
}

/** Cuts the list in two parts of about equal value along the box's longer side, and repeats inside each part. */
function layTiles(rows, x, y, w, h, aspect, out) {
  if (rows.length === 1) { out.push({ ...rows[0], row: rows[0], x, y, w, h }); return; }
  const sum = rows.reduce((t, r) => t + r.total, 0);
  let cut = 1;
  let acc = rows[0].total;
  while (cut < rows.length - 1 && acc + rows[cut].total / 2 < sum / 2) { acc += rows[cut].total; cut += 1; }
  const part = acc / sum;
  if (w * aspect >= h) {
    layTiles(rows.slice(0, cut), x, y, w * part, h, aspect, out);
    layTiles(rows.slice(cut), x + w * part, y, w * (1 - part), h, aspect, out);
  } else {
    layTiles(rows.slice(0, cut), x, y, w, h * part, aspect, out);
    layTiles(rows.slice(cut), x, y + h * part, w, h * (1 - part), aspect, out);
  }
}

/** Tile colours in the current style: pale tints of the accent, a little stronger for the
 *  biggest payers. The large share figure is in the accent colour where that reads well. */
const colourProbe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function rgbOf(css) {
  colourProbe.clearRect(0, 0, 1, 1);
  colourProbe.fillStyle = '#000';
  colourProbe.fillStyle = css;
  colourProbe.fillRect(0, 0, 1, 1);
  return [...colourProbe.getImageData(0, 0, 1, 1).data].slice(0, 3);
}
function luminance([r, g, b]) {
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
function tileColours() {
  const css = getComputedStyle(document.documentElement);
  const get = (name) => rgbOf(css.getPropertyValue(name).trim());
  const [accent, card, text] = [get('--accent'), get('--card'), get('--text')];
  const mix = (a, b, share) => a.map((v, k) => Math.round(v * share + b[k] * (1 - share)));
  const rgb = (c) => `rgb(${c.join(' ')})`;
  return (i) => {
    const bg = mix(accent, card, Math.max(0.22 - i * 0.035, 0.05));
    return { bg: rgb(bg), ink: rgb(text), figure: rgb(contrast(accent, bg) >= 4.5 ? accent : text), edge: rgb(mix(accent, card, 0.35)) };
  };
}
// The tiles depend on the card's width and the style's colours, so both redraw them.
function redrawSplit() {
  if (state && document.body.dataset.page === 'home') $('#splitHome').innerHTML = splitHtml(activeMarket);
  redrawInterestTiles();
}

/** Interest as tiles: one view per account (a tile for each bond or deposit named in it)
 *  and one by month (a leaderboard of the months, every account together). */
function interestTilesHtml(market) {
  const base = state.markets[market].currency;
  const sources = state.income.filter((s) => s.kind === 'interest' && s.market === market && s.payments.length);
  if (!sources.length) return '';
  if (interestTiles !== 'month' && !sources.some((s) => s.id === interestTiles)) interestTiles = 'month';   // Month is the opening view
  const short = (name) => name.replace(/\s*interest\s*$/i, '').trim() || name;
  const isSpecial = (name) => /\b(tax|refund|itr)\b/i.test(name);
  const source = sources.find((s) => s.id === interestTiles);
  const totals = new Map();
  const specials = new Map();
  const add = (key, name, amount, from) => {
    if (!totals.has(key)) totals.set(key, { name, total: 0, parts: new Map() });
    const row = totals.get(key);
    row.total += amount;
    if (from) row.parts.set(from, (row.parts.get(from) || 0) + amount);   // a month's split by instrument
  };
  if (source) {
    for (const p of source.payments) add((p.item || '').trim().toLowerCase(), (p.item || '').trim() || 'No name given', p.amount);
  } else {
    for (const s of sources) {
      const label = short(s.name);
      const special = isSpecial(s.name);
      for (const p of s.payments) {
        const ym = p.paid_on.slice(0, 7);
        const name = `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
        if (special) {
          if (!specials.has(ym)) specials.set(ym, { ym, name, specialTotal: 0, specialParts: new Map() });
          const row = specials.get(ym);
          row.specialTotal += p.amount;
          row.specialParts.set(label, (row.specialParts.get(label) || 0) + p.amount);
        } else {
          add(ym, name, p.amount, label);
        }
      }
    }
  }
  const shown = [...totals.values()].filter((r) => r.total > 0.005).sort((a, b) => b.total - a.total);
  const specialList = [...specials.values()]
    .filter((r) => r.specialTotal > 0.005)
    .map((r) => {
      const regularTotal = totals.get(r.ym)?.total || 0;
      return { ...r, regularTotal, grandTotal: r.specialTotal + regularTotal };
    })
    .sort((a, b) => b.grandTotal - a.grandTotal);
  const specialSum = specialList.reduce((t, r) => t + r.specialTotal, 0);
  const thisMonth = state.today.slice(0, 7);
  const now = source ? null : totals.get(thisMonth)
    || { name: `${MONTHS[Number(thisMonth.slice(5)) - 1]} ${thisMonth.slice(0, 4)}`, total: 0, parts: new Map() };
  const sum = shown.reduce((t, r) => t + r.total, 0);
  const what = source
    ? `${shown.length} ${shown.length === 1 ? 'name' : 'names'} in ${esc(short(source.name))}`
    : `${shown.length} ${shown.length === 1 ? 'month' : 'months'}, ${specialList.length ? 'recurring' : 'all accounts'}`;
  const picker = `<div class="view-switch" role="group" aria-label="What the tiles show">${
    [['month', 'Month'], ...sources.map((s) => [s.id, short(s.name)])].map(([view, label]) =>
      `<button type="button" data-action="set-interest-tiles" data-view="${view}" aria-pressed="${view === interestTiles}">${esc(label)}</button>`).join('')}</div>`;
  // A row of cards that scrolls sideways: every card is wide enough to show all
  // of its figures, and a bigger amount still gets a wider card.
  const colour = tileColours();
  const top = shown.length ? shown[0].total : 1;
  const tiles = shown.map((t, i) => {
    const share = t.total / sum;
    const pct = `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
    const { bg, ink, figure, edge } = colour(i);
    return `<li class="tile-card" style="flex-basis:${Math.round(200 + 130 * t.total / top)}px;background:${bg};color:${ink};border-color:${edge};--figure:${figure}" aria-label="${esc(`${t.name}: ${money(t.total, base)} (${pct})`)}">
        <span class="tile-name">${esc(t.name)}</span>
        <span class="tile-foot"><span class="tile-amt">${money(t.total, base)}</span><span class="tile-pct">${pct}</span></span></li>`;
  }).join('');
  const cardHead = `<div class="card-head history-head"><h2>Interest split</h2><span class="muted">${what}</span>${picker}</div>`;
  // Months are ranked as a leaderboard and bonds compared as bars; the other accounts stay as tiles.
  if (!source) return `<div class="card" id="interestTiles">${cardHead}${monthBoardHtml(shown, now, sum, base, [...sources].sort((a, b) => a.id - b.id).map((s) => short(s.name)), specialList, specialSum)}</div>`;
  if (source && /bond/i.test(source.name)) return `<div class="card" id="interestTiles">${cardHead}${nameBarsHtml(source, base)}</div>`;
  return `<div class="card" id="interestTiles">${cardHead}
    <ul class="tile-row" tabindex="0" aria-label="Interest split, scrolls sideways">${tiles}</ul>
    <ul class="split-list"><li class="split-total"><span class="split-name">Total</span><span class="num split-amt">${money(sum, base)}</span><span class="muted num split-pct">100%</span></li></ul></div>`;
}
/** Months ranked by the interest they brought in: the best three on a podium, then the rest
 *  of the top ten, or all of them. The current
 *  month is highlighted, and listed at its own rank even when that is outside the top ten. */
/** Pixel fireworks behind the podium. Each burst is four small drawings shown one after another
 *  (style.css): a rocket climbing, the pop, the full bloom, and the sparks falling. */
const FIREWORKS = (() => {
  const px = (list) => list.map(([x, y, c]) => `<rect x="${x + 12}" y="${y + 12}" width="1" height="1"${c ? ` class="${c}"` : ''}/>`).join('');
  const ring = (r, c) => {   // eight arms; the slanted ones are shorter, so the burst is round
    const d = Math.round(r * 0.72);
    return [[r, 0], [-r, 0], [0, r], [0, -r], [d, d], [-d, d], [d, -d], [-d, -d]].map(([x, y]) => [x, y, c]);
  };
  const between = (r, c) => {   // eight more sparks in the gaps
    const far = Math.round(r * 0.92), near = Math.round(r * 0.4);
    return [[far, near], [far, -near], [-far, near], [-far, -near], [near, far], [near, -far], [-near, far], [-near, -far]].map(([x, y]) => [x, y, c]);
  };
  const frames = [
    [[0, 6], [0, 8], [0, 10, 'lite']],
    [[0, 0, 'lite'], ...ring(2), ...ring(4)],
    [[0, 0, 'lite'], ...ring(3, 'lite'), ...ring(5), ...ring(7), ...ring(9), ...between(8, 'alt')],
    [...ring(10), ...between(10, 'alt')].map(([x, y, c]) => [x, Math.min(y + 2, 12), c]),
  ];
  const art = frames.map((f, i) => `<g class="f${i + 1}">${px(f)}</g>`).join('');
  return `<li class="fireworks" role="presentation" aria-hidden="true">${[1, 2, 3, 4, 5, 6].map((n) => `<svg class="fw w${n}" viewBox="0 0 25 25" shape-rendering="crispEdges">${art}</svg>`).join('')}</li>`;
})();

/** Crisp pixel-art trees, animals, and gliding birds shared by the podium and Overview By year. */
const PIXEL_SCENE_SPRITES = (() => {
  const pal = {
    p: '#245b3e', g: '#358254', l: '#57b373', r: '#2c6a46', s: '#3e8c5a',
    t: '#7a4a2a', u: '#59331c',
    f: '#e0752f', h: '#f5a155', w: '#f4eee2', q: '#cfd4dc', k: '#e9a2b2',
    d: '#c28752', e: '#e8cda8', a: '#5c3b22',
    c: '#3c4654', m: '#637082', y: '#f2c14e', z: '#201a16',
    b: '#c8d6e5', n: '#8da2b8',
  };
  const svg = (rows, cls) => {
    const rects = [];
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length;) {
        let end = x + 1;
        while (end < row.length && row[end] === row[x]) end += 1;
        const col = pal[row[x]];
        if (col) rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${col}"/>`);
        x = end;
      }
    });
    return `<svg class="${cls}" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges" aria-hidden="true">${rects.join('')}</svg>`;
  };
  const left = [
    '......g.......................',
    '.....glg......................',
    '....pgllp.....................',
    '.....glg......................',
    '....pglgp.....................',
    '...pgllggp....................',
    '..ppgllggpp...................',
    '....pglgp.....................',
    '...pgllggp....................',
    '..pgllgglgp.....lll...........',
    '.pgglgggglgp...llggl..........',
    '....pglgp.....lgglggl.........',
    '...pglgggp...lggggglgl........',
    '..pgllgglgp..lgglggggp........',
    '.pgllgggglgp.pgggggggp........',
    'pgglgggggglgp.pggggpp.........',
    '..ppgglgggpp...pggp...........',
    '.....tu.........tu...f...f....',
    '.....tu.........tu...hf.fh....',
    '.....tu.........tu...fffff....',
    '.....tu...w.w...tu...ffzfz....',
    '.....tu...wkw...tu...fffww....',
    '.....tu..qwww...tu..wffffw....',
    '.....tu..qwwww..tu.wwfffww....',
    '.....tu..wwwww..tu.hffffww....',
    '.....tu..qwwq...tu..ffffff....',
    'rsrrsrrssrrssrrsrrssrrsrrssrrs',
    'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
  ];
  const right = [
    '.......................g......',
    '......................glg.....',
    '.....................llgp.....',
    '......................glg.....',
    '.....................pglgp....',
    '....................pggllgp...',
    '...................ppggllgpp..',
    '.....................pglgp....',
    '....................pggllgp...',
    '...........lll.....pglggllgp..',
    '..........lggll...pglgggglggp.',
    '.........lgglggl.....pglgp....',
    '........lglgggggl...pggglgp...',
    '........pgggglggl..pglggllgp..',
    '........pgggggggp.pglggggllgp.',
    '.........ppggggp.pglgggggglggp',
    '...........pggp...ppggglggpp..',
    '.a..a.......tu.........tu.....',
    '..aa........tu.........tu.....',
    '.dddd.......tu.........tu.....',
    '.zdde.......tu.........tu.....',
    '..dd........tu.c...c...tu.....',
    '..ddddd.w...tu.cc.cc...tu.....',
    '..deeeed....tu.cycyc...tu.....',
    '..d..d.d....tu.cmmmc.c.tu.....',
    '..a..a.a....tu.ccccc.c.tu.....',
    'srrssrrsrrssrrsrrssrrssrrsrrsr',
    'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
  ];
  const bird1 = [
    '.b.....b.',
    'bnn...nnb',
    '..nn.nn..',
    '...bbb...',
    '.........',
  ];
  const bird2 = [
    'b.......b',
    '.nn...nn.',
    '..nn.nn..',
    '...bbb...',
    '.........',
  ];
  return (
    svg(left, 'ps-side ps-left') +
    svg(right, 'ps-side ps-right') +
    svg(bird1, 'ps-bird b1') +
    svg(bird2, 'ps-bird b2')
  );
})();
const PODIUM_SCENE = `<li class="podium-scene" role="presentation" aria-hidden="true">${PIXEL_SCENE_SPRITES}</li>`;
const YB_SCENE = `<div class="yb-sky" aria-hidden="true">${PIXEL_SCENE_SPRITES}</div>`;

function monthBoardHtml(shown, now, sum, base, kinds, specials = [], specialSum = 0) {
  const dot = (name) => `k${Math.min(kinds.indexOf(name), 4)}`;   // each account keeps its own colour
  const TOP = 10;
  const ranked = shown.map((t, i) => ({ t, rank: i + 1 }));
  const listed = monthsAll ? ranked : ranked.slice(0, TOP);
  if (!listed.some(({ t }) => t === now)) listed.push(ranked.find(({ t }) => t === now) || { t: now, rank: null });
  const best = shown.length ? shown[0].total : 1;
  const shareOf = (t) => { const s = sum ? t.total / sum * 100 : 0; return `${s.toFixed(s < 10 ? 1 : 0)}%`; };
  const partsOf = (t) => [...t.parts].sort((a, b) => b[1] - a[1]);
  const mixOf = (t) => partsOf(t).map(([n, v]) => `<span class="${dot(n)}" style="flex-grow:${(v / t.total).toFixed(4)}"></span>`).join('');
  const step = ({ t, rank }) => `<li class="step s${rank}${t === now ? ' now' : ''}">
      <div class="step-top">${t === now ? '<span class="now-tag">This month</span>' : ''}<b>${esc(t.name)}</b><span class="num step-amt">${money(t.total, base)}</span></div>
      <div class="step-block"><span class="rank r${rank}">${rank}</span>
        <div class="step-split"><div class="mix" aria-hidden="true">${mixOf(t)}</div>
          ${partsOf(t).map(([n, v]) => `<div class="mix-line" title="${esc(n)}: ${(v / t.total * 100).toFixed(0)}% of ${esc(t.name)}"><span class="dot ${dot(n)}"></span><span class="mix-name">${esc(n)}</span><span class="num">${money(v, base)}</span></div>`).join('')}</div></div></li>`;
  const onShow = new Set(ranked.slice(0, 3).flatMap(({ t }) => [...t.parts.keys()]));
  const key = `<p class="podium-key" aria-hidden="true">${kinds.filter((k) => onShow.has(k)).map((k) => `<span><span class="dot ${dot(k)}"></span>${esc(k)}</span>`).join('')}</p>`;
  const onPodium = ranked.length >= 3 ? 3 : 0;   // with fewer months there is nothing to put on every step
  const row = ({ t, rank }, i) => {
    const parts = partsOf(t).map(([n, v]) => `<span class="part"><span class="dot ${dot(n)}"></span>${esc(n)} ${money(v, base)}</span>`).join(' ');
    const gap = rank === null || rank > (i + onPodium ? listed[i + onPodium - 1].rank : 0) + 1;   // ranks were skipped above this one
    return `<li class="${t === now ? 'now' : ''}${gap ? ' gap' : ''}"><span class="rank${rank && rank <= 3 ? ` r${rank}` : ''}">${rank ?? '–'}</span>
      <span class="board-name"><b>${esc(t.name)}</b>${t === now ? '<span class="now-tag">This month</span>' : ''}<span class="board-parts">${parts || 'Nothing received yet'}</span></span>
      <span class="split-track" aria-hidden="true"><span class="mix" style="width:${(t.total / best * 100).toFixed(1)}%">${mixOf(t)}</span></span>
      <span class="num split-amt">${money(t.total, base)}</span><span class="muted num split-pct">${shareOf(t)}</span></li>`;
  };
  const rows = listed.slice(onPodium);
  const specialHtml = specials.length ? `<section class="special-mentions" aria-label="Special mentions">
      <div class="special-head">
        <span class="special-star" aria-hidden="true">★</span>
        <strong>Special mentions</strong>
        <span class="muted">Months boosted by one-off tax refunds (excluded from ranking)</span>
      </div>
      <ul class="special-list">
        ${specials.map((m) => `<li>
          <div class="special-top"><b>${esc(m.name)}</b><span class="num special-amt">${money(m.grandTotal, base)}</span></div>
          <div class="special-sub">${[...m.specialParts].map(([n, v]) => `<span><span class="dot ${dot(n)}"></span>${esc(n)} ${money(v, base)}</span>`).join(' ')}${m.regularTotal > 0.005 ? ` <span class="muted">+ ${money(m.regularTotal, base)} regular</span>` : ''}</div>
        </li>`).join('')}
      </ul>
    </section>` : '';
  const totalName = specialSum > 0.005
    ? `Recurring total <span class="muted special-recon">· + ${money(specialSum, base)} tax refunds = ${money(sum + specialSum, base)}</span>`
    : 'Total';
  return `${onPodium ? `${key}<ol class="podium" aria-label="Top three months">${ranked.slice(0, 3).map(step).join('')}${FIREWORKS}${PODIUM_SCENE}</ol>` : ''}
    ${specialHtml}
    ${rows.length ? `<ol class="board" start="${onPodium + 1}">${rows.map(row).join('')}</ol>` : ''}
    ${shown.length > TOP ? `<div class="board-more"><button class="btn small" data-action="toggle-months" aria-expanded="${monthsAll}">${monthsAll ? `Show top ${TOP}` : `Show all ${shown.length} months`}</button></div>` : ''}
    <ul class="split-list"><li class="split-total"><span class="split-name">${totalName}</span><span class="num split-amt">${money(sum, base)}</span><span class="muted num split-pct">100%</span></li></ul>`;
}
function redrawInterestTiles() {
  const card = document.getElementById('interestTiles');
  if (state && card && document.body.dataset.page === 'interest') card.outerHTML = interestTilesHtml(INTEREST_MARKET);
}
let splitResize = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(splitResize); splitResize = requestAnimationFrame(redrawSplit); });

function yearsHtml(mk, base) {
  if (!mk.by_year.length) return '';
  const head = `<div class="card-head history-head"><h2>Dividends received by year</h2>
      <span class="muted">${mk.by_year.length} ${mk.by_year.length === 1 ? 'year' : 'years'} · ${money(mk.by_year.reduce((t, y) => t + y.total, 0), base)} in all</span>
      <button class="btn small with-icon" data-action="toggle-years" aria-expanded="${!yearsHidden}">${showHide(yearsHidden)}</button></div>`;
  if (yearsHidden) return `<div class="card">${head}</div>`;
  const open = mk.by_year.find((y) => y.year === openYear);
  const whole = (v) => Math.round(v).toLocaleString('en-US');
  const monthMax = open ? Math.max(...open.months, open.undated, 0) || 1 : 1;
  // Imported history is only partly dated: the rest of that year goes in one extra column.
  const undatedCol = open && open.undated > 0.5 ? `
      <div class="year-col undated" role="listitem" title="Received in ${open.year}, month not known">
        <span class="num year-val">${whole(open.undated)}</span>
        <div class="year-track"><div class="bar" style="height:${(open.undated / monthMax * 100).toFixed(1)}%"></div></div>
        <span class="year-label">Other</span></div>` : '';
  // Clicking a year's bar opens that year month by month underneath; clicking it again closes it.
  const monthsPanel = open ? `<div class="months-head"><h3>${open.year} by month <span class="months-unit">in ${esc(base)}, rounded</span></h3>
      <button class="btn small" data-action="toggle-year" data-year="${open.year}">Close</button></div>
    <div class="years months" role="list">${open.months.map((total, i) => `
      <div class="year-col ${total ? '' : 'none'}" role="listitem">
        <span class="num year-val">${total ? whole(total) : '—'}</span>
        <div class="year-track"><div class="bar" style="height:${(total / monthMax * 100).toFixed(1)}%"></div></div>
        <span class="year-label">${MONTHS[i]}</span></div>`).join('')}${undatedCol}</div>
    ${undatedCol ? `<p class="hint pad">"Other" is money received in ${open.year} before tracking began, in months the imported history does not show.</p>` : ''}` : '';
  return `<div class="card">${head}
    ${stripsHtml(mk.by_year, base, true)}
    ${open ? monthsPanel : '<p class="hint pad">Click any year row to expand its monthly breakdown.</p>'}</div>`;
}

/** One strip of months per year, newest year on top, stronger for bigger months. `years`:
 *  [{ year, months: [12 amounts], undated, total }]. With `clickable`, a year opens its months. */
function stripsHtml(years, base, clickable = false) {
  const sorted = [...years].sort((a, b) => b.year - a.year);
  const byYear = new Map(years.map((y) => [y.year, y.total]));
  const hasOther = years.some((y) => (y.undated || 0) > 0.5);
  const cellMax = Math.max(...years.flatMap((y) => [...y.months, hasOther ? y.undated || 0 : 0]), 0) || 1;
  const yearMax = Math.max(...years.map((y) => y.total), 0) || 1;
  const curYM = state.today.slice(0, 7);
  let peakMonth = null;
  const activeVals = [];
  for (const y of sorted) {
    y.months.forEach((v, k) => {
      if (v > 0.005) {
        activeVals.push(v);
        if (!peakMonth || v > peakMonth.val) peakMonth = { label: `${MONTHS[k]} ${y.year}`, val: v };
      }
    });
  }
  const avgMo = activeVals.length ? activeVals.reduce((t, v) => t + v, 0) / activeVals.length : 0;
  const compact = (v) => {
    if (base === 'INR' && v >= 1e5) return `${(v / 1e5).toFixed(v >= 1e6 ? 0 : 1)}L`;
    if (base !== 'INR' && v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (v >= 10000) return `${Math.round(v / 1000)}k`;
    if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return String(Math.round(v));
  };
  const cell = (v, label, ym) => {
    const isCur = ym === curYM;
    if (v <= 0.005) {
      return `<span class="strip-cell none${isCur ? ' now' : ''}" title="${esc(label)}: ${esc(money(0, base))}"><span class="strip-val">·</span></span>`;
    }
    const lvl = Math.pow(v / cellMax, 0.72).toFixed(3);
    const barW = Math.max(14, Math.round((v / cellMax) * 100));
    const isPeak = v >= cellMax - 0.005;
    return `<span class="strip-cell${isPeak ? ' peak' : ''}${isCur ? ' now' : ''}" style="--lvl:${lvl}" title="${esc(label)}: ${esc(money(v, base))}${isPeak ? ' (Best month)' : ''}"><span class="strip-val">${compact(v)}</span><i class="strip-bar" style="width:${barW}%"></i></span>`;
  };
  const cols = `style="grid-template-columns:repeat(${12 + (hasOther ? 1 : 0)},1fr)"`;
  const yoyBadge = (y) => {
    const prev = byYear.get(y.year - 1);
    if (!prev || prev <= 0.005) return '';
    const pct = Math.round(((y.total - prev) / prev) * 100);
    const up = pct >= 0;
    return `<span class="strip-yoy ${up ? 'up' : 'down'}">${up ? '+' : '−'}${Math.abs(pct)}%</span>`;
  };
  const inside = (y) => `<span class="strip-year">${y.year}${clickable ? '<span class="strip-chev" aria-hidden="true">›</span>' : ''}</span>
        <span class="strip-cells" ${cols}>${y.months.map((m, k) => cell(m, `${MONTHS[k]} ${y.year}`, `${y.year}-${String(k + 1).padStart(2, '0')}`)).join('')}${hasOther ? cell(y.undated || 0, `${y.year}, month not known`, '') : ''}</span>
        <span class="strip-end"><span class="num strip-total">${money(y.total, base)}</span>
          <span class="strip-meta"><span class="strip-ybar" aria-hidden="true"><i style="width:${(y.total / yearMax * 100).toFixed(1)}%"></i></span>${yoyBadge(y)}</span></span>`;
  const summaryParts = [];
  if (peakMonth) summaryParts.push(`<span>Best month: <b>${esc(peakMonth.label)}</b> (${money(peakMonth.val, base)})</span>`);
  if (activeVals.length > 1) summaryParts.push(`<span>Avg <b>${money(avgMo, base)}</b> / active mo</span>`);
  const foot = `<div class="strip-foot">
      <div class="strip-summary">${summaryParts.join('')}</div>
      <div class="strip-legend" aria-hidden="true"><span>Less</span><i class="strip-sw none"></i><i class="strip-sw" style="--lvl:0.25"></i><i class="strip-sw" style="--lvl:0.55"></i><i class="strip-sw" style="--lvl:0.8"></i><i class="strip-sw peak"></i><span>More</span></div>
    </div>`;
  return `<div class="strips">
      <div class="strip-row strip-head" aria-hidden="true"><span></span>
        <span class="strip-cells" ${cols}>${MONTHS.map((m) => `<span class="strip-m"><span class="m-long">${m}</span><span class="m-short">${m[0]}</span></span>`).join('')}${hasOther ? '<span class="strip-m" title="Month not known"><span class="m-long">Other</span><span class="m-short">?</span></span>' : ''}</span><span></span></div>
      ${sorted.map((y) => (clickable ? `
      <button type="button" class="strip-row" data-action="toggle-year" data-year="${y.year}" aria-expanded="${y.year === openYear}"
          aria-label="${y.year}: ${money(y.total, base)}. ${y.year === openYear ? 'Hide the months' : 'Show month by month'}">${inside(y)}</button>` : `
      <div class="strip-row" role="img" aria-label="${y.year}: ${money(y.total, base)}. ${y.months.map((m, k) => (m > 0.005 ? `${MONTHS[k]} ${money(m, base)}` : '')).filter(Boolean).join(', ')}">${inside(y)}</div>`)).join('')}
      ${foot}</div>`;
}

/** Payments ({ paid_on: 'YYYY-MM-DD', amount }) grouped into years of twelve months, oldest year first. */
function paymentsByYear(payments) {
  const years = new Map();
  for (const p of payments) {
    const year = Number(p.paid_on.slice(0, 4));
    if (!years.has(year)) years.set(year, { year, months: Array(12).fill(0), undated: 0, total: 0 });
    const y = years.get(year);
    y.months[Number(p.paid_on.slice(5, 7)) - 1] += p.amount;
    y.total += p.amount;
  }
  return [...years.values()].sort((a, b) => a.year - b.year);
}

function renderDetail() {
  const c = state.companies.find((x) => x.id === openCompanyId);
  if (!c) { closeDetail(); return; }
  const today = state.today;
  const canRefresh = Boolean(c.source);
  const statusBadge = (d) => {
    if (d.status === 'received') return '<span class="badge ok">Received</span>';
    if (d.status === 'estimated') return '<span class="badge dash">Your estimate</span>';
    if (d.status === 'upcoming') return `<span class="badge soon">${d.stage === 'pay' ? 'Awaiting payment' : 'Upcoming'}</span>`;
    return '<span class="badge">Not held</span>';
  };
  $('#detail').innerHTML = `
    <div class="detail-head">
      <div><h2>${esc(c.name)}</h2>
        <div class="muted">${hasSymbol(c) ? esc(c.symbol) + ' · ' : ''}${c.market === 'IN' ? 'India' : 'International'} · ${esc(c.currency)}</div></div>
      <div class="row">
        ${READ_ONLY ? '' : `${canRefresh ? '<button class="btn small" data-action="refresh">Fetch latest dividends</button>' : ''}
        <button class="btn small danger" data-action="delete-company">Remove company</button>`}
        <button class="btn small" data-action="close-dialog">Close</button>
      </div>
    </div>
    <div class="detail-stats">
      <div><b>${qty(c.shares)}</b><span>Shares owned</span></div>
      <div><b>${money(c.earned, c.currency)}</b><span>Total dividends earned${c.currency !== c.display_currency ? ` (${money(c.earned_display, c.display_currency)})` : ''}</span></div>
      <div><b>${money(c.earned_12m, c.currency)}</b><span>Earned in last 12 months</span></div>
      <div><b>${c.next ? fmtDate(c.next.event_date) : '—'}</b><span>Next ${c.next && c.next.stage === 'pay' ? 'payment' : 'ex-date'}${c.next && c.next.estimated ? ' (estimated)' : ''}</span></div>
    </div>
    <p class="hint">${c.source
      ? `Dividends are fetched automatically from ${esc(c.source)}${c.last_fetched ? ` · last checked ${esc(c.last_fetched.replace('T', ' '))}` : ''}.`
      : 'Not linked to a data source: enter this company\'s dividends below, or remove it and add it again to pick a listing.'}</p>
    ${c.last_error ? `<p class="fresh-error">The last check failed (${esc(c.last_error)}), so these dividends may be out of date.</p>` : ''}
    ${c.history.length ? `<div class="subcard"><h3>Received before tracking began</h3>
      <p class="hint">Yearly totals as they reached your accounts, from your brokers' records. Included in the totals above.</p>
      <div class="hist-years">${Object.entries(c.history.reduce((t, h) => ({ ...t, [h.year]: (t[h.year] || 0) + h.amount }), {})).map(([y, a]) => `<div><span>${y}</span><b>${money(a, c.display_currency)}</b></div>`).join('')}</div>
    </div>` : ''}

    ${READ_ONLY ? '' : `<div class="subcard">
      <h3>Shares</h3>
      <form id="sharesForm">
        <label>Shares you own now <input name="shares" type="number" min="0" step="any" required value="${c.shares}"></label>
        <button class="btn small primary">Update</button>
      </form>
      <p class="hint pad">A new count applies to dividends that go ex-dividend after today. Earlier dividends keep the count you held then${c.lots.length ? `; tracking started ${fmtDate(c.lots[0].trade_date)}` : ''}.</p>
    </div>`}

    <div class="subcard">
      <h3>Dividend history</h3>
      ${READ_ONLY ? '' : `<form id="divForm">
        <label>Ex-dividend date ${dateField('div-ex', '', '', '', { name: 'ex_date', label: 'Ex-dividend date' })}</label>
        <label>Payment date (optional) ${dateField('div-pay', '', '', '', { name: 'pay_date', label: 'Payment date', optional: true })}</label>
        <label>Per share (${esc(c.currency)}) <input name="amount" type="number" min="0" step="any" required></label>
        <label class="check"><input name="estimated" type="checkbox"> My estimate (not declared yet)</label>
        <button class="btn small primary">Add dividend</button>
      </form>`}
      ${c.dividends.length ? `<div class="tablewrap"><table><thead><tr><th>Ex-date</th><th>Payment date</th><th class="num">Per share</th>
          <th class="num">Shares held</th><th class="num">Total</th><th>Status</th>${READ_ONLY ? '' : '<th></th>'}</tr></thead>
        <tbody>${c.dividends.map((d) => `<tr><td>${fmtDate(d.ex_date)}</td><td>${fmtDate(d.pay_date)}</td>
          <td class="num">${d.shares == null ? '—' : d.amount ? perShare(d.amount, c.currency) : 'To be announced'}</td><td class="num">${qty(d.shares)}</td>
          <td class="num">${d.status === 'not_held' || !d.amount ? '—' : (d.status === 'received' ? receivedParts(d, c).amount : money(d.total, c.currency))}${
            d.status === 'received' && receivedParts(d, c).note ? `<span class="sub">${receivedParts(d, c).note}</span>` : ''}</td>
          <td>${statusBadge(d)}${READ_ONLY ? '' : `${d.status === 'upcoming' && d.stage === 'pay'
            ? ` <button class="btn small" data-action="mark-received" data-id="${d.id}">Mark received</button>` : ''}${d.status === 'received'
            ? ` <button class="btn small" data-action="mark-received" data-id="${d.id}">Edit amount</button>` : ''}`}</td>
          ${READ_ONLY ? '' : `<td class="num"><button class="btn link" data-action="delete-dividend" data-id="${d.id}">Delete</button></td>`}</tr>`).join('')}
        </tbody></table></div>` : `<p class="empty">${READ_ONLY ? 'No dividends recorded yet.' : 'No dividends recorded yet. Add one above.'}</p>`}
    </div>`;
}

// ---------------------------------------------------------------- dialogs & actions

function openDetail(id) {
  openCompanyId = id;
  renderDetail();
  const dlg = $('#detailDialog');
  if (!dlg.open) dlg.showModal();
}
function closeDetail() {
  openCompanyId = null;
  if ($('#detailDialog').open) $('#detailDialog').close();
}

/** Indian companies are always in INR; international ones default to SEK. */
function syncCurrency() {
  const form = $('#addForm');
  const indian = form.market.value === 'IN';
  if (indian) form.currency.value = 'INR';
  else if (!currencyTouched) form.currency.value = 'SEK';
  form.currency.disabled = indian;
}

function clearPick() {
  const form = $('#addForm');
  form.symbol.value = '';
  form.auto_symbol.value = '';
  form.provider.value = '';
}

function openAdd() {
  const form = $('#addForm');
  form.reset();
  currencyTouched = false;
  searchedFor = null;
  form.currency.innerHTML = COMPANY_CURRENCIES.map((c) => `<option>${c}</option>`).join('');
  syncCurrency();
  form.symbol.value = '';
  form.auto_symbol.value = '';
  form.provider.value = '';
  $('#searchResults').innerHTML = '';
  $('#addDialog').showModal();
  placePanels();
}

let receiveDefaults = {};   // suggested amount per currency for the open "received" dialog

/** How a received dividend's amount reads: as you entered it, with the pre-tax figure when it differs. */
function receivedParts(d, c) {
  if (d.received_currency) {
    return { amount: money(d.received_amount, d.received_currency), note: d.shares == null ? '' : `before tax ${money(d.gross, c.currency)}` };
  }
  return {
    amount: money(d.total, c.currency),
    note: Math.abs(d.total - d.gross) > 0.005 ? `before tax ${money(d.gross, c.currency)}` : '',
  };
}

/** Ask what was actually received (after tax) and when, for a new or an already received dividend. */
/** Dialog for a dividend that was already paid: company, date and the amount that arrived. */
function openPast() {
  const companies = state.companies.filter((c) => c.market === activeMarket).sort((a, b) => a.name.localeCompare(b.name));
  if (!companies.length) { toast('Add a company first.'); return; }
  const form = $('#pastForm');
  form.innerHTML = `<h2>Add a past dividend</h2>
    <p class="hint">For money that has already reached your account. It is saved as received and counted in your totals.</p>
    <label>Company <select name="company_id" required>${companies.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Date received ${dateField('past-pay', state.today, state.today, '', { name: 'pay_date' })}</label>
    <label>Amount received
      <span class="row"><input name="amount_received" type="number" min="0" step="any" required inputmode="decimal" placeholder="0.00">
        <select name="received_currency" aria-label="Currency of the amount received"></select></span></label>
    <p class="hint">What actually arrived, after tax.</p>
    <label>Shares held then (optional) <input name="shares" type="number" min="0" step="any"></label>
    <p class="hint">If you don't know, leave this empty. The dividend still counts in your totals, but not in next year's estimates.</p>
    <label>Ex-dividend date (optional) ${dateField('past-ex', '', state.today, '', { name: 'ex_date', label: 'Ex-dividend date', optional: true })}</label>
    <p class="hint">If you leave this empty, the day before the date received is used.</p>
    <p class="hint" id="pastWarn" hidden></p>
    <div class="dialog-actions">
      <button type="button" class="btn" data-action="close-dialog">Cancel</button>
      <button type="submit" class="btn primary">Save</button>
    </div>`;
  syncPastCompany();
  syncDateFields(form);
  $('#pastDialog').showModal();
}
/** Currency choices, share count and the double-counting note follow the chosen company. */
function syncPastCompany() {
  const form = $('#pastForm');
  const c = state.companies.find((x) => x.id === Number(form.company_id.value));
  if (!c) return;
  const base = c.display_currency || state.markets[c.market].currency;
  const choices = base !== c.currency ? [base, c.currency] : [c.currency];
  form.received_currency.innerHTML = choices.map((x) => `<option>${x}</option>`).join('');
  form.received_currency.hidden = choices.length === 1;
  form.shares.value = c.shares || '';
  const years = [...new Set((c.history || []).map((h) => h.year))].sort();
  const warn = $('#pastWarn');
  warn.hidden = !years.length;
  warn.textContent = years.length ? `${c.name} already has imported yearly totals for ${years.join(', ')}. A dividend you add in those years would be counted twice.` : '';
}

function openReceive(dividendId) {
  const c = state.companies.find((x) => x.dividends.some((d) => d.id === dividendId));
  if (!c) return;
  const d = c.dividends.find((x) => x.id === dividendId);
  const form = $('#receiveForm');
  const already = d.status === 'received';
  $('#receiveTitle').textContent = `${already ? 'Edit' : 'Mark'} dividend received · ${c.name}`;
  $('#receiveInfo').textContent = d.shares == null ? `Share count not recorded · ex-date ${fmtDate(d.ex_date)}` : `Before tax: ${perShare(d.amount, c.currency)} × ${qty(d.shares)} shares = ${money(d.gross, c.currency)} · ex-date ${fmtDate(d.ex_date)}`;
  $('#receiveAmountLabel').textContent = 'Amount received';
  form.dividend_id.value = d.id;
  // International holdings usually reach the account already converted, so the
  // amount can be given in the market currency (SEK) or the company's own.
  const base = c.display_currency;
  const choices = base !== c.currency ? [base, c.currency] : [c.currency];
  const sel = form.received_currency;
  sel.innerHTML = choices.map((x) => `<option>${x}</option>`).join('');
  sel.hidden = choices.length === 1;
  const round = (v) => (v == null ? '' : Number(v.toFixed(2)));
  // What to show for each currency: what you entered before, else the pre-tax figure.
  const entered = already && d.received_amount != null ? (d.received_currency || c.currency) : null;
  receiveDefaults = {
    [c.currency]: round(entered === c.currency ? d.received_amount : (already && !entered ? d.total : d.gross)),
    [base]: round(entered === base ? d.received_amount : (base === c.currency ? d.gross : d.gross_display)),
  };
  sel.value = entered || (already ? c.currency : base);
  form.amount_received.value = receiveDefaults[sel.value];
  // No min/max on the field itself: with those, the browser rejects the date
  // half-way through typing (changing the day before the month) and then
  // silently refuses to save. The range is checked when you press Save instead.
  form.dataset.exDate = d.ex_date;
  form.pay_date.value = d.pay_date && d.pay_date <= state.today ? d.pay_date : state.today;
  // The calendar offers any day up to today, earlier months included.
  const dateBox = form.querySelector('.datefield');
  dateBox.dataset.min = '';
  dateBox.dataset.max = state.today;
  syncDateFields(form);
  $('#receiveDialog').showModal();
  form.amount_received.select();
}

/** The password for a hosted copy: set on the Mac, changed there or (with the current one) on the hosted copy. */
async function renderAuth() {
  const section = $('#authSection');
  let info;
  try { info = await api('GET', '/api/auth'); } catch { section.hidden = true; return; }
  section.hidden = false;
  const devices = `${info.devices} ${info.devices === 1 ? 'device is' : 'devices are'} signed in`;
  const status = info.hosted
    ? `You are signed in on this device. ${devices}.`
    : info.password_set
      ? `A password is set. It is asked for when the tracker runs as a hosted copy on the internet; this Mac never asks for it. ${devices}.`
      : 'No password yet. It is what protects the tracker when it runs as a hosted copy on the internet. This Mac never asks for it.';
  $('#authDetails').innerHTML = `
    <p class="hint">${status}</p>
    ${info.hosted ? '<label>Current password<input id="authCurrent" type="password" autocomplete="current-password"></label>' : ''}
    <label>${info.password_set ? 'New password' : 'Password'} (at least ${info.min_length} characters)
      <input id="authNew" type="password" autocomplete="new-password"></label>
    <label>Repeat it<input id="authRepeat" type="password" autocomplete="new-password"></label>
    <div class="auth-actions">
      <button type="button" class="btn small" data-action="auth-set">${info.password_set ? 'Change password' : 'Set password'}</button>
      ${info.hosted ? '<button type="button" class="btn small" data-action="auth-signout">Sign out</button>' : ''}
      ${info.password_set && info.devices ? '<button type="button" class="btn small" data-action="auth-signout-all">Sign out all devices</button>' : ''}
      ${info.password_set && !info.hosted ? '<button type="button" class="btn small" data-action="auth-remove">Remove password</button>' : ''}
    </div>`;
}

/** iPhone access: only offered on the Mac itself, never to a connected phone. */
async function renderPhone() {
  const section = $('#phoneSection');
  let info;
  try { info = await api('GET', '/api/phone'); } catch { section.hidden = true; return; }
  section.hidden = false;
  $('#phoneToggle').checked = info.enabled;
  if (!info.enabled) {
    $('#phoneDetails').innerHTML = '<p class="hint">Off. Only this Mac can open the tracker.</p>';
    return;
  }
  $('#phoneDetails').innerHTML = `
    <ol class="phone-steps">
      <li>On your iPhone, on the same Wi-Fi, open Safari and go to
        ${info.addresses.map((a) => `<code>${esc(a)}</code>`).join(' or ') || 'this Mac\'s address'}</li>
      <li>Enter this code: <strong class="pair-code">${esc(info.code)}</strong></li>
      <li>Tap Share, then "Add to Home Screen". Open it from the new icon and enter the code once more there.</li>
    </ol>
    <p class="hint">${(info.away || []).length
      ? `<strong>Away from home:</strong> with Tailscale switched on on the iPhone, use ${info.away.map((x) => `<code>${esc(x)}</code>`).join(' or ')} instead. Add that one to the Home Screen and it works at home too.`
      : 'To use it away from home, install Tailscale on this Mac and on the iPhone and sign in to the same account on both; a second address then appears here.'}</p>
    <p class="hint">${info.devices} ${info.devices === 1 ? 'device is' : 'devices are'} paired. The Mac must be on with the tracker running.
      ${info.running ? '' : '<strong>Phone access could not start; try switching it off and on.</strong>'}</p>
    <button type="button" class="btn small" data-action="phone-reset">New code and unpair all devices</button>`;
}

/** Encrypted static web snapshot: only offered on the Mac itself. */
async function renderSnapshot() {
  const section = $('#snapshotSection');
  if (!section) return;
  let info;
  try { info = await api('GET', '/api/snapshot'); } catch { section.hidden = true; return; }
  section.hidden = false;
  const parts = [];
  if (info.published_at) parts.push(`Last published ${when(info.published_at)}`);
  if (info.exported_at) parts.push(`exported ${when(info.exported_at)}`);
  const status = parts.length
    ? `${parts.join(' · ')}.`
    : 'Not published yet. Data is encrypted on this Mac before leaving.';
  const link = info.url
    ? `<p class="hint">iPhone link: <a href="${esc(info.url)}" target="_blank" rel="noopener">${esc(info.url)}</a></p>`
    : '';
  const pwHint = info.password_set
    ? (info.exists
      ? 'Enter your password to refresh your data too, or leave it blank to publish UI updates only. Reusing the same password lets remembered iPhones unlock automatically.'
      : 'Reuse the same password so remembered iPhones unlock updates automatically. Pick a new password to lock out old devices.')
    : `Choose a password (at least ${info.min_length} characters). Data is encrypted locally before leaving this Mac.`;
  $('#snapshotDetails').innerHTML = `
    <p class="hint">${status}</p>
    ${link}
    <p class="hint">${pwHint}</p>
    <label>Snapshot password<input id="snapPw" type="password" autocomplete="new-password"></label>
    <label>Repeat it<input id="snapRepeat" type="password" autocomplete="new-password"></label>
    <label>GitHub Pages repository<input id="snapRepo" type="url" autocomplete="off" placeholder="https://github.com/you/passive-income-view.git" value="${esc(info.repo || '')}"></label>
    <div class="auth-actions">
      <button type="button" class="btn small primary" data-action="publish-snapshot">Export &amp; publish</button>
      <button type="button" class="btn small" data-action="export-snapshot">Export locally only</button>
    </div>
    <p class="hint">Open the iPhone link in Safari, unlock once with "Remember on this device", then tap Share → "Add to Home Screen".</p>`;
}

function openSettings() {
  renderThemes();
  if (!READ_ONLY) {
    const form = $('#settingsForm');
    form.alert_days.value = state.settings.alert_days;
    form.notifications.checked = state.settings.notifications;
    renderPhone().then(placePanels);
    renderAuth().then(placePanels);
    renderSnapshot().then(placePanels);
  }
  $('#settingsDialog').showModal();
  placePanels();
}

async function doSearch() {
  const form = $('#addForm');
  const q = form.name.value.trim();
  const box = $('#searchResults');
  if (!q) return;
  searchedFor = q;
  box.innerHTML = '<span class="hint">Searching…</span>';
  try {
    const { results } = await api('GET', `/api/search?market=${form.market.value}&q=${encodeURIComponent(q)}`);
    box.innerHTML = results.length
      ? '<span class="hint">Pick the matching listing so its dividends can be fetched:</span>' + results.map((r, i) => `
      <button type="button" class="result" data-action="pick-result" data-index="${i}">
        <strong>${esc(r.name)}</strong> ${esc(r.symbol)}
        <span class="sym">${esc(r.region)} · ${esc(r.currency)}</span></button>`).join('')
      : '<span class="hint">No match found. Press "Add company" again to add it without automatic dividends.</span>';
    box._results = results;
  } catch (err) {
    box.innerHTML = `<span class="hint">${esc(err.message)} Press "Add company" again to add it without automatic dividends.</span>`;
  }
}

function pickResult(index) {
  const r = $('#searchResults')._results[index];
  const form = $('#addForm');
  form.symbol.value = r.symbol;
  form.name.value = r.name;
  form.auto_symbol.value = r.id;
  form.provider.value = r.provider;
  if (COMPANY_CURRENCIES.includes(r.currency)) { form.currency.value = r.currency; currencyTouched = true; }
  syncCurrency();
  $('#searchResults').innerHTML = `<span class="hint">Selected ${esc(r.name)} (${esc(r.region)}). Its dividends will be fetched automatically.</span>`;
}

// Notifications and settings close on a click outside. The add-company form does
// not, so a stray click cannot throw away what was typed: it closes on Cancel or Esc.
for (const [panel] of HEADER_PANELS) if (panel !== '#addDialog') $(panel).addEventListener('click', (e) => {
  // Close on a click outside the panel (the backdrop reports the dialog as target).
  const r = e.currentTarget.getBoundingClientRect();
  const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  if (e.target === e.currentTarget && outside) e.currentTarget.close();
});

document.addEventListener('click', async (e) => {
  if (e.target.closest('.shares-input')) return;   // editing a share count, not opening the row
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = Number(el.dataset.id);
  switch (el.dataset.action) {
    case 'open-add': openAdd(); break;
    case 'open-settings': openSettings(); break;
    case 'lock-snapshot':
      if (typeof window.__lockSnapshot === 'function') window.__lockSnapshot();
      break;
    case 'publish-snapshot': {
      const pw = $('#snapPw').value;
      const repo = $('#snapRepo').value.trim();
      if (pw && pw !== $('#snapRepeat').value) { toast('The two passwords do not match'); break; }
      const label = el.textContent;
      el.disabled = true;
      el.textContent = 'Publishing…';
      try {
        const res = await api('POST', '/api/snapshot/publish', { password: pw, repo });
        await renderSnapshot();
        placePanels();
        toast(res.data_updated ? 'Encrypted snapshot (data + UI) published to GitHub Pages' : 'Latest UI published to GitHub Pages (enter password to refresh data too)', true);
      } catch (err) { toast(err.message); el.disabled = false; el.textContent = label; }
      break;
    }
    case 'export-snapshot': {
      const pw = $('#snapPw').value;
      if (pw !== $('#snapRepeat').value) { toast('The two passwords do not match'); break; }
      el.disabled = true;
      try {
        const res = await api('POST', '/api/snapshot/export', { password: pw });
        await renderSnapshot();
        placePanels();
        toast(`Encrypted snapshot exported (${res.exported_at.replace('T', ' ')})`, true);
      } catch (err) { toast(err.message); el.disabled = false; }
      break;
    }
    case 'auth-set': {
      const fresh = $('#authNew').value;
      if (fresh !== $('#authRepeat').value) { toast('The two passwords do not match'); break; }
      try {
        await api('POST', '/api/auth/password', { new: fresh, current: $('#authCurrent')?.value });
        await renderAuth();
        toast('Password saved. Other devices have to sign in again');
      } catch (err) { toast(err.message); }
      break;
    }
    case 'auth-signout':
      try { await api('POST', '/api/logout'); location.reload(); } catch (err) { toast(err.message); }
      break;
    case 'auth-signout-all':
      try { await api('POST', '/api/auth/signout-all'); await renderAuth(); toast('Every device was signed out'); }
      catch (err) { toast(err.message); }
      break;
    case 'auth-remove':
      if (!confirm('Remove the password? A hosted copy stays closed until a new one is set.')) break;
      try { await api('POST', '/api/auth/remove'); await renderAuth(); toast('Password removed'); }
      catch (err) { toast(err.message); }
      break;
    case 'phone-reset':
      try { await api('POST', '/api/phone/reset'); await renderPhone(); toast('New code set. Paired devices were removed'); }
      catch (err) { toast(err.message); }
      break;
    case 'set-theme': {
      const theme = el.dataset.themeId;
      applyTheme(theme);   // show it at once; saved in the background
      themePickedAt = Date.now();
      state.settings.theme = theme;
      renderThemes();
      placePanels();
      if (!READ_ONLY) api('POST', '/api/settings', { theme }).catch((err) => toast(err.message));
      break;
    }
    case 'dismiss-dividend':
      run(() => api('POST', `/api/dividends/${id}/dismiss`), 'Removed. This dividend will not be counted');
      break;
    case 'mark-received': openReceive(id); break;
    case 'add-past-dividend': openPast(); break;
    case 'toggle-year':
      openYear = openYear === Number(el.dataset.year) ? null : Number(el.dataset.year);
      render();
      break;
    case 'delete-income-source': {
      const src = state.income.find((x) => x.id === id);
      if (src && await askConfirm(`Remove ${src.name}?`, `This also removes the ${src.payments.length} ${src.payments.length === 1 ? 'payment' : 'payments'} recorded for it. This cannot be undone.`, 'Remove')) {
        run(() => api('DELETE', `/api/income/sources/${id}`), `${src.name} removed`);
      }
      break;
    }
    case 'edit-income-payment':
      editingPayment = id;
      render();
      $(`#interestPage input[form="edit-pay-${id}"][name="amount"]`)?.focus();
      break;
    case 'cancel-edit-income-payment':
      editingPayment = null;
      render();
      break;
    case 'delete-income-payment':
      {
      const pay = state.income.flatMap((x) => x.payments).find((p) => p.id === id);
      const what = pay ? `${money(pay.amount, state.markets[INTEREST_MARKET].currency)} received on ${fmtDate(pay.paid_on)}${pay.item ? ` (${pay.item})` : ''}. ` : '';
      if (await askConfirm('Delete this entry?', `${what}This cannot be undone.`, 'Delete')) {
        run(() => api('DELETE', `/api/income/payments/${id}`), 'Payment deleted');
      }
      break;
    }
    case 'toggle-split':
      splitHidden = !splitHidden;
      try { localStorage.setItem('splitHidden', splitHidden ? '1' : '0'); } catch { /* storage unavailable */ }
      render();
      break;
    case 'toggle-months':
      monthsAll = !monthsAll;
      redrawInterestTiles();
      break;
    case 'set-interest-tiles':
      interestTiles = el.dataset.view === 'month' ? 'month' : Number(el.dataset.view);
      redrawInterestTiles();
      break;
    case 'set-split-year':
      splitYear = el.dataset.year ? Number(el.dataset.year) : null;
      render();
      break;
    case 'toggle-years':
      yearsHidden = !yearsHidden;
      try { localStorage.setItem('yearsHidden', yearsHidden ? '1' : '0'); } catch { /* storage unavailable */ }
      render();
      break;
    case 'open-cell': {
      const next = { source: Number(el.dataset.id), name: el.dataset.name || null, month: el.dataset.month || null };
      const same = openCell && openCell.source === next.source && openCell.name === next.name && openCell.month === next.month;
      openCell = same ? null : next;
      editingPayment = null;
      render();
      if (!same) document.querySelector('.cell-entries')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      break;
    }
    case 'close-cell':
      openCell = null;
      editingPayment = null;
      render();
      break;
    case 'toggle-entries':
      if (entriesHidden.has(id)) entriesHidden.delete(id); else entriesHidden.add(id);
      try { localStorage.setItem('entriesHidden', JSON.stringify([...entriesHidden])); } catch { /* storage unavailable */ }
      // An entry being edited in a list that is now folded away is no longer being edited.
      if (state.income.find((x) => x.id === id)?.payments.some((p) => p.id === editingPayment)) editingPayment = null;
      render();
      break;
    case 'open-history-cell': {
      const next = { company: el.dataset.company ? Number(el.dataset.company) : null, month: el.dataset.month || null };
      const same = historyCell && historyCell.company === next.company && historyCell.month === next.month;
      historyCell = same ? null : next;
      render();
      if (!same) document.querySelector('#historyHome .cell-entries')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      break;
    }
    case 'close-history-cell':
      historyCell = null;
      render();
      break;
    case 'toggle-history':
      historyHidden = !historyHidden;
      try { localStorage.setItem('historyHidden', historyHidden ? '1' : '0'); } catch { /* storage unavailable */ }
      render();
      break;
    case 'set-upcoming-view':
      upcomingView = el.dataset.view;
      try { localStorage.setItem('upcomingView', upcomingView); } catch { /* storage unavailable */ }
      render();
      break;
    case 'open-notifications': openNotifications(); break;
    case 'open-notification':
      $('#notifDialog').close();
      if (state.companies.some((c) => c.id === id)) openDetail(id);
      break;
    case 'clear-notifications':
      if (await run(() => api('POST', '/api/notifications/clear'))) renderNotifications();
      break;
    case 'close-dialog':
      if (el.closest('#detailDialog')) closeDetail(); else el.closest('dialog').close();
      break;
    case 'open-company': openDetail(id); break;
    case 'set-market':
      activeMarket = el.dataset.market;
      historyCell = null;
      try { localStorage.setItem('market', activeMarket); } catch { /* storage unavailable */ }
      render();
      break;
    case 'search': doSearch(); break;
    case 'pick-result': pickResult(Number(el.dataset.index)); break;
    case 'delete-dividend': run(() => api('DELETE', `/api/dividends/${id}`), 'Dividend deleted'); break;
    case 'delete-company': {
      const c = state.companies.find((x) => x.id === openCompanyId);
      if (c && await askConfirm(`Remove ${c.name}?`, 'All of its dividend history is removed too. This cannot be undone.', 'Remove')) {
        const cid = openCompanyId;
        closeDetail();
        run(() => api('DELETE', `/api/companies/${cid}`), `${c.name} removed`);
      }
      break;
    }
    case 'refresh': {
      el.disabled = true;
      el.textContent = 'Fetching…';
      let count = 0;
      const ok = await run(async () => { count = (await api('POST', `/api/companies/${openCompanyId}/refresh`)).count; });
      if (ok) toast(`Fetched ${count} dividends`);
      break;
    }
    case 'check-now': {
      el.disabled = true;
      el.textContent = 'Checking…';
      let result = null;
      const ok = await run(async () => { result = await api('POST', '/api/refresh-all'); });
      if (ok) {
        toast(result.failed
          ? `${result.failed} of ${result.checked} companies could not be checked`
          : `Checked all ${result.checked} companies`);
      }
      break;
    }
    case 'test-notify':
      try { await api('POST', '/api/notify-test'); toast('Test notification sent'); } catch (err) { toast(err.message); }
      break;
  }
});

// Share counts can be changed straight in the companies table: type a number, then Enter or click away.
document.addEventListener('change', (e) => {
  const input = e.target.closest('.shares-input');
  if (!input) return;
  const c = state.companies.find((x) => x.id === Number(input.dataset.sharesFor));
  if (!c || input.value === '' || Number(input.value) === c.shares) { if (c) input.value = c.shares; return; }
  run(() => api('POST', `/api/companies/${c.id}/shares`, { shares: input.value }), `${c.name}: now ${qty(input.value)} ${Number(input.value) === 1 ? 'share' : 'shares'}`)
    .then((ok) => { if (!ok) input.value = c.shares; });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.closest('.shares-input')) e.target.blur();
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  if (form.dataset.form === 'income-source') {
    const name = data.name.trim();
    const ok = await run(() => api('POST', '/api/income/sources', { kind: 'interest', name, market: INTEREST_MARKET }).then(() => form.reset()), `${name} added`);
    if (ok) return;
    return;
  }
  if (form.dataset.form === 'income-payment-edit') {
    const body = { item: data.item, paid_on: data.paid_on, amount: String(data.amount).replace(/\s/g, '').replace(',', '.'), note: data.note };
    await run(() => api('PUT', `/api/income/payments/${form.dataset.id}`, body).then(() => { editingPayment = null; }), 'Entry updated');
    return;
  }
  if (form.dataset.form === 'income-payment') {
    const body = { item: data.item, paid_on: data.paid_on, amount: data.amount.replace(/\s/g, '').replace(',', '.'), note: data.note };
    const source = state.income.find((x) => x.id === Number(form.dataset.id));
    const amount = Number(body.amount);
    const done = `Recorded ${Number.isFinite(amount) ? `${money(amount, state.markets[INTEREST_MARKET].currency)} ` : ''}for ${(data.item || '').trim() || (source ? source.name : 'interest')} · ${fmtDate(data.paid_on)}`;
    await run(() => api('POST', `/api/income/sources/${form.dataset.id}/payments`, body).then(() => form.reset()), done);
    return;
  }
  if (form.id === 'addForm') {
    // With a data key, look the company up first so its dividends can be fetched.
    if (!data.auto_symbol && searchedFor !== data.name.trim()) {
      await doSearch();
      return;
    }
    let newId = null;
    const ok = await run(async () => { newId = (await api('POST', '/api/companies', data)).id; });
    if (!ok) return;
    $('#addDialog').close();
    if (data.auto_symbol) {
      await run(() => api('POST', `/api/companies/${newId}/refresh`), `${data.name} added with its dividends`);
    } else {
      toast(`${data.name} added`, true);
    }
    openDetail(newId);
  } else if (form.id === 'settingsForm') {
    const body = { alert_days: data.alert_days, notifications: form.notifications.checked };
    if (await run(() => api('POST', '/api/settings', body), 'Settings saved')) $('#settingsDialog').close();
  } else if (form.id === 'receiveForm') {
    if (data.pay_date > state.today) {
      toast('Date received cannot be in the future.');
      form.querySelector('.date-btn').focus();
      return;
    }
    const owner = state.companies.find((x) => x.dividends.some((d) => d.id === Number(data.dividend_id)));
    const got = data.amount_received === '' ? NaN : Number(data.amount_received);
    const ok = await run(() => api('POST', `/api/dividends/${data.dividend_id}/received`,
      { amount_received: data.amount_received, received_currency: form.received_currency.value, pay_date: data.pay_date }),
      `${owner ? owner.name : 'Dividend'}: ${Number.isFinite(got) ? `${money(got, form.received_currency.value)} ` : ''}received${data.pay_date ? ` · ${fmtDate(data.pay_date)}` : ''}`);
    if (ok) $('#receiveDialog').close();
  } else if (form.id === 'pastForm') {
    if (!data.pay_date) { toast('Choose the date received first.'); return; }
    if (data.ex_date && data.ex_date > data.pay_date) { toast('The ex-dividend date cannot be after the date received.'); return; }
    const company = state.companies.find((x) => x.id === Number(data.company_id));
    const got = Number(data.amount_received);
    const paid = Number.isFinite(got) && data.received_currency ? `${money(got, data.received_currency)} ` : '';
    const ok = await run(() => api('POST', `/api/companies/${data.company_id}/past-dividend`, data),
      `Saved ${paid}from ${company ? company.name : 'the company'} · received ${fmtDate(data.pay_date)}`);
    if (ok) $('#pastDialog').close();
  } else if (form.id === 'sharesForm') {
    run(() => api('POST', `/api/companies/${openCompanyId}/shares`, { shares: data.shares }), 'Share count updated');
  } else if (form.id === 'divForm') {
    if (!data.ex_date) {
      toast('Choose the ex-dividend date first.');
      form.querySelector('.date-btn').focus();
      return;
    }
    if (data.pay_date && data.pay_date < data.ex_date) {
      toast('The payment date cannot be before the ex-dividend date.');
      return;
    }
    run(() => api('POST', `/api/companies/${openCompanyId}/dividends`, { ...data, estimated: form.estimated.checked }),
      `${form.estimated.checked ? 'Estimate' : 'Dividend'} added · ex-date ${fmtDate(data.ex_date)}`);
  }
});

$('#addForm').addEventListener('change', (e) => {
  if (e.target.name === 'currency') currencyTouched = true;
  if (e.target.name === 'market') {
    // Each market has its own data source, so a picked listing no longer applies.
    clearPick();
    searchedFor = null;
    $('#searchResults').innerHTML = '';
    if (e.target.value === 'IN') currencyTouched = false;
    syncCurrency();
  }
});
$('#phoneToggle').addEventListener('change', async (e) => {
  try { await api('POST', '/api/phone', { enabled: e.target.checked }); } catch (err) { toast(err.message); }
  await renderPhone();
  placePanels();
});

// Switching the currency in the "received" dialog swaps in that currency's suggested amount.
$('#pastForm').addEventListener('change', (e) => { if (e.target.name === 'company_id') syncPastCompany(); });
$('#receiveForm').addEventListener('change', (e) => {
  if (e.target.name === 'received_currency') {
    $('#receiveForm').amount_received.value = receiveDefaults[e.target.value] ?? '';
    $('#receiveForm').amount_received.select();
  }
});

// Editing the name discards a previously picked listing.
$('#addForm').addEventListener('input', (e) => {
  if (e.target.name === 'name') {
    clearPick();
  }
});
$('#detailDialog').addEventListener('close', () => { openCompanyId = null; });
// Enter in a password box saves the password, not the rest of Settings.
$('#authDetails').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  $('#authDetails [data-action="auth-set"]').click();
});
$('#snapshotDetails')?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  const action = $('#snapRepo')?.value.trim() ? 'publish-snapshot' : 'export-snapshot';
  $(`#snapshotDetails [data-action="${action}"]`).click();
});

if (READ_ONLY) {
  window.__startSnapshotApp = () => load().catch((err) => toast(err.message));
} else {
  load().catch((err) => toast(err.message));
  // Keep "in N days" and alerts fresh if the tab stays open.
  setInterval(() => load().catch(() => {}), 30 * 60 * 1000);

  // The design style is saved on the server, so the Mac app and the browser share
  // it. Pick it up when this window is looked at again (and every few seconds
  // while it stays in view), without redrawing the page.
  let themeSyncBusy = false;
  var themePickedAt = 0;   // skip syncing while a pick made here is still being saved
  async function syncTheme() {
    if (themeSyncBusy || !state || document.hidden || window.previewTheme || Date.now() - themePickedAt < 3000) return;
    themeSyncBusy = true;
    try {
      const theme = (await api('GET', '/api/state')).settings.theme;
      if (theme && theme !== state.settings.theme) {
        state.settings.theme = theme;
        applyTheme(theme);
        renderThemes();
      }
    } catch { /* server away; try again next time */ }
    themeSyncBusy = false;
  }
  window.addEventListener('focus', syncTheme);
  document.addEventListener('visibilitychange', syncTheme);
  setInterval(syncTheme, 5000);
}
