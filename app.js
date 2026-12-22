/* Salve ("Sana Anima, Longa Vita Est"; formerly Fuerza): strength, running, food and recovery. Vanilla JS, offline-first PWA.
 * Data:   data/exercises.json, data/routines.json, data/plan.json (authored, deployed with the app)
 * Logs:   IndexedDB "fuerza" (name kept from the old app name so phones keep their data; store "logs"), current session + settings in store "kv".
 */
'use strict';

const VERSION = '1.0.4';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const DAYS_L = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const FEELS = [['😌', 'Fácil'], ['🙂', 'Bien'], ['😮‍💨', 'Dura'], ['🥵', 'Al límite']];
const ZONES = {legs: 'Pierna y cadera', iso: 'Isométricos', calf: 'Pie y gemelo', plyo: 'Pliometría', upper: 'Tren superior', shoulder: 'Hombro', core: 'Core', pilates: 'Pilates y movilidad', cardio: 'Cardio'};
const EQUIP = {kb: 'Kettlebell', db: 'Mancuernas', band: 'Goma', bar: 'Torre', box: 'Cajón', rope: 'Comba', bw: 'Peso corporal', gym: 'Gimnasio'};

/* ------------------------------------------------------------------ dates */
const urlToday = new URLSearchParams(location.search).get('hoy'); // ?hoy=2026-11-23 for testing
function today() { if (urlToday) return urlToday; const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtD = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return fmtD(d); };
const monday = s => { const d = parseD(s); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return fmtD(d); };
const nice = s => { const d = parseD(s); return `${DAYS_L[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const short = s => { const d = parseD(s); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const mmss = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };

/* ------------------------------------------------------------------ storage */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('fuerza', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('logs', {keyPath: 'id'}); r.result.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => { const db = await open(); return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store); const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); }); };
  return {
    allLogs: () => tx('logs', 'readonly', s => s.getAll()),
    putLog: l => tx('logs', 'readwrite', s => s.put(l)),
    delLog: id => tx('logs', 'readwrite', s => s.delete(id)),
    clearLogs: () => tx('logs', 'readwrite', s => s.clear()),
    get: k => tx('kv', 'readonly', s => s.get(k)),
    set: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
    del: k => tx('kv', 'readwrite', s => s.delete(k)),
  };
})();

/* ------------------------------------------------------------------ state
 * Bundled with the app (public): exercise catalogue, library routines, a default plan.
 * Private data repo (synced, cached in kv "remote"): users.json, routines.json, users/<id>/plan.json, users/<id>/logs/.
 * cfg (kv "cfg"): {repo, token, user} when synced, or {local: true, user: 'yo'} for offline-only use.
 */
const S = {ex: {}, exList: [], routines: {}, routineList: [], plan: {}, logs: [], allLogs: [],
  settings: {sound: true, vibrate: true}, cur: null, ui: {},
  bundled: {routines: [], plan: {}}, cfg: null, remote: null, user: null, users: [], sync: {state: 'idle'}};

async function load() {
  const j = u => fetch(u, {cache: 'no-cache'}).then(r => { if (!r.ok) throw new Error(u); return r.json(); });
  const [ex, rt, plan] = await Promise.all([j('data/exercises.json'), j('data/routines.json'), j('data/plan.json')]);
  S.exList = ex; ex.forEach(e => S.ex[e.id] = e);
  S.bundled = {routines: rt, plan};
  S.cfg = await DB.get('cfg') || null;
  S.remote = await DB.get('remote') || null;
  S.allLogs = await DB.allLogs();
  S.settings = Object.assign(S.settings, await DB.get('settings') || {});
  S.cur = await DB.get('current') || null;
  derive();
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
}

/** Recompute everything that depends on the current user and the synced data. */
function derive() {
  const R = S.remote || {};
  S.users = (R.users && R.users.users) || [{id: 'yo', name: 'Yo', goalPerWeek: 2, extras: S.bundled.plan.extras || []}];
  S.user = (S.cfg && S.cfg.user) || S.users[0].id;
  const me = S.users.find(u => u.id === S.user) || S.users[0];
  S.me = me;
  const all = [...S.bundled.routines.map(r => Object.assign({}, r, {_src: 'lib'})),
    ...((R.routines && R.routines.routines) || []).map(r => Object.assign({}, r, {_src: 'data'}))];
  const byId = {}; all.forEach(r => byId[r.id] = r);           // synced routines override library ones with the same id
  S.allRoutines = byId;
  S.routineList = Object.values(byId).filter(r => !r.for || !r.for.length || r.for.includes(S.user));
  S.routines = {}; Object.values(byId).forEach(r => S.routines[r.id] = r); // keep all resolvable (old logs/plans)
  // personal adjustments: a routine with "overrides": <id> and "for": [me] replaces <id> for me, under the same id
  Object.values(byId).forEach(r => { if (r.overrides && byId[r.overrides] && (r.for || []).includes(S.user)) S.routines[r.overrides] = Object.assign({}, r, {id: r.overrides, _ovr: r.id}); });
  S.routineList = S.routineList.filter(r => !r.overrides).map(r => S.routines[r.id]);
  const up = (R.plans || {})[S.user];
  S.plan = Object.assign({}, S.bundled.plan, up ? {weekly: up.weekly || {}, dates: up.dates || {}} : {},
    {goalPerWeek: me.goalPerWeek || S.bundled.plan.goalPerWeek || 2, extras: me.extras || S.bundled.plan.extras || []});
  S.logs = S.allLogs.filter(l => (l.user || S.user) === S.user).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
  deriveActs();
}
// pain check after a session: users.json "painCheck": "rodilla" | "espalda" | … (old "kneeCheck": true = rodilla)
const painArea = () => (S.me && (S.me.painCheck || (S.me.kneeCheck ? 'rodilla' : null))) || 'rodilla';
const kneeOn = () => S.settings['knee_' + S.user] ?? !!(S.me && (S.me.painCheck || S.me.kneeCheck || S.me.id === 'yo'));
const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
const watchTxt = l => l.garmin && l.garmin.avgHR ? ` · ⌚ ${Math.round(l.garmin.avgHR)} ppm` : '';
function watchCard(g) {
  if (!g) return '';
  const te = g.aerobicTE != null ? ` · efecto aeróbico ${Math.round(g.aerobicTE * 10) / 10}` : '';
  const named = (g.sets || []).filter(x => x.garmin);
  return `<div class="card"><h3>⌚ Reloj</h3><p class="small">${g.durationMin} min · FC media ${Math.round(g.avgHR || 0)} / máx ${Math.round(g.maxHR || 0)} ppm · ${Math.round(g.calories || 0)} kcal · carga ${Math.round(g.load || 0)}${te}</p>
    ${named.length ? `<p class="tiny mut">El reloj contó ${named.length} series con ejercicio.</p>` : (g.sets || []).length <= 1 ? '<p class="tiny mut">El reloj no separó series: si cargas el entreno en el fénix, contará cada serie.</p>' : ''}</div>`;
}
const painTxt = l => { const v = l.pain ?? l.knee; return v != null ? ` · ${l.painArea || 'rodilla'} ${v}/10` : ''; };

/* ------------------------------------------------------------------ Garmin activities (runs, trail, ski…)
 * users/<id>/activities/YYYY-MM.json, written by the data repo's GitHub Action (tools/garmin_sync.py), started by garminAuto() and by a schedule:
 * {"activities": {"<id>": {id, date, start, sport, name, durationMin, km, elevGain, paceSec, avgHR, calories, …}},
 *  "days": {"YYYY-MM-DD": {kcal, activeKcal, steps, restingHR}}}
 * A strength activity already merged into a log (log.garmin.activityId) or logged in the app the same morning is
 * not shown twice: it gets _log.
 */
const SPORT = {run: ['🏃', 'Carrera'], trail: ['⛰️', 'Trail'], ski: ['⛷️', 'Esquí'], hike: ['🥾', 'Montaña'], walk: ['🚶', 'Caminata'],
  bike: ['🚴', 'Bici'], strength: ['💪', 'Fuerza (reloj)'], swim: ['🏊', 'Natación'], cardio: ['❤️', 'Cardio'], mobility: ['🧘', 'Movilidad'], other: ['⌚', 'Actividad']};
const sportOf = a => SPORT[a.sport] || SPORT.other;
const isRun = a => a.sport === 'run' || a.sport === 'trail';
const km1 = v => (Math.round(v * 10) / 10).toLocaleString('es');
const hmin = m => { m = Math.round(m || 0); return m >= 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)}'` : `${m}'`; };
const paceTxt = a => a.paceSec && isRun(a) ? `${mmss(a.paceSec)}/km` : a.kmh ? `${km1(a.kmh)} km/h` : '';
function actLine(a) {
  return [a.km ? `${km1(a.km)} km` : '', hmin(a.durationMin), paceTxt(a), a.elevGain >= 30 ? `+${a.elevGain} m` : '', a.avgHR ? `❤ ${a.avgHR}` : '']
    .filter(Boolean).join(' · ');
}
function deriveActs() {
  const R = S.remote || {}, me = `users/${S.user}/activities/`;
  const acts = [], days = {};
  Object.entries(R.acts || {}).forEach(([p, f]) => { if (!p.startsWith(me) || !f) return;
    Object.values(f.activities || {}).forEach(a => acts.push(Object.assign({}, a)));
    Object.assign(days, f.days || {}); });
  acts.sort((a, b) => (a.start || '').localeCompare(b.start || ''));
  const merged = new Set(S.logs.map(l => l.garmin && l.garmin.activityId).filter(Boolean).map(String));
  const t = s => s ? new Date(s).getTime() : NaN;   // log.start is UTC ISO; a.start is the watch's local time (no zone = local)
  acts.forEach(a => { if (a.sport !== 'strength') return;
    if (merged.has(String(a.id))) { a._log = true; return; }
    const ta = t(a.start); // local time of the watch vs the log's ISO start: same day and within 2 h counts as the same session
    a._log = S.logs.some(l => l.date === a.date && (!l.start || isNaN(ta) || Math.abs(t(l.start) - ta) < 2 * 3600e3)); });
  S.acts = acts; S.gdays = days; S.kpis = (R.kpis && R.kpis.updated) ? R.kpis : null;
}
const actsOn = date => (S.acts || []).filter(a => a.date === date && !a._log);
const actsIn = (from, to) => (S.acts || []).filter(a => a.date >= from && a.date <= to && !a._log);
function runStats(from, to) {
  const rs = actsIn(from, to).filter(isRun), all = actsIn(from, to).filter(a => a.sport !== 'strength');
  return {n: rs.length, km: rs.reduce((s, a) => s + (a.km || 0), 0), elev: all.reduce((s, a) => s + (a.elevGain || 0), 0),
    min: all.reduce((s, a) => s + (a.durationMin || 0), 0), kcal: all.reduce((s, a) => s + (a.calories || 0), 0), other: all.length - rs.length};
}
function actCard(a) {
  const [ic, lab] = sportOf(a);
  return `<a class="card li act" href="#/act/${a.id}" style="text-decoration:none;color:inherit;display:flex;gap:12px;align-items:center"><span style="font-size:1.8rem">${ic}</span>
    <div class="grow"><b>${esc(a.name || lab)}</b><div class="mut small">${esc(actLine(a))}</div></div><span class="mut">›</span></a>`;
}
function actRow(a) {
  const [ic, lab] = sportOf(a);
  return `<li><a class="li" href="#/act/${a.id}"><span style="font-size:1.4rem;width:28px;text-align:center">${ic}</span><div class="grow"><b>${esc(a.name || lab)}</b><div class="mut small">${esc(short(a.date))} · ${esc(actLine(a))}</div></div>›</a></li>`;
}
/** km per week (bars), for the running card in Historial. */
function kmBars(weeks) {
  const W = 360, H = 140, L = 8, R = 8, T = 18, B = 22, n = weeks.length, bw = (W - L - R) / n;
  const hi = Math.max(10, ...weeks.map(w => w.km));
  const Y = v => T + (hi - v) / hi * (H - T - B);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Kilómetros por semana">
    ${weeks.map((w, i) => `<rect x="${L + i * bw + 3}" y="${Y(w.km)}" width="${bw - 6}" height="${Math.max(0, H - B - Y(w.km))}" rx="4" style="fill:var(--acc);opacity:${i === n - 1 ? .55 : 1}"><title>Semana del ${esc(short(w.m))}: ${km1(w.km)} km</title></rect>
      ${w.km ? `<text x="${L + i * bw + bw / 2}" y="${Y(w.km) - 3}" text-anchor="middle" style="fill:var(--ink);font-size:11px">${Math.round(w.km)}</text>` : ''}
      ${(n - 1 - i) % 3 === 0 ? `<text x="${L + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" style="fill:var(--mut);font-size:11px">${parseD(w.m).getDate()}/${parseD(w.m).getMonth() + 1}</text>` : ''}`).join('')}
  </svg>`;
}
/** One line for Comida: what the watch says the day burned, and the day's activities. */
function garminDayHTML(date) {
  const d = (S.gdays || {})[date], acts = actsOn(date).concat((S.acts || []).filter(a => a.date === date && a._log));
  if (!d && !acts.length) return '';
  const burn = d && d.kcal ? `⌚ Gasto${d.partial ? ' hasta ahora' : ''}: <b>${d.kcal.toLocaleString('es')} kcal</b>${d.activeKcal ? ` (${d.activeKcal.toLocaleString('es')} activas)` : ''}${d.steps ? ` · ${d.steps.toLocaleString('es')} pasos` : ''}` : '';
  const list = acts.map(a => `${sportOf(a)[0]} ${esc(a.km ? km1(a.km) + ' km' : hmin(a.durationMin))}`).join(' · ');
  return `<p class="small mut" style="margin:6px 0">${burn}${burn && list ? '<br>' : ''}${list}</p>`;
}
/* ------------------------------------------------------------------ Garmin KPIs ("Forma")
 * users/<id>/kpis.json = latest snapshot (VO2max, training status and load, race predictions, fitness age);
 * the day by day values (sleep, Body Battery, resting HR, HRV, VO2max, load, half-marathon prediction) are in the
 * "days" of the activities files. Everything is optional: without a watch none of this is shown.
 */
const hms = s => { s = Math.round(s); const h = Math.floor(s / 3600); return h ? `${h}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}` : mmss(s); };
const toSec = t => (t || '').split(':').reduce((a, b) => a * 60 + (+b || 0), 0);
const STATUS = {PRODUCTIVE: ['Productivo', 'acc'], MAINTAINING: ['Mantenimiento', ''], RECOVERY: ['Recuperación', ''], PEAKING: ['En pico de forma', 'acc'],
  UNPRODUCTIVE: ['Improductivo', 'warn'], DETRAINING: ['Perdiendo forma', 'warn'], OVERREACHING: ['Sobrecarga', 'warn'], STRAINED: ['Forzado', 'warn'], NO_STATUS: ['Sin estado', '']};
const statusOf = k => { if (!k || typeof k !== 'string') return null; const key = Object.keys(STATUS).sort((a, b) => b.length - a.length).find(x => k.startsWith(x)); return key ? STATUS[key] : [cap(k.toLowerCase().replace(/_\d+$/, '').replace(/_/g, ' ')), '']; };
const ACWR = {LOW: 'baja', OPTIMAL: 'óptima', HIGH: 'alta', VERY_HIGH: 'muy alta'};
const BALANCE = {AEROBIC_LOW_SHORTAGE: 'te falta rodaje suave (Z2)', AEROBIC_HIGH_SHORTAGE: 'te falta trabajo de umbral / tempo', ANAEROBIC_SHORTAGE: 'te faltan series cortas e intensas',
  BALANCED: 'equilibrada', ABOVE_TARGETS: 'por encima de lo necesario', BELOW_TARGETS: 'por debajo de lo necesario', AEROBIC_LOW_FOCUS: 'centrada en rodaje suave',
  AEROBIC_HIGH_FOCUS: 'centrada en umbral', ANAEROBIC_FOCUS: 'centrada en intensidad'};
const RACE = {half: ['Media maratón', 'half'], marathon: ['Maratón', 'marathon'], '10k': ['10K', '10k'], '5k': ['5K', '5k']};
const daysTo = d => Math.round((parseD(d) - parseD(today())) / 864e5);
/** Days with Garmin daily values, newest last; `n` days back from today. */
function gTrend(key, n = 60) { const from = addDays(today(), -n); return Object.entries(S.gdays || {}).filter(([d, v]) => d >= from && v[key] != null).sort().map(([d, v]) => ({x: d, y: v[key]})); }
function lastDay(keys) { const ds = Object.keys(S.gdays || {}).sort().reverse(); for (const d of ds) { const v = S.gdays[d]; if (keys.some(k => v[k] != null)) return Object.assign({date: d}, v); } return null; }
const hasForma = () => !!(S.kpis || Object.keys(S.gdays || {}).length || (S.me && S.me.races || []).some(r => r.date >= today()));
function nextRace() { return ((S.me && S.me.races) || []).filter(r => r.date >= today()).sort((a, b) => a.date.localeCompare(b.date))[0] || null; }
function raceLine(r) {
  if (!r) return '';
  const K = S.kpis || {}, pred = RACE[r.dist] && K.race && K.race[RACE[r.dist][1]], tgt = r.target ? toSec(r.target) : 0, n = daysTo(r.date);
  const vs = pred && tgt ? (pred <= tgt ? ` <span class="pr">✓ ya en objetivo</span>` : ` <span class="mut">· te faltan ${mmss(pred - tgt)}</span>`) : '';
  return `🏁 <b>${esc(r.name)}</b>: ${n === 0 ? '¡hoy!' : n === 1 ? 'mañana' : `en ${n} días`}${pred ? `<br><span class="small">Predicción del reloj <b>${hms(pred)}</b>${tgt ? ` · objetivo ${esc(r.target)}` : ''}${vs}</span>` : r.target ? ` · objetivo ${esc(r.target)}` : ''}`;
}
/* Readiness ("disposición para entrenar"): computed by tools/garmin_sync.py from overnight HRV, resting HR, sleep,
 * Body Battery and load against the person's own baseline -> days[date].ready = {score, level, parts, why}. */
const READY = {alta: ['acc', 'Buen día para calidad: series, umbral o la fuerza pesada.'], normal: ['', 'Entrena según el plan, sin buscar marcas.'],
  baja: ['warn', 'Mejor rodaje suave en Z1-Z2 o movilidad. Si toca fuerza, la versión exprés.'], 'muy baja': ['warn', 'Hoy suma más recuperar: descanso o paseo.']};
const READY_PART = {hrv: 'VFC nocturna', sleep: 'Sueño', rhr: 'FC en reposo', bb: 'Body Battery', load: 'Carga'};
const readyToday = () => ((S.gdays || {})[today()] || {}).ready || null;
function readyHTML(r, big) {
  if (!r) return '';
  const [cls, tip] = READY[r.level] || ['', ''];
  return `<div class="row" style="gap:12px;align-items:center"><div class="ready ${cls}" style="${big ? 'width:74px;height:74px;font-size:1.7rem' : ''}">${r.score}</div>
    <div class="grow"><b>Disposición ${esc(r.level)}</b><div class="small">${esc(tip)}</div>${(r.why || []).length ? `<div class="tiny mut">${r.why.map(esc).join(' · ')}</div>` : ''}</div></div>`;
}
/** Linear fit y = a + b·x over [{x: date, y}] -> value on `date`. */
function project(pts, date) {
  const X = p => (parseD(p) - parseD(pts[0].x)) / 864e5, n = pts.length;
  const mx = pts.reduce((s, p) => s + X(p.x), 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  const b = pts.reduce((s, p) => s + (X(p.x) - mx) * (p.y - my), 0) / (pts.reduce((s, p) => s + (X(p.x) - mx) ** 2, 0) || 1);
  return my + b * (X(date) - mx);
}
/** "Lo que Garmin Connect no te dice": energy balance, km ramp, intensity split, race projection, long run, D+. */
async function insightsHTML() {
  const t = today(), mon = monday(t), out = [];
  // energy balance: what Comida says he ate vs what the watch says he burned, last 7 finished days with both
  if (S.me && S.me.food && typeof FOOD !== 'undefined' && FOOD.eaten) {
    const ds = [...Array(14)].map((_, i) => addDays(t, -1 - i));
    const ate = await FOOD.eaten(ds);
    const both = ate.filter(x => x.n >= 2 && !x.pending && (S.gdays[x.date] || {}).kcal && !(S.gdays[x.date] || {}).partial).slice(0, 7);
    if (both.length >= 3) {
      const inK = both.reduce((s, x) => s + x.kcal, 0) / both.length, outK = both.reduce((s, x) => s + S.gdays[x.date].kcal, 0) / both.length, bal = inK - outK;
      out.push(`<h3>⚖️ Balance energético</h3><p class="small">Últimos ${both.length} días con comidas y reloj: comes <b>${Math.round(inK).toLocaleString('es')}</b> y gastas <b>${Math.round(outK).toLocaleString('es')}</b> kcal/día →
        <b class="${bal > 150 ? 'fwarn' : ''}">${bal > 0 ? '+' : ''}${Math.round(bal)} kcal/día</b>, unos <b>${km1(bal * 7 / 7700)} kg/semana</b>.</p>
        <p class="tiny mut">El gasto del reloj suele pasarse un 10 %. Si el peso no baja con −300 kcal/día aquí, el reloj sobreestima.</p>`);
    }
  }
  // km ramp and D+ (durability for the mountain race)
  const wk = [0, 1, 2, 3, 4].map(i => runStats(addDays(mon, -7 * i), addDays(mon, -7 * i + 6)));
  const base = (wk[1].km + wk[2].km + wk[3].km + wk[4].km) / 4;
  if (base > 5) {
    const last = wk[1], ramp = Math.round((last.km / base - 1) * 100);
    out.push(`<h3>📈 Progresión de volumen</h3><p class="small">Semana pasada <b>${km1(last.km)} km</b> y <b>+${last.elev.toLocaleString('es')} m</b>; media de 4 semanas ${km1(base)} km (${ramp >= 0 ? '+' : ''}${ramp} %).
      ${ramp > 15 ? ' <span class="fwarn">Sube más de un 10-15 %: es como se cargan las rodillas.</span>' : ramp < -30 ? ' Semana de descarga.' : ' Progresión sana.'}
      Esta semana llevas ${km1(wk[0].km)} km.</p>`);
  }
  // intensity distribution (HR zones of runs, last 28 days)
  const z = [0, 0, 0, 0, 0]; actsIn(addDays(t, -27), t).filter(isRun).forEach(a => (a.zones || []).forEach((m, i) => z[i] += m || 0));
  const zt = z.reduce((a, b) => a + b, 0);
  if (zt > 60) {
    const easy = Math.round((z[0] + z[1]) / zt * 100), mid = Math.round(z[2] / zt * 100), hard = 100 - easy - mid;
    out.push(`<h3>🎚️ Intensidad (28 días)</h3><div class="zbar"><i style="width:${easy}%;background:#4D8FCC"></i><i style="width:${mid}%;background:#D99A2B"></i><i style="width:${hard}%;background:#C0492B"></i></div>
      <p class="small">Suave Z1-2 <b>${easy} %</b> · Z3 <b>${mid} %</b> · Z4-5 <b>${hard} %</b>. ${easy < 70 ? 'Demasiado en zona media: rueda más lento los días suaves para llegar al ~80 % suave.' : 'Buen reparto 80/20.'}</p>`);
  }
  // longest run in 4 weeks
  const lr = actsIn(addDays(t, -27), t).filter(isRun).sort((a, b) => (b.km || 0) - (a.km || 0))[0];
  if (lr && lr.km) out.push(`<h3>🏃 Tirada más larga (4 semanas)</h3><p class="small"><b>${km1(lr.km)} km</b>, ${hmin(lr.durationMin)}${lr.elevGain ? `, +${lr.elevGain} m` : ''} · ${esc(short(lr.date))}</p>`);
  // race projection: trend of the half-marathon prediction to race day
  const r = ((S.me && S.me.races) || []).filter(x => x.date >= t && x.dist === 'half').sort((a, b) => a.date.localeCompare(b.date))[0];
  const hp = gTrend('half', 56);
  if (r && hp.length >= 8 && daysTo(hp[hp.length - 1].x) > -3 && (parseD(hp[hp.length - 1].x) - parseD(hp[0].x)) / 864e5 >= 21) {
    const proj = project(hp, r.date), tgt = toSec(r.target);
    out.push(`<h3>🎯 Proyección ${esc(r.name)}</h3><p class="small">Si sigues la tendencia de las últimas 8 semanas, el ${esc(short(r.date))} el reloj predeciría <b>${hms(proj)}</b>${tgt ? ` (objetivo ${esc(r.target)}: ${proj <= tgt ? '<span class="pr">llegas</span>' : `te faltarían ${mmss(proj - tgt)}`})` : ''}.</p>`);
  }
  return out.length ? `<h2>Lo que Garmin Connect no te dice</h2><div class="card">${out.join('')}</div>` : '';
}
/** Compact card for Hoy: last night, Body Battery, resting HR, VO2max, training status, next race. */
function formaCard() {
  if (!hasForma()) return '';
  const K = S.kpis || {}, d = lastDay(['sleepH', 'sleepScore', 'bbHigh', 'restingHR']) || {}, st = statusOf(K.status);
  const tile = (v, l) => v != null && v !== '' ? `<div class="grow" style="text-align:center"><div style="font-size:1.25rem;font-weight:700">${v}</div><div class="tiny mut">${l}</div></div>` : '';
  const tiles = [tile(d.sleepH != null ? `${km1(d.sleepH)} h` : null, `sueño${d.sleepScore ? ' · ' + d.sleepScore : ''}`), tile(d.bbHigh ?? null, 'Body Battery'),
    tile(d.restingHR ?? null, 'FC reposo'), tile(K.vo2max ? km1(K.vo2max) : null, 'VO2max')].filter(Boolean).slice(0, 4).join('');
  const r = nextRace();
  return `<a class="card" href="#/forma" style="display:block;text-decoration:none;color:inherit"><div class="row between"><h3 style="margin:0">Forma</h3><span class="small">${st ? `<span class="chip ${st[1]}">${esc(st[0])}</span>` : ''}<span class="mut">›</span></span></div>
    ${readyToday() ? `<div style="margin-top:10px">${readyHTML(readyToday())}</div>` : ''}
    ${tiles ? `<div class="row" style="margin-top:10px">${tiles}</div>` : ''}
    ${r ? `<p class="small" style="margin:10px 0 0">${raceLine(r)}</p>` : ''}</a>`;
}
async function viewForma() {
  const K = S.kpis || {}, st = statusOf(K.status), d = lastDay(['sleepH', 'sleepScore', 'bbHigh', 'restingHR']) || {};
  let html = `<a href="#/hoy" class="small">‹ Hoy</a><h1>Forma</h1>${K.updated ? `<p class="tiny mut">Garmin, actualizado ${esc(short(K.updated.slice(0, 10)))} ${esc(K.updated.slice(11, 16))}</p>` : ''}`;
  const rd = readyToday();
  const rpts = Object.entries(S.gdays || {}).filter(([dd, v]) => dd >= addDays(today(), -30) && v.ready).sort().map(([dd, v]) => ({x: dd, y: v.ready.score, label: String(v.ready.score)}));
  if (rd || rpts.length) html += `<h2>Disposición para entrenar</h2><div class="card">${rd ? readyHTML(rd, true) : '<p class="small mut">La de hoy se calcula cuando llega el sueño del reloj.</p>'}
    ${rd ? `<div style="margin-top:10px">${Object.entries(rd.parts || {}).map(([k, v]) => `<div class="row" style="gap:8px;margin:3px 0"><span class="small" style="width:104px">${READY_PART[k] || k}</span><div class="grow" style="background:var(--line);border-radius:6px;height:10px"><div style="width:${v}%;background:${v >= 70 ? 'var(--acc)' : v >= 45 ? '#D99A2B' : '#C0492B'};height:10px;border-radius:6px"></div></div><span class="small" style="width:28px;text-align:right">${v}</span></div>`).join('')}</div>` : ''}
    ${rpts.length >= 3 ? lineSVG(rpts, {aria: 'Disposición 30 días', h: 140, zero: true}) : ''}
    <p class="tiny mut">Estimación propia con tu VFC nocturna y tu FC en reposo frente a tu media, el sueño, el Body Battery y la carga. El fénix 6 no la calcula.</p></div>`;
  const races = ((S.me && S.me.races) || []).filter(r => r.date >= today());
  if (races.length) html += `<div class="card">${races.map(r => `<p style="margin:6px 0">${raceLine(r)}</p>`).join('')}</div>`;
  if (K.race) html += `<h2>Predicción de carrera</h2><div class="card"><table>${['5k', '10k', 'half', 'marathon'].map(k => [k, RACE[k]]).map(([k, [lab, f]]) => K.race[f] ? `<tr><td>${lab}</td><td style="text-align:right"><b>${hms(K.race[f])}</b></td><td class="small mut" style="text-align:right">${mmss(K.race[f] / {half: 21.0975, marathon: 42.195, '10k': 10, '5k': 5}[k])}/km</td></tr>` : '').join('')}</table></div>`;
  if (st || K.acute || K.vo2max) {
    html += `<h2>Entrenamiento</h2><div class="card">${st ? `<p><span class="chip ${st[1]}" style="font-size:.95rem">${esc(st[0])}</span></p>` : ''}
      <div class="row" style="text-align:center">${K.vo2max ? `<div class="grow"><div class="big-num">${km1(K.vo2max)}</div><div class="mut small">VO2max</div></div>` : ''}
      ${K.acute ? `<div class="grow"><div class="big-num">${K.acute}</div><div class="mut small">carga 7 días${K.chronic ? ` <span class="tiny">(crónica ${K.chronic})</span>` : ''}</div></div>` : ''}
      ${K.acwr ? `<div class="grow"><div class="big-num">${km1(K.acwr)}</div><div class="mut small">ratio aguda/crónica${K.acwrStatus ? ` · ${esc(ACWR[K.acwrStatus] || K.acwrStatus.toLowerCase())}` : ''}</div></div>` : ''}</div>
      ${K.loadBalance ? `<p class="small" style="margin-top:10px">Carga del último mes: <b>${esc(BALANCE[K.loadBalance] || K.loadBalance.toLowerCase().replace(/_/g, ' '))}</b>${K.loadMonthly ? `<br><span class="tiny mut">suave ${K.loadMonthly.low ?? '–'} · intensa ${K.loadMonthly.high ?? '–'} · anaeróbica ${K.loadMonthly.anaerobic ?? '–'}</span>` : ''}</p>` : ''}
      ${K.acwr > 1.5 ? '<p class="note">La carga de esta semana sube muy rápido respecto a tu base: ojo con las rodillas, mejor una sesión suave.</p>' : ''}</div>`;
  }
  if (K.fitnessAge) html += `<h2>Edad física</h2><div class="card"><div class="row between"><div><div class="big-num">${km1(K.fitnessAge)}<span class="mut" style="font-size:1rem"> años</span></div><div class="mut small">${K.age ? `tienes ${K.age}: ${K.fitnessAge < K.age ? `<span class="pr">${km1(K.age - K.fitnessAge)} años más joven</span>` : 'iguala tu edad'}` : ''}</div></div>
      ${K.achievableAge ? `<div class="small mut" style="text-align:right">Alcanzable<br><b>${km1(K.achievableAge)}</b></div>` : ''}</div><p class="tiny mut">Según Garmin, a partir de VO2max, FC en reposo, grasa corporal y actividad intensa.</p></div>`;
  if (d.date) html += `<h2>Recuperación · ${esc(short(d.date))}</h2><div class="card"><table>
      ${d.sleepH != null ? `<tr><td>Sueño</td><td style="text-align:right"><b>${km1(d.sleepH)} h</b>${d.sleepScore ? ` · nota ${d.sleepScore}` : ''}<div class="tiny mut">profundo ${km1(d.deepH || 0)} h · REM ${km1(d.remH || 0)} h</div></td></tr>` : ''}
      ${d.readiness != null ? `<tr><td>Disposición para entrenar</td><td style="text-align:right"><b>${d.readiness}</b></td></tr>` : ''}
      ${d.hrv ? `<tr><td>VFC (noche)</td><td style="text-align:right"><b>${d.hrv} ms</b>${d.hrvStatus ? ` · ${esc(d.hrvStatus.toLowerCase())}` : ''}</td></tr>` : ''}
      ${d.bbHigh != null ? `<tr><td>Body Battery</td><td style="text-align:right"><b>${d.bbHigh}</b> máx · ${d.bbLow ?? '–'} mín</td></tr>` : ''}
      ${d.restingHR ? `<tr><td>FC en reposo</td><td style="text-align:right"><b>${d.restingHR}</b> ppm</td></tr>` : ''}
      ${d.stress ? `<tr><td>Estrés medio</td><td style="text-align:right"><b>${d.stress}</b></td></tr>` : ''}</table></div>`;
  const charts = [['half', 'Predicción media maratón', v => hms(v).replace(/:\d\d$/, '')], ['vo2max', 'VO2max', v => km1(v)], ['restingHR', 'FC en reposo (ppm)', v => String(Math.round(v))],
    ['sleepH', 'Horas de sueño', v => km1(v)], ['hrv', 'VFC nocturna (ms)', v => String(Math.round(v))], ['bbHigh', 'Body Battery máximo', v => String(Math.round(v))], ['acute', 'Carga 7 días', v => String(Math.round(v))]]
    .map(([k, lab, fmt]) => { const pts = gTrend(k, 90); return pts.length >= 3 ? `<h3>${lab}</h3>${lineSVG(pts.map(p => Object.assign(p, {label: k === 'half' ? hms(p.y) : fmt(p.y)})), {aria: lab, h: 150, fmt})}` : ''; }).join('');
  if (hasForma()) html += await insightsHTML();
  if (charts) html += `<h2>Tendencia (90 días)</h2><div class="card">${charts}</div>`;
  if (!hasForma()) html += '<div class="card"><p class="mut">Sin datos de reloj. Si tienes un Garmin, pide que te lo conecten.</p></div>';
  app().innerHTML = html;
};

/** Start the data repo's Garmin workflow now (needs a token with Actions: write). */
async function garminNow() {
  try {
    const r = await GH.api('actions/workflows/garmin.yml/dispatches', {method: 'POST', body: JSON.stringify({ref: S.cfg.branch || 'main'})});
    await DB.set('garminAuto', S.gAuto = {at: Date.now(), status: r.status});
    if (r.status === 204) { toast('Garmin: sincronizando… en 1-2 minutos aparece'); garminFetchSoon(); return; }
    toast(garminDenied(r.status) ? 'El token de este móvil no puede lanzar Actions: dale el permiso Actions (lectura y escritura) en GitHub' : `GitHub respondió ${r.status}`);
  } catch (e) { toast('Sin conexión'); }
}
const garminDenied = st => st === 403 || st === 404;
function garminFetchSoon() { setTimeout(() => sync(), 50000); setTimeout(() => sync(), 110000); }   // the workflow takes ~30 s
/** Are the watch data old enough to ask for new ones? `updated` = last sync (local time), `last` = last request (ms). */
function garminStale(now, updated, last, hasReady, failed) {
  if (last && now - last < (failed ? 1 : 30) * 60000) return false;   // one request every 30 min per phone; a refused one is retried after 1 min
  const age = now - new Date(updated).getTime();
  if (!(age >= 0 && age < 2 * 3600000)) return true;             // over 2 h old (or an unreadable date)
  return !hasReady && new Date(now).getHours() >= 6 && age > 30 * 60000;   // morning: last night's sleep is still missing
}
/** GitHub's schedule runs hours late, so opening the app starts the sync when the data are old. Only people with a watch. */
async function garminAuto() {
  if (!S.kpis || document.visibilityState !== 'visible') return;
  try {
    const last = S.gAuto = await DB.get('garminAuto') || {};
    if (!garminStale(Date.now(), S.kpis.updated, last.at, !!readyToday(), !!last.at && last.status !== 204)) return;
    const r = await GH.api('actions/workflows/garmin.yml/dispatches', {method: 'POST', body: JSON.stringify({ref: S.cfg.branch || 'main'})});
    await DB.set('garminAuto', S.gAuto = {at: Date.now(), status: r.status});
    if (r.status === 204) { garminFetchSoon(); if (!location.hash.startsWith('#/sesion')) toast('⌚ Actualizando los datos del reloj…'); }
  } catch (e) {}                                                  // offline: the next sync tries again
}

/* ------------------------------------------------------------------ sync with the private GitHub data repo
 * Offline first: every change is applied locally and queued in kv "outbox"; sync() = flush outbox, then pull.
 * Plan / routine changes are queued as small patches and re-applied on the latest remote file, so edits made
 * by Claude on the PC are not overwritten.
 */
const GH = {
  api(path, opt = {}) {
    const c = S.cfg;
    return fetch(`${c.api || 'https://api.github.com'}/repos/${c.repo}/${path}`, Object.assign({cache: 'no-store'}, opt, {
      headers: Object.assign({Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}, opt.headers || {})}));
  },
  enc(path) { return path.split('/').map(encodeURIComponent).join('/'); },
  b64(str) { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); },
  unb64(b64) { const bin = atob(b64.replace(/\s/g, '')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); },
  async check(r) { if (!r.ok) { const e = new Error(`GitHub ${r.status}`); e.status = r.status; throw e; } return r; },
  async tree() { const r = await GH.check(await GH.api(`git/trees/${S.cfg.branch || 'main'}?recursive=1`)); const t = await r.json(); const m = {}; t.tree.forEach(x => { if (x.type === 'blob') m[x.path] = x.sha; }); return m; },
  async getJSON(path) {
    const r = await GH.api(`contents/${GH.enc(path)}?ref=${S.cfg.branch || 'main'}`);
    if (r.status === 404) return {data: null, sha: null};
    await GH.check(r); const j = await r.json(); return {data: JSON.parse(GH.unb64(j.content)), sha: j.sha};
  },
  async put(path, data, sha, message) {
    const body = {message, content: GH.b64(JSON.stringify(data, null, 1) + '\n'), branch: S.cfg.branch || 'main'};
    if (sha) body.sha = sha;
    const r = await GH.check(await GH.api(`contents/${GH.enc(path)}`, {method: 'PUT', body: JSON.stringify(body)}));
    return (await r.json()).content.sha;
  },
  async del(path, sha, message) {
    await GH.check(await GH.api(`contents/${GH.enc(path)}`, {method: 'DELETE', body: JSON.stringify({message, sha, branch: S.cfg.branch || 'main'})}));
  },
};
const synced = () => S.cfg && S.cfg.repo && S.cfg.token;
const logPath = l => `users/${l.user}/logs/${l.id}.json`;
const stripLog = l => { const o = Object.assign({}, l); delete o._sha; return o; };

async function enqueue(op) { const ob = await DB.get('outbox') || []; ob.push(op); await DB.set('outbox', ob); }
function applyPatch(op, R) {          // apply a plan/routine patch to the cached remote copy (optimistic UI)
  R.plans = R.plans || {};
  if (op.t === 'plan') {
    const p = R.plans[op.user] = R.plans[op.user] || {weekly: {}, dates: {}};
    if (op.kind === 'date') { if (op.value === undefined) delete p.dates[op.date]; else p.dates[op.date] = op.value; }
    if (op.kind === 'weekly') { if (!op.value) delete p.weekly[op.wd]; else p.weekly[op.wd] = op.value; }
  }
  if (op.t === 'routine') {
    R.routines = R.routines || {routines: []};
    const list = R.routines.routines.filter(r => r.id !== op.id);
    if (op.routine) list.push(op.routine);
    R.routines.routines = list;
  }
}
/** Change the plan/routines: apply locally now, push later. */
async function change(op) {
  S.remote = S.remote || {users: null, routines: {routines: []}, plans: {}};
  applyPatch(op, S.remote);
  await DB.set('remote', S.remote);
  derive();
  if (synced()) { await enqueue(op); sync(); }
}

let syncing = null;
function sync() { if (!synced() || !navigator.onLine && navigator.onLine !== undefined) { setSync(synced() ? 'offline' : 'local'); return Promise.resolve(); }
  return syncing || (syncing = doSync().finally(() => { syncing = null; })); }
function setSync(state, msg) { S.sync = {state, msg, at: Date.now()}; const el = $('#syncline'); if (el) el.innerHTML = syncLine(); }
function syncLine() {
  const s = S.sync;
  if (!synced()) return '';
  const ago = s.at ? Math.round((Date.now() - s.at) / 60000) : null;
  if (s.state === 'busy') return '⟳ Sincronizando…';
  if (s.state === 'error') return `⚠ ${esc(s.msg || 'Error al sincronizar')}`;
  if (s.state === 'offline') return '☁ Sin conexión: se guarda en el móvil y se sube luego';
  if (s.state === 'ok') return `☁ Sincronizado${ago ? ` hace ${ago} min` : ''}`;
  return '';
}
async function doSync() {
  setSync('busy');
  try {
    await flush();
    await pull();
    setSync('ok');
    softRender();
    garminAuto();
  } catch (e) {
    const msg = e.status === 401 ? 'Token no válido o caducado (Ajustes)' : e.status === 404 ? 'No encuentro el repo (Ajustes)' : e.status ? `GitHub respondió ${e.status}` : 'Sin conexión';
    setSync(e.status ? 'error' : 'offline', msg);
  }
}
async function flush() {
  let ob = await DB.get('outbox') || [];
  while (ob.length) {
    const op = ob[0];
    if (op.t === 'log') {
      const l = S.allLogs.find(x => x.id === op.id);
      if (l) {
        let sha = l._sha;
        try { sha = await GH.put(logPath(l), stripLog(l), sha, `app(${l.user}): ${l.date} ${l.name}`); }
        catch (e) { if (e.status !== 422 && e.status !== 409) throw e; const cur = await GH.getJSON(logPath(l)); sha = await GH.put(logPath(l), stripLog(l), cur.sha, `app(${l.user}): ${l.date} ${l.name}`); }
        l._sha = sha; await DB.putLog(l);
      }
    } else if (op.t === 'dellog') {
      const cur = await GH.getJSON(op.path); if (cur.sha) await GH.del(op.path, cur.sha, `app: borrar ${op.path}`);
    } else if (op.t === 'plan' || op.t === 'routine') {
      const path = op.t === 'plan' ? `users/${op.user}/plan.json` : 'routines.json';
      for (let tries = 0; ; tries++) {
        const cur = await GH.getJSON(path);
        const R = {plans: {}, routines: {routines: []}};
        if (op.t === 'plan') R.plans[op.user] = Object.assign({weekly: {}, dates: {}}, cur.data || {});
        else R.routines = cur.data || {routines: []};
        applyPatch(op, R);
        const data = op.t === 'plan' ? R.plans[op.user] : R.routines;
        try { await GH.put(path, data, cur.sha, op.t === 'plan' ? `app(${op.user}): plan ${op.date || 'semana ' + op.wd}` : `app: rutina ${op.id}`); break; }
        catch (e) { if ((e.status === 409 || e.status === 422) && tries < 2) continue; throw e; }
      }
    } else if (typeof FOOD !== 'undefined') await FOOD.flushOp(op);   // comida.js: meals, photos, day overrides
    ob = (await DB.get('outbox') || []).slice(1); await DB.set('outbox', ob);
  }
}
async function pull() {
  const tree = await GH.tree();
  const R = S.remote || {};
  const shas = R.shas || {};
  const want = ['users.json', 'routines.json', ...Object.keys(tree).filter(p => /^users\/[^/]+\/plan\.json$/.test(p))];
  const next = {users: R.users || null, routines: R.routines || {routines: []}, plans: Object.assign({}, R.plans || {}), shas: {}};
  for (const p of want) {
    if (!tree[p]) continue;
    next.shas[p] = tree[p];
    if (shas[p] === tree[p] && (p !== 'users.json' || next.users)) continue;
    const {data} = await GH.getJSON(p);
    if (p === 'users.json') next.users = data; else if (p === 'routines.json') next.routines = data || {routines: []};
    else next.plans[p.split('/')[1]] = data || {weekly: {}, dates: {}};
  }
  // Garmin activities of the current user (monthly files; only the changed ones are downloaded)
  next.acts = {};
  for (const p of Object.keys(tree).filter(x => x.startsWith(`users/${S.cfg.user}/activities/`) && x.endsWith('.json'))) {
    next.shas[p] = tree[p];
    if (shas[p] === tree[p] && R.acts && R.acts[p]) { next.acts[p] = R.acts[p]; continue; }
    next.acts[p] = (await GH.getJSON(p)).data;
  }
  const kp = `users/${S.cfg.user}/kpis.json`;
  next.kpis = null;
  if (tree[kp]) { next.shas[kp] = tree[kp]; next.kpis = shas[kp] === tree[kp] && R.kpis ? R.kpis : (await GH.getJSON(kp)).data; }
  S.remote = next; await DB.set('remote', next);
  // logs of the current user
  const prefix = `users/${S.cfg.user}/logs/`;
  const remoteLogs = Object.keys(tree).filter(p => p.startsWith(prefix) && p.endsWith('.json'));
  const pending = new Set((await DB.get('outbox') || []).filter(o => o.t === 'log').map(o => o.id));
  for (const p of remoteLogs) {
    const id = p.slice(prefix.length, -5); const loc = S.allLogs.find(x => x.id === id);
    if (loc && loc._sha === tree[p]) continue;
    if (loc && pending.has(id)) continue;
    const {data} = await GH.getJSON(p); if (!data) continue;
    data.user = S.cfg.user; data._sha = tree[p]; await DB.putLog(data);
  }
  for (const l of S.allLogs.filter(x => (x.user || S.cfg.user) === S.cfg.user)) {
    if (tree[logPath(Object.assign({}, l, {user: S.cfg.user}))]) continue;
    if (l._sha && !pending.has(l.id)) await DB.delLog(l.id);              // deleted on the other side
    else if (!l._sha && !pending.has(l.id)) { l.user = S.cfg.user; await DB.putLog(l); await enqueue({t: 'log', id: l.id}); }
  }
  S.allLogs = await DB.allLogs();
  derive();
  if (typeof FOOD !== 'undefined') await FOOD.pull(tree);
  if ((await DB.get('outbox') || []).length) await flush();
}
window.addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && synced() && Date.now() - (S.sync.at || 0) > 60000) sync(); });

/** Device code: lets a second phone join without typing the repo and token by hand. */
const makeCode = (user) => 'FZ1.' + GH.b64(JSON.stringify({r: (S.cfg.api ? S.cfg.api + '/' : '') + S.cfg.repo, t: S.cfg.token, u: user})).replace(/=+$/, '');
function readCode(code) { try { const s = code.trim(); if (!s.startsWith('FZ1.')) return null; const o = JSON.parse(GH.unb64(s.slice(4))); return o.r && o.t ? {repo: o.r, token: o.t, user: o.u} : null; } catch (e) { return null; } }

/* ------------------------------------------------------------------ plan helpers */
function plannedFor(date) {
  const dates = S.plan.dates || {};
  if (date in dates) { const o = dates[date]; if (!o) return null; return typeof o === 'string' ? {routine: o} : o; }
  const wd = String(parseD(date).getDay());
  const r = (S.plan.weekly || {})[wd];
  return r ? {routine: r} : null;
}
const logsOn = date => S.logs.filter(l => l.date === date);
const isMain = l => !(S.plan.extras || []).includes(l.routineId);
function weekCount(mon) { const end = addDays(mon, 6); return S.logs.filter(l => l.date >= mon && l.date <= end && isMain(l)).length + actsIn(mon, end).filter(a => a.sport === 'strength').length; }

/* ------------------------------------------------------------------ session engine */
function tempoSum(t) { if (!t) return 0; return t.split('-').reduce((a, b) => a + (+b || 0), 0); }
function buildSteps(routine, swaps = {}) {
  const steps = [];
  routine.blocks.forEach((b, bi) => {
    const exOf = (it, ii) => swaps[`${bi}.${ii}`] || it.ex;
    if (b.circuit) {
      for (let r = 1; r <= b.rounds; r++) b.items.forEach((it, ii) => {
        const last = ii === b.items.length - 1;
        steps.push(mkStep(b, bi, it, ii, exOf(it, ii), r, b.rounds, last ? (r < b.rounds ? b.restRound || 60 : 0) : it.rest ?? 15, true));
      });
    } else b.items.forEach((it, ii) => {
      const n = it.sets || 1;
      for (let s = 1; s <= n; s++) steps.push(mkStep(b, bi, it, ii, exOf(it, ii), s, n, it.rest ?? 60, false));
    });
  });
  return steps;
}
function mkStep(b, bi, it, ii, exId, set, sets, rest, circuit) {
  const e = S.ex[exId] || {name: exId, measure: 'reps'};
  const swapped = exId !== it.ex;
  const range = Array.isArray(it.reps) ? it.reps : null;
  let time = it.time, reps = range ? range[0] : it.reps;
  if (swapped && it.altTime) time = it.altTime;            // e.g. 1' lumberjack → 6' rope
  if (e.measure === 'time' && !time) time = 30;            // swapped reps -> hold
  if (e.measure === 'reps' && !reps) reps = 10;
  return {key: `${bi}.${ii}.${set}`, item: `${bi}.${ii}`, block: b.title, ex: exId, set, sets, circuit,
    measure: e.measure, side: !!e.side, load: e.load || null, reps, repsMax: range ? range[1] : null,
    time: e.measure === 'time' ? time : null, kg: it.kg ?? null, tempo: swapped ? null : it.tempo || null,
    rest, note: swapped ? null : it.note || null, alt: swapped ? null : it.alt || null, origEx: it.ex};
}
function estMinutes(routine) {
  if (routine.video) return routine.video.minutes || 15;
  if (routine.timer) return Math.max(1, Math.round(timerSegments(routine).reduce((a, x) => a + x.dur, 0) / 60));
  let s = 0, prev = null;
  for (const st of buildSteps(routine)) {
    const sides = st.side ? 2 : 1;
    s += st.measure === 'time' ? st.time * sides + 3 + (st.side ? 5 : 0) : (st.repsMax || st.reps) * (tempoSum(st.tempo) || 3) * sides;
    s += st.rest; if (st.item !== prev) s += 20; prev = st.item;
  }
  return Math.round(s / 60 / 5) * 5 || 5;
}
/** A set counts for progress only if it has the exercise's own measure (timed video/tabata sets of a reps exercise don't). */
function validSet(exId, x) { const e = S.ex[exId] || {}; return !x.skipped && (e.measure === 'time' ? x.time != null : x.reps != null); }
function lastSetsFor(exId, beforeId) {
  for (let i = S.logs.length - 1; i >= 0; i--) {
    const l = S.logs[i]; if (l.id === beforeId) continue;
    const sets = l.sets.filter(x => x.ex === exId && validSet(exId, x));
    if (sets.length) return {date: l.date, sets};
  }
  return null;
}
function lastLogFor(exId) {
  for (let i = S.logs.length - 1; i >= 0; i--) {
    const l = S.logs[i]; const sets = l.sets.filter(x => x.ex === exId && validSet(exId, x));
    if (sets.length) return {date: l.date, feel: l.feel, sets};
  }
  return null;
}
const KBS = [12, 16, 20];
/** Double progression: if last time every set reached the top of the target and it felt fine, suggest the next step. */
function suggestFor(exId, it) {
  const e = S.ex[exId]; if (!e || !it) return null;
  const last = lastLogFor(exId); if (!last || last.date === today()) return null;
  if (last.feel != null && last.feel > 1) return null;
  const done = last.sets;
  if (it.sets && done.length < it.sets) return null;
  if (e.measure === 'time') {
    const tgt = it.time || 30; if (!done.every(x => (x.time || 0) >= tgt)) return null;
    const t = Math.max(...done.map(x => x.time || 0));
    if (t < 60) { const nt = Math.min(60, t + 5); return {txt: `La última vez aguantaste todo: prueba ${nt} s`, apply: {time: nt}}; }
    const kg = Math.max(...done.map(x => x.kg || 0)); const nx = e.load === 'kb' && KBS.find(k => k > kg);
    return nx ? {txt: `Ya llegas a 60 s: prueba con ${nx} kg`, apply: {kg: nx, time: tgt}} : {txt: 'Ya llegas a 60 s: busca una variante más difícil'};
  }
  const top = Array.isArray(it.reps) ? it.reps[1] : it.reps, bottom = Array.isArray(it.reps) ? it.reps[0] : it.reps;
  if (!top || !done.every(x => (x.reps || 0) >= top)) return null;
  const kg = Math.max(...done.map(x => x.kg || 0));
  if (e.load === 'kb') { const nx = KBS.find(k => k > kg);
    return nx ? {txt: `Completaste todas las series: prueba ${nx} kg (vuelve a ${bottom} reps)`, apply: {kg: nx, reps: bottom}} : {txt: 'Ya usas la KB más pesada: tempo más lento (4-1-1) o pausa abajo'}; }
  if (e.load === 'machine') { const nx = kg >= 50 ? kg + 5 : kg + 2.5;
    return {txt: `Completaste todas las series: prueba ${nx} kg (vuelve a ${bottom} reps)`, apply: {kg: nx, reps: bottom}}; }
  if (e.load === 'db') return {txt: 'Completaste todas las series: hoy tempo más lento (4-1-1) o una pausa abajo. Las mancuernas siguen a un solo peso.'};
  return {txt: `Completaste todas las series: prueba ${top + 1} reps o una variante más difícil`, apply: {reps: top + 1}};
}
const stepItem = st => ({reps: st.repsMax ? [st.reps, st.repsMax] : st.reps, time: st.time, sets: st.circuit ? null : st.sets});
function prefill(st) {
  const last = lastSetsFor(st.ex);
  const p = last ? (last.sets.find(x => x.set === st.set) || last.sets[last.sets.length - 1]) : null;
  return {
    reps: st.measure === 'reps' ? (p && p.reps != null ? p.reps : st.reps) : null,
    time: st.measure === 'time' ? (p && p.time != null ? p.time : st.time) : null,
    kg: st.load ? (p && p.kg != null ? p.kg : (st.kg ?? 0)) : null,
  };
}
function lastText(exId) {
  const l = lastSetsFor(exId); if (!l) return '';
  const e = S.ex[exId] || {};
  const v = l.sets.map(x => e.measure === 'time' ? `${x.time}s` : `${x.reps}`).join(' · ');
  const kg = l.sets.find(x => x.kg) ? ` × ${l.sets.find(x => x.kg).kg} kg` : '';
  return `Última vez (${short(l.date)}): ${v}${kg}`;
}
async function saveCur() { if (S.cur) await DB.set('current', S.cur); else await DB.del('current'); }

async function startRoutine(id) {
  const r = S.routines[id]; if (!r) return;
  audio.unlock();
  S.cur = {id: `${today()}-${Date.now().toString(36)}`, routineId: id, name: r.name, date: today(),
    start: new Date().toISOString(), swaps: {}, idx: 0, res: {}, note: (plannedFor(today()) || {}).note || ''};
  S.cur.steps = r.timer || r.video ? [] : buildSteps(r);
  S.cur.vals = {};
  if (r.timer) Object.assign(S.cur, {kind: 'timer', t0: null, pausedMs: 0, pauseAt: null, amrapRounds: 0});
  if (r.video) Object.assign(S.cur, {kind: 'video', items: r.blocks.flatMap(b => b.items).map((it, i) => ({i, ex: it.ex, at: it.at || 0, time: it.time || 30, sets: it.sets || 1, label: it.label || '', done: true, reps: ''}))});
  await saveCur();
  go(r.timer ? '#/timer' : r.video ? '#/video' : '#/sesion');
}
function curStep() { return S.cur && S.cur.steps[S.cur.idx]; }
function stepVals(st) { return S.cur.vals[st.key] || (S.cur.vals[st.key] = prefill(st)); }

/* ------------------------------------------------------------------ audio / haptics / wake lock */
const audio = (() => {
  let ctx;
  return {
    unlock() { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); } catch (e) {} },
    beep(f = 880, d = 0.12, v = 0.25) {
      if (!S.settings.sound || !ctx) return;
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(v, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + d);
      o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + d + 0.02);
    },
  };
})();
const buzz = p => { if (S.settings.vibrate && navigator.vibrate) navigator.vibrate(p); };
let wakeLock = null;
async function wake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && location.hash.startsWith('#/sesion')) wake(true); });

/* ------------------------------------------------------------------ timers (absolute time, survive background) */
let ticker = null;
function stopTicker() { if (ticker) clearInterval(ticker); ticker = null; }
function runTicker(fn) { stopTicker(); let lastBeep = null; ticker = setInterval(() => fn(b => { if (b !== lastBeep) { lastBeep = b; return true; } return false; }), 200); }

/* ------------------------------------------------------------------ rendering helpers */
const app = () => $('#app');
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
function imgHTML(e, cls = '') {
  if (!e || !e.images || !e.images.length) return `<div class="ph ${cls}">${esc(e ? e.name : '')}</div>`;
  return `<img src="${esc(e.images[0])}" alt="${esc(e.name)}" loading="lazy">`;
}
const isSvg = e => e && e.images && e.images.length && e.images[0].endsWith('.svg');
function flipHTML(e) {
  if (!e || !e.images || !e.images.length) return `<div class="flip"><div class="ph">${esc(e ? e.name : '')}<br><span class="tiny">sin imagen: sigue los pasos</span></div></div>`;
  return `<div class="flip ${isSvg(e) ? 'svg' : ''}" data-flip>${e.images.map((src, i) => `<img src="${esc(src)}" alt="${esc(e.name)}${i ? '' : ''}" class="${i ? '' : 'on'}">`).join('')}</div>`;
}
let flipTimer = null;
function startFlip() {
  if (flipTimer) clearInterval(flipTimer);
  flipTimer = setInterval(() => document.querySelectorAll('[data-flip]').forEach(f => {
    const imgs = f.querySelectorAll('img'); if (imgs.length < 2) return;
    let i = [...imgs].findIndex(x => x.classList.contains('on')); imgs[i].classList.remove('on'); imgs[(i + 1) % imgs.length].classList.add('on');
  }), 1100);
}
function targetText(st) {
  const sides = st.side ? ' /lado' : '';
  const v = st.measure === 'time' ? (st.time >= 120 ? `${Math.round(st.time / 60)} min` : `${st.time} s`) : st.repsMax ? `${st.reps}–${st.repsMax}` : `${st.reps}`;
  return `${v}${sides}${st.kg ? ` · ${st.kg} kg` : ''}`;
}
function itemSummary(it) {
  const e = S.ex[it.ex] || {name: it.ex};
  const v = it.time ? (it.time >= 120 ? `${Math.round(it.time / 60)} min` : `${it.time} s`) : Array.isArray(it.reps) ? `${it.reps[0]}–${it.reps[1]}` : it.reps;
  return `${it.sets ? it.sets + ' × ' : ''}${v}${e.side ? '/lado' : ''}${it.kg ? ` · ${it.kg} kg` : ''}`;
}
function openSheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="panel">${html}</div>`; s.hidden = false; }
function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet' || e.target.closest('[data-close]')) closeSheet(); });

/* ------------------------------------------------------------------ views */
const views = {};
views.forma = viewForma;

views.hoy = () => {
  const t = today(), mon = monday(t);
  const plan = plannedFor(t), done = logsOn(t);
  const goal = S.plan.goalPerWeek || 2, wc = weekCount(mon);
  // last 10 weeks
  const weeks = []; for (let i = 9; i >= 0; i--) { const m = addDays(mon, -7 * i); weeks.push({m, n: weekCount(m)}); }
  const streak = (() => { let n = 0; for (let i = weeks.length - 2; i >= 0 && weeks[i].n >= goal; i--) n++; return n + (wc >= goal ? 1 : 0); })();
  const days = [...Array(7)].map((_, i) => { const d = addDays(mon, i); const p = plannedFor(d); const ac = actsOn(d); const dn = logsOn(d).length > 0 || ac.some(a => a.sport === 'strength');
    const ic = ac.filter(a => a.sport !== 'strength').map(a => sportOf(a)[0]).slice(0, 2).join('');
    return `<div class="d ${dn ? 'done' : p ? 'plan' : ''} ${d === t ? 'today' : ''}"><b>${dn ? '✓' : p ? (S.routines[p.routine] ? esc(S.routines[p.routine].short || '•') : '·') : ''}</b>${DAYS[parseD(d).getDay()]}${ic ? `<span class="ic">${ic}</span>` : ''}</div>`; }).join('');

  let html = `<p class="mut small">${esc(nice(t))}</p><h1>Hoy${S.users.length > 1 ? ` · ${esc(S.me.name)}` : ''}</h1><div id="syncline" class="tiny mut">${syncLine()}</div>`;
  if (S.cur) {
    const n = Object.keys(S.cur.res).length;
    html += `<div class="card hero"><h3>Sesión a medias: ${esc(S.cur.name)}</h3><p class="mut small">${n} de ${S.cur.steps.length} series hechas</p>
      <div class="row" style="margin-top:10px"><a class="btn primary grow" href="#/sesion">Continuar</a><button class="btn ghost" data-act="discard">Descartar</button></div></div>`;
  }
  if (done.length) {
    html += done.map(l => `<div class="card"><div class="row between"><h3>✓ ${esc(l.name)}</h3><span style="font-size:1.6rem">${l.feel != null ? FEELS[l.feel][0] : ''}</span></div>
      <p class="mut small">${l.durationMin} min · ${l.sets.filter(x => !x.skipped).length} series${l.prs && l.prs.length ? ` · <span class="pr">🏆 ${l.prs.length} récord${l.prs.length > 1 ? 's' : ''}</span>` : ''}</p></div>`).join('');
  }
  html += actsOn(t).map(actCard).join('');
  if (plan && S.routines[plan.routine] && !done.some(l => l.routineId === plan.routine) && !(S.cur && S.cur.routineId === plan.routine)) {
    const r = S.routines[plan.routine];
    html += routineCard(r, plan.note, true);
  } else if (!done.length && !S.cur) {
    let next = null; for (let i = 1; i <= 14 && !next; i++) { const d = addDays(t, i); const p = plannedFor(d); if (p && S.routines[p.routine]) next = {d, r: S.routines[p.routine]}; }
    html += `<div class="card"><h3>Hoy no toca fuerza</h3>${next ? `<p class="mut">Próxima: <b>${esc(next.r.name)}</b>, ${esc(nice(next.d))}.</p>` : ''}</div>`;
  }
  html += `<div class="card"><div class="row between"><div><div class="mut small">Esta semana</div><div class="big-num">${wc}<span class="mut" style="font-size:1rem"> / ${goal}</span></div></div>
    <div style="text-align:right"><div class="mut small">${streak ? `🔥 ${streak} semana${streak > 1 ? 's' : ''} seguidas` : 'Racha: empieza esta semana'}</div>
    <div class="streak" title="Últimas 10 semanas">${weeks.map(w => `<i class="${w.n >= goal ? 'ok' : ''}" style="height:${8 + Math.min(w.n, 3) * 6}px"></i>`).join('')}</div></div></div>
    <div class="week">${days}</div>
    ${(() => { const r = runStats(mon, addDays(mon, 6)); return r.n || r.other ? `<p class="small" style="margin:10px 0 0">🏃 <b>${km1(r.km)} km</b> corriendo${r.elev >= 50 ? ` · +${r.elev.toLocaleString('es')} m` : ''} · ${hmin(r.min)} de actividad <span class="tiny mut">(reloj)</span></p>` : ''; })()}
    ${wc < goal && parseD(t).getDay() === 0 ? `<p class="note">Domingo y ${wc}/${goal}: un Exprés 20' hoy salva la semana.</p>` : ''}</div>`;
  html += formaCard();
  html += `<h2>¿Poco tiempo o algo extra?</h2><div class="row wrap">
    <a class="btn" href="#/rutina/expres-20">⚡ Tengo 20'</a>
    ${(S.plan.extras || []).map(id => S.routines[id] ? `<a class="btn" href="#/rutina/${id}">${esc(S.routines[id].name)}</a>` : '').join('')}
    <button class="btn ghost" data-act="other">Otra rutina…</button></div>`;
  app().innerHTML = html;
  app().onclick = async e => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'discard') { if (confirm('¿Descartar la sesión a medias? No se guardará.')) { S.cur = null; await saveCur(); render(); } }
    if (a.dataset.act === 'start') { if (S.cur && !confirm('Hay una sesión a medias. ¿Empezar otra y descartarla?')) return; startRoutine(a.dataset.id); }
    if (a.dataset.act === 'other') openSheet(`<h2 style="margin-top:0">Elegir rutina</h2><ul class="list">${S.routineList.map(r => `<li><a class="li" href="#/rutina/${r.id}" data-close><div class="grow"><b>${esc(r.name)}</b><div class="mut small">~${estMinutes(r)} min · ${esc(r.kit || '')}</div></div>›</a></li>`).join('')}</ul>`);
  };
};

function routineCard(r, note, hero) {
  const items = r.blocks.flatMap(b => b.items.map(it => ({it, b})));
  return `<div class="card ${hero ? 'hero' : ''}"><div class="mut small">Toca hoy · ~${estMinutes(r)} min</div><h1 style="font-size:1.35rem">${esc(r.name)}</h1>
    <p class="mut small">${esc(r.goal || '')}</p>${r.kit ? `<p><span class="chip acc">🏋 ${esc(r.kit)}</span></p>` : ''}
    ${r.timer ? `<p><span class="chip warn">⏱ ${esc(timerLabel(r))}</span></p>` : ''}${r.video ? `<p><span class="chip warn">▶ Vídeo de YouTube · se registra al terminar</span></p>` : ''}
    ${note ? `<div class="note">${esc(note)}</div>` : ''}
    <ul class="list" style="margin:8px 0 12px">${items.map(({it, b}) => { const e = S.ex[it.ex] || {name: it.ex};
      return `<li><div class="thumb ${isSvg(e) ? 'svg' : ''}" style="${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><div class="grow"><b>${esc(e.name)}</b><div class="mut small">${esc(r.video ? `${r.video.timestamps === false ? '' : mmss(it.at || 0) + ' · '}${it.sets > 1 ? it.sets + ' × ' : ''}${it.time || 30} s${it.label ? ' · ' + it.label : ''}` : r.timer ? (it.reps ? `${it.reps} reps` : r.timer.mode === 'intervals' ? `${r.timer.work} s` : '') : itemSummary(it))}${b.circuit ? ` · circuito ×${b.rounds}` : ''}${!r.timer && !r.video && suggestFor(it.ex, it) ? ' · <span class="up-txt">⬆ toca subir</span>' : ''}</div></div></li>`; }).join('')}</ul>
    <button class="btn primary big" data-act="start" data-id="${r.id}">Empezar</button></div>`;
}

views.rutina = (id) => {
  const r = S.routines[id]; if (!r) return go('#/hoy');
  const Q = S.ui.quick && S.ui.quick.id === id ? S.ui.quick : null;
  if (!Q) {
    app().innerHTML = `<a href="javascript:history.back()" class="small">‹ Volver</a>${routineCard(r, null, false)}
      <button class="btn ghost big" data-act="quick">✎ Ajustar esta rutina</button>
      ${r._ovr ? `<p class="small mut" style="margin-top:8px">Es tu versión ajustada. <button class="btn small ghost" data-act="restore">Volver a la original</button></p>` : ''}`;
    app().onclick = async e => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'start') { if (S.cur && !confirm('Hay una sesión a medias. ¿Empezar otra y descartarla?')) return; startRoutine(a.dataset.id); }
      if (a.dataset.act === 'quick') { S.ui.quick = JSON.parse(JSON.stringify(r)); views.rutina(id); }
      if (a.dataset.act === 'restore' && confirm('¿Descartar tus ajustes y volver a la rutina original?')) { await change({t: 'routine', id: r._ovr, routine: null}); toast('Rutina original'); views.rutina(id); }
    };
    return;
  }
  const own = r._src === 'data' && !r._ovr && r.for && r.for.length === 1 && r.for[0] === S.user;
  const ctl = (k, bi, ii, label) => `<span class="qc"><button data-q="${k}.${bi}.${ii}.-1" aria-label="menos">−</button><b>${label}</b><button data-q="${k}.${bi}.${ii}.1" aria-label="más">+</button></span>`;
  app().innerHTML = `<h1 style="font-size:1.35rem">Ajustar: ${esc(r.name)}</h1>
    <p class="small mut">${own ? 'Cambias tu rutina.' : `Los cambios serán solo para ${esc(S.me.name)}; la original queda intacta.`}</p>
    ${Q.blocks.map((b, bi) => `<h2>${esc(b.title || '')}${b.circuit ? ` <span class="chip">circuito ×${b.rounds}</span>` : ''}</h2><div class="card"><ul class="list">${b.items.map((it, ii) => {
      const e = S.ex[it.ex] || {name: it.ex, measure: 'reps'}; const t = e.measure === 'time' || it.time;
      const reps = Array.isArray(it.reps) ? it.reps.join('–') : it.reps;
      return `<li style="flex-wrap:wrap"><div class="row" style="width:100%"><div class="thumb" style="width:40px;height:40px;${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><b class="grow">${esc(e.name)}</b>
          <button class="btn small ghost" data-qm="${bi}.${ii}.-1" aria-label="Subir">↑</button><button class="btn small ghost" data-qm="${bi}.${ii}.1" aria-label="Bajar">↓</button><button class="btn small ghost" data-qd="${bi}.${ii}" aria-label="Quitar">✕</button></div>
        <div class="row wrap" style="gap:6px;margin-top:6px">${b.circuit ? '' : ctl('sets', bi, ii, `${it.sets || 1} series`)}${t ? ctl('time', bi, ii, `${it.time} s`) : ctl('reps', bi, ii, `${reps} reps`)}${e.load ? ctl('kg', bi, ii, it.kg ? `${it.kg} kg` : 'sin peso') : ''}${ctl('rest', bi, ii, `${it.rest ?? 60}s desc.`)}</div></li>`; }).join('')}</ul></div>`).join('')}
    <div class="row" style="margin-top:14px"><button class="btn ghost" data-act="cancel">Cancelar</button><button class="btn primary grow big" data-act="save">Guardar cambios</button></div>`;
  app().onclick = async e => {
    const q = sel => e.target.closest(sel);
    const c = q('[data-q]');
    if (c) {
      const [k, bi, ii, d] = c.dataset.q.split('.'); const it = Q.blocks[bi].items[ii]; const dd = +d; const ex = S.ex[it.ex] || {};
      if (k === 'sets') it.sets = Math.max(1, (it.sets || 1) + dd);
      if (k === 'time') it.time = Math.max(5, (it.time || 30) + 5 * dd);
      if (k === 'rest') it.rest = Math.max(0, (it.rest ?? 60) + 15 * dd);
      if (k === 'reps') it.reps = Array.isArray(it.reps) ? [Math.max(1, it.reps[0] + dd), Math.max(1, it.reps[1] + dd)] : Math.max(1, (it.reps || 10) + dd);
      if (k === 'kg') { const o = kgOptions({load: ex.load}); let i = o.indexOf(it.kg || 0); if (i < 0) i = o.findIndex(x => x >= (it.kg || 0)); it.kg = o[Math.min(o.length - 1, Math.max(0, i + dd))] || undefined; }
      return views.rutina(id);
    }
    const m = q('[data-qm]');
    if (m) { const [bi, ii, d] = m.dataset.qm.split('.').map(Number); const L = Q.blocks[bi].items; const j = ii + d;
      if (j >= 0 && j < L.length) [L[ii], L[j]] = [L[j], L[ii]];
      else if (j < 0 && bi > 0) Q.blocks[bi - 1].items.push(L.splice(ii, 1)[0]);            // into the previous block
      else if (j >= L.length && bi < Q.blocks.length - 1) Q.blocks[bi + 1].items.unshift(L.splice(ii, 1)[0]);
      return views.rutina(id); }
    const dl = q('[data-qd]');
    if (dl) { const [bi, ii] = dl.dataset.qd.split('.').map(Number); Q.blocks[bi].items.splice(ii, 1); return views.rutina(id); }
    const a = q('[data-act]'); if (!a) return;
    if (a.dataset.act === 'cancel') { S.ui.quick = null; return views.rutina(id); }
    if (a.dataset.act === 'save') {
      Q.blocks = Q.blocks.filter(b => b.items.length);
      if (!Q.blocks.length) return toast('La rutina se quedaría vacía');
      const tgt = JSON.parse(JSON.stringify(Q)); delete tgt._src; delete tgt._ovr;
      if (r._ovr) Object.assign(tgt, {id: r._ovr, overrides: id, for: [S.user]});
      else if (!own) Object.assign(tgt, {id: `${id}--${S.user}`, overrides: id, for: [S.user]});
      S.ui.quick = null;
      await change({t: 'routine', id: tgt.id, routine: tgt}); toast('Rutina ajustada'); views.rutina(id);
    }
  };
};

/* ------------------------------------------------------------------ the player */
views.sesion = () => {
  if (!S.cur) return go('#/hoy');
  if (S.cur.kind === 'timer') return go('#/timer');
  if (S.cur.kind === 'video') return go('#/video');
  if (/done$/.test(S.cur.kind || '')) return go('#/fin');
  document.body.classList.add('in-session'); wake(true);
  const st = curStep();
  if (!st) return go('#/fin');
  const e = S.ex[st.ex] || {name: st.ex, cues: []};
  const v = stepVals(st);
  const doneN = Object.keys(S.cur.res).length, N = S.cur.steps.length;
  const exIdx = [...new Set(S.cur.steps.map(s => s.item))]; const exNo = exIdx.indexOf(st.item) + 1;
  const stepper = (k, lab, val, unit) => `<div class="stp"><div class="lab">${lab}</div><div class="ctl"><button data-dec="${k}" aria-label="menos">−</button><span class="val" data-v="${k}">${val}${unit ? `<small style="font-size:.9rem">${unit}</small>` : ''}</span><button data-inc="${k}" aria-label="más">+</button></div></div>`;
  const kgLabel = v.kg ? v.kg : '—';
  const lt = lastText(st.ex);
  app().innerHTML = `
    <div class="ptop"><button class="btn ghost" data-act="menu" aria-label="Menú">✕</button>
      <div class="grow small mut" style="text-align:center">${esc(st.block)} · ejercicio ${exNo}/${exIdx.length}</div>
      <button class="btn ghost" data-act="list" aria-label="Lista">☰</button></div>
    <div class="bar"><i style="width:${Math.round(100 * doneN / N)}%"></i></div>
    ${flipHTML(e)}
    <div class="exname">${esc(e.name)}</div>
    <div class="row wrap"><span class="chip acc">${st.circuit ? 'Ronda' : 'Serie'} ${st.set} de ${st.sets}</span>
      <span class="chip">Objetivo ${esc(targetText(st))}</span>${st.tempo ? `<span class="chip">Tempo ${esc(st.tempo)}</span>` : ''}${st.side ? '<span class="chip">por lado</span>' : ''}</div>
    ${st.note && st.set === 1 ? `<div class="note">${esc(st.note)}</div>` : ''}
    ${(() => { if (st.set !== 1 || (S.cur.applied || {})[st.item]) return ''; const sg = suggestFor(st.ex, stepItem(st)); if (!sg) return '';
      return `<div class="note up">⬆ ${esc(sg.txt)}${sg.apply ? ' <button class="btn small" data-act="apply">Aplicar</button>' : ''}</div>`; })()}
    <ul class="cues">${(e.cues || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>
    <div class="steppers">
      ${st.measure === 'time' ? (v.time >= 120 ? stepper('time', 'minutos', mmss(v.time), '') : stepper('time', 'segundos', v.time, '')) : stepper('reps', st.side ? 'reps / lado' : 'reps', v.reps, '')}
      ${st.load ? stepper('kg', 'kg', kgLabel, '') : ''}
    </div>
    ${lt ? `<div class="last">${esc(lt)}</div>` : ''}
    <div style="margin-top:14px">
      ${st.measure === 'time'
        ? `<button class="btn primary big" data-act="timer">▶ Empezar ${v.time >= 120 ? mmss(v.time) + ' min' : v.time + ' s'}${st.side ? ' por lado' : ''}</button>
           <button class="btn ghost" style="width:100%;margin-top:8px" data-act="done">✓ Ya lo hice</button>`
        : `<button class="btn primary big" data-act="done">✓ Serie hecha</button>`}
    </div>
    <div class="row" style="margin-top:10px">
      <button class="btn ghost small" data-act="prev" ${S.cur.idx ? '' : 'disabled'}>‹ Anterior</button>
      ${st.alt && S.ex[st.alt] ? `<button class="btn ghost small grow" data-act="swap">⇄ Cambiar por ${esc(S.ex[st.alt].name)}</button>` : '<span class="grow"></span>'}
      <button class="btn ghost small" data-act="info">ⓘ Cómo</button>
      <button class="btn ghost small" data-act="skip">Saltar</button>
    </div>
    ${st.circuit && st.set >= 2 ? `<button class="btn ghost small" style="width:100%;margin-top:8px" data-act="endcircuit">⏭ Acabar este circuito aquí (ronda ${st.set - 1} de ${st.sets} hecha)</button>` : ''}`;
  startFlip();
  app().onclick = onPlayer;
};

const MACHINE_KG = [0, ...Array.from({length: 20}, (_, i) => 2.5 * (i + 1)), ...Array.from({length: 30}, (_, i) => 55 + 5 * i)];
function kgOptions(st) { return st.load === 'machine' ? MACHINE_KG : st.load === 'kb' ? [0, 12, 16, 20] : [0, 8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15]; }
async function onPlayer(ev) {
  const st = curStep(); const v = stepVals(st);
  const inc = ev.target.closest('[data-inc]'), dec = ev.target.closest('[data-dec]');
  if (inc || dec) {
    const k = (inc || dec).dataset[inc ? 'inc' : 'dec'], d = inc ? 1 : -1;
    if (k === 'reps') v.reps = Math.max(0, (v.reps || 0) + d);
    if (k === 'time') v.time = Math.max(5, (v.time || 0) + (v.time >= 300 ? 60 : 5) * d);
    if (k === 'kg') { const o = kgOptions(st); let i = o.indexOf(v.kg); if (i < 0) i = o.findIndex(x => x >= v.kg); v.kg = o[Math.min(o.length - 1, Math.max(0, i + d))]; }
    // carry the change forward to the remaining sets of the same exercise
    S.cur.steps.slice(S.cur.idx + 1).filter(s => s.item === st.item && s.ex === st.ex && !S.cur.vals[s.key]).forEach(s => { S.cur.vals[s.key] = Object.assign(prefill(s), {[k]: v[k]}); });
    await saveCur(); return views.sesion();
  }
  const a = ev.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act;
  if (act === 'done') return completeStep(st, {reps: v.reps, time: v.time, kg: v.kg});
  if (act === 'apply') {
    const sg = suggestFor(st.ex, stepItem(st)); if (!sg || !sg.apply) return;
    S.cur.steps.filter(x => x.item === st.item && x.ex === st.ex && !S.cur.res[x.key]).forEach(x => { S.cur.vals[x.key] = Object.assign(prefill(x), sg.apply); });
    S.cur.applied = Object.assign(S.cur.applied || {}, {[st.item]: true}); await saveCur(); toast('Hecho: a por ello 💪'); return views.sesion();
  }
  if (act === 'timer') return holdTimer(st, v);
  if (act === 'endcircuit') { if (confirm('¿Dar el circuito por terminado y pasar al siguiente bloque?')) return endCircuit(st); return; }
  if (act === 'skip') { S.cur.res[st.key] = {ex: st.ex, set: st.set, skipped: true}; return advance(false); }
  if (act === 'prev') { S.cur.idx = Math.max(0, S.cur.idx - 1); await saveCur(); return views.sesion(); }
  if (act === 'swap') {
    S.cur.swaps[st.item] = st.alt;
    const r = S.routines[S.cur.routineId]; const nsteps = buildSteps(r, S.cur.swaps);
    // keep done steps as they were, replace the rest
    S.cur.steps = S.cur.steps.slice(0, S.cur.idx).concat(nsteps.slice(S.cur.idx));
    await saveCur(); toast(`Cambiado a ${S.ex[st.alt].name}`); return views.sesion();
  }
  if (act === 'info') return openSheet(exDetailHTML(S.ex[st.ex], true));
  if (act === 'list') return openSheet(`<h2 style="margin-top:0">${esc(S.cur.name)}</h2><ul class="list">${S.cur.steps.map((s, i) => {
    const r = S.cur.res[s.key]; const e = S.ex[s.ex] || {name: s.ex};
    return `<li data-jump="${i}" style="cursor:pointer;${i === S.cur.idx ? 'font-weight:700' : ''}"><span style="width:22px">${r ? (r.skipped ? '–' : '✓') : i === S.cur.idx ? '▶' : ''}</span><div class="grow">${esc(e.name)} <span class="mut small">· ${s.circuit ? 'ronda' : 'serie'} ${s.set}/${s.sets}</span></div></li>`; }).join('')}</ul>`);
  if (act === 'menu') return openSheet(`<h2 style="margin-top:0">Sesión</h2>
      <button class="btn primary big" data-act2="finish">Terminar y guardar</button>
      <button class="btn ghost big" style="margin-top:10px" data-act2="pause">Salir (seguir luego)</button>
      <button class="btn ghost big" style="margin-top:10px;color:var(--clay)" data-act2="discard">Descartar sesión</button>`);
}
document.addEventListener('click', async ev => {
  const j = ev.target.closest('#sheet [data-jump]');
  if (j && S.cur) { S.cur.idx = +j.dataset.jump; closeSheet(); await saveCur(); return views.sesion(); }
  const a2 = ev.target.closest('#sheet [data-act2]'); if (!a2) return;
  const act = a2.dataset.act2; closeSheet();
  if (act === 'finish') go('#/fin');
  if (act === 'pause') { wake(false); go('#/hoy'); }
  if (act === 'discard' && confirm('¿Descartar esta sesión? No se guardará nada.')) { S.cur = null; await saveCur(); wake(false); go('#/hoy'); }
});

async function endCircuit(st) {
  const bi = st.key.split('.')[0];
  S.cur.steps.forEach(x => { if (x.key.split('.')[0] === bi && !S.cur.res[x.key]) S.cur.res[x.key] = {ex: x.ex, set: x.set, skipped: true}; });
  toast('Circuito terminado: ¡siguiente bloque!');
  S.cur.idx = Math.max(0, S.cur.steps.findIndex(x => !S.cur.res[x.key]));
  if (S.cur.steps.every(x => S.cur.res[x.key])) { await saveCur(); return go('#/fin'); }
  await saveCur(); return views.sesion();
}
async function completeStep(st, vals) {
  S.cur.res[st.key] = {ex: st.ex, set: st.set, reps: st.measure === 'reps' ? vals.reps : null, time: st.measure === 'time' ? vals.time : null,
    kg: st.load ? vals.kg || null : null, side: st.side, tempo: st.tempo};
  S.cur.vals[st.key] = Object.assign({}, vals);
  buzz(40);
  return advance(true);
}
async function advance(withRest) {
  const st = curStep();
  // next undone step after current
  let i = S.cur.idx + 1; while (i < S.cur.steps.length && S.cur.res[S.cur.steps[i].key]) i++;
  if (i >= S.cur.steps.length) { i = S.cur.steps.findIndex(s => !S.cur.res[s.key]); }
  if (i < 0) { await saveCur(); return go('#/fin'); }
  S.cur.idx = i; await saveCur();
  if (withRest && st.rest > 0) return restTimer(st.rest, S.cur.steps[i]);
  views.sesion();
}

function overlay(html, cls = '') { app().innerHTML = `<div class="overlay ${cls}">${html}</div>`; }
function ring(frac) { const C = 2 * Math.PI * 110; return `<svg viewBox="0 0 240 240"><circle cx="120" cy="120" r="110" fill="none" stroke="var(--line)" stroke-width="10"/><circle id="arc" cx="120" cy="120" r="110" fill="none" stroke="var(--acc)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/></svg>`; }
function setRing(frac) { const a = $('#arc'); if (a) a.setAttribute('stroke-dashoffset', 2 * Math.PI * 110 * (1 - Math.max(0, Math.min(1, frac)))); }

function restTimer(sec, next) {
  const e = S.ex[next.ex] || {name: next.ex};
  let end = Date.now() + sec * 1000, total = sec;
  overlay(`<div class="phase">Descanso</div><div class="ring">${ring(1)}<div class="count" id="cnt">${mmss(sec)}</div></div>
    <div class="row"><button class="btn" id="m15">−15 s</button><button class="btn" id="p15">+15 s</button><button class="btn primary" id="skip">Seguir ›</button></div>
    ${next.circuit && next.set >= 2 && S.cur.steps.find(x => x.key.split('.')[0] === next.key.split('.')[0]).item === next.item ? `<button class="btn ghost" id="endc" style="margin-top:12px">⏭ Ya está: acabar el circuito (${next.set - 1} ronda${next.set - 1 > 1 ? "s" : ""})</button>` : ''}
    <div class="next card"><div class="mut small">Siguiente</div><div class="row"><div class="thumb" style="${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><div class="grow" style="text-align:left"><b>${esc(e.name)}</b><div class="mut small">${next.circuit ? 'Ronda' : 'Serie'} ${next.set}/${next.sets} · ${esc(targetText(next))}</div></div></div></div>`);
  const done = () => { stopTicker(); views.sesion(); };
  $('#skip').onclick = done;
  const ec = $('#endc'); if (ec) ec.onclick = () => { stopTicker(); endCircuit(next); };
  $('#p15').onclick = () => { end += 15000; total += 15; };
  $('#m15').onclick = () => { end -= 15000; };
  runTicker(once => {
    const left = (end - Date.now()) / 1000; const c = $('#cnt'); if (!c) return stopTicker();
    c.textContent = mmss(Math.ceil(left)); setRing(left / total);
    const s = Math.ceil(left);
    if (s <= 3 && s > 0 && once(s)) audio.beep(660, 0.1);
    if (left <= 0) { if (once('end')) { audio.beep(990, 0.35); buzz([200, 100, 200]); } done(); }
  });
}

function holdTimer(st, v) {
  audio.unlock();
  const e = S.ex[st.ex] || {name: st.ex};
  const phases = [{k: 'prep', t: 3, lab: 'Prepárate'}, {k: 'work', t: v.time, lab: st.side ? 'Lado 1' : 'Aguanta'}];
  if (st.side) phases.push({k: 'switch', t: 5, lab: 'Cambia de lado'}, {k: 'work', t: v.time, lab: 'Lado 2'});
  let pi = 0, end = Date.now() + phases[0].t * 1000, paused = null, held = [];
  const draw = () => overlay(`<div class="phase" id="ph">${phases[pi].lab}</div><div class="ring">${ring(1)}<div class="count" id="cnt">${phases[pi].t >= 120 ? mmss(phases[pi].t) : phases[pi].t}</div></div>
    <div class="exname" style="margin-top:12px">${esc(e.name)}</div>
    <div class="row"><button class="btn" id="pause">Pausa</button><button class="btn primary" id="stop">Parar y guardar</button></div>
    <button class="btn ghost small" id="cancel" style="margin-top:14px">Cancelar</button>`, phases[pi].k === 'work' ? 'work' : '');
  draw();
  const finish = () => { stopTicker(); const t = held.length ? Math.round(Math.min(...held)) : v.time; completeStep(st, {time: t, kg: v.kg}); };
  const bind = () => {
    $('#pause').onclick = () => { if (paused == null) { paused = end - Date.now(); $('#pause').textContent = 'Seguir'; } else { end = Date.now() + paused; paused = null; $('#pause').textContent = 'Pausa'; } };
    $('#stop').onclick = () => { const p = phases[pi]; if (p.k === 'work') held.push(p.t - Math.max(0, (end - Date.now()) / 1000)); finish(); };
    $('#cancel').onclick = () => { stopTicker(); views.sesion(); };
  };
  bind();
  runTicker(once => {
    if (paused != null) return;
    const p = phases[pi]; const left = (end - Date.now()) / 1000; const c = $('#cnt'); if (!c) return stopTicker();
    const s = Math.ceil(left); c.textContent = p.t >= 120 ? mmss(s) : s; setRing(left / p.t);
    if (s <= 3 && s > 0 && once(`${pi}-${s}`)) audio.beep(p.k === 'work' ? 660 : 520, 0.1);
    if (left <= 0) {
      if (p.k === 'work') held.push(p.t);
      if (once(`${pi}-end`)) { audio.beep(990, 0.3); buzz(p.k === 'work' ? [200, 80, 200] : 120); }
      pi++;
      if (pi >= phases.length) return finish();
      end = Date.now() + phases[pi].t * 1000; draw(); bind();
    }
  });
}

/* ------------------------------------------------------------------ timer sessions: intervals (tabata), EMOM, AMRAP */
function timerLabel(r) {
  const t = r.timer;
  if (t.mode === 'emom') return `EMOM ${t.minutes}' · un ejercicio al empezar cada minuto`;
  if (t.mode === 'amrap') return `AMRAP ${t.minutes}' · todas las rondas que puedas`;
  return `${t.work}" trabajo / ${t.rest}" descanso × ${t.rounds}${r.blocks.length > 1 ? ` · ${r.blocks.length} ciclos` : ''}`;
}
function timerSegments(r) {
  const t = r.timer, segs = [];
  if (t.prep !== 0) segs.push({kind: 'prep', dur: t.prep || 10});
  if (t.mode === 'emom') {
    const items = r.blocks.flatMap(b => b.items);
    for (let m = 1; m <= t.minutes; m++) { const it = items[(m - 1) % items.length]; segs.push({kind: 'work', dur: 60, ex: it.ex, target: it.reps ? `${it.reps} reps y descansa el resto del minuto` : '', reps: it.reps, kg: it.kg, round: m, of: t.minutes}); }
  } else if (t.mode === 'amrap') {
    segs.push({kind: 'amrap', dur: t.minutes * 60, items: r.blocks.flatMap(b => b.items)});
  } else {
    r.blocks.forEach((b, bi) => {
      for (let k = 1; k <= t.rounds; k++) {
        const it = b.items[(k - 1) % b.items.length];
        segs.push({kind: 'work', dur: t.work, ex: it.ex, target: it.reps ? `${it.reps} reps` : 'a tope, con buena técnica', kg: it.kg, round: k, of: t.rounds, block: bi + 1, blocks: r.blocks.length, title: b.title});
        const lastRound = k === t.rounds, lastBlock = bi === r.blocks.length - 1;
        if (!lastRound) segs.push({kind: 'rest', dur: t.rest});
        else if (!lastBlock) segs.push({kind: 'blockRest', dur: t.blockRest || 60});
      }
    });
  }
  let acc = 0; segs.forEach(x => { x.t = acc; acc += x.dur; });
  return segs;
}
function say(text) {
  if (S.settings.voice === false || !('speechSynthesis' in window)) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'es-ES'; u.rate = 1.05; speechSynthesis.speak(u); } catch (e) {}
}
const timerElapsed = c => !c.t0 ? 0 : ((c.pauseAt || Date.now()) - c.t0 - (c.pausedMs || 0)) / 1000;
views.timer = () => {
  if (!S.cur || S.cur.kind !== 'timer') return go('#/hoy');
  document.body.classList.add('in-session'); wake(true);
  const r = S.routines[S.cur.routineId]; const segs = timerSegments(r); const total = segs[segs.length - 1].t + segs[segs.length - 1].dur;
  if (!S.cur.t0) {
    app().innerHTML = `<div class="ptop"><button class="btn ghost" data-act="exit" aria-label="Salir">✕</button><div class="grow small mut" style="text-align:center">${esc(r.name)}</div></div>
      <div class="card hero"><h1 style="font-size:1.4rem">${esc(r.name)}</h1><p><span class="chip warn">⏱ ${esc(timerLabel(r))}</span> <span class="chip">${Math.round(total / 60)} min</span></p>
      <p class="small mut">Pon tu música: los pitidos y la voz suenan por encima. La pantalla no se apagará.</p>
      ${r.blocks.map(b => `<h3 style="margin-top:12px">${esc(b.title || '')}</h3><ul class="list">${b.items.map(it => { const e = S.ex[it.ex] || {name: it.ex};
        return `<li><div class="thumb" style="${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><div class="grow"><b>${esc(e.name)}</b><div class="mut small">${it.reps ? it.reps + ' reps' : ''}${it.kg ? ' · ' + it.kg + ' kg' : ''}</div></div></li>`; }).join('')}</ul>`).join('')}
      <button class="btn primary big" data-act="go" style="margin-top:12px">▶ Empezar</button></div>`;
    app().onclick = async ev => { const a = ev.target.closest('[data-act]'); if (!a) return;
      if (a.dataset.act === 'go') { audio.unlock(); say('Prepárate'); S.cur.t0 = Date.now(); await saveCur(); views.timer(); }
      if (a.dataset.act === 'exit') { openSheet(`<h2 style="margin-top:0">Sesión</h2><button class="btn ghost big" data-act2="pause">Salir (seguir luego)</button><button class="btn ghost big" style="margin-top:10px;color:var(--clay)" data-act2="discard">Descartar sesión</button>`); } };
    return;
  }
  let shown = -1;
  const draw = (i) => {
    const sg = segs[i]; const e = sg.ex ? S.ex[sg.ex] || {name: sg.ex} : null;
    const nextWork = segs.slice(i + 1).find(x => x.kind === 'work');
    const ne = nextWork ? S.ex[nextWork.ex] || {name: nextWork.ex} : null;
    const label = {prep: 'Prepárate', work: '¡Trabajo!', rest: 'Descanso', blockRest: 'Descanso largo', amrap: 'AMRAP'}[sg.kind];
    const info = sg.kind === 'work' ? (r.timer.mode === 'emom' ? `Minuto ${sg.round} de ${sg.of}` : `Ronda ${sg.round}/${sg.of}${sg.blocks > 1 ? ` · ciclo ${sg.block}/${sg.blocks}` : ''}`) : '';
    app().innerHTML = `<div class="overlay ${sg.kind === 'work' || sg.kind === 'amrap' ? 'work' : ''}" style="justify-content:flex-start;padding-top:calc(18px + env(safe-area-inset-top));overflow:auto">
      <div class="row" style="width:100%;max-width:480px"><span class="small mut grow" style="text-align:left">${esc(r.name)}</span><span class="small mut" id="tot"></span></div>
      <div class="phase" style="margin-top:8px">${label}${info ? ' · ' + info : ''}</div>
      <div class="ring">${ring(1)}<div class="count" id="cnt">0</div></div>
      ${sg.kind === 'amrap' ? `<div class="card" style="width:100%;max-width:480px;text-align:left"><div class="row between"><b>Rondas completas</b><span class="big-num" id="amr">${S.cur.amrapRounds}</span></div>
          <ul class="list">${sg.items.map(it => `<li><b class="grow">${esc((S.ex[it.ex] || {name: it.ex}).name)}</b><span>${it.reps || ''}${(S.ex[it.ex] || {}).side ? '/lado' : ''}${it.kg ? ' · ' + it.kg + ' kg' : ''}</span></li>`).join('')}</ul>
          <button class="btn primary big" data-act="round">+1 ronda</button></div>`
        : e ? `<div style="width:100%;max-width:420px">${flipHTML(e)}</div><div class="exname">${esc(e.name)}</div><div class="mut">${esc(sg.target || '')}${sg.kg ? ' · ' + sg.kg + ' kg' : ''}</div>`
        : ne ? `<div class="next card" style="margin-top:8px"><div class="mut small">Siguiente</div><div class="row"><div class="thumb" style="${isSvg(ne) ? 'background:#3E5C76' : ''}">${imgHTML(ne)}</div><div class="grow" style="text-align:left"><b>${esc(ne.name)}</b><div class="small mut">${esc(nextWork.target || '')}</div></div></div></div>` : ''}
      <div class="row"><button class="btn" data-act="pause">${S.cur.pauseAt ? '▶ Seguir' : '❚❚ Pausa'}</button><button class="btn" data-act="next">⏭ Saltar</button><button class="btn ghost" data-act="end">Terminar</button></div></div>`;
    startFlip();
  };
  const tick = (once) => {
    const el = timerElapsed(S.cur);
    if (el >= total) return finishTimer(r, segs, total);
    const i = segs.findIndex(x => el >= x.t && el < x.t + x.dur);
    const sg = segs[i]; const left = sg.t + sg.dur - el;
    if (i !== shown) {
      shown = i; draw(i);
      if (S.cur.pauseAt == null && once('seg' + i)) {
        const e = sg.ex ? (S.ex[sg.ex] || {name: sg.ex}).name : '';
        const nw = segs.slice(i + 1).find(x => x.kind === 'work'); const nn = nw ? (S.ex[nw.ex] || {name: nw.ex}).name : '';
        if (sg.kind === 'work') { audio.beep(990, 0.35); buzz([200]); say(r.timer.mode === 'emom' ? `Minuto ${sg.round}. ${sg.reps ? sg.reps + ' ' : ''}${e}` : e); }
        if (sg.kind === 'rest') { audio.beep(520, 0.3); say(`Descanso. Siguiente: ${nn}`); }
        if (sg.kind === 'blockRest') { audio.beep(520, 0.3); say(`Descanso largo. Luego, ${nn}`); }
        if (sg.kind === 'amrap') { audio.beep(990, 0.35); say(`Vamos. ${r.timer.minutes} minutos, todas las rondas que puedas`); }
      }
    }
    const c = $('#cnt'); if (!c) return;
    c.textContent = sg.dur >= 60 ? mmss(Math.ceil(left)) : Math.ceil(left); setRing(left / sg.dur);
    const tt = $('#tot'); if (tt) tt.textContent = `quedan ${mmss(total - el)}`;
    const s2 = Math.ceil(left);
    if (S.cur.pauseAt == null && s2 <= 3 && s2 > 0 && once(`${i}-${s2}`)) audio.beep(660, 0.1);
    if (sg.kind === 'amrap' && S.cur.pauseAt == null) {
      if (Math.abs(left - sg.dur / 2) < 0.3 && once('half')) say('Mitad');
      if (left <= 60 && left > 59 && once('lastmin')) say('Último minuto');
    }
  };
  app().onclick = async ev => {
    const a = ev.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act;
    if (act === 'pause') { if (S.cur.pauseAt) { S.cur.pausedMs += Date.now() - S.cur.pauseAt; S.cur.pauseAt = null; } else S.cur.pauseAt = Date.now(); shown = -1; await saveCur(); }
    if (act === 'next') { const el = timerElapsed(S.cur); const sg = segs.find(x => el >= x.t && el < x.t + x.dur); if (sg) { S.cur.t0 -= (sg.t + sg.dur - el) * 1000; await saveCur(); } }
    if (act === 'round') { S.cur.amrapRounds++; $('#amr').textContent = S.cur.amrapRounds; buzz(40); await saveCur(); }
    if (act === 'end' && confirm('¿Terminar ya y guardar lo hecho?')) { stopTicker(); finishTimer(r, segs, Math.min(total, timerElapsed(S.cur))); }
  };
  runTicker(tick);
};
async function finishTimer(r, segs, upTo) {
  stopTicker(); audio.beep(990, 0.5); say('¡Terminado! Buen trabajo');
  const steps = [], res = {};
  if (r.timer.mode === 'amrap') {
    const n = S.cur.amrapRounds || 0;
    segs.find(x => x.kind === 'amrap').items.forEach((it, ii) => { for (let k = 1; k <= Math.max(1, n); k++) {
      const key = `a.${ii}.${k}`; steps.push({key, ex: it.ex, set: k});
      if (n) res[key] = {ex: it.ex, set: k, reps: it.reps || null, kg: it.kg || null, time: null, side: !!(S.ex[it.ex] || {}).side, timer: true}; } });
    S.cur.notes = S.cur.notes || `AMRAP ${r.timer.minutes}': ${n} rondas`;
  } else {
    segs.forEach((sg, i) => { if (sg.kind !== 'work') return;
      const key = `t.${i}`; steps.push({key, ex: sg.ex, set: sg.round});
      const done = Math.max(0, Math.min(sg.dur, upTo - sg.t));
      if (done >= sg.dur * 0.5) { const e = S.ex[sg.ex] || {};
        res[key] = {ex: sg.ex, set: sg.round, time: r.timer.mode === 'emom' ? null : Math.round(done), reps: r.timer.mode === 'emom' ? sg.reps || null : null, kg: sg.kg || null, side: !!e.side, timer: true}; } });
  }
  S.cur.steps = steps; S.cur.res = res; S.cur.kind = 'timer-done'; await saveCur(); go('#/fin');
}

/* ------------------------------------------------------------------ video sessions: follow a YouTube video, log its exercises */
views.video = () => {
  if (!S.cur || S.cur.kind !== 'video') return go('#/hoy');
  document.body.classList.add('in-session'); wake(true);
  const r = S.routines[S.cur.routineId]; const v = r.video;
  const src = (at, play = true) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?start=${Math.floor(at)}&playsinline=1&rel=0${play ? '&autoplay=1' : ''}`;
  app().innerHTML = `<div class="ptop"><button class="btn ghost" data-act="exit" aria-label="Salir">✕</button><div class="grow small mut" style="text-align:center">${esc(r.name)}</div></div>
    <div style="position:relative;aspect-ratio:16/9;border-radius:16px;overflow:hidden;background:#000"><iframe id="yt" src="${src(v.start || 0, false)}" title="${esc(r.name)}" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
    <p class="tiny mut" style="margin:6px 0">¿No se ve? <a href="https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}" target="_blank" rel="noopener">Ábrelo en YouTube</a> y vuelve aquí al terminar.</p>
    <h2>Ejercicios del vídeo</h2><p class="small mut">Toca el minuto para ir a ese ejercicio. Al terminar, desmarca lo que no hiciste; las reps son opcionales.</p>
    <div class="card"><ul class="list">${S.cur.items.map(it => { const e = S.ex[it.ex] || {name: it.ex};
      return `<li><input type="checkbox" data-done="${it.i}" ${it.done ? 'checked' : ''} style="width:22px;height:22px;accent-color:var(--acc)">
        ${v.timestamps === false ? '' : `<button class="btn small ghost" data-at="${it.at}">${mmss(it.at)}</button>`}
        <div class="grow"><b>${esc(e.name)}</b><div class="tiny mut">${esc(it.label || '')}${it.label ? ' · ' : ''}${it.sets > 1 ? it.sets + ' × ' : ''}${it.time} s</div></div>
        ${e.measure === 'reps' ? `<input data-reps="${it.i}" value="${esc(it.reps)}" inputmode="numeric" placeholder="reps" style="width:58px;padding:8px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink)">` : ''}</li>`; }).join('')}</ul></div>
    <button class="btn primary big" data-act="finish">Terminar y guardar</button>`;
  app().onclick = async ev => {
    const t = ev.target.closest('[data-at]'); if (t) { $('#yt').src = src(+t.dataset.at); return; }
    const a = ev.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'exit') return openSheet(`<h2 style="margin-top:0">Sesión</h2><button class="btn ghost big" data-act2="pause">Salir (seguir luego)</button><button class="btn ghost big" style="margin-top:10px;color:var(--clay)" data-act2="discard">Descartar sesión</button>`);
    if (a.dataset.act === 'finish') {
      const cnt = {}; S.cur.steps = []; S.cur.res = {};
      S.cur.items.forEach(it => { for (let k = 0; k < (it.sets || 1); k++) { cnt[it.ex] = (cnt[it.ex] || 0) + 1; const key = `v.${it.i}.${k}`; S.cur.steps.push({key, ex: it.ex, set: cnt[it.ex]});
        if (it.done) { const e = S.ex[it.ex] || {}; const reps = parseInt(it.reps, 10);
          S.cur.res[key] = {ex: it.ex, set: cnt[it.ex], time: it.time, reps: isNaN(reps) ? null : reps, kg: null, side: !!e.side, video: true}; } } });
      S.cur.kind = 'video-done'; await saveCur(); go('#/fin');
    }
  };
  app().onchange = app().oninput = async ev => {
    const d = ev.target.dataset;
    if (d.done) S.cur.items[+d.done].done = ev.target.checked;
    if (d.reps) S.cur.items[+d.reps].reps = ev.target.value;
    await saveCur();
  };
};

/* ------------------------------------------------------------------ finish */
function bestOf(exId, sets) {
  const e = S.ex[exId] || {};
  let b = null;
  for (const x of sets) {
    if (!validSet(exId, x)) continue;
    const score = e.measure === 'time' ? (x.time || 0) * (1 + (x.kg || 0) / 40) : x.kg ? x.kg * (1 + (x.reps || 0) / 30) : (x.reps || 0);
    if (!b || score > b.score) b = {score, x};
  }
  return b;
}
function bestText(exId, x) { const e = S.ex[exId] || {}; return e.measure === 'time' ? `${x.time} s${x.kg ? ` · ${x.kg} kg` : ''}` : `${x.reps} reps${x.kg ? ` × ${x.kg} kg` : ''}`; }
function findPRs(log) {
  const prs = [];
  const exs = [...new Set(log.sets.map(s => s.ex))];
  for (const ex of exs) {
    const now = bestOf(ex, log.sets.filter(s => s.ex === ex)); if (!now) continue;
    const prevSets = S.logs.filter(l => l.id !== log.id).flatMap(l => l.sets.filter(s => s.ex === ex));
    if (!prevSets.length) continue;
    const prev = bestOf(ex, prevSets);
    if (prev && now.score > prev.score + 1e-9) prs.push({ex, now: bestText(ex, now.x), prev: bestText(ex, prev.x)});
  }
  return prs;
}
function curToLog() {
  const sets = S.cur.steps.map(s => S.cur.res[s.key]).filter(Boolean);
  const end = new Date();
  const tut = sets.reduce((a, x) => a + (x.skipped ? 0 : (x.time || 0) * (x.side ? 2 : 1) + (x.reps || 0) * (tempoSum(x.tempo) || 3) * (x.side ? 2 : 1)), 0);
  return {id: S.cur.id, date: S.cur.date, routineId: S.cur.routineId, name: S.cur.name, start: S.cur.start, end: end.toISOString(),
    durationMin: Math.max(1, Math.round((end - new Date(S.cur.start)) / 60000)), tutSec: tut, sets,
    feel: S.cur.feel ?? null, pain: kneeOn() ? S.cur.knee ?? 0 : null, painArea: kneeOn() ? painArea() : null,
    knee: kneeOn() && painArea() === 'rodilla' ? S.cur.knee ?? 0 : null, notes: S.cur.notes || '', app: VERSION};
}
views.fin = () => {
  if (!S.cur) return go('#/hoy');
  document.body.classList.add('in-session');
  const log = curToLog(); const prs = findPRs(log);
  const n = log.sets.filter(x => !x.skipped).length, N = S.cur.steps.length;
  app().innerHTML = `<h1>¡Hecho! 💪</h1><p class="mut">${esc(S.cur.name)}</p>
    <div class="card"><div class="row between" style="text-align:center">
      <div class="grow"><div class="big-num">${log.durationMin}</div><div class="mut small">min</div></div>
      <div class="grow"><div class="big-num">${n}<span class="mut" style="font-size:1rem">/${N}</span></div><div class="mut small">series</div></div>
      <div class="grow"><div class="big-num">${Math.round(log.tutSec / 60)}</div><div class="mut small">min en tensión</div></div></div></div>
    ${prs.length ? `<div class="card"><h3 class="pr">🏆 ${prs.length === 1 ? 'Nuevo récord' : prs.length + ' récords'}</h3><ul class="list">${prs.map(p => `<li><div class="grow"><b>${esc(S.ex[p.ex].name)}</b><div class="small mut">${esc(p.now)} <span class="tiny">(antes ${esc(p.prev)})</span></div></div></li>`).join('')}</ul></div>` : ''}
    <h2>¿Cómo fue?</h2><div class="feel">${FEELS.map((f, i) => `<button data-feel="${i}" class="${S.cur.feel === i ? 'on' : ''}">${f[0]}<small>${f[1]}</small></button>`).join('')}</div>
    ${kneeOn() ? `<h2>${cap(painArea())} (0 = nada, 10 = mucho): <span id="kv">${S.cur.knee ?? 0}</span></h2><input type="range" min="0" max="10" step="1" value="${S.cur.knee ?? 0}" id="knee">` : ''}
    <h2>Notas (opcional)</h2><textarea id="notes" rows="2" placeholder="p. ej. la búlgara izquierda cuesta más">${esc(S.cur.notes || '')}</textarea>
    <button class="btn primary big" style="margin-top:16px" id="save">Guardar sesión</button>
    ${n < N && !/done$/.test(S.cur.kind || '') ? `<button class="btn ghost big" style="margin-top:8px" id="back">Volver a la sesión</button>` : ''}`;
  app().onclick = async ev => {
    const f = ev.target.closest('[data-feel]');
    if (f) { S.cur.feel = +f.dataset.feel; await saveCur(); document.querySelectorAll('[data-feel]').forEach(b => b.classList.toggle('on', b === f)); }
  };
  const k = $('#knee'); if (k) k.oninput = () => { S.cur.knee = +k.value; $('#kv').textContent = k.value; saveCur(); };
  $('#notes').oninput = e => { S.cur.notes = e.target.value; saveCur(); };
  const b = $('#back'); if (b) b.onclick = () => go('#/sesion');
  $('#save').onclick = async () => {
    const lg = curToLog(); lg.prs = findPRs(lg); lg.user = S.user;
    await DB.putLog(lg); S.allLogs.push(lg); derive(); S.cur = null; await saveCur(); wake(false);
    if (synced()) { await enqueue({t: 'log', id: lg.id}); sync(); }
    const mon = monday(today()); const wc = weekCount(mon), goal = S.plan.goalPerWeek || 2;
    toast(wc >= goal ? `Semana completada: ${wc}/${goal} ✓` : `Guardada · semana ${wc}/${goal}`);
    go('#/hoy');
  };
};

/* ------------------------------------------------------------------ history & progress */
/** Chart of one value per session: points [{x: date, y, label}], readable axes, works in light/dark. */
function lineSVG(points, opts = {}) {
  if (!points.length) return '';
  const W = 360, H = opts.h || 190, L = 34, R = 12, T = 22, B = 26;
  const ys = points.map(p => p.y); let lo = Math.min(...ys), hi = Math.max(...ys);
  if (opts.zero) lo = Math.min(0, lo);
  if (hi === lo) { hi += 1; lo = Math.max(0, lo - 1); }
  const pad = (hi - lo) * 0.15; hi += pad; lo = opts.zero ? lo : Math.max(0, lo - pad);
  const X = i => points.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (points.length - 1);
  const Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const ticks = [...new Set([Math.min(...ys), Math.max(...ys)].concat(opts.zero ? [0] : []))];
  const fmt = opts.fmt || (v => String(Math.round(v * 10) / 10));
  const xi = points.length > 2 ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : points.map((_, i) => i);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(opts.aria || 'Evolución')}">
    ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" style="stroke:var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" style="fill:var(--mut);font-size:12px">${esc(fmt(v))}</text>`).join('')}
    ${xi.map(i => `<text x="${X(i)}" y="${H - 8}" text-anchor="${i === 0 && points.length > 1 ? 'start' : i === points.length - 1 && points.length > 1 ? 'end' : 'middle'}" style="fill:var(--mut);font-size:12px">${esc(short(points[i].x).replace(/^\S+ /, ''))}</text>`).join('')}
    ${points.length > 1 ? `<polyline fill="none" style="stroke:var(--acc);stroke-width:3" points="${points.map((p, i) => `${X(i)},${Y(p.y)}`).join(' ')}"/>` : ''}
    ${points.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p.y)}" r="5" style="fill:var(--acc)"><title>${esc(short(p.x))}: ${esc(p.label || fmt(p.y))}</title></circle>${(points.length <= 6 || i === 0 || i === points.length - 1) && p.label ? `<text x="${X(i)}" y="${Y(p.y) - 10}" text-anchor="${points.length > 1 && i === points.length - 1 ? 'end' : points.length > 1 && i === 0 ? 'start' : 'middle'}" style="fill:var(--ink);font-size:12px;font-weight:600">${esc(p.label)}</text>` : ''}`).join('')}
  </svg>`;
}
function weekBars(weeks, goal) {
  const W = 360, H = 140, L = 8, R = 8, T = 18, B = 22, n = weeks.length, bw = (W - L - R) / n;
  const hi = Math.max(goal + 1, ...weeks.map(w => w.n));
  const Y = v => T + (hi - v) / hi * (H - T - B);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Sesiones por semana">
    <line x1="${L}" x2="${W - R}" y1="${Y(goal)}" y2="${Y(goal)}" style="stroke:var(--clay);stroke-dasharray:5 5"/><text x="${L + 2}" y="${Y(goal) - 4}" style="fill:var(--clay);font-size:11px">objetivo ${goal}</text>
    ${weeks.map((w, i) => `<rect x="${L + i * bw + 3}" y="${Y(w.n)}" width="${bw - 6}" height="${Math.max(0, H - B - Y(w.n))}" rx="4" style="fill:${w.n >= goal ? 'var(--acc)' : 'var(--mut)'};opacity:${w.n >= goal ? 1 : .45}"><title>Semana del ${esc(short(w.m))}: ${w.n}</title></rect>
      ${w.n ? `<text x="${L + i * bw + bw / 2}" y="${Y(w.n) - 3}" text-anchor="middle" style="fill:var(--ink);font-size:11px">${w.n}</text>` : ''}
      ${(n - 1 - i) % 3 === 0 ? `<text x="${L + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" style="fill:var(--mut);font-size:11px">${parseD(w.m).getDate()}/${parseD(w.m).getMonth() + 1}</text>` : ''}`).join('')}
  </svg>`;
}
/** Value tracked per exercise: kg of the best set when loaded, else best reps or seconds. */
function exPoint(exId, sets, date, useKg) {
  const e = S.ex[exId] || {}; const ok = sets.filter(x => validSet(exId, x)); if (!ok.length) return null;
  if (useKg && !ok.some(x => x.kg)) return null;   // don't mix kg and bare reps (e.g. a video session) on one chart
  if (e.measure === 'time') { const b = ok.reduce((a, x) => (x.time || 0) > (a.time || 0) ? x : a); return {x: date, y: b.time || 0, label: `${b.time}s${b.kg ? ' ' + b.kg + 'kg' : ''}`}; }
  if (e.load && ok.some(x => x.kg)) { const b = ok.reduce((a, x) => (x.kg || 0) > (a.kg || 0) || ((x.kg || 0) === (a.kg || 0) && (x.reps || 0) > (a.reps || 0)) ? x : a); return {x: date, y: b.kg, label: `${b.kg}×${b.reps}`}; }
  const b = ok.reduce((a, x) => (x.reps || 0) > (a.reps || 0) ? x : a); return {x: date, y: b.reps || 0, label: `${b.reps}`};
}
const exUnit = id => { const e = S.ex[id] || {}; return e.measure === 'time' ? 'segundos (mejor serie)' : e.load ? 'kg de la mejor serie (× reps)' : 'reps de la mejor serie'; };
function monthStats(key) {
  const ls = S.logs.filter(l => l.date.slice(0, 7) === key), run = runStats(key + '-01', key + '-31');
  const sets = ls.flatMap(l => l.sets.filter(x => !x.skipped));
  return {run, n: ls.filter(isMain).length + actsIn(key + '-01', key + '-31').filter(a => a.sport === 'strength').length, min: ls.reduce((a, l) => a + (l.durationMin || 0), 0), sets: sets.length,
    tut: Math.round(ls.reduce((a, l) => a + (l.tutSec || 0), 0) / 60), kcal: Math.round(ls.reduce((a, l) => a + ((l.garmin || {}).calories || 0), 0)), kg: Math.round(sets.reduce((a, x) => a + (x.kg || 0) * (x.reps || 0) * (x.side ? 2 : 1), 0))};
}

views.historial = (sub) => {
  const tab = sub === 'ejercicios' ? 'ex' : sub === 'sesiones' ? 'ses' : 'pro';
  const goal = S.plan.goalPerWeek || 2;
  let html = `<h1>Historial</h1><div class="filters">${[['pro', 'Progreso', '#/historial'], ['ses', 'Sesiones', '#/historial/sesiones'], ['ex', 'Por ejercicio', '#/historial/ejercicios']].map(([k, t, h]) => `<button class="${tab === k ? 'on' : ''}" data-go="${h}">${t}</button>`).join('')}</div>`;
  if (!S.logs.length && !(S.acts || []).length) html += `<div class="card"><p>Aún no hay sesiones. La primera, desde <a href="#/hoy">Hoy</a>. Aquí verás tus semanas, tus récords y cómo suben tus ejercicios.</p></div>`;
  else if (tab === 'pro') {
    const t = today(), mon = monday(t);
    const weeks = []; for (let i = 11; i >= 0; i--) { const m = addDays(mon, -7 * i); weeks.push({m, n: weekCount(m)}); }
    const avg4 = weeks.slice(-5, -1).reduce((a, w) => a + w.n, 0) / 4;
    let streak = 0; for (let i = weeks.length - 2; i >= 0 && weeks[i].n >= goal; i--) streak++; if (weeks[weeks.length - 1].n >= goal) streak++;
    html += `<div class="card"><div class="row between" style="text-align:center">
        <div class="grow"><div class="big-num">${weeks[weeks.length - 1].n}<span class="mut" style="font-size:1rem">/${goal}</span></div><div class="mut small">esta semana</div></div>
        <div class="grow"><div class="big-num">${Math.round(avg4 * 10) / 10}</div><div class="mut small">media 4 semanas</div></div>
        <div class="grow"><div class="big-num">${streak}</div><div class="mut small">semanas seguidas ≥${goal}</div></div></div>
      <h3 style="margin-top:14px">Sesiones de fuerza por semana</h3>${weekBars(weeks, goal)}</div>`;
    if ((S.acts || []).some(a => a.sport !== 'strength')) {
      const rw = weeks.map(w => Object.assign({m: w.m}, runStats(w.m, addDays(w.m, 6))));
      const now = rw[rw.length - 1], avg = rw.slice(-5, -1).reduce((a, w) => a + w.km, 0) / 4;
      const last = (S.acts || []).filter(a => a.sport !== 'strength').slice(-1)[0];
      html += `<h2>Correr y montaña</h2><div class="card"><div class="row between" style="text-align:center">
          <div class="grow"><div class="big-num">${km1(now.km)}</div><div class="mut small">km esta semana</div></div>
          <div class="grow"><div class="big-num">${km1(avg)}</div><div class="mut small">media 4 semanas</div></div>
          <div class="grow"><div class="big-num">${now.elev.toLocaleString('es')}</div><div class="mut small">m de desnivel +</div></div></div>
        <h3 style="margin-top:14px">Km por semana</h3>${kmBars(rw)}
        ${last ? `<p class="tiny mut">Última: ${esc(short(last.date))}, ${esc(last.name || sportOf(last)[1])}. <a href="#/historial/sesiones">Ver todas ›</a></p>` : ''}</div>`;
    }
    // month vs month
    const mk = d => d.slice(0, 7), cur = mk(t);
    const keyAgo = n => { const d = parseD(t); d.setDate(1); d.setMonth(d.getMonth() - n); return fmtD(d).slice(0, 7); };
    const cols = [[keyAgo(3), 'hace 3 meses'], [keyAgo(1), 'mes pasado'], [cur, 'este mes']].map(([k, lab]) => ({k, lab: `${MONTHS[+k.slice(5) - 1]} · ${lab}`, st: monthStats(k)}));
    const row = (lab, f) => `<tr><td>${lab}</td>${cols.map((c, i) => `<td style="text-align:right;${i === 2 ? 'font-weight:700' : ''}">${f(c.st)}</td>`).join('')}</tr>`;
    html += `<h2>Mes a mes</h2><div class="card"><table><tr><th></th>${cols.map(c => `<th style="text-align:right">${esc(c.lab)}</th>`).join('')}</tr>
      ${row('Sesiones', x => x.n)}${row('Minutos', x => x.min)}${row('Series', x => x.sets)}${row('Min. en tensión', x => x.tut)}${row('Kg movidos', x => x.kg ? x.kg.toLocaleString('es') : '—')}${cols.some(c => c.st.kcal) ? row('Kcal fuerza (reloj)', x => x.kcal || '—') : ''}
      ${cols.some(c => c.st.run.n || c.st.run.other) ? row('Km corriendo', x => x.run.km ? km1(x.run.km) : '—') + row('Desnivel + (m)', x => x.run.elev ? x.run.elev.toLocaleString('es') : '—') + row('Horas de cardio', x => x.run.min ? hmin(x.run.min) : '—') : ''}</table>
      <p class="tiny mut">El mes en curso va sumando hasta fin de mes.</p></div>`;
    // key exercises: most frequent in the last 90 days, first vs last
    const since = addDays(t, -90), cnt = {};
    S.logs.filter(l => l.date >= since).forEach(l => new Set(l.sets.filter(x => !x.skipped).map(x => x.ex)).forEach(id => cnt[id] = (cnt[id] || 0) + 1));
    const key = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 6);
    if (key.length) html += `<h2>Tus ejercicios clave</h2><div class="card"><ul class="list">${key.map(id => {
      const e = S.ex[id] || {name: id}; const uk = S.logs.some(l => l.sets.some(x => x.ex === id && x.kg)); const pts = S.logs.map(l => exPoint(id, l.sets.filter(x => x.ex === id), l.date, uk)).filter(Boolean);
      const first = pts[0], lastp = pts[pts.length - 1]; const d = lastp.y - first.y;
      const trend = pts.length < 2 ? '<span class="mut">primera vez</span>' : d > 0 ? `<span class="pr">⬆ ${esc(first.label)} → ${esc(lastp.label)}</span>` : d < 0 ? `<span class="mut">⬇ ${esc(first.label)} → ${esc(lastp.label)}</span>` : `<span class="mut">= ${esc(lastp.label)}</span>`;
      return `<li><a class="li" href="#/ex/${esc(id)}"><div class="thumb" style="${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><div class="grow"><b>${esc(e.name)}</b><div class="small">${trend}</div><div class="tiny mut">${cnt[id]} sesiones en 90 días</div></div>›</a></li>`; }).join('')}</ul></div>`;
    // next session: ready to go up
    let nxt = null; for (let i = 0; i <= 7 && !nxt; i++) { const d = addDays(t, i); const p = plannedFor(d); if (p && S.routines[p.routine] && !logsOn(d).some(l => l.routineId === p.routine)) nxt = {d, r: S.routines[p.routine]}; }
    if (nxt) {
      const ups = nxt.r.blocks.flatMap(b => b.items).map(it => ({it, sg: suggestFor(it.ex, it)})).filter(x => x.sg);
      html += `<h2>Próxima sesión: ${esc(nxt.r.name)}</h2><div class="card">${ups.length ? `<ul class="list">${ups.map(x => `<li><div class="grow"><b>⬆ ${esc((S.ex[x.it.ex] || {name: x.it.ex}).name)}</b><div class="small mut">${esc(x.sg.txt)}</div></div></li>`).join('')}</ul>`
        : '<p class="mut small">Nada que subir todavía: completa todas las series en lo alto del rango y con sensación 😌 o 🙂, y aquí te diré qué subir.</p>'}<p class="tiny mut">${esc(nice(nxt.d))}</p></div>`;
    }
    // recent records
    const prs = S.logs.flatMap(l => (l.prs || []).map(p => Object.assign({date: l.date}, p))).reverse().slice(0, 6);
    if (prs.length) html += `<h2>Récords recientes</h2><div class="card"><ul class="list">${prs.map(p => `<li><div class="grow"><b class="pr">🏆 ${esc((S.ex[p.ex] || {name: p.ex}).name)}</b><div class="small">${esc(p.now)} <span class="tiny mut">(antes ${esc(p.prev)})</span></div></div><span class="tiny mut">${esc(short(p.date))}</span></li>`).join('')}</ul></div>`;
    // pain trend
    const pain = S.logs.filter(l => (l.pain ?? l.knee) != null).slice(-12);
    if (pain.length >= 2) html += `<h2>${esc(cap(pain[pain.length - 1].painArea || 'rodilla'))} después de entrenar</h2><div class="card">${lineSVG(pain.map(l => ({x: l.date, y: l.pain ?? l.knee, label: String(l.pain ?? l.knee)})), {zero: true, aria: 'Dolor 0-10', h: 150})}<p class="tiny mut">0 = nada, 10 = mucho. Hasta 3 es aceptable si no va a más.</p></div>`;
  } else if (tab === 'ses') {
    const byWeek = {};
    [...S.logs.map(l => ({k: l.start || l.date, l})), ...(S.acts || []).filter(a => !a._log).map(a => ({k: a.start ? new Date(a.start).toISOString() : a.date, a, date: a.date}))]
      .sort((x, y) => y.k.localeCompare(x.k)).forEach(x => { const m = monday(x.l ? x.l.date : x.date); (byWeek[m] = byWeek[m] || []).push(x); });
    for (const m of Object.keys(byWeek).sort().reverse()) {
      const ls = byWeek[m], n = weekCount(m), r = runStats(m, addDays(m, 6));
      html += `<h2>Semana del ${esc(short(m))} <span class="chip ${n >= goal ? 'acc' : ''}">💪 ${n}/${goal}</span>${r.n ? `<span class="chip">🏃 ${km1(r.km)} km</span>` : ''}</h2><div class="card"><ul class="list">${ls.map(({l, a}) => a ? actRow(a) :
        `<li><a class="li" href="#/log/${encodeURIComponent(l.id)}"><div class="grow"><b>${esc(l.name)}</b><div class="mut small">${esc(short(l.date))} · ${l.durationMin} min · ${l.sets.filter(x => !x.skipped).length} series${painTxt(l)}${watchTxt(l)}${l.prs && l.prs.length ? ' · <span class="pr">🏆</span>' : ''}</div></div><span style="font-size:1.4rem">${l.feel != null ? FEELS[l.feel][0] : ''}</span></a></li>`).join('')}</ul></div>`;
    }
  } else {
    const cnt = {}; S.logs.forEach(l => new Set(l.sets.filter(x => !x.skipped).map(x => x.ex)).forEach(ex => cnt[ex] = (cnt[ex] || 0) + 1));
    const ids = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
    html += `<div class="card"><ul class="list">${ids.map(id => { const e = S.ex[id] || {name: id}; const b = bestOf(id, S.logs.flatMap(l => l.sets.filter(x => x.ex === id)));
      return `<li><a class="li" href="#/ex/${id}"><div class="thumb" style="${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><div class="grow"><b>${esc(e.name)}</b><div class="mut small">${cnt[id]} sesión${cnt[id] > 1 ? 'es' : ''}${b ? ` · mejor: ${esc(bestText(id, b.x))}` : ''}</div></div>›</a></li>`; }).join('')}</ul></div>`;
  }
  app().innerHTML = html;
  app().onclick = e => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); };
};

views.log = (id) => {
  const l = S.logs.find(x => x.id === id); if (!l) return go('#/historial');
  const rows = l.sets.map(s => { const e = S.ex[s.ex] || {name: s.ex, measure: 'reps'};
    return `<tr><td>${esc(e.name)}</td><td>${s.set}</td><td>${s.skipped ? '<span class="mut">saltada</span>' : esc(e.measure === 'time' ? `${s.time} s` : `${s.reps}`)}${s.side ? '<span class="tiny mut"> /lado</span>' : ''}</td><td>${s.kg ? s.kg + ' kg' : ''}</td></tr>`; }).join('');
  app().innerHTML = `<a href="#/historial" class="small">‹ Historial</a><h1>${esc(l.name)}</h1>
    <p class="mut">${esc(nice(l.date))} · ${l.durationMin} min · ${Math.round((l.tutSec || 0) / 60)} min en tensión ${l.feel != null ? '· ' + FEELS[l.feel][0] : ''}${painTxt(l)}</p>
    ${l.notes ? `<div class="note">${esc(l.notes)}</div>` : ''}
    ${l.prs && l.prs.length ? `<p class="pr">🏆 ${l.prs.map(p => esc((S.ex[p.ex] || {name: p.ex}).name) + ': ' + esc(p.now)).join(' · ')}</p>` : ''}
    ${l.source === 'garmin' ? '<p class="small mut">Importada del reloj: revisa los ejercicios si el fénix se confundió.</p>' : ''}
    <div class="card"><table><tr><th>Ejercicio</th><th>Serie</th><th>Hecho</th><th>Carga</th></tr>${rows}</table></div>
    ${watchCard(l.garmin)}
    <button class="btn ghost" id="del" style="color:var(--clay)">Borrar esta sesión</button>`;
  $('#del').onclick = async () => { if (!confirm('¿Borrar esta sesión del historial?')) return; const l = S.allLogs.find(x => x.id === id); await DB.delLog(id); S.allLogs = S.allLogs.filter(x => x.id !== id); derive(); if (synced() && l) { await enqueue({t: 'dellog', path: logPath(Object.assign({}, l, {user: l.user || S.user}))}); sync(); } go('#/historial'); };
};

views.act = (id) => {
  const a = (S.acts || []).find(x => String(x.id) === String(id)); if (!a) return go('#/historial/sesiones');
  const [ic, lab] = sportOf(a);
  const stat = (v, l) => v ? `<div class="grow" style="min-width:30%;margin:6px 0"><div class="big-num" style="font-size:1.5rem">${v}</div><div class="mut small">${l}</div></div>` : '';
  const zmax = Math.max(1, ...(a.zones || [])), ZC = ['#9AA39C', '#4D8FCC', '#2E6E4E', '#D99A2B', '#C0492B'];
  app().innerHTML = `<a href="javascript:history.back()" class="small">‹ Volver</a><h1>${ic} ${esc(a.name || lab)}</h1>
    <p class="mut">${esc(nice(a.date))}${a.start ? ' · ' + esc(a.start.slice(11, 16)) : ''} · ${esc(lab)}${a.location ? ' · ' + esc(a.location) : ''}</p>
    <div class="card"><div class="row wrap" style="text-align:center">
      ${stat(a.km ? km1(a.km) : '', 'km')}${stat(hmin(a.durationMin), 'tiempo')}${stat(paceTxt(a), isRun(a) ? 'ritmo medio' : 'velocidad')}
      ${stat(a.elevGain ? '+' + a.elevGain.toLocaleString('es') : '', 'm de desnivel')}${stat(a.avgHR ? `${a.avgHR}<span class="mut" style="font-size:.9rem">/${a.maxHR || '–'}</span>` : '', 'FC media / máx')}${stat(a.calories ? a.calories.toLocaleString('es') : '', 'kcal')}</div></div>
    ${a.aerobicTE != null || a.load ? `<div class="card"><h3>Efecto del entreno</h3><p class="small">${a.aerobicTE != null ? `Aeróbico <b>${a.aerobicTE}</b>` : ''}${a.anaerobicTE != null ? ` · anaeróbico <b>${a.anaerobicTE}</b>` : ''}${a.load ? ` · carga <b>${Math.round(a.load)}</b>` : ''}${a.vo2max ? ` · VO2max <b>${a.vo2max}</b>` : ''}${a.cadence ? ` · cadencia ${a.cadence} ppm` : ''}</p></div>` : ''}
    ${a.zones ? `<div class="card"><h3>Tiempo en zonas de FC</h3>${a.zones.map((z, i) => `<div class="row" style="gap:8px;margin:4px 0"><span class="small mut" style="width:22px">Z${i + 1}</span><div class="grow" style="background:var(--line);border-radius:6px;height:14px"><div style="width:${z / zmax * 100}%;background:${ZC[i]};height:14px;border-radius:6px"></div></div><span class="small" style="width:44px;text-align:right">${hmin(z)}</span></div>`).join('')}</div>` : ''}
    ${a.note ? `<div class="note">${esc(a.note)}</div>` : ''}
    <p><a class="btn ghost" href="https://connect.garmin.com/modern/activity/${encodeURIComponent(a.id)}" target="_blank" rel="noopener">Abrir en Garmin Connect ↗</a></p>`;
};

views.ex = (id) => {
  const e = S.ex[id]; if (!e) return go('#/catalogo');
  const sess = S.logs.map(l => ({l, sets: l.sets.filter(x => x.ex === id && !x.skipped)})).filter(x => x.sets.length);
  const uk = sess.some(x => x.sets.some(y => y.kg)); const pts = sess.map(x => exPoint(id, x.sets, x.l.date, uk)).filter(Boolean);
  const b = bestOf(id, sess.flatMap(x => x.sets));
  app().innerHTML = `<a href="javascript:history.back()" class="small">‹ Volver</a><h1>${esc(e.name)}</h1>
    ${sess.length ? `<div class="card"><div class="row between"><div class="mut small">${esc(exUnit(id))}</div>${b ? `<span class="chip acc">🏆 ${esc(bestText(id, b.x))}</span>` : ''}</div>
      ${pts.length > 1 ? lineSVG(pts, {aria: exUnit(id)}) : '<p class="mut small">Con dos sesiones aparecerá la gráfica.</p>'}
      <table><tr><th>Fecha</th><th>Series</th></tr>${[...sess].reverse().map(x => `<tr><td>${esc(short(x.l.date))}</td><td>${x.sets.map(s2 => esc(e.measure === 'time' ? s2.time + 's' : String(s2.reps))).join(' · ')}${x.sets.find(s2 => s2.kg) ? ` × ${x.sets.find(s2 => s2.kg).kg} kg` : ''}</td></tr>`).join('')}</table></div>`
      : '<div class="card"><p class="mut">Todavía no lo has hecho.</p></div>'}
    ${exDetailHTML(e, false)}`;
  startFlip();
};

/* ------------------------------------------------------------------ catalogue */
function exDetailHTML(e, inSheet) {
  if (!e) return '';
  const credit = e.credit === 'repdb' ? 'Exercise data by <a href="https://repdb.co" target="_blank" rel="noopener">RepDB (repdb.co)</a>'
    : e.credit === 'wg' ? 'Ilustración: <a href="https://github.com/bryllim/workout-guide" target="_blank" rel="noopener">Workout Guide</a> (Bryl Lim, sobre Everkinetic) · CC BY-SA 4.0' : '';
  return `${inSheet ? `<div class="row between"><h2 style="margin:0">${esc(e.name)}</h2><button class="btn small ghost" data-close>Cerrar</button></div>` : ''}
    <div style="margin-top:10px">${flipHTML(e)}</div>
    <p style="margin-top:12px"><b>Por qué:</b> ${esc(e.why || '')}</p>
    <p class="mut">${esc(e.desc || '')}</p>
    <div>${(e.equip || []).map(q => `<span class="chip">${esc(EQUIP[q] || q)}</span>`).join('')}<span class="chip">${e.measure === 'time' ? 'Por tiempo' : 'Por repeticiones'}${e.side ? ' · por lado' : ''}</span>${painArea() !== 'rodilla' ? '' : e.knee === 'care' ? '<span class="chip warn">Rodilla: vigilar dolor</span>' : e.knee === 'avoid' ? '<span class="chip warn">Rodilla: aún no</span>' : '<span class="chip acc">Rodilla OK</span>'}</div>
    <h2>Claves</h2><ul class="cues">${(e.cues || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>
    ${e.steps && e.steps.length ? `<h2>Paso a paso</h2><ol class="cues">${e.steps.map(c => `<li>${esc(c)}</li>`).join('')}</ol>` : ''}
    ${e.tips && e.tips.length ? `<h2>Consejos</h2><ul class="cues">${e.tips.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    ${credit ? `<p class="tiny mut" style="margin-top:16px">${credit}</p>` : ''}`;
}
views.catalogo = () => {
  const f = S.ui.zone || 'all', q = (S.ui.q || '').toLowerCase();
  const list = S.exList.filter(e => (f === 'all' || e.zone === f) && (!q || (e.name + ' ' + (e.desc || '')).toLowerCase().includes(q)));
  app().innerHTML = `<h1>Ejercicios</h1><input type="search" id="q" placeholder="Buscar (squat, gemelo, goma…)" value="${esc(S.ui.q || '')}">
    <div class="filters"><button data-z="all" class="${f === 'all' ? 'on' : ''}">Todos</button>${Object.entries(ZONES).map(([k, v]) => `<button data-z="${k}" class="${f === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div class="grid">${list.map(e => `<a class="tile" href="#/cat/${e.id}"><div class="im ${isSvg(e) ? 'svg' : ''}">${imgHTML(e)}</div><div class="t">${esc(e.name)}<div class="tiny mut">${esc(ZONES[e.zone] || '')}</div></div></a>`).join('')}</div>
    <p class="tiny mut" style="margin-top:16px">Exercise data by <a href="https://repdb.co" target="_blank" rel="noopener">RepDB (repdb.co)</a> · ilustraciones adicionales de Workout Guide (CC BY-SA 4.0).</p>`;
  $('#q').oninput = ev => { S.ui.q = ev.target.value; const pos = ev.target.selectionStart; views.catalogo(); const i = $('#q'); i.focus(); i.setSelectionRange(pos, pos); };
  app().onclick = ev => { const z = ev.target.closest('[data-z]'); if (z) { S.ui.zone = z.dataset.z; views.catalogo(); } };
};
views.cat = (id) => {
  const e = S.ex[id]; if (!e) return go('#/catalogo');
  const has = S.logs.some(l => l.sets.some(s => s.ex === id));
  app().innerHTML = `<a href="#/catalogo" class="small">‹ Ejercicios</a><h1>${esc(e.name)}</h1>${exDetailHTML(e, false)}${has ? `<p><a class="btn" href="#/ex/${id}">Ver mi progreso</a></p>` : ''}`;
  startFlip();
};

/* ------------------------------------------------------------------ first run: who are you + connect */
views.inicio = () => {
  document.body.classList.add('in-session');
  const step = S.ui.setup || 'connect';
  if (step === 'who') {
    app().innerHTML = `<h1>¿Quién eres?</h1><p class="mut">Cada persona tiene su plan y su historial.</p>
      <div class="card"><ul class="list">${S.users.map(u => `<li><button class="btn big ${u.id === S.user ? 'primary' : ''}" data-u="${esc(u.id)}">${esc(u.name)}</button></li>`).join('')}</ul></div>`;
    app().onclick = async ev => { const b = ev.target.closest('[data-u]'); if (!b) return;
      S.cfg.user = b.dataset.u; await DB.set('cfg', S.cfg); S.ui.setup = null; derive(); go('#/hoy'); sync(); };
    return;
  }
  app().innerHTML = `<h1>Salve</h1><p class="mut small" style="margin-top:-6px"><i>Sana Anima, Longa Vita Est</i></p><p class="mut">Conecta la app con vuestros datos para tener tu plan y que el historial se guarde también en el PC.</p>
    <div class="card"><h3>Con código de dispositivo</h3><p class="small mut">Si alguien ya tiene la app conectada: Ajustes → <i>Añadir otro móvil</i> te da un código que empieza por FZ1.</p>
      <textarea id="code" rows="3" placeholder="FZ1.…" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>
      <button class="btn primary big" style="margin-top:10px" id="go-code">Conectar</button></div>
    <details class="card"><summary><b>Con repo y token de GitHub</b></summary>
      <p class="small mut">Repo privado de datos y un token <i>fine-grained</i> con permiso <b>Contents: read and write</b> solo para ese repo.</p>
      <input type="search" id="repo" placeholder="usuario/fuerza-data" autocapitalize="off" spellcheck="false" style="margin:6px 0">
      <input type="search" id="tok" placeholder="github_pat_…" autocapitalize="off" autocomplete="off" spellcheck="false">
      <button class="btn primary big" style="margin-top:10px" id="go-tok">Conectar</button></details>
    <button class="btn ghost big" id="local" style="margin-top:6px">Usar sin sincronizar</button>
    <p class="tiny mut" style="margin-top:10px">El token se guarda solo en este dispositivo y solo se envía a api.github.com.</p>`;
  const connect = async (cfg) => {
    if (!cfg || !cfg.repo || !cfg.token) return toast('Falta el repo o el token');
    const prev = S.cfg; S.cfg = {repo: cfg.repo.trim(), token: cfg.token.trim(), user: cfg.user || null};
    const m = S.cfg.repo.match(/^(https?:\/\/[^/]+)\/(.+)$/); if (m) { S.cfg.api = m[1]; S.cfg.repo = m[2]; }  // test server: http://host:port/owner/repo
    try {
      setSync('busy'); toast('Conectando…');
      const {data} = await GH.getJSON('users.json');
      if (!data || !data.users || !data.users.length) throw Object.assign(new Error('users.json vacío'), {status: 0});
      S.remote = Object.assign(S.remote || {}, {users: data}); await DB.set('remote', S.remote);
      if (!S.cfg.user || !data.users.some(u => u.id === S.cfg.user)) S.cfg.user = data.users[0].id;
      await DB.set('cfg', S.cfg); derive();
      if (cfg.user && data.users.some(u => u.id === cfg.user)) { S.ui.setup = null; go('#/hoy'); sync(); }
      else { S.ui.setup = 'who'; views.inicio(); }
    } catch (e) {
      S.cfg = prev; setSync('error');
      toast(e.status === 401 ? 'Token no válido' : e.status === 404 ? 'No encuentro ese repo (¿token sin acceso?)' : 'No se pudo conectar');
    }
  };
  $('#go-code').onclick = () => { const c = readCode($('#code').value); if (!c) return toast('Ese código no parece válido'); connect(c); };
  $('#go-tok').onclick = () => connect({repo: $('#repo').value, token: $('#tok').value});
  $('#local').onclick = async () => { S.cfg = {local: true, user: 'yo'}; await DB.set('cfg', S.cfg); derive(); go('#/hoy'); };
};

/* ------------------------------------------------------------------ week planner */
function routineOptions(sel) {
  return S.routineList.map(r => `<option value="${esc(r.id)}" ${r.id === sel ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
}
views.semana = () => {
  const t = today(), mon0 = monday(t), goal = S.plan.goalPerWeek || 2, wk = S.plan.weekly || {};
  let html = `<h1>Semana</h1><p class="mut small">Plan de ${esc(S.me.name)}. Toca un día para cambiar la sesión.</p>`;
  for (let w = 0; w < 4; w++) {
    const mon = addDays(mon0, 7 * w);
    const planned = [...Array(7)].filter((_, i) => plannedFor(addDays(mon, i))).length;
    html += `<h2>${w === 0 ? 'Esta semana' : w === 1 ? 'La próxima' : 'Semana del ' + esc(short(mon))} <span class="chip ${weekCount(mon) >= goal ? 'acc' : ''}">${weekCount(mon)}/${goal} hechas · ${planned} planificadas</span></h2><div class="card"><ul class="list">`;
    for (let i = 0; i < 7; i++) {
      const d = addDays(mon, i), p = plannedFor(d), r = p && S.routines[p.routine], dn = logsOn(d);
      const own = d in (S.plan.dates || {});
      html += `<li data-day="${d}" style="cursor:pointer;${d < t ? 'opacity:.6' : ''}"><div style="width:62px" class="${d === t ? '' : 'mut'} small"><b>${esc(DAYS[parseD(d).getDay()])} ${parseD(d).getDate()}</b></div>
        <div class="grow">${dn.length ? dn.map(l => `<span class="chip acc">✓ ${esc(l.name)}</span>`).join('') : ''}${actsOn(d).map(a => `<span class="chip">${sportOf(a)[0]} ${esc(a.km ? km1(a.km) + ' km' : hmin(a.durationMin))}</span>`).join('')}${r && !dn.some(l => l.routineId === r.id) ? `<b>${esc(r.name)}</b>` : !dn.length && !actsOn(d).length ? '<span class="mut">—</span>' : ''}
        ${p && p.note ? `<div class="tiny mut">📝 ${esc(p.note)}</div>` : ''}${own ? '' : r ? '<div class="tiny mut">de la plantilla semanal</div>' : ''}</div><span class="mut">›</span></li>`;
    }
    html += `</ul></div>`;
  }
  html += `<h2>Plantilla semanal</h2><p class="small mut">Lo que toca cada semana si un día no tiene nada asignado.</p><div class="card"><ul class="list">
    ${[1, 2, 3, 4, 5, 6, 0].map(wd => `<li><div style="width:70px"><b>${DAYS_L[wd]}</b></div><select data-wd="${wd}" class="grow sel"><option value="">—</option>${routineOptions(wk[String(wd)])}</select></li>`).join('')}</ul></div>
    <p><a class="btn" href="#/rutinas">Rutinas: ver, crear y editar ›</a></p>`;
  app().innerHTML = html;
  app().onchange = async ev => { const s = ev.target.closest('[data-wd]'); if (!s) return;
    await change({t: 'plan', user: S.user, kind: 'weekly', wd: s.dataset.wd, value: s.value || null}); toast('Plantilla guardada'); };
  app().onclick = ev => { const li = ev.target.closest('[data-day]'); if (li) daySheet(li.dataset.day); };
};
function daySheet(d) {
  const p = plannedFor(d), own = d in (S.plan.dates || {}), wkR = (S.plan.weekly || {})[String(parseD(d).getDay())];
  openSheet(`<div class="row between"><h2 style="margin:0">${esc(nice(d))}</h2><button class="btn small ghost" data-close>Cerrar</button></div>
    <p class="small mut">${wkR ? `Plantilla: ${esc((S.routines[wkR] || {}).name || wkR)}` : 'La plantilla no tiene nada este día.'}</p>
    <label class="small mut">Sesión</label><select id="d-r" class="sel" style="width:100%"><option value="__tpl" ${!own ? 'selected' : ''}>Según la plantilla</option><option value="" ${own && !p ? 'selected' : ''}>Descanso (nada)</option>${routineOptions(own && p ? p.routine : '')}</select>
    <label class="small mut" style="display:block;margin-top:10px">Nota (opcional)</label><textarea id="d-n" rows="2" placeholder="p. ej. Rodilla: si pasa de 3/10, cambia">${esc(own && p ? p.note || '' : '')}</textarea>
    <button class="btn primary big" style="margin-top:12px" id="d-save">Guardar</button>
    ${p && S.routines[p.routine] && d >= today() ? `<a class="btn ghost big" style="margin-top:8px" href="#/rutina/${esc(p.routine)}" data-close>Ver la rutina</a>` : ''}`);
  $('#d-save').onclick = async () => {
    const v = $('#d-r').value, note = $('#d-n').value.trim();
    const value = v === '__tpl' ? undefined : v === '' ? null : note ? {routine: v, note} : {routine: v};
    closeSheet(); await change({t: 'plan', user: S.user, kind: 'date', date: d, value}); toast('Guardado'); views.semana();
  };
}

/* ------------------------------------------------------------------ routines: list + editor */
views.rutinas = () => {
  const mine = r => r._src === 'data';
  app().innerHTML = `<a href="#/semana" class="small">‹ Semana</a><h1>Rutinas</h1>
    <p class="small mut">Las de la <b>biblioteca</b> vienen con la app; para cambiarlas, duplícalas. Las <b>vuestras</b> se sincronizan${synced() ? '' : ' (al conectar la app)'}.</p>
    <button class="btn primary" data-new>＋ Nueva rutina</button>
    <div class="card"><ul class="list">${S.routineList.slice().sort((a, b) => mine(b) - mine(a)).map(r => `<li><div class="grow"><b>${esc(r.name)}</b><div class="mut small">~${estMinutes(r)} min · ${mine(r) ? (r.for && r.for.length ? 'solo ' + r.for.map(u => (S.users.find(x => x.id === u) || {name: u}).name).join(', ') : 'compartida') : 'biblioteca'}</div></div>
      <a class="btn small ghost" href="#/rutina/${esc(r.id)}">Ver</a>${mine(r) ? `<a class="btn small" href="#/editar/${esc(r.id)}">Editar</a>` : `<button class="btn small" data-dup="${esc(r.id)}">Duplicar</button>`}</li>`).join('')}</ul></div>`;
  app().onclick = ev => {
    if (ev.target.closest('[data-new]')) { S.ui.draft = {id: '', name: '', goal: '', kit: '', for: [S.user], blocks: [{title: 'Fuerza', items: []}]}; go('#/editar/nueva'); }
    const d = ev.target.closest('[data-dup]');
    if (d) { const r = JSON.parse(JSON.stringify(S.routines[d.dataset.dup])); delete r._src; delete r._ovr; delete r.overrides; r.id = ''; r.name = r.name + ' (copia)'; r.for = [S.user]; S.ui.draft = r; go('#/editar/nueva'); }
  };
};
const slug = s => (s || 'rutina').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
function parseReps(v) { const m = String(v).match(/^\s*(\d+)\s*[-–]\s*(\d+)\s*$/); if (m) return [+m[1], +m[2]]; const n = parseInt(v, 10); return isNaN(n) ? undefined : n; }
views.editar = (id) => {
  if (!S.ui.draft || (id !== 'nueva' && S.ui.draft.id !== id)) {
    const r = S.routines[id]; if (!r || r._src !== 'data') return go('#/rutinas');
    S.ui.draft = JSON.parse(JSON.stringify(r)); delete S.ui.draft._src;
  }
  const D = S.ui.draft;
  const num = (bi, ii, k, v, w = 52, ph = '') => `<input data-f="${bi}.${ii}.${k}" value="${v ?? ''}" placeholder="${ph}" inputmode="${k === 'tempo' || k === 'reps' ? 'text' : 'numeric'}" style="width:${w}px;padding:6px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:inherit">`;
  app().innerHTML = `<a href="#/rutinas" class="small">‹ Rutinas</a><h1>${id === 'nueva' ? 'Nueva rutina' : 'Editar rutina'}</h1>
    <div class="card">
      <label class="small mut">Nombre</label><input type="search" data-r="name" value="${esc(D.name)}" placeholder="p. ej. Fuerza C · Subidas">
      <label class="small mut" style="display:block;margin-top:8px">Para qué (una línea)</label><input type="search" data-r="goal" value="${esc(D.goal || '')}">
      <label class="small mut" style="display:block;margin-top:8px">Material del día</label><input type="search" data-r="kit" value="${esc(D.kit || '')}" placeholder="Mancuernas a 12 kg · KB 16">
      <div class="small mut" style="margin-top:8px">Visible para: ${S.users.map(u => `<label style="margin-right:12px"><input type="checkbox" data-for="${esc(u.id)}" ${(!D.for || !D.for.length || D.for.includes(u.id)) ? 'checked' : ''}> ${esc(u.name)}</label>`).join('')}</div>
    </div>
    ${D.blocks.map((b, bi) => `<div class="card"><div class="row"><input type="search" data-b="${bi}.title" value="${esc(b.title || '')}" class="grow" placeholder="Bloque">
        <label class="small"><input type="checkbox" data-b="${bi}.circuit" ${b.circuit ? 'checked' : ''}> circuito</label>${b.circuit ? num(bi, 'x', 'rounds', b.rounds || 3, 44) + '<span class="small mut">rondas</span>' : ''}
        <button class="btn small ghost" data-delb="${bi}" aria-label="Borrar bloque">✕</button></div>
      <ul class="list">${b.items.map((it, ii) => { const e = S.ex[it.ex] || {name: it.ex, measure: 'reps'}; const t = e.measure === 'time';
        return `<li style="flex-wrap:wrap"><div class="row grow" style="min-width:100%"><b class="grow">${esc(e.name)}</b>
            <button class="btn small ghost" data-mv="${bi}.${ii}.-1" aria-label="Subir">↑</button><button class="btn small ghost" data-mv="${bi}.${ii}.1" aria-label="Bajar">↓</button><button class="btn small ghost" data-del="${bi}.${ii}" aria-label="Quitar">✕</button></div>
          <div class="row wrap small mut" style="gap:6px">${b.circuit ? '' : num(bi, ii, 'sets', it.sets || 3, 40) + 'series'}
            ${t ? num(bi, ii, 'time', it.time || 30, 48) + 's' : num(bi, ii, 'reps', Array.isArray(it.reps) ? it.reps.join('-') : it.reps || 10, 56, '8-12') + 'reps'}
            ${e.load ? num(bi, ii, 'kg', it.kg ?? '', 44) + 'kg' : ''} ${num(bi, ii, 'rest', it.rest ?? 60, 44)}s desc. ${t ? '' : num(bi, ii, 'tempo', it.tempo || '', 56, '3-1-1') + 'tempo'}</div>
          <input type="search" data-f="${bi}.${ii}.note" value="${esc(it.note || '')}" placeholder="Nota (opcional)" style="margin-top:4px;padding:6px"></li>`; }).join('')}</ul>
      <button class="btn small" data-add="${bi}">＋ Ejercicio</button></div>`).join('')}
    <button class="btn ghost" data-addb>＋ Bloque</button>
    <div class="row" style="margin-top:16px"><button class="btn primary grow big" id="r-save">Guardar</button></div>
    ${id !== 'nueva' ? '<button class="btn ghost" id="r-del" style="color:var(--clay);margin-top:8px">Borrar rutina</button>' : ''}`;
  app().oninput = app().onchange = ev => {
    const el = ev.target;
    if (el.dataset.r) D[el.dataset.r] = el.value;
    if (el.dataset.for) { const all = S.users.map(u => u.id); let f = D.for && D.for.length ? D.for.slice() : all.slice();
      f = el.checked ? [...new Set([...f, el.dataset.for])] : f.filter(x => x !== el.dataset.for); D.for = f.length === all.length ? undefined : f; }
    if (el.dataset.b) { const [bi, k] = el.dataset.b.split('.'); if (k === 'circuit') { D.blocks[bi].circuit = el.checked || undefined; if (el.checked) D.blocks[bi].rounds = D.blocks[bi].rounds || 3; if (ev.type === 'change') views.editar(id); } else D.blocks[bi][k] = el.value; }
    if (el.dataset.f) { const [bi, ii, k] = el.dataset.f.split('.'); const v = el.value;
      if (ii === 'x') { D.blocks[bi].rounds = parseInt(v, 10) || 3; return; }
      const it = D.blocks[bi].items[ii];
      if (k === 'reps') it.reps = parseReps(v); else if (k === 'tempo' || k === 'note') it[k] = v.trim() || undefined;
      else if (k === 'kg') it.kg = v === '' ? undefined : parseFloat(v.replace(',', '.')); else it[k] = parseInt(v, 10) || undefined; }
  };
  app().onclick = ev => {
    const q = s => ev.target.closest(s);
    if (q('[data-addb]')) { D.blocks.push({title: 'Bloque', items: []}); return views.editar(id); }
    const db = q('[data-delb]'); if (db) { if (D.blocks[db.dataset.delb].items.length && !confirm('¿Borrar el bloque y sus ejercicios?')) return; D.blocks.splice(+db.dataset.delb, 1); return views.editar(id); }
    const mv = q('[data-mv]'); if (mv) { const [bi, ii, d] = mv.dataset.mv.split('.').map(Number); const L = D.blocks[bi].items; const j = ii + d; if (j < 0 || j >= L.length) return; [L[ii], L[j]] = [L[j], L[ii]]; return views.editar(id); }
    const dl = q('[data-del]'); if (dl) { const [bi, ii] = dl.dataset.del.split('.').map(Number); D.blocks[bi].items.splice(ii, 1); return views.editar(id); }
    const ad = q('[data-add]'); if (ad) return pickExercise(e => { const it = {ex: e.id, sets: 3, rest: 60}; if (e.measure === 'time') it.time = 30; else it.reps = [8, 12]; D.blocks[+ad.dataset.add].items.push(it); views.editar(id); });
  };
  $('#r-save').onclick = async () => {
    if (!D.name.trim()) return toast('Ponle un nombre');
    if (!D.blocks.some(b => b.items.length)) return toast('Añade al menos un ejercicio');
    D.blocks = D.blocks.filter(b => b.items.length);
    if (!D.id) { D.id = slug(D.name); if (S.allRoutines[D.id]) D.id += '-' + Date.now().toString(36).slice(-4); }
    D.short = D.short || D.name.replace(/^Fuerza\s*/i, '').slice(0, 3);
    const r = JSON.parse(JSON.stringify(D)); S.ui.draft = null;
    if (r._ovr) { r.overrides = r.id; r.id = r._ovr; r.for = [S.user]; delete r._ovr; }
    await change({t: 'routine', id: r.id, routine: r}); toast('Rutina guardada'); go('#/rutinas');
  };
  const del = $('#r-del'); if (del) del.onclick = async () => { if (!confirm(D._ovr ? '¿Borrar tus ajustes y volver a la original?' : '¿Borrar esta rutina? Los días del plan que la usen quedarán vacíos.')) return; const rid = D._ovr || D.id; S.ui.draft = null; await change({t: 'routine', id: rid, routine: null}); go('#/rutinas'); };
};
function pickExercise(cb) {
  const list = q => S.exList.filter(e => !q || (e.name + ' ' + (ZONES[e.zone] || '')).toLowerCase().includes(q.toLowerCase()));
  const draw = q => `<ul class="list" id="pk-l">${list(q).map(e => `<li data-pick="${esc(e.id)}" style="cursor:pointer"><div class="thumb" style="${isSvg(e) ? 'background:#3E5C76' : ''}">${imgHTML(e)}</div><div class="grow"><b>${esc(e.name)}</b><div class="tiny mut">${esc(ZONES[e.zone] || '')} · ${e.measure === 'time' ? 'tiempo' : 'reps'}</div></div></li>`).join('')}</ul>`;
  openSheet(`<div class="row between"><h2 style="margin:0">Añadir ejercicio</h2><button class="btn small ghost" data-close>Cerrar</button></div><input type="search" id="pk-q" placeholder="Buscar" style="margin:10px 0">${draw('')}`);
  $('#pk-q').oninput = e => { $('#pk-l').outerHTML = draw(e.target.value); };
  $('#sheet').onclick = e => { const p = e.target.closest('[data-pick]'); if (p) { closeSheet(); cb(S.ex[p.dataset.pick]); } else if (e.target.id === 'sheet' || e.target.closest('[data-close]')) closeSheet(); };
}

/* ------------------------------------------------------------------ settings */
views.ajustes = () => {
  const s = S.settings;
  const tog = (k, lab, val) => `<li><label class="row grow" style="cursor:pointer"><span class="grow">${lab}</span><input type="checkbox" data-set="${k}" ${val ? 'checked' : ''} style="width:22px;height:22px;accent-color:var(--acc)"></label></li>`;
  const pending = S.ui.pending ?? '…';
  app().innerHTML = `<h1>Ajustes</h1>
    <div class="card"><div class="row between"><div><div class="mut small">Usuario</div><b style="font-size:1.2rem">${esc(S.me.name)}</b></div>${S.users.length > 1 ? '<button class="btn small" id="who">Cambiar</button>' : ''}</div></div>
    ${S.me.foodOnly ? '' : `<div class="card"><ul class="list">${tog('sound', 'Pitidos en descansos y sostenes', s.sound)}${tog('voice', 'Voz en el temporizador (Tabata, EMOM…)', s.voice !== false)}${navigator.vibrate ? tog('vibrate', 'Vibración', s.vibrate) : ''}${tog('knee_' + S.user, `Preguntar por la ${painArea()} al terminar`, kneeOn())}</ul></div>`}
    <h2>Sincronización</h2><div class="card">${synced()
      ? `<p class="small">Repo <b>${esc(S.cfg.repo)}</b> · <span id="syncline">${syncLine()}</span></p><p class="small mut">Cambios pendientes de subir: <span id="pend">${pending}</span></p>
         <div class="row wrap" style="margin-top:8px"><button class="btn" id="sync-now">⟳ Sincronizar ahora</button><button class="btn ghost" id="invite">📱 Añadir otro móvil</button></div>
         <button class="btn ghost small" id="disc" style="margin-top:10px">Desconectar este dispositivo</button>`
      : `<p class="small mut">${S.cfg && S.cfg.local ? 'Usando la app sin sincronizar: el historial solo está en este dispositivo.' : ''}</p><a class="btn primary" href="#/inicio" id="connect">Conectar con el repo de datos</a>`}</div>
    ${synced() && (S.acts || []).length ? `<h2>Garmin</h2><div class="card"><p class="small">${(S.acts || []).length} actividades del reloj · última: ${esc(short(S.acts[S.acts.length - 1].date))}.${S.kpis ? ` Datos del reloj: ${esc(short(S.kpis.updated.slice(0, 10)))}, ${esc(S.kpis.updated.slice(11, 16))}.` : ''}</p>
      <p class="small mut">${garminDenied((S.gAuto || {}).status) ? '⚠ El token de este móvil no puede lanzar la sincronización: en GitHub, dale el permiso Actions (lectura y escritura) para el repo de datos.' : 'Se sincronizan solas al abrir la app si han pasado más de 2 horas.'}</p><button class="btn" id="garmin-now" style="margin-top:8px">⌚ Sincronizar Garmin ahora</button></div>` : ''}
    <h2>Copia de seguridad</h2><div class="card"><p class="small mut">${S.logs.length} sesiones de ${esc(S.me.name)} en este dispositivo.</p>
      <div class="row wrap" style="margin-top:8px"><button class="btn" id="exp">⬇ Exportar</button><label class="btn ghost">⬆ Importar<input type="file" id="imp" accept="application/json,.json" hidden></label></div></div>
    ${S.me.foodOnly ? '' : '<p><a class="btn" href="#/rutinas">Rutinas ›</a></p>'}
    <h2>Instalar en el móvil</h2><div class="card small"><p><b>Android (Chrome):</b> menú ⋮ → <i>Añadir a pantalla de inicio</i>.</p><p><b>iPhone (Safari):</b> botón Compartir → <i>Añadir a pantalla de inicio</i>. Ábrela siempre desde el icono.</p></div>
    <h2>Créditos</h2><div class="card small"><p>Exercise data by <a href="https://repdb.co" target="_blank" rel="noopener">RepDB (repdb.co)</a>: textos en español e ilustraciones.</p>
      <p>Ilustraciones adicionales: <a href="https://github.com/bryllim/workout-guide" target="_blank" rel="noopener">Workout Guide</a> de Bryl Lim, basadas en Everkinetic, bajo <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>.</p>
      <p class="mut">Salve v${VERSION} · <i>Sana Anima, Longa Vita Est</i></p></div>`;
  DB.get('outbox').then(o => { S.ui.pending = (o || []).length; const p = $('#pend'); if (p) p.textContent = S.ui.pending; });
  app().onchange = async ev => {
    const c = ev.target.closest('[data-set]');
    if (c) { S.settings[c.dataset.set] = c.checked; await DB.set('settings', S.settings); }
    if (ev.target.id === 'imp' && ev.target.files[0]) {
      try {
        const d = JSON.parse(await ev.target.files[0].text()); let n = 0;
        for (const l of d.logs || []) { if (l && l.id && Array.isArray(l.sets)) { l.user = l.user || S.user; delete l._sha; await DB.putLog(l); if (synced()) await enqueue({t: 'log', id: l.id}); n++; } }
        S.allLogs = await DB.allLogs(); derive(); toast(`${n} sesiones importadas`); sync(); views.ajustes();
      } catch (e) { toast('No se pudo leer ese archivo'); }
    }
  };
  const on = (id, f) => { const el = $('#' + id); if (el) el.onclick = f; };
  on('who', () => openSheet(`<h2 style="margin-top:0">¿Quién eres?</h2>${S.users.map(u => `<button class="btn big ${u.id === S.user ? 'primary' : ''}" style="margin-bottom:8px" data-who="${esc(u.id)}">${esc(u.name)}</button>`).join('')}`));
  on('sync-now', () => sync().then(() => views.ajustes()));
  on('garmin-now', garminNow);
  on('invite', () => openSheet(`<h2 style="margin-top:0">Añadir otro móvil</h2><p class="small">Elige para quién es. Copia el código y envíaselo por un canal privado. En el otro móvil: abre la app → <i>Con código de dispositivo</i>.</p>
      ${S.users.map(u => `<button class="btn big" style="margin-bottom:8px" data-code="${esc(u.id)}">Código para ${esc(u.name)}</button>`).join('')}
      <p class="tiny mut">El código lleva dentro el token: quien lo tenga puede leer y escribir vuestros datos de fuerza. Si se pierde un móvil, revoca el token en GitHub.</p>`));
  on('disc', async () => { if (!confirm('¿Desconectar? Lo que ya esté sincronizado sigue en GitHub; este dispositivo deja de sincronizar.')) return; S.cfg = null; await DB.del('cfg'); await DB.del('outbox'); go('#/inicio'); });
  on('exp', () => {
    const blob = new Blob([JSON.stringify({app: 'fuerza', version: VERSION, user: S.user, exportedAt: new Date().toISOString(), logs: S.logs.map(stripLog)}, null, 1)], {type: 'application/json'});
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `salve-${S.user}-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
};
document.addEventListener('click', async ev => {
  const w = ev.target.closest('#sheet [data-who]');
  if (w) { S.cfg = Object.assign(S.cfg || {}, {user: w.dataset.who}); await DB.set('cfg', S.cfg); derive(); closeSheet(); toast(`Hola, ${S.me.name}`); go('#/hoy'); sync(); }
  const c = ev.target.closest('#sheet [data-code]');
  if (c) { const code = makeCode(c.dataset.code); try { await navigator.clipboard.writeText(code); toast('Código copiado'); } catch (e) { prompt('Copia este código:', code); } }
});

/* ------------------------------------------------------------------ router */
function go(h) { if (location.hash === h) render(); else location.hash = h; }
function render() {
  stopTicker(); closeSheet();
  let [, name = 'hoy', arg] = (location.hash || '#/hoy').split('/');
  if (!S.cfg && name !== 'inicio') { location.hash = '#/inicio'; return; }
  if (!['sesion', 'fin', 'inicio', 'timer', 'video'].includes(name)) document.body.classList.remove('in-session');
  if (name !== 'video' && name !== 'timer' && 'speechSynthesis' in window) try { speechSynthesis.cancel(); } catch (e) {}
  const tab = {hoy: 'hoy', rutina: 'hoy', semana: 'semana', rutinas: 'semana', editar: 'semana', historial: 'historial', log: 'historial', act: 'historial', forma: 'hoy', ex: 'historial', catalogo: 'catalogo', cat: 'catalogo', ajustes: 'ajustes', comida: 'comida', plato: 'comida'}[name];
  const ft = $('#tab-comida'); if (ft) ft.hidden = !(S.me && S.me.food);
  // "foodOnly": true (users.json) = someone who only tracks food: Comida and Ajustes, nothing about training
  const fo = !!(S.me && S.me.food && S.me.foodOnly);
  document.querySelectorAll('#tabs a').forEach(a => { if (a.dataset.tab !== 'comida') a.hidden = fo && a.dataset.tab !== 'ajustes'; });
  if (fo && !['comida', 'plato', 'ajustes', 'inicio'].includes(name)) { location.hash = '#/comida'; return; }
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  app().onclick = null; app().onchange = null; app().oninput = null; $('#sheet').onclick = null;
  (views[name] || views.hoy)(arg && decodeURIComponent(arg));
  if (name !== 'sesion') window.scrollTo(0, 0);
}
/** Re-render after a background sync, but never under the user's fingers (session, forms). */
function softRender() {
  const name = (location.hash || '#/hoy').split('/')[1] || 'hoy';
  if (['hoy', 'semana', 'historial', 'rutinas', 'comida', 'plato'].includes(name) && $('#sheet').hidden) render();
}
window.addEventListener('hashchange', render);

(async () => {
  try { await load(); } catch (e) { app().innerHTML = `<div class="card"><h3>No se pudieron cargar los datos</h3><p class="mut small">${esc(e.message)}</p><p>Abre la app con conexión una vez para que se guarde en el móvil.</p></div>`; return; }
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (synced()) sync();
})();
