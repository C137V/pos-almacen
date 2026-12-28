// ==========================================
// TARJETAS DE COMPRAS (huellitas)
// - Caja: el cliente dice su código de 4 números → se pone sola la tarjeta.
//   Al guardar la venta se pide la huellita a Supabase, que la controla
//   contra la venta real. Con la tarjeta completa, la compra tiene el %.
// - Panel (dueño): tarjetas, movimientos, correcciones, reglas y cartel QR.
// El cliente usa tarjeta.html (no tiene nada de la app).
// Necesita el script 35_tarjetas.sql.
// ==========================================
const CLAVE_TARJETAS = "pos_tarjetas";
const CLAVE_TARJETA_COLA = "pos_tarjeta_cola";
const URL_TARJETA_CLIENTE = "https://c137v.github.io/pos-almacen/tarjeta.html";
let tarjetasCache = leerJSONGuardado(CLAVE_TARJETAS) || { lista: [], reglas: null };
let tarjetaCola = leerJSONGuardado(CLAVE_TARJETA_COLA) || [];
let tarjetasDisponible = true;
let ventaTarjeta = null; // { t, porCodigo, usarPremio }

const reglasTarjeta = () => tarjetasCache.reglas;
const tarjetasActivas = () => !!(tarjetasDisponible && reglasTarjeta()?.tarjeta_activa);
const tarjetaCompleta = (t) => t && reglasTarjeta() && t.sellos >= reglasTarjeta().tarjeta_meta;

function guardarTarjetasLocal() {
  localStorage.setItem(CLAVE_TARJETAS, JSON.stringify(tarjetasCache));
  localStorage.setItem(CLAVE_TARJETA_COLA, JSON.stringify(tarjetaCola));
}
function limpiarTarjetas() {
  tarjetasCache = { lista: [], reglas: null };
  tarjetaCola = [];
  localStorage.removeItem(CLAVE_TARJETAS);
  localStorage.removeItem(CLAVE_TARJETA_COLA);
}

async function rpcTarjeta(fn, args) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: headersSupabase({ "Content-Type": "application/json" }),
    body: JSON.stringify(args)
  });
  const txt = await resp.text();
  let data = null;
  try { data = txt ? JSON.parse(txt) : null; } catch {}
  if (!resp.ok) {
    const e = new Error(data?.message || `Error ${resp.status}`);
    e.status = resp.status;
    throw e;
  }
  return data;
}

// ---------- Sincronizar ----------
async function sincronizarTarjetas() {
  if (!sesion || !navigator.onLine || !permisos.caja) return;
  const rr = await fetch(`${SUPABASE_URL}/rest/v1/configuracion?id=eq.1&select=tarjeta_activa,tarjeta_minimo,tarjeta_meta,tarjeta_pct,tarjeta_medios`, { headers: headersSupabase() });
  if (rr.status === 400 || rr.status === 404) { tarjetasDisponible = false; return; }
  if (!rr.ok) return;
  tarjetasDisponible = true;
  const reglas = (await rr.json())[0] || null;
  await vaciarColaTarjetas();
  const rl = await fetch(`${SUPABASE_URL}/rest/v1/tarjetas?select=id,codigo,nombre,telefono,sellos,completas,activa,creado_en&order=nombre&limit=5000`, { headers: headersSupabase() });
  if (!rl.ok) return;
  const lista = (await rl.json()).map((t) => {
    // Lo que todavía está en la cola ya se ve aplicado
    const pend = tarjetaCola.filter((c) => c.tarjeta_id === t.id);
    let sellos = t.sellos;
    pend.forEach((c) => { sellos = c.tipo === "premio" ? 0 : sellos + 1; });
    return { ...t, sellos };
  });
  tarjetasCache = { lista, reglas };
  guardarTarjetasLocal();
  actualizarBarraTarjetasPanel();
}

async function vaciarColaTarjetas() {
  const quedan = [];
  for (const c of tarjetaCola) {
    try {
      const d = c.tipo === "premio"
        ? await rpcTarjeta("tarjeta_premio", { p_tarjeta: c.tarjeta_id, p_movimiento: c.movimiento_id, p_monto_original: c.monto_original, p_por_codigo: c.por_codigo })
        : await rpcTarjeta("tarjeta_sellar", { p_tarjeta: c.tarjeta_id, p_movimiento: c.movimiento_id, p_por_codigo: c.por_codigo });
      if (d && c.tipo === "sello" && !d.repetido) { /* ok */ }
    } catch (e) {
      // La venta todavía no subió: se reintenta (hasta 3 días)
      if (/VENTA_NO_SUBIDA/.test(e.message) || !e.status || e.status >= 500) {
        if (Date.now() - c.creado < 3 * 86400000) quedan.push(c);
        continue;
      }
      if (e.status === 404) { quedan.push(c); tarjetasDisponible = false; continue; }
      avisar(`⭐ La huellita de ${c.nombre} no se sumó: ${e.message}`);
    }
  }
  tarjetaCola = quedan;
  guardarTarjetasLocal();
}

// ---------- En la venta ----------
function crearBloqueTarjetaVenta() {
  if (document.getElementById("tarjeta-venta")) return;
  const ancla = document.getElementById("btn-sumar-fiado-venta");
  if (!ancla) return;
  const div = document.createElement("div");
  div.id = "tarjeta-venta";
  div.className = "tarjeta-venta oculto";
  div.innerHTML = `
    <label for="venta-tarjeta">⭐ Tarjeta del cliente <small>código de 4 números o nombre</small></label>
    <input type="text" id="venta-tarjeta" class="tarjeta-cod" maxlength="30" autocomplete="off" placeholder="0000">
    <div id="venta-tarjeta-sug" class="tarjeta-sug"></div>
    <div id="venta-tarjeta-chip" aria-live="polite"></div>`;
  ancla.before(div);
  const input = div.querySelector("#venta-tarjeta");
  // Que los números no elijan el medio de pago mientras se escribe acá
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return;
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      div.querySelector("#venta-tarjeta-sug button")?.click();
    }
  });
  input.addEventListener("input", buscarTarjetaVenta);
}

function alAbrirVentaTarjeta() {
  crearBloqueTarjetaVenta();
  ventaTarjeta = null;
  const bloque = document.getElementById("tarjeta-venta");
  if (!bloque) return;
  bloque.classList.toggle("oculto", !tarjetasActivas());
  document.getElementById("venta-tarjeta").value = "";
  document.getElementById("venta-tarjeta-sug").innerHTML = "";
  dibujarChipTarjeta();
}

function buscarTarjetaVenta() {
  const input = document.getElementById("venta-tarjeta");
  const sug = document.getElementById("venta-tarjeta-sug");
  const txt = input.value.trim();
  sug.innerHTML = "";
  if (/^\d+$/.test(txt)) {
    if (txt.length < 4) return;
    const t = tarjetasCache.lista.find((x) => x.codigo === txt.slice(0, 4));
    if (!t) { mostrarErrorTarjeta(`No hay ninguna tarjeta con el código ${txt.slice(0, 4)}. Revisalo con el cliente.`); input.select(); return; }
    elegirTarjetaVenta(t, true);
    return;
  }
  if (txt.length < 3) { dibujarChipTarjeta(); return; }
  const q = sinTildes(txt), num = txt.replace(/\D/g, "");
  const encontradas = tarjetasCache.lista
    .filter((t) => t.activa && (sinTildes(t.nombre).includes(q) || (num.length >= 3 && t.telefono.includes(num))))
    .slice(0, 4);
  sug.innerHTML = encontradas.length
    ? encontradas.map((t) => `<button type="button" data-t="${esc(t.id)}">${esc(t.nombre)} <span class="item-sub">···${esc(t.telefono.slice(-3))}</span></button>`).join("")
    : `<span class="item-sub">No hay tarjetas con ese nombre.</span>`;
  sug.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () =>
    elegirTarjetaVenta(tarjetasCache.lista.find((t) => t.id === b.dataset.t), false)));
}

function mostrarErrorTarjeta(txt) {
  document.getElementById("venta-tarjeta-chip").innerHTML = `<div class="tarjeta-error">${esc(txt)}</div>`;
}

function elegirTarjetaVenta(t, porCodigo) {
  if (!t) return;
  if (!t.activa) { mostrarErrorTarjeta("Esa tarjeta está dada de baja."); return; }
  ventaTarjeta = { t, porCodigo, usarPremio: tarjetaCompleta(t) };
  const input = document.getElementById("venta-tarjeta");
  input.value = "";
  input.blur();
  document.getElementById("venta-tarjeta-sug").innerHTML = "";
  dibujarChipTarjeta();
  actualizarTotalVenta();
}

function quitarTarjetaVenta() {
  ventaTarjeta = null;
  dibujarChipTarjeta();
  actualizarTotalVenta();
}

// Lo que se descuenta de la compra (solo si se usa el premio)
function descuentoTarjetaVenta(base) {
  if (!ventaTarjeta?.usarPremio || !tarjetaCompleta(ventaTarjeta.t)) return 0;
  return Math.round(base * reglasTarjeta().tarjeta_pct) / 100;
}
const montoBaseVenta = () => parseFloat(document.getElementById("venta-monto").value) || 0;

function dibujarChipTarjeta() {
  const cont = document.getElementById("venta-tarjeta-chip");
  if (!cont) return;
  const input = document.getElementById("venta-tarjeta");
  if (!ventaTarjeta) { cont.innerHTML = ""; input?.classList.remove("oculto"); return; }
  input.classList.add("oculto");
  const { t } = ventaTarjeta, r = reglasTarjeta();
  const completa = tarjetaCompleta(t);
  const base = montoBaseVenta(), desc = descuentoTarjetaVenta(base);
  cont.innerHTML = `
    <div class="tarjeta-chip">
      <span class="tarjeta-pata" aria-hidden="true">🐾</span>
      <div><strong>${esc(t.nombre)}</strong><div class="item-sub">${t.sellos}/${r.tarjeta_meta} huellitas${ventaTarjeta.porCodigo ? "" : " · elegida sin código"}</div></div>
      <button type="button" class="btn-secundario tarjeta-x" id="tarjeta-quitar" aria-label="Quitar tarjeta de la venta">✕</button>
    </div>
    ${completa ? (ventaTarjeta.usarPremio
      ? `<div class="tarjeta-premio">🎁 <div><strong>${esc(t.nombre)} completó su tarjeta</strong><div>Descuento tarjeta −${r.tarjeta_pct}%: −${fmt(desc)} · A cobrar <strong>${fmt(base - desc)}</strong></div></div>
         <button type="button" class="btn-secundario" id="tarjeta-guardar-premio">Guardar para otra compra</button></div>`
      : `<div class="tarjeta-premio guardado">El premio queda para la próxima compra. <button type="button" class="btn-secundario" id="tarjeta-usar-premio">Usarlo ahora</button></div>`) : ""}`;
  cont.querySelector("#tarjeta-quitar").addEventListener("click", quitarTarjetaVenta);
  cont.querySelector("#tarjeta-guardar-premio")?.addEventListener("click", () => { ventaTarjeta.usarPremio = false; dibujarChipTarjeta(); actualizarTotalVenta(); });
  cont.querySelector("#tarjeta-usar-premio")?.addEventListener("click", () => { ventaTarjeta.usarPremio = true; dibujarChipTarjeta(); actualizarTotalVenta(); });
}

// Después de guardar la venta: huellita o premio
function alGuardarVentaTarjeta(mov, montoBase, vt) {
  if (!vt || !mov) return;
  const r = reglasTarjeta(), t = tarjetasCache.lista.find((x) => x.id === vt.t.id) || vt.t;
  const encolar = (tipo) => {
    tarjetaCola.push({ tipo, tarjeta_id: t.id, nombre: t.nombre, movimiento_id: mov.id, monto_original: redondear(montoBase), por_codigo: vt.porCodigo, creado: Date.now() });
    guardarTarjetasLocal();
  };
  if (vt.usarPremio && tarjetaCompleta(t)) {
    encolar("premio");
    t.sellos = 0;
    t.completas = (t.completas || 0) + 1;
    avisar(`🎁 ${t.nombre} usó su premio: −${fmt(montoBase - mov.monto)}. Su tarjeta empieza de nuevo.`);
  } else if (tarjetaCompleta(t)) {
    avisar(`⭐ Venta guardada. El premio de ${t.nombre} queda para la próxima.`);
    return;
  } else if (!r.tarjeta_medios.includes(mov.medio)) {
    avisar(`⭐ ${medioPorId(mov.medio).nombre}: no suma huellita (solo ${r.tarjeta_medios.map((m) => medioPorId(m).nombre.toLowerCase()).join(" o ")}).`);
    return;
  } else if (mov.monto < r.tarjeta_minimo) {
    avisar(`⭐ Es menos de ${fmt(r.tarjeta_minimo)}: no suma huellita.`);
    return;
  } else {
    encolar("sello");
    t.sellos += 1;
    avisar(tarjetaCompleta(t)
      ? `🐾 ¡Huellita para ${t.nombre}! Completó la tarjeta: la próxima compra tiene ${r.tarjeta_pct}% de descuento.`
      : `🐾 Huellita para ${t.nombre}: ${t.sellos}/${r.tarjeta_meta}`);
  }
  guardarTarjetasLocal();
  if (navigator.onLine) setTimeout(() => sincronizarTodo(), 300);
}

// ---------- Panel del dueño ----------
function actualizarBarraTarjetasPanel() {
  const vista = document.getElementById("vista-panel");
  if (!vista) return;
  let barra = document.getElementById("panel-tarjetas-barra");
  if (!permisos.dueno || !tarjetasDisponible || !reglasTarjeta()) { barra?.remove(); return; }
  if (!barra) {
    barra = document.createElement("button");
    barra.type = "button";
    barra.id = "panel-tarjetas-barra";
    barra.className = "panel-tarjetas-barra";
    barra.addEventListener("click", abrirPanelTarjetas);
    vista.prepend(barra);
  }
  const l = tarjetasCache.lista.filter((t) => t.activa);
  const completas = l.filter(tarjetaCompleta).length;
  barra.innerHTML = `<span class="tarjeta-pata" aria-hidden="true">🐾</span>
    <span><strong>Tarjetas de compras</strong><span class="item-sub">${l.length} cliente${l.length === 1 ? "" : "s"}${completas ? ` · ${completas} con el premio listo` : ""}${reglasTarjeta().tarjeta_activa ? "" : " · pausadas"}</span></span>
    <span class="panel-tarjetas-ver">Ver tarjetas</span>`;
}

let panelTarjetaSel = null;

function abrirPanelTarjetas() {
  if (!permisos.dueno) return;
  panelTarjetaSel = null;
  let modal = document.getElementById("modal-tarjetas");
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "modal modal-encima";
    modal.id = "modal-tarjetas";
    modal.innerHTML = `<div class="modal-contenido modal-ancho">
      <div class="modal-header"><h2>🐾 Tarjetas de compras</h2><button type="button" class="btn-cerrar" data-cerrar aria-label="Cerrar">✕</button></div>
      <div id="tarjetas-cuerpo"></div></div>`;
    document.body.appendChild(modal);
    modal.querySelector("[data-cerrar]").addEventListener("click", () => modal.classList.add("oculto"));
  }
  modal.classList.remove("oculto");
  dibujarPanelTarjetas();
  sincronizarTarjetas().then(dibujarPanelTarjetas).catch(() => {});
}

async function dibujarPanelTarjetas() {
  const cuerpo = document.getElementById("tarjetas-cuerpo");
  if (!cuerpo) return;
  if (!tarjetasDisponible) {
    cuerpo.innerHTML = `<p class="ayuda-panel">Para usar las tarjetas, corré el script <strong>35_tarjetas.sql</strong> en Supabase.</p>`;
    return;
  }
  if (panelTarjetaSel) return dibujarDetalleTarjeta(cuerpo);
  const r = reglasTarjeta() || {};
  const l = [...tarjetasCache.lista].sort((a, b) => b.sellos - a.sellos || a.nombre.localeCompare(b.nombre, "es"));
  cuerpo.innerHTML = `
    <div class="tarjetas-acciones">
      <button type="button" class="btn-primario" id="tj-cartel">🖨️ Imprimir cartel con el QR</button>
      <button type="button" class="btn-secundario" id="tj-reglas">⚙️ Reglas</button>
    </div>
    <div id="tj-resumen" class="tarjetas-resumen"></div>
    <input type="search" id="tj-buscar" placeholder="Buscar por nombre, teléfono o código" autocomplete="off">
    <div class="tarjetas-lista">${l.length ? l.map((t) => `
      <button type="button" class="tarjeta-fila ${t.activa ? "" : "baja"}" data-id="${esc(t.id)}" data-q="${esc(sinTildes(t.nombre + " " + t.telefono + " " + t.codigo))}">
        <span class="tarjeta-fila-nom"><strong>${esc(t.nombre)}</strong><span class="item-sub">Código ${esc(t.codigo)} · ···${esc(t.telefono.slice(-3))}${t.activa ? "" : " · dada de baja"}</span></span>
        <span class="tarjeta-mini" aria-label="${t.sellos} de ${r.tarjeta_meta} huellitas">${t.sellos}/${r.tarjeta_meta}${tarjetaCompleta(t) ? " 🎁" : ""}</span>
      </button>`).join("") : `<p class="ayuda-panel">Todavía no hay clientes con tarjeta. Imprimí el cartel y ponelo en el mostrador.</p>`}</div>`;
  cuerpo.querySelector("#tj-cartel").addEventListener("click", imprimirCartelTarjeta);
  cuerpo.querySelector("#tj-reglas").addEventListener("click", editarReglasTarjeta);
  cuerpo.querySelector("#tj-buscar").addEventListener("input", (e) => {
    const q = sinTildes(e.target.value.trim());
    cuerpo.querySelectorAll(".tarjeta-fila").forEach((f) => f.classList.toggle("oculto", !!q && !f.dataset.q.includes(q)));
  });
  cuerpo.querySelectorAll(".tarjeta-fila").forEach((f) => f.addEventListener("click", () => { panelTarjetaSel = f.dataset.id; dibujarPanelTarjetas(); }));
  // Resumen: premios y descuento dado
  try {
    const rp = await fetch(`${SUPABASE_URL}/rest/v1/tarjeta_movs?tipo=eq.premio&select=descuento,creado_en&limit=10000`, { headers: headersSupabase() });
    if (!rp.ok) return;
    const premios = await rp.json();
    const total = premios.reduce((s, p) => s + Number(p.descuento || 0), 0);
    const mes = new Date(); mes.setDate(1); mes.setHours(0, 0, 0, 0);
    const delMes = premios.filter((p) => new Date(p.creado_en) >= mes);
    const el = document.getElementById("tj-resumen");
    if (el) el.innerHTML = `
      <div><b>${l.filter((t) => t.activa).length}</b><span>clientes con tarjeta</span></div>
      <div><b>${delMes.length}</b><span>premios este mes</span></div>
      <div><b>${fmt(total)}</b><span>descontado en total</span></div>`;
  } catch {}
}

async function dibujarDetalleTarjeta(cuerpo) {
  const t = tarjetasCache.lista.find((x) => x.id === panelTarjetaSel);
  const r = reglasTarjeta();
  if (!t) { panelTarjetaSel = null; return dibujarPanelTarjetas(); }
  cuerpo.innerHTML = `
    <button type="button" class="btn-secundario" id="tj-volver">← Todas las tarjetas</button>
    <div class="tarjeta-detalle">
      <h3>${esc(t.nombre)}</h3>
      <p class="item-sub">Código <strong>${esc(t.codigo)}</strong> · Tel. ${esc(t.telefono)} · desde ${new Date(t.creado_en).toLocaleDateString("es-UY")}</p>
      <div class="tarjeta-huellas">${Array.from({ length: r.tarjeta_meta }, (_, i) => `<span class="${i < t.sellos ? "on" : ""}">${i < t.sellos ? "🐾" : i + 1}</span>`).join("")}</div>
      <p><strong>${t.sellos}/${r.tarjeta_meta}</strong> huellitas · completó ${t.completas || 0} tarjeta${t.completas === 1 ? "" : "s"}</p>
      <div class="tarjetas-acciones">
        <button type="button" class="btn-secundario" data-aj="-1">− Quitar una huellita</button>
        <button type="button" class="btn-secundario" data-aj="1">+ Poner una huellita</button>
        <button type="button" class="btn-secundario ${t.activa ? "peligro" : ""}" id="tj-baja">${t.activa ? "Dar de baja" : "Volver a activar"}</button>
      </div>
      <h4>Movimientos</h4>
      <div id="tj-movs" class="tarjeta-movs"><p class="item-sub">Cargando…</p></div>
    </div>`;
  cuerpo.querySelector("#tj-volver").addEventListener("click", () => { panelTarjetaSel = null; dibujarPanelTarjetas(); });
  cuerpo.querySelectorAll("[data-aj]").forEach((b) => b.addEventListener("click", () => ajustarTarjeta(t, Number(b.dataset.aj), null)));
  cuerpo.querySelector("#tj-baja").addEventListener("click", () => ajustarTarjeta(t, 0, !t.activa));
  try {
    const rm = await fetch(`${SUPABASE_URL}/rest/v1/tarjeta_movs?tarjeta_id=eq.${encodeURIComponent(t.id)}&select=*&order=creado_en.desc&limit=200`, { headers: headersSupabase() });
    const movs = rm.ok ? await rm.json() : [];
    const iconos = { alta: "🆕", sello: "🐾", premio: "🎁", ajuste: "✏️" };
    const texto = (m) => m.tipo === "alta" ? "Se anotó"
      : m.tipo === "sello" ? `Huellita ${m.sellos_despues}/${r.tarjeta_meta} · ${fmt(m.monto)} en ${medioPorId(m.medio).nombre}${m.por_codigo ? "" : " · sin código"}`
      : m.tipo === "premio" ? `Premio usado: −${fmt(m.descuento)} en una compra de ${fmt(m.monto)}`
      : `Corrección: quedó en ${m.sellos_despues}${m.nota ? ` · ${m.nota}` : ""}`;
    const el = document.getElementById("tj-movs");
    if (el) el.innerHTML = movs.length ? movs.map((m) => `<div class="tarjeta-mov">
        <span aria-hidden="true">${iconos[m.tipo] || "•"}</span>
        <span>${esc(texto(m))}${m.usuario_nombre ? `<span class="item-sub"> · ${esc(m.usuario_nombre)}</span>` : ""}</span>
        <span class="item-sub">${new Date(m.creado_en).toLocaleString("es-UY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></div>`).join("")
      : `<p class="item-sub">Sin movimientos.</p>`;
  } catch {}
}

async function ajustarTarjeta(t, cambio, activa) {
  if (!navigator.onLine) { avisar("Para corregir hace falta internet."); return; }
  let nota = "";
  if (cambio) {
    const r = await dialogo({ icono: "✏️", titulo: cambio > 0 ? `¿Poner una huellita a ${t.nombre}?` : `¿Quitar una huellita a ${t.nombre}?`, texto: "Queda anotado quién lo hizo y por qué.", textoSi: cambio > 0 ? "Poner" : "Quitar", campo: { etiqueta: "Motivo (opcional)", valor: "" } });
    if (r === null || r === false) return;
    nota = typeof r === "string" ? r : "";
  } else {
    const ok = await dialogo({ icono: activa ? "✅" : "⛔", titulo: activa ? `¿Volver a activar la tarjeta de ${t.nombre}?` : `¿Dar de baja la tarjeta de ${t.nombre}?`, texto: activa ? "Va a poder sumar huellitas otra vez." : "No va a poder sumar huellitas ni usar el premio. Se puede volver a activar.", textoSi: activa ? "Activar" : "Dar de baja", peligro: !activa });
    if (!ok) return;
    nota = activa ? "Reactivada" : "Dada de baja";
  }
  try {
    const d = await rpcTarjeta("tarjeta_ajustar", { p_tarjeta: t.id, p_cambio: cambio, p_activa: activa, p_nota: nota });
    t.sellos = d.sellos;
    t.activa = d.activa;
    guardarTarjetasLocal();
    avisar("Listo, tarjeta corregida.");
    dibujarPanelTarjetas();
    actualizarBarraTarjetasPanel();
  } catch (e) { avisar("No se pudo: " + e.message); }
}

async function editarReglasTarjeta() {
  const r = reglasTarjeta();
  const modal = document.getElementById("tarjetas-cuerpo");
  const medios = caja.config.medios;
  modal.innerHTML = `
    <button type="button" class="btn-secundario" id="tj-volver">← Todas las tarjetas</button>
    <form id="tj-form-reglas" class="tarjeta-reglas">
      <label class="check-linea"><input type="checkbox" id="tj-activa" ${r.tarjeta_activa ? "checked" : ""}> Tarjetas activas (si las pausás, nadie suma ni se anota)</label>
      <div class="fila-doble">
        <div class="campo"><label for="tj-min">Compra mínima ($)</label><input type="number" id="tj-min" min="0" step="1" value="${r.tarjeta_minimo}"></div>
        <div class="campo"><label for="tj-meta">Huellitas para el premio</label><input type="number" id="tj-meta" min="2" max="30" step="1" value="${r.tarjeta_meta}"></div>
      </div>
      <div class="campo"><label for="tj-pct">Descuento del premio (%)</label><input type="number" id="tj-pct" min="1" max="50" step="1" value="${r.tarjeta_pct}"></div>
      <fieldset class="campo"><legend>Medios de pago que suman</legend>
        ${medios.map((m) => `<label class="check-linea"><input type="checkbox" name="tj-medio" value="${esc(m.id)}" ${r.tarjeta_medios.includes(m.id) ? "checked" : ""}> ${esc(m.nombre)}</label>`).join("")}
      </fieldset>
      <button type="submit" class="btn-primario btn-grande">Guardar reglas</button>
    </form>`;
  modal.querySelector("#tj-volver").addEventListener("click", dibujarPanelTarjetas);
  modal.querySelector("#tj-form-reglas").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nuevas = {
      tarjeta_activa: modal.querySelector("#tj-activa").checked,
      tarjeta_minimo: Math.max(0, Number(modal.querySelector("#tj-min").value) || 0),
      tarjeta_meta: Math.min(30, Math.max(2, Math.round(Number(modal.querySelector("#tj-meta").value) || 10))),
      tarjeta_pct: Math.min(50, Math.max(1, Number(modal.querySelector("#tj-pct").value) || 10)),
      tarjeta_medios: [...modal.querySelectorAll("[name=tj-medio]:checked")].map((x) => x.value)
    };
    if (!nuevas.tarjeta_medios.length) { avisar("Elegí al menos un medio de pago."); return; }
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/configuracion?id=eq.1`, {
      method: "PATCH",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal" }),
      body: JSON.stringify(nuevas)
    });
    if (!resp.ok) { avisar("No se pudieron guardar las reglas."); return; }
    tarjetasCache.reglas = { ...r, ...nuevas };
    guardarTarjetasLocal();
    avisar("Reglas guardadas ✔");
    dibujarPanelTarjetas();
    actualizarBarraTarjetasPanel();
  });
}

async function imprimirCartelTarjeta() {
  const r = reglasTarjeta();
  const medios = r.tarjeta_medios.map((m) => medioPorId(m).nombre.toLowerCase()).join(" o ");
  const v = window.open("", "_blank"); // se abre ya, para que el navegador no la bloquee
  if (!v) { avisar("El navegador bloqueó la ventana. Permití ventanas emergentes para imprimir."); return; }
  v.document.write("<p style='font-family:sans-serif'>Armando el cartel…</p>");
  // Logo y QR van adentro del cartel, así salen siempre al imprimir
  let qr = "", logo = "";
  try { qr = await (await fetch("icons/qr-tarjeta.svg")).text(); } catch {}
  try {
    const blob = await (await fetch("icons/icon-192.png")).blob();
    logo = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(""); fr.readAsDataURL(blob); });
  } catch {}
  v.document.open();
  v.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Cartel tarjeta Almacén Khali</title>
    <style>
      @page{size:A4;margin:12mm}
      body{margin:0;font-family:"Arial Rounded MT Bold",Nunito,Arial,sans-serif;color:#2b1a10;text-align:center;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .c{border:6px solid #2b1a10;border-radius:28px;overflow:hidden;max-width:180mm;margin:auto}
      .top{background:#3a9419;color:#fff;padding:18px;display:flex;align-items:center;gap:16px;justify-content:center}
      .top img{width:120px;height:120px;border-radius:50%;background:#fff;border:5px solid #2b1a10;object-fit:contain}
      .top h1{font-size:46px;margin:0;line-height:1.05}
      .band{background:#f7931e;border-top:6px solid #2b1a10;border-bottom:6px solid #2b1a10;padding:16px;font-size:34px;font-weight:900}
      .qr{width:95mm;height:95mm;margin:18px auto 6px}
      .qr svg{width:100%;height:100%}
      .p{font-size:25px;margin:6px 18px}
      .chico{font-size:19px;margin:10px 18px 22px}
      .huellas{font-size:34px;letter-spacing:6px;margin:8px}
    </style></head><body><div class="c">
      <div class="top">${logo ? `<img src="${logo}" alt="">` : ""}<h1>Almacén Khali<br><span style="font-size:28px">Tarjeta de compras</span></h1></div>
      <div class="band">¡Juntá ${r.tarjeta_meta} huellitas y llevate ${r.tarjeta_pct}% de descuento!</div>
      <div class="qr">${qr || `<p style="padding-top:30mm">${URL_TARJETA_CLIENTE}</p>`}</div>
      <p class="p"><strong>Escaneá el código con la cámara</strong> y creá tu tarjeta gratis. No hay que instalar nada.</p>
      <div class="huellas">🐾🐾🐾🐾🐾</div>
      <p class="chico">Cada compra de $${r.tarjeta_minimo} o más en ${esc(medios)} suma una huellita. Decí tu código de 4 números en la caja.</p>
    </div><script>setTimeout(()=>window.print(),500)<\/script></body></html>`);
  v.document.close();
}

// Al entrar a la app
function alAplicarPermisosTarjetas() { actualizarBarraTarjetasPanel(); }
