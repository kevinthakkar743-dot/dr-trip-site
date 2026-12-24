// What Muse needs to know before it writes the top cards. Facts only: Muse does the writing.
import { LIMITS } from './schema.js';
const TZ = 'America/Santo_Domingo', SEA = ['boat', 'dive', 'surf', 'beach'];
const getJson = async url => { try { const r = await fetch(url, { signal: AbortSignal.timeout(6000), cf: { cacheTtl: 600, cacheEverything: true } }); return r.ok ? await r.json() : null; } catch { return null; } };
const sky = c => c <= 1 ? 'clear' : c <= 3 ? 'cloudy' : c <= 48 ? 'fog' : c <= 57 ? 'drizzle' : c <= 67 ? 'rain' : c <= 82 ? 'showers' : 'thunderstorms';

/** Pure, so it can be tested without a network. `wx`, `fx` and `sea` may be null. */
export function compose(state, date, now, wx, fx, sea = {}) {
  const i = state.days.findIndex(d => d.date === date), d = state.days[i], ahead = state.days.slice(i, i + 3), next = state.days[i + 1];
  const place = p => typeof p === 'string' ? state.places[p].name : p.name, live = x => !x.movedTo && x.status !== 'cancelled', isToday = now.date === date;
  const stops = d.stops.filter(live), H = wx?.hourly, chance = H?.precipitation_probability?.map(v => v ?? 0);
  const peak = chance && chance.reduce((b, v, h) => h >= (isToday ? +now.time.slice(0, 2) : 6) && v > chance[b] ? h : b, isToday ? +now.time.slice(0, 2) : 6);
  return {
    now: `${now.date} ${now.time}`, date, title: d.title,
    next: isToday ? stops.find(s => s.time > now.time)?.id ?? null : stops[0]?.id ?? null,
    stops: stops.map(s => {
      const h = +s.time.slice(0, 2);
      return { id: s.id, time: s.time, ...(s.end && { end: s.end }), title: s.title, kind: s.kind, status: s.status ?? 'planned', place: place(s.place), ...(s.owner && { owner: s.owner }), ...(s.due && { due: s.due }), ...(s.flight && { flight: s.flight }), ...(s.road && { road: s.road }),
        ...(H && { weather: { tempF: Math.round(H.temperature_2m[h]), rainChance: chance[h], sky: sky(H.weather_code[h]) } }), ...(sea[s.id] != null && { waveFeet: +(sea[s.id] * 3.281).toFixed(1) }) };
    }),
    weather: H ? { for: place(d.weather), highestRainChance: chance[peak], at: `${String(peak).padStart(2, '0')}:00`, sunset: wx.daily.sunset[0].slice(11, 16), uvMax: Math.round(wx.daily.uv_index_max[0]) } : 'unavailable, so do not mention weather',
    pesosPerDollar: fx?.rates?.DOP ? +fx.rates.DOP.toFixed(1) : 'unavailable',
    dueToday: stops.reduce((n, s) => n + (s.due?.usd ?? 0), 0),
    open: [
      ...ahead.flatMap(x => x.stops.filter(s => live(s) && s.status === 'to_book').map(s => `Not booked: ${s.title}, ${x.date} ${s.time}${s.owner ? `, ${s.owner} is on it` : ''} (stop ${s.id})`)),
      ...ahead.slice(1).flatMap(x => x.stops.filter(s => live(s) && s.due).map(s => `Coming up to pay: $${s.due.usd}, ${s.due.label}, ${x.date} (stop ${s.id})`)),
      ...state.bookings.filter(b => b.tone === 'urgent').map(b => `Problem with ${b.name}: ${b.note} (booking ${b.id})`),
    ],
    tomorrow: next ? { date: next.date, title: next.title, first: next.stops.filter(live).slice(0, 2).map(s => `${s.time} ${s.title}`) } : null,
    cards: { onPage: d.cards.map(c => ({ ...c, stale: isToday && !!c.until && c.until <= now.time })), free: LIMITS.card - d.cards.length },
    widgets: d.widgets.map(w => `${w.time} ${w.type} ${w.id}`),
  };
}

export async function brief(state, wanted) {
  const s = new Date().toLocaleString('sv-SE', { timeZone: TZ }), now = { date: s.slice(0, 10), time: s.slice(11, 16) }, days = state.days;
  const d = days.find(x => x.date === (wanted ?? now.date)) ?? (now.date < days[0].date ? days[0] : days.at(-1)), at = p => typeof p === 'string' ? state.places[p] : p;
  const q = p => `latitude=${p.lat}&longitude=${p.lon}&timezone=${encodeURIComponent(TZ)}&start_date=${d.date}&end_date=${d.date}`, wet = d.stops.filter(x => !x.movedTo && SEA.includes(x.kind));
  const [wx, fx, ...seas] = await Promise.all([
    getJson(`https://api.open-meteo.com/v1/forecast?${q(at(d.weather))}&temperature_unit=fahrenheit&hourly=temperature_2m,precipitation_probability,weather_code&daily=sunset,uv_index_max`),
    getJson('https://open.er-api.com/v6/latest/USD'),
    ...wet.map(x => getJson(`https://marine-api.open-meteo.com/v1/marine?${q(at(x.place))}&hourly=wave_height`)),
  ]);
  return compose(state, d.date, now, wx, fx, Object.fromEntries(wet.map((x, i) => [x.id, seas[i]?.hourly?.wave_height?.[+x.time.slice(0, 2)] ?? null])));
}
