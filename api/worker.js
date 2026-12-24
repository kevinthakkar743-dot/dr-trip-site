// GET  /        the whole trip, public, what the page reads
// POST /        Muse, with Authorization: Bearer <MUSE_KEY>
// POST /events  phones of people who joined the trip study, from the trip page only. Nobody can read it back without the key
import { DurableObject } from 'cloudflare:workers';
import { apply, describe } from './schema.js';
import { brief } from './brief.js';
import { EVENTS, MAX, PEOPLE, local, nameOf, readBatch, report } from './events.js';
import seed from '../trip.json';

const MAX_BODY = 32_000, PER_MINUTE = 40, UNDO = 20;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'If-None-Match', 'Access-Control-Expose-Headers': 'ETag' };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...headers } });
const fail = (status, error, headers) => json({ ok: false, error }, status, headers);

async function sameKey(given, real) {
  if (!real) return false; // no key configured means nobody can write
  const h = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [a, b] = await Promise.all([h(given), h(real)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Max-Age': '86400' } });
    const trip = env.TRIP.get(env.TRIP.idFromName('trip'));

    const path = new URL(req.url).pathname;
    if (path === '/people' && req.method === 'GET') return json(await trip.people(new URL(req.url).searchParams.get('device')), 200, { 'Cache-Control': 'no-store' });
    if (req.method === 'GET') {
      const { rev, state } = await trip.read(), etag = `"${rev}"`;
      const headers = { ETag: etag, 'Cache-Control': 'no-cache' };
      if ((req.headers.get('If-None-Match') ?? '').replace('W/', '') === etag) return new Response(null, { status: 304, headers: { ...cors, ...headers } });
      return json(state, 200, headers);
    }
    if (req.method !== 'POST') return fail(405, 'Use GET to read or POST to write');

    if (path === '/events') {
      if (req.headers.get('Origin') !== env.SITE) return fail(403, 'Only the trip page can send events');
      const raw = await req.text(); if (raw.length > MAX.body) return fail(413, 'Too much at once');
      let batch; try { batch = readBatch(JSON.parse(raw)); } catch (e) { return fail(400, e.message); }
      const r = await trip.collect(batch); return json(r.body, r.status);
    }
    if (!await sameKey((req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''), env.MUSE_KEY)) return fail(401, 'Send the header Authorization: Bearer <key>');
    const raw = await req.text();
    if (raw.length > MAX_BODY) return fail(413, `Body is over ${MAX_BODY} characters. Send fewer operations`);
    let body; try { body = JSON.parse(raw); } catch { return fail(400, 'Body must be JSON. Start with {"op":"describe"}'); }
    if (!body || typeof body !== 'object') return fail(400, 'Body must be a JSON object. Start with {"op":"describe"}');
    const r = await trip.handle(body);
    if (r.brief) return json({ ok: true, ...await brief(r.brief, body.date) });
    return json(r.body, r.status, r.status === 429 ? { 'Retry-After': '60' } : {});
  },
};

export class Trip extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('create table if not exists revs (rev integer primary key autoincrement, at text not null, state text not null)');
    if (!this.sql.exec('select 1 from revs limit 1').toArray().length) this.save(seed);
    this.sql.exec('create table if not exists writes (id integer primary key, at integer not null, ops text not null, results text not null)');
    this.sql.exec('create table if not exists devices (device text primary key, person text not null, said text not null, since integer not null, day text not null, today integer not null, w integer, dark integer, touch integer, places integer)');
    this.sql.exec('create table if not exists events (device text not null, n integer not null, at integer not null, e text not null, target text, v integer, now text, away integer, primary key (device, n)) without rowid');
    this.hits = []; this.sends = [];
  }
  save(state) {
    this.sql.exec('insert into revs (at, state) values (?, ?)', state.updatedAt, JSON.stringify(state));
    this.sql.exec('delete from revs where rev <= (select max(rev) from revs) - ?', UNDO + 1);
  }
  read() {
    const r = this.sql.exec('select rev, state from revs order by rev desc limit 1').one();
    return { rev: r.rev, state: JSON.parse(r.state) };
  }
  collect(b) {
    const now = Date.now(), day = local(now).slice(0, 10);
    this.sends = this.sends.filter(t => now - t < 60_000);
    if (this.sends.push(now) > 150) return { status: 429, body: { ok: false } };
    if (b.forget) { this.drop([b.device]); return { status: 200, body: { ok: true } }; }
    const had = this.sql.exec('select person, day, today from devices where device = ?', b.device).toArray()[0], { w, dark, touch, places } = b.phone;
    if (b.claim) { // one name, one person. again is the same person on a second phone or browser
      const { free } = this.people(b.device);
      if (!b.again && !free.includes(b.claim)) return { status: 409, body: { ok: false, error: 'taken' } };
      if (!had && this.sql.exec('select count(*) c from devices').one().c >= MAX.devices) return { status: 403, body: { ok: false, error: 'The study is full' } };
      this.sql.exec('insert into devices (device, person, said, since, day, today, w, dark, touch, places) values (?,?,?,?,?,?,?,?,?,?) on conflict (device) do update set person = excluded.person, said = excluded.said, places = excluded.places', b.device, b.claim, b.claim, now, day, had?.day === day ? had.today : 0, w, dark, touch, places);
      return { status: 200, body: { ok: true } };
    }
    if (!had) return { status: 409, body: { ok: false, error: 'join first' } };
    const used = had.day === day ? had.today : 0;
    if (used + b.events.length > MAX.perDeviceDay) return { status: 403, body: { ok: false, error: 'Enough for today' } };
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('update devices set day = ?, today = ?, w = ?, dark = ?, touch = ?, places = ? where device = ?', day, used + b.events.length, w, dark, touch, places, b.device);
      for (const x of b.events) this.sql.exec('insert or ignore into events values (?,?,?,?,?,?,?,?)', b.device, x.n, x.at, x.e, x.on, x.v, x.now, x.away); // a resend is ignored
    });
    return { status: 200, body: { ok: true } };
  }
  /** Names still free, names in use, and the one this phone holds. */
  people(device) {
    const all = this.sql.exec('select device, person from devices').toArray(), you = all.find(d => d.device === device)?.person, used = new Set(all.map(d => d.person).filter(p => p !== you)); // your own name stays yours, on every phone you use
    return { free: PEOPLE.filter(p => !used.has(p)), taken: PEOPLE.filter(p => used.has(p)), ...(you && { you }) };
  }
  drop(devices) { this.ctx.storage.transactionSync(() => { for (const d of devices) { this.sql.exec('delete from events where device = ?', d); this.sql.exec('delete from devices where device = ?', d); } }); }
  log(ops, results) { this.sql.exec('insert into writes (at, ops, results) values (?,?,?)', Date.now(), JSON.stringify(ops), JSON.stringify(results)); }
  /** The study, for Muse. Returns undefined when the op is not one of these. */
  study(body, state) {
    const devices = this.sql.exec('select * from devices').toArray(), names = [...new Set(devices.map(d => d.person))].sort();
    const known = p => names.includes(p) ? p : (() => { throw new Error(`person must be one of: ${names.join(', ') || 'nobody has joined yet'}`); })();
    if (body.op === 'rename') { const from = known(body.from), to = nameOf(body.to); this.sql.exec('update devices set person = ? where person = ?', to, from); return { results: [`${from} is now ${to}`] }; }
    if (body.op === 'forget') { const p = known(body.person); this.drop(devices.filter(d => d.person === p).map(d => d.device)); return { results: [`everything about ${p} deleted`] }; }
    if (!['report', 'events', 'changes'].includes(body.op)) return;
    if (body.date && !/^\d{4}-\d\d-\d\d$/.test(body.date)) throw new Error('date must be YYYY-MM-DD');
    if (body.person) known(body.person);
    if (body.type && !Object.hasOwn(EVENTS, body.type)) throw new Error(`type must be one of: ${Object.keys(EVENTS).join(', ')}`);
    const on = ms => !body.date || local(ms).startsWith(body.date), page = Number.isInteger(body.page) && body.page > 0 ? body.page : 1, cut = (list, size) => ({ total: list.length, page, pages: Math.max(1, Math.ceil(list.length / size)), list: list.slice((page - 1) * size, page * size) });
    const writes = this.sql.exec('select at, ops, results from writes order by id').toArray().map(w => ({ at: w.at, ops: JSON.parse(w.ops), results: JSON.parse(w.results) }));
    if (body.op === 'changes') { const { list, ...n } = cut(writes.filter(w => on(w.at)), 20); return { ...n, changes: list.map(w => ({ ...w, at: local(w.at) })) }; }
    const whose = Object.fromEntries(devices.map(d => [d.device, d.person]));
    const rows = this.sql.exec('select device, at, e, target, v, now, away from events order by at, device, n').toArray().map(({ target, ...r }) => ({ person: whose[r.device], ...r, on: target })).filter(r => on(r.at) && (!body.person || r.person === body.person));
    if (body.op === 'report') return { for: { date: body.date ?? 'whole trip', person: body.person ?? 'everyone' }, ...report({ rows, devices: devices.filter(d => !body.person || d.person === body.person), writes: writes.filter(w => on(w.at)), state }) };
    const { list, ...n } = cut(rows.filter(r => !body.type || r.e === body.type), 300);
    return { ...n, columns: ['time', 'person', 'event', 'on', 'v', 'nowOrNextStop', 'minutesUntilIt'], events: list.map(r => [new Date(r.at - 144e5).toISOString().slice(0, 19).replace('T', ' '), r.person, r.e, r.on, r.v, r.now, r.away]) };
  }
  handle(body) {
    const now = Date.now();
    this.hits = this.hits.filter(t => now - t < 60_000);
    if (this.hits.length >= PER_MINUTE) return { status: 429, body: { ok: false, error: `More than ${PER_MINUTE} calls in a minute. Wait 60 seconds, and group changes into one ops list` } };
    this.hits.push(now);

    const { rev, state } = this.read(), ok = extra => ({ status: 200, body: { ok: true, rev, ...extra } });
    if (body.op === 'describe') return ok(describe(state));
    if (body.op === 'brief') return !body.date || state.days.some(d => d.date === body.date) ? { status: 200, brief: state } : { status: 400, body: { ok: false, error: `date must be one of: ${state.days.map(d => d.date).join(', ')}` } };
    if (body.op === 'get') {
      if (!body.date) return ok({ updatedAt: state.updatedAt, days: state.days.map(d => ({ date: d.date, title: d.title, cards: d.cards.map(x => x.id), stops: d.stops.filter(x => !x.movedTo).map(x => `${x.time} ${x.id}`), widgets: d.widgets.map(x => x.id) })) });
      const day = state.days.find(d => d.date === body.date);
      return day ? ok({ day }) : { status: 400, body: { ok: false, error: `date must be one of: ${state.days.map(d => d.date).join(', ')}` } };
    }
    try { const s = this.study(body, state); if (s) return ok(s); } catch (e) { return { status: 400, body: { ok: false, error: e.message } }; }
    if (body.op === 'undo') {
      if (this.sql.exec('select count(*) n from revs').one().n < 2) return { status: 409, body: { ok: false, error: 'Nothing left to undo' } };
      // rev must keep rising or a phone holding the old ETag would never see the undo
      const prev = JSON.parse(this.sql.exec('select state from revs order by rev desc limit 1 offset 1').one().state);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('delete from revs where rev in (select rev from revs order by rev desc limit 2)');
        this.save({ ...prev, updatedAt: new Date().toISOString() });
      });
      this.log([], ['last write undone']);
      return { status: 200, body: { ok: true, rev: this.read().rev, results: ['last write undone'] } };
    }
    if (!('ops' in body)) return { status: 400, body: { ok: false, error: 'Send {"op":"describe"}, {"op":"brief"}, {"op":"get"}, {"op":"report"}, {"op":"events"}, {"op":"changes"}, {"op":"undo"} or {"ops":[...]}' } };
    try {
      const { state: next, results } = apply(state, body.ops);
      if (body.dryRun) return ok({ dryRun: true, results });
      this.save(next); this.log(body.ops, results);
      return { status: 200, body: { ok: true, rev: this.read().rev, results } };
    } catch (e) { return { status: 422, body: { ok: false, error: e.message, saved: false } }; }
  }
}
