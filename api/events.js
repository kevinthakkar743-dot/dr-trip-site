// The trip study: what people do on the page. Only people who picked their name are recorded.
// The write side is public, so it takes ids, fixed words and numbers only. No free text can reach Muse through it.
export const EVENTS = {
  open: 'opened or came back to the page. v = load time in ms, empty when coming back',
  leave: 'left the page. v = ms of active use (stops counting after a minute without a touch)',
  scroll: 'deepest point reached before leaving. v = percent',
  tab: 'switched between Today and Itinerary',
  seen: 'item was on screen. v = ms, added up over the visit',
  expand: 'opened a stop, stay or day', collapse: 'closed it',
  map: 'opened Google Maps', call: 'tapped a phone link', link: 'tapped another link. v = which one, from 0',
  chart: 'touched a chart to read a value', tap: 'tapped something that does nothing, so they expected it to',
  update: 'a change from Muse reached this phone. v = seconds after Muse sent it',
  answer: 'answered an ask widget. v = option, from 0',
  at: 'phone was within 1 km of this planned stop, or page:elsewhere. Only from people who switched this on',
  offline: 'lost connection', online: 'got it back', error: 'something on the page broke',
};
const TARGET = /^(card|stop|insight|map|flight|widget|booking|day|tab|page):[a-z0-9-]{1,40}$/, SLUG = /^[a-z0-9-]{1,40}$/;
export const MAX = { batch: 60, perDeviceDay: 3000, devices: 25, body: 16_000 };
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const no = m => { throw new Error(m); };

export const PEOPLE = ['Kevin', 'Vinayak', 'Sivani', 'Chetna', 'Rahul'];
export const nameOf = v => PEOPLE.includes(v) ? v : no(`name must be one of: ${PEOPLE.join(', ')}`);

/** Checks a batch from a phone and puts its times on the server's clock. */
export function readBatch(b, now = Date.now()) {
  if (!b || typeof b !== 'object' || !/^[0-9a-f-]{36}$/.test(b.device ?? '')) no('device must be a uuid');
  if (b.forget === true) return { device: b.device, forget: true };
  const c = b.phone ?? {}, phone = { w: int(c.w, 100, 10000) ? c.w : null, dark: +!!c.dark, touch: +!!c.touch, places: +!!c.places };
  if (b.claim != null) return { device: b.device, claim: nameOf(b.claim), again: b.again === true, phone };
  if (!Array.isArray(b.events) || !b.events.length || b.events.length > MAX.batch) no(`events must be a list of 1 to ${MAX.batch}`);
  if (!int(b.sent, 1, 1e14)) no('sent must be a time in ms');
  const late = now - b.sent; // a phone with a wrong clock, or a queue sent hours later, still lands at the right time
  const events = b.events.map(e => {
    if (!int(e?.n, 0, 1e9) || !int(e.t, 1, 1e14) || !Object.hasOwn(EVENTS, e.e ?? '')) no('each event needs n, t and a known e');
    if (e.on != null && !TARGET.test(e.on)) no('on is not a known target');
    if (e.v != null && !int(e.v, 0, 1e9)) no('v must be a whole number');
    if (e.now != null && !SLUG.test(e.now)) no('now must be a stop id');
    if (e.away != null && !int(e.away, -20000, 20000)) no('away must be minutes');
    return { n: e.n, at: Math.min(now, Math.max(now - 30 * 864e5, e.t + late)), e: e.e, on: e.on ?? null, v: e.v ?? null, now: e.now ?? null, away: e.away ?? null };
  });
  return { device: b.device, events, phone };
}

/* ---------- reading ---------- */
const HERE = -4 * 36e5; // Dominican time, no daylight saving
export const local = ms => new Date(ms + HERE).toISOString().slice(0, 16).replace('T', ' ');
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const tally = list => Object.fromEntries(Object.entries(list.reduce((o, k) => (o[k] = (o[k] ?? 0) + 1, o), {})).sort((a, b) => b[1] - a[1]));
const sum = a => a.reduce((n, x) => n + (x ?? 0), 0), mins = ms => Math.round(ms / 6000) / 10;
const DEEDS = ['expand', 'map', 'call', 'link', 'chart', 'answer', 'tab'];

function titles(state, writes) {
  const t = {}, put = (k, id, v) => { if (v) t[`${k}:${id}`] ??= v; };
  for (const d of state.days) { put('day', d.date, d.title); for (const [k, b] of [['card', 'cards'], ['stop', 'stops'], ['widget', 'widgets']]) for (const x of d[b]) put(k, x.id, x.title ?? x.question ?? x.type); }
  for (const b of state.bookings) put('booking', b.id, b.name);
  for (const w of [...writes].reverse()) for (const o of w.ops ?? []) if (o.op === 'set') put(o.kind, o.id ?? o.date, o.value?.title ?? o.value?.question ?? o.value?.type); // things since removed
  return t;
}

/** Everything a write-up needs, already counted. rows: {person, device, at, e, on, v, now, away}, oldest first. */
export function report({ rows, devices, writes, state }) {
  const people = [...new Set(devices.map(d => d.person))], names = titles(state, writes), title = new Proxy(names, { get: (t, k) => t[k] ?? t[String(k).replace(/^(map|flight|insight):/, 'stop:')] }), of = (list, ...e) => list.filter(r => e.includes(r.e)), who = l => [...new Set(l.map(r => r.person))];
  const plannedStop = r => r.on !== 'page:elsewhere';
  const person = p => {
    const m = rows.filter(r => r.person === p), opens = of(m, 'open'), leaves = of(m, 'leave'), deeds = of(m, ...DEEDS), at = of(m, 'at'), dev = devices.filter(d => d.person === p);
    return {
      phones: dev.length, darkMode: dev.some(d => d.dark), sharesPlace: dev.some(d => d.places), firstSeen: opens[0] && local(opens[0].at), lastSeen: m.length ? local(m.at(-1).at) : null,
      visits: opens.length, visitsByDay: tally(opens.map(r => local(r.at).slice(0, 10))), activeMinutes: mins(sum(leaves.map(r => r.v))), medianVisitSeconds: leaves.length ? Math.round(median(leaves.map(r => r.v)) / 1000) : null,
      medianScrollPercent: median(of(m, 'scroll').map(r => r.v)), actions: tally(deeds.map(r => r.e)), itineraryVisits: of(m, 'tab').filter(r => r.on === 'tab:itinerary').length,
      mostUsed: Object.entries(tally(deeds.filter(r => r.on && r.e !== 'tab').map(r => r.on))).slice(0, 6).map(([k, n]) => ({ on: k, title: title[k], times: n })),
      tapsThatDidNothing: of(m, 'tap').length, timesOffline: of(m, 'offline').length, ...(at.length && { atAPlannedStop: `${at.filter(plannedStop).length} of ${at.length} checks` }),
    };
  };
  const opens = of(rows, 'open'), bucket = a => a == null ? 'unknown' : a <= 0 ? 'during a stop' : a <= 30 ? 'under 30 min before' : a <= 120 ? '30 min to 2 hr before' : 'more than 2 hr before';
  const targets = [...new Set(rows.map(r => r.on).filter(k => k && !/^(tab|page):/.test(k)))].map(k => {
    const m = rows.filter(r => r.on === k), seen = of(m, 'seen');
    return { on: k, title: title[k], seenBy: who(seen), secondsOnScreen: Math.round(sum(seen.map(r => r.v)) / 1000), actions: tally(of(m, ...DEEDS).map(r => r.e)), actedOnBy: who(of(m, ...DEEDS)), tapsThatDidNothing: of(m, 'tap').length };
  }).sort((a, b) => b.secondsOnScreen - a.secondsOnScreen);
  const arrive = of(rows, 'open', 'update');
  const reach = writes.slice(-40).map(w => {
    const first = people.map(p => arrive.find(r => r.person === p && r.at >= w.at)).filter(Boolean).map(r => (r.at - w.at) / 6e4);
    return { at: local(w.at), what: w.results, reached: `${first.length} of ${people.length}`, medianMinutesToReach: first.length ? Math.round(median(first) * 10) / 10 : null };
  });
  const asked = {}; for (const r of of(rows, 'answer')) (asked[r.on] ??= {})[r.person] = r.v; // the latest answer counts
  const widget = id => state.days.flatMap(d => d.widgets).find(w => w.id === id) ?? writes.flatMap(w => w.ops ?? []).findLast(o => o.op === 'set' && o.kind === 'widget' && o.id === id)?.value;
  return {
    people: Object.fromEntries(people.map(p => [p, person(p)])),
    group: {
      joined: people.length, visits: opens.length, activeMinutes: mins(sum(of(rows, 'leave').map(r => r.v))), visitsByHour: Object.fromEntries(Object.entries(tally(opens.map(r => local(r.at).slice(11, 13)))).sort()),
      visitsAroundThePlan: tally(opens.map(r => bucket(r.away))), visitsByStop: tally(opens.map(r => r.now).filter(Boolean)), actions: tally(of(rows, ...DEEDS).map(r => r.e)),
      medianLoadMs: median(of(rows, 'open').filter(r => r.v != null).map(r => r.v)), timesOffline: of(rows, 'offline').length, errors: of(rows, 'error').length,
    },
    items: targets.slice(0, 40), notOpenedByAnyone: state.days.flatMap(d => d.cards).map(c => `card:${c.id}`).filter(k => !rows.some(r => r.on === k && r.e === 'seen')),
    museUpdates: { sent: writes.length, latest: reach },
    answers: Object.entries(asked).map(([k, a]) => { const w = widget(k.slice(7)); return { on: k, question: w?.question, answers: Object.fromEntries(Object.entries(a).map(([p, v]) => [p, w?.options?.[v] ?? v])) }; }),
    tapsThatDidNothing: Object.entries(tally(of(rows, 'tap').map(r => r.on))).slice(0, 10).map(([k, n]) => ({ on: k, title: title[k], times: n })),
    readWithCare: ['Only people who picked their name are here. Name who is missing and do not guess why.', 'Five people at most: give counts, such as "3 of 5", not percentages or statistical claims.', 'On screen is not the same as read. Check with an ask widget or by asking them.', 'People were told their taps are saved, and Kevin also built the page, so report Kevin separately.', 'Say what you saw, then what you think it means, and keep the two apart.'],
  };
}
