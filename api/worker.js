// GET  /        the whole trip, public, what the page reads
// POST /        Muse, with Authorization: Bearer <MUSE_KEY>
import { DurableObject } from 'cloudflare:workers';
import { apply, describe } from './schema.js';
import { brief } from './brief.js';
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

    if (req.method === 'GET') {
      const { rev, state } = await trip.read(), etag = `"${rev}"`;
      const headers = { ETag: etag, 'Cache-Control': 'no-cache' };
      if ((req.headers.get('If-None-Match') ?? '').replace('W/', '') === etag) return new Response(null, { status: 304, headers: { ...cors, ...headers } });
      return json(state, 200, headers);
    }
    if (req.method !== 'POST') return fail(405, 'Use GET to read or POST to write');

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
    this.hits = [];
  }
  save(state) {
    this.sql.exec('insert into revs (at, state) values (?, ?)', state.updatedAt, JSON.stringify(state));
    this.sql.exec('delete from revs where rev <= (select max(rev) from revs) - ?', UNDO + 1);
  }
  read() {
    const r = this.sql.exec('select rev, state from revs order by rev desc limit 1').one();
    return { rev: r.rev, state: JSON.parse(r.state) };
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
    if (body.op === 'undo') {
      if (this.sql.exec('select count(*) n from revs').one().n < 2) return { status: 409, body: { ok: false, error: 'Nothing left to undo' } };
      // rev must keep rising or a phone holding the old ETag would never see the undo
      const prev = JSON.parse(this.sql.exec('select state from revs order by rev desc limit 1 offset 1').one().state);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('delete from revs where rev in (select rev from revs order by rev desc limit 2)');
        this.save({ ...prev, updatedAt: new Date().toISOString() });
      });
      return { status: 200, body: { ok: true, rev: this.read().rev, results: ['last write undone'] } };
    }
    if (!('ops' in body)) return { status: 400, body: { ok: false, error: 'Send {"op":"describe"}, {"op":"brief"}, {"op":"get"}, {"op":"undo"} or {"ops":[...]}' } };
    try {
      const { state: next, results } = apply(state, body.ops);
      if (body.dryRun) return ok({ dryRun: true, results });
      this.save(next);
      return { status: 200, body: { ok: true, rev: this.read().rev, results } };
    } catch (e) { return { status: 422, body: { ok: false, error: e.message, saved: false } }; }
  }
}
