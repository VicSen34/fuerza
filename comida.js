/* Salve · Comida: photograph a meal and get a rough estimate of calories, macros and micronutrients.
 * Only shown to users with "food": true in users.json.
 * Data (private repo): users/<id>/food/profile.json   targets per day type, supplements, quick items (written by Claude)
 *                      users/<id>/food/days.json      per-date overrides {"2026-12-13": {"type": "long", "off": [...], "on": ["psyllium"]}}
 *                      users/<id>/food/meals/<id>.json one meal: {id, date, time, slot, title, note, photo, status, est, by}
 *                      users/<id>/food/img/<id>.jpg    photo (≤1024 px), deleted after 60 days
 * Estimates come either from the Claude API right on the phone (own API key, kept on this device only) or later from
 * Claude in a chat session, which reads the meals with status "pending" and fills in "est".
 * Packaged food can be scanned instead (escaner.js): the label values come from Open Food Facts, with no AI cost, and the
 * meal is saved with "by": "barcode" and its "code".
 */
const FOOD = (() => {
  const KEEP_DAYS = 60;
  const SLOTS = [['desayuno', 'Desayuno'], ['media', 'Media mañana'], ['comida', 'Comida'], ['merienda', 'Merienda'], ['cena', 'Cena'], ['snack', 'Snack'], ['otro', 'Otro']];
  const SLOT = Object.fromEntries(SLOTS);
  const MACROS = [['protein', 'Proteína', 'g'], ['carbs', 'Hidratos', 'g'], ['fat', 'Grasa', 'g'], ['satFat', 'Grasa saturada', 'g', 'satFatMax'], ['fiber', 'Fibra', 'g']];
  // The person picks a family; the app always uses its newest model (latestModels). `known` = newest first, used when the
  // list of models can't be read or the newest one refuses the request. `price` = USD per million tokens [in, out].
  const FAMILIES = {
    sonnet: {label: 'equilibrado (~1,5 cént./foto)', known: ['claude-sonnet-5-6', 'claude-sonnet-5-5'], price: [2, 10]},
    opus: {label: 'el más fino (~3 cént./foto)', known: ['claude-opus-5-6', 'claude-opus-5-5'], price: [4, 20]},
    haiku: {label: 'muy barato (~0,1 cént./foto)', known: ['claude-haiku-5-5'], price: [0.1, 0.5]},
  };
  const PRICE = {'claude-opus-5': [5, 25], 'claude-opus-4-8': [5, 25]};      // models that don't cost the same as their family
  const familyOf = id => Object.keys(FAMILIES).find(f => String(id).includes(f)) || 'sonnet';
  const priceOf = id => PRICE[id] || FAMILIES[familyOf(id)].price;
  /** 'claude-sonnet-5-6' (or with a -YYYYMMDD date) -> 5.06, to compare versions; 0 if it isn't a plain model id. */
  const versionOf = id => { const m = /^claude-(?:sonnet|opus|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id); return m ? +m[1] + (+m[2] || 0) / 100 : 0; };
  const DEFAULT_TYPES = {rest: {label: 'Descanso', icon: '💪', kcal: 2400, protein: 160, carbs: 270, fat: 70, satFatMax: 20, fiber: 30}};

  let C = null, CU = null;                      // cache of the current user's food data (kv "food_<user>")
  const urls = {};                              // object URLs of photos fetched from the repo
  const enabled = () => !!(S.me && S.me.food);
  const pre = u => `users/${u}/food/`;
  const mealPath = (u, id) => `${pre(u)}meals/${id}.json`;
  const imgPath = (u, id) => `${pre(u)}img/${id}.jpg`;
  const strip = m => { const o = Object.assign({}, m); delete o._sha; return o; };
  const r1 = v => Math.round((v || 0) * 10) / 10;
  const r0 = v => Math.round(v || 0);
  const modelName = id => 'Claude ' + id.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1').replace(/^\w/, c => c.toUpperCase());

  async function cache(u = S.user) {
    if (C && CU === u) return C;
    C = Object.assign({meals: {}, profile: null, days: {}, shas: {}, imgs: []}, await DB.get('food_' + u) || {}); CU = u;
    Object.values(C.meals).forEach(m => { if (m.status === 'busy') m.status = 'pending'; });   // app closed mid-estimate
    return C;
  }
  const save = () => DB.set('food_' + CU, C);
  const cfg = async () => {
    const c = Object.assign({auto: true, usd: 0, n: 0}, await DB.get('foodcfg') || {});
    if (!c.family) c.family = familyOf(c.model);                 // up to v1.0.4 the exact model was saved
    delete c.model; return c;
  };
  const newest = c => (c.latest || {})[c.family] || FAMILIES[c.family].known[0];
  const apiHeaders = key => ({'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true'});
  /** Newest model of each family according to the API (GET /v1/models), asked at most every 12 h. Fills c.latest. */
  async function latestModels(c) {
    if (!c.key || (c.latest && c.latestKey === c.key.slice(-6) && Date.now() - c.latestAt < 12 * 3600000)) return;
    try {
      const r = await fetch('https://api.anthropic.com/v1/models?limit=1000', {headers: apiHeaders(c.key), signal: AbortSignal.timeout(5000)});
      if (!r.ok) return;
      const latest = {}, no = x => x && x.supported === false;
      for (const {id, capabilities: k} of (await r.json()).data || []) {
        if (!versionOf(id) || k && (no(k.image_input) || no(k.structured_outputs) || no(k.effort))) continue;
        const f = familyOf(id);
        if (versionOf(id) >= versionOf(FAMILIES[f].known[0]) && versionOf(id) > versionOf(latest[f] || '')) latest[f] = id;
      }
      Object.assign(c, {latest, latestAt: Date.now(), latestKey: c.key.slice(-6)});
      await DB.set('foodcfg', Object.assign(await cfg(), {latest, latestAt: c.latestAt, latestKey: c.latestKey}));
    } catch (e) {}                                               // no answer: the known models are used
  }
  // Daily spend cap: profile.json "aiDailyMax" (USD, set in the repo, not editable in the app). Counted per phone.
  const dailyMax = () => +profile().aiDailyMax || 0;
  const spentToday = c => (c.day && c.day.date === today()) ? c.day.usd : 0;
  const callCost = model => { const p = priceOf(model); return (3000 * p[0] + 1200 * p[1]) / 1e6; };   // typical photo estimate
  const profile = () => (C && C.profile) || {dayTypes: DEFAULT_TYPES, weekly: {}, supplements: [], quick: [], micros: {}};

  /* ---------------------------------------------------------------- day maths */
  function dayType(date) {
    const P = profile(), o = C.days[date] || {};
    const k = o.type || (P.weekly || {})[parseD(date).getDay()] || 'rest';
    return Object.assign({key: k}, (P.dayTypes || DEFAULT_TYPES)[k] || Object.values(P.dayTypes || DEFAULT_TYPES)[0]);
  }
  // the watch saw a long run / mountain / ski day but the day type is lighter: suggest the "long" targets
  function longHint(date, T) {
    const P = profile();
    if (T.key === 'long' || !(P.dayTypes || DEFAULT_TYPES).long || (C.days[date] || {}).type || typeof actsOn !== 'function') return '';
    const big = actsOn(date).some(a => (['run', 'trail'].includes(a.sport) && a.durationMin >= 90) || (['ski', 'hike', 'bike'].includes(a.sport) && a.durationMin >= 120));
    return big ? `<p class="small" style="margin:4px 0"><a href="#" data-f="type">⌚ Hoy el reloj ve un día largo: ¿cambiar a ${esc((P.dayTypes || DEFAULT_TYPES).long.label)}?</a></p>` : '';
  }
  const mealsOn = date => Object.values(C.meals).filter(m => m.date === date).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  // daily supplements count unless unticked ("off"); "optional": true ones (e.g. psyllium) only when ticked ("on")
  const taken = (s, d) => s.optional ? (d.on || []).includes(s.id) : !(d.off || []).includes(s.id);
  const suppsOn = date => (profile().supplements || []).filter(s => taken(s, C.days[date] || {}));
  function totals(date, withSupps = true) {
    const t = {kcal: 0, protein: 0, carbs: 0, fat: 0, satFat: 0, fiber: 0, sugar: 0, micros: {}, pending: 0, n: 0};
    const add = (e, f = 1) => {
      ['kcal', 'protein', 'carbs', 'fat', 'satFat', 'fiber', 'sugar'].forEach(k => t[k] += (e[k] || 0) * f);
      Object.entries(e.micros || {}).forEach(([k, v]) => t.micros[k] = (t.micros[k] || 0) + (v || 0) * f);
    };
    for (const m of mealsOn(date)) { if (m.est) { add(m.est); t.n++; } else t.pending++; }
    if (withSupps) for (const s of suppsOn(date)) add(Object.assign({micros: Object.fromEntries(Object.entries(s.n || {}).filter(([k]) => k.includes('_')))}, s.n || {}));
    return t;
  }
  function hints(date, t, T) {
    const out = [], now = new Date(), isToday = date === today(), hour = isToday ? now.getHours() : 24;
    if (!t.n) return out;
    const pLeft = T.protein - t.protein;
    if (pLeft > 25 && hour >= 13) out.push(`Te faltan <b>${r0(pLeft)} g de proteína</b>: ${pLeft > 50 ? 'skyr 200 g + una lata de atún, o pescado/pollo en la cena' : 'un skyr o un cacito de whey'}.`);
    if (t.satFat > T.satFatMax) out.push(`Grasa saturada <b>${r0(t.satFat)} g</b> (máx. ${T.satFatMax}): ojo con queso, embutido, mantequilla y bollería por el colesterol.`);
    if (t.kcal > T.kcal * 1.1) out.push(`Vas <b>${r0(t.kcal - T.kcal)} kcal</b> por encima del objetivo de hoy.`);
    if (!isToday && t.kcal < T.kcal * 0.75 && !t.pending) out.push(`Te quedaste corto (<b>${r0(t.kcal)}</b> de ${T.kcal} kcal). En un día así se pierde músculo y recuperación.`);
    if (isToday && hour >= 20 && T.kcal - t.kcal > 600 && !t.pending) out.push(`Aún te quedan ~${r0(T.kcal - t.kcal)} kcal: cena completa, sin miedo.`);
    if (t.fiber < T.fiber * 0.6 && hour >= 20) out.push('Poca fibra hoy: legumbre, avena, fruta o el psyllium.');
    return out;
  }

  /* ---------------------------------------------------------------- photos */
  async function shrink(file, max = 1024, q = 0.72) {
    let src, w, h;
    try { src = await createImageBitmap(file, {imageOrientation: 'from-image'}); w = src.width; h = src.height; }
    catch (e) {
      src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
      w = src.naturalWidth; h = src.naturalHeight;
    }
    const k = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  }
  async function photoB64(m) {
    const loc = await DB.get('fimg_' + m.id); if (loc) return loc;
    if (!synced() || !C.imgs.includes(m.id)) return null;
    const r = await GH.api(`contents/${GH.enc(imgPath(CU, m.id))}?ref=${S.cfg.branch || 'main'}`); if (!r.ok) return null;
    const j = await r.json(); return (j.content || '').replace(/\s/g, '') || null;
  }
  async function photoURL(m) {
    if (urls[m.id]) return urls[m.id];
    const loc = await DB.get('fimg_' + m.id); if (loc) return (urls[m.id] = 'data:image/jpeg;base64,' + loc);
    if (!synced() || !C.imgs.includes(m.id)) return null;
    const r = await GH.api(`contents/${GH.enc(imgPath(CU, m.id))}?ref=${S.cfg.branch || 'main'}`, {headers: {Accept: 'application/vnd.github.raw'}});
    if (!r.ok) return null;
    return (urls[m.id] = URL.createObjectURL(await r.blob()));
  }
  function hydratePhotos() {
    document.querySelectorAll('img[data-fimg]').forEach(async el => {
      const m = C.meals[el.dataset.fimg]; if (!m) return;
      const u = await photoURL(m);
      if (u) { el.src = u; el.classList.add('ok'); } else if (el.dataset.big) el.replaceWith(Object.assign(document.createElement('p'), {className: 'tiny mut', textContent: 'La foto ya no está (se borran a los 2 meses) o aún no se ha subido.'}));
    });
  }

  /* ---------------------------------------------------------------- Claude API (on the phone) */
  const SCHEMA = (() => {
    const num = {type: 'number'};
    const micros = {type: 'object', additionalProperties: false,
      properties: Object.fromEntries(['sodium_mg', 'potassium_mg', 'calcium_mg', 'iron_mg', 'magnesium_mg', 'zinc_mg', 'vitC_mg', 'vitD_ug', 'b12_ug', 'omega3_g'].map(k => [k, num]))};
    micros.required = Object.keys(micros.properties);
    const item = {type: 'object', additionalProperties: false, properties: {name: {type: 'string'}, grams: num, kcal: num, protein: num}, required: ['name', 'grams', 'kcal', 'protein']};
    const props = {title: {type: 'string'}, items: {type: 'array', items: item},
      kcal: num, protein: num, carbs: num, fat: num, satFat: num, fiber: num, sugar: num, micros,
      confidence: {type: 'string', enum: ['alta', 'media', 'baja']}, comment: {type: 'string'}};
    return {type: 'object', additionalProperties: false, properties: props, required: Object.keys(props)};
  })();
  function systemPrompt() {
    return `You estimate the nutrition of meals from a photo and/or a short description, for a nutrition diary app.
About the person: ${profile().aiContext || 'Adult who wants to eat better and lose a little weight without under-eating.'}
How to estimate:
- Estimate what he actually ate: the whole plate or drink shown, unless the note says otherwise (e.g. "media ración", "me dejé la mitad", "2 platos").
- Identify each component, estimate its grams from plate and cutlery size, and include hidden fats (cooking oil, sauces, dressings) and drinks.
- Values are for the whole portion: kcal, protein/carbs/fat/satFat/fiber/sugar in grams, and the micronutrients in the units of their names (mg, µg = ug, g).
- Rough is fine: he does not need precision, but avoid systematic under-estimation. When unsure, pick the most likely portion and lower the confidence.
- If the photo is a nutrition label, use its values for the amount in the note (without a note, one serving).
- If the image shows no food, drink or label, return zeros, an empty items list, confidence "baja" and say so in the comment.
Write "title" (max 6 words), item names and "comment" in Spanish (Spain), addressing him as "tú". The comment is 1-2 short sentences: one practical, encouraging tip linked to his goals (protein, saturated fat, carbs around training), no moralising.`;
  }
  async function analyze(m) {
    const c = await cfg();
    if (!c.key) throw new Error('Falta la API key (⚙ en Comida)');
    const max = dailyMax();
    if (max && spentToday(c) + callCost(newest(c)) > max)
      throw new Error(`Límite de ${max.toFixed(2)} $ al día alcanzado: queda pendiente para mañana`);
    const content = [];
    const b64 = m.photo ? await photoB64(m) : null;
    if (m.photo && !b64) throw new Error('No encuentro la foto');
    if (b64) content.push({type: 'image', source: {type: 'base64', media_type: 'image/jpeg', data: b64}});
    const T = dayType(m.date), t = totals(m.date, false);
    const so = m.est ? {kcal: t.kcal - m.est.kcal, protein: t.protein - m.est.protein} : t;
    content.push({type: 'text', text: [
      `Meal: ${SLOT[m.slot] || m.slot || ''} at ${m.time || '?'} on ${m.date} (${T.label} day: target ${T.kcal} kcal, ${T.protein} g protein; before this meal he had logged ${r0(so.kcal)} kcal and ${r0(so.protein)} g protein).`,
      m.note ? `His note: ${m.note}` : (b64 ? 'No note.' : ''),
      b64 ? 'Estimate the nutrition of this meal.' : 'There is no photo: estimate from the description.'].filter(Boolean).join('\n')});
    const body = {max_tokens: 16000, system: systemPrompt(),
      output_config: {effort: 'low', format: {type: 'json_schema', schema: SCHEMA}}, messages: [{role: 'user', content}]};
    await latestModels(c);
    let r, j, model;
    for (model of new Set([newest(c), ...FAMILIES[c.family].known])) {
      const headers = apiHeaders(c.key), req = Object.assign({model}, body);
      if (c.family !== 'haiku' && versionOf(model) >= 5.05) { req.fallbacks = 'default'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
      try { r = await fetch('https://api.anthropic.com/v1/messages', {method: 'POST', headers, body: JSON.stringify(req)}); }
      catch (e) { throw new Error('Sin conexión con la API'); }
      j = await r.json().catch(() => ({}));
      // this model can't be used (no access, data retention, other request rules): try the one before it
      if (![400, 403, 404].includes(r.status) || /credit|balance|billing/i.test((j.error && j.error.message) || '')) break;
    }
    if (!r.ok) {
      const msg = (j.error && j.error.message) || '';
      throw new Error(r.status === 401 ? 'API key no válida' : /credit|balance|billing/i.test(msg) ? 'Sin saldo en la cuenta de la API' :
        r.status === 429 || r.status === 529 ? 'La API está saturada: prueba en un rato' : `API ${r.status}${msg ? ': ' + msg.slice(0, 120) : ''}`);
    }
    const u = j.usage || {}, p = priceOf(j.model || model);
    const cost = ((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1) * p[0] / 1e6 + (u.output_tokens || 0) * p[1] / 1e6;
    c.usd = (c.usd || 0) + cost; c.day = {date: today(), usd: spentToday(c) + cost};
    c.n = (c.n || 0) + 1; await DB.set('foodcfg', c);
    if (j.stop_reason === 'refusal') throw new Error('Claude no ha querido analizar esta foto');
    if (j.stop_reason === 'max_tokens') throw new Error('Respuesta cortada: vuelve a intentarlo');
    if (j.stop_reason === 'schema_enforcement_failed') throw new Error('Respuesta incompleta: vuelve a intentarlo');
    const txt = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    let est; try { est = JSON.parse(txt); } catch (e) { throw new Error('Respuesta no válida de la API'); }
    return {est, model: j.model || model};
  }
  async function runAnalysis(m, quiet) {
    m.status = 'busy'; m.error = null; await save();
    try {
      const {est, model} = await analyze(m);
      m.title = m.titleSet ? m.title : est.title || m.title;
      m.est = est; m.status = 'done'; m.by = 'app:' + model; m.updated = new Date().toISOString();
      await save();
      if (!quiet) toast(`${r0(est.kcal)} kcal · ${r0(est.protein)} g proteína`);
    } catch (e) {
      m.status = 'pending'; m.error = e.message; await save();
      if (!quiet) toast(e.message);
    }
    await queueMeal(m);              // pending meals go to the repo too, so Claude can estimate them in the chat
    refresh();
  }
  async function analyzePending() {
    const list = Object.values(C.meals).filter(m => !m.est && m.status !== 'busy');
    for (const m of list) await runAnalysis(m, true);
    const left = Object.values(C.meals).filter(m => !m.est).length;
    toast(left ? `${list.length - left} estimadas, ${left} siguen pendientes` : 'Todo estimado');
  }

  /* ---------------------------------------------------------------- sync (hooks called from app.js) */
  async function queueMeal(m) { if (synced()) { await enqueue({t: 'meal', user: CU, id: m.id}); sync(); } }
  async function shaOf(path) {
    const r = await GH.api(`contents/${GH.enc(path)}?ref=${S.cfg.branch || 'main'}`, {method: 'GET'});
    if (r.status === 404) return null; await GH.check(r); return (await r.json()).sha;
  }
  async function putB64(path, b64, sha, message) {
    const body = {message, content: b64, branch: S.cfg.branch || 'main'}; if (sha) body.sha = sha;
    await GH.check(await GH.api(`contents/${GH.enc(path)}`, {method: 'PUT', body: JSON.stringify(body)}));
  }
  async function flushOp(op) {
    const u = op.user || S.cfg.user; const c = await cache(u);
    if (op.t === 'fimg') {
      const b64 = await DB.get('fimg_' + op.id); if (!b64) return;
      const path = imgPath(u, op.id);
      try { await putB64(path, b64, null, `app(${u}): foto ${op.id}`); }
      catch (e) { if (e.status !== 422 && e.status !== 409) throw e; await putB64(path, b64, await shaOf(path), `app(${u}): foto ${op.id}`); }
      if (!c.imgs.includes(op.id)) c.imgs.push(op.id);
    } else if (op.t === 'meal') {
      const m = c.meals[op.id]; if (!m || m.status === 'busy') return;
      const path = mealPath(u, m.id), msg = `app(${u}): comida ${m.date} ${m.time || ''} ${m.title || ''}`.trim();
      try { m._sha = await GH.put(path, strip(m), m._sha, msg); }
      catch (e) { if (e.status !== 422 && e.status !== 409) throw e; m._sha = await GH.put(path, strip(m), await shaOf(path), msg); }
    } else if (op.t === 'delmeal') {
      for (const p of [mealPath(u, op.id), op.photo ? imgPath(u, op.id) : null].filter(Boolean)) {
        const sha = await shaOf(p); if (sha) await GH.del(p, sha, `app(${u}): borrar ${p.split('/').pop()}`);
      }
    } else if (op.t === 'fprof') {                    // "Mis datos": patch the top-level keys of profile.json
      const path = pre(u) + 'profile.json';
      for (let tries = 0; ; tries++) {
        const cur = await GH.getJSON(path); const d = Object.assign(cur.data || {}, op.patch);
        try { c.shas[path] = await GH.put(path, d, cur.sha, `app(${u}): mis datos`); c.profile = d; break; }
        catch (e) { if ((e.status === 409 || e.status === 422) && tries < 2) continue; throw e; }
      }
    } else if (op.t === 'fday') {
      const path = pre(u) + 'days.json';
      for (let tries = 0; ; tries++) {
        const cur = await GH.getJSON(path); const d = cur.data || {};
        if (op.value) d[op.date] = op.value; else delete d[op.date];
        try { c.shas[path] = await GH.put(path, d, cur.sha, `app(${u}): comida ${op.date}`); break; }
        catch (e) { if ((e.status === 409 || e.status === 422) && tries < 2) continue; throw e; }
      }
    } else return;
    await save();
  }
  async function pull(tree) {
    if (!enabled()) return;
    const u = S.cfg.user, c = await cache(u), P = pre(u);
    const ob = await DB.get('outbox') || [];
    const pending = new Set(ob.filter(o => o.t === 'meal' || o.t === 'delmeal').map(o => o.id));
    for (const [k, p] of [['profile', P + 'profile.json'], ['days', P + 'days.json']]) {
      if (!tree[p] || c.shas[p] === tree[p]) continue;
      if (k === 'days' && ob.some(o => o.t === 'fday')) continue;           // keep local changes until they are pushed
      if (k === 'profile' && ob.some(o => o.t === 'fprof')) continue;
      const {data} = await GH.getJSON(p); c[k] = data || (k === 'days' ? {} : null); c.shas[p] = tree[p];
    }
    const remote = Object.keys(tree).filter(p => p.startsWith(P + 'meals/') && p.endsWith('.json'));
    for (const p of remote) {
      const id = p.slice(P.length + 6, -5), loc = c.meals[id];
      if ((loc && loc._sha === tree[p]) || pending.has(id) || (loc && loc.status === 'busy')) continue;
      const {data} = await GH.getJSON(p); if (!data) continue;
      data._sha = tree[p]; c.meals[id] = data;
    }
    for (const id of Object.keys(c.meals)) if (!tree[mealPath(u, id)] && c.meals[id]._sha && !pending.has(id)) delete c.meals[id];
    c.imgs = Object.keys(tree).filter(p => p.startsWith(P + 'img/')).map(p => p.slice(P.length + 4, -4));
    await save();
    await prune(tree, c, u);
  }
  /** Photos are kept for 60 days: delete older ones in the repo and on the phone, once a day. */
  async function prune(tree, c, u) {
    const t = today(); if (await DB.get('fprune_' + u) === t) return;
    const cut = addDays(t, -KEEP_DAYS);
    const old = Object.keys(tree).filter(p => p.startsWith(pre(u) + 'img/') && p.split('/').pop().slice(0, 10) < cut);
    for (const p of old) { try { await GH.del(p, tree[p], `app(${u}): borrar foto de hace más de 2 meses`); } catch (e) { if (![404, 409, 422].includes(e.status)) throw e; } }
    for (const m of Object.values(c.meals)) if (m.date < cut) await DB.del('fimg_' + m.id);
    c.imgs = c.imgs.filter(id => id.slice(0, 10) >= cut); await save();
    await DB.set('fprune_' + u, t);
  }

  /* ---------------------------------------------------------------- actions */
  const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  function slotFor(hm) { const h = +hm.slice(0, 2) + (+hm.slice(3) / 60);
    return h < 11 ? 'desayuno' : h < 12.75 ? 'media' : h < 16.5 ? 'comida' : h < 19.75 ? 'merienda' : 'cena'; }
  const newId = (date, hm) => `${date}-${hm.replace(':', '')}-${Math.random().toString(36).slice(2, 6)}`;
  async function addMeal({date, time, slot, note, b64, est, title, by, code}) {
    const m = {id: newId(date, time), date, time, slot: slot || slotFor(time), title: title || (b64 ? 'Plato' : (note || 'Comida').slice(0, 40)),
      note: note || '', photo: !!b64, status: est ? 'done' : 'pending', est: est || null, by: est ? by || 'quick' : null, created: new Date().toISOString()};
    if (title) m.titleSet = true;
    if (code) m.code = code;
    if (b64) await DB.set('fimg_' + m.id, b64);
    C.meals[m.id] = m; await save();
    const c = await cfg(), now = !est && c.key && c.auto && navigator.onLine !== false;
    if (synced() && b64) await enqueue({t: 'fimg', user: CU, id: m.id});
    if (now) { runAnalysis(m); return m; }       // the API answers in a few seconds; the meal is queued after that
    if (!est) toast(c.key ? 'Guardado: se estimará con conexión' : 'Guardado: pendiente de estimar');
    await queueMeal(m);
    return m;
  }
  async function setDay(date, patch) {
    const v = Object.assign({}, C.days[date] || {}, patch);
    Object.keys(v).forEach(k => (v[k] == null || (Array.isArray(v[k]) && !v[k].length)) && delete v[k]);
    if (Object.keys(v).length) C.days[date] = v; else delete C.days[date];
    await save();
    if (synced()) { await enqueue({t: 'fday', user: CU, date, value: C.days[date] || null}); sync(); }
  }
  function scaleEst(e, f) {
    const o = JSON.parse(JSON.stringify(e));
    ['kcal', 'protein', 'carbs', 'fat', 'satFat', 'fiber', 'sugar'].forEach(k => o[k] = r1((o[k] || 0) * f));
    Object.keys(o.micros || {}).forEach(k => o.micros[k] = r1(o.micros[k] * f));
    (o.items || []).forEach(i => { i.grams = r0(i.grams * f); i.kcal = r0(i.kcal * f); i.protein = r1(i.protein * f); });
    return o;
  }

  /* ---------------------------------------------------------------- views */
  const bar = (v, max, over) => `<div class="fbar ${over ? 'over' : ''}"><i style="width:${Math.min(100, max ? v / max * 100 : 0)}%"></i></div>`;
  const BARS = '<svg viewBox="0 0 24 18" width="22" height="17" fill="currentColor" aria-hidden="true"><path d="M0 0h2v18H0zM4 0h1v18H4zM7 0h3v18H7zM12 0h1v18h-1zM15 0h2v18h-2zM19 0h1v18h-1zM22 0h2v18h-2z"/></svg>';
  function mealRow(m) {
    const e = m.est, st = m.status === 'busy' ? '⟳ estimando…' : !e ? `⏳ pendiente${m.error ? ` · ${esc(m.error)}` : ''}` : `${r0(e.kcal)} kcal · ${r0(e.protein)} g prot.`;
    return `<li><a class="li" href="#/plato/${m.id}">${m.photo ? `<img class="fthumb" data-fimg="${m.id}" alt="">` : `<span class="fthumb ph">${m.by === 'quick' ? '⭐' : m.by === 'barcode' ? BARS : '✍️'}</span>`}
      <div class="grow"><b>${esc(m.title || 'Plato')}</b><div class="mut small">${esc(m.time || '')} · ${esc(SLOT[m.slot] || '')} · ${st}</div></div>›</a></li>`;
  }
  function weekHTML(date) {
    const rows = []; let sk = 0, sp = 0, n = 0;
    for (let i = 6; i >= 0; i--) {
      const d = addDays(date, -i), T = dayType(d), t = totals(d); const has = mealsOn(d).length;
      if (has) { sk += t.kcal; sp += t.protein; n++; }
      rows.push(`<tr ${d === date ? 'class="on"' : ''}><td><a href="#/comida/${d}">${esc(short(d))}</a> ${T.icon || ''}</td><td class="num">${has ? r0(t.kcal) : '–'}</td><td class="num mut">${T.kcal}</td><td class="num">${has ? r0(t.protein) : '–'}</td><td style="width:30%">${has ? bar(t.kcal, T.kcal, t.kcal > T.kcal * 1.1) : ''}</td></tr>`);
    }
    return `<div class="card"><h3>Últimos 7 días</h3><table class="ftab"><tr><th>Día</th><th class="num">kcal</th><th class="num">obj.</th><th class="num">prot.</th><th></th></tr>${rows.join('')}</table>
      ${n ? `<p class="tiny mut" style="margin-top:8px">Media de los ${n} días con registro: <b>${r0(sk / n)} kcal</b> y <b>${r0(sp / n)} g</b> de proteína.</p>` : ''}</div>`;
  }
  async function viewDay(arg) {
    await cache();
    if (!enabled()) { app().innerHTML = '<div class="card"><h3>Comida</h3><p class="mut">Esta sección no está activada para este usuario.</p></div>'; return; }
    const date = arg && /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : today(), isToday = date === today();
    const T = dayType(date), t = totals(date), list = mealsOn(date), c = await cfg(), P = profile();
    const allPending = Object.values(C.meals).filter(m => !m.est).length;
    const kOver = t.kcal > T.kcal * 1.1;
    let html = `<div class="row between"><div><p class="mut small" style="margin:0">${esc(nice(date))}</p><h1 style="margin-top:2px">Comida</h1></div>
        <div class="row"><a class="btn small ghost" href="#/comida/${addDays(date, -1)}" aria-label="Día anterior">‹</a>${isToday ? '' : `<a class="btn small ghost" href="#/comida">Hoy</a>`}<a class="btn small ghost" href="#/comida/${addDays(date, 1)}" aria-label="Día siguiente">›</a>${P.selfEdit ? '<button class="btn small ghost" data-f="me" aria-label="Mis datos y objetivos">👤</button>' : ''}<button class="btn small ghost" data-f="cfg" aria-label="Ajustes de comida">⚙</button></div></div>
      <div id="syncline" class="tiny mut">${syncLine()}</div>
      <button class="chip acc" data-f="type" style="border:0;font-size:.9rem">${T.icon || ''} ${esc(T.label)} · ${T.kcal} kcal ▾</button>
      ${typeof garminDayHTML === 'function' ? garminDayHTML(date) : ''}${longHint(date, T)}
      <div class="card"><div class="row between"><div><div class="mut small">Calorías</div><div class="big-num">${r0(t.kcal)}<span class="mut" style="font-size:1rem"> / ${T.kcal}</span></div></div>
        <div style="text-align:right" class="small">${t.kcal <= T.kcal ? `Quedan <b>${r0(T.kcal - t.kcal)}</b> kcal` : `<span class="fwarn">+${r0(t.kcal - T.kcal)} kcal</span>`}${t.pending ? `<div class="tiny mut">+ ${t.pending} sin estimar</div>` : ''}</div></div>
        ${bar(t.kcal, T.kcal, kOver)}
        ${MACROS.map(([k, lab, u, maxKey]) => { const goal = maxKey ? T[maxKey] : T[k]; const over = maxKey && t[k] > goal;
          return `<div class="frow"><span>${lab}</span><b class="${over ? 'fwarn' : ''}">${r0(t[k])}<span class="mut"> / ${maxKey ? '≤' : ''}${goal} ${u}</span></b></div>${bar(t[k], goal, over)}`; }).join('')}
        ${T.tip ? `<p class="tiny mut" style="margin:6px 0 0">${esc(T.tip)}</p>` : ''}</div>`;
    const hs = hints(date, t, T);
    if (hs.length) html += `<div class="note">${hs.join('<br>')}</div>`;
    html += `<div class="row wrap fadd"><button class="btn primary grow" data-f="cam">📷 Foto</button><button class="btn grow" data-f="txt">✍️ Escribir</button><button class="btn grow" data-f="quick">⭐ Rápido</button><button class="btn grow" data-f="scan">${BARS} Código</button></div>
      <p class="tiny mut" style="text-align:center;margin:4px 0 0"><a href="#" data-f="gal">o elegir una foto de la galería</a></p>
      <input type="file" id="fcam" accept="image/*" capture="environment" hidden><input type="file" id="fgal" accept="image/*" hidden>`;
    if (allPending) html += `<div class="card"><p class="small" style="margin:0">⏳ <b>${allPending}</b> plato${allPending > 1 ? 's' : ''} sin estimar. ${c.key ? '' : 'Pídeselo a Claude en el chat: <i>«estima mis comidas pendientes»</i>.'}</p>
      ${c.key ? '<button class="btn small" data-f="pending" style="margin-top:8px">Estimar ahora</button>' : ''}</div>`;
    html += `<div class="card"><h3>Platos</h3>${list.length ? `<ul class="list">${list.map(mealRow).join('')}</ul>` : `<p class="mut small">Nada apuntado ${isToday ? 'todavía' : 'ese día'}. Haz una foto antes de comer.</p>`}</div>`;
    const supps = P.supplements || [], dd = C.days[date] || {}, nOn = supps.filter(s => taken(s, dd)).length;
    const optLeft = supps.filter(s => s.optional && !taken(s, dd));
    if (supps.length) html += `<details class="card" ${S.ui.suppOpen === date ? 'open' : ''}><summary><b>💊 Suplementos</b> <span class="mut small">${nOn}/${supps.length} tomados${optLeft.length ? ` · ¿${esc(optLeft.map(s => s.short || s.name).join(', '))}?` : ''}</span></summary>
      <ul class="list" style="margin-top:8px">${supps.map(s => `<li><label class="row grow" style="gap:10px"><input type="checkbox" data-supp="${esc(s.id)}" ${taken(s, dd) ? 'checked' : ''}><span class="grow small">${esc(s.name)}<span class="mut"> · ${esc(s.when || '')}${s.optional ? ' · márcalo si lo tomas' : ''}</span></span></label></li>`).join('')}</ul>
      <p class="tiny mut">Los fijos se suman solos cada día: desmarca lo que no hayas tomado.</p></details>`;
    const mic = P.micros || {};
    if (Object.keys(mic).length && t.n) html += `<details class="card"><summary><b>Vitaminas y minerales</b> <span class="mut small">aprox., con suplementos</span></summary>
      <table class="ftab" style="margin-top:8px">${Object.entries(mic).map(([k, d]) => { const v = t.micros[k] || 0, pc = d.ref ? v / d.ref * 100 : 0; const bad = d.max ? pc > 100 : pc < 60;
        return `<tr><td>${esc(d.label)}</td><td class="num ${bad ? 'fwarn' : ''}">${k.endsWith('_g') ? r1(v) : r0(v)} ${k.split('_')[1].replace('ug', 'µg')}</td><td class="num mut">${d.max ? '≤' : ''}${d.ref}</td><td style="width:30%">${bar(v, d.ref, d.max && pc > 100)}</td></tr>`; }).join('')}</table>
      <p class="tiny mut">Referencias para un adulto (EFSA). Estimación gruesa: mira la tendencia de la semana, no un día.</p></details>`;
    html += weekHTML(date);
    app().innerHTML = html;
    hydratePhotos();
    const pick = async input => {
      const f = input.files[0]; if (!f) return;
      let b64; try { b64 = await shrink(f); } catch (e) { toast('No se pudo leer la foto'); return; }
      addSheet(date, b64);
    };
    app().onchange = async ev => {
      if (ev.target.id === 'fcam' || ev.target.id === 'fgal') return pick(ev.target);
      const s = ev.target.closest('[data-supp]');
      if (s) {
        S.ui.suppOpen = date;                    // keep the card open while ticking several
        const sp = (profile().supplements || []).find(x => x.id === s.dataset.supp) || {}, key = sp.optional ? 'on' : 'off';
        const o = new Set((C.days[date] || {})[key] || []); (s.checked === !!sp.optional) ? o.add(sp.id) : o.delete(sp.id);
        await setDay(date, {[key]: [...o]}); viewDay(date);
      }
    };
    app().onclick = async ev => {
      const a = ev.target.closest('[data-f]'); if (!a) return;
      const f = a.dataset.f;
      if (f === 'cam') $('#fcam').click();
      if (f === 'gal') { ev.preventDefault(); $('#fgal').click(); }
      if (f === 'txt') addSheet(date, null);
      if (f === 'quick') quickSheet(date);
      if (f === 'scan') scanSheet(date);
      if (f === 'type') { ev.preventDefault(); typeSheet(date); }
      if (f === 'cfg') cfgSheet();
      if (f === 'me') meSheet(date);
      if (f === 'pending') { a.disabled = true; a.textContent = 'Estimando…'; await analyzePending(); }
    };
  }
  function timeFor(date) { return date === today() ? nowHM() : '14:00'; }
  const whenRow = hm => `<div class="row" style="gap:8px;margin:8px 0"><input type="time" id="ft" value="${hm}" class="sel"><select id="fs" class="sel grow">${SLOTS.map(([k, l]) => `<option value="${k}" ${k === slotFor(hm) ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
  const whenSync = hm => { $('#ft').onchange = () => { $('#fs').value = slotFor($('#ft').value || hm); }; };
  function addSheet(date, b64) {
    const hm = timeFor(date);
    openSheet(`<h2 style="margin-top:0">${b64 ? 'Nuevo plato' : '¿Qué has comido?'}</h2>
      ${b64 ? `<img class="fbig" src="data:image/jpeg;base64,${b64}" alt="">` : ''}
      ${whenRow(hm)}
      <textarea id="fn" rows="${b64 ? 2 : 4}" placeholder="${b64 ? 'Nota opcional: «media ración», «con mayonesa», «2 cervezas»…' : 'Ej.: lentejas con chorizo (un plato hondo), pan, una pera'}"></textarea>
      <button class="btn primary big" id="fsave" style="margin-top:10px">Guardar</button>
      <p class="tiny mut">${b64 ? 'La foto se guarda 2 meses en tu repo privado.' : ''}</p>`);
    whenSync(hm);
    $('#fsave').onclick = async () => {
      const note = $('#fn').value.trim(), time = $('#ft').value || hm, slot = $('#fs').value;
      if (!b64 && !note) return toast('Escribe qué has comido');
      closeSheet(); await addMeal({date, time, slot, note, b64}); viewDay(date);
    };
  }
  /* ---------------------------------------------------------------- packaged food: barcode -> Open Food Facts
   * Only the code is sent. Products are kept on this phone (kv "foodprod") with the last amount eaten, so the usual ones
   * open at once and without signal. Values are per 100 g (or 100 ml). */
  const OFF = 'https://world.openfoodfacts.org/api/v2/product/', PROD_DAYS = 30, PROD_MAX = 200;
  const OFF_MACROS = {protein: 'proteins', carbs: 'carbohydrates', fat: 'fat', satFat: 'saturated-fat', fiber: 'fiber', sugar: 'sugars'};
  const OFF_MICROS = {sodium_mg: 'sodium', potassium_mg: 'potassium', calcium_mg: 'calcium', iron_mg: 'iron', magnesium_mg: 'magnesium',
    zinc_mg: 'zinc', vitC_mg: 'vitamin-c', vitD_ug: 'vitamin-d', b12_ug: 'vitamin-b12'};
  const num = v => v == null || v === '' || !isFinite(v) || +v < 0 ? null : +v;
  /** Open Food Facts product -> {code, name, brand, qty, unit, pack, serving, per: {kcal, protein, …, micros} | null, missing, odd} */
  function readProduct(code, p) {
    const n = p.nutriments || {}, est = p.nutriments_estimated || {};       // est: their own estimate from the ingredients
    const label = k => num(n[k + '_100g']), any = k => label(k) ?? num(est[k + '_100g']);
    const kj = label('energy-kj') ?? label('energy'), kcal = label('energy-kcal') ?? (kj == null ? null : kj / 4.184);
    const out = {code, name: (p.product_name_es || p.product_name || 'Producto').trim(), brand: (p.brands || '').split(',')[0].trim(), qty: p.quantity || '',
      unit: /l$/i.test(p.product_quantity_unit || p.serving_quantity_unit || '') ? 'ml' : 'g', pack: num(p.product_quantity), serving: num(p.serving_quantity), per: null, missing: []};
    if (kcal == null) return out;
    const per = out.per = {kcal, micros: {}};
    for (const [k, o] of Object.entries(OFF_MACROS)) { per[k] = any(o) ?? 0; if (label(o) == null) out.missing.push(k); }
    for (const [k, o] of Object.entries(OFF_MICROS)) per.micros[k] = (any(o) ?? 0) * (k.endsWith('_ug') ? 1e6 : 1e3);   // they come in grams
    per.micros.omega3_g = (any('eicosapentaenoic-acid') ?? 0) + (any('docosahexaenoic-acid') ?? 0);
    // anyone can edit the database: do the calories match the macros (and the alcohol, in % vol)?
    const sum = 4 * per.protein + 4 * per.carbs + 9 * per.fat + 2 * per.fiber + 7 * 0.789 * (label('alcohol') ?? 0);
    out.odd = kcal > 950 || Math.abs(kcal - sum) > Math.max(25, 0.25 * kcal);
    return out;
  }
  async function findProduct(code) {
    const all = await DB.get('foodprod') || {}, hit = all[code];
    if (hit && Date.now() - hit.at < PROD_DAYS * 86400000) return hit;
    let r, j;
    try {
      r = await fetch(`${OFF}${code}.json?lc=es&fields=product_name,product_name_es,brands,quantity,product_quantity,product_quantity_unit,serving_quantity,serving_quantity_unit,nutriments`, {signal: AbortSignal.timeout(12000)});
      if (!r.ok && r.status !== 404) throw new Error('HTTP ' + r.status);
      j = await r.json();
    } catch (e) { if (hit) return hit; throw new Error('No se pudo consultar Open Food Facts. Prueba otra vez con conexión.'); }
    if (!j.product || !j.status) return null;
    return keepProduct(Object.assign(readProduct(code, j.product), {at: Date.now(), last: hit && hit.last}));
  }
  async function keepProduct(p) {
    const all = await DB.get('foodprod') || {}; if (p.per) all[p.code] = p;
    const old = Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(PROD_MAX); old.forEach(k => delete all[k]);
    await DB.set('foodprod', all); return p;
  }
  function productEst(p, g) {
    const e = scaleEst(Object.assign({title: '', items: [], confidence: p.odd || p.missing.some(k => k !== 'fiber' && k !== 'sugar') ? 'media' : 'alta', comment: 'Datos de la etiqueta, de Open Food Facts.'}, p.per), g / 100);
    e.title = p.name; e.items = [{name: p.name, grams: r0(g), kcal: r0(e.kcal), protein: e.protein}];
    return e;
  }
  async function scanSheet(date) {
    openSheet(`<h2 style="margin-top:0">Código de barras</h2>
      <div class="scan"><video id="sv" playsinline muted></video><i></i><button class="btn small" id="st" hidden>🔦 Luz</button></div>
      <p class="small mut" id="sm" role="status">Encuadra el código del envase.</p>
      <div class="row" style="gap:8px"><input id="sc" class="sel grow" inputmode="numeric" autocomplete="off" placeholder="o escribe el número" aria-label="Número del código de barras"><button class="btn small" id="sb">Buscar</button></div>`);
    const v = $('#sv');
    $('#sb').onclick = () => { const code = SCAN.valid($('#sc').value); if (code) productSheet(date, code); else $('#sm').textContent = 'Ese número no cuadra: revisa las cifras (8, 12 o 13).'; };
    $('#sc').onkeydown = ev => { if (ev.key === 'Enter') $('#sb').click(); };
    try {
      const code = await SCAN.scan(v, toggle => { $('#st').hidden = false; $('#st').onclick = toggle; });
      if (code) { buzz(60); productSheet(date, code); }
      else if (v.isConnected) closeSheet();                       // the app went to the background: the camera is off
    } catch (e) { if (v.isConnected) { v.parentElement.hidden = true; $('#sm').textContent = e.message + '. Escribe el número del código.'; } }
  }
  async function productSheet(date, code) {
    openSheet(`<h2 style="margin-top:0">Buscando…</h2><p class="small mut" id="pw">${esc(code)}</p>`);
    const here = $('#pw'); let p, err;
    try { p = await findProduct(code); } catch (e) { err = e.message; }
    if (!here.isConnected) return;                                // closed while searching
    if (!p || !p.per) {
      openSheet(`<h2 style="margin-top:0">${err ? 'Sin respuesta' : p ? esc(p.name) : 'No está en la base de datos'}</h2>
        <p class="small">${err ? esc(err) : `${p ? 'Está en Open Food Facts, pero sin tabla nutricional.' : `Open Food Facts no tiene el código ${esc(code)}.`} Haz una <b>foto de la etiqueta</b> y pon en la nota cuánto has comido.`}</p>
        <div class="row wrap">${err ? '<button class="btn primary grow" id="pr">Reintentar</button>' : '<button class="btn primary grow" id="pf">📷 Foto de la etiqueta</button>'}<button class="btn grow" id="ps">Otro código</button></div>`);
      if (err) $('#pr').onclick = () => productSheet(date, code); else $('#pf').onclick = () => { closeSheet(); $('#fcam').click(); };
      $('#ps').onclick = () => scanSheet(date);
      return;
    }
    const hm = timeFor(date), u = p.unit, LAB = Object.fromEntries(MACROS.map(([k, l]) => [k, l.toLowerCase()]));
    const sizes = [[p.serving, 'Ración'], [p.pack, 'Envase'], [p.pack / 2, '½ envase'], [100, '']].filter(([g], i, a) => g >= 1 && a.findIndex(x => x[0] === g) === i);
    const miss = p.missing.filter(k => LAB[k]).map(k => LAB[k]);
    const start = p.last || p.serving || (p.pack && p.pack <= 250 ? p.pack : 100);
    openSheet(`<h2 style="margin-top:0">${esc(p.name)}</h2><p class="small mut">${esc([p.brand, p.qty].filter(Boolean).join(' · '))}</p>
      ${p.odd ? '<div class="note">Las calorías no cuadran con los macros: compáralas con la etiqueta antes de guardar.</div>' : ''}
      ${whenRow(hm)}
      <label class="small">¿Cuánto has comido? (${u})<input id="pg" type="number" inputmode="decimal" min="1" step="any" class="sel" style="width:100%" value="${r1(start)}"></label>
      <div class="row wrap" style="gap:6px;margin:8px 0">${sizes.map(([g, l]) => `<button class="btn small" data-g="${r1(g)}">${l ? l + ' · ' : ''}${r1(g)} ${u}</button>`).join('')}</div>
      <table class="ftab"><tr><th></th><th class="num">100 ${u}</th><th class="num">Lo que comes</th></tr><tbody id="pt"></tbody></table>
      ${miss.length ? `<p class="tiny mut">La ficha no trae ${esc(miss.join(', '))}: es una estimación o cuenta como 0.</p>` : ''}
      <button class="btn primary big" id="psave" style="margin-top:10px">Guardar</button>
      <p class="tiny mut">Datos: <a href="https://world.openfoodfacts.org/product/${esc(code)}" target="_blank" rel="noopener">Open Food Facts</a>, hechos por voluntarios. Vitaminas y minerales, aproximados.</p>`);
    whenSync(hm);
    const grams = () => { const g = parseFloat($('#pg').value.replace(',', '.')); return g > 0 && g <= 5000 ? g : 0; };
    const show = () => { const g = grams();
      $('#pt').innerHTML = [['kcal', 'Calorías', 'kcal'], ...MACROS].map(([k, l, un]) => `<tr><td>${l}</td><td class="num mut">${r1(p.per[k])} ${un}</td><td class="num"><b>${g ? (k === 'kcal' ? r0 : r1)(p.per[k] * g / 100) + ' ' + un : '–'}</b></td></tr>`).join('');
      $('#psave').disabled = !g; };
    $('#pg').oninput = show; show();
    document.querySelectorAll('#sheet [data-g]').forEach(b => b.onclick = () => { $('#pg').value = b.dataset.g; show(); });
    $('#psave').onclick = async () => {
      const g = grams(), time = $('#ft').value || hm, slot = $('#fs').value, est = productEst(p, g);
      closeSheet(); await keepProduct(Object.assign(p, {last: g}));
      await addMeal({date, time, slot, title: p.name.slice(0, 60), note: `${[p.brand, r1(g) + ' ' + u].filter(Boolean).join(' · ')}`, est, by: 'barcode', code});
      toast(`${r0(est.kcal)} kcal · ${r0(est.protein)} g proteína`); viewDay(date);
    };
  }
  function quickSheet(date) {
    const q = profile().quick || [];
    openSheet(`<h2 style="margin-top:0">⭐ Rápido</h2><p class="small mut">Lo de siempre, sin foto ni coste.</p>
      <ul class="list">${q.map(x => `<li><button class="li" style="background:none;border:0;padding:0;font:inherit;color:inherit;text-align:left" data-q="${esc(x.id)}"><div class="grow"><b>${esc(x.title)}</b><div class="mut small">${r0(x.est.kcal)} kcal · ${r0(x.est.protein)} g prot.${x.desc ? ` · ${esc(x.desc)}` : ''}</div></div>＋</button></li>`).join('') || '<li class="mut small">Aún no hay favoritos: pídeselos a Claude.</li>'}</ul>`);
    $('#sheet').onclick = async ev => {
      const b = ev.target.closest('[data-q]'); if (!b) return;
      const x = q.find(i => i.id === b.dataset.q); const hm = timeFor(date);
      closeSheet(); await addMeal({date, time: hm, slot: x.slot === 'otro' || !x.slot ? slotFor(hm) : x.slot, title: x.title, note: x.desc || '', est: JSON.parse(JSON.stringify(x.est)), by: 'quick'});
      toast(`${x.title} añadido`); viewDay(date);
    };
  }
  function typeSheet(date) {
    const P = profile(), cur = dayType(date).key;
    openSheet(`<h2 style="margin-top:0">Tipo de día</h2><p class="small mut">El objetivo cambia con el entreno: el déficit va en los días suaves.</p>
      ${Object.entries(P.dayTypes || DEFAULT_TYPES).map(([k, d]) => `<button class="btn big ${k === cur ? 'primary' : ''}" style="margin-bottom:8px;flex-direction:column" data-t="${k}">${d.icon || ''} ${esc(d.label)}<span class="small" style="font-weight:400">${d.kcal} kcal · ${d.protein} g prot. · ${d.carbs} g hidratos</span></button>`).join('')}`);
    $('#sheet').onclick = async ev => {
      const b = ev.target.closest('[data-t]'); if (!b) return;
      const def = (P.weekly || {})[parseD(date).getDay()] || 'rest';
      closeSheet(); await setDay(date, {type: b.dataset.t === def ? null : b.dataset.t}); viewDay(date);
    };
  }
  /* ---------------------------------------------------------------- "Mis datos" (profiles with "selfEdit": true)
   * Mifflin-St Jeor BMR × 1.35 (daily life) on a normal day, + 4 kcal/kg on a gym day; −15 % to lose fat, +8 % to gain.
   * Protein 1.8-2.0 g/kg, fat 0.9 g/kg, saturated fat ≤ 10 % of kcal, carbs = the rest. Same maths as the profile
   * Claude writes, so either can change it. */
  const GOALS = {perder: ['Perder grasa', 0.85, 2.0, 'lose fat while keeping muscle'], mantener: ['Mantener', 1, 1.8, 'maintain weight and eat better'], ganar: ['Ganar músculo', 1.08, 1.9, 'gain muscle with little fat']};
  function calcTargets(me) {
    const g = GOALS[me.goal] || GOALS.mantener, bmr = 10 * me.kg + 6.25 * me.cm - 5 * me.age + (me.sex === 'M' ? -161 : 5);
    const r50 = v => Math.round(v / 50) * 50, prot = Math.round(me.kg * g[2] / 5) * 5, fat = Math.round(me.kg * 0.9);
    const day = (kcal, label, icon, tip) => ({label, icon, kcal, protein: prot, carbs: Math.round((kcal - 4 * prot - 9 * fat) / 4), fat, satFatMax: Math.round(kcal * 0.1 / 9), fiber: 30, tip});
    const weekly = {}; for (let i = 0; i < 7; i++) weekly[i] = (me.gymDays || []).includes(i) ? 'train' : 'rest';
    return {
      me, weekly, goal: g[0], updated: today(),
      dayTypes: {rest: day(r50(bmr * 1.35 * g[1]), 'Día normal', '🍽️', 'Proteína en cada comida y verdura en la mitad del plato.'),
        train: day(r50((bmr * 1.35 + 4 * me.kg) * g[1]), 'Día de gimnasio', '🏋️', 'Más hidratos alrededor del entreno; 25-40 g de proteína después.')},
      aiContext: `${me.sex === 'M' ? 'Woman' : 'Man'}, ${me.age}, ${me.cm} cm, ${me.kg} kg. Goes to the gym ${(me.gymDays || []).length} days a week (mostly machines). Goal: ${g[3]}. ${profile().aiBase || ''}`.trim(),
    };
  }
  function meSheet(date) {
    const P = profile(), me = Object.assign({sex: 'H', age: 35, cm: 175, kg: 75, gymDays: [1, 3, 5], goal: 'mantener'}, P.me || {});
    const num = (k, lab, step = 1) => `<label class="small" style="flex:1">${lab}<input type="number" inputmode="decimal" step="${step}" class="sel" style="width:100%" id="me-${k}" value="${me[k]}"></label>`;
    openSheet(`<h2 style="margin-top:0">👤 Mis datos</h2><p class="small mut">Con esto se calculan tus objetivos de calorías y macros. Cámbialos cuando quieras.</p>
      <div class="row" style="gap:8px">${num('age', 'Edad')}${num('cm', 'Altura (cm)')}${num('kg', 'Peso (kg)', 0.1)}</div>
      <label class="small mut" style="display:block;margin-top:10px">Sexo</label><div class="row" style="gap:8px">${[['H', 'Hombre'], ['M', 'Mujer']].map(([k, l]) => `<label class="row" style="gap:6px"><input type="radio" name="me-sex" value="${k}" ${me.sex === k ? 'checked' : ''}>${l}</label>`).join('')}</div>
      <label class="small mut" style="display:block;margin-top:10px">Días de gimnasio</label><div class="row wrap" style="gap:4px">${[1, 2, 3, 4, 5, 6, 0].map(i => `<label class="chip" style="margin:0"><input type="checkbox" data-gd="${i}" ${me.gymDays.includes(i) ? 'checked' : ''}> ${DAYS[i]}</label>`).join('')}</div>
      <label class="small mut" style="display:block;margin-top:10px">Objetivo</label><select id="me-goal" class="sel" style="width:100%">${Object.entries(GOALS).map(([k, g]) => `<option value="${k}" ${me.goal === k ? 'selected' : ''}>${g[0]}</option>`).join('')}</select>
      <p class="small" id="me-prev" style="margin-top:12px"></p>
      <button class="btn primary big" id="me-save">Guardar</button>`);
    const read = () => ({sex: (document.querySelector('[name=me-sex]:checked') || {}).value || 'H', age: +$('#me-age').value, cm: +$('#me-cm').value, kg: +$('#me-kg').value,
      gymDays: [...document.querySelectorAll('[data-gd]')].filter(x => x.checked).map(x => +x.dataset.gd), goal: $('#me-goal').value});
    const ok = m => m.age >= 14 && m.age <= 99 && m.cm >= 120 && m.cm <= 230 && m.kg >= 35 && m.kg <= 250;
    const prev = () => { const m = read(); if (!ok(m)) { $('#me-prev').textContent = 'Revisa edad, altura y peso.'; return; }
      const T = calcTargets(m).dayTypes; $('#me-prev').innerHTML = `Día normal <b>${T.rest.kcal} kcal</b> · gimnasio <b>${T.train.kcal} kcal</b> · proteína <b>${T.rest.protein} g</b>`; };
    $('#sheet').oninput = prev; $('#sheet').onchange = prev; prev();
    $('#me-save').onclick = async () => {
      const m = read(); if (!ok(m)) return toast('Revisa edad, altura y peso');
      const patch = calcTargets(m); C.profile = Object.assign({}, P, patch); await save();
      if (synced()) { await enqueue({t: 'fprof', user: CU, patch}); sync(); }
      closeSheet(); toast('Objetivos actualizados'); viewDay(date);
    };
  }
  async function cfgSheet() {
    const c = await cfg(); await latestModels(c);
    openSheet(`<h2 style="margin-top:0">⚙ Estimación con Claude</h2>
      <p class="small">Con una API key de Anthropic, la estimación sale <b>al momento</b> desde el móvil. Sin ella, los platos quedan pendientes y Claude los estima cuando se lo pidas en el chat.</p>
      <label class="small mut">API key</label><input type="password" id="fk" class="sel" style="width:100%" autocomplete="off" placeholder="sk-ant-api03-…" value="${esc(c.key || '')}">
      <label class="small mut" style="display:block;margin-top:10px">Modelo</label><select id="fm" class="sel" style="width:100%">${Object.entries(FAMILIES).map(([k, f]) => `<option value="${k}" ${k === c.family ? 'selected' : ''}>${modelName(newest(Object.assign({}, c, {family: k}))).replace('Claude ', '')} · ${f.label}</option>`).join('')}</select>
      <p class="tiny mut" style="margin:4px 0 0">Siempre el último disponible: cuando salga uno nuevo, la app lo usa sola.</p>
      <label class="row" style="gap:8px;margin-top:12px"><input type="checkbox" id="fa" ${c.auto ? 'checked' : ''}><span class="small">Estimar en cuanto guardo la foto</span></label>
      <p class="small" style="margin-top:12px">Gastado desde este móvil: <b>~${(c.usd || 0).toFixed(2)} $</b> en ${c.n || 0} estimaciones.${dailyMax() ? `<br>Hoy: <b>${spentToday(c).toFixed(2)} / ${dailyMax().toFixed(2)} $</b> (límite diario; lo que pase de ahí queda pendiente).` : ''}</p>
      <button class="btn primary big" id="fksave">Guardar</button>
      <p class="tiny mut">La clave se guarda solo en este móvil (no se sube al repo) y solo se envía a api.anthropic.com. Créala en console.anthropic.com → API keys, y si se pierde el móvil, bórrala allí.</p>`);
    $('#fksave').onclick = async () => {
      const k = $('#fk').value.trim();
      await DB.set('foodcfg', Object.assign(c, {key: k || null, family: $('#fm').value, auto: $('#fa').checked}));
      closeSheet(); toast(k ? 'Guardado' : 'Sin API key: Claude estimará en el chat'); render();
    };
  }
  async function viewMeal(id) {
    await cache();
    const m = C.meals[id];
    if (!m) { app().innerHTML = '<div class="card"><h3>No encuentro ese plato</h3><p><a href="#/comida">Volver</a></p></div>'; return; }
    const e = m.est, c = await cfg();
    let html = `<p><a href="#/comida/${m.date}">‹ ${esc(nice(m.date))}</a></p><h1>${esc(m.title || 'Plato')}</h1>
      <p class="mut small">${esc(m.time || '')} · ${esc(SLOT[m.slot] || '')}${m.by ? ` · ${{quick: 'favorito', claude: 'estimado por Claude en el chat', barcode: 'código de barras', manual: 'a mano'}[m.by] || 'estimado con ' + esc(modelName(m.by.replace('app:', '')))}` : ''}</p>
      ${m.photo ? `<img class="fbig" data-fimg="${m.id}" data-big="1" alt="Foto del plato">` : ''}
      ${m.note ? `<p class="small">📝 ${esc(m.note)}</p>` : ''}`;
    if (e) {
      html += `<div class="card"><div class="row between"><div class="big-num">${r0(e.kcal)}<span class="mut" style="font-size:1rem"> kcal</span></div>${e.confidence ? `<span class="chip ${e.confidence === 'baja' ? 'warn' : 'acc'}">confianza ${esc(e.confidence)}</span>` : ''}</div>
        <div class="fmac">${MACROS.map(([k, lab]) => `<div><b>${r0(e[k])} g</b><span>${lab}</span></div>`).join('')}</div>
        ${e.comment ? `<p class="small" style="margin-bottom:0">💬 ${esc(e.comment)}</p>` : ''}</div>`;
      if ((e.items || []).length) html += `<div class="card"><h3>${m.by === 'barcode' ? 'Producto' : 'Qué ve en el plato'}</h3><table class="ftab"><tr><th>Alimento</th><th class="num">g</th><th class="num">kcal</th><th class="num">prot.</th></tr>
        ${e.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${r0(i.grams)}</td><td class="num">${r0(i.kcal)}</td><td class="num">${r1(i.protein)}</td></tr>`).join('')}</table></div>`;
      html += `<div class="row wrap"><button class="btn grow" data-m="less">− Comí menos</button><button class="btn grow" data-m="more">+ Comí más</button><button class="btn ghost" data-m="edit">✏️</button></div>`;
    } else {
      html += `<div class="card"><p class="small">${m.status === 'busy' ? '⟳ Estimando…' : `⏳ Pendiente de estimar.${m.error ? ` <span class="fwarn">${esc(m.error)}</span>` : ''}`}</p>
        <p class="tiny mut">${c.key ? '' : 'Sin API key: pídeselo a Claude en el chat («estima mis comidas pendientes»), o mete los números a mano.'}</p>
        <div class="row wrap"><button class="btn ghost" data-m="edit">✏️ Meter a mano</button></div></div>`;
    }
    html += `<div class="row wrap" style="margin-top:12px">${c.key && m.status !== 'busy' && m.by !== 'barcode' ? `<button class="btn" data-m="redo">🔄 ${e ? 'Volver a estimar' : 'Estimar ahora'}</button>` : ''}<button class="btn ghost" data-m="del">🗑 Borrar</button></div>`;
    app().innerHTML = html;
    hydratePhotos();
    app().onclick = async ev => {
      const a = ev.target.closest('[data-m]'); if (!a) return;
      const act = a.dataset.m;
      if (act === 'less' || act === 'more') { m.est = scaleEst(m.est, act === 'less' ? 0.75 : 1.25); m.updated = new Date().toISOString(); await save(); await queueMeal(m); toast(act === 'less' ? '−25 %' : '+25 %'); viewMeal(id); }
      if (act === 'redo') { a.disabled = true; a.textContent = 'Estimando…'; await runAnalysis(m); }
      if (act === 'edit') editSheet(m);
      if (act === 'del') {
        if (!confirm('¿Borrar este plato?')) return;
        delete C.meals[id]; await save(); await DB.del('fimg_' + id);
        if (synced() && m._sha) { await enqueue({t: 'delmeal', user: CU, id, photo: m.photo}); sync(); }
        else if (synced()) { const ob = (await DB.get('outbox') || []).filter(o => o.id !== id); await DB.set('outbox', ob); }
        go('#/comida/' + m.date);
      }
    };
  }
  function editSheet(m) {
    const e = m.est || {kcal: 0, protein: 0, carbs: 0, fat: 0, satFat: 0, fiber: 0, sugar: 0, micros: {}, items: []};
    const fld = (k, lab) => `<label class="small" style="flex:1 1 30%">${lab}<input type="number" inputmode="decimal" step="any" class="sel" style="width:100%" data-k="${k}" value="${r1(e[k])}"></label>`;
    openSheet(`<h2 style="margin-top:0">Editar</h2><label class="small">Nombre<input id="fe-t" class="sel" style="width:100%" value="${esc(m.title || '')}"></label>
      <div class="row wrap" style="gap:8px;margin-top:8px">${fld('kcal', 'kcal')}${MACROS.map(([k, l]) => fld(k, l)).join('')}</div>
      <button class="btn primary big" id="fe-s" style="margin-top:12px">Guardar</button>`);
    $('#fe-s').onclick = async () => {
      const o = Object.assign({}, e); document.querySelectorAll('#sheet [data-k]').forEach(i => o[i.dataset.k] = parseFloat(String(i.value).replace(',', '.')) || 0);
      m.est = o; m.title = $('#fe-t').value.trim() || m.title; m.titleSet = true; m.status = 'done'; m.by = m.by || 'manual'; m.updated = new Date().toISOString();
      await save(); await queueMeal(m); closeSheet(); viewMeal(m.id);
    };
  }
  /** Re-render after a background estimate, only when the user is looking at food. */
  function refresh() {
    const [, name, arg] = (location.hash || '').split('/');
    if (!$('#sheet').hidden) return;
    if (name === 'comida') viewDay(arg && decodeURIComponent(arg)); else if (name === 'plato') viewMeal(decodeURIComponent(arg));
  }

  /** kcal eaten per date (for the energy balance in Forma): [{date, kcal, n, pending}] */
  async function eaten(dates) { await cache(); return dates.map(d => { const t = totals(d); return {date: d, kcal: t.kcal, n: t.n, pending: t.pending}; }); }
  return {enabled, flushOp, pull, viewDay, viewMeal, eaten, reset: () => { C = null; CU = null; }};
})();

views.comida = arg => { FOOD.viewDay(arg); };
views.plato = arg => { FOOD.viewMeal(arg); };
