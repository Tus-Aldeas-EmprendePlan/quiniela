/* =====================================================================
   QUINIELA DE LA PEÑA · app.js
   - Datos de la peña: Supabase (usuarios, quinielas).
   - Partidos, pronóstico, resultados y premios de cada jornada: data/*.json
   ===================================================================== */
"use strict";
const CFG = window.PENA_CONFIG || {};
const TEMP = CFG.temporada || "2026/27";
const COSTE = Number(CFG.coste) || 12;
const NPART = 14;
const SIGNS = ["1", "X", "2"], GOLES = ["0", "1", "2", "M"];
const DEMO = !CFG.supabaseUrl || !CFG.supabaseKey;

/* ---------- utilidades ---------- */
function h(t, a, ...kids) {
  const e = document.createElement(t);
  if (a) for (const k in a) {
    const v = a[k]; if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(9)) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return e;
}
const eur = n => (n == null || isNaN(n)) ? "—" : Number(n).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const num1 = n => (n == null || isNaN(n)) ? "—" : Number(n).toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fdate = s => { if (!s) return "—"; const [y, m, d] = String(s).slice(0, 10).split("-"); return `${d}/${m}/${y}`; };
const parseMoney = s => { if (s === "" || s == null) return null; const v = parseFloat(String(s).replace(/\s|€/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")); return isNaN(v) ? null : Math.round(v * 100) / 100; };
const normSigns = s => SIGNS.filter(x => (s || "").includes(x)).join("");
const clone = o => JSON.parse(JSON.stringify(o));
const round2 = n => Math.round(n * 100) / 100;
function fhora(s) {
  if (!s) return ""; const [d, t] = String(s).replace("T", " ").split(" ");
  const dt = new Date(d + "T12:00:00");
  return dt.toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" }) + (t ? " " + t.slice(0, 5) : "");
}
function toast(msg) {
  const t = h("div", { class: "toast", role: "status" }, msg); document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

/* ---------- reducida de 7 dobles ----------
   Tabla oficial de Loterías (Reducción 2ª, BOE-A-2009-12204, norma 22.ª): 16 apuestas.
   Fila k = k-ésimo doble del boleto, de arriba abajo. "1" = primer signo del doble
   (en el orden 1, X, 2) y "X" = segundo signo. Garantiza 13 si los 14 caen dentro. */
const REDUCIDA_7D = ["11XXXX11XX11XX11", "11XXXX1111XX11XX", "11XX11XXXX1111XX", "11XX11XX11XXXX11",
  "1X1XX1X11X1X1X1X", "1X1X1X1XX1X11X1X", "1X1X1X1X1X1XX1X1"];
function columnas(q) {
  if (!q.partidos) return null;
  const sg = q.partidos.map(p => normSigns(p.signos));
  if (sg.some(s => !s)) return null;
  const dobles = sg.map((s, i) => s.length === 2 ? i : -1).filter(i => i >= 0);
  const triples = sg.filter(s => s.length === 3).length;
  if (triples === 0 && dobles.length === 7)
    return Array.from({ length: 16 }, (_, c) => sg.map((s, i) => { const k = dobles.indexOf(i); return k < 0 ? s : s[REDUCIDA_7D[k][c] === "1" ? 0 : 1]; }));
  let cols = [[]];
  for (const s of sg) { const nx = []; for (const c of cols) for (const ch of s) nx.push([...c, ch]); cols = nx; if (cols.length > 64) return null; }
  return cols;
}
function escrutar(q) {
  const cols = columnas(q); if (!cols) return null;
  const res = q.resultados || [];
  const n = res.filter(Boolean).length;
  const hits = cols.map(c => c.reduce((a, s, i) => a + (res[i] && s === res[i] ? 1 : 0), 0));
  const pl = q.pleno || {}, pr = q.pleno_res || {};
  const plenoOk = !!(pr.l && pr.v && pl.l === pr.l && pl.v === pr.v);
  const best = Math.max(...hits);
  const total = (best === 14 && plenoOk) ? 15 : best;
  const dist = {}; hits.forEach(x => dist[x] = (dist[x] || 0) + 1);
  return { cols, hits, best, total, dist, completo: n === NPART, n, plenoOk };
}
/* premio según el escrutinio oficial: 15 = 14 + pleno; 14, 13, 12, 11, 10 */
/* ---------- estimación de premios ----------
   Como hacen Eduardo Losilla y otras webs: nº de apuestas = recaudación / 0,75 €, y para cada
   categoría, acertantes esperados = apuestas × probabilidad de que una apuesta al azar (según
   los porcentajes jugados en cada signo) tenga esos aciertos. Premio = fondo / acertantes.
   Reparto de la recaudación: 14 → 16 %, 13/12/11 → 7,5 %, 10 → 9 %, Pleno al 15 → 7,5 % + bote. */
const REPARTO = { "15": 0.075, "14": 0.16, "13": 0.075, "12": 0.075, "11": 0.075, "10": 0.09 };
const MINIMO = { "13": 1, "12": 1, "11": 1, "10": 1.5 };
function pctPartido(J, i) {
  const q = J.estimacion && J.estimacion.porcentajes && J.estimacion.porcentajes[i];
  if (q) return { q, aprox: false };
  const p = J.partidos[i]; return { q: { "1": p.p1, "X": p.pX, "2": p.p2 }, aprox: true };
}
function estimarUno(J, res, plenoRes) {
  const est = J.estimacion; const N = est.recaudacion / (est.precioApuesta || 0.75);
  let dist = [1], aprox = false;
  for (let i = 0; i < NPART; i++) {
    const { q, aprox: a } = pctPartido(J, i); aprox = aprox || a;
    const tot = (Number(q["1"]) || 0) + (Number(q["X"]) || 0) + (Number(q["2"]) || 0) || 100;
    const pr = (Number(q[res[i]]) || 0) / tot;
    const nd = new Array(dist.length + 1).fill(0);
    dist.forEach((v, k) => { nd[k] += v * (1 - pr); nd[k + 1] += v * pr; }); dist = nd;
  }
  const cats = {};
  for (const c of ["14", "13", "12", "11", "10"]) cats[c] = { acert: N * dist[+c], fondo: est.recaudacion * REPARTO[c] };
  if (plenoRes && plenoRes.l && plenoRes.v) {
    const pp = est.plenoPct; let pP;
    if (pp && pp.local && pp.visitante) pP = (Number(pp.local[plenoRes.l]) || 0) / 100 * (Number(pp.visitante[plenoRes.v]) || 0) / 100;
    else { pP = 0.05; aprox = true; }
    cats["15"] = { acert: N * dist[14] * pP, fondo: est.recaudacion * REPARTO["15"] + (Number(est.bote) || 0) };
  }
  for (const c in cats) { const o = cats[c]; o.premio = o.fondo / Math.max(o.acert, 1); o.sinAcertante = o.acert < 0.5; }
  // una categoría inferior nunca paga más que la superior: se juntan los fondos
  const ord = ["14", "13", "12", "11", "10"];
  for (let k = 1; k < ord.length; k++) {
    const sup = cats[ord[k - 1]], inf = cats[ord[k]];
    if (!sup.sinAcertante && inf.premio > sup.premio) { const p = (sup.fondo + inf.fondo) / (Math.max(sup.acert, 1) + inf.acert); sup.premio = inf.premio = p; }
  }
  // 10 aciertos: si el premio no llega a 1,50 €, Loterías no lo paga (0 €). En el resto, mínimo de 1 €.
  for (const c in cats) if (MINIMO[c] && cats[c].premio < MINIMO[c]) { if (c === "10") { cats[c].premio = 0; cats[c].sinPremio = true; } else { cats[c].premio = MINIMO[c]; cats[c].minimo = true; } }
  return { cats, aprox, N };
}
/* Horquilla de premios: con resultados completos, una estimación. Si faltan hasta 7 partidos se prueban
   todas las combinaciones y cada categoría toma su mínimo y su máximo (como Eduardo Losilla); si faltan más,
   el peor caso (salen los signos más apostados) y el mejor (salen los menos apostados). */
function estimarPremios(J, res, plenoRes) {
  if (!J || !J.estimacion || !J.estimacion.recaudacion || !res) return null;
  const faltan = []; for (let i = 0; i < NPART; i++) if (!res[i]) faltan.push(i);
  const escenarios = [];
  if (faltan.length <= 7) {
    const rec = (k, cur) => { if (k === faltan.length) { escenarios.push(cur.slice()); return; } for (const s of SIGNS) { cur[faltan[k]] = s; rec(k + 1, cur); } };
    rec(0, res.slice());
  } else {
    const masJugado = i => { const { q } = pctPartido(J, i); return SIGNS.slice().sort((a, b) => (Number(q[b]) || 0) - (Number(q[a]) || 0)); };
    const peor = res.slice(), mejor = res.slice();
    faltan.forEach(i => { const o = masJugado(i); peor[i] = o[0]; mejor[i] = o[2]; });
    escenarios.push(peor, mejor);
  }
  const plenoOk = plenoRes && plenoRes.l && plenoRes.v ? plenoRes : null;
  const ests = escenarios.map(r => estimarUno(J, r, plenoOk));
  const cats = {};
  for (const c of Object.keys(ests[0].cats)) {
    const ps = ests.map(e => e.cats[c].premio), as = ests.map(e => e.cats[c].acert);
    cats[c] = { min: Math.min(...ps), max: Math.max(...ps), acertMin: Math.min(...as), acertMax: Math.max(...as), sinAcertante: ests.every(e => e.cats[c].sinAcertante), minimo: ests.some(e => e.cats[c].minimo), sinPremio: ests.some(e => e.cats[c].sinPremio) };
  }
  return { cats, rango: faltan.length > 0, faltan: faltan.length, aprox: ests[0].aprox, N: ests[0].N };
}
function premiosPunto(est, cual) { const o = {}; for (const c in est.cats) o[c] = est.cats[c][cual]; return o; }
function calcPremio(e, premios) {
  if (!e || !premios) return null;
  let t = 0;
  for (const x of e.hits) {
    if (x === 14 && e.plenoOk) t += Number(premios["15"] || 0);
    else if (x >= 10) t += Number(premios[String(x)] || 0);
  }
  return round2(t);
}

/* ---------- diagnóstico: registro breve de sesión (solo en este móvil) ---------- */
function diag(ev) {
  try {
    const k = "pena-diag", a = JSON.parse(localStorage.getItem(k) || "[]");
    a.push(new Date().toISOString().slice(5, 19).replace("T", " ") + " " + ev); localStorage.setItem(k, JSON.stringify(a.slice(-40)));
  } catch (e) { }
}
function informeDiag() {
  let a = []; try { a = JSON.parse(localStorage.getItem("pena-diag") || "[]"); } catch (e) { a = ["(sin almacenamiento: " + e.name + ")"]; }
  const pwa = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone ? "app instalada" : "navegador";
  return [`Quiniela · ${(VERSION_APP.match(/v=(\d+)/) || [])[1] || "?"} · ${pwa}`, navigator.userAgent, ...a].join("\n");
}
/* ---------- capa de datos ---------- */
const toRow = r => ({ ...r, resultados: r.resultados || null, pleno_res: r.pleno_res || null, premio: r.premio == null ? null : Number(r.premio), coste: r.coste == null ? COSTE : Number(r.coste), fecha: r.fecha ? String(r.fecha).slice(0, 10) : "" });
const CAMPOS = ["temporada", "jornada", "fecha", "jugador", "estado", "partidos", "pleno", "resultados", "pleno_res", "aciertos", "premio", "coste", "nota", "cambios"];
const bodyOf = r => { const b = {}; for (const k of CAMPOS) if (k in r) b[k] = r[k] === "" && k === "fecha" ? null : r[k]; return b; };

const Real = {
  sb: null,
  init() {
    this.sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true } });
    this.sb.auth.onAuthStateChange(ev => { if (ev !== "INITIAL_SESSION") diag("auth " + ev); });
  },
  async session() { const { data, error } = await this.sb.auth.getSession(); if (error) diag("sesion error " + (error.name || "") + " " + (error.status || "") + " " + (error.message || "").slice(0, 80)); if (error && !data.session && (error.name === "AuthRetryableFetchError" || !error.status)) throw error; return data.session; },  // error de red: no es «sin sesión»
  async login(usuario, pass) {
    const u = usuario.trim().toLowerCase();
    const email = u.includes("@") ? u : `${u}@${CFG.dominio}`;
    const { error } = await this.sb.auth.signInWithPassword({ email, password: pass });
    if (error) throw error;
  },
  async logout() { await this.sb.auth.signOut(); },
  async cambiarPass(p) { const { error } = await this.sb.auth.updateUser({ password: p }); if (error) throw error; },
  async cargar() {
    const ses = await this.session();
    if (!ses) { const e = new Error("sin sesión"); e.sinSesion = true; throw e; }
    const [j, q] = await Promise.all([
      this.sb.from("jugadores").select("nombre,usuario,orden,admin,user_id").order("orden"),
      this.sb.from("quinielas").select("*").eq("temporada", TEMP).order("jornada")
    ]);
    if (j.error) throw j.error; if (q.error) throw q.error;
    const me = j.data.find(x => x.user_id && ses && x.user_id === ses.user.id);
    return {
      jugadores: j.data.map(x => ({ nombre: x.nombre, usuario: x.usuario, orden: x.orden, admin: x.admin, vinculado: !!x.user_id })),
      quinielas: q.data.map(toRow), yo: me ? me.nombre : null
    };
  },
  async guardar(r) {
    const b = bodyOf(r); b.actualizada = new Date().toISOString();
    const res = r.id ? await this.sb.from("quinielas").update(b).eq("id", r.id).select().single()
      : await this.sb.from("quinielas").insert(b).select().single();
    if (res.error) throw res.error;
    return toRow(res.data);
  },
  async borrar(r) { const { error } = await this.sb.from("quinielas").delete().eq("id", r.id); if (error) throw error; },
  suscribir(cb) {
    try { this.sb.channel("quinielas").on("postgres_changes", { event: "*", schema: "public", table: "quinielas" }, cb).subscribe(); } catch (e) { }
  }
};

const Demo = {
  yo: null,
  jug: [{ nombre: "CHONCHA", usuario: "choncha", orden: 1, admin: true, vinculado: true }, { nombre: "FEDE", usuario: "fede", orden: 2, admin: false, vinculado: true }, { nombre: "QUINO", usuario: "quino", orden: 3, admin: false, vinculado: true }],
  q: [[3, "2026-08-30", "CHONCHA", 12, 25.68], [4, "2026-09-06", "FEDE", 9, 0], [5, "2026-09-13", "QUINO", 8, 0], [6, "2026-09-16", "CHONCHA", 7, 0], [7, "2026-09-20", "FEDE", 10, 0], [8, "2026-10-11", "QUINO", 12, 3.91], [9, "2026-10-18", "CHONCHA", 12, 12.79]]
    .map(([j, f, p, a, pr], i) => ({ id: i + 1, temporada: TEMP, jornada: j, fecha: f, jugador: p, estado: "escrutada", aciertos: a, premio: pr, coste: COSTE, cambios: [], partidos: null, pleno: null, resultados: null, pleno_res: null, nota: null })),
  init() { }, async session() { return this.yo ? { demo: true } : null; },
  async login(u) { const n = this.jug.find(x => x.usuario === u.trim().toLowerCase()); if (!n) throw new Error("Invalid login credentials"); this.yo = n.nombre; },
  async logout() { this.yo = null; }, async cambiarPass() { },
  async cargar() { return { jugadores: clone(this.jug), quinielas: clone(this.q), yo: this.yo }; },
  async guardar(r) { const b = bodyOf(r); if (r.id) { const i = this.q.findIndex(x => x.id === r.id); this.q[i] = { ...this.q[i], ...b }; return clone(this.q[i]); } if (this.q.some(x => x.jornada === b.jornada)) throw { code: "23505" }; const n = { ...b, id: Date.now() }; this.q.push(n); return clone(n); },
  async borrar(r) { this.q = this.q.filter(x => x.id !== r.id); }, suscribir() { }
};
const API = DEMO ? Demo : Real;

/* ---------- estado ---------- */
const S = { fase: "carga", yo: null, jugadores: [], rows: [], jornadas: {}, tab: "jornada", newForm: null, msg: null, loginErr: null, busy: false, autoHecho: new Set() };
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; });

const P = id => S.jugadores.find(p => p.nombre === id) || { nombre: id, usuario: String(id).toLowerCase(), orden: 9 };
const pname = id => { const u = P(id).usuario || ""; return u.charAt(0).toUpperCase() + u.slice(1); };
const orden = () => S.jugadores.slice().sort((a, b) => a.orden - b.orden).map(p => p.nombre);
const soyAdmin = () => !!(S.yo && P(S.yo).admin);
const puedoEscribir = jug => !!S.yo && (jug === S.yo || (soyAdmin() && !P(jug).vinculado));
const playerDot = (id, label) => h("span", { class: "chip p-" + id }, h("span", { class: "dot" }, pname(id)[0]), label ?? pname(id));

/* Con calendario de la peña (data/calendario.json): cada jornada tiene fecha y jugador fijos.
   La próxima es la primera del calendario sin quiniela cuyo domingo no haya pasado. */
const isoHoy = (dias = 0) => { const d = new Date(); d.setDate(d.getDate() + dias); return ymd(d).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3"); };
const calDe = j => (S.cal || []).find(c => c.jornada === Number(j)) || null;
function turno(rows) {
  if (S.cal && S.cal.length) {
    const jugadas = new Set(rows.map(r => r.jornada)), desde = isoHoy(-1);
    const c = S.cal.find(x => !jugadas.has(x.jornada) && x.fecha >= desde);
    return { cal: true, fin: !c, next: c ? c.jugador : null, jornada: c ? c.jornada : null, fecha: c ? c.fecha : "", abiertas: rows.filter(r => r.estado !== "escrutada"), last: rows[rows.length - 1] };
  }
  const ord = orden();
  const last = rows[rows.length - 1];
  const next = last ? ord[(ord.indexOf(last.jugador) + 1) % ord.length] : ord[0];
  let fecha = "";
  if (last && last.fecha) { const d = new Date(last.fecha + "T12:00:00"); d.setDate(d.getDate() + 7); fecha = d.toISOString().slice(0, 10); }
  return { next, jornada: last ? last.jornada + 1 : 1, fecha, abiertas: rows.filter(r => r.estado !== "escrutada"), last };
}

/* ---------- arranque ---------- */
async function arrancar() {
  try { API.init(); } catch (e) { S.fase = "error"; S.msg = "No se pudo conectar. Revisa config.js."; render(); return; }
  cargarJornadas();
  let ses = await API.session().catch(() => undefined);
  if (ses === undefined) { await new Promise(r => setTimeout(r, 2000)); ses = await API.session().catch(() => undefined); }
  diag("inicio " + (ses ? "con sesión" : ses === null ? "SIN sesión" : "sesión desconocida (red)"));
  if (ses === null) { S.fase = "login"; render(); return; }
  await entrar();
}
async function entrar(intento = 0) {
  S.fase = "carga"; render();
  try {
    await recargar();
    if (!S.yo && !DEMO) { diag("sin jugador asociado"); S.fase = "login"; S.loginErr = "Tu usuario no está asociado a ningún jugador de la peña. Avisa a Choncha."; await API.logout(); render(); return; }
    S.fase = "app"; render();
    API.suscribir(() => programarRecarga());
    iniciarDirecto();
    autoEscrutinio();
  } catch (e) {
    // Al despertar el móvil la conexión o la renovación de la sesión pueden tardar unos segundos: se reintenta
    // antes de pedir usuario y contraseña, y nunca se cierra la sesión por un fallo de conexión.
    diag("carga fallida " + ((e && (e.message || e.code)) || "").slice(0, 80));
    const ses = await API.session().catch(() => undefined);
    if (ses === null) { S.fase = "login"; S.loginErr = null; render(); return; }
    if (intento < 4) { setTimeout(() => entrar(intento + 1), 1500 * (intento + 1)); return; }
    S.fase = "error"; S.msg = "No se pudieron cargar los datos. Comprueba la conexión y vuelve a abrir la app."; render();
  }
}
async function recargar() {
  const d = await API.cargar();
  S.jugadores = d.jugadores; S.rows = d.quinielas.sort((a, b) => a.jornada - b.jornada); S.yo = d.yo;
}
let tRecarga = null;
function programarRecarga() { clearTimeout(tRecarga); tRecarga = setTimeout(async () => { try { await recargar(); render(); autoEscrutinio(); } catch (e) { } }, 400); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.fase === "app") { programarRecarga(); cargarJornadas(); } });

async function cargarJornadas() {
  try {
    const idx = await fetch("data/jornadas.json", { cache: "no-cache" }).then(r => r.json());
    const lista = (idx.jornadas || []).filter(j => j.temporada === TEMP);
    const docs = await Promise.all(lista.map(j => fetch(`data/${j.id}.json`, { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null)));
    const m = {}; docs.filter(Boolean).forEach(d => m[d.jornada] = d);
    S.jornadas = m;
    try { const cal = await fetch("data/calendario.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null); if (cal && cal.temporada === TEMP) S.cal = (cal.jornadas || []).slice().sort((a, b) => a.jornada - b.jornada); } catch (e) { }
    if (S.fase === "app") { render(); autoEscrutinio(); actualizarDirecto(); }
  } catch (e) { }
}

/* Cuando ya hay resultados (y premios) oficiales, la quiniela se escruta sola */
let autoCorriendo = false;
async function autoEscrutinio() {
  if (autoCorriendo || S.fase !== "app") return; autoCorriendo = true;
  try {
    for (const r of S.rows) {
      const J = S.jornadas[r.jornada];
      if (!J || !J.resultados || !r.partidos || !puedoEscribir(r.jugador)) continue;
      if (J.resultados.filter(Boolean).length !== NPART) continue;
      const necesitaRes = JSON.stringify(r.resultados || []) !== JSON.stringify(J.resultados) || (J.plenoRes && JSON.stringify(r.pleno_res || {}) !== JSON.stringify(J.plenoRes));
      const necesitaPremio = r.premio == null && !!J.premios;
      const clave = r.id + ":" + necesitaRes + necesitaPremio;
      if ((!necesitaRes && !necesitaPremio) || S.autoHecho.has(clave)) continue;
      S.autoHecho.add(clave);
      const d = clone(r);
      d.resultados = J.resultados.slice(); if (J.plenoRes) d.pleno_res = { ...J.plenoRes };
      const e = escrutar(d); if (!e) continue;
      const en = new Date().toISOString(); const log = [...(r.cambios || [])];
      if (necesitaRes || r.aciertos == null) { d.aciertos = aciertosPena(d, e); log.push({ en, campo: "aciertos", de: r.aciertos ?? null, a: d.aciertos, auto: true }); }
      if (J.premios && r.premio == null) { d.premio = calcPremio(e, J.premios); log.push({ en, campo: "premio", de: null, a: d.premio, auto: true }); }
      d.estado = J.premios ? "escrutada" : (r.estado === "borrador" ? "sellada" : r.estado);
      d.cambios = log.slice(-40);
      try { await API.guardar(d); toast(`Jornada ${r.jornada} escrutada: ${fmtAc(d.aciertos)} aciertos`); } catch (err) { }
    }
    await recargar(); render();
  } finally { autoCorriendo = false; }
}

/* ---------- pantallas ---------- */
const TABS = [["jornada", "Jornada"], ["ranking", "Ranking"], ["historico", "Histórico"], ["reparto", "Reparto"]];
function render() {
  const app = document.getElementById("app");
  if (S.fase === "carga") { app.replaceChildren(h("div", { class: "login" }, h("p", { class: "muted" }, "Cargando la peña…"))); return; }
  if (S.fase === "error") { app.replaceChildren(h("div", { class: "login" }, h("div", { class: "card" }, h("h2", null, "Algo no va bien"), h("p", null, S.msg), h("button", { class: "btn go", onclick: () => location.reload() }, "Reintentar")))); return; }
  if (S.fase === "login") { app.replaceChildren(vistaLogin()); return; }

  const head = h("header", { class: "top" },
    h("div", { class: "brand" }, h("span", { class: "label" }, `${CFG.nombrePena || "La Peña"} · Temporada ${TEMP}`), h("h1", null, "Quiniela de la Peña")),
    h("div", { class: "who" }, S.yo ? playerDot(S.yo) : null, h("button", { class: "menu-btn", onclick: abrirMenu, "aria-label": "Abrir menú" }, "Menú")));
  const tabs = h("nav", { class: "tabs", role: "tablist" }, TABS.map(([k, l]) => h("button", { class: "tab", role: "tab", "aria-selected": S.tab === k ? "true" : "false", onclick: () => { S.tab = k; render(); window.scrollTo(0, 0); } }, l)));
  const parts = [];
  if (DEMO) parts.push(h("div", { class: "note" }, "Modo demostración: los cambios no se guardan. Cuando rellenes config.js con los datos de Supabase, la app funcionará de verdad."));
  if (S.msg) parts.push(h("div", { class: "note row spread" }, h("span", null, S.msg), h("button", { class: "link", onclick: () => { S.msg = null; render(); } }, "Cerrar")));
  const rows = S.rows.map(conEscrutinio);
  if (S.tab === "jornada") parts.push(...vistaJornada(rows));
  if (S.tab === "ranking") parts.push(...vistaRanking(rows));
  if (S.tab === "historico") parts.push(...vistaHistorico(rows));
  if (S.tab === "reparto") parts.push(...vistaReparto(rows));
  app.replaceChildren(h("div", { class: "wrap" }, head, tabs, h("main", { class: "stack", style: "gap:16px" }, parts)));
}

function vistaLogin() {
  let u = "", p = "";
  const go = async ev => {
    ev.preventDefault();
    if (!u.trim() || !p && !DEMO) { S.loginErr = "Escribe tu usuario y tu contraseña."; render(); return; }
    S.busy = true; S.loginErr = null; render();
    try { await API.login(u, p); S.busy = false; await entrar(); }
    catch (e) { S.busy = false; S.loginErr = /invalid/i.test(e && e.message || "") ? "Usuario o contraseña incorrectos." : "No se pudo entrar. Comprueba la conexión."; render(); }
  };
  return h("div", { class: "login" }, h("form", { class: "card", onsubmit: go },
    h("div", { class: "slip", "aria-hidden": "true" }, h("span", { class: "on" }, "1"), h("span", null, "X"), h("span", { class: "on" }, "2")),
    h("div", { class: "stack", style: "gap:4px" }, h("span", { class: "label" }, CFG.nombrePena || "La Peña"), h("h1", null, "Quiniela de la Peña")),
    h("p", { class: "muted" }, DEMO ? "Demostración: escribe choncha, fede o quino y cualquier contraseña." : "Entra con tu nombre de usuario (choncha, fede o quino) y tu contraseña."),
    h("label", null, h("span", { class: "label" }, "Usuario"), h("input", { id: "u", autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", placeholder: "fede", oninput: e => u = e.target.value })),
    h("label", null, h("span", { class: "label" }, "Contraseña"), h("input", { id: "p", type: "password", autocomplete: "current-password", oninput: e => p = e.target.value })),
    S.loginErr ? h("div", { class: "err" }, S.loginErr) : null,
    h("button", { class: "btn go block", type: "submit", disabled: S.busy }, S.busy ? "Entrando…" : "Entrar"),
    h("p", { class: "small muted" }, "¿Has olvidado la contraseña? Pídele a Choncha que te ponga una nueva."),
    DEMO ? null : h("button", { type: "button", class: "link small", onclick: async () => {
      const t = informeDiag();
      try { await navigator.clipboard.writeText(t); toast("Informe copiado: pégalo en WhatsApp a Choncha"); }
      catch (e) { location.href = "https://wa.me/?text=" + encodeURIComponent(t); }
    } }, "¿Te ha vuelto a pedir la contraseña sin motivo? Copia este informe y mándaselo a Choncha")));
}

/* ---------- pestaña Jornada ---------- */
/* Lista compacta de partidos, al estilo de las apps de quinielas:
   nº · local marcador visitante · pronóstico jugado · estado · signo real */
/* Nombres cortos para que cada partido quepa en una línea */
function nombreCorto(n) {
  let s = String(n || "").trim(); const fem = /\(F\)/i.test(s); s = s.replace(/\s*\(F\)\s*/i, "");
  const fijos = { "rayo vallecano": "Rayo", "at. madrid": "Atlético", "atlético de madrid": "Atlético", "atletico madrid": "Atlético", "athletic club": "Athletic", "real sociedad": "Real Soc.", "real madrid": "Madrid", "real betis": "Betis", "r. oviedo": "Oviedo", "real oviedo": "Oviedo", "deportivo": "Depor", "deportivo la coruña": "Depor", "celta de vigo": "Celta", "barcelona": "Barça", "real zaragoza": "Zaragoza", "real valladolid": "Valladolid", "sporting de gijón": "Sporting", "badalona women": "Badalona", "madrid cff": "M. CFF", "ud las palmas": "Las Palmas", "logroño": "Logroño", "tenerife": "Tenerife", "deportivo alavés": "Alavés" };
  s = fijos[s.toLowerCase()] || s.replace(/^Real /, "R. ");
  return fem ? [s, h("sup", { class: "lp-f" }, "F")] : s;
}
function horaCorta(s) {
  if (!s) return ""; const [d, t] = String(s).split(" "); const dt = new Date(d + "T12:00:00");
  const dia = dt.toLocaleDateString("es-ES", { weekday: "short" }).replace(".", "");
  return `${dia.charAt(0).toUpperCase() + dia.slice(1)} ${t || ""}`.trim();
}
function listaPartidos(J, r) {
  const L = S.live[J.jornada];
  const jugado = i => r && r.partidos ? normSigns(r.partidos[i].signos) : (J.partidos[i].sugerido || "");
  const fila = (n, p, it, signoOf, jug, real) => {
    const fin = real != null && (it ? it.estado === "post" : true);
    const vivo = it && it.estado === "in";
    const estado = vivo ? h("span", { class: "lp-est vivo" }, it.descanso ? "Descanso" : (it.detalle || "En juego"))
      : fin ? h("span", { class: "lp-est" }, "Final") : h("span", { class: "lp-est" }, "");
    const [dia, hh] = horaCorta(p.hora).split(" ");
    const centro = it && it.marcador ? h("span", { class: "lp-marc" + (vivo ? " vivo" : "") }, `${it.gh}-${it.ga}`)
      : fin && real ? h("span", { class: "lp-marc" }, "–") : h("span", { class: "lp-hora" }, h("span", null, dia), h("span", null, hh));
    const ok = real ? signoOf(real, jug) : null;
    return h("div", { class: "lp-row click" + (vivo ? " en-juego" : ""), tabindex: "0", title: "Ver goles y estadísticas", onclick: () => abrirFicha(J, n - 1), onkeydown: e => { if (e.key === "Enter") abrirFicha(J, n - 1); } },
      h("span", { class: "lp-n" }, n),
      h("span", { class: "lp-loc", title: p.local }, nombreCorto(p.local)), centro, h("span", { class: "lp-vis", title: p.visitante }, nombreCorto(p.visitante)),
      h("span", { class: "lp-jug" }, jug || "·"),
      estado,
      h("span", { class: "lp-real" + (real ? (ok ? " ok" : " ko") + (vivo ? " prov" : "") : "") }, real || ""));
  };
  const rows = J.partidos.map((p, i) => {
    const it = L && L.items[i];
    const real = (J.resultados && J.resultados[i]) || (it && it.signo) || null;
    return fila(i + 1, p, J.resultados ? null : it, (x, jug) => jug.includes(x), jugado(i), real);
  });
  const pl = J.pleno, ip = L && L.pleno;
  const jugPl = r && r.pleno && r.pleno.l ? `${r.pleno.l}-${r.pleno.v}` : pl.l ? `${pl.l}-${pl.v}` : "";
  const realPl = J.plenoRes ? `${J.plenoRes.l}-${J.plenoRes.v}` : (ip && ip.goles ? `${ip.goles.l}-${ip.goles.v}` : null);
  rows.push(fila(15, pl, J.plenoRes ? null : ip, (x, jug) => x === jug, jugPl, realPl));
  const quien = r ? `Pronóstico jugado: el boleto de ${pname(r.jugador)}` : conPronostico(J) ? "Pronóstico: el boleto propuesto por la app" : "Pronóstico de la app: pendiente";
  return h("section", { class: "card stack" },
    h("div", { class: "row spread" }, h("h2", null, `Partidos · Jornada ${J.jornada}`), h("span", { class: "small muted" }, quien)),
    h("div", { class: "lp-head" }, h("span", null, "Nº"), h("span", { class: "lp-h-partido" }, "Partido"), h("span", null, "Jug."), h("span", null, "Estado"), h("span", null, "Real")),
    h("div", { class: "lp" }, rows),
    h("p", { class: "small muted" }, "Toca un partido para ver goles, tarjetas, estadísticas, forma y clasificación. El signo real sale en verde si entra en el pronóstico jugado y en rojo si no. Mientras se juega, es provisional (con borde discontinuo)."));
}
function vistaJornada(rows) {
  const t = turno(rows); const out = [];
  // Lo primero, la lista de partidos de la jornada en curso
  { const r1 = t.abiertas[0]; const J1 = r1 ? S.jornadas[r1.jornada] : null;
    const Jx = J1 || S.jornadas[t.jornada]; if (Jx) out.push(listaPartidos(Jx, r1 && r1.partidos ? r1 : null)); }
  for (const r of t.abiertas) {
    const J = S.jornadas[r.jornada];
    const empezada = J && J.cierre && new Date(J.cierre) < new Date();
    out.push(h("section", { class: "card stack" },
      h("div", { class: "row spread" },
        h("div", { class: "row" }, h("h2", null, `Jornada ${r.jornada}`), h("span", { class: "pill st-" + r.estado }, r.estado)),
        h("div", { class: "row" }, playerDot(r.jugador), h("span", { class: "muted small" }, fdate(r.fecha)))),
      r.estado === "borrador" && empezada ? h("div", { class: "note" }, "La jornada ya ha empezado y este boleto sigue en borrador. Si ya lo sellaste, márcalo como sellado.") : null,
      r.estado === "sellada" && !(J && J.resultados) ? h("p", { class: "muted small" }, "Cuando estén los resultados oficiales, la app la escruta sola y apunta el premio.") : null,
      r.partidos ? boletoVista(r, true) : h("p", { class: "muted" }, "Todavía sin partidos."),
      r.partidos && J ? queNecesitas(r, J) : null,
      h("div", { class: "row" }, h("button", { class: "btn", onclick: () => abrirQuiniela(r) }, puedoEscribir(r.jugador) ? (r.estado === "borrador" ? "Seguir rellenando" : "Ver o corregir") : "Ver detalle"))));
  }
  // próxima quiniela
  if (t.cal) {
    const jOpen = (t.abiertas[0] || {}).jornada, Jo = S.jornadas[jOpen];
    if (Jo && jOpen !== t.jornada) out.push(tarjetaPronostico(Jo));            // la jornada en juego, con sus resultados
    out.push(...proximaCalendario(t));
    const Jn = jornadaSiguiente(t);
    if (Jn) { if (t.abiertas.length) out.push(listaPartidos(Jn, null)); out.push(tarjetaPronostico(Jn)); }   // la siguiente, ya visible
    else if (!Jo) out.push(...pronosticoActual(t));
    return out;
  }
  const libre = !P(t.next).vinculado;
  const opciones = orden().filter(n => n === S.yo || (soyAdmin() && !P(n).vinculado));
  const key = t.jornada + t.next;
  if (!S.newForm || S.newForm._k !== key) {
    const J = S.jornadas[t.jornada];
    S.newForm = { _k: key, jornada: t.jornada, fecha: (J && J.fecha) || t.fecha, jugador: opciones.includes(t.next) ? t.next : (opciones[0] || t.next) };
  }
  const nf = S.newForm;
  const meToca = t.next === S.yo || (soyAdmin() && libre);
  out.push(h("section", { class: "card stack p-" + t.next },
    h("div", { class: "turn" }, h("div", { class: "big" }, pname(t.next)[0]),
      h("div", null, h("div", { class: "label" }, "Próxima quiniela"), h("h2", null, t.next === S.yo ? "Te toca a ti" : `Le toca a ${pname(t.next)}`),
        h("div", { class: "muted small" }, t.last ? `La última fue la jornada ${t.last.jornada} (${pname(t.last.jugador)}).` : "Primera quiniela de la temporada."))),
    meToca ? h("div", { class: "stack" },
      h("div", { class: "fields" },
        h("label", null, h("span", { class: "label" }, "Jornada"), h("input", { id: "nf-j", type: "number", inputmode: "numeric", min: "1", max: "80", value: nf.jornada, oninput: e => nf.jornada = parseInt(e.target.value) || "" })),
        h("label", null, h("span", { class: "label" }, "Fecha"), h("input", { id: "nf-f", type: "date", value: nf.fecha, oninput: e => nf.fecha = e.target.value })),
        opciones.length > 1 ? h("label", null, h("span", { class: "label" }, "Jugador"), h("select", { id: "nf-p", onchange: e => nf.jugador = e.target.value }, opciones.map(n => h("option", { value: n, selected: nf.jugador === n }, pname(n))))) : null),
      h("p", { class: "muted small" }, S.jornadas[nf.jornada] ? "El boleto empieza con el pronóstico ya marcado; cambia lo que quieras." : "Si una jornada no la jugáis, cambia el número: el turno sigue igual."),
      h("div", { class: "row" }, h("button", { class: "btn go", onclick: crearQuiniela }, "Empezar quiniela")))
      : h("p", { class: "muted" }, `Cuando ${pname(t.next)} la rellene, la verás aquí. Mientras tanto puedes mirar el pronóstico.`)));
  return out.concat(pronosticoActual(t));
}
/* «Qué necesitas»: con la jornada empezada, prueba todas las combinaciones de los partidos que faltan
   (o una muestra si faltan muchos), pesadas con las probabilidades del pronóstico, y calcula qué
   probabilidad hay de llegar a cada premio, cuánto se cobraría y qué resultado conviene en cada partido. */
function queNecesitas(r0, J) {
  if (!conPronostico(J) || (J.resultados || []).filter(Boolean).length === NPART) return null;
  const L = S.live[J.jornada];
  const fijo = J.partidos.map((p, i) => (J.resultados && J.resultados[i]) || (L && L.items[i] && L.items[i].estado === "post" && L.items[i].signo) || "");
  const pend = fijo.map((x, i) => x ? -1 : i).filter(i => i >= 0);
  const hechos = NPART - pend.length;
  if (!hechos || !pend.length) return null;
  const prob = i => { const p = J.partidos[i]; const t = (p.p1 + p.pX + p.p2) || 100; return { "1": p.p1 / t, "X": p.pX / t, "2": p.p2 / t }; };
  const conEst = !!(J.estimacion && J.estimacion.recaudacion);
  const cats = ["14", "13", "12", "11", "10"];
  const acc = { w: 0, premioW: 0, cobrarW: 0, cat: {}, porPartido: {} };
  cats.forEach(c => acc.cat[c] = { w: 0, premio: 0 });
  pend.forEach(i => { acc.porPartido[i] = {}; SIGNS.forEach(sg => acc.porPartido[i][sg] = { w: 0, cobra: 0 }); });
  const evaluar = (res, w) => {
    const e = escrutar({ partidos: r0.partidos, pleno: r0.pleno, resultados: res, pleno_res: {} }); if (!e) return;
    let premio = 0;
    if (conEst) { const est = estimarUno(J, res, null); const pr = {}; for (const c of cats) pr[c] = est.cats[c].premio; premio = calcPremio({ ...e, plenoOk: false }, pr) || 0; }
    const cobra = conEst ? premio > 0 : e.best >= 10;
    acc.w += w; acc.premioW += w * premio; if (cobra) acc.cobrarW += w;
    if (e.best >= 10) { const c = acc.cat[String(Math.min(e.best, 14))]; c.w += w; if (premio > 0) { c.paid = (c.paid || 0) + w; c.premio += w * premio; } }
    pend.forEach(i => { const o = acc.porPartido[i][res[i]]; o.w += w; if (cobra) o.cobra += w; });
  };
  if (pend.length <= 8) {
    const rec = (k, res, w) => { if (k === pend.length) { evaluar(res, w); return; } const pr = prob(pend[k]); for (const sg of SIGNS) { res[pend[k]] = sg; rec(k + 1, res, w * pr[sg]); } };
    rec(0, fijo.slice(), 1);
  } else {
    for (let n = 0; n < 4000; n++) { const res = fijo.slice(); pend.forEach(i => { const pr = prob(i), u = Math.random(); res[i] = u < pr["1"] ? "1" : u < pr["1"] + pr["X"] ? "X" : "2"; }); evaluar(res, 1); }
  }
  if (!acc.w) return null;
  const pc = x => { const v = 100 * x / acc.w; return v < 0.5 && v > 0 ? "<1 %" : Math.round(v) + " %"; };
  const ahora = (() => { const d = { ...r0, resultados: fijo }; const e = escrutar({ ...d, pleno_res: {} }); return { base: partidosDentro(d), best: e ? e.best : 0 }; })();
  const enJuego = pend.filter(i => L && L.items[i] && L.items[i].estado === "in").length;
  const filas = cats.map(c => { const o = acc.cat[c]; if (!o.w) return null;
    return h("tr", null, h("td", null, c + " aciertos"), h("td", { class: "num" }, pc(o.w)), conEst ? h("td", { class: "num" }, !o.paid || o.paid < o.w / 2 ? "sin premio" : "≈ " + eur(o.premio / o.paid)) : null); }).filter(Boolean);
  const partidos = pend.map(i => { const p = J.partidos[i], jug = normSigns(r0.partidos[i].signos), pp = acc.porPartido[i];
    const mejor = SIGNS.slice().sort((a, b) => (pp[b].w ? pp[b].cobra / pp[b].w : 0) - (pp[a].w ? pp[a].cobra / pp[a].w : 0))[0];
    return h("div", { class: "qn-p" }, h("span", { class: "qn-n" }, i + 1), h("span", { class: "qn-m" }, `${p.local} – ${p.visitante}`, L && L.items[i] && L.items[i].estado === "in" ? h("span", { class: "live-pill pill", style: "margin-left:6px" }, L.items[i].marcador) : null),
      h("span", { class: "qn-s" }, SIGNS.map(sg => h("span", { class: "qn-sg" + (jug.includes(sg) ? " jug" : "") + (sg === mejor ? " mejor" : ""), title: `Si sale ${sg}: ${pp[sg].w ? Math.round(100 * pp[sg].cobra / pp[sg].w) : 0} % de cobrar` },
        h("b", null, sg), h("small", null, pp[sg].w ? Math.round(100 * pp[sg].cobra / pp[sg].w) + "%" : "–"))))); });
  return h("div", { class: "estim stack" },
    h("div", { class: "row spread" }, h("h3", null, "Qué necesitas"), h("span", { class: "small muted" }, `${hechos} terminados · faltan ${pend.length}`)),
    h("p", { class: "small" }, `Ahora llevas ${ahora.base} aciertos (mejor columna ${ahora.best}). Como mucho puedes llegar a ${ahora.base + pend.length}. `,
      h("b", null, `Probabilidad de cobrar premio: ${pc(acc.cobrarW)}.`)),
    filas.length ? h("div", { class: "tw" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Llegar a"), h("th", { class: "num" }, "Prob."), conEst ? h("th", { class: "num" }, "Cobrarías") : null)), h("tbody", null, filas))) : null,
    h("span", { class: "label" }, "Lo que te conviene en cada partido que falta"),
    h("div", { class: "stack", style: "gap:4px" }, partidos),
    h("p", { class: "small muted" }, "En cada signo, la probabilidad de cobrar si sale ese resultado. En negro, los signos de tu boleto; en verde, el que más te conviene. Calculado con las probabilidades del pronóstico" +
      (enJuego ? "; los partidos en juego cuentan como pendientes, sin tener en cuenta el marcador actual" : "") + (conEst ? " y la estimación de premios." : ". Los premios en euros aparecerán cuando se publique la recaudación.")));
}
/* El boleto que propuso la app para una jornada, escrutado con los resultados oficiales o, si aún no hay, con los del directo */
function escrutinioApp(J) {
  if (!J || !J.partidos || !conPronostico(J)) return null;
  const L = J.resultados ? null : S.live[J.jornada];
  const resultados = J.resultados || (L ? L.items.map(x => (x && x.signo) || "") : null);
  if (!resultados || !resultados.some(Boolean)) return null;
  const q = { partidos: J.partidos.map(p => ({ signos: p.sugerido })), pleno: J.pleno, resultados, pleno_res: J.plenoRes || (L && L.pleno && L.pleno.goles) || {} };
  const e = escrutar(q); if (!e) return null;
  return { e, base: aciertosPena(q, e), oficial: !!J.resultados, premio: J.resultados && J.premios && e.completo ? calcPremio(e, J.premios) : null };
}
function tarjetaEstimacion(J) {
  if (!J.estimacion || !J.estimacion.recaudacion || J.premios) return null;
  const L = J.resultados ? null : S.live[J.jornada];
  const res = J.resultados || (L ? L.items.map(x => (x && x.signo) || "") : Array(NPART).fill(""));
  const plenoRes = J.plenoRes || (L && L.pleno && L.pleno.goles) || null;
  const est = estimarPremios(J, res, plenoRes);
  const datos = `Recaudación ${eur(J.estimacion.recaudacion)}` + (J.estimacion.bote ? ` · bote del Pleno al 15 ${eur(J.estimacion.bote)}` : "") + ` · ${Math.round(J.estimacion.recaudacion / (J.estimacion.precioApuesta || 0.75)).toLocaleString("es-ES")} apuestas`;
  const head = h("div", { class: "row spread" }, h("h3", null, "Estimación de premios"), h("span", { class: "small muted" }, datos));
  if (!est) return null;
  const fmtA = (a, b) => { const r = x => x < 1 ? (x < 0.05 ? "0" : "<1") : Math.round(x).toLocaleString("es-ES"); return r(a) === r(b) ? r(a) : `${r(a)}–${r(b)}`; };
  const fmtP = (a, b) => Math.abs(a - b) < 0.005 ? eur(a) : `${eur(a)} – ${eur(b)}`;
  const nombres = { "15": "Pleno al 15", "14": "14 aciertos", "13": "13 aciertos", "12": "12 aciertos", "11": "11 aciertos", "10": "10 aciertos" };
  const filas = ["15", "14", "13", "12", "11", "10"].filter(c => est.cats[c]).map(c => { const o = est.cats[c];
    return h("tr", null, h("td", null, nombres[c]), h("td", { class: "num" }, fmtA(o.acertMin, o.acertMax)),
      h("td", { class: "num" }, h("b", null, fmtP(Math.min(o.min, o.max), o.max)), o.sinAcertante ? h("span", { class: "muted small" }, " si hay acertante") : null, o.minimo ? h("span", { class: "muted small" }, " (mínimo)") : null, o.sinPremio ? h("span", { class: "muted small" }, " (si no llega a 1,50 €, no se paga)") : null)); });
  const titulo = J.resultados ? "Con los resultados oficiales, a falta de que Loterías publique los premios." : est.rango ? (est.faltan <= 7 ? `Mínimo y máximo de cada premio probando todas las combinaciones de los ${est.faltan} partido${est.faltan > 1 ? "s" : ""} sin resultado. Los partidos en juego cuentan con su marcador actual.` : `Horquilla con ${est.faltan} partidos sin resultado: del peor caso (salen los signos más apostados) al mejor (salen los menos apostados). Los partidos en juego cuentan con su marcador actual.`) : "Si acabara ahora, con los marcadores en directo.";
  return h("div", { class: "estim stack" }, head, h("p", { class: "small muted" }, titulo),
    h("div", { class: "tw" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Categoría"), h("th", { class: "num" }, "Acertantes"), h("th", { class: "num" }, "Premio estimado"))), h("tbody", null, filas))),
    h("p", { class: "small muted" }, est.aprox ? "Estimación aproximada: faltan los porcentajes oficiales de lo que ha apostado la gente y se usan las probabilidades de la app. Orientativa; el premio real lo fija Loterías." : "Calculada con los porcentajes de apuestas publicados por Loterías. Orientativa; el premio real lo fija Loterías."));
}
function lineaApp(J) {
  const a = escrutinioApp(J); if (!a) return null;
  const ac = fmtAc(a.base);
  return h("div", { class: "note" + (a.oficial ? " good" : "") + " small" }, h("b", null, "Boleto de la app: "),
    a.oficial ? `${ac} aciertos` + (a.premio != null ? ` · habría cobrado ${eur(a.premio)}` : "") : `si acabara ahora, ${ac} aciertos (${a.e.n}/14 con marcador)`);
}
function pronosticoActual(t) {
  const jn = (t.abiertas[0] || {}).jornada;
  const J = S.jornadas[jn] || S.jornadas[t.jornada] || S.jornadas[Math.max(0, ...Object.keys(S.jornadas).map(Number))];
  return J ? [tarjetaPronostico(J)] : [];
}
/* Una jornada puede tener ya los partidos pero aún no el pronóstico (sale dos días después de acabar la anterior) */
const conPronostico = J => !!J && J.pronostico !== false && J.partidos.every(p => p.p1 != null && p.sugerido);
/* La jornada siguiente se enseña cuando la anterior ya está sellada (no en borrador) */
const anteriorSellada = t => !t.abiertas.some(r => r.estado === "borrador");
function jornadaSiguiente(t) { return t.jornada && anteriorSellada(t) ? S.jornadas[t.jornada] || null : null; }
function proximaCalendario(t) {
  if (t.fin) return [h("section", { class: "card stack" }, h("h2", null, "Temporada terminada"), h("p", { class: "muted" }, "No quedan jornadas en el calendario de la peña."))];
  const key = "cal" + t.jornada;
  if (!S.newForm || S.newForm._k !== key) S.newForm = { _k: key, jornada: t.jornada, fecha: t.fecha, jugador: t.next };
  const nf = S.newForm;
  const meToca = puedoEscribir(t.next);
  const sig = S.cal.filter(c => c.jornada > t.jornada).slice(0, 3);
  const JS = jornadaSiguiente(t);
  return [h("section", { class: "card stack p-" + t.next },
    h("div", { class: "turn" }, h("div", { class: "big" }, pname(t.next)[0]),
      h("div", null, h("div", { class: "label" }, `Próxima quiniela · Jornada ${t.jornada} · ${fdate(t.fecha)}`), h("h2", null, t.next === S.yo ? "Te toca a ti" : `Le toca a ${pname(t.next)}`),
        h("div", { class: "muted small" }, "Turnos según el calendario de la peña. ", sig.length ? "Después: " + sig.map(c => `J${c.jornada} ${pname(c.jugador)}`).join(" · ") + "." : ""))),
    meToca ? h("div", { class: "stack" },
      !anteriorSellada(t) ? h("p", { class: "muted small" }, `Verás los partidos de tu jornada en cuanto ${pname((t.abiertas.find(r => r.estado === "borrador") || {}).jugador)} selle la suya.`)
        : h("p", { class: "muted small" }, conPronostico(JS) ? "El boleto empieza con el pronóstico ya marcado; cambia lo que quieras."
          : JS ? `Los partidos ya están. El pronóstico saldrá ${JS.pronosticoDesde ? "el " + fdate(JS.pronosticoDesde) : "dos días después de que acabe la jornada anterior"}; puedes empezar el boleto a mano o esperarlo.`
          : "Los partidos de esta jornada aún no están publicados por Loterías; aparecerán aquí en cuanto salgan."),
      anteriorSellada(t) ? h("div", { class: "row" }, h("button", { class: "btn go", onclick: crearQuiniela }, "Empezar quiniela")) : null)
      : h("p", { class: "muted" }, `Cuando ${pname(t.next)} la rellene, la verás aquí.`))];
}

/* ---------- valor: signos que la gente apuesta mucho menos de lo que creemos probable ---------- */
function publicoDe(J, i) {
  const q = J.estimacion && J.estimacion.porcentajes && J.estimacion.porcentajes[i];
  if (q) return { "1": +q["1"], "X": +q["X"], "2": +q["2"] };
  const m = [...String(J.partidos[i].publico || "").matchAll(/([1X2])\s*(\d+)\s*%/g)];
  if (m.length !== 3) return null;
  const o = {}; m.forEach(x => o[x[1]] = +x[2]); return o;
}
function valorJornada(J) {
  const c = [];
  J.partidos.forEach((p, i) => {
    const pub = publicoDe(J, i); if (!pub) return;
    const pr = { "1": p.p1, "X": p.pX, "2": p.p2 };
    for (const s of SIGNS) if (pr[s] >= 20 && pub[s] > 0 && pr[s] / pub[s] >= 1.5) c.push({ i, s, p: pr[s], pub: pub[s], r: pr[s] / pub[s] });
  });
  return c.sort((a, b) => b.r - a.r).slice(0, 3);
}
function tarjetaPronostico(J) {
  if (!conPronostico(J)) return h("section", { class: "card stack" },
    h("div", { class: "stack", style: "gap:2px" },
      h("span", { class: "label" }, `Jornada ${J.jornada}` + (J.jornadaOficial ? ` · nº ${J.jornadaOficial} de Loterías` : "") + (J.cierre ? ` · cierra ${fhora(J.cierre)}` : "")),
      h("h2", null, "Pronóstico")),
    h("p", { class: "muted" }, `El pronóstico de la app saldrá ${J.pronosticoDesde ? "el " + fdate(J.pronosticoDesde) : "dos días después de que acabe la jornada anterior"} y se actualizará cada día hasta el cierre. Mientras tanto ya puedes ver los partidos y tocar cada uno para ver cómo llegan los equipos.`));
  const conf = { alta: "fijo seguro", media: "favorito", baja: "abierto" };
  const res = J.resultados || [];
  const L = J.resultados ? null : S.live[J.jornada];
  const VAL = valorJornada(J);
  const valDe = i => VAL.filter(v => v.i === i);
  const lines = J.partidos.map((p, i) => h("div", { class: "pr click", title: "Ver goles y estadísticas", onclick: ev => { if (!ev.target.closest("a")) abrirFicha(J, i); } },
    h("div", { class: "n" }, i + 1),
    h("div", { class: "m" },
      h("div", null, h("b", null, p.local), " – ", h("b", null, p.visitante), h("span", { class: "muted small" }, "  " + fhora(p.hora))),
      chipDirecto(L && L.items[i]),
      h("div", { class: "bar", "aria-hidden": "true" }, h("i", { class: "b1", style: `width:${p.p1}%` }), h("i", { class: "bx", style: `width:${p.pX}%` }), h("i", { class: "b2", style: `width:${p.p2}%` })),
      h("div", { class: "pct" }, h("span", null, "1 ", h("b", null, p.p1 + "%")), h("span", null, "X ", h("b", null, p.pX + "%")), h("span", null, "2 ", h("b", null, p.p2 + "%")))),
    h("div", { class: "stack", style: "gap:4px;align-items:flex-end" },
      h("div", { class: "signs-mini" }, SIGNS.map(x => h("span", { class: "box" + (p.sugerido.includes(x) ? " on" : "") + (res[i] === x && p.sugerido.includes(x) ? " hit" : "") }, x)),
        res[i] ? [h("span", { class: "sep" }), h("span", { class: "box res on", title: "Resultado" }, res[i])]
          : (L && L.items[i] && L.items[i].signo) ? [h("span", { class: "sep" }), h("span", { class: "box res live " + (p.sugerido.includes(L.items[i].signo) ? "ok" : "ko"), title: "Resultado provisional" }, L.items[i].signo)] : null),
      h("span", { class: "pill cf-" + p.confianza }, conf[p.confianza] || p.confianza)),
    h("div", { class: "sub" }, p.nota, p.publico ? " Apuestas de la gente: " + p.publico + "." : "",
      valDe(i).map(v => h("span", { class: "valor" }, ` Valor en el ${v.s}: lo vemos al ${v.p} % y la gente solo lo apuesta al ${v.pub} %.`)))));
  const pl = J.pleno, plr = J.plenoRes;
  lines.push(h("div", { class: "pr p15 click", title: "Ver goles y estadísticas", onclick: () => abrirFicha(J, NPART) },
    h("div", { class: "n" }, "15"),
    h("div", { class: "m" }, h("div", null, h("b", null, pl.local), " – ", h("b", null, pl.visitante), h("span", { class: "muted small" }, "  " + fhora(pl.hora))), chipDirecto(L && L.pleno), h("span", { class: "label" }, "Pleno al 15")),
    h("div", { class: "signs-mini" }, h("span", { class: "box on" }, pl.l), h("span", { class: "box on" }, pl.v), plr ? [h("span", { class: "sep" }), h("span", { class: "box res on" }, plr.l), h("span", { class: "box res on" }, plr.v)] : null),
    h("div", { class: "sub" }, pl.nota)));
  return h("section", { class: "card stack" },
    h("div", { class: "stack", style: "gap:2px" },
      h("span", { class: "label" }, `Jornada ${J.jornada}` + (J.jornadaOficial ? ` · nº ${J.jornadaOficial} de Loterías` : "") + (J.cierre ? ` · cierra ${fhora(J.cierre)}` : "")),
      h("h2", null, J.resultados ? "Partidos, pronóstico y resultados" : "Partidos y pronóstico")),
    h("p", { class: "small" }, J.resumen),
    h("p", { class: "small muted" }, "Cada barra reparte la probabilidad del 1 (verde), la X (gris) y el 2 (azul). Las casillas negras son el boleto propuesto. Toca un partido para ver goles, estadísticas, forma y clasificación."),
    J.premios ? h("div", { class: "note good small" }, "Premios oficiales por columna: ", ["15", "14", "13", "12", "11", "10"].filter(k => J.premios[k] != null).map(k => `${k === "15" ? "14+P" : k}: ${eur(J.premios[k])}`).join(" · ")) : null,
    L ? avisoDirecto(L) : null,
    VAL.length && !J.resultados ? h("div", { class: "note small" }, h("b", null, "Dónde hay valor: "),
      VAL.map(v => `${v.i + 1}. ${J.partidos[v.i].local} – ${J.partidos[v.i].visitante} (${v.s})`).join(" · "),
      ". Son signos que la gente apuesta mucho menos de lo probable: no hacen el boleto más fácil de acertar, pero si salen el premio se reparte entre menos y paga más. Útiles para decidir un doble dudoso.") : null,
    tarjetaEstimacion(J),
    lineaApp(J),
    h("div", null, lines),
    J.fuentes ? h("div", { class: "small muted" }, "Datos: ", J.fuentes.map((u, i) => [i ? " · " : "", h("a", { href: u, target: "_blank", rel: "noopener", style: "color:inherit" }, new URL(u).hostname.replace("www.", ""))])) : null);
}

function crearQuiniela() {
  const nf = S.newForm; const j = parseInt(nf.jornada);
  if (!j || j < 1) { S.msg = "Pon un número de jornada válido."; render(); return; }
  if (S.rows.some(r => r.jornada === j)) { S.msg = `La jornada ${j} ya tiene quiniela.`; render(); return; }
  const J = S.jornadas[j];
  const row = {
    temporada: TEMP, jornada: j, fecha: nf.fecha || (J && J.fecha) || "", jugador: nf.jugador, coste: COSTE, estado: "borrador",
    partidos: J ? J.partidos.map(p => ({ local: p.local, visitante: p.visitante, signos: p.sugerido || "" })) : Array.from({ length: NPART }, () => ({ local: "", visitante: "", signos: "" })),
    pleno: J ? { local: J.pleno.local, visitante: J.pleno.visitante, l: J.pleno.l || "", v: J.pleno.v || "" } : { local: "", visitante: "", l: "", v: "" },
    resultados: Array(NPART).fill(""), pleno_res: { l: "", v: "" }, aciertos: null, premio: null, cambios: [], nota: null
  };
  abrirQuiniela(row, true);
}

function conDirecto(r0) {
  const L = S.live[r0.jornada];
  const oficial = (r0.resultados || []).some(Boolean);
  const r = (!oficial && L && r0.partidos) ? { ...r0, resultados: L.items.map(x => (x && x.signo) || ""), pleno_res: L.pleno && L.pleno.goles ? L.pleno.goles : (r0.pleno_res || {}) } : r0;
  return { r, L, enDirecto: r !== r0 };
}
/* Partidos acertados dentro del boleto (aunque la combinación no esté entre las 16 columnas) */
function partidosDentro(r) {
  const res = r.resultados || [];
  return r.partidos.reduce((a, p, i) => a + (res[i] && normSigns(p.signos).includes(res[i]) ? 1 : 0), 0);
}
/* Aciertos para las estadísticas de la peña: los de la columna base (partidos cuyo resultado
   está entre los signos jugados), más el pleno si se aciertan los 14. El premio, en cambio,
   sale de la mejor de las 16 columnas de la reducida, que es lo que paga Loterías. */
function aciertosPena(r, e) {
  const dentro = partidosDentro(r);
  return dentro === 14 && e && e.plenoOk ? 15 : dentro;
}
const fmtAc = n => n === 15 ? "14 + pleno" : n;
function resumenEscrutinio(r, e, enDirecto) {
  const base = aciertosPena(r, e);
  const out = [h("div", { class: "counter" },
    enDirecto ? h("span", { class: "pill live-pill" }, "En directo") : null,
    h("span", null, "Con resultado ", h("b", null, `${e.n}/14`)),
    h("span", null, enDirecto ? "Aciertos ahora " : "Aciertos ", h("b", { class: "ok" }, fmtAc(base))),
    h("span", { class: "muted" }, "Mejor columna (para el premio) ", h("b", null, fmtAc(e.total))))];
  if (base > e.total) out.push(h("p", { class: "small muted" }, `Para la peña cuentan ${fmtAc(base)} aciertos (columna base). Para el premio de Loterías cuenta la mejor de las 16 columnas, que tiene ${fmtAc(e.total)}: con 7 dobles no se juegan las 128 combinaciones y la que ha salido no está en ninguna columna.`));
  return out;
}
function boletoVista(r0, compacto) {
  const { r, L, enDirecto } = conDirecto(r0);
  const res = r.resultados || [];
  const g = h("div", { class: "boleto" });
  r.partidos.forEach((p, i) => {
    const s = normSigns(p.signos);
    g.append(h("div", { class: "b-row" + (s.length === 2 ? " dbl" : "") },
      h("div", { class: "b-n" }, i + 1),
      h("div", { class: "b-teams" }, h("span", null, p.local || "—"), h("span", null, p.visitante || "—"), enDirecto ? estadoMini(L.items[i]) : null),
      h("div", { class: "b-signs" }, SIGNS.map(x => h("span", { class: "box" + (s.includes(x) ? " on" : "") + (res[i] === x && s.includes(x) ? " hit" : "") }, x)),
        h("span", { class: "sep" }), h("span", { class: "box res" + (res[i] ? (enDirecto ? (s.includes(res[i]) ? " live ok" : " live ko") : " on") : ""), title: enDirecto ? "Resultado provisional" : "Resultado" }, res[i] || "·"))));
  });
  const pl = r.pleno || {}, pr = r.pleno_res || {};
  g.append(h("div", { class: "b-row p15" }, h("div", { class: "b-n" }, "15"),
    h("div", { class: "b-teams" }, h("span", null, pl.local || "—"), h("span", null, pl.visitante || "—"), enDirecto ? estadoMini(L.pleno) : null),
    h("div", { class: "b-signs" }, h("span", { class: "box on" }, pl.l || "·"), h("span", { class: "box on" }, pl.v || "·"), h("span", { class: "sep" }),
      h("span", { class: "box res" + (pr.l ? (enDirecto ? (pr.l === pl.l ? " live ok" : " live ko") : " on") : "") }, pr.l || "·"), h("span", { class: "box res" + (pr.v ? (enDirecto ? (pr.v === pl.v ? " live ok" : " live ko") : " on") : "") }, pr.v || "·"))));
  const e = escrutar(r);
  const ap = escrutinioApp(S.jornadas[r0.jornada]);
  // En la pestaña Jornada el boleto va plegado: la lista de partidos ya enseña signos y resultados
  S.boletoOpen = S.boletoOpen || {};
  const kb = r0.id || r0.jornada, verBoleto = !compacto || !!S.boletoOpen[kb];
  const toggleBoleto = compacto ? h("button", { class: "link", onclick: () => { S.boletoOpen[kb] = !S.boletoOpen[kb]; render(); } }, S.boletoOpen[kb] ? "Ocultar el boleto" : "Ver el boleto completo") : null;
  if (!e || !e.n) return h("div", { class: "stack" }, verBoleto ? g : null, toggleBoleto);
  S.colsOpen = S.colsOpen || {};
  const k = r0.id || r0.jornada, abierto = !!S.colsOpen[k];
  const J0 = S.jornadas[r0.jornada];
  let estBoleto = null;
  if (J0 && !J0.premios && e.n) {
    const est = estimarPremios(J0, r.resultados, r.pleno_res);
    if (est && est.cats) {
      const a = calcPremio(e, premiosPunto(est, "min")), b = calcPremio(e, premiosPunto(est, "max"));
      // Desglose: cada columna con 10 o más aciertos cobra su premio, y se suman todas
      const cuenta = {}; for (const x of e.hits) if (x >= 10) { const c = x === 14 && e.plenoOk ? "15" : String(x); cuenta[c] = (cuenta[c] || 0) + 1; }
      const pz = (c, cual) => Number(est.cats[c] ? est.cats[c][cual] : 0) || 0;
      const fmtCat = c => { const lo = pz(c, "min"), hi = pz(c, "max"); return Math.abs(hi - lo) < 0.005 ? eur(lo) : `${eur(Math.min(lo, hi))}–${eur(Math.max(lo, hi))}`; };
      const partes = ["15", "14", "13", "12", "11", "10"].filter(c => cuenta[c]).map(c => `${cuenta[c]} ${cuenta[c] > 1 ? "columnas" : "columna"} de ${c === "15" ? "14 + pleno" : c} × ${fmtCat(c)}`);
      const sinPremio10 = cuenta["10"] && pz("10", "max") < 0.005;
      if (Object.keys(cuenta).length) estBoleto = h("div", { class: "stack", style: "gap:2px" },
        h("p", { class: "small" }, h("b", null, "Premio estimado: "), Math.abs(a - b) < 0.005 ? eur(a) : `${eur(Math.min(a, b))} – ${eur(Math.max(a, b))}`, h("span", { class: "muted" }, (enDirecto ? " si acabara ahora" : " (orientativo)") + ", sumando todas las columnas con premio")),
        h("p", { class: "small muted" }, partes.join(" + ") + "." + (sinPremio10 ? " Ahora mismo el premio de 10 aciertos no llegaría a 1,50 € y Loterías no lo pagaría." : "")));
    }
  }
  return h("div", { class: "stack" }, verBoleto ? g : null, ...resumenEscrutinio(r, e, enDirecto), estBoleto, toggleBoleto,
    h("div", { class: "row spread" },
      ap ? h("span", { class: "small muted" }, "El boleto de la app llevaría ", h("b", null, fmtAc(ap.base)), " aciertos") : h("span"),
      h("button", { class: "link", onclick: () => { S.colsOpen[k] = !abierto; render(); } }, abierto ? "Ocultar columnas" : "Ver las 16 columnas")),
    abierto ? tablaColumnas(r, e) : null);
}

/* ---------- ventana de una quiniela ---------- */
let M = null;
/* Si ya hay resultados oficiales pero quien jugó la quiniela aún no ha abierto la app (solo él puede guardarla),
   los demás la ven ya escrutada: aciertos y premio calculados al vuelo. Se guarda cuando la abre su dueño. */
function conEscrutinio(r) {
  const J = S.jornadas[r.jornada];
  if (!J || !J.resultados || !r.partidos || J.resultados.filter(Boolean).length !== NPART) return r;
  const faltaAc = r.aciertos == null || JSON.stringify(r.resultados || []) !== JSON.stringify(J.resultados);
  const faltaPr = r.premio == null && !!J.premios;
  if (!faltaAc && !faltaPr) return r;
  const d = { ...r, resultados: J.resultados.slice(), pleno_res: J.plenoRes ? { ...J.plenoRes } : r.pleno_res };
  const e = escrutar(d); if (!e) return r;
  if (faltaAc) d.aciertos = aciertosPena(d, e);
  if (faltaPr) d.premio = calcPremio(e, J.premios);
  if (J.premios) d.estado = "escrutada";
  d._calculada = true;
  return d;
}
function abrirQuiniela(row, nueva) { if (row && row._calculada) row = S.rows.find(x => x.id === row.id) || row; M = { row, draft: clone(row), nueva: !!nueva, showCols: false, confirmDel: false, err: null, busy: false, paste: "" }; pintarModal(); }
/* Botón «atrás» del móvil: si hay una ventana abierta (ficha, boleto, menú), la cierra en vez de salir de la app */
let enHistorial = false;
function marcarAbierta() { if (!enHistorial) { try { history.pushState({ ventana: 1 }, ""); enHistorial = true; } catch (e) { } } }
window.addEventListener("popstate", () => { if (enHistorial) { enHistorial = false; cerrarModal(true); } });
function cerrarModal(desdeAtras) {
  if (F) { clearInterval(F.timer); F = null; } M = null; document.getElementById("modalRoot").replaceChildren(); document.body.style.overflow = "";
  if (desdeAtras !== true && enHistorial) { enHistorial = false; try { history.back(); } catch (e) { } }
}
function pintarModal() {
  const root = document.getElementById("modalRoot");
  if (!M) { root.replaceChildren(); return; }
  marcarAbierta();
  const prevScroll = root.querySelector(".ov")?.scrollTop || 0;
  const d = M.draft; const ed = puedoEscribir(d.jugador);
  const J = S.jornadas[d.jornada];
  const corrigiendo = !!(M.corrigiendo && soyAdmin() && d.partidos && d.estado !== "borrador");
  const editBoleto = (ed && d.estado === "borrador" && !!d.partidos) || corrigiendo;
  const vista = d.partidos && d.estado !== "borrador" ? conDirecto(d) : { r: d, enDirecto: false };
  // Los resultados solo se tocan a mano si no hay datos oficiales ni marcadores en directo
  const editRes = ed && d.estado !== "borrador" && !!d.partidos && !(J && J.resultados) && !vista.enDirecto;
  const sg = d.partidos ? d.partidos.map(p => normSigns(p.signos)) : [];
  const nD = sg.filter(s => s.length === 2).length, nT = sg.filter(s => s.length === 3).length, nVac = sg.filter(s => !s).length;
  const e = d.partidos ? escrutar(vista.r) : null;
  if (!d.resultados) d.resultados = Array(NPART).fill("");
  if (!d.pleno_res) d.pleno_res = { l: "", v: "" };

  const body = h("div", { class: "m-body" });
  if (d.nota) body.append(h("div", { class: "note" }, d.nota));
  if (corrigiendo) body.append(h("div", { class: "note" }, h("b", null, "Corrigiendo un boleto sellado. "), "Pon los signos exactamente como en el boleto validado (con la foto delante) y escribe el motivo abajo. El cambio quedará registrado y lo verán todos."));
  else if (!ed) body.append(h("p", { class: "muted small" }, `Solo ${pname(d.jugador)} puede modificar esta quiniela.`));
  else if (d.partidos && d.estado !== "borrador") body.append(h("p", { class: "muted small" }, "Boleto sellado: los signos ya no se pueden cambiar ni se puede borrar la quiniela."));
  if (!corrigiendo && soyAdmin() && !M.nueva && d.partidos && d.estado !== "borrador" && !DEMO)
    body.append(h("div", null, h("button", { class: "link small", onclick: () => { M.corrigiendo = true; M.antes = textoBoleto(M.row); M.err = null; pintarModal(); } }, "¿Se pasó mal a la app? Corregir el boleto sellado (solo administradora)")));

  if (d.partidos) {
    if (editBoleto) {
      body.append(h("div", { class: "counter" },
        h("span", { class: nD === 7 ? "ok" : "bad" }, "Dobles ", h("b", null, `${nD}/7`)),
        nT ? h("span", { class: "bad" }, "Triples ", h("b", null, nT)) : null,
        nVac ? h("span", { class: "bad" }, "Sin marcar ", h("b", null, nVac)) : null,
        h("span", { class: "muted" }, `16 apuestas · ${eur(COSTE)}`)));
      body.append(h("p", { class: "small muted" }, "Toca 1, X o 2 para marcar o desmarcar. Tiene que haber 7 partidos con doble y 7 con un solo signo."));
      const extra = h("div", { class: "row" });
      if (J) extra.append(h("button", { class: "btn alt", onclick: () => { d.partidos.forEach((p, i) => p.signos = J.partidos[i].sugerido); d.pleno.l = J.pleno.l; d.pleno.v = J.pleno.v; pintarModal(); } }, "Volver al pronóstico"));
      extra.append(h("details", { style: "flex:1;min-width:220px" }, h("summary", { class: "small", style: "cursor:pointer" }, "Pegar los 15 partidos de golpe"),
        h("div", { class: "stack", style: "margin-top:8px" },
          h("textarea", { id: "paste", rows: "6", placeholder: "Un partido por línea, por ejemplo:\nReal Madrid - Getafe\nBetis - Sevilla", oninput: ev => M.paste = ev.target.value }, M.paste),
          h("div", null, h("button", { class: "btn alt", onclick: pegarPartidos }, "Rellenar partidos")))));
      body.append(extra);
    }
    const g = h("div", { class: "boleto" });
    d.partidos.forEach((p, i) => {
      const s = normSigns(p.signos); const r = (vista.r.resultados || [])[i]; const jp = J && J.partidos[i];
      g.append(h("div", { class: "b-row" + (s.length === 2 ? " dbl" : "") },
        h("div", { class: "b-n" }, i + 1),
        h("div", { class: "b-teams" }, editBoleto && !J ? h("div", { class: "teams-in" },
          h("input", { id: `l${i}`, placeholder: "Local", value: p.local, "aria-label": `Local partido ${i + 1}`, oninput: ev => p.local = ev.target.value }),
          h("input", { id: `v${i}`, placeholder: "Visitante", value: p.visitante, "aria-label": `Visitante partido ${i + 1}`, oninput: ev => p.visitante = ev.target.value }))
          : [h("span", null, p.local || "—"), h("span", null, p.visitante || "—")],
          editBoleto && jp && jp.p1 != null ? h("span", { class: "ai" }, `Pronóstico ${jp.sugerido} · ${jp.p1}/${jp.pX}/${jp.p2}`) : null),
        h("div", { class: "b-signs" },
          SIGNS.map(x => h("button", {
            class: "box" + (s.includes(x) ? " on" : "") + (r === x && s.includes(x) ? " hit" : ""), disabled: !editBoleto, "aria-pressed": s.includes(x) ? "true" : "false", "aria-label": `Signo ${x} partido ${i + 1}`,
            onclick: () => { p.signos = s.includes(x) ? s.replace(x, "") : normSigns(s + x); pintarModal(); }
          }, x)),
          d.estado !== "borrador" ? [h("span", { class: "sep" }),
          h("button", {
            class: "box res" + (r ? (vista.enDirecto ? (s.includes(r) ? " live ok" : " live ko") : " on") : ""), disabled: !editRes, title: vista.enDirecto ? "Resultado provisional" : "Resultado", "aria-label": `Resultado partido ${i + 1}`,
            onclick: () => { const cyc = ["", "1", "X", "2"]; d.resultados[i] = cyc[(cyc.indexOf(r || "") + 1) % 4]; autoAciertos(); pintarModal(); }
          }, r || "·")] : null)));
    });
    const pl = d.pleno, pr = d.pleno_res;
    const golSel = (obj, k, dis, lab) => h("select", { "aria-label": lab, disabled: dis, onchange: ev => { obj[k] = ev.target.value; autoAciertos(); pintarModal(); } },
      h("option", { value: "" }, "·"), GOLES.map(x => h("option", { value: x, selected: obj[k] === x }, x)));
    g.append(h("div", { class: "b-row p15" }, h("div", { class: "b-n" }, "15"),
      h("div", { class: "b-teams" }, editBoleto && !J ? h("div", { class: "teams-in" },
        h("input", { id: "pl-l", placeholder: "Pleno: local", value: pl.local, oninput: ev => pl.local = ev.target.value }),
        h("input", { id: "pl-v", placeholder: "Pleno: visitante", value: pl.visitante, oninput: ev => pl.visitante = ev.target.value }))
        : [h("span", null, pl.local || "—"), h("span", null, pl.visitante || "—")]),
      h("div", { class: "b-signs" }, golSel(pl, "l", !editBoleto, "Goles local pleno"), golSel(pl, "v", !editBoleto, "Goles visitante pleno"),
        d.estado !== "borrador" ? [h("span", { class: "sep" }), golSel(pr, "l", !editRes, "Resultado goles local"), golSel(pr, "v", !editRes, "Resultado goles visitante")] : null)));
    body.append(g);
    if (editRes) body.append(h("p", { class: "muted small" }, "La casilla de la derecha es el resultado real. Se rellena sola cuando salen los resultados oficiales; mientras no los haya, puedes tocarla para ir cambiando entre 1, X y 2."));
    if (e && e.n) {
      body.append(...resumenEscrutinio(vista.r, e, vista.enDirecto));
      body.append(h("div", null, h("button", { class: "link", onclick: () => { M.showCols = !M.showCols; pintarModal(); } }, M.showCols ? "Ocultar columnas" : `Ver las ${e.cols.length} columnas`)));
      if (M.showCols) body.append(tablaColumnas(vista.r, e));
      if (J && J.premios && e.completo) body.append(h("p", { class: "small" }, `Según los premios oficiales, este boleto cobra ${eur(calcPremio(e, J.premios))}.`));
    }
  } else {
    body.append(h("p", { class: "muted" }, "Quiniela importada del Excel: solo hay aciertos y premio, sin boleto."));
  }

  body.append(h("div", { class: "fields" },
    h("label", null, h("span", { class: "label" }, "Fecha"), h("input", { id: "m-f", type: "date", value: d.fecha || "", disabled: !ed, oninput: ev => d.fecha = ev.target.value })),
    h("label", null, h("span", { class: "label" }, "Aciertos"), h("input", { id: "m-a", type: "number", inputmode: "numeric", min: "0", max: "15", value: d.aciertos ?? "", disabled: !ed || !!d.partidos, oninput: ev => d.aciertos = ev.target.value === "" ? null : Math.max(0, Math.min(15, parseInt(ev.target.value))) })),
    h("label", null, h("span", { class: "label" }, "Premio cobrado (€)"), h("input", { id: "m-p", inputmode: "decimal", value: d.premio == null ? "" : String(d.premio).replace(".", ","), disabled: !ed || !!(d.partidos && J && J.premios), placeholder: "0,00", oninput: ev => d.premio = parseMoney(ev.target.value) }))));

  if (d.cambios && d.cambios.length) {
    body.append(h("details", null, h("summary", { class: "small muted", style: "cursor:pointer" }, `Cambios registrados (${d.cambios.length})`),
      h("div", { class: "log", style: "margin-top:6px" }, d.cambios.slice().reverse().map(c => h("div", null,
        `${new Date(c.en).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })} · ${c.campo}: ${fmtVal(c.campo, c.de)} → ${fmtVal(c.campo, c.a)}${c.auto ? " (automático)" : ""}`)))));
  }
  if (corrigiendo) body.append(h("label", null, h("span", { class: "label" }, "Motivo de la corrección"),
    h("input", { id: "m-motivo", value: M.motivo || "", placeholder: "Ej.: se pasó mal a la app; el boleto validado lleva X2 en el 1", oninput: ev => M.motivo = ev.target.value })));
  if (M.err) body.append(h("div", { class: "err" }, M.err));

  const foot = h("div", { class: "m-foot" });
  if (corrigiendo) {
    foot.append(h("span", { style: "flex:1" }),
      h("button", { class: "btn alt", onclick: () => { M.corrigiendo = false; M.draft = clone(M.row); M.err = null; pintarModal(); } }, "Cancelar corrección"),
      h("button", { class: "btn go", disabled: M.busy, onclick: guardarCorreccion }, "Guardar corrección"));
  } else {
  if (ed && !M.nueva && (d.estado === "borrador" || !d.partidos)) foot.append(M.confirmDel ? h("button", { class: "btn danger", onclick: borrar }, "Sí, eliminarla") : h("button", { class: "btn danger", onclick: () => { M.confirmDel = true; pintarModal(); } }, "Eliminar"));
  foot.append(h("span", { style: "flex:1" }));
  foot.append(h("button", { class: "btn alt", onclick: cerrarModal }, ed ? "Cancelar" : "Cerrar"));
  if (ed) {
    if (d.estado === "borrador" && d.partidos) {
      foot.append(h("button", { class: "btn alt", disabled: M.busy, onclick: () => guardar() }, "Guardar borrador"));
      foot.append(h("button", { class: "btn go", disabled: M.busy, onclick: sellar }, "Ya la he sellado"));
    }
    if (d.estado !== "borrador" || !d.partidos) foot.append(h("button", { class: "btn go", disabled: M.busy, onclick: () => guardar() }, "Guardar"));
  }
  }
  const modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": `Jornada ${d.jornada}` },
    h("div", { class: "m-head" },
      h("div", { class: "stack", style: "gap:4px" }, h("div", { class: "label" }, M.nueva ? "Nueva quiniela" : "Quiniela"), h("h2", null, `Jornada ${d.jornada}`)),
      h("div", { class: "row" }, playerDot(d.jugador), h("span", { class: "pill st-" + d.estado }, d.estado))),
    body, foot);
  const ov = h("div", { class: "ov", onclick: ev => { if (ev.target === ov) cerrarModal(); } }, modal);
  root.replaceChildren(ov); ov.scrollTop = prevScroll; document.body.style.overflow = "hidden";
}
/* Corrección de un boleto sellado por la administradora (requiere supabase/correccion_admin.sql) */
function textoBoleto(r) { return (r.partidos || []).map((p, i) => `${i + 1}:${normSigns(p.signos) || "·"}`).join(" ") + (r.pleno ? ` · P15 ${r.pleno.l || "?"}-${r.pleno.v || "?"}` : ""); }
async function guardarCorreccion() {
  const d = M.draft;
  const err = validarBoleto(d); if (err) { M.err = err; pintarModal(); return; }
  if (!(M.motivo || "").trim()) { M.err = "Escribe el motivo de la corrección."; pintarModal(); return; }
  const despues = textoBoleto(d);
  if (despues === M.antes) { M.err = "No has cambiado ningún signo."; pintarModal(); return; }
  const en = new Date().toISOString();
  d.cambios = [...(d.cambios || []), { en, campo: "corrección del boleto (" + pname(S.yo) + ")", de: M.antes, a: despues + " — " + M.motivo.trim() }].slice(-40);
  const J = S.jornadas[d.jornada];
  if (J && J.resultados && J.resultados.filter(Boolean).length === NPART) {   // ya escrutada: se recalcula
    d.resultados = J.resultados.slice(); if (J.plenoRes) d.pleno_res = { ...J.plenoRes };
    const e = escrutar(d); if (e) { d.aciertos = aciertosPena(d, e); if (J.premios) d.premio = calcPremio(e, J.premios); }
  }
  M.busy = true; pintarModal();
  try { await API.guardar(d); M.corrigiendo = false; cerrarModal(); toast(`Boleto de la jornada ${d.jornada} corregido`); await recargar(); render(); }
  catch (e) { M.busy = false; M.err = /sellada|policy|permission|row-level/i.test((e && e.message) || "") ? "La base de datos no deja corregirlo todavía: hay que ejecutar una vez supabase/correccion_admin.sql en Supabase." : "No se pudo guardar. Comprueba la conexión."; pintarModal(); }
}
function fmtVal(c, v) { if (v == null || v === "") return "—"; if (c === "premio") return eur(v); if (c === "fecha") return fdate(v); return v; }
function tablaColumnas(d, e) {
  const res = d.resultados || [];
  // Columnas ordenadas de más a menos aciertos (a igualdad, por su número); arriba, su número original
  const orden = e.cols.map((_, k) => k).sort((x, y) => e.hits[y] - e.hits[x] || x - y);
  const t = h("table", { class: "cols" });
  t.append(h("tr", null, h("th", null, "Col."), orden.map(k => h("th", null, k + 1))));
  t.append(h("tr", { class: "tot" }, h("th", null, "Ac."), orden.map(k => h("td", { class: "tot-c" + (e.hits[k] === e.best ? " best" : "") }, e.hits[k]))));
  for (let i = 0; i < NPART; i++) t.append(h("tr", null, h("th", null, i + 1), orden.map(k => { const s = e.cols[k][i]; const cls = res[i] ? (s === res[i] ? " hit" : " miss") : ""; return h("td", { class: "c" + cls }, s); })));
  return h("div", { class: "stack", style: "gap:6px" }, h("p", { class: "small muted" }, "Columnas ordenadas de más a menos aciertos; encima, el número de cada columna en el boleto. Verde: acierto; rojo: fallo; gris: partido sin resultado todavía."), h("div", { class: "tw" }, t));
}
function autoAciertos() { const d = M.draft; const e = escrutar(d); if (e && e.n) d.aciertos = aciertosPena(d, e); }
function pegarPartidos() {
  const lines = (M.paste || "").split(/\n+/).map(l => l.replace(/^\s*\d+[\.\)\-\s]+/, "").trim()).filter(Boolean);
  lines.slice(0, 15).forEach((l, i) => {
    const m = l.split(/\s+[-–—]\s+|\s+vs\.?\s+|\s*-\s*/i);
    const loc = (m[0] || "").trim(), vis = (m.slice(1).join(" ") || "").trim();
    if (i < NPART) { M.draft.partidos[i].local = loc; M.draft.partidos[i].visitante = vis; } else { M.draft.pleno.local = loc; M.draft.pleno.visitante = vis; }
  });
  M.paste = ""; pintarModal();
}
function validarBoleto(d) {
  const sg = d.partidos.map(p => normSigns(p.signos));
  if (d.partidos.some(p => !String(p.local).trim() || !String(p.visitante).trim())) return "Faltan equipos por rellenar.";
  if (sg.some(s => !s)) return "Hay partidos sin signo.";
  if (sg.some(s => s.length === 3)) return "La reducida de 7 dobles no admite triples.";
  const n = sg.filter(s => s.length === 2).length; if (n !== 7) return `Tienes ${n} dobles; la reducida necesita exactamente 7.`;
  if (!d.pleno.l || !d.pleno.v) return "Falta marcar el Pleno al 15.";
  return null;
}
function sellar() { const err = validarBoleto(M.draft); if (err) { M.err = err; pintarModal(); return; } M.draft.estado = "sellada"; guardar(); }
async function guardar(seguirAbierta) {
  const d = M.draft, o = M.row; M.busy = true; M.err = null; pintarModal();
  try {
    if (d.partidos && d.estado !== "borrador") {
      const e = escrutar(d); const plenoListo = d.pleno_res && d.pleno_res.l && d.pleno_res.v;
      d.estado = (e && e.completo && plenoListo) ? "escrutada" : "sellada";
    }
    if (!d.partidos && d.aciertos != null) d.estado = "escrutada";
    const log = [...(o.cambios || [])];
    if (!M.nueva) {
      const en = new Date().toISOString();
      for (const f of ["fecha", "aciertos", "premio", "estado"]) if ((o[f] ?? null) !== (d[f] ?? null)) log.push({ en, campo: f, de: o[f] ?? null, a: d[f] ?? null });
    }
    d.cambios = log.slice(-40);
    await API.guardar(d);
    toast(M.nueva ? "Quiniela creada" : "Guardado");
    if (seguirAbierta) { M.row = clone(d); M.busy = false; pintarModal(); } else cerrarModal();
    await recargar(); render(); if (seguirAbierta && M) { const nr = S.rows.find(r => r.jornada === d.jornada); if (nr) { M.row = nr; M.draft = clone(nr); M.nueva = false; pintarModal(); } }
  } catch (e) {
    M.busy = false;
    M.err = e && e.code === "23505" ? "Esa jornada ya tiene quiniela." : (e && /row-level|permission/i.test(e.message || "")) ? "No tienes permiso para modificar esta quiniela." : "No se pudo guardar. Comprueba la conexión e inténtalo otra vez.";
    pintarModal();
  }
}
async function borrar() {
  try { await API.borrar(M.row); cerrarModal(); toast("Quiniela eliminada"); await recargar(); render(); }
  catch (e) { M.err = "No se pudo eliminar."; pintarModal(); }
}

/* ---------- Ranking ---------- */
function stats(rows) {
  return orden().map(id => {
    const mine = rows.filter(r => r.jugador === id && r.estado !== "borrador");
    const esc = mine.filter(r => r.aciertos != null);
    const tot = esc.reduce((a, r) => a + r.aciertos, 0);
    const cobrado = mine.reduce((a, r) => a + (r.premio || 0), 0);
    const invertido = mine.reduce((a, r) => a + (r.coste ?? COSTE), 0);
    return {
      id, jugadas: mine.length, esc: esc.length, tot, media: esc.length ? tot / esc.length : null,
      mejor: esc.length ? Math.max(...esc.map(r => r.aciertos)) : null, peor: esc.length ? Math.min(...esc.map(r => r.aciertos)) : null,
      premiadas: mine.filter(r => (r.premio || 0) > 0).length, cobrado: round2(cobrado), invertido, balance: round2(cobrado - invertido)
    };
  });
}
function kpi(l, v, sub) { return h("div", { class: "card kpi stack", style: "gap:4px" }, h("span", { class: "label" }, l), h("span", { class: "v" }, v), h("span", { class: "muted small" }, sub || "")); }
function vistaRanking(rows) {
  const st = stats(rows).sort((a, b) => (b.media ?? -1) - (a.media ?? -1) || b.cobrado - a.cobrado);
  const totP = st.reduce((a, s) => a + s.cobrado, 0), totI = st.reduce((a, s) => a + s.invertido, 0);
  const esc = rows.filter(r => r.aciertos != null);
  const mediaP = esc.length ? esc.reduce((a, r) => a + r.aciertos, 0) / esc.length : null;
  const maxP = [...st].sort((a, b) => b.cobrado - a.cobrado)[0];
  const kp = h("div", { class: "kpis" },
    kpi("Líder por media", st[0] && st[0].media != null ? h("span", { class: "pc p-" + st[0].id }, pname(st[0].id)) : "—", st[0] && st[0].media != null ? `${num1(st[0].media)} aciertos de media` : ""),
    kpi("Más premios", maxP && maxP.cobrado > 0 ? h("span", { class: "pc p-" + maxP.id }, pname(maxP.id)) : "—", maxP ? eur(maxP.cobrado) : ""),
    kpi("Premios de la peña", eur(totP), `${esc.length} jornadas escrutadas`),
    kpi("Balance de la peña", h("span", { class: totP - totI >= 0 ? "ok" : "bad" }, eur(totP - totI)), `Invertido ${eur(totI)}`));
  const tbl = h("table", null, h("thead", null, h("tr", null,
    h("th", null, "#"), h("th", null, "Jugador"), h("th", { class: "num" }, "Jugadas"), h("th", { class: "num" }, "Media"), h("th", { class: "num" }, "Aciertos"),
    h("th", { class: "num" }, "Mejor"), h("th", { class: "num" }, "Peor"), h("th", { class: "num" }, "Con premio"), h("th", { class: "num" }, "Invertido"), h("th", { class: "num" }, "Cobrado"), h("th", { class: "num" }, "Balance"))),
    h("tbody", null, st.map((s, i) => h("tr", null,
      h("td", { class: "rank" }, i + 1), h("td", null, playerDot(s.id)), h("td", { class: "num" }, s.jugadas), h("td", { class: "num" }, h("b", null, num1(s.media))),
      h("td", { class: "num" }, s.tot), h("td", { class: "num" }, s.mejor ?? "—"), h("td", { class: "num" }, s.peor ?? "—"), h("td", { class: "num" }, s.premiadas),
      h("td", { class: "num" }, eur(s.invertido)), h("td", { class: "num" }, eur(s.cobrado)), h("td", { class: "num " + (s.balance >= 0 ? "ok" : "bad") }, eur(s.balance))))));
  return [kp,
    h("section", { class: "card stack" }, h("h2", null, "Clasificación"), h("p", { class: "muted small" }, "Ordenada por media de aciertos, que es justa aunque no todos hayáis jugado las mismas jornadas."), h("div", { class: "tw" }, tbl)),
    contraLaApp(rows),
    balanceTemporada(rows),
    h("section", { class: "card stack" }, h("div", { class: "row spread" }, h("h2", null, "Aciertos por jornada"), h("div", { class: "row" }, orden().map(id => playerDot(id)))), grafico(esc),
      mediaP != null ? h("span", { class: "muted small" }, `Media de la peña: ${num1(mediaP)} aciertos`) : null)];
}
function contraLaApp(rows) {
  const filas = rows.filter(r => r.aciertos != null && S.jornadas[r.jornada] && S.jornadas[r.jornada].resultados).map(r => {
    const a = escrutinioApp(S.jornadas[r.jornada]);
    return a ? { r, app: a.base, appPremio: a.premio } : null;
  }).filter(Boolean);
  if (!filas.length) return h("section", { class: "card stack" }, h("h2", null, "Vosotros contra la app"),
    h("p", { class: "muted small" }, "Aquí se comparará cada quiniela con el boleto que propuso la app, en cuanto haya jornadas con pronóstico y resultados oficiales."));
  const vos = filas.reduce((a, f) => a + f.r.aciertos, 0), app = filas.reduce((a, f) => a + f.app, 0);
  const pv = filas.reduce((a, f) => a + (f.r.premio || 0), 0), pa = filas.reduce((a, f) => a + (f.appPremio || 0), 0);
  const gana = (x, y) => x > y ? "ok" : x < y ? "bad" : "";
  return h("section", { class: "card stack" }, h("h2", null, "Vosotros contra la app"),
    h("p", { class: "muted small" }, `En ${filas.length} jornada${filas.length > 1 ? "s" : ""}: vosotros ${num1(vos / filas.length)} aciertos de media y ${eur(pv)} cobrados; la app habría hecho ${num1(app / filas.length)} y ${eur(pa)}.`),
    h("div", { class: "tw" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Jornada"), h("th", null, "Jugador"), h("th", { class: "num" }, "Aciertos"), h("th", { class: "num" }, "La app"), h("th", { class: "num" }, "Premio"), h("th", { class: "num" }, "Premio app"))),
      h("tbody", null, filas.slice().reverse().map(f => h("tr", null, h("td", { class: "rank" }, f.r.jornada), h("td", null, playerDot(f.r.jugador)),
        h("td", { class: "num " + gana(f.r.aciertos, f.app) }, h("b", null, f.r.aciertos)), h("td", { class: "num " + gana(f.app, f.r.aciertos) }, f.app),
        h("td", { class: "num" }, eur(f.r.premio || 0)), h("td", { class: "num" }, f.appPremio == null ? "—" : eur(f.appPremio))))))));
}
/* Balance de la temporada: lo gastado y lo ganado, jornada a jornada, la peña y el boleto de la app */
function balanceTemporada(rows) {
  const jug = rows.filter(r => r.estado !== "borrador").sort((a, b) => a.jornada - b.jornada);
  if (!jug.length) return null;
  let accP = 0, accA = 0, gastA = 0, cobA = 0, nA = 0;
  const puntos = jug.map(r => {
    accP += (r.premio || 0) - (r.coste ?? COSTE);
    const J = S.jornadas[r.jornada], a = J && J.resultados && J.premios ? escrutinioApp(J) : null;
    if (a && a.premio != null) { nA++; gastA += COSTE; cobA += a.premio; accA += a.premio - COSTE; }
    return { j: r.jornada, p: round2(accP), a: a && a.premio != null ? round2(accA) : null };
  });
  const gast = jug.reduce((x, r) => x + (r.coste ?? COSTE), 0), cob = jug.reduce((x, r) => x + (r.premio || 0), 0);
  const sig = v => h("span", { class: v >= 0 ? "ok" : "bad" }, (v > 0 ? "+" : "") + eur(v));
  const W = 640, H = 220, L = 56, R = 12, T = 16, B = 30;
  const vals = puntos.flatMap(x => [x.p, x.a]).filter(v => v != null).concat([0]);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = (hi - lo) || 1;
  const X = i => L + (W - L - R) * (puntos.length > 1 ? i / (puntos.length - 1) : .5), Y = v => T + (H - T - B) * (1 - (v - lo) / span);
  const NS = "http://www.w3.org/2000/svg";
  const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
  const svg = el("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": "Balance acumulado de la temporada" });
  const g = el("g", { class: "grid" }); svg.append(g);
  [lo, (lo + hi) / 2, hi].forEach(v => { g.append(el("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v) })); g.append(el("text", { x: L - 6, y: Y(v) + 4, "text-anchor": "end" }, Math.round(v) + " €")); });
  svg.append(el("line", { x1: L, x2: W - R, y1: Y(0), y2: Y(0), style: "stroke:var(--muted);stroke-width:1.5" }));
  const linea = (k, color, dash) => {
    const pts = puntos.map((x, i) => x[k] == null ? null : `${X(i)},${Y(x[k])}`).filter(Boolean);
    if (pts.length > 1) svg.append(el("polyline", { points: pts.join(" "), fill: "none", style: `stroke:${color};stroke-width:2.5${dash ? ";stroke-dasharray:6 4" : ""}` }));
    puntos.forEach((x, i) => { if (x[k] != null) { const c = el("circle", { cx: X(i), cy: Y(x[k]), r: 3.5, style: `fill:${color}` }); c.append(el("title", {}, `J${x.j} · ${k === "p" ? "Peña" : "App"}: ${eur(x[k])}`)); svg.append(c); } });
  };
  linea("p", "var(--accent)"); linea("a", "var(--muted)", true);
  puntos.forEach((x, i) => svg.append(el("text", { x: X(i), y: H - 8, "text-anchor": "middle" }, "J" + x.j)));
  return h("section", { class: "card stack" },
    h("h2", null, "Balance de la temporada"),
    h("div", { class: "kpis" },
      kpi("Recuperado", gast ? Math.round(100 * cob / gast) + " %" : "—", `${eur(cob)} cobrados de ${eur(gast)} jugados`),
      kpi("Con el boleto de la app", nA ? sig(round2(cobA - gastA)) : "—", nA ? `En ${nA} jornada${nA > 1 ? "s" : ""}: ${eur(cobA)} cobrados de ${eur(gastA)}` : "Cuando haya jornadas con pronóstico y premios")),
    h("div", { class: "row small muted" }, h("span", { class: "ok" }, "━ Peña"), h("span", null, "╍ Si hubierais jugado siempre el boleto de la app"), h("span", null, "· Balance acumulado (premios − gastos)")),
    h("div", { class: "tw" }, svg));
}
function grafico(rows) {
  if (!rows.length) return h("div", { class: "empty" }, "Aún no hay jornadas escrutadas.");
  const W = 640, H = 260, L = 40, R = 12, T = 26, B = 38, y0 = 5, y1 = 15;
  const step = (W - L - R) / Math.max(rows.length, 1);
  const y = v => T + (H - T - B) * (1 - (Math.max(y0, Math.min(y1, v)) - y0) / (y1 - y0));
  const col = { CHONCHA: "var(--ch)", FEDE: "var(--fe)", QUINO: "var(--qu)" };
  const NS = "http://www.w3.org/2000/svg";
  const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
  const svg = el("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": "Aciertos por jornada" });
  const g = el("g", { class: "grid" }); svg.append(g);
  for (let v = 6; v <= 14; v += 2) { g.append(el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v) })); g.append(el("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, v)); }
  rows.forEach((r, i) => {
    const cx = L + step * (i + .5), bw = Math.min(26, step * .55);
    const rect = el("rect", { x: cx - bw / 2, y: y(r.aciertos), width: bw, height: Math.max(0, y(y0) - y(r.aciertos)), rx: 3, fill: col[r.jugador] || "var(--muted)" });
    rect.append(el("title", {}, `J${r.jornada} · ${pname(r.jugador)}: ${r.aciertos}`)); svg.append(rect);
    svg.append(el("text", { x: cx, y: y(r.aciertos) - 5, "text-anchor": "middle", style: "fill:var(--ink);font-weight:600" }, r.aciertos === 15 ? "15" : r.aciertos));
    svg.append(el("text", { x: cx, y: H - 10, "text-anchor": "middle" }, "J" + r.jornada));
  });
  return h("div", { class: "tw" }, svg);
}

/* ---------- Histórico ---------- */
/* Apuntar a mano una jornada jugada fuera de la app (solo aciertos y premio) */
function tarjetaAnadir(rows) {
  const opciones = orden().filter(n => n === S.yo || (soyAdmin() && !P(n).vinculado));
  if (!opciones.length) return null;
  if (!S.addForm) S.addForm = { abierto: false, jornada: "", fecha: "", jugador: opciones[0], aciertos: "", premio: "", err: null, busy: false };
  const f = S.addForm;
  if (!f.abierto) return h("section", { class: "card row spread" },
    h("div", { class: "stack", style: "gap:2px" }, h("h3", null, "¿Jugaste una jornada fuera de la app?"), h("span", { class: "muted small" }, "Apúntala aquí con tus aciertos y tu premio para que cuente en el ranking.")),
    h("button", { class: "btn", onclick: () => { f.abierto = true; render(); } }, "Añadir jornada jugada"));
  const guardarManual = async () => {
    const j = parseInt(f.jornada), a = f.aciertos === "" ? NaN : parseInt(f.aciertos);
    f.err = !j || j < 1 ? "Pon el número de jornada." : rows.some(r => r.jornada === j) ? `La jornada ${j} ya está apuntada; ábrela en la lista para corregirla.` : isNaN(a) || a < 0 || a > 15 ? "Pon los aciertos (de 0 a 15; 15 = 14 más el pleno)." : null;
    if (f.err) { render(); return; }
    f.busy = true; render();
    try {
      await API.guardar({ temporada: TEMP, jornada: j, fecha: f.fecha || "", jugador: f.jugador, estado: "escrutada", partidos: null, pleno: null, resultados: null, pleno_res: null, aciertos: a, premio: parseMoney(f.premio) ?? 0, coste: COSTE, nota: "Apuntada a mano: se jugó fuera de la app.", cambios: [{ en: new Date().toISOString(), campo: "alta manual", de: null, a: `${a} aciertos` }] });
      S.addForm = null; toast(`Jornada ${j} apuntada`); await recargar(); render();
    } catch (e) { f.busy = false; f.err = e && e.code === "23505" ? "Esa jornada ya está apuntada." : "No se pudo guardar. Comprueba la conexión."; render(); }
  };
  return h("section", { class: "card stack" },
    h("h3", null, "Añadir una jornada jugada fuera de la app"),
    h("div", { class: "fields" },
      h("label", null, h("span", { class: "label" }, "Jornada"), h("input", { id: "ad-j", type: "number", inputmode: "numeric", min: "1", max: "80", value: f.jornada, oninput: e => f.jornada = e.target.value, onchange: e => { const c = calDe(e.target.value); if (c) { f.fecha = c.fecha; if (opciones.includes(c.jugador)) f.jugador = c.jugador; render(); } } })),
      h("label", null, h("span", { class: "label" }, "Fecha"), h("input", { id: "ad-f", type: "date", value: f.fecha, oninput: e => f.fecha = e.target.value })),
      opciones.length > 1 ? h("label", null, h("span", { class: "label" }, "Jugador"), h("select", { id: "ad-p", onchange: e => f.jugador = e.target.value }, opciones.map(n => h("option", { value: n, selected: f.jugador === n }, pname(n))))) : null,
      h("label", null, h("span", { class: "label" }, "Aciertos"), h("input", { id: "ad-a", type: "number", inputmode: "numeric", min: "0", max: "15", value: f.aciertos, oninput: e => f.aciertos = e.target.value })),
      h("label", null, h("span", { class: "label" }, "Premio cobrado (€)"), h("input", { id: "ad-pr", inputmode: "decimal", placeholder: "0,00", value: f.premio, oninput: e => f.premio = e.target.value }))),
    h("p", { class: "muted small" }, `Cuenta como una quiniela de ${eur(COSTE)}. Los aciertos son los de tu mejor columna.`),
    f.err ? h("div", { class: "err" }, f.err) : null,
    h("div", { class: "row" }, h("button", { class: "btn go", disabled: f.busy, onclick: guardarManual }, "Guardar jornada"), h("button", { class: "btn alt", onclick: () => { S.addForm = null; render(); } }, "Cancelar")));
}
function vistaHistorico(rows) {
  const add = tarjetaAnadir(rows);
  if (!rows.length) return [add, h("div", { class: "card empty" }, "Todavía no hay quinielas esta temporada.")];
  const tbl = h("table", null, h("thead", null, h("tr", null, h("th", null, "Jornada"), h("th", null, "Fecha"), h("th", null, "Jugador"), h("th", { class: "num" }, "Aciertos"), h("th", { class: "num" }, "Premio"), h("th", null, "Estado"), h("th", null, ""))),
    h("tbody", null, rows.slice().reverse().map(r => h("tr", { class: "click", tabindex: "0", onclick: () => abrirQuiniela(r), onkeydown: e => { if (e.key === "Enter") abrirQuiniela(r); } },
      h("td", { class: "rank" }, r.jornada), h("td", null, fdate(r.fecha)), h("td", null, playerDot(r.jugador)),
      h("td", { class: "num" }, h("b", null, r.aciertos == null ? "—" : (r.aciertos === 15 ? "14+P" : r.aciertos))),
      h("td", { class: "num" + ((r.premio || 0) > 0 ? " ok" : "") }, r.premio == null ? "—" : eur(r.premio)),
      h("td", null, h("span", { class: "pill st-" + r.estado }, r.estado)),
      h("td", { class: "muted small" }, puedoEscribir(r.jugador) ? "Editar" : "Ver")))));
  return [add, h("section", { class: "card stack" }, h("h2", null, "Todas las jornadas"), h("p", { class: "muted small" }, "Toca una fila para ver el boleto o corregir aciertos, premio o fecha. Cada cambio queda registrado."), h("div", { class: "tw" }, tbl))];
}

/* ---------- Reparto ---------- */
function vistaReparto(rows) {
  const st = stats(rows); const total = round2(st.reduce((a, s) => a + s.cobrado, 0)); const n = st.length || 1; const cuota = total / n;
  const gastoTotal = st.reduce((a, s) => a + s.invertido, 0);
  const pay = st.map(s => ({ id: s.id, d: round2(s.cobrado - cuota) })).filter(b => b.d > 0);
  const rec = st.map(s => ({ id: s.id, d: round2(cuota - s.cobrado) })).filter(b => b.d > 0);
  const moves = [];
  for (const p of pay) for (const r of rec) { if (p.d <= 0.004) break; if (r.d <= 0.004) continue; const x = round2(Math.min(p.d, r.d)); moves.push({ de: p.id, a: r.id, x }); p.d -= x; r.d -= x; }
  return [h("section", { class: "card stack" },
    h("h2", null, "Reparto de fin de temporada"),
    h("p", { class: "muted small" }, "Cada uno paga sus boletos y se queda sus premios durante la temporada; al final se junta el total de premios y se reparte a partes iguales. "),
    h("div", { class: "kpis" }, kpi("Premios acumulados", eur(total), "Toda la peña"), kpi("Le toca a cada uno", eur(cuota), `Total entre ${n}`)),
    h("div", { class: "tw" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Jugador"), h("th", { class: "num" }, "Tiene cobrado"), h("th", { class: "num" }, "Le corresponde"), h("th", { class: "num" }, "Diferencia"))),
      h("tbody", null, st.map(s => {
        const df = s.cobrado - cuota; return h("tr", null, h("td", null, playerDot(s.id)), h("td", { class: "num" }, eur(s.cobrado)), h("td", { class: "num" }, eur(cuota)),
          h("td", { class: "num " + (df > 0.004 ? "bad" : df < -0.004 ? "ok" : "") }, (df > 0.004 ? "debe dar " : df < -0.004 ? "recibe " : "") + eur(Math.abs(df))));
      })))),
    h("div", { class: "stack", style: "gap:6px" }, h("span", { class: "label" }, "Si la temporada acabara hoy"),
      moves.length ? moves.map(m => h("div", { class: "row" }, playerDot(m.de), h("span", null, "le da"), h("b", null, eur(m.x)), h("span", null, "a"), playerDot(m.a))) : h("span", { class: "muted" }, "Nadie debe nada a nadie.")),
    h("p", { class: "muted small" }, `Como todos jugáis las mismas jornadas, al final cada uno habrá gastado lo mismo. Si la temporada acabara hoy, la peña llevaría ${eur(round2(total - gastoTotal))} de balance: ${eur(round2((total - gastoTotal) / n))} por cabeza.`))];
}

/* ---------- menú: contraseña, instalar, ayuda, salir ---------- */
function hoja(titulo, contenido, pie) {
  const ov = h("div", { class: "ov", onclick: ev => { if (ev.target === ov) cerrarModal(); } },
    h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": titulo },
      h("div", { class: "m-head" }, h("h2", null, titulo), h("button", { class: "btn alt", onclick: cerrarModal }, "Cerrar")),
      h("div", { class: "m-body" }, contenido), pie ? h("div", { class: "m-foot" }, pie) : null));
  document.getElementById("modalRoot").replaceChildren(ov); document.body.style.overflow = "hidden"; marcarAbierta();
}
function abrirMenu() {
  const item = (t, sub, fn) => h("button", { class: "card", style: "text-align:left;display:flex;flex-direction:column;gap:2px;width:100%", onclick: fn }, h("b", null, t), h("span", { class: "muted small" }, sub));
  hoja("Menú", h("div", { class: "stack" },
    item("Cómo funciona", "Explicado paso a paso, sin tecnicismos", abrirAyuda),
    item("Instalar en el móvil", "Para tenerla como una app más en la pantalla", abrirInstalar),
    DEMO ? null : item("Cambiar mi contraseña", "Pon una que te acuerdes", abrirPass),
    item("Copia de seguridad", "Descarga todas las quinielas de la temporada (Excel y copia completa)", descargarCopia),
    item("Salir", S.yo ? `Cerrar la sesión de ${pname(S.yo)}` : "Cerrar sesión", async () => { cerrarModal(); await API.logout(); S.yo = null; S.fase = "login"; render(); }),
    h("p", { class: "small muted", style: "text-align:center" }, "Versión " + ((VERSION_APP.match(/v=(\d+)/) || [])[1] || "?") + " · " + location.host)));
}
function descargarCopia() {
  const baja = (nombre, tipo, txt) => { const a = h("a", { href: URL.createObjectURL(new Blob([txt], { type: tipo })), download: nombre }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
  const hoy = isoHoy(), t = TEMP.replace("/", "-");
  const csvc = v => { const x = v == null ? "" : String(v); return /[;"\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
  const cab = ["temporada", "jornada", "fecha", "jugador", "estado", "aciertos", "premio", "coste", "signos", "pleno", "resultados", "nota"];
  const filas = S.rows.map(r => [r.temporada, r.jornada, r.fecha, pname(r.jugador), r.estado, r.aciertos, r.premio == null ? "" : String(r.premio).replace(".", ","), String(r.coste ?? COSTE).replace(".", ","),
    (r.partidos || []).map(p => p.signos).join(" "), r.pleno ? `${r.pleno.l}-${r.pleno.v}` : "", (r.resultados || []).join(" "), r.nota]);
  baja(`quiniela-pena_${t}_${hoy}.csv`, "text/csv;charset=utf-8", "\ufeff" + [cab, ...filas].map(f => f.map(csvc).join(";")).join("\r\n"));
  setTimeout(() => baja(`quiniela-pena_${t}_${hoy}.json`, "application/json", JSON.stringify({ exportado: new Date().toISOString(), temporada: TEMP, jugadores: S.jugadores, quinielas: S.rows }, null, 1)), 400);
  toast("Copia descargada: guárdala en tu móvil, ordenador o nube");
}
function abrirPass() {
  let p1 = "", p2 = ""; let err = null;
  const pintar = () => hoja("Cambiar contraseña", h("div", { class: "stack" },
    h("label", { class: "stack", style: "gap:4px" }, h("span", { class: "label" }, "Nueva contraseña"), h("input", { id: "np1", type: "password", autocomplete: "new-password", oninput: e => p1 = e.target.value })),
    h("label", { class: "stack", style: "gap:4px" }, h("span", { class: "label" }, "Repítela"), h("input", { id: "np2", type: "password", autocomplete: "new-password", oninput: e => p2 = e.target.value })),
    h("p", { class: "small muted" }, "Mínimo 6 caracteres."), err ? h("div", { class: "err" }, err) : null),
    h("button", {
      class: "btn go", onclick: async () => {
        if (p1.length < 6) { err = "La contraseña debe tener al menos 6 caracteres."; pintar(); return; }
        if (p1 !== p2) { err = "Las dos contraseñas no coinciden."; pintar(); return; }
        try { await API.cambiarPass(p1); cerrarModal(); toast("Contraseña cambiada"); } catch (e) { err = "No se pudo cambiar. Inténtalo otra vez."; pintar(); }
      }
    }, "Guardar contraseña"));
  pintar();
}
function abrirInstalar() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  hoja("Instalar en el móvil", h("div", { class: "stack" },
    installEvt ? h("button", { class: "btn go", onclick: async () => { installEvt.prompt(); installEvt = null; cerrarModal(); } }, "Instalar ahora") : null,
    h("h3", null, "En iPhone"),
    h("ol", { class: "steps" }, h("li", null, "Abre esta página en Safari."), h("li", null, "Toca el botón Compartir (el cuadrado con la flecha hacia arriba)."), h("li", null, "Elige «Añadir a pantalla de inicio» y pulsa «Añadir».")),
    h("h3", null, "En Android"),
    h("ol", { class: "steps" }, h("li", null, "Abre esta página en Chrome."), h("li", null, "Toca los tres puntos de arriba a la derecha."), h("li", null, "Elige «Instalar aplicación» o «Añadir a pantalla de inicio».")),
    h("p", { class: "muted small" }, ios ? "Estás en iPhone: sigue los pasos de arriba." : "Una vez instalada se abre como cualquier otra app y no hace falta volver a escribir la contraseña.")));
}
function abrirAyuda() {
  const sec = (t, ...ps) => h("div", { class: "stack", style: "gap:6px" }, h("h3", null, t), ps.map(p => h("p", null, p)));
  hoja("Cómo funciona", h("div", { class: "stack", style: "gap:16px" },
    sec("1. Cada semana, el pronóstico",
      "En la pestaña Jornada aparecen los 15 partidos de la quiniela con lo que es más probable que pase. Cada barra muestra las posibilidades del 1, la X y el 2, y debajo hay una frase explicando el partido: rachas, lesiones, quién llega mejor.",
      "Ese pronóstico lo prepara un asistente que repasa clasificaciones, resultados recientes y lo que apuesta la gente. Es una ayuda, no una garantía."),
    sec("2. Le toca a quien le toca",
      "Los turnos van Choncha, Fede, Quino y vuelta a empezar. Si una semana no se juega, se pone el número de la jornada siguiente y el turno sigue igual.",
      "El que tiene el turno pulsa «Empezar quiniela». El boleto ya viene marcado con el pronóstico. Toca 1, X o 2 para cambiar lo que quieras: tiene que haber 7 dobles y 7 fijos, como la reducida que jugáis (16 apuestas, 12 €)."),
    sec("3. Sellar",
      "Con el boleto en la mano, se sella en la administración como siempre. Después, en la app, pulsa «Ya la he sellado». A partir de ahí ya no se pueden cambiar los signos."),
    sec("4. Resultados y premio",
      "Cuando terminan los partidos, la app pone sola los resultados, cuenta los aciertos de las 16 columnas y, cuando Loterías publica los premios, calcula lo que has cobrado. Si algo no cuadra, puedes corregirlo a mano y queda apuntado quién cambió qué."),
    sec("5. Ranking y reparto",
      "En Ranking se ve quién va mejor por media de aciertos. En Reparto, cuánto lleva cobrado cada uno y quién le tiene que dar cuánto a quién al final de la temporada."),
    sec("Lo que nadie puede hacer",
      "Todos veis todas las quinielas, pero cada uno solo puede modificar las suyas.")));
}

/* ---------- marcadores en directo (ESPN, sin clave) ----------
   Durante la jornada, cada minuto se piden los marcadores de LaLiga, Segunda y Liga F.
   Son provisionales: el escrutinio y el premio siguen saliendo de los resultados oficiales. */
S.live = {}; S.liveErr = null;
const LIGAS_H = ["esp.1", "esp.2", "esp.copa_del_rey"], LIGAS_F = ["esp.w.1", "esp.copa_de_la_reina"];
const STOP = new Set(["fc", "cf", "cd", "ud", "sd", "rcd", "rc", "sad", "club", "de", "del", "la", "el", "the", "f", "femenino", "women", "fem", "w"]);
const ALIAS = { "at": "atletico", "atl": "atletico", "atletico": "atletico", "athletic": "athletic bilbao", "r": "", "celta": "celta vigo", "betis": "real betis", "sociedad": "real sociedad", "oviedo": "real oviedo", "espanyol": "espanyol", "alaves": "alaves", "coruna": "deportivo", "lacoruna": "deportivo" };
function tokens(s) {
  const t = String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(f\)/g, " ").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const out = [];
  for (const w of t) { if (STOP.has(w)) continue; const a = ALIAS[w]; if (a === "") continue; (a || w).split(" ").forEach(x => out.push(x)); }
  return new Set(out);
}
function parecido(a, b) {
  const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0;
  let inter = 0; A.forEach(x => { if (B.has(x)) inter++; });
  return inter / Math.min(A.size, B.size) * 0.7 + inter / new Set([...A, ...B]).size * 0.3;
}
const esFem = p => /\(F\)/i.test(p.local + p.visitante);
const ymd = d => d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
const horaDe = s => s ? new Date(String(s).replace(" ", "T") + ":00") : null;
/* Los marcadores se siguen mostrando hasta que llegan los resultados oficiales (como mucho 4 días) */
function ventanaDirecto(J) {
  const hs = [...J.partidos.map(p => p.hora), J.pleno && J.pleno.hora].map(horaDe).filter(d => d && !isNaN(d));
  if (!hs.length) return null;
  return { desde: new Date(Math.min(...hs) - 15 * 60e3), hasta: new Date(Math.max(...hs) + 4 * 864e5), dias: [...new Set(hs.map(ymd))] };
}
function leerEvento(ev) {
  const c = (ev.competitions || [])[0] || {}; const cs = c.competitors || [];
  const home = cs.find(x => x.homeAway === "home") || cs[0], away = cs.find(x => x.homeAway === "away") || cs[1];
  if (!home || !away) return null;
  const st = (ev.status || c.status || {}); const ty = st.type || {};
  const nombre = t => [t.displayName, t.shortDisplayName, t.name, t.location].filter(Boolean).join(" ");
  return { id: String(ev.id), home: nombre(home.team || {}), away: nombre(away.team || {}), gh: parseInt(home.score), ga: parseInt(away.score),
    homeId: String((home.team || {}).id || home.id || ""), awayId: String((away.team || {}).id || away.id || ""),
    homeName: (home.team || {}).shortDisplayName || (home.team || {}).displayName || "", awayName: (away.team || {}).shortDisplayName || (away.team || {}).displayName || "",
    details: c.details || [],
    estado: ty.state || "pre", detalle: ty.shortDetail || ty.detail || st.displayClock || "", fecha: ev.date,
    descanso: ty.name === "STATUS_HALFTIME" || /^(HT|Halftime|Descanso)$/i.test(ty.shortDetail || "") };
}
function itemDe(ev) {
  if (!ev) return null;
  const jugando = ev.estado === "in" || ev.estado === "post";
  const ok = jugando && !isNaN(ev.gh) && !isNaN(ev.ga);
  const g = n => n >= 3 ? "M" : String(n);
  return { estado: ev.estado, detalle: ev.detalle, descanso: !!ev.descanso, gh: ok ? ev.gh : null, ga: ok ? ev.ga : null, marcador: ok ? `${ev.gh}-${ev.ga}` : "", signo: ok ? (ev.gh > ev.ga ? "1" : ev.gh === ev.ga ? "X" : "2") : "", goles: ok ? { l: g(ev.gh), v: g(ev.ga) } : null };
}
async function pedirLiga(liga, dia) {
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${liga}/scoreboard?dates=${dia}`, { cache: "no-store" });
  if (!r.ok) throw new Error("http " + r.status);
  const d = await r.json(); return (d.events || []).map(leerEvento).filter(Boolean).map(e => ({ ...e, liga }));
}
function emparejar(p, eventos) {
  if (p.espn) return eventos.find(e => e.id === String(p.espn)) || null;
  let best = null, bs = 0;
  for (const e of eventos) {
    const a = parecido(p.local, e.home), b = parecido(p.visitante, e.away);
    if (a < 0.45 || b < 0.45) continue;
    if (a + b > bs) { bs = a + b; best = e; }
  }
  return best;
}
let tDirecto = null, pidiendo = false;
async function actualizarDirecto() {
  if (pidiendo || S.fase !== "app" || document.visibilityState !== "visible") return;
  const ahora = new Date();
  const activas = Object.values(S.jornadas).filter(J => !J.resultados && J.partidos).map(J => ({ J, v: ventanaDirecto(J) })).filter(x => x.v && ahora >= x.v.desde && ahora <= x.v.hasta);
  if (!activas.length) return;
  pidiendo = true;
  try {
    for (const { J, v } of activas) {
      const todos = [...J.partidos, J.pleno];
      const ligas = new Set(); todos.forEach(p => (esFem(p) ? LIGAS_F : LIGAS_H).forEach(l => ligas.add(l)));
      const pet = []; ligas.forEach(l => v.dias.forEach(d => pet.push(pedirLiga(l, d).catch(() => null))));
      const resps = await Promise.all(pet);
      if (resps.every(x => x === null)) throw new Error("sin respuesta");
      const evs = resps.flat().filter(Boolean);
      const items = J.partidos.map(p => itemDe(emparejar(p, evs)));
      S.live[J.jornada] = { items, pleno: itemDe(emparejar(J.pleno, evs)), at: new Date(), encontrados: items.filter(Boolean).length };
    }
    S.liveErr = null;
  } catch (e) { S.liveErr = new Date(); }
  finally { pidiendo = false; renderSuave(); }
}
function renderSuave() {
  const a = document.activeElement;
  if (a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && document.getElementById("app").contains(a)) { a.addEventListener("blur", () => render(), { once: true }); return; }
  if (S.fase === "app") render();
}
function estadoMini(it) {
  if (!it || it.estado === "pre") return null;
  const fin = it.estado === "post";
  return h("span", { class: "estado-mini " + (fin ? "fin" : "vivo") }, fin ? `Final ${it.marcador}` : `En directo ${it.marcador}${it.detalle ? " · " + it.detalle : ""}`);
}
function chipDirecto(it) {
  if (!it || it.estado === "pre") return null;
  const fin = it.estado === "post";
  return h("div", { class: "row", style: "gap:6px" }, h("span", { class: "pill " + (fin ? "st-sellada" : "live-pill") }, fin ? "Final" : "En directo"),
    h("b", { class: "marcador" }, it.marcador), fin ? null : h("span", { class: "muted small" }, it.detalle));
}
function avisoDirecto(L) {
  const hh = L.at.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  return h("p", { class: "small muted" }, `Marcadores en directo actualizados a las ${hh}. Son provisionales; el escrutinio se hace con los resultados oficiales.`,
    L.encontrados < NPART ? ` (${NPART - L.encontrados} partidos sin marcador todavía).` : "");
}
function iniciarDirecto() { clearInterval(tDirecto); tDirecto = setInterval(actualizarDirecto, 60e3); actualizarDirecto(); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") actualizarDirecto(); });

/* ---------- ficha del partido: goles, tarjetas, estadísticas, forma y clasificación (datos de ESPN) ---------- */
let F = null;
const STATS_FICHA = [["possessionPct", "Posesión", "%"], ["totalShots", "Tiros"], ["shotsOnTarget", "Tiros a puerta"], ["wonCorners", "Córners"],
  ["foulsCommitted", "Faltas"], ["offsides", "Fueras de juego"], ["saves", "Paradas"], ["yellowCards", "Amarillas"], ["redCards", "Rojas"]];
function abrirFicha(J, i) {
  if (F) clearInterval(F.timer);
  F = { J, i, ev: null, sum: null, cargando: true, err: null, timer: null };
  pintarFicha(); cargarFicha();
  F.timer = setInterval(() => { if (F && document.visibilityState === "visible" && (!F.ev || F.ev.estado !== "post" || !F.sum)) cargarFicha(); }, 60e3);
}
async function cargarFicha() {
  const f = F; if (!f) return;
  const p = f.i < NPART ? f.J.partidos[f.i] : f.J.pleno;
  try {
    const d = horaDe(p.hora); if (!d || isNaN(d)) throw new Error("sin fecha");
    let ev = null;
    for (const liga of (esFem(p) ? LIGAS_F : LIGAS_H)) {
      const evs = await pedirLiga(liga, ymd(d)).catch(() => []);
      ev = emparejar(p, evs); if (ev) break;
    }
    if (!ev) throw new Error("no encontrado");
    let sum = null;
    try { const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${ev.liga}/summary?event=${ev.id}`, { cache: "no-store" }); if (r.ok) sum = await r.json(); } catch (e) { }
    if (F !== f) return;
    f.ev = ev; f.sum = sum || f.sum; f.cargando = false; f.err = null; f.at = new Date();
  } catch (e) { if (F !== f) return; f.cargando = false; f.err = e.message; }
  pintarFicha();
}
function pintarFicha() {
  const f = F; if (!f) return;
  const J = f.J, i = f.i, pleno = i >= NPART, p = pleno ? J.pleno : J.partidos[i];
  const ev = f.ev, sum = f.sum;
  const titulo = pleno ? "Pleno al 15" : `Partido ${i + 1}`;
  const body = [];
  // Mientras se descargan los datos, solo el partido y un aviso: la ficha aparece entera de una vez
  if (f.cargando && !ev) {
    hoja(titulo, h("div", { class: "stack" },
      h("div", { class: "fi-top" }, h("div", { class: "fi-eq" }, h("b", null, p.local)), h("div", { class: "fi-marc" }, "–"), h("div", { class: "fi-eq" }, h("b", null, p.visitante))),
      h("div", { class: "fi-carga" }, h("span", { class: "spin", "aria-hidden": "true" }), h("span", { class: "muted small" }, "Cargando goles y estadísticas…"))));
    return;
  }
  // marcador
  const it = ev ? itemDe(ev) : null;
  const estado = !ev ? (f.cargando ? "Buscando el partido…" : "") : ev.estado === "pre" ? `Empieza ${fhora(p.hora)}` : ev.estado === "in" ? (ev.descanso ? "Descanso" : (ev.detalle || "En juego")) : "Final";
  body.push(h("div", { class: "fi-top" },
    h("div", { class: "fi-eq" }, h("b", null, p.local)),
    h("div", { class: "fi-marc" + (ev && ev.estado === "in" ? " vivo" : "") }, it && it.marcador ? `${ev.gh} - ${ev.ga}` : "–"),
    h("div", { class: "fi-eq" }, h("b", null, p.visitante)),
    h("div", { class: "fi-est" + (ev && ev.estado === "in" ? " vivo" : "") }, estado)));
  // nuestro pronóstico
  if (!conPronostico(J)) body.push(h("p", { class: "small muted" }, "El pronóstico de la app para este partido aún no ha salido."));
  else if (!pleno) body.push(h("p", { class: "small" }, h("b", null, "Pronóstico de la app: "), `1 ${p.p1} % · X ${p.pX} % · 2 ${p.p2} % · boleto ${p.sugerido}.`,
    p.publico ? ` La gente: ${p.publico}.` : "", p.nota ? h("span", { class: "muted" }, " " + p.nota) : null));
  else body.push(h("p", { class: "small" }, h("b", null, "Pronóstico de la app: "), `${p.l}-${p.v}.`, p.nota ? h("span", { class: "muted" }, " " + p.nota) : null));
  if (f.err && !ev) body.push(h("p", { class: "muted small" }, f.err === "no encontrado" ? "Este partido no aparece todavía en la fuente de datos (ESPN). Prueba más cerca de la hora del partido." : "No se pudieron cargar los datos del partido. Comprueba la conexión."));
  if (ev) {
    const lado = d => String((d.team || {}).id || "") === ev.homeId ? "l" : "v";
    const nombreJ = d => ((d.athletesInvolved || [])[0] || {}).shortName || ((d.athletesInvolved || [])[0] || {}).displayName || "";
    const goles = ev.details.filter(d => d.scoringPlay && !d.shootout);
    const rojas = ev.details.filter(d => d.redCard), amarillas = ev.details.filter(d => d.yellowCard);
    const filaEv = (d, txt) => h("div", { class: "fi-ev " + lado(d) }, h("span", { class: "fi-min" }, (d.clock || {}).displayValue || ""), h("span", null, txt));
    if (goles.length || ev.estado !== "pre") body.push(h("div", { class: "stack", style: "gap:4px" }, h("span", { class: "label" }, "Goles"),
      goles.length ? goles.map(d => filaEv(d, "⚽ " + nombreJ(d) + (d.penaltyKick ? " (penalti)" : "") + (d.ownGoal ? " (en propia)" : ""))) : h("span", { class: "muted small" }, "Sin goles")));
    if (rojas.length || amarillas.length) body.push(h("div", { class: "stack", style: "gap:4px" }, h("span", { class: "label" }, "Tarjetas"),
      [...rojas.map(d => [d, "🟥"]), ...amarillas.map(d => [d, "🟨"])].sort((a, b) => ((a[0].clock || {}).value || 0) - ((b[0].clock || {}).value || 0)).map(([d, t]) => filaEv(d, t + " " + nombreJ(d)))));
  }
  if (sum) {
    // estadísticas
    const tms = (sum.boxscore && sum.boxscore.teams) || [];
    const tH = tms.find(t => String(t.team.id) === (ev && ev.homeId)) || tms[0], tA = tms.find(t => String(t.team.id) === (ev && ev.awayId)) || tms[1];
    const val = (t, n) => { const x = ((t && t.statistics) || []).find(y => y.name === n); return x ? parseFloat(x.displayValue) : null; };
    const filas = STATS_FICHA.map(([n, l, u]) => { const a = val(tH, n), b = val(tA, n); if (a == null || b == null || (ev && ev.estado === "pre")) return null;
      const tot = a + b || 1; return h("div", { class: "fi-st" }, h("span", { class: "fi-st-v" }, String(a).replace(".", ",") + (u ? " " + u : "")), h("div", { class: "fi-st-c" }, h("span", { class: "small muted" }, l),
        h("div", { class: "fi-bar" }, h("i", { class: "a", style: `width:${100 * a / tot}%` }), h("i", { class: "b", style: `width:${100 * b / tot}%` }))), h("span", { class: "fi-st-v" }, String(b).replace(".", ",") + (u ? " " + u : ""))); }).filter(Boolean);
    if (filas.length) body.push(h("div", { class: "stack", style: "gap:6px" }, h("span", { class: "label" }, "Estadísticas"), filas));
    // forma
    const forma = (sum.lastFiveGames || []).map(t => ({ id: String((t.team || {}).id || ""), evs: (t.events || []).slice(-5) }));
    const chipF = e => { const r = { W: "V", D: "E", L: "D" }[e.gameResult] || "?"; return h("span", { class: "forma f-" + r, title: `${e.atVs === "@" ? "en" : "contra"} ${(e.opponent || {}).displayName || ""} ${e.score || ""}` }, r); };
    const fH = forma.find(x => ev && x.id === ev.homeId) || forma[0], fA = forma.find(x => ev && x.id === ev.awayId) || forma[1];
    // clasificación
    const ent = (((sum.standings || {}).groups || [])[0] || {}).standings ? sum.standings.groups[0].standings.entries || [] : [];
    const pos = id => { const k = ent.findIndex(x => String(x.id) === id); if (k < 0) return null; const st = n => ((ent[k].stats || []).find(y => y.name === n) || {}).displayValue; return `${st("rank") || k + 1}º · ${st("points") || "?"} pts`; };
    if ((fH && fH.evs.length) || ent.length) body.push(h("div", { class: "stack", style: "gap:6px" }, h("span", { class: "label" }, "Cómo llegan"),
      h("div", { class: "fi-forma" },
        h("div", { class: "stack", style: "gap:4px" }, h("b", { class: "small" }, p.local), ev && pos(ev.homeId) ? h("span", { class: "small muted" }, pos(ev.homeId)) : null, h("div", { class: "row", style: "gap:3px" }, fH ? fH.evs.map(chipF) : null)),
        h("div", { class: "stack", style: "gap:4px;align-items:flex-end" }, h("b", { class: "small" }, p.visitante), ev && pos(ev.awayId) ? h("span", { class: "small muted" }, pos(ev.awayId)) : null, h("div", { class: "row", style: "gap:3px" }, fA ? fA.evs.map(chipF) : null))),
      h("span", { class: "small muted" }, "Últimos 5 partidos (de más antiguo a más reciente): V victoria, E empate, D derrota.")));
  }
  if (sum) {
    // cara a cara
    const serie = (sum.seasonseries || []).find(x => x.type === "head-to-head") || (sum.seasonseries || [])[0];
    const h2h = ((serie && serie.events) || []).filter(x => x.competitors && x.competitors.length === 2).slice(0, 5);
    if (h2h.length && ev) {
      let gL = 0, gV = 0, emp = 0;
      const lineas = h2h.map(x => {
        const ch = x.competitors.find(c => c.homeAway === "home"), ca = x.competitors.find(c => c.homeAway === "away");
        const gh = parseInt(ch.score), ga = parseInt(ca.score);
        const ganaId = gh > ga ? String(ch.team.id) : ga > gh ? String(ca.team.id) : null;
        if (!ganaId) emp++; else if (ganaId === ev.homeId) gL++; else gV++;
        return h("div", { class: "fi-h2h" }, h("span", { class: "muted small" }, x.date ? new Date(x.date).toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "2-digit" }) : ""),
          h("span", { class: "fi-h2h-l" + (ganaId === String(ch.team.id) ? " gana" : "") }, ch.team.shortDisplayName || ch.team.displayName),
          h("b", null, `${ch.score}-${ca.score}`), h("span", { class: "fi-h2h-v" + (ganaId === String(ca.team.id) ? " gana" : "") }, ca.team.shortDisplayName || ca.team.displayName));
      });
      body.push(h("div", { class: "stack", style: "gap:4px" }, h("span", { class: "label" }, `Últimos cara a cara · ${p.local} ${gL} · empates ${emp} · ${p.visitante} ${gV}`), lineas));
    }
    // alineaciones
    const ros = sum.rosters || [];
    const rH = ros.find(x => x.homeAway === "home"), rA = ros.find(x => x.homeAway === "away");
    const lista = (rr, alin) => { if (!rr || !(rr.roster || []).length) return null;
      const tit = rr.roster.filter(x => x.starter), ent = rr.roster.filter(x => !x.starter && x.subbedIn), banq = rr.roster.filter(x => !x.starter && !x.subbedIn);
      const pj = x => h("div", { class: "fi-jug" }, h("span", { class: "fi-dorsal" }, x.jersey || ""), h("span", null, (x.athlete || {}).shortName || (x.athlete || {}).displayName || ""), x.subbedOut ? h("span", { class: "bad small", title: "Sustituido" }, " ↓") : null, x.subbedIn ? h("span", { class: "ok small", title: "Entró" }, " ↑") : null);
      return h("div", { class: "stack", style: "gap:2px;align-items:" + alin }, h("b", { class: "small" }, rr.formation ? `Sistema ${rr.formation}` : "Titulares"), tit.map(pj),
        ent.length ? [h("span", { class: "muted small", style: "margin-top:4px" }, "Entraron"), ent.map(pj)] : null,
        banq.length ? h("span", { class: "muted small", style: "margin-top:4px" }, "Banquillo: " + banq.map(x => (x.athlete || {}).shortName).join(", ")) : null); };
    const lH = lista(rH, "flex-start"), lA = lista(rA, "flex-end");
    body.push(h("div", { class: "stack", style: "gap:6px" }, h("span", { class: "label" }, "Alineaciones"),
      lH || lA ? h("div", { class: "fi-forma" }, lH || h("span"), lA || h("span")) : h("span", { class: "muted small" }, "Se publican alrededor de una hora antes del partido. Las bajas por lesión o sanción no las da esta fuente: las comenta la nota del pronóstico.")));
  }
  if (ev) body.push(h("p", { class: "small muted" }, "Datos de ESPN" + (f.at ? `, actualizados a las ${f.at.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}` : "") + (ev.estado === "in" ? "; se refrescan cada minuto." : ".")));
  hoja(titulo, h("div", { class: "stack" }, body));
}

/* ---------- inicio ---------- */
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
    reg.update().catch(() => { });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => { }); });
  }).catch(() => { });
  // Cuando se instala una versión nueva de la app, se recarga sola una vez
  let recargada = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (recargada) return; recargada = true; hayVersionNueva(); });
}
/* Recargar sin cortar la renovación de la sesión: al volver al móvil tras un rato, la sesión se renueva;
   si la página se recarga justo en ese momento, el servidor da la sesión por usada y pide entrar otra vez. */
let recargando = false;
async function recargarSeguro() {
  if (recargando) return; recargando = true;
  diag("actualizar a versión nueva");
  try { await new Promise(r => setTimeout(r, 1500)); await API.session(); } catch (e) { }
  location.reload();
}
/* Hay versión nueva: no se recarga sola (podría cortar la sesión); se avisa con un botón */
let avisoVersion = false;
function hayVersionNueva() {
  if (avisoVersion || S.fase !== "app") { if (S.fase !== "app") recargarSeguro(); return; }
  avisoVersion = true;
  const b = h("div", { class: "note row spread", style: "position:fixed;left:12px;right:12px;bottom:12px;z-index:50;box-shadow:0 4px 16px rgba(0,0,0,.2)" },
    h("span", null, "Hay una versión nueva de la app."), h("button", { class: "btn go", onclick: recargarSeguro }, "Actualizar"));
  document.body.append(b);
}
/* Avisar si hay una versión nueva publicada mientras la app está abierta */
const VERSION_APP = (document.querySelector('script[src*="app.js"]') || {}).src || "";
async function comprobarVersion() {
  try {
    const html = await fetch("index.html?_=" + Date.now(), { cache: "no-store" }).then(r => r.text());
    const m = html.match(/app\.js\?v=\d+/);
    if (m && VERSION_APP && !VERSION_APP.includes(m[0])) hayVersionNueva();
  } catch (e) { }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") comprobarVersion(); });
setInterval(comprobarVersion, 10 * 60e3);
arrancar();
