/* ---------- setup ---------- */
import { study } from './study.js';
const TZ = 'America/Santo_Domingo', q = new URLSearchParams(location.search), $ = s => document.querySelector(s);
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const API = (local && q.get('api')) || $('meta[name=trip-api]').content;
const RECORD = !!API && (local ? q.has('api') : !q.has('now')); // tests and previews must not end up in the study
const KIND_ICON = { flight: 'flight', drive: 'directions_car', boat: 'directions_boat', stay: 'hotel', food: 'restaurant', beach: 'beach_access', nature: 'landscape', dive: 'scuba_diving', surf: 'surfing', sight: 'museum', party: 'nightlife' };
const KIND_NAME = { flight: 'Flight', drive: 'Drive', boat: 'Boat trip', stay: 'Stay', food: 'Food', beach: 'Beach', nature: 'Nature', dive: 'Diving', surf: 'Surfing', sight: 'Sightseeing', party: 'Night out' };
const SEA = ['boat', 'dive', 'surf', 'beach'];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Every string from Muse goes through textContent. Nothing here ever parses HTML.
function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) { if (v == null || v === false) continue; k.startsWith('on') ? el.addEventListener(k.slice(2), v) : el.setAttribute(k, v); }
  el.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  return el;
}
const icon = (name, cls = '') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS(s.namespaceURI, 'use'); s.setAttribute('class', `i ${cls}`); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `icons.svg#${name}`); s.append(u); return s; };
const safe = u => /^(https:|tel:)/.test(u) ? u : null;
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private mode: just not cached */ } } };

/* ---------- time: everything runs on Dominican time ---------- */
function clock() {
  const s = q.get('now') ?? new Date().toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T');
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}
const min = t => +t.slice(0, 2) * 60 + +t.slice(3);
const h12 = t => ({ n: `${(+t.slice(0, 2) + 11) % 12 + 1}:${t.slice(3)}`, ap: +t.slice(0, 2) < 12 ? 'AM' : 'PM' });
const say = t => { const { n, ap } = h12(t); return `${n.replace(':00', '')} ${ap}`; };
const dur = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
const fmtDate = (iso, o) => new Date(iso + 'T12:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const ago = iso => { const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 6e4)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} hr ago` : fmtDate(iso.slice(0, 10), { month: 'short', day: 'numeric' }); };

/* ---------- state ---------- */
let trip, live = false, tab = location.hash === '#itinerary' ? 'itinerary' : 'today', drawn = '';
const open = new Set();
const today = () => { const { date } = clock(), d = trip.days; return d.find(x => x.date === date) ?? (date < d[0].date ? d[0] : d.at(-1)); };
const place = p => typeof p === 'string' ? trip.places[p] : p;
const real = d => d.stops.filter(s => !s.movedTo);
const visible = (x, d) => !x.until || d.date !== clock().date || x.until > clock().time;
// No end time given: allow the drive or flight its length, anything else 90 minutes, and never past the next stop.
const endOf = (s, next) => { if (s.end) return s.end; const m = Math.min(min(s.time) + (s.mins ?? 90), next && next.time > s.time ? min(next.time) : 1440); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
function nextIndex(d) {
  const { date, time } = clock(), s = real(d).filter(x => x.status !== 'cancelled');
  if (date !== d.date) return date < d.date ? 0 : s.length - 1;
  const i = s.findIndex((x, n) => endOf(x, s[n + 1]) > time);
  return i < 0 ? s.length - 1 : i;
}
const recent = s => s.changedAt && Date.now() - new Date(s.changedAt) < 864e5; // a "New" chip that never leaves stops meaning new

/* ---------- shared pieces ---------- */
const group = (...cells) => h('div.group', null, cells);
const cell = (...kids) => h('div.cell.pad', null, kids);
const section = (title, body, aside) => h('section', null, h('div.head', null, h('h2', null, title), aside), body);
const chip = (label, tone = '', ic) => h(`span.chip${tone && '.' + tone}`, null, ic && icon(ic, 's'), label);
const button = (l, main) => safe(l.url) && h(`a.btn${main ? '.main' : ''}`, { href: l.url, ...(l.url.startsWith('https:') && { target: '_blank', rel: 'noopener' }) }, l.label);
const insight = (text, k) => { if (!text) return; const p = h('p', null, text); return typeIn(h('div.cell.insight', { 'data-k': k }, h('div.k', null, icon('auto_awesome', 's'), 'Insight'), p), [p]); };

/** Muse's words arrive letter by letter, once, when they scroll into view. The unwritten part keeps its space, so nothing moves.
    A redraw halfway through picks up where it was; text already read is never typed again, and new text from Muse is. */
const LETTER = 16, begun = new Map(), typing = new WeakMap();
const seen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { seen.unobserve(e.target); typing.get(e.target)(); } }), { threshold: .4 });
function typeIn(root, els) {
  const text = els.map(e => e.textContent), id = text.join('\n'), total = text.join('').length, at = () => begun.has(id) ? Math.floor((performance.now() - begun.get(id)) / LETTER) : 0;
  if (calm.matches || at() >= total) return root;
  const show = n => els.forEach((e, i) => { const t = text[i], k = Math.min(Math.max(n, 0), t.length); n -= t.length; k < t.length ? e.replaceChildren(t.slice(0, k), h('span.unsaid', null, t.slice(k))) : e.replaceChildren(t); });
  const tick = () => { if (!root.isConnected) return; const n = at(); show(n); if (n < total) requestAnimationFrame(tick); };
  show(at()); typing.set(root, () => { if (!begun.has(id)) begun.set(id, performance.now()); tick(); }); seen.observe(root);
  return root;
}
const lead = (img, ic) => img ? h('img.lead', { src: `img/${img}.jpg`, alt: '', loading: 'lazy' }) : h('span.lead', null, icon(ic));
const facts = o => { const e = Object.entries(o).filter(([, v]) => v); return e.length ? h('dl', null, e.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])) : null; };

/** The Google Maps logo always means the same thing: open this place, or this drive, in Google Maps. */
function maps(to, from) {
  const p = x => `${x.lat},${x.lon}`;
  const href = from ? `https://www.google.com/maps/dir/?api=1&origin=${p(from)}&destination=${p(to)}&travelmode=driving` : `https://www.google.com/maps/search/?api=1&query=${p(to)}`;
  return h('a.gmaps', { href, target: '_blank', rel: 'noopener', 'aria-label': from ? `Drive from ${from.name} to ${to.name} in Google Maps` : `${to.name} in Google Maps` }, h('img', { src: 'img/google-maps.svg', alt: '' }));
}

/** The one list line: a tile with an icon, date or picture, a title, one quiet line above (`top`) or below (`body`) it. Chips are only for what needs attention.
    `more` opens on tap, `map` adds the Google Maps logo. */
function row({ id, k, lead: l, top, title, body, tags = [], more, map, link, cls = '' }) {
  const href = link && safe(link.url), tagline = h('div.tags', null, tags.filter(Boolean), href && button(link)), quiet = body && h('div.b', null, body);
  if (!more) return h(`div.cell${cls}`, { 'data-k': k }, h('div.row', null, l, h('div.txt', null, top, h('div.t', null, title), quiet, tagline), map));
  const btn = h('button.t', { 'aria-expanded': String(open.has(id)), onclick: () => { const o = !open.has(id); o ? open.add(id) : open.delete(id); btn.setAttribute('aria-expanded', o); } }, title, icon('keyboard_arrow_down', 's chev'));
  const line = h('div.row.tap', null, l, h('div.txt', null, top, btn, quiet, tagline), map);
  line.addEventListener('click', e => { if (!e.target.closest('a, button')) btn.click(); });
  return h(`div.cell${cls}`, { 'data-k': k }, line, h('div.more', null, h('div', null, h('div.in', null, more))));
}

const CHANGE = { new: ['New', 'info'], earlier: ['Earlier', 'caution'], later: ['Later', 'caution'], moved: ['Moved', 'caution'] };
const STATUS = { booked: ['Booked', 'good'], to_book: ['To book', 'caution'], optional: ['Optional', ''], cancelled: ['Cancelled', 'urgent'] };
const ROAD = { slow: ['Slow road', 'caution'], closed: ['Road closed', 'urgent'] };
const usd = n => `$${n.toLocaleString('en-US')}`;
function stopRow(s, d, key) {
  const ghost = s.movedTo, c = clock(), live = real(d);
  const over = key === 'today' && d.date === c.date && !ghost && endOf(s, live[live.indexOf(s) + 1]) <= c.time, drive = s.kind === 'drive' && s.from;
  const alert = s.status === 'cancelled' ? STATUS.cancelled : (recent(s) && CHANGE[s.change]) || (s.status === 'to_book' && STATUS.to_book);
  const type = s.mins && ['drive', 'flight'].includes(s.kind) ? `${dur(s.mins)} ${s.kind}` : KIND_NAME[s.kind];
  const list = [s.image && h('img.shot', { src: `img/${s.image}.jpg`, alt: '', loading: 'lazy' }), s.note && h('p', null, s.note), s.details?.length && h('ul', null, s.details.map(x => h('li', null, x))),
    facts({ Time: s.end && !s.approx && `${say(s.time)} to ${say(s.end)}`, Was: s.was && recent(s) && say(s.was), Status: STATUS[s.status]?.[0], Flight: s.flight?.code, 'Arranged by': s.owner, Confirmation: s.conf, 'To pay': s.due && `${usd(s.due.usd)}, ${s.due.label}`, Sea: key === 'today' && SEA.includes(s.kind) && h('span', { 'data-sea': s.id }, 'Loading') }),
    s.links && h('div.btns', null, s.links.map(l => button(l)))].filter(Boolean);
  return row({
    id: `${key}-${d.date}-${s.id}`, k: `stop:${s.id}`, cls: ghost || s.status === 'cancelled' ? '.gone' : over ? '.done' : '',
    lead: lead(null, KIND_ICON[s.kind]), title: s.title,
    top: h('div.at', null, h(ghost ? 's' : 'b', null, `${s.approx ? '~' : ''}${say(s.time)}`), ghost ? `Moved to ${fmtDate(ghost, { weekday: 'short', month: 'short', day: 'numeric' })}` : type),
    body: !ghost && ROAD[s.road?.status] && s.road.note,
    tags: ghost ? [] : [alert && chip(...alert), ROAD[s.road?.status] && chip(...ROAD[s.road.status]), s.due && chip(`${usd(s.due.usd)} due`, 'caution')],
    more: !ghost && list.length && list,
    map: !ghost && maps(place(s.kind === 'flight' ? s.from ?? s.place : s.place), drive ? place(s.from) : null),
  });
}
const day = x => x.split(',')[0]; // "Thu Dec 24, 3 PM" is "Thu Dec 24" until the row is opened
const bookingRow = (b, tonight) => row({
  id: `booking-${b.id}`, k: `booking:${b.id}`, lead: tonight ? lead(null, 'bedtime') : lead(b.image, b.kind === 'car' ? 'directions_car' : 'hotel'), top: tonight && h('div.at', null, h('b', null, 'Tonight'), 'Stay'),
  title: b.name, body: !tonight && `${day(b.from)} to ${day(b.to)}`,
  tags: [b.tone === 'urgent' ? chip('Fix', 'urgent') : ['to_book', 'cancelled'].includes(b.status) && chip(...STATUS[b.status])], map: maps(place(b.place)),
  more: [facts({ From: b.from, To: b.to, [b.kind === 'car' ? 'Car' : 'Where']: b.where, Status: STATUS[b.status]?.[0], Paid: b.paid, 'To pay': b.due, Confirmation: b.conf, Note: b.note }), b.links && h('div.btns', null, b.links.map(l => button(l)))].filter(Boolean),
});

/* ---------- today: Muse's cards, then one timeline ---------- */
function cards(d) {
  const list = d.cards.filter(a => visible(a, d)).sort((a, b) => a.time.localeCompare(b.time)); if (!list.length) return;
  const strip = h('div.strip', { tabindex: list.length > 1 ? 0 : null, role: 'group', 'aria-label': 'Updates' }, list.map(a => { const t = h('div.t', null, a.title), b = h('p.b', null, a.body);
    return typeIn(h('div.cell.pad', { 'data-k': `card:${a.id}` }, h('div.cardtop', null, chip(a.label, a.tone, a.icon), h('span.b', null, say(a.time))), t, b, a.link && h('div.btns', null, button(a.link, true))), [t, b]); }));
  const dots = h('div.dots', { 'aria-hidden': 'true' }, list.map((_, i) => h(`i${i ? '' : '.on'}`)));
  strip.addEventListener('scroll', () => { const w = strip.scrollWidth - strip.clientWidth, i = Math.round(strip.scrollLeft / w * (list.length - 1)); [...dots.children].forEach((x, n) => x.classList.toggle('on', n === i)); }, { passive: true });
  return h('section', null, strip, list.length > 1 && dots);
}

const hero = { el: null };
function until(s, list, d) { // the chip on the map: what is happening, or how long you have
  const c = clock(), end = endOf(s, list[list.indexOf(s) + 1]);
  if (d.date !== c.date) return `Next, ${say(s.time)}`;
  if (s.time > c.time) return `Next, in ${dur(min(s.time) - min(c.time))}`;
  return end <= c.time ? 'Last stop today' : `Now, until ${say(end)}`;
}
function mapCell(s, list, d) {
  hero.el ??= h('div.cell.hero', null, h('div.map', { 'aria-hidden': 'true' }));
  hero.el.dataset.k = `map:${s.id}`;
  hero.el.querySelectorAll(':scope > :not(.map)').forEach(x => x.remove());
  if (s.image) hero.el.prepend(h('img', { src: `img/${s.image}.jpg`, alt: '' }));
  hero.el.append(h('div.over.sky', null, h('span.chip', { id: 'until' }, until(s, list, d))),
    h('div.over.name', null, h('b', null, place(s.place).name), h('a.src', { href: 'https://s2maps.eu', target: '_blank', rel: 'noopener' }, 'Imagery EOX Sentinel-2, roads OpenStreetMap')));
  requestAnimationFrame(() => drawMap(s));
  return hero.el;
}
const flightCell = ({ flight: f }) => cell(
  f.status && h('div.mid', null, chip(`${f.code} · ${f.status}`, f.tone ?? 'info')),
  h('div.leg', null, h('b', null, f.from), h('span.path', null, icon('flight', 's')), h('b', null, f.to), h('span.b', null, f.dep), h('span'), h('span.b', null, f.arr)),
  f.note && h('div.b.mid', null, f.note));

const LIVE = { pesos: ['currency_exchange', 'Pesos'], sunset: ['wb_twilight', 'Sunset'], uv: ['light_mode', 'UV index'], due: ['payments', 'Due today'] };
function tile(t, d) {
  if (t.live === 'due') { const due = real(d).filter(s => s.due && s.status !== 'cancelled'); t = { icon: 'payments', label: 'Due today', value: usd(Math.round(due.reduce((n, s) => n + s.due.usd, 0))), body: due.length > 1 ? `${due.length} payments` : due[0]?.due.label ?? 'Nothing to pay' }; }
  const [ic, label] = LIVE[t.live] ?? [t.icon, t.label];
  return h('div.cell.tile', { 'data-live': t.live }, h('div.k', null, icon(ic, 's'), label), h('b', null, t.value ?? '–'), h('div.b', null, t.body ?? (t.live ? 'Not loaded' : '')));
}
const titled = (title, body) => h('div', null, h('h3.cap', null, title), body);
const WIDGET = {
  list: w => titled(w.title, group(w.rows.map(r => row({ lead: lead(null, r.icon), title: r.title, body: r.body, tags: [r.value && chip(r.value, r.tone)], link: r.link })))),
  tiles: (w, d) => titled(w.title, h('div.group.tiles', null, w.tiles.map(t => tile(t, d)))),
  note: w => group(insight(w.text)),
  photo: w => group(h('div.cell.photo', null, h('img', { src: `img/${w.image}.jpg`, alt: '' }), w.label && chip(w.label), h('div', null, h('b', null, w.title), w.body))),
  chart: w => { const top = Math.max(...w.bars.map(b => b.value)) || 1, u = w.unit ? ` ${w.unit}` : ''; return titled(w.title, group(cell(h('div.t', null, w.summary), bars(w.bars.map(b => ({ pct: b.value / top * 100, say: `${b.label}, ${b.value.toLocaleString('en-US')}${u}` })), `Most ${top.toLocaleString('en-US')}${u}`, w.summary), h('div.axis.each', { 'aria-hidden': 'true' }, w.bars.map(b => h('span', null, b.label)))))); },
  ask: w => { // Muse's one-tap question, only for people in the study
    if (!me.joined()) return;
    const pick = i => { me.setAnswer(w.id, i); opts.forEach((o, n) => o.setAttribute('aria-pressed', n === i)); };
    const opts = w.options.map((o, i) => h('button.cell.opt', { 'aria-pressed': String(me.answer(w.id) === i), onclick: () => pick(i) }, o));
    return group(cell(h('div.k', null, icon('group', 's'), 'Quick question'), h('div.t', null, w.question)), opts);
  },
  forecast: w => h('div', { 'data-forecast': w.insight ?? '' }),
};

/** Bars with a readout line. Touch or hover a bar and the line says its value. */
function bars(list, rest, label) {
  const read = h('div.b', { 'aria-live': 'polite' }, rest), plot = h('div.bars', { role: 'img', 'aria-label': `${label}. ${list.map(b => b.say).join('; ')}` }, list.map(b => h(`div${b.past ? '.past' : ''}`, null, h('i', { style: `height:${b.pct}%` }))));
  const pick = e => { const r = plot.getBoundingClientRect(), i = Math.min(list.length - 1, Math.max(0, Math.floor((e.clientX - r.left) / r.width * list.length))); [...plot.children].forEach((x, n) => x.classList.toggle('at', n === i)); read.textContent = list[i].say; };
  plot.addEventListener('pointermove', pick); plot.addEventListener('pointerdown', pick);
  plot.addEventListener('pointerleave', () => { plot.querySelector('.at')?.classList.remove('at'); read.textContent = rest; });
  return [read, plot];
}

const PARTS = [['Overnight', '00:00', 0], ['Morning', '05:00', 5], ['Afternoon', '12:00', 12], ['Evening', '17:00', 17]];
const partOf = t => PARTS.findLastIndex(p => t >= p[1]);
function timeline(d) {
  const hide = d.hide ?? [], list = real(d).filter(s => s.status !== 'cancelled'), next = list[nextIndex(d)];
  const items = [...d.widgets.filter(w => visible(w, d)).map(w => ({ time: w.time, w })), ...d.stops.map(s => ({ time: s.time, s }))].sort((a, b) => a.time.localeCompare(b.time));
  const stay = !hide.includes('overnight') && trip.bookings.find(b => b.id === d.base);
  if (stay && !list.some(s => s.kind === 'stay' && s.place === stay.place && s.time >= '12:00')) items.push({ time: '23:59', stay });
  return PARTS.map(([name], p) => {
    const mine = items.filter(i => partOf(i.time) === p); if (!mine.length) return;
    const blocks = []; let run = null;
    for (const { w, s, stay } of mine) {
      if (w) { const el = WIDGET[w.type]?.(w, d); if (el) { el.dataset.k = `widget:${w.id}`; blocks.push(el); } run = null; continue; }
      if (!run) blocks.push(run = group());
      if (stay) { run.append(bookingRow(stay, true)); continue; }
      if (s === next && !hide.includes('map')) run.append(mapCell(s, list, d));
      run.append(stopRow(s, d, 'today'));
      if (s.flight && s.status !== 'cancelled') { const f = flightCell(s); f.dataset.k = `flight:${s.id}`; run.append(f); }
      if (s.insight && !s.movedTo) run.append(insight(s.insight, `insight:${s.id}`));
    }
    return section(name, h('div.stack', null, blocks), !hide.includes('weather') && h('span.wx', { 'data-part': p }));
  });
}

/* ---------- live facts Muse never has to send ---------- */
async function cached(key, url, mins) {
  const hit = store.get(key); if (hit && Date.now() - hit.at < mins * 6e4) return hit.v;
  try { const r = await fetch(url, { signal: AbortSignal.timeout(9000) }); if (!r.ok) throw 0; const v = await r.json(); store.set(key, { at: Date.now(), v }); return v; }
  catch { return hit && Date.now() - hit.at < 216e5 ? hit.v : null; } // offline: up to 6 hours old beats nothing
}
function sky(code, day = 1) {
  if (code <= 1) return [day ? 'sunny' : 'clear_night', code ? 'Mostly clear' : 'Clear'];
  if (code === 2) return [day ? 'partly_cloudy_day' : 'partly_cloudy_night', 'Partly cloudy'];
  if (code === 3) return ['cloud', 'Overcast']; if (code <= 48) return ['foggy', 'Fog']; if (code <= 57) return ['rainy', 'Drizzle'];
  if (code <= 67) return ['rainy', code === 61 ? 'Light rain' : 'Rain']; if (code <= 82) return ['rainy', code === 80 ? 'Light showers' : 'Showers']; return ['thunderstorm', 'Thunderstorms'];
}
const hour = n => say(`${String(n % 24).padStart(2, '0')}:00`);
function outlook(p, from) { // p: chance per hour, from: first hour that still matters
  const rest = p.map((v, i) => ({ v, i })).slice(from), top = rest.reduce((a, b) => b.v > a.v ? b : a, rest[0]);
  if (top.v < 25) return from > 6 ? 'Dry for the rest of the day' : 'Dry all day';
  if (top.v < 50) return `Small chance of rain around ${hour(top.i)}`;
  const a = rest.find(x => x.v >= 50).i, z = rest.find(x => x.i > a && x.v < 50)?.i;
  return a === from ? (z ? `Rain likely until ${hour(z)}` : 'Rain likely all day') : z && z - a > 1 ? `Rain likely ${hour(a)} to ${hour(z)}` : `Rain likely ${z ? 'around' : 'from'} ${hour(a)}`;
}
async function liveFacts(d, root) {
  const on = k => root.querySelectorAll(`[data-live=${k}]`), put = (k, v, b) => on(k).forEach(t => { t.querySelector('b').textContent = v; t.querySelector('.b').textContent = b; });
  if (on('pesos').length) cached('fx', 'https://open.er-api.com/v6/latest/USD', 180).then(r => { const x = r?.rates?.DOP; if (x) put('pesos', `RD$${x.toFixed(1)}`, 'for one US dollar'); });

  const span = p => `latitude=${p.lat}&longitude=${p.lon}&timezone=${encodeURIComponent(TZ)}&start_date=${d.date}&end_date=${d.date}`;
  const sea = async s => { // null inland, where there is no sea data
    const p = place(s.place), m = await cached(`sea-${d.date}-${p.lat}`, `https://marine-api.open-meteo.com/v1/marine?${span(p)}&hourly=wave_height`, 60), wave = m?.hourly?.wave_height?.[+s.time.slice(0, 2)];
    if (wave == null) return null;
    const [state, tone] = wave < .5 ? ['Calm', 'good'] : wave < 1.25 ? ['Slight', ''] : wave < 2.5 ? ['Moderate', 'caution'] : ['Rough', 'urgent']; // Douglas sea scale
    return { state, tone, feet: `${(wave * 3.281).toFixed(1)} ft` };
  };
  for (const el of root.querySelectorAll('[data-sea]')) sea(real(d).find(s => s.id === el.dataset.sea)).then(x => {
    if (!x) { el.parentElement.previousElementSibling.remove(); return el.parentElement.remove(); }
    el.textContent = `${x.state}, ${x.feet} waves`;
    if (['caution', 'urgent'].includes(x.tone)) el.closest('.cell').querySelector('.tags').append(chip(`${x.state} sea, ${x.feet}`, x.tone));
  });

  const p = place(d.weather), w = await cached(`wx-${d.date}-${p.lat}`, `https://api.open-meteo.com/v1/forecast?${span(p)}&temperature_unit=fahrenheit&current=temperature_2m,apparent_temperature,weather_code,is_day&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,is_day&daily=sunset,uv_index_max`, 15);
  if (!w?.hourly || !root.isConnected) return;
  const H = w.hourly, isToday = d.date === clock().date, h0 = isToday ? +clock().time.slice(0, 2) : 0, chance = H.precipitation_probability.map(v => v ?? 0);

  // each heading carries the weather for its own part of the day, counted from now
  for (const el of root.querySelectorAll('[data-part]')) {
    const i = +el.dataset.part, a = PARTS[i][2], z = PARTS[i + 1]?.[2] ?? 24, from = h0 >= z ? a : Math.max(a, h0), hrs = Array.from({ length: z - from }, (_, k) => from + k);
    const wet = hrs.reduce((b, k) => chance[k] > chance[b] ? k : b, hrs[0]), mid = hrs[Math.floor(hrs.length / 2)], at = chance[wet] >= 50 ? wet : mid;
    el.replaceChildren(icon(chance[wet] >= 50 ? sky(Math.max(H.weather_code[wet], 61))[0] : sky(H.weather_code[at], H.is_day[at])[0], 's'), `${Math.round(Math.max(...hrs.map(k => H.temperature_2m[k])))}°${chance[wet] >= 20 ? `, ${chance[wet]}% rain` : ''}`);
  }
  const uv = Math.round(w.daily.uv_index_max[0]);
  put('sunset', say(w.daily.sunset[0].slice(11, 16)), 'Finish drives before then');
  put('uv', String(uv), uv >= 11 ? 'Extreme at midday' : uv >= 8 ? 'Very high at midday' : uv >= 6 ? 'High at midday' : uv >= 3 ? 'Moderate' : 'Low');

  for (const slot of root.querySelectorAll('[data-forecast]')) {
    const first = 6, start = Math.max(h0, first), ref = isToday ? h0 : 12, top = Math.max(...chance.slice(start)), line = outlook(chance, start);
    const now = isToday && w.current?.time?.startsWith(d.date) ? w.current : { temperature_2m: H.temperature_2m[ref], apparent_temperature: H.apparent_temperature[ref], weather_code: H.weather_code[ref], is_day: 1 };
    const [ic, word] = sky(now.weather_code, now.is_day), cols = isToday ? Array.from({ length: 5 }, (_, i) => Math.min(h0, 19) + i) : [8, 11, 14, 17, 20];
    const [read, plot] = bars(chance.slice(first).map((v, i) => ({ pct: v, say: `${hour(i + first)}, ${v}% chance`, past: isToday && i + first < h0 })), `Highest chance ${top}% at ${hour(chance.indexOf(top, start))}`, `Chance of rain by hour. ${line}`);
    const current = cell(h('div.t', null, `${isToday ? 'Now' : 'Midday'} · ${p.name}`), h('div.now', null, h('b', null, `${Math.round(now.temperature_2m)}°`), icon(ic), h('div', null, h('div.t', null, word), h('span.b', null, `Feels like ${Math.round(now.apparent_temperature)}°`))),
      h('div.hours', null, cols.map(i => h('div', null, h('small', null, isToday && i === h0 ? 'Now' : hour(i)), h('em', null, `${chance[i]}%`), icon(sky(H.weather_code[i], H.is_day[i])[0]), `${Math.round(H.temperature_2m[i])}°`))));
    slot.replaceChildren(group(cell(h('div.fc', null, icon(top >= 25 ? 'rainy' : 'sunny'), h('div', null, h('div.t', null, line), read)), plot, h('div.axis', { 'aria-hidden': 'true' }, ['6 AM', '12 PM', '6 PM', '11 PM'].map(x => h('span', null, x)))), current, insight(slot.dataset.forecast)));
  }
}

/* ---------- map ---------- */
const arc = (a, b) => { // great circle, so a flight looks like a flight
  const R = Math.PI / 180, v = p => [Math.cos(p.lat * R) * Math.cos(p.lon * R), Math.cos(p.lat * R) * Math.sin(p.lon * R), Math.sin(p.lat * R)], A = v(a), B = v(b), w = Math.acos(Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]));
  if (!w) return [[a.lon, a.lat]];
  return Array.from({ length: 49 }, (_, i) => { const t = i / 48, s = Math.sin((1 - t) * w) / Math.sin(w), u = Math.sin(t * w) / Math.sin(w), [x, y, z] = A.map((n, k) => s * n + u * B[k]); return [Math.atan2(y, x) / R, Math.atan2(z, Math.hypot(x, y)) / R]; });
};
let mapReady, pin, token = 0;
function loadMap() {
  return mapReady ??= (async () => {
    const V = '5.6.0', base = `https://cdn.jsdelivr.net/npm/maplibre-gl@${V}/dist/maplibre-gl`;
    document.head.append(h('link', { rel: 'stylesheet', href: `${base}.css` }));
    await new Promise((ok, no) => document.head.append(h('script', { src: `${base}.js`, onload: ok, onerror: no })));
    const map = new maplibregl.Map({
      container: hero.el.querySelector('.map'), interactive: false, attributionControl: false, center: [-69.6, 18.8], zoom: 7, pitch: 48, fadeDuration: 0,
      style: { version: 8, sources: { sat: { type: 'raster', tileSize: 256, maxzoom: 14, tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg'] }, route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#16181b' } }, { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-brightness-max': .72, 'raster-saturation': -.3, 'raster-contrast': .12 } },
          { id: 'halo', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0a0c0f', 'line-width': 10, 'line-opacity': .45, 'line-blur': 4 } },
          { id: 'road', type: 'line', source: 'route', filter: ['==', ['get', 'dash'], false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fdfdfe', 'line-width': 4 } },
          { id: 'dash', type: 'line', source: 'route', filter: ['==', ['get', 'dash'], true], paint: { 'line-color': '#fdfdfe', 'line-width': 3, 'line-dasharray': [2, 1.6] } }] },
    });
    await new Promise(ok => map.once('load', ok));
    return map;
  })();
}
async function drawMap(s) {
  const mine = ++token, to = place(s.place), from = s.from && place(s.from);
  try {
    const map = await loadMap(); if (mine !== token) return;
    const dash = ['flight', 'boat', 'dive'].includes(s.kind), show = line => map.getSource('route').setData({ type: 'FeatureCollection', features: line ? [{ type: 'Feature', properties: { dash }, geometry: { type: 'LineString', coordinates: line } }] : [] });
    const direct = from && arc(from, to), fit = (line, duration) => map.fitBounds(line.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(line[0], line[0])), { padding: { top: 64, bottom: 84, left: 48, right: 48 }, maxZoom: 13, pitch: s.kind === 'flight' ? 0 : 48, duration });
    const glide = calm.matches || !hero.el.classList.contains('live') ? 0 : 1400;
    map.resize(); show(dash ? direct : null);
    pin?.remove(); pin = new maplibregl.Marker({ element: h('div.pin') }).setLngLat([to.lon, to.lat]).addTo(map);
    direct ? fit(direct, glide) : map.flyTo({ center: [to.lon, to.lat], zoom: 12.6, pitch: 48, offset: [0, -10], duration: glide });
    hero.el.classList.add('live');
    if (!from || dash) return;
    // the road takes a moment to arrive, so the map is already up before asking for it
    const r = await cached(`rt-${from.lat},${from.lon}-${to.lat},${to.lon}`, `https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=simplified&geometries=geojson`, 43200), road = r?.routes?.[0]?.geometry.coordinates;
    if (road && mine === token) { show(road); fit(road, calm.matches ? 0 : 600); }
  } catch (e) { console.warn('Map unavailable, showing the photo instead', e); }
}

/* ---------- itinerary ---------- */
function itinerary() {
  const { date } = clock(), blocks = []; let run = null; // closed days share a group; an open day and its stops are one of their own
  for (const d of trip.days) {
    const id = `day-${d.date}`, isOpen = open.has(id), list = real(d);
    const main = list.filter(s => !['drive', 'stay'].includes(s.kind)).slice(0, 2);
    const btn = h('button.row', { id, 'aria-expanded': String(isOpen), onclick: () => { isOpen ? open.delete(id) : open.add(id); render(id); } },
      h('span.lead.date', null, h('small', null, fmtDate(d.date, { month: 'short' })), fmtDate(d.date, { day: 'numeric' })),
      h('div.txt', null, h('div.t', null, d.title), h('div.b', null, (main.length ? main : list.slice(0, 2)).map(s => s.title).join(', '))),
      h('div.end', null, d.date === date && h('span.word', null, 'Today'), icon('keyboard_arrow_down', 's chev')));
    const head = h(`div.cell.day${isOpen ? '.open' : ''}`, { 'data-k': `day:${d.date}` }, btn);
    if (isOpen) { blocks.push(group(head, d.stops.map(s => stopRow(s, d, 'all')))); run = null; }
    else { if (!run) blocks.push(run = group()); run.append(head); }
  }
  return [
    h('div.col', null, section('Full itinerary', h('div.days', null, blocks), h('span.b', null, `${trip.days.length} days`))),
    h('div.col', null, section('Stays and car', group(trip.bookings.map(b => bookingRow(b)))),
      section('More', group(h('div.cell', { 'data-k': 'page:extras' }, h('a.row', { href: 'classic.html' }, lead(null, 'info'), h('div.txt', null, h('div.t', null, 'Extras and car rules'), h('div.b', null, 'The full booking details on the first version of this site')), icon('arrow_forward', 's'))),
        me.on && h('div.cell', null, h('button.row', { onclick: me.sheet }, lead(null, 'group'), h('div.txt', null, h('div.t', null, 'Trip study'), h('div.b', null, me.joined() ? `Saving your taps as ${me.name()}` : 'Off for you. Tap to join')), icon('arrow_forward', 's')))))),
  ];
}

/* ---------- render ---------- */
const key = d => [d.date, nextIndex(d), ...[...d.cards, ...d.widgets].map(x => visible(x, d))].join();
function render(focusId) {
  const d = today();
  $('#title').textContent = trip.title;
  stamp();
  $('#tab-today').setAttribute('aria-selected', tab === 'today'); $('#tab-itinerary').setAttribute('aria-selected', tab === 'itinerary');
  $('#tab-today').tabIndex = tab === 'today' ? 0 : -1; $('#tab-itinerary').tabIndex = tab === 'today' ? -1 : 0;
  $('#today').hidden = tab !== 'today'; $('#itinerary').hidden = tab === 'today';
  if (tab === 'today') {
    $('#today').replaceChildren(...[cards(d), ...timeline(d)].filter(Boolean));
    liveFacts(d, $('#today'));
  } else {
    $('#itinerary').replaceChildren(...itinerary());
    if (focusId) { const b = document.getElementById(focusId); b.focus({ preventScroll: true }); if (open.has(focusId)) [...b.closest('.group').children].slice(1).forEach(c => c.classList.add('fresh')); }
  }
  drawn = key(d);
}
function stamp() {
  const d = today(), list = real(d).filter(s => s.status !== 'cancelled'), chipEl = $('#until');
  if (chipEl && list.length) chipEl.textContent = until(list[nextIndex(d)], list, d);
  const n = trip.days.indexOf(d) + 1;
  $('#stamp').textContent = `Day ${n} of ${trip.days.length} · ${live ? `Updated ${ago(trip.updatedAt)}` : API ? `Offline, updated ${ago(trip.updatedAt)}` : 'Saved plan'}`;
}
function go(t) {
  if (t === tab) return scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });
  tab = t; history.replaceState(null, '', t === 'itinerary' ? '#itinerary' : location.pathname + location.search);
  if (t === 'itinerary') open.add(`day-${today().date}`);
  const swap = () => { render(); scrollTo(0, 0); };
  document.startViewTransition && !calm.matches ? document.startViewTransition(swap) : swap();
}
$('#tab-today').onclick = () => go('today'); $('#tab-itinerary').onclick = () => go('itinerary');
$('.tabs').addEventListener('keydown', e => { if (['ArrowLeft', 'ArrowRight'].includes(e.key)) { go(tab === 'today' ? 'itinerary' : 'today'); $(`#tab-${tab}`).focus(); } });

/* ---------- the trip study ---------- */
const me = study({
  url: `${API}/events`, on: RECORD, h, changed: () => render(),
  moment() { const d = today(), s = real(d).filter(x => x.status !== 'cancelled')[nextIndex(d)], c = clock(); return s ? { now: s.id, away: Math.round((Date.parse(`${d.date}T${s.time}Z`) - Date.parse(`${c.date}T${c.time}Z`)) / 6e4) } : {}; },
  spots() { const d = today(); return [...real(d).map(s => ({ ...place(s.kind === 'flight' ? s.from ?? s.place : s.place), k: `stop:${s.id}` })), ...trip.bookings.map(b => ({ ...place(b.place), k: `booking:${b.id}` }))]; },
});

/* ---------- data ---------- */
let etag, lost = false;
async function sync() {
  if (!API) return;
  try {
    const r = await fetch(API, { headers: etag ? { 'If-None-Match': etag } : {}, cache: 'no-store', signal: AbortSignal.timeout(9000) });
    const was = live; live = r.ok || r.status === 304;
    if (live && lost) { lost = false; me.log('online'); }
    if (r.ok) { const had = trip.updatedAt; trip = await r.json(); if (trip.updatedAt !== had) me.log('update', null, Math.max(0, (Date.now() - new Date(trip.updatedAt)) / 1000)); etag = r.headers.get('ETag'); store.set('trip', trip); render(); } else if (was !== live) stamp();
  } catch { if (!lost) { lost = true; me.log('offline'); } if (live) { live = false; stamp(); } }
}
const saved = await fetch('trip.json').then(r => r.json()).catch(() => null), last = API ? store.get('trip') : null;
trip = last && (!saved || last.updatedAt > saved.updatedAt) ? last : saved;
if (!trip) $('#stamp').textContent = 'The plan could not load. Check your connection and reload.';
else {
  if (tab === 'itinerary') open.add(`day-${today().date}`);
  render(); me.start(performance.now()); sync();
  setInterval(() => { if (document.hidden) return; const d = today(); drawn !== key(d) ? render() : stamp(); sync(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
}
