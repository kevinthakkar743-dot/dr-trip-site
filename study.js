// The trip study. Nothing is recorded until someone types their name and taps Join, and they can stop or delete it any time.
// Events wait on the phone until the API confirms them, so a beach with no signal loses nothing.
const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const ME = 'dr-study', QUEUE = 'dr-study-queue', ANSWERS = 'dr-study-answers', IDLE = 60_000, NEAR = 1000; // metres

export function study({ url, on, h, moment, spots, changed }) {
  let me = get(ME), sending = false, touched = Date.now(), active = 0, deepest = 0, dwell = new Map(), here = false, lastPlace = 0, broke = 0;
  const joined = () => on && !!me?.name;

  function log(e, target = null, v = null) {
    if (!joined()) return;
    me = get(ME); if (!me?.name) return; // stopped in another tab
    me.n = (me.n ?? 0) + 1;
    if (!put(ME, me)) return;
    put(QUEUE, [...(get(QUEUE) ?? []), { n: me.n, t: Date.now(), e, on: target, v: v == null ? null : Math.round(v), ...moment() }].slice(-3000));
    if (get(QUEUE)?.length >= 40) send();
  }
  async function send() {
    const batch = (get(QUEUE) ?? []).slice(0, 50);
    if (!joined() || sending || !batch.length) return;
    sending = true; let more = false;
    try {
      const phone = { w: innerWidth, dark: matchMedia('(prefers-color-scheme: dark)').matches, touch: matchMedia('(pointer: coarse)').matches, places: !!me.places };
      // text/plain on purpose: it needs no preflight, so it still goes out while the page is closing
      const r = await fetch(url, { method: 'POST', body: JSON.stringify({ device: me.device, person: me.name, sent: Date.now(), phone, events: batch }), keepalive: true });
      if (r.ok || r.status === 400 || r.status === 413) { const done = new Set(batch.map(x => x.n)); put(QUEUE, (get(QUEUE) ?? []).filter(x => !done.has(x.n))); more = r.ok && get(QUEUE)?.length > 0; }
    } catch { /* no signal: it stays queued */ }
    sending = false; if (more) send();
  }

  /* ---------- visits ---------- */
  function arrive(load) { if (here || !joined()) return; here = true; active = 0; deepest = 0; dwell = new Map(); touched = Date.now(); log('open', null, load); whereabouts(); send(); }
  function leave() {
    if (!here) return; here = false;
    for (const [k, ms] of dwell) if (ms >= 1000) log('seen', k, ms);
    log('scroll', null, deepest); log('leave', null, active); send();
  }
  setInterval(() => { // once a second: what is on screen, while someone is actually using it
    if (!here || document.hidden || Date.now() - touched > IDLE) return;
    active += 1000; deepest = Math.max(deepest, Math.min(100, Math.round((scrollY + innerHeight) / document.documentElement.scrollHeight * 100)));
    if (document.querySelector('dialog[open]')) return;
    for (const el of document.querySelectorAll('main [data-k]')) {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0), t = Math.min(r.bottom, innerHeight) - Math.max(r.top, 64);
      if (w > r.width * .6 && t > Math.min(r.height, innerHeight) * .6) dwell.set(el.dataset.k, (dwell.get(el.dataset.k) ?? 0) + 1000);
    }
  }, 1000);
  setInterval(() => { if (!document.hidden) send(); }, 15_000);
  for (const t of ['pointerdown', 'scroll', 'keydown']) addEventListener(t, () => { touched = Date.now(); }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => document.hidden ? leave() : arrive());
  addEventListener('pagehide', leave);
  addEventListener('online', send);
  for (const t of ['error', 'unhandledrejection']) addEventListener(t, () => { if (broke++ < 5) log('error', 'page:error'); });

  /* ---------- taps ---------- */
  addEventListener('click', e => {
    if (!e.isTrusted || !joined() || !(e.target instanceof Element) || e.target.closest('dialog, .opt')) return;
    const hit = e.target.closest('a, button, .tap, .bars'), item = e.target.closest('[data-k]'), k = item?.dataset.k ?? 'page:other';
    if (!hit) return e.target.closest('main') && log('tap', k);
    if (hit.role === 'tab') return log('tab', hit.id.replace('tab-', 'tab:'));
    if (hit.matches('.bars')) return log('chart', k);
    if (hit.matches('.gmaps')) return log('map', k);
    if (hit.matches('a')) return log(hit.protocol === 'tel:' ? 'call' : 'link', k, item ? [...item.querySelectorAll('a:not(.gmaps)')].indexOf(hit) : null);
    const toggle = hit.matches('[aria-expanded]') ? hit : hit.querySelector('[aria-expanded]');
    if (toggle) log(toggle.getAttribute('aria-expanded') === 'true' ? 'collapse' : 'expand', k);
  }, true);

  /* ---------- places: worked out on the phone, coordinates never leave it ---------- */
  function whereabouts() {
    if (!me?.places || Date.now() - lastPlace < 6e5) return; lastPlace = Date.now();
    navigator.geolocation?.getCurrentPosition(({ coords: c }) => {
      const far = p => Math.hypot((p.lat - c.latitude) * 111_320, (p.lon - c.longitude) * 111_320 * Math.cos(c.latitude * Math.PI / 180));
      const near = spots().map(p => [far(p), p.k]).sort((a, b) => a[0] - b[0])[0];
      log('at', near && near[0] <= NEAR ? near[1] : 'page:elsewhere');
    }, () => {}, { maximumAge: 6e5, timeout: 15_000 });
  }

  /* ---------- the sheet ---------- */
  function sheet() {
    if (document.querySelector('dialog[open]')) return;
    const name = h('input', { id: 'who', autocomplete: 'given-name', autocapitalize: 'words', maxlength: 16, enterkeyhint: 'done', placeholder: 'First name', value: me?.name ?? '' });
    const places = h('input', { type: 'checkbox', role: 'switch' }); places.checked = !!me?.places;
    const say = h('p.err', { role: 'alert' }), close = () => { box.close(); box.remove(); };
    const save = e => {
      e.preventDefault(); const v = name.value.trim();
      if (!/^\p{L}{1,16}$/u.test(v)) { say.textContent = 'Type just your first name, letters only.'; return name.focus(); }
      const fresh = !me?.name;
      me = { device: me?.device ?? uuid(), n: me?.n ?? 0, name: v[0].toUpperCase() + v.slice(1).toLowerCase(), places: places.checked };
      if (!put(ME, me)) { me = null; say.textContent = 'This browser is not letting the page remember you. Turn off private browsing and try again.'; return; }
      close(); lastPlace = 0; fresh ? arrive() : whereabouts(); changed();
    };
    const stop = () => { me = { off: true }; put(ME, me); put(QUEUE, null); here = false; close(); changed(); };
    const wipe = async e => {
      e.target.disabled = true; say.textContent = '';
      const ok = await fetch(url, { method: 'POST', body: JSON.stringify({ device: me.device, forget: true }) }).then(r => r.ok, () => false);
      if (ok) { put(ANSWERS, null); return stop(); }
      e.target.disabled = false; say.textContent = 'Could not delete it. Try again when you have signal.';
    };
    const box = h('dialog.sheet', { 'aria-labelledby': 'sheet-title' }, h('form', { onsubmit: save },
      h('h2', { id: 'sheet-title', tabindex: -1, autofocus: '' },  joined() ? `You joined as ${me.name}` : 'Join the trip study?'),
      h('p.b', null, 'Kevin is studying how we use this page on the trip. If you join, it saves your name with what you tap, what you look at, for how long, and when. Only Kevin and Muse, the Meta AI assistant that updates this page, can read it.'),
      h('label.field', null, h('span', null, 'Your first name'), name),
      h('label.switch', null, h('span', null, h('b', null, 'Include where I am'), h('small', null, 'Saves which planned stop you are at, or "elsewhere". Your exact location stays on your phone.')), places), say,
      h('div.btns', null, h('button.btn.main', { type: 'submit' }, joined() ? 'Save' : 'Join'), joined() ? [h('button.btn', { type: 'button', onclick: stop }, 'Stop saving'), h('button.btn', { type: 'button', onclick: wipe }, 'Delete my data')] : h('button.btn', { type: 'button', onclick: stop }, 'No thanks')),
      h('p.b.fine', null, 'You can change this at the bottom of Itinerary.')));
    box.addEventListener('close', () => box.remove()); // Escape or back: ask again next time
    box.addEventListener('click', e => { if (e.target === box && joined()) close(); });
    document.body.append(box); box.showModal();
  }
  const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));

  return {
    on, log, sheet, joined, name: () => me?.name,
    start: load => { if (!on) return; if (joined()) arrive(load); else if (!me?.off) setTimeout(sheet, 1200); },
    answer: id => get(ANSWERS)?.[id], setAnswer: (id, v) => { put(ANSWERS, { ...get(ANSWERS), [id]: v }); log('answer', `widget:${id}`, v); send(); },
  };
}
