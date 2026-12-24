// The guardrails. Muse fills typed slots; it never sends layout, colour, HTML or CSS.
// Everything `describe` publishes is generated from the tables below, so the docs
// Muse reads and the rules it is held to cannot drift apart.

import { EVENTS } from './events.js';

export const ICONS = ['flight', 'flight_land', 'directions_car', 'directions_boat', 'local_taxi', 'traffic', 'toll', 'local_gas_station', 'hotel', 'key', 'luggage', 'restaurant', 'local_cafe', 'local_bar', 'nightlife', 'celebration', 'music_note', 'beach_access', 'waves', 'pool', 'spa', 'sailing', 'kayaking', 'surfing', 'scuba_diving', 'hiking', 'landscape', 'forest', 'park', 'water_drop', 'museum', 'church', 'attractions', 'shopping_bag', 'checkroom', 'photo_camera', 'payments', 'credit_card', 'currency_exchange', 'confirmation_number', 'passport', 'medication', 'phone_in_talk', 'group', 'person', 'pets', 'schedule', 'event', 'info', 'warning', 'sunny', 'cloud', 'rainy', 'thunderstorm', 'air', 'wb_twilight', 'bedtime', 'language', 'location_on'];
export const TONES = ['info', 'good', 'caution', 'urgent'];
export const IMAGES = ['cayo-levantado', 'el-limon', 'los-haitises', 'macao', 'playa-bonita', 'saona', 'sd-apartment', 'zona-colonial', 'bavaro'];
// Kind decides the icon and tint, so two food stops can never look different.
export const KINDS = { flight: 'flight', drive: 'directions_car', boat: 'directions_boat', stay: 'hotel', food: 'restaurant', beach: 'beach_access', nature: 'landscape', dive: 'scuba_diving', surf: 'surfing', sight: 'museum', party: 'nightlife' };
export const STATUSES = ['planned', 'booked', 'to_book', 'optional', 'cancelled'];
export const LIMITS = { card: 6, stop: 10, widget: 4, booking: 8 };
const LIVE = ['pesos', 'sunset', 'uv', 'due'];

/* ---------- field types: each returns the clean value or throws a sentence Muse can act on ---------- */
const bad = m => { throw new Error(m); };
const text = max => Object.assign((v, p) => {
  if (typeof v !== 'string' || !v.trim()) bad(`${p} must be non-empty text`);
  v = v.trim();
  if (v.length > max) bad(`${p} is ${v.length} characters, the limit is ${max}. Rewrite it shorter, do not cut it off`);
  if (/[\n\r\t]/.test(v)) bad(`${p} must be a single line`);
  if (/[<>`]|\*\*|\]\(|https?:\/\//.test(v)) bad(`${p} must be plain text: no HTML, markdown or URLs. Links go in a link field`);
  if (/\p{Extended_Pictographic}/u.test(v)) bad(`${p} must not contain emoji. Use the icon field`);
  if (/\u2014/.test(v)) bad(`${p} must not contain an em dash. Use a comma or a full stop`);
  if (/(?:\d[ -]?){13,19}/.test(v)) bad(`${p} looks like it contains a card number. This page is public`);
  return v;
}, { doc: `plain text, max ${max}` });
const oneOf = list => Object.assign((v, p) => list.includes(v) ? v : bad(`${p} must be one of: ${list.join(', ')}`), { doc: list.join(' | ') });
const num = (min, max) => Object.assign((v, p) => typeof v === 'number' && v >= min && v <= max ? v : bad(`${p} must be a number from ${min} to ${max}`), { doc: `number ${min} to ${max}` });
const bool = Object.assign((v, p) => typeof v === 'boolean' ? v : bad(`${p} must be true or false`), { doc: 'true | false' });
const time = Object.assign((v, p) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : bad(`${p} must be 24-hour "HH:MM" in Dominican time, for example "08:30"`), { doc: '"HH:MM", 24-hour, Dominican time' });
const url = Object.assign((v, p) => {
  let u; try { u = new URL(v); } catch { bad(`${p} must be a full https:// or tel: link`); }
  if (!['https:', 'tel:'].includes(u.protocol) || u.username || v.length > 400) bad(`${p} must be an https:// or tel: link, max 400 characters`);
  return v;
}, { doc: 'https:// or tel: link' });
const conf = Object.assign((v, p) => /^••••\w{2,5}$/.test(v) ? v : bad(`${p} must be masked as "••••" plus the last 2 to 5 characters. This page is public`), { doc: 'masked, "••••8125"' });
const place = Object.assign((v, p, ctx) => {
  if (typeof v === 'string') return ctx.places[v] ? v : bad(`${p} "${v}" is unknown. Use one of: ${Object.keys(ctx.places).join(', ')}; or send {name, lat, lon}`);
  return obj({ name: [text(32), 1], lat: [num(17.4, 20.1), 1], lon: [num(-72.1, -68.2), 1] })(v, p, ctx);
}, { doc: 'place key, or {name (max 32), lat, lon} inside the Dominican Republic' });
function obj(fields) {
  return Object.assign((v, p, ctx, partial) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad(`${p} must be an object with: ${Object.keys(fields).join(', ')}`);
    const extra = Object.keys(v).find(k => !Object.hasOwn(fields, k));
    if (extra) bad(`${p}.${extra} is not a field. Allowed: ${Object.keys(fields).join(', ')}`);
    const out = {};
    for (const [k, [type, req]] of Object.entries(fields)) {
      if (v[k] === null && !req) { if (partial) out[k] = null; continue; }
      if (v[k] === undefined) { if (req && !partial) bad(`${p}.${k} is required (${docOf(type)})`); continue; }
      out[k] = type(v[k], `${p}.${k}`, ctx);
    }
    return out;
  }, { fields });
}
const list = (type, min, max) => Object.assign((v, p, ctx) => Array.isArray(v) && v.length >= min && v.length <= max ? v.map((x, i) => type(x, `${p}[${i}]`, ctx)) : bad(`${p} must be a list of ${min} to ${max}`), { item: type, min, max });
const docOf = t => t.doc ?? (t.item ? { list: `${t.min} to ${t.max}`, of: docOf(t.item) } : Object.fromEntries(Object.entries(t.fields).map(([k, [ty, req]]) => [k + (req ? '' : '?'), docOf(ty)])));

/* ---------- the components Muse may touch ---------- */
const icon = oneOf(ICONS), tone = oneOf(TONES), image = oneOf(IMAGES);
const link = obj({ label: [text(18), 1], url: [url, 1] });
const row = obj({ icon: [icon, 1], title: [text(40), 1], body: [text(90)], value: [text(14)], tone: [tone], link: [link] });
const tileFields = obj({ icon: [icon, 1], label: [text(18), 1], value: [text(10), 1], body: [text(28)] });
const liveTile = obj({ live: [oneOf(LIVE), 1] });
const tile = Object.assign((v, p, c) => v?.live ? liveTile(v, p, c) : tileFields(v, p, c), { doc: { written: docOf(tileFields), 'or live': docOf(liveTile) } });
const evenTiles = Object.assign((v, p, c) => [2, 4].includes(v?.length) ? list(tile, 2, 4)(v, p, c) : bad(`${p} must hold exactly 2 or 4 tiles so the grid stays even`), { doc: { list: '2 or 4', of: tile.doc } });
const bar = obj({ label: [text(6), 1], value: [num(0, 1e6), 1] });
const place_time = { time: [time, 1], until: [time] }, title = [text(28), 1];
// Every widget Muse can generate. A new look means a new entry here and one renderer in app.js.
const WIDGETS = {
  list: ['Up to 5 lines, such as places to eat nearby or a packing list', { title, rows: [list(row, 1, 5), 1] }],
  tiles: ['2 or 4 short facts. A live tile keeps itself current', { title, tiles: [evenTiles, 1] }],
  chart: ['One series of bars, with a sentence saying what it shows', { title, unit: [text(8)], summary: [text(60), 1], bars: [list(bar, 3, 12), 1] }],
  note: ['One or two sentences explaining why the plan looks like it does', { text: [text(170), 1] }],
  photo: ['A large photo with a caption', { image: [image, 1], label: [text(24)], title: [text(40), 1], body: [text(90)] }],
  ask: ['One tap question for the trip study, shown only to people who joined it. Ask at most one a day, and use a new id for each question', { question: [text(80), 1], options: [list(text(24), 2, 4), 1] }],
  forecast: ['Live rain chart and temperatures for the day. You only choose where it goes', { insight: [text(170)] }],
};
const widgetTypes = Object.fromEntries(Object.entries(WIDGETS).map(([k, [use, f]]) => [k, { use, type: obj({ type: [oneOf([k]), 1], ...place_time, ...f }) }]));
const widget = Object.assign((v, p, c) => Object.hasOwn(widgetTypes, v?.type ?? '') ? widgetTypes[v.type].type(v, p, c) : bad(`${p}.type must be one of: ${Object.keys(widgetTypes).join(', ')}`),
  { doc: Object.fromEntries(Object.entries(widgetTypes).map(([k, w]) => [k, { use: w.use, fields: docOf(w.type) }])) });

export const COMPONENTS = {
  card: {
    use: 'The swipeable cards at the top of Today. You write all of them: what needs doing, what changed, what to know next. Call brief first for the facts. The page sorts them by time.', perDay: LIMITS.card,
    type: obj({ time: [time, 1], until: [time], tone: [tone, 1], icon: [icon, 1], label: [text(20), 1], title: [text(44), 1], body: [text(120), 1], link: [link] }),
  },
  stop: {
    use: 'One line of the plan, on Today and in the itinerary, sorted by time. The map, drive time, flight, sea state and amount due are drawn from its fields. New, Earlier, Later and Moved chips are worked out for you.', perDay: LIMITS.stop,
    type: obj({
      time: [time, 1], end: [time], approx: [bool], title: [text(48), 1], note: [text(130)], insight: [text(170)], kind: [oneOf(Object.keys(KINDS)), 1], status: [oneOf(STATUSES)],
      place: [place, 1], from: [place], mins: [num(1, 900)], image: [image], conf: [conf], owner: [text(24)],
      due: [obj({ usd: [num(0, 10000), 1], label: [text(36), 1] })],
      road: [obj({ status: [oneOf(['clear', 'slow', 'closed']), 1], note: [text(60)] })],
      flight: [obj({ code: [text(18), 1], from: [text(3), 1], to: [text(3), 1], dep: [text(12), 1], arr: [text(12), 1], status: [text(16)], tone: [tone], note: [text(60)] })],
      details: [list(text(170), 1, 6)], links: [list(link, 1, 3)],
    }),
  },
  widget: { use: 'Anything else, placed in the day by its time.', perDay: LIMITS.widget, type: widget },
  day: { use: 'The day itself. No id. weather is the place the forecast is for, base is the booking you sleep at, hide switches off an automatic part.', type: obj({ title: [text(44), 1], weather: [place, 1], base: [text(20)], hide: [list(oneOf(['map', 'weather', 'overnight']), 1, 3)] }) },
  booking: { use: 'Stays and the car. Trip-wide, so no date.', type: obj({ name: [text(40), 1], where: [text(60), 1], kind: [oneOf(['stay', 'car']), 1], image: [image], status: [oneOf(['booked', 'to_book', 'cancelled']), 1], tone: [tone], from: [text(28), 1], to: [text(28), 1], conf: [conf], paid: [text(40)], due: [text(60)], note: [text(170)], place: [place, 1], links: [list(link, 1, 3)] }) },
};

/* ---------- operations ---------- */
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/, ID_HELP = 'id must be lowercase letters, numbers and dashes, up to 40 characters, for example "rain-noon"';
const BUCKET = { card: 'cards', stop: 'stops', widget: 'widgets' };
const only = (op, keys) => { const x = Object.keys(op).find(k => !['op', ...keys].includes(k)); if (x) bad(`${op.op}.${x} is not a field. Allowed: ${keys.join(', ')}`); };
const dayOf = (s, date) => s.days.find(d => d.date === date) ?? bad(`date must be one of: ${s.days.map(d => d.date).join(', ')}`);
const findStop = (s, id) => { for (const d of s.days) { const i = d.stops.findIndex(x => x.id === id && !x.movedTo); if (i >= 0) return { d, i, stop: d.stops[i] }; } bad(`no stop with id "${id}". Use get with a date to see ids`); };
const byTime = (a, b) => a.time.localeCompare(b.time), sortStops = d => d.stops.sort(byTime);
const prune = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
const checkEnd = s => { if (s.flight && s.kind !== 'flight') bad('stop.flight only goes on kind "flight"'); if (s.road && s.kind !== 'drive') bad('stop.road only goes on kind "drive"'); };

function retime(stop, to, now) {
  if (to === stop.time) return;
  const was = stop.was ?? stop.time;               // compare with the original plan, not the last nudge
  stop.time = to;
  if (was === to) { delete stop.was; delete stop.change; delete stop.changedAt; }
  else Object.assign(stop, { was, change: to < was ? 'earlier' : 'later', changedAt: now });
}

const RUN = {
  set(s, op, now) {
    only(op, ['kind', 'date', 'id', 'value']);
    const c = Object.hasOwn(COMPONENTS, op.kind ?? '') ? COMPONENTS[op.kind] : bad(`kind must be one of: ${Object.keys(COMPONENTS).join(', ')}`);
    const ctx = { places: s.places };
    if (op.kind === 'booking') {
      if (!ID.test(op.id ?? '')) bad(ID_HELP);
      const cur = s.bookings.find(x => x.id === op.id);
      if (!cur && s.bookings.length >= LIMITS.booking) bad(`there are already ${LIMITS.booking} bookings`);
      const next = prune({ ...cur, id: op.id, ...c.type(op.value, 'booking', ctx, !!cur) });
      s.bookings = cur ? s.bookings.map(x => x === cur ? next : x) : [...s.bookings, next];
      return `booking ${op.id} ${cur ? 'updated' : 'added'}`;
    }
    const d = dayOf(s, op.date);
    if (op.kind === 'day') {
      const v = c.type(op.value, 'day', ctx, true);
      if (v.base && !s.bookings.some(b => b.id === v.base)) bad(`day.base must be a booking id: ${s.bookings.map(b => b.id).join(', ')}`);
      const next = prune({ ...d, ...v }); Object.keys(d).forEach(k => delete d[k]); Object.assign(d, next);
      return `day ${op.date} updated`;
    }
    if (!ID.test(op.id ?? '')) bad(ID_HELP);
    const arr = d[BUCKET[op.kind]], i = arr.findIndex(x => x.id === op.id && !x.movedTo);
    if (i < 0 && op.kind === 'stop' && s.days.some(x => x.stops.some(y => y.id === op.id && !y.movedTo))) bad(`stop "${op.id}" is on another day. Use move to change its date`);
    if (i < 0 && arr.filter(x => !x.movedTo).length >= LIMITS[op.kind]) bad(`${op.date} already has ${LIMITS[op.kind]} of kind ${op.kind}, which is the most that fit. Remove or replace one: ${arr.map(x => x.id).join(', ')}`);
    if (op.kind === 'stop') {
      const cur = arr[i]?.flight, val = cur && op.value?.flight ? { ...op.value, flight: { ...cur, ...op.value.flight } } : op.value; // so a delay is just {flight:{status}}
      const v = c.type(val, 'stop', ctx, i >= 0);
      if (i >= 0) {
        const { time: t, ...rest } = v, merged = prune({ ...arr[i], ...rest });
        if (t) retime(merged, t, now);
        checkEnd(merged); arr[i] = merged;
      } else { checkEnd(v); arr.push({ id: op.id, ...v, change: 'new', changedAt: now }); }
      sortStops(d);
      return `stop ${op.id} ${i >= 0 ? 'updated' : 'added'}`;
    }
    const v = { id: op.id, ...c.type(op.value, op.kind, ctx) };
    if (v.until && v.until <= v.time) bad(`${op.kind}.until must be later than time`);
    if (v.type === 'ask' && arr[i] && JSON.stringify([arr[i].question, arr[i].options]) !== JSON.stringify([v.question, v.options])) bad(`"${op.id}" may already have answers. Use a new id for a different question`);
    i >= 0 ? arr[i] = v : arr.push(v);
    arr.sort(byTime);
    return `${op.kind} ${op.id} ${i >= 0 ? 'replaced' : 'added'}`;
  },
  move(s, op, now) {
    only(op, ['id', 'date', 'time']);
    const { d, i, stop } = findStop(s, op.id), to = op.date ? dayOf(s, op.date) : d;
    if (!op.date && !op.time) bad('move needs a date, a time, or both');
    const t = op.time ? time(op.time, 'move.time') : stop.time;
    if (to === d) { retime(stop, t, now); if (stop.end && stop.end <= t) delete stop.end; sortStops(d); return `stop ${op.id} now at ${t}`; }
    if (to.stops.filter(x => !x.movedTo).length >= LIMITS.stop) bad(`${op.date} already has ${LIMITS.stop} stops`);
    d.stops[i] = { id: stop.id, time: stop.time, title: stop.title, kind: stop.kind, place: stop.place, ...(stop.image && { image: stop.image }), movedTo: op.date, changedAt: now };
    const { was, change, changedAt, ...rest } = stop;
    to.stops = to.stops.filter(x => x.id !== op.id);  // drops the ghost when a stop moves back
    to.stops.push({ ...rest, time: t, change: 'moved', changedAt: now });
    if (stop.end && stop.end <= t) delete to.stops.at(-1).end;
    sortStops(to);
    return `stop ${op.id} moved to ${op.date} at ${t}`;
  },
  remove(s, op) {
    only(op, ['kind', 'date', 'id']);
    if (op.kind === 'booking') {
      if (!s.bookings.some(b => b.id === op.id)) bad(`booking id must be one of: ${s.bookings.map(b => b.id).join(', ')}`);
      const used = s.days.filter(d => d.base === op.id).map(d => d.date);
      if (used.length) bad(`booking "${op.id}" is where you sleep on ${used.join(', ')}. Set day.base on those days first`);
      s.bookings = s.bookings.filter(b => b.id !== op.id); return `booking ${op.id} removed`;
    }
    const d = dayOf(s, op.date), b = Object.hasOwn(BUCKET, op.kind ?? '') ? BUCKET[op.kind] : bad(`remove works on: ${Object.keys(BUCKET).join(', ')}, booking`);
    const n = d[b].length; d[b] = d[b].filter(x => x.id !== op.id);
    if (d[b].length === n) bad(`no ${op.kind} "${op.id}" on ${op.date}. There is: ${d[b].map(x => x.id).join(', ') || 'nothing'}`);
    return `${op.kind} ${op.id} removed`;
  },
};

export const MAX_OPS = 20;
/** All or nothing: returns {state, results} or throws an Error naming the op that failed. */
export function apply(state, ops, now = new Date().toISOString()) {
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) bad(`ops must be a list of 1 to ${MAX_OPS}`);
  const next = structuredClone(state);
  const results = ops.map((op, i) => {
    try {
      if (!op || !Object.hasOwn(RUN, op.op ?? '')) bad(`op must be one of: ${Object.keys(RUN).join(', ')}`);
      return RUN[op.op](next, op, now);
    } catch (e) { throw new Error(`ops[${i}]: ${e.message}`); }
  });
  next.updatedAt = now;
  return { state: next, results };
}

export function describe(state) {
  return {
    what: `A phone dashboard for a group trip, ${state.days[0].date} to ${state.days.at(-1).date}. You supply facts; the page owns layout, colour, order and motion. The page is public, so never send full confirmation codes, card numbers or passport details.`,
    call: { read: { op: 'get', date: 'YYYY-MM-DD (omit for a short overview)' }, write: { ops: ['1 to 20 operations, applied all or nothing'], dryRun: 'true checks without saving' }, undo: { op: 'undo', note: 'reverts the last write, up to 20 back' }, brief: { op: 'brief', date: 'YYYY-MM-DD (omit for today)', note: 'everything you need to write the top cards: the time now, next stop, weather and sea at each stop, money due, open bookings, tomorrow, and which cards are stale' } },
    study: {
      what: 'How the group uses the page, from people who joined. Private: only your key can read it, so never put it on the page or in the group chat.',
      report: '{op:"report", date?, person?}. Counted and ready to write up: people, group, items, how fast your updates reached them, answers, taps that did nothing.',
      events: '{op:"events", date?, person?, type?, page?}. Every single event, 300 a page.', changes: '{op:"changes", date?, page?}. Everything you changed and when, 20 a page.',
      rename: '{op:"rename", from, to}. Fixes a misspelt name or joins two together.', forget: '{op:"forget", person}. Deletes all their data for good. Only when that person asks.',
      types: EVENTS, context: 'Each event also has the current or next stop and the minutes until it starts, negative once it has started. Times are Dominican.',
    },
    operations: {
      set: '{op:"set", kind, date, id, value}. Creates or updates. For an existing stop, day or booking, send only the fields that change, and null to clear one. Other kinds are replaced whole.',
      move: '{op:"move", id, date?, time?}. Changes when a stop happens.',
      remove: '{op:"remove", kind, date, id}',
    },
    kinds: Object.fromEntries(Object.entries(COMPONENTS).map(([k, c]) => [k, { use: c.use, ...(c.perDay && { maxPerDay: c.perDay }), value: docOf(c.type) }])),
    automatic: ['everything on Today is sorted by time, so give each item the time it matters', 'weather per part of the day, rain chart, sea state, exchange rate, sunset and UV', 'next stop, map, route and Google Maps links', 'New, Earlier, Later and Moved chips', 'cards and widgets disappear at their until time'],
    topCards: ['Aim for 2 to 4. One subject per card.', 'Set time to when it matters, and until to when it stops mattering.', 'Add a link only when tapping it does the job, such as calling or paying.', 'Use the label "Needs you now" for a task, and remove the card when it is done.', 'Colour is only ever the small chip, set by tone. The card stays neutral.'],
    style: ['Sentence case, plain words, lead with the fact: "Rain peaks at 12:30".', 'Only post what you verified. If unsure, leave it out.', 'Send tone "urgent" only when ignoring it would break the plan.', 'Write times inside text as "3 PM" or "8:30 PM".', 'Remove cards and widgets once they no longer apply.'],
    dates: state.days.map(d => d.date), places: Object.fromEntries(Object.entries(state.places).map(([k, p]) => [k, p.name])), bookings: state.bookings.map(b => b.id),
    example: { ops: [{ op: 'move', id: 'tres-ojos', time: '13:30' }, { op: 'set', kind: 'card', date: '2026-12-25', id: 'rain-shift', value: { time: '13:30', until: '16:30', tone: 'caution', icon: 'rainy', label: 'Weather shift', title: 'Los Tres Ojos is now 1:30 PM', body: 'Moved up an hour because showers build after 3 PM.' } }] },
  };
}
