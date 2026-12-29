// ==========================================
// AVISOS DEL CORREO (monotributo, facturas…)
// Un programita en la cuenta de Google del dueño (Apps Script) revisa
// Gmail cada hora y deja avisos en la app. Acá:
// - Cartel arriba para los dueños con los avisos pendientes.
// - "Listo" lo marca como hecho (queda quién y cuándo).
// - Pantalla para conectar: muestra la llave y el programita para copiar.
// Necesita el script 36_avisos_correo.sql.
// ==========================================
const CLAVE_AVISOS = "pos_avisos";
let avisosCache = leerJSONGuardado(CLAVE_AVISOS) || [];
let avisosDisponible = true;

async function sincronizarAvisos() {
  if (!sesion || !navigator.onLine || !permisos.dueno) return;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/avisos?select=*&order=creado_en.desc&limit=60`, { headers: headersSupabase() });
  if (r.status === 404) { avisosDisponible = false; dibujarCartelAvisos(); return; }
  if (!r.ok) return;
  avisosDisponible = true;
  avisosCache = await r.json();
  localStorage.setItem(CLAVE_AVISOS, JSON.stringify(avisosCache));
  dibujarCartelAvisos();
}
function limpiarAvisos() {
  avisosCache = [];
  localStorage.removeItem(CLAVE_AVISOS);
  dibujarCartelAvisos();
}

const fechaAviso = (iso) => iso ? new Date(String(iso).length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString("es-UY", { day: "numeric", month: "short" }) : "";

function dibujarCartelAvisos() {
  let cartel = document.getElementById("cartel-avisos");
  const pendientes = permisos.dueno ? avisosCache.filter((a) => !a.hecho) : [];
  if (!pendientes.length) { cartel?.remove(); return; }
  if (!cartel) {
    cartel = document.createElement("div");
    cartel.id = "cartel-avisos";
    cartel.className = "cartel-avisos";
    cartel.setAttribute("role", "status");
    const main = document.querySelector("main") || document.body;
    main.prepend(cartel);
  }
  cartel.innerHTML = pendientes.slice(0, 3).map((a) => {
    const vence = a.vence ? new Date(a.vence + "T12:00:00") : null;
    const dias = vence ? Math.round((vence - new Date(new Date().toDateString())) / 86400000) : null;
    const urg = dias !== null && dias <= 3;
    const cuando = dias === null ? "" : dias < 0 ? ` · venció el ${fechaAviso(a.vence)}` : dias === 0 ? " · vence HOY" : dias === 1 ? " · vence mañana" : ` · vence el ${fechaAviso(a.vence)}`;
    return `<div class="aviso-fila ${urg ? "urgente" : ""}">
      <span class="aviso-icono" aria-hidden="true">📩</span>
      <div class="aviso-texto"><strong>${esc(a.titulo)}</strong>
        <span class="item-sub">${a.monto ? fmt(a.monto) + " · " : ""}llegó el ${esc(fechaAviso(a.recibido_en || a.creado_en))}${esc(cuando)}</span></div>
      ${a.enlace ? `<a class="btn-secundario aviso-btn" href="${esc(a.enlace)}" target="_blank" rel="noopener">Ver mail</a>` : ""}
      <button type="button" class="btn-primario aviso-btn" data-hecho="${esc(a.id)}">✓ Listo</button>
    </div>`;
  }).join("") + (pendientes.length > 3 ? `<button type="button" class="btn-link aviso-mas" id="aviso-ver-todos">+${pendientes.length - 3} avisos más</button>` : "");
  cartel.querySelectorAll("[data-hecho]").forEach((b) => b.addEventListener("click", () => marcarAvisoHecho(b.dataset.hecho)));
  cartel.querySelector("#aviso-ver-todos")?.addEventListener("click", abrirAvisosCorreo);
}

async function marcarAvisoHecho(id) {
  if (!navigator.onLine) { avisar("Para marcarlo hace falta internet."); return; }
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/avisos?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal" }),
    body: JSON.stringify({ hecho: true, hecho_por: perfil?.nombre || "", hecho_en: new Date().toISOString() })
  });
  if (!resp.ok) { avisar("No se pudo marcar. Probá de nuevo."); return; }
  const a = avisosCache.find((x) => x.id === id);
  if (a) { a.hecho = true; a.hecho_por = perfil?.nombre || ""; a.hecho_en = new Date().toISOString(); }
  localStorage.setItem(CLAVE_AVISOS, JSON.stringify(avisosCache));
  dibujarCartelAvisos();
  dibujarListaAvisos();
  avisar("Listo ✔");
}

// ---------- Pantalla: avisos y cómo conectar Gmail ----------
function abrirAvisosCorreo() {
  if (!permisos.dueno) return;
  let modal = document.getElementById("modal-avisos");
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "modal modal-encima";
    modal.id = "modal-avisos";
    modal.innerHTML = `<div class="modal-contenido modal-ancho">
      <div class="modal-header"><h2>📩 Avisos del correo</h2><button type="button" class="btn-cerrar" data-cerrar aria-label="Cerrar">✕</button></div>
      <div id="avisos-lista"></div>
      <details class="avisos-conectar" id="avisos-conectar"><summary>⚙️ Conectar Gmail (se hace una sola vez)</summary><div id="avisos-pasos"></div></details>
    </div>`;
    document.body.appendChild(modal);
    modal.querySelector("[data-cerrar]").addEventListener("click", () => modal.classList.add("oculto"));
    modal.querySelector("#avisos-conectar").addEventListener("toggle", (e) => { if (e.target.open) dibujarPasosConectar(); });
  }
  modal.classList.remove("oculto");
  dibujarListaAvisos();
  sincronizarAvisos().then(dibujarListaAvisos).catch(() => {});
}

function dibujarListaAvisos() {
  const cont = document.getElementById("avisos-lista");
  if (!cont) return;
  if (!avisosDisponible) {
    cont.innerHTML = `<p class="ayuda-panel">Para usar los avisos, corré el script <strong>36_avisos_correo.sql</strong> en Supabase.</p>`;
    document.getElementById("avisos-conectar").classList.add("oculto");
    return;
  }
  cont.innerHTML = avisosCache.length ? `<div class="avisos-tabla">${avisosCache.map((a) => `
    <div class="aviso-linea ${a.hecho ? "hecho" : ""}">
      <span aria-hidden="true">${a.hecho ? "✅" : "📩"}</span>
      <span><strong>${esc(a.titulo)}</strong><span class="item-sub"> · ${esc(fechaAviso(a.recibido_en || a.creado_en))}${a.monto ? " · " + fmt(a.monto) : ""}${a.vence ? " · vence " + esc(fechaAviso(a.vence)) : ""}${a.hecho ? ` · listo (${esc(a.hecho_por || "")})` : ""}</span></span>
      ${a.hecho ? "" : `<button type="button" class="btn-secundario" data-hecho="${esc(a.id)}">✓ Listo</button>`}
    </div>`).join("")}</div>`
    : `<p class="ayuda-panel">Todavía no llegó ningún aviso. Cuando conectes Gmail, acá aparecen los mails del monotributo y lo que elijas.</p>`;
  cont.querySelectorAll("[data-hecho]").forEach((b) => b.addEventListener("click", () => marcarAvisoHecho(b.dataset.hecho)));
}

async function dibujarPasosConectar() {
  const cont = document.getElementById("avisos-pasos");
  if (!perfil || perfil.rol !== "dueno") {
    cont.innerHTML = `<p class="ayuda-panel">Esto lo conecta el dueño principal desde su usuario.</p>`;
    return;
  }
  cont.innerHTML = `<p class="item-sub">Cargando…</p>`;
  let llave = "";
  try {
    llave = await rpcAvisos("ver_llave_correo");
  } catch (e) {
    cont.innerHTML = `<p class="ayuda-panel">No se pudo leer la llave: ${esc(e.message)}</p>`;
    return;
  }
  const codigo = codigoAppsScript(llave);
  cont.innerHTML = `
    <ol class="avisos-pasos">
      <li>En la computadora, entrá a <strong>script.google.com</strong> con tu cuenta de Gmail y tocá <strong>Nuevo proyecto</strong>. Ponele de nombre "Avisos almacén".</li>
      <li>Borrá lo que aparece y pegá este programita (ya tiene tu llave puesta):
        <div class="avisos-codigo"><textarea id="avisos-codigo" readonly rows="8" spellcheck="false">${esc(codigo)}</textarea>
        <button type="button" class="btn-primario" id="avisos-copiar">📋 Copiar el programita</button></div></li>
      <li>Tocá 💾 <strong>Guardar</strong>. Arriba, en la lista de funciones, elegí <strong>instalar</strong> y tocá <strong>▶ Ejecutar</strong>.</li>
      <li>Google te va a pedir permiso: elegí tu cuenta → <strong>Configuración avanzada</strong> → <strong>Ir a Avisos almacén</strong> → <strong>Permitir</strong>. (Aparece ese cartel porque el programita es tuyo y no de una empresa.)</li>
      <li>¡Listo! Revisa tu correo cada hora. Para probar ya, elegí <strong>revisarCorreo</strong> y ▶ Ejecutar.</li>
    </ol>
    <p class="item-sub">Busca los avisos de BPS (<strong>"Aviso vencimiento de factura"</strong>) de los últimos 30 días. Para sumar otros (UTE, OSE, el contador…) agregá una línea en <code>BUSQUEDAS</code>, o pedíselo a Claude.</p>
    <p class="item-sub">🔒 Tu correo no sale de tu cuenta de Google: a la app solo llega el asunto, un resumen corto, el monto y el vencimiento del mail que coincide. Si alguna vez se compartió la llave sin querer: <button type="button" class="btn-link" id="avisos-nueva-llave">cambiar la llave</button> (después hay que pegar el programita de nuevo).</p>`;
  cont.querySelector("#avisos-copiar").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(codigo); avisar("Programita copiado ✔"); }
    catch { const t = cont.querySelector("#avisos-codigo"); t.select(); document.execCommand("copy"); avisar("Programita copiado ✔"); }
  });
  cont.querySelector("#avisos-nueva-llave").addEventListener("click", async () => {
    const ok = await dialogo({ icono: "🔑", titulo: "¿Cambiar la llave?", texto: "El programita viejo deja de funcionar hasta que pegues el nuevo.", textoSi: "Cambiar", peligro: true });
    if (!ok) return;
    try { await rpcAvisos("nueva_llave_correo"); avisar("Llave nueva lista. Copiá y pegá el programita de nuevo."); dibujarPasosConectar(); }
    catch (e) { avisar("No se pudo: " + e.message); }
  });
}

async function rpcAvisos(fn) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: headersSupabase({ "Content-Type": "application/json" }), body: "{}" });
  const txt = await resp.text();
  let d = null; try { d = JSON.parse(txt); } catch {}
  if (!resp.ok) throw new Error(d?.message || `Error ${resp.status}`);
  return d;
}

// El programita para Google Apps Script (corre en la cuenta de Gmail del dueño)
function codigoAppsScript(llave) {
  return `// Avisos del almacén: revisa tu Gmail y deja avisos en la app.
// Corre solo en TU cuenta de Google. A la app solo llega el asunto,
// un resumen corto, el monto y el vencimiento de los mails que coinciden.
const SUPABASE_URL = "${SUPABASE_URL}";
const CLAVE_PUBLICA = "${SUPABASE_ANON_KEY}";
const LLAVE = "${llave}";

// Qué mails buscar (como en el buscador de Gmail). Podés agregar más líneas.
const BUSQUEDAS = [
  { nombre: "Monotributo BPS", consulta: '"Aviso vencimiento de factura" newer_than:30d' },
  // { nombre: "UTE", consulta: "from:ute newer_than:14d" },
];

function revisarCorreo() {
  BUSQUEDAS.forEach(function (b) {
    GmailApp.search(b.consulta, 0, 20).forEach(function (hilo) {
      hilo.getMessages().forEach(function (m) { enviarAviso(b.nombre, m); });
    });
  });
}

function enviarAviso(nombre, m) {
  const texto = (m.getPlainBody() || "").replace(/\\s+/g, " ").trim();
  const asunto = m.getSubject() || nombre;
  const resp = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/rpc/aviso_desde_correo", {
    method: "post",
    contentType: "application/json",
    headers: { apikey: CLAVE_PUBLICA },
    muteHttpExceptions: true,
    payload: JSON.stringify({
      p_llave: LLAVE,
      p_clave: "gmail:" + m.getId(),
      p_titulo: nombre + ": " + asunto,
      p_detalle: texto.slice(0, 300),
      p_remitente: m.getFrom(),
      p_monto: buscarMonto(asunto + " " + texto),
      p_vence: buscarVencimiento(texto),
      p_enlace: "https://mail.google.com/mail/u/0/#all/" + m.getId(),
      p_recibido: m.getDate().toISOString()
    })
  });
  if (resp.getResponseCode() >= 300) console.log("No se pudo enviar: " + resp.getContentText());
}

// "$ 1.850,00" → 1850
function buscarMonto(t) {
  const r = t.match(/\\$\\s?(\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,2})?|\\d+(?:,\\d{1,2})?)/);
  return r ? Number(r[1].replace(/\\./g, "").replace(",", ".")) : null;
}

// "vence el 10/01/2027" o "vencimiento: 10/1/27" → 2027-01-10
function buscarVencimiento(t) {
  const r = t.match(/venc\\w*[^\\d]{0,25}(\\d{1,2})[\\/\\-.](\\d{1,2})[\\/\\-.](\\d{2,4})/i);
  if (!r) return null;
  const anio = r[3].length === 2 ? "20" + r[3] : r[3];
  return anio + "-" + ("0" + r[2]).slice(-2) + "-" + ("0" + r[1]).slice(-2);
}

// Ejecutá esta UNA vez: deja revisando el correo cada hora.
function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("revisarCorreo").timeBased().everyHours(1).create();
  revisarCorreo();
}
`;
}

// Botón en el Panel (dueños)
function alAplicarPermisosAvisos() {
  dibujarCartelAvisos();
  const vista = document.getElementById("vista-panel");
  let b = document.getElementById("panel-avisos-barra");
  if (!permisos.dueno || !vista) { b?.remove(); return; }
  if (!b) {
    b = document.createElement("button");
    b.type = "button";
    b.id = "panel-avisos-barra";
    b.className = "panel-avisos-barra";
    b.innerHTML = `<span aria-hidden="true">📩</span><span><strong>Avisos del correo</strong><span class="item-sub">Monotributo y lo que elijas, directo de tu Gmail</span></span><span class="panel-tarjetas-ver">Ver avisos</span>`;
    b.addEventListener("click", abrirAvisosCorreo);
    const tarj = document.getElementById("panel-tarjetas-barra");
    if (tarj) tarj.after(b); else vista.prepend(b);
  }
}
