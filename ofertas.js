// ==========================================
// OFERTAS
// - En la ficha del producto: botón 🏷️ Oferta (solo dueño y socia).
//   Tipos: precio de oferta · % de descuento · "llevá X por $".
//   Con fecha de fin: se apaga sola.
// - La caja la aplica sola al escanear (precio tachado + 🏷️).
//   Si el cliente tiene precio especial, va el más barato.
// - "🏷️ Ofertas" en Productos: lista, imagen para WhatsApp y video para la tele.
// - Aviso si la oferta deja sin ganancia (solo quien ve costos).
// Necesita el script 37_ofertas.sql.
// ==========================================
const CLAVE_OFERTAS = "pos_ofertas";
let ofertasCache = leerJSONGuardado(CLAVE_OFERTAS) || [];
let ofertasDisponible = true;

const hoyISOOferta = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fechaOferta = (iso) => new Date(iso + "T12:00:00");
const vigente = (o) => o && o.activa && o.desde <= hoyISOOferta() && o.hasta >= hoyISOOferta();

function ofertaVigente(productoId) {
  if (!productoId) return null;
  return ofertasCache.find((o) => o.producto_id === productoId && vigente(o)) || null;
}
function ofertasVigentes() {
  return ofertasCache.filter(vigente).filter((o) => productosCache.some((p) => p.id === o.producto_id));
}

// Precio por unidad (o kg) con la oferta (precio o %). El combo se calcula en la línea.
function precioConOferta(prod, o) {
  const normal = Number(prod.precio_venta) || 0;
  if (!o) return normal;
  if (o.tipo === "precio") return Number(o.precio);
  if (o.tipo === "pct") return redondear(normal * (1 - Number(o.pct) / 100));
  return normal;
}

// Lo que la caja guarda en la línea del ticket sobre la oferta
function ofertaDeLinea(prod, precioUsado, porKilo) {
  const o = ofertaVigente(prod.id);
  if (!o) return { oferta_id: null, combo: null };
  if (o.tipo === "combo") {
    // Con precio especial también vale, siempre que el combo salga más barato que llevarlas a ese precio
    if (porKilo || !(Number(o.precio_combo) < Number(o.cantidad) * precioUsado)) return { oferta_id: null, combo: null };
    return { oferta_id: o.id, combo: { cantidad: Number(o.cantidad), precio: Number(o.precio_combo) } };
  }
  return precioUsado === redondear(precioConOferta(prod, o)) ? { oferta_id: o.id, combo: null } : { oferta_id: null, combo: null };
}

function textoOferta(o, prod) {
  if (!o) return "";
  const kg = prod?.venta_por_peso ? "/kg" : "";
  if (o.tipo === "precio") return `${fmt(o.precio)}${kg}`;
  if (o.tipo === "pct") return `${o.pct}% off · ${fmt(precioConOferta(prod, o))}${kg}`;
  return `${o.cantidad} por ${fmt(o.precio_combo)}`;
}
function textoHasta(o) {
  const h = o.hasta, hoy = hoyISOOferta();
  if (h === hoy) return "solo hoy";
  const dias = Math.round((fechaOferta(h) - fechaOferta(hoy)) / 86400000);
  if (dias > 200) return "hasta agotar";
  if (dias === 1) return "hasta mañana";
  if (dias < 7) return "hasta el " + fechaOferta(h).toLocaleDateString("es-UY", { weekday: "long" });
  return "hasta el " + fechaOferta(h).toLocaleDateString("es-UY", { day: "numeric", month: "numeric" });
}

// ---------- Nube ----------
async function sincronizarOfertas() {
  if (!sesion || !navigator.onLine) return;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/ofertas?activa=eq.true&select=*&limit=2000`, { headers: headersSupabase() });
  if (r.status === 404) { ofertasDisponible = false; return; }
  if (!r.ok) return;
  ofertasDisponible = true;
  const lista = await r.json();
  // Las que ya terminaron se cierran solas (lo hace el dueño cuando abre la app)
  if (permisos.dueno) {
    const vencidas = lista.filter((o) => o.hasta < hoyISOOferta());
    if (vencidas.length) {
      fetch(`${SUPABASE_URL}/rest/v1/ofertas?id=in.(${vencidas.map((o) => o.id).join(",")})`, {
        method: "PATCH", headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal" }),
        body: JSON.stringify({ activa: false, terminada_en: new Date().toISOString() })
      }).catch(() => {});
    }
  }
  const nuevas = lista.filter((o) => o.hasta >= hoyISOOferta());
  if (JSON.stringify(nuevas) === JSON.stringify(ofertasCache)) { actualizarBotonOfertas(); return; }
  ofertasCache = nuevas;
  localStorage.setItem(CLAVE_OFERTAS, JSON.stringify(ofertasCache));
  refrescarOfertas();
}
function limpiarOfertas() { ofertasCache = []; localStorage.removeItem(CLAVE_OFERTAS); }

function refrescarOfertas() {
  actualizarBotonOfertas();
  if (typeof renderizarLista === "function" && typeof vistaActual !== "undefined" && vistaActual === "productos") renderizarLista();
  if (typeof repreciarTicket === "function") { repreciarTicket(); if (typeof renderizarTicket === "function") renderizarTicket(); }
  if (!document.getElementById("modal-ofertas")?.classList.contains("oculto")) dibujarListaOfertas();
}

// ---------- En la lista de productos ----------
function etiquetaOfertaCard(p) {
  const o = ofertaVigente(p.id);
  if (permisos.dueno) {
    // Dueños: botón directo, sin abrir la ficha
    return o
      ? `<button type="button" class="card-oferta card-oferta-btn" data-oferta-card="${esc(p.id)}" title="Cambiar o quitar la oferta">🏷️ Oferta: ${esc(textoOferta(o, p))} <small>${esc(textoHasta(o))}</small></button>`
      : `<button type="button" class="card-poner-oferta" data-oferta-card="${esc(p.id)}">🏷️ Poner oferta</button>`;
  }
  return o ? `<div class="card-oferta">🏷️ Oferta: ${esc(textoOferta(o, p))} <small>${esc(textoHasta(o))}</small></div>` : "";
}

// El botón de la tarjeta abre la oferta, no la ficha
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-oferta-card]");
  if (!b) return;
  e.stopPropagation();
  e.preventDefault();
  const prod = productosCache.find((x) => x.id === b.dataset.ofertaCard);
  if (prod) abrirEditorOferta(prod);
}, true);

function actualizarBotonOfertas() {
  const b = document.getElementById("btn-ofertas");
  if (!b) return;
  const n = ofertasVigentes().length;
  b.textContent = n ? `🏷️ Ofertas (${n})` : "🏷️ Ofertas";
  b.classList.toggle("hay", n > 0);
  document.getElementById("herramientas-ofertas")?.classList.toggle("oculto", !(n > 0 || permisos.dueno));
}

// ---------- Ficha: botón 🏷️ Oferta ----------
function alAbrirFichaOferta(prod) {
  const botones = document.querySelector("#modal-ficha .botones-form");
  if (!botones) return;
  let b = document.getElementById("btn-oferta-ficha");
  if (!permisos.dueno) { b?.remove(); return; }
  if (!b) {
    b = document.createElement("button");
    b.type = "button";
    b.id = "btn-oferta-ficha";
    b.className = "btn-secundario btn-grande btn-oferta-ficha";
    botones.prepend(b);
  }
  const o = ofertaVigente(prod.id);
  b.textContent = o ? `🏷️ Oferta: ${textoOferta(o, prod)}` : "🏷️ Poner oferta";
  b.onclick = () => abrirEditorOferta(prod);
}

let editorOferta = null;

function proximoDomingo() {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function abrirEditorOferta(prod) {
  if (!permisos.dueno) return;
  const actual = ofertaVigente(prod.id);
  editorOferta = {
    prod, actual,
    tipo: actual?.tipo || "precio",
    precio: actual?.precio ?? "",
    pct: actual?.pct ?? "",
    cantidad: actual?.cantidad ?? 2,
    precio_combo: actual?.precio_combo ?? "",
    hasta: actual ? (actual.hasta === hoyISOOferta() ? "hoy" : actual.hasta === proximoDomingo() ? "domingo" : "fecha") : "domingo",
    fecha: actual?.hasta || proximoDomingo()
  };
  document.getElementById("modal-oferta")?.remove();
  const m = document.createElement("div");
  m.className = "modal modal-encima";
  m.id = "modal-oferta";
  m.innerHTML = `<div class="modal-contenido">
    <div class="modal-header"><h2>🏷️ Oferta</h2><button type="button" class="btn-cerrar" data-cerrar aria-label="Cerrar">✕</button></div>
    <p class="oferta-prod"><strong>${esc(prod.nombre)}</strong> <span class="item-sub">precio normal ${fmt(prod.precio_venta)}${prod.venta_por_peso ? "/kg" : ""}</span></p>
    <div class="oferta-sub">Tipo de oferta</div>
    <div class="oferta-opciones" id="of-tipos"></div>
    <div id="of-campos" class="oferta-campos"></div>
    <div class="oferta-sub">¿Hasta cuándo?</div>
    <div class="oferta-opciones" id="of-hasta"></div>
    <input type="date" id="of-fecha" class="oculto" min="${hoyISOOferta()}">
    <div id="of-ganancia" class="oferta-ganancia oculto" aria-live="polite"></div>
    <div id="of-resumen" class="oferta-resumen" aria-live="polite"></div>
    <div class="botones-form">
      ${actual ? `<button type="button" class="btn-secundario btn-grande peligro" id="of-quitar">Quitar oferta</button>` : ""}
      <button type="button" class="btn-primario btn-grande" id="of-guardar">${actual ? "Guardar cambios" : "Poner oferta"}</button>
    </div>
  </div>`;
  document.body.appendChild(m);
  m.querySelector("[data-cerrar]").addEventListener("click", () => m.remove());
  m.querySelector("#of-guardar").addEventListener("click", guardarOferta);
  m.querySelector("#of-quitar")?.addEventListener("click", quitarOferta);
  m.querySelector("#of-fecha").value = editorOferta.fecha;
  m.querySelector("#of-fecha").addEventListener("change", (e) => { editorOferta.fecha = e.target.value; dibujarEditorOferta(false); });
  dibujarEditorOferta(true);
}

function botonesOpcion(cont, opciones, actual, alElegir) {
  cont.innerHTML = opciones.map(([v, t]) => `<button type="button" data-v="${v}" class="${v === actual ? "activo" : ""}" aria-pressed="${v === actual}">${t}</button>`).join("");
  cont.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => alElegir(b.dataset.v)));
}

function dibujarEditorOferta(enfocar) {
  const e = editorOferta, m = document.getElementById("modal-oferta"), p = e.prod;
  const porKilo = !!p.venta_por_peso;
  const tipos = [["precio", "Precio de oferta"], ["pct", "% de descuento"]];
  if (!porKilo) tipos.push(["combo", "Llevá X por $"]);
  botonesOpcion(m.querySelector("#of-tipos"), tipos, e.tipo, (v) => { e.tipo = v; dibujarEditorOferta(true); });
  botonesOpcion(m.querySelector("#of-hasta"), [["hoy", "Solo hoy"], ["domingo", "Hasta el domingo"], ["fecha", "Hasta una fecha"], ["siempre", "Hasta que la saque"]], e.hasta,
    (v) => { e.hasta = v; dibujarEditorOferta(false); });
  m.querySelector("#of-fecha").classList.toggle("oculto", e.hasta !== "fecha");
  const campos = m.querySelector("#of-campos");
  if (campos.dataset.tipo !== e.tipo) {
    campos.dataset.tipo = e.tipo;
    campos.innerHTML = e.tipo === "precio"
      ? `<label for="of-precio">Precio de oferta $</label><input type="number" id="of-precio" min="0" step="0.01" inputmode="decimal" value="${e.precio}">${porKilo ? " <span class='item-sub'>el kg</span>" : ""}`
      : e.tipo === "pct"
        ? `<label for="of-pct">Descuento</label><input type="number" id="of-pct" min="1" max="99" step="1" inputmode="numeric" value="${e.pct}"> %`
        : `<label for="of-cant">Llevá</label><input type="number" id="of-cant" min="2" max="50" step="1" inputmode="numeric" value="${e.cantidad}">
           <label for="of-pcombo">por $</label><input type="number" id="of-pcombo" min="0" step="0.01" inputmode="decimal" value="${e.precio_combo}">`;
    campos.querySelectorAll("input").forEach((i) => i.addEventListener("input", () => {
      e.precio = campos.querySelector("#of-precio")?.value ?? e.precio;
      e.pct = campos.querySelector("#of-pct")?.value ?? e.pct;
      e.cantidad = campos.querySelector("#of-cant")?.value ?? e.cantidad;
      e.precio_combo = campos.querySelector("#of-pcombo")?.value ?? e.precio_combo;
      dibujarEditorOferta(false);
    }));
    if (enfocar) setTimeout(() => campos.querySelector("input")?.focus(), 40);
  }
  // Resumen y ganancia
  const o = ofertaDelEditor();
  const res = m.querySelector("#of-resumen");
  const gan = m.querySelector("#of-ganancia");
  if (!o) { res.textContent = ""; gan.classList.add("oculto"); return; }
  const porUnidad = o.tipo === "combo" ? Number(o.precio_combo) / Number(o.cantidad) : precioConOferta(p, o);
  const normal = Number(p.precio_venta);
  res.innerHTML = `En la caja: <s>${fmt(normal)}</s> → <strong>${esc(textoOferta(o, p))}</strong> · ${esc(textoHasta(o))}${
    o.tipo === "combo" ? ` <span class="item-sub">(sale ${fmt(porUnidad)} c/u; si lleva menos, precio normal)</span>` : ""}`;
  if (permisos.costos) {
    const costo = Number(p.costo) || 0;
    gan.classList.remove("oculto");
    if (!costo) { gan.className = "oferta-ganancia"; gan.textContent = "Este producto no tiene costo cargado: no puedo calcular cuánto ganás."; return; }
    const g = redondear(porUnidad - costo), antes = redondear(normal - costo);
    gan.className = "oferta-ganancia " + (g < 0 ? "pierde" : g === 0 ? "cero" : "ok");
    gan.textContent = g < 0
      ? `⚠️ Perdés ${fmt(-g)} por ${porKilo ? "kg" : "unidad"}: el costo es ${fmt(costo)}.`
      : g === 0 ? `Quedás en cero: lo vendés al costo (${fmt(costo)}).`
      : `Te quedan ${fmt(g)} por ${porKilo ? "kg" : "unidad"} (sin oferta ${fmt(antes)}).`;
  }
}

function ofertaDelEditor() {
  const e = editorOferta, hoy = hoyISOOferta();
  const hasta = e.hasta === "hoy" ? hoy : e.hasta === "domingo" ? proximoDomingo() : e.hasta === "siempre"
    ? (() => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })()
    : e.fecha;
  const o = { tipo: e.tipo, desde: hoy, hasta, activa: true };
  if (e.tipo === "precio") { if (!(Number(e.precio) > 0)) return null; o.precio = redondear(Number(e.precio)); }
  if (e.tipo === "pct") { if (!(Number(e.pct) > 0 && Number(e.pct) < 100)) return null; o.pct = Number(e.pct); }
  if (e.tipo === "combo") {
    if (!(Number(e.cantidad) >= 2 && Number(e.precio_combo) > 0)) return null;
    o.cantidad = Math.round(Number(e.cantidad)); o.precio_combo = redondear(Number(e.precio_combo));
  }
  if (!hasta || hasta < hoy) return null;
  return o;
}

async function guardarOferta() {
  const e = editorOferta, o = ofertaDelEditor();
  if (!o) { avisar("Completá la oferta (precio, % o cantidad y precio) y la fecha."); return; }
  if (o.tipo === "precio" && o.precio >= Number(e.prod.precio_venta)) { avisar("El precio de oferta tiene que ser menor al normal."); return; }
  if (o.tipo === "combo" && o.precio_combo >= o.cantidad * Number(e.prod.precio_venta)) { avisar(`${o.cantidad} por ${fmt(o.precio_combo)} no es más barato que ${o.cantidad} sueltas.`); return; }
  if (!navigator.onLine) { avisar("Para poner ofertas hace falta internet."); return; }
  const h = headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" });
  // Si ya había una, se cierra y se crea la nueva (así cada oferta cuenta sus ventas)
  if (e.actual) {
    await fetch(`${SUPABASE_URL}/rest/v1/ofertas?id=eq.${e.actual.id}`, { method: "PATCH", headers: h, body: JSON.stringify({ activa: false, terminada_en: new Date().toISOString() }) });
  }
  const r = await fetch(`${SUPABASE_URL}/rest/v1/ofertas`, {
    method: "POST", headers: h,
    body: JSON.stringify({ producto_id: e.prod.id, precio: null, pct: null, cantidad: null, precio_combo: null, ...o, creado_por: perfil?.nombre || "" })
  });
  if (!r.ok) { avisar(r.status === 404 ? "Falta correr el script 37_ofertas.sql en Supabase." : "No se pudo guardar la oferta."); return; }
  const [nueva] = await r.json();
  ofertasCache = ofertasCache.filter((x) => x.producto_id !== e.prod.id).concat(nueva);
  localStorage.setItem(CLAVE_OFERTAS, JSON.stringify(ofertasCache));
  document.getElementById("modal-oferta")?.remove();
  avisar(`🏷️ Oferta puesta: ${e.prod.nombre} ${textoOferta(nueva, e.prod)} (${textoHasta(nueva)})`);
  refrescarOfertas();
  if (typeof abrirFicha === "function" && !modalFicha.classList.contains("oculto")) alAbrirFichaOferta(e.prod);
}

async function quitarOferta() {
  const e = editorOferta;
  const ok = await dialogo({ icono: "🏷️", titulo: "¿Quitar la oferta?", texto: `${e.prod.nombre} vuelve a su precio normal (${fmt(e.prod.precio_venta)}).`, textoSi: "Quitar", peligro: true });
  if (!ok) return;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/ofertas?id=eq.${e.actual.id}`, {
    method: "PATCH", headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal" }),
    body: JSON.stringify({ activa: false, terminada_en: new Date().toISOString() })
  });
  if (!r.ok) { avisar("No se pudo quitar."); return; }
  ofertasCache = ofertasCache.filter((x) => x.id !== e.actual.id);
  localStorage.setItem(CLAVE_OFERTAS, JSON.stringify(ofertasCache));
  document.getElementById("modal-oferta")?.remove();
  avisar("Oferta quitada.");
  refrescarOfertas();
  if (!modalFicha.classList.contains("oculto")) alAbrirFichaOferta(e.prod);
}

// ---------- Lista de ofertas activas ----------
function abrirOfertas() {
  let m = document.getElementById("modal-ofertas");
  if (!m) {
    m = document.createElement("div");
    m.className = "modal modal-encima";
    m.id = "modal-ofertas";
    m.innerHTML = `<div class="modal-contenido modal-ancho">
      <div class="modal-header"><h2>🏷️ Ofertas</h2><button type="button" class="btn-cerrar" data-cerrar aria-label="Cerrar">✕</button></div>
      <div class="tarjetas-acciones">
        <button type="button" class="btn-primario" id="of-compartir">📲 Compartir por WhatsApp</button>
        <button type="button" class="btn-secundario" id="of-video">🎬 Video para la tele</button>
      </div>
      <div id="of-lista"></div></div>`;
    document.body.appendChild(m);
    m.querySelector("[data-cerrar]").addEventListener("click", () => m.classList.add("oculto"));
    m.querySelector("#of-compartir").addEventListener("click", compartirOfertas);
    m.querySelector("#of-video").addEventListener("click", hacerVideoOfertas);
  }
  m.classList.remove("oculto");
  dibujarListaOfertas();
  sincronizarOfertas().catch(() => {});
}

async function dibujarListaOfertas() {
  const cont = document.getElementById("of-lista");
  if (!cont) return;
  if (!ofertasDisponible) { cont.innerHTML = `<p class="ayuda-panel">Para usar las ofertas, corré el script <strong>37_ofertas.sql</strong> en Supabase.</p>`; return; }
  const lista = ofertasVigentes().map((o) => ({ o, p: productosCache.find((x) => x.id === o.producto_id) })).sort((a, b) => a.o.hasta.localeCompare(b.o.hasta));
  document.getElementById("of-compartir").disabled = !lista.length;
  document.getElementById("of-video").disabled = !lista.length;
  cont.innerHTML = lista.length ? `<div class="cmp-tabla">${lista.map(({ o, p }) => `
    <div class="cmp-fila oferta-fila" data-p="${esc(p.id)}">
      <div class="cmp-fila-nombre"><strong>${esc(p.nombre)}</strong>
        <div class="item-sub"><s>${fmt(p.precio_venta)}</s> → <strong class="oferta-rojo">${esc(textoOferta(o, p))}</strong> · ${esc(textoHasta(o))}${o.creado_por ? ` · la puso ${esc(o.creado_por)}` : ""}</div>
        ${permisos.dueno ? `<div class="item-sub oferta-vendido" data-vendido="${esc(o.id)}">Vendido: …</div>` : ""}</div>
      ${permisos.dueno ? `<button type="button" class="btn-secundario" data-editar="${esc(p.id)}">Cambiar</button>` : ""}
    </div>`).join("")}</div>`
    : `<p class="ayuda-panel">No hay ofertas activas. Para poner una, abrí un producto y tocá <strong>🏷️ Poner oferta</strong>.</p>`;
  cont.querySelectorAll("[data-editar]").forEach((b) => b.addEventListener("click", () => abrirEditorOferta(productosCache.find((p) => p.id === b.dataset.editar))));
  // Cuánto se vendió con cada oferta (solo dueños)
  for (const el of cont.querySelectorAll("[data-vendido]")) {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ventas_de_oferta`, { method: "POST", headers: headersSupabase({ "Content-Type": "application/json" }), body: JSON.stringify({ p_oferta: el.dataset.vendido }) });
      if (!r.ok) { el.textContent = ""; continue; }
      const v = await r.json();
      const prod = productosCache.find((p) => p.id === ofertasCache.find((o) => o.id === el.dataset.vendido)?.producto_id);
      el.textContent = v.ventas ? `Vendido con la oferta: ${formatoCantidad(v.unidades, prod || {})} en ${v.ventas} venta${v.ventas === 1 ? "" : "s"} · ${fmt(v.total)}` : "Todavía no se vendió con esta oferta.";
    } catch { el.textContent = ""; }
  }
}

// ---------- Imagen para WhatsApp ----------
async function compartirOfertas() {
  const lista = ofertasVigentes().map((o) => ({ o, p: productosCache.find((x) => x.id === o.producto_id) }));
  if (!lista.length) return;
  const W = 1080, PAD = 60, FILA = 118, CAB = 250, PIE = 100, H = CAB + lista.length * FILA + PIE;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const letra = (peso, tam) => `${peso} ${tam}px "Plus Jakarta Sans", system-ui, sans-serif`;
  g.fillStyle = "#fffaf0"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#dc2626"; g.fillRect(0, 0, W, CAB - 40);
  g.fillStyle = "#facc15"; g.beginPath(); g.roundRect(PAD, 50, 84, 84, 18); g.fill();
  g.font = letra(800, 50); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("🏷️", PAD + 42, 94);
  g.textAlign = "left"; g.fillStyle = "#fff"; g.font = letra(800, 54); g.fillText("¡Ofertas!", PAD + 108, 80);
  g.font = letra(600, 28); g.fillStyle = "#fee2e2";
  g.fillText(`Almacén Khali · ${new Date().toLocaleDateString("es-UY", { weekday: "long", day: "numeric", month: "long" })}`, PAD + 108, 128);
  let y = CAB;
  lista.forEach(({ o, p }, i) => {
    if (i % 2) { g.fillStyle = "#fff1e6"; g.fillRect(0, y, W, FILA); }
    const oferta = textoOferta(o, p).replace(/^\d+% off · /, "");
    g.textBaseline = "middle"; g.textAlign = "right";
    g.font = letra(800, 46); g.fillStyle = "#dc2626"; g.fillText(oferta, W - PAD, y + 46);
    const ancho = g.measureText(oferta).width;
    g.font = letra(500, 26); g.fillStyle = "#94a3b8";
    const antes = fmt(p.precio_venta) + (p.venta_por_peso ? "/kg" : "");
    g.fillText(antes, W - PAD, y + 88);
    const a = g.measureText(antes).width;
    g.strokeStyle = "#94a3b8"; g.lineWidth = 2; g.beginPath(); g.moveTo(W - PAD - a, y + 88); g.lineTo(W - PAD, y + 88); g.stroke();
    g.textAlign = "left"; g.font = letra(700, 34); g.fillStyle = "#1e293b";
    let nombre = p.nombre;
    while (g.measureText(nombre).width > W - PAD * 2 - ancho - 40 && nombre.length > 4) nombre = nombre.slice(0, -2);
    if (nombre !== p.nombre) nombre = nombre.trimEnd() + "…";
    g.fillText(nombre, PAD, y + 46);
    g.font = letra(600, 24); g.fillStyle = "#b45309";
    g.fillText((o.tipo === "pct" ? `${o.pct}% de descuento · ` : "") + textoHasta(o), PAD, y + 88);
    y += FILA;
  });
  g.font = letra(500, 24); g.fillStyle = "#64748b"; g.textAlign = "left";
  g.fillText("Precios válidos hasta agotar stock.", PAD, y + 52);
  const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
  await compartirArchivos([new File([blob], `ofertas-${hoyISOOferta()}.png`, { type: "image/png" })], "¡Ofertas en Almacén Khali!");
}

// ---------- Video para la tele (vertical, 1080×1920) ----------
async function hacerVideoOfertas() {
  const lista = ofertasVigentes().map((o) => ({ o, p: productosCache.find((x) => x.id === o.producto_id) }));
  if (!lista.length) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { avisar("Este navegador no puede grabar video. Probá desde Chrome o Edge en la computadora."); return; }
  const tipo = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const POR = 4, FIN = 3, total = lista.length * POR + FIN;
  const W = 1080, H = 1920;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const fotos = await Promise.all(lista.map(({ p }) => new Promise((ok) => {
    const src = p.foto_url || p.foto;
    if (!src) return ok(null);
    const im = new Image(); im.crossOrigin = "anonymous";
    im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src;
    setTimeout(() => ok(null), 4000);
  })));
  // Ventana de progreso con la vista previa
  const m = document.createElement("div");
  m.className = "modal modal-encima"; m.id = "modal-video-ofertas";
  m.innerHTML = `<div class="modal-contenido"><div class="modal-header"><h2>🎬 Grabando el video…</h2></div>
    <div class="video-previa"></div><p class="item-sub" id="video-prog" aria-live="polite">Preparando…</p>
    <p class="item-sub">Dejá esta ventana abierta. Tarda lo mismo que dura el video (${total} segundos).</p></div>`;
  document.body.appendChild(m);
  c.className = "video-lienzo";
  m.querySelector(".video-previa").appendChild(c);
  const letra = (peso, tam) => `${peso} ${tam}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
  function partir(t, ancho) {
    const pal = t.split(" "), lineas = []; let l = "";
    pal.forEach((w) => { const prueba = l ? l + " " + w : w; if (g.measureText(prueba).width > ancho && l) { lineas.push(l); l = w; } else l = prueba; });
    if (l) lineas.push(l);
    return lineas.slice(0, 3);
  }
  function dibujar(t) {
    const i = Math.floor(t / POR);
    g.fillStyle = "#dc2626"; g.fillRect(0, 0, W, H);
    // rayos de fondo
    g.save(); g.translate(W / 2, H * 0.55); g.rotate(t * 0.15);
    g.fillStyle = "rgba(255,255,255,0.07)";
    for (let k = 0; k < 16; k++) { g.rotate(Math.PI / 8); g.beginPath(); g.moveTo(0, 0); g.lineTo(-120, -1600); g.lineTo(120, -1600); g.closePath(); g.fill(); }
    g.restore();
    g.textAlign = "center"; g.textBaseline = "middle";
    // cabecera
    g.fillStyle = "#facc15"; g.font = letra(800, 120); g.fillText("¡OFERTA!", W / 2, 210 + Math.sin(t * 6) * 6);
    g.fillStyle = "#fff"; g.font = letra(700, 46); g.fillText("Almacén Khali", W / 2, 330);
    if (i >= lista.length) {
      const k = ease((t - lista.length * POR) / 0.8);
      g.globalAlpha = k; g.fillStyle = "#fff"; g.font = letra(800, 96); g.fillText("¡Te esperamos!", W / 2, H / 2);
      g.font = letra(600, 50); g.fillText("Precios hasta agotar stock", W / 2, H / 2 + 120); g.globalAlpha = 1;
      return;
    }
    const { o, p } = lista[i], foto = fotos[i], lt = t - i * POR, k = ease(lt / 0.6), sale = ease((lt - POR + 0.4) / 0.4);
    g.save(); g.globalAlpha = 1 - sale; g.translate((1 - k) * W * 0.6 - sale * W * 0.4, 0);
    // tarjeta blanca
    g.fillStyle = "#fffaf0"; g.beginPath(); g.roundRect(90, 450, W - 180, 1180, 48); g.fill();
    g.font = letra(800, foto ? 66 : 84);
    const lineas = partir(p.nombre, W - 280);
    // Todo centrado en la tarjeta (con o sin foto)
    const alto = foto ? 500 + lineas.length * 78 + 70 + 400 : lineas.length * 96 + 140 + 448;
    const arriba = 450 + Math.max(40, (1180 - alto) / 2);
    let yTexto = arriba + 48;
    if (foto) {
      const lado = 420, r = Math.min(lado / foto.width, lado / foto.height);
      g.drawImage(foto, W / 2 - foto.width * r / 2, arriba + lado / 2 - foto.height * r / 2, foto.width * r, foto.height * r);
      yTexto = arriba + 500;
    }
    g.fillStyle = "#1e293b"; g.font = letra(800, foto ? 66 : 84);
    lineas.forEach((l, j) => g.fillText(l, W / 2, yTexto + j * (foto ? 78 : 96)));
    const yPrecio = yTexto + lineas.length * (foto ? 78 : 96) + (foto ? 70 : 140);
    const antes = fmt(p.precio_venta) + (p.venta_por_peso ? "/kg" : "");
    g.fillStyle = "#94a3b8"; g.font = letra(600, 60); g.fillText(antes, W / 2, yPrecio);
    const a = g.measureText(antes).width; g.strokeStyle = "#dc2626"; g.lineWidth = 8;
    g.beginPath(); g.moveTo(W / 2 - a / 2 - 10, yPrecio + 4); g.lineTo(W / 2 + a / 2 + 10, yPrecio - 4); g.stroke();
    const oferta = o.tipo === "combo" ? `${o.cantidad} x ${fmt(o.precio_combo)}` : fmt(precioConOferta(p, o)) + (p.venta_por_peso ? "/kg" : "");
    const pulso = 1 + Math.sin(lt * 5) * 0.03;
    g.save(); g.translate(W / 2, yPrecio + 170); g.scale(pulso, pulso);
    g.fillStyle = "#facc15"; g.beginPath(); g.roundRect(-360, -110, 720, 220, 40); g.fill();
    g.fillStyle = "#b91c1c"; g.font = letra(800, oferta.length > 9 ? 110 : 150); g.fillText(oferta, 0, 8); g.restore();
    g.fillStyle = "#b45309"; g.font = letra(700, 48);
    g.fillText((o.tipo === "pct" ? `${o.pct}% de descuento · ` : "") + textoHasta(o), W / 2, yPrecio + 360);
    g.restore();
    // puntitos de avance
    for (let j = 0; j < lista.length; j++) {
      g.fillStyle = j === i ? "#facc15" : "rgba(255,255,255,0.4)";
      g.beginPath(); g.arc(W / 2 + (j - (lista.length - 1) / 2) * 40, 1760, j === i ? 12 : 8, 0, Math.PI * 2); g.fill();
    }
  }
  dibujar(0);
  const stream = c.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: tipo, videoBitsPerSecond: 6000000 });
  const partes = [];
  rec.ondataavailable = (e) => e.data.size && partes.push(e.data);
  const listo = new Promise((ok) => (rec.onstop = ok));
  rec.start(500);
  const inicio = performance.now();
  await new Promise((ok) => {
    function paso() {
      const t = (performance.now() - inicio) / 1000;
      if (t >= total) return ok();
      dibujar(t);
      const prog = document.getElementById("video-prog");
      if (prog) prog.textContent = `Grabando: ${Math.floor(t)} de ${total} segundos`;
      requestAnimationFrame(paso);
    }
    requestAnimationFrame(paso);
  });
  rec.stop();
  await listo;
  m.remove();
  const ext = tipo.includes("mp4") ? "mp4" : "webm";
  const archivo = new File([new Blob(partes, { type: tipo.split(";")[0] })], `ofertas-khali-${hoyISOOferta()}.${ext}`, { type: tipo.split(";")[0] });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(archivo); a.download = archivo.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  avisar(ext === "mp4" ? "🎬 Video descargado. Copialo al pendrive y ponelo en la tele." : "🎬 Video descargado (formato webm: si la tele no lo lee, pedile a Claude que lo pase a mp4).");
}

document.getElementById("btn-ofertas")?.addEventListener("click", abrirOfertas);

// ---------- En la línea del ticket ----------
function etiquetaOfertaLinea(l) {
  if (!l.combo) return `<span class="tag-oferta">🏷️ oferta · normal ${fmt(l.precio_normal)}</span>`;
  const falta = l.combo.cantidad - (l.cantidad % l.combo.cantidad);
  return `<span class="tag-oferta">🏷️ ${l.combo.cantidad} por ${fmt(l.combo.precio)}</span>${
    falta && falta < l.combo.cantidad ? ` <span class="tag-oferta-falta">llevá ${falta} más y entra en la oferta</span>` : ""}`;
}
