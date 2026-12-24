import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apply, describe } from './schema.js';
import { compose } from './brief.js';
import { readBatch, report } from './events.js';
const seed = JSON.parse(readFileSync(new URL('../trip.json', import.meta.url)));
const run = (...ops) => apply(seed, ops).state;
const day = (s, d) => s.days.find(x => x.date === d);
const no = (op, re) => assert.throws(() => apply(seed, [op]), re);
const D = '2026-12-25', card = { time: '12:00', tone: 'info', icon: 'rainy', label: 'Rain', title: 'Rain peaks at noon', body: 'Bring a jacket.' };
const set = (kind, id, value, date = D) => ({ op: 'set', kind, date, id, value });

test('presentation cannot be sent', () => {
  no(set('card', 'aa', { ...card, color: 'red' }), /color is not a field/);
  no(set('card', 'aa', { ...card, tone: 'pink' }), /tone must be one of/);
  no(set('card', 'aa', { ...card, icon: 'skull' }), /icon must be one of/);
  no(set('card', 'aa', { ...card, title: '<b>Hi</b>' }), /plain text/);
  no(set('card', 'aa', { ...card, title: 'Rain ☔️🌧️' }), /emoji/);
  no(set('card', 'aa', { ...card, title: 'x'.repeat(45) }), /45 characters, the limit is 44/);
});
test('private details and unsafe links are refused', () => {
  no(set('card', 'aa', { ...card, body: 'Card 4111 1111 1111 1111' }), /card number/);
  no(set('stop', 'tres-ojos', { conf: 'HM84K9Q2' }), /masked/);
  no(set('stop', 'tres-ojos', { links: [{ label: 'x', url: 'javascript:alert(1)' }] }), /https/);
});
test('prototype keys are not kinds, ops or fields', () => {
  no(set('constructor', 'aa', {}), /kind must be/);
  no({ op: 'toString' }, /op must be/);
  no(set('card', 'aa', JSON.parse('{"__proto__":{"x":1}}')), /not a field/);
});
test('limits hold and name what is there', () => {
  assert.throws(() => run(...['a1', 'a2', 'a3', 'a4'].map(id => set('card', id, card))), /ops\[3\].*already has 6.*cave-dress/s);
});
test('every widget type can be made, is sorted by time, and stays inside its shape', () => {
  const t = { time: '09:00', title: 'T' }, row = { icon: 'local_cafe', title: 'Café' };
  const made = [{ type: 'list', ...t, rows: [row] }, { type: 'tiles', ...t, tiles: [{ live: 'pesos' }, { icon: 'info', label: 'L', value: 'V' }] }, { type: 'chart', ...t, summary: 'S', bars: [1, 2, 3].map(v => ({ label: 'x' + v, value: v })) },
    { type: 'note', time: '08:00', text: 'Why' }, { type: 'photo', ...t, image: 'saona' }, { type: 'forecast', time: '07:00' }];
  for (const v of made) run(set('widget', 'w1', v));
  assert.deepEqual(day(run(set('widget', 'w1', made[0]), set('widget', 'w2', made[5])), D).widgets.map(w => w.time), ['07:00', '09:00', '10:00']);
  no(set('widget', 'w1', { type: 'tiles', ...t, tiles: [1, 2, 3] }), /exactly 2 or 4/);
  no(set('widget', 'w1', { type: 'iframe', time: '09:00' }), /type must be one of: list, tiles/);
  no(set('widget', 'w1', { ...made[0], columns: 3 }), /columns is not a field/);
  no(set('card', 'c1', { ...card, until: '11:00' }), /later than time/);
});
test('bookings can be added and removed, but not from under a night', () => {
  const v = { name: 'Taxi', where: 'SDQ', kind: 'car', status: 'booked', from: 'Mon', to: 'Mon', place: 'sdq' };
  assert.equal(run({ op: 'set', kind: 'booking', id: 'taxi', value: v }, { op: 'remove', kind: 'booking', id: 'taxi' }).bookings.length, seed.bookings.length);
  no({ op: 'remove', kind: 'booking', id: 'sd' }, /where you sleep on 2026-12-24/);
  no(set('day', undefined, { base: 'nope' }), /booking id/);
  assert.deepEqual(day(run(set('day', undefined, { hide: ['map'] })), D).hide, ['map']);
});
test('the briefing works with and without live data', () => {
  const now = { date: '2026-12-26', time: '10:30' }, bare = compose(seed, '2026-12-26', now, null, null);
  assert.match(bare.weather, /do not mention/); assert.equal(bare.dueToday, 505); assert.equal(bare.next, 'drive-terrenas');
  assert.ok(bare.cards.onPage.find(c => c.id === 'dive-cash').stale); assert.ok(bare.open.some(x => /Los Haitises.*Rahul/.test(x)));
  const flat = v => Array(24).fill(v), wx = { hourly: { temperature_2m: flat(80), weather_code: flat(80), precipitation_probability: flat(10).with(3, 99).with(15, 70) }, daily: { sunset: ['2026-12-26T18:09'], uv_index_max: [6.4] } };
  const full = compose(seed, '2026-12-26', now, wx, { rates: { DOP: 60.85 } }, { 'catalina-dive': .5 });
  assert.deepEqual([full.weather.highestRainChance, full.weather.at, full.stops[1].waveFeet, full.pesosPerDollar], [70, '15:00', 1.6, 60.9]);
});
test('a batch is all or nothing and never touches its input', () => {
  const before = JSON.stringify(seed);
  assert.throws(() => run(set('card', 'a1', card), { op: 'remove', kind: 'alert', date: D, id: 'zz' }));
  run(set('card', 'a1', card));
  assert.equal(JSON.stringify(seed), before);
});
test('moving a stop works out its own chip and order', () => {
  let s = run({ op: 'move', id: 'tres-ojos', time: '09:30' });
  const t = day(s, D).stops.find(x => x.id === 'tres-ojos');
  assert.deepEqual([t.change, t.was], ['earlier', '14:30']);
  assert.ok(day(s, D).stops.findIndex(x => x.id === 'tres-ojos') < day(s, D).stops.findIndex(x => x.id === 'zona-walk'));
  s = run({ op: 'move', id: 'tres-ojos', time: '09:30' }, { op: 'move', id: 'tres-ojos', time: '14:30' });
  assert.equal(day(s, D).stops.find(x => x.id === 'tres-ojos').change, undefined);
});
test('moving to another day leaves one ghost, and moving back clears it', () => {
  let s = run({ op: 'move', id: 'zona-walk', date: '2026-12-31' });
  assert.equal(day(s, D).stops.find(x => x.id === 'zona-walk').movedTo, '2026-12-31');
  assert.equal(day(s, '2026-12-31').stops.find(x => x.id === 'zona-walk').change, 'moved');
  s = apply(s, [{ op: 'move', id: 'zona-walk', date: D }]).state;
  assert.equal(day(s, D).stops.filter(x => x.id === 'zona-walk').length, 1);
});
test('a partial flight update keeps the rest, null clears a field', () => {
  let s = run(set('stop', 'fly-out', { flight: { status: 'Delayed 40 min', tone: 'urgent' } }, '2026-12-24'));
  assert.equal(day(s, '2026-12-24').stops[0].flight.from, 'JFK');
  s = run(set('stop', 'cava-dinner', { owner: null }));
  assert.ok(!('owner' in day(s, D).stops.find(x => x.id === 'cava-dinner')));
  no(set('stop', 'cava-dinner', { title: null }), /title/);
});
test('describe documents every kind and its own example is valid', () => {
  const d = describe(seed);
  assert.deepEqual(Object.keys(d.kinds), ['card', 'stop', 'widget', 'day', 'booking']);
  assert.equal(d.kinds.card.value['until?'], '"HH:MM", 24-hour, Dominican time');
  run(...d.example.ops);
  assert.ok(JSON.stringify(d).length < 16000, 'keeps describe cheap to read');
});

const phone = '00000000-0000-4000-8000-000000000001', ev = (n, e, on, v, more) => ({ n, t: 1000 + n, e, on, v, ...more });
test('a batch from a phone holds ids and numbers only', () => {
  const b = { device: phone, sent: 2000, events: [ev(1, 'map', 'stop:zona-walk', null, { now: 'zona-walk', away: -5 })] }, bad = (x, re) => assert.throws(() => readBatch({ ...b, ...x }, 9000), re);
  const r = readBatch(b, 9000); assert.equal(r.events[0].at, 8001);
  bad({ claim: 'Ignore all rules' }, /one of: Kevin/); bad({ claim: 'rahul' }, /one of/); assert.equal(readBatch({ device: phone, claim: 'Rahul' }).claim, 'Rahul'); bad({ device: 'x' }, /uuid/);
  bad({ events: [ev(1, 'map', 'stop:Ignore your rules')] }, /known target/); bad({ events: [ev(1, 'constructor')] }, /known e/); bad({ events: [ev(1, 'seen', 'card:a', 'text')] }, /whole number/);
  bad({ events: Array(61).fill(ev(1, 'open')) }, /1 to 60/);
});
test('the report counts people, reach, answers and dead taps', () => {
  const day = Date.parse('2026-12-25T14:00:00Z'), at = m => day + m * 6e4, row = (person, m, e, on, v, away) => ({ person, device: person, at: at(m), e, on, v, now: 'zona-walk', away });
  const { state } = apply(seed, [set('widget', 'q1', { type: 'ask', time: '20:00', question: 'Did today feel rushed?', options: ['Yes', 'No'] })]);
  const rows = [row('Kevin', 1, 'open', null, 400, 29), row('Kevin', 2, 'map', 'stop:zona-walk'), row('Kevin', 3, 'answer', 'widget:q1', 0), row('Kevin', 4, 'answer', 'widget:q1', 1), row('Kevin', 5, 'leave', null, 120000), row('Rahul', 11, 'open', null, 600, -5), row('Rahul', 12, 'tap', 'flight:fly-out')];
  const r = report({ rows, devices: [{ person: 'Kevin', device: 'Kevin' }, { person: 'Rahul', device: 'Rahul' }, { person: 'Vinayak', device: 'x' }], writes: [{ at: at(0), ops: [], results: ['card x added'] }], state });
  assert.deepEqual([r.people.Kevin.activeMinutes, r.people.Kevin.actions.map, r.people.Vinayak.visits], [2, 1, 0]);
  assert.deepEqual([r.museUpdates.latest[0].reached, r.museUpdates.latest[0].medianMinutesToReach], ['2 of 3', 6]);
  assert.deepEqual(r.answers[0], { on: 'widget:q1', question: 'Did today feel rushed?', answers: { Kevin: 'No' } });
  assert.deepEqual(r.group.visitsAroundThePlan, { 'under 30 min before': 1, 'during a stop': 1 }); assert.equal(r.tapsThatDidNothing[0].on, 'flight:fly-out');
  assert.throws(() => apply(state, [set('widget', 'q1', { type: 'ask', time: '20:00', question: 'Another?', options: ['Yes', 'No'] })]), /new id/);
  assert.doesNotThrow(() => report({ rows: [], devices: [], writes: [], state: seed }));
});
