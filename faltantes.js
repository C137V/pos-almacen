// ==========================================
// FALTANTES: la libretita de lo que falta
// - Botón "📋 Falta" arriba, para todos: se escribe y se anota.
// - Se terminó / Queda poco / Lo pidió un cliente.
// - Si ya estaba, no se repite: suma la vez.
// - Tachar y "Pasar a pedidos": solo dueños o quien tiene permiso de pedidos.
// - Al recibir un pedido, lo que llegó se borra solo de la lista.
// Necesita el script 33_faltantes.sql.
// ==========================================
const CLAVE_FALTANTES = "pos_faltantes";
const CLAVE_FALTANTES_PEND = "pos_faltantes_pend";
const TIPOS_FALTA = {
  termino: { texto: "Se terminó", clase: "termino", orden: 0 },
  poco: { texto: "Queda poco", clase: "poco", orden: 1 },
  cliente: { texto: "Lo pidió un cliente", clase: "cliente", orden: 2 }
};
let faltantesCache = leerJSONGuardado(CLAVE_FALTANTES) || [];
let faltantesPend = leerJSONGuardado(CLAVE_FALTANTES_PEND) || []; // anotados sin internet
let faltantesDisponible = true;
let faltaVista = "lista"; // "lista" o "pedidos"
let faltaAbierto = null;   // id de la fila con el detalle abierto

const puedeTacharFaltantes = () => !!(permisos.pedidos || permisos.dueno);

function guardarFaltantesLocal() {
  localStorage.setItem(CLAVE_FALTANTES, JSON.stringify(faltantesCache));
  localStorage.setItem(CLAVE_FALTANTES_PEND, JSON.stringify(faltantesPend));
}
function limpiarFaltantes() {
  faltantesCache = [];
  faltantesPend = [];
  localStorage.removeItem(CLAVE_FALTANTES);
  localStorage.removeItem(CLAVE_FALTANTES_PEND);
}

// Lista para mostrar: lo de la nube + lo anotado sin internet
function faltantesVisibles() {
  const lista = faltantesCache.map((f) => ({ ...f }));
  faltantesPend.forEach((p) => {
    const ya = lista.find((f) => claveFaltante(f) === claveFaltante(p));
    if (ya) { ya.veces += 1; ya._pend = true; }
    else lista.push({ ...p, veces: 1, pedido_cliente: p.tipo === "cliente", _pend: true });
  });
  return lista.sort((a, b) =>
    TIPOS_FALTA[a.tipo].orden - TIPOS_FALTA[b.tipo].orden ||
    String(b.actualizado_en || b.creado_en || "").localeCompare(String(a.actualizado_en || a.creado_en || "")));
}
const claveFaltante = (f) => f.producto_id ? "p:" + f.producto_id : "n:" + sinTildes(f.nombre).trim().replace(/\s+/g, " ");

function faltanteDeProducto(productoId) {
  return faltantesVisibles().find((f) => f.producto_id === productoId) || null;
}

// ---------- Nube ----------
async function sincronizarFaltantes() {
  if (!sesion || !navigator.onLine) return;
  // 1) Subir lo anotado sin internet
  while (faltantesPend.length) {
    const p = faltantesPend[0];
    const r = await rpcAnotarFaltante(p);
    if (r === "sin-script") return;
    if (r === "error") break;
    faltantesPend.shift();
    guardarFaltantesLocal();
  }
  // 2) Bajar la lista
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/faltantes?select=*&order=actualizado_en.desc&limit=500`, { headers: headersSupabase() });
  if (resp.status === 404) { faltantesDisponible = false; return; }
  if (!resp.ok) return;
  faltantesDisponible = true;
  const lista = await resp.json();
  if (JSON.stringify(lista) !== JSON.stringify(faltantesCache)) {
    faltantesCache = lista;
    guardarFaltantesLocal();
  }
  refrescarFaltantes();
}

async function rpcAnotarFaltante(p) {
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/anotar_faltante`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json" }),
      body: JSON.stringify({ p_nombre: p.nombre, p_producto_id: p.producto_id || null, p_tipo: p.tipo })
    });
    if (resp.status === 404) { faltantesDisponible = false; return "sin-script"; }
    if (!resp.ok) return "error";
    const fila = await resp.json();
    faltantesCache = faltantesCache.filter((f) => f.id !== fila.id);
    faltantesCache.unshift(fila);
    guardarFaltantesLocal();
    return "ok";
  } catch {
    return "error";
  }
}

async function anotarFaltante(nombre, productoId, tipo) {
  const p = { nombre: nombre.trim(), producto_id: productoId || null, tipo, creado_en: new Date().toISOString(), anotado_por_nombre: perfil?.nombre || "" };
  if (!p.nombre) return;
  const r = navigator.onLine ? await rpcAnotarFaltante(p) : "error";
  if (r === "sin-script") {
    avisar("Falta correr el script 33_faltantes.sql en Supabase.");
    return;
  }
  if (r !== "ok") {
    faltantesPend.push(p);
    guardarFaltantesLocal();
    avisar("Anotado. Se sube cuando vuelva internet.");
  } else {
    avisar(`Anotado: ${p.nombre}`);
  }
  refrescarFaltantes();
}

async function tacharFaltante(f) {
  if (!puedeTacharFaltantes()) return;
  if (f._pend && !f.id) {
    faltantesPend = faltantesPend.filter((p) => claveFaltante(p) !== claveFaltante(f));
    guardarFaltantesLocal();
    refrescarFaltantes();
    return;
  }
  if (!navigator.onLine) { avisar("Para tachar hace falta internet."); return; }
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/faltantes?id=eq.${encodeURIComponent(f.id)}`, {
    method: "DELETE",
    headers: headersSupabase({ Prefer: "return=representation" })
  });
  if (!resp.ok) { avisar("No se pudo tachar. Probá de nuevo."); return; }
  const borrados = await resp.json();
  if (!borrados.length) { avisar("No tenés permiso para tachar faltantes."); return; }
  faltantesCache = faltantesCache.filter((x) => x.id !== f.id);
  faltantesPend = faltantesPend.filter((p) => claveFaltante(p) !== claveFaltante(f));
  guardarFaltantesLocal();
  refrescarFaltantes();
}

// Al recibir un pedido: lo que llegó sale de la lista
async function quitarFaltantesRecibidos(pedido) {
  if (!puedeTacharFaltantes() || !navigator.onLine) return;
  const ids = (pedido.items || []).filter((it) => Number(it.cantidad) > 0 && it.producto_id).map((it) => it.producto_id);
  const filas = faltantesCache.filter((f) => f.producto_id && ids.includes(f.producto_id));
  if (!filas.length) return;
  try {
    const lista = filas.map((f) => `"${f.id}"`).join(",");
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/faltantes?id=in.(${encodeURIComponent(lista)})`, { method: "DELETE", headers: headersSupabase() });
    if (!resp.ok) return;
    faltantesCache = faltantesCache.filter((f) => !filas.includes(f));
    guardarFaltantesLocal();
    refrescarFaltantes();
    avisar(`También se tacharon ${filas.length} faltante(s) que llegaron.`);
  } catch { /* se tachan a mano */ }
}

// ---------- Ventana ----------
function textoHaceFalta(iso) {
  if (!iso) return "";
  const d = new Date(iso), hoy = new Date();
  const dias = Math.round((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
  const hora = d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" });
  if (dias <= 0) return `hoy ${hora}`;
  if (dias === 1) return `ayer ${hora}`;
  return d.toLocaleDateString("es-UY", { day: "numeric", month: "short" });
}

function abrirFaltantes() {
  faltaVista = "lista";
  faltaAbierto = null;
  let modal = document.getElementById("modal-faltantes");
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "modal modal-encima";
    modal.id = "modal-faltantes";
    modal.innerHTML = `<div class="modal-contenido falta-modal">
      <div class="modal-header"><h2>📋 Faltantes</h2><button type="button" class="btn-cerrar" data-cerrar aria-label="Cerrar">✕</button></div>
      <form id="falta-form" autocomplete="off">
        <label for="falta-in" class="sr-only">¿Qué falta?</label>
        <input type="text" id="falta-in" maxlength="120" placeholder="¿Qué falta?">
        <div id="falta-sug" class="falta-sug"></div>
        <div class="falta-tipos">
          <button type="submit" class="falta-btn termino" data-tipo="termino">Se terminó</button>
          <button type="button" class="falta-btn poco" data-tipo="poco">Queda poco</button>
          <button type="button" class="falta-btn cliente" data-tipo="cliente">Lo pidió un cliente</button>
        </div>
      </form>
      <div id="falta-cuerpo"></div>
    </div>`;
    document.body.appendChild(modal);
    modal.querySelector("[data-cerrar]").addEventListener("click", cerrarFaltantes);
    modal.addEventListener("click", (e) => { if (e.target === modal) cerrarFaltantes(); });
    const input = modal.querySelector("#falta-in");
    input.addEventListener("input", dibujarSugerenciasFalta);
    modal.querySelector("#falta-form").addEventListener("submit", (e) => { e.preventDefault(); enviarFalta("termino"); });
    modal.querySelectorAll(".falta-btn[type=button]").forEach((b) => b.addEventListener("click", () => enviarFalta(b.dataset.tipo)));
  }
  modal.classList.remove("oculto");
  modal.querySelector("#falta-in").value = "";
  modal.dataset.productoId = "";
  dibujarSugerenciasFalta();
  dibujarFaltantes();
  setTimeout(() => modal.querySelector("#falta-in")?.focus(), 60);
  sincronizarFaltantes().catch(() => {});
}

function cerrarFaltantes() {
  document.getElementById("modal-faltantes")?.classList.add("oculto");
}

function dibujarSugerenciasFalta() {
  const modal = document.getElementById("modal-faltantes");
  const caja = modal.querySelector("#falta-sug");
  const input = modal.querySelector("#falta-in");
  const txt = input.value.trim();
  const elegido = productosCache.find((p) => p.id === modal.dataset.productoId);
  if (elegido && elegido.nombre !== txt) modal.dataset.productoId = "";
  if (!txt || modal.dataset.productoId) { caja.innerHTML = ""; return; }
  const t = sinTildes(txt);
  const prods = productosCache
    .filter((p) => sinTildes(p.nombre).includes(t) || (p.codigo && p.codigo === txt))
    .sort((a, b) => sinTildes(a.nombre).indexOf(t) - sinTildes(b.nombre).indexOf(t) || a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, 4);
  caja.innerHTML = prods.map((p) => `<button type="button" data-p="${esc(p.id)}">${esc(p.nombre)}</button>`).join("");
  caja.querySelectorAll("[data-p]").forEach((b) => b.addEventListener("click", () => {
    const p = productosCache.find((x) => x.id === b.dataset.p);
    input.value = p.nombre;
    modal.dataset.productoId = p.id;
    caja.innerHTML = "";
    input.focus();
  }));
}

async function enviarFalta(tipo) {
  const modal = document.getElementById("modal-faltantes");
  const input = modal.querySelector("#falta-in");
  const txt = input.value.trim();
  if (!txt) { input.focus(); avisar("Escribí qué falta."); return; }
  let productoId = modal.dataset.productoId || "";
  if (!productoId) {
    // Si escribió el nombre exacto de un producto (o su código), se usa ese
    const exacto = productosCache.find((p) => sinTildes(p.nombre) === sinTildes(txt) || (p.codigo && p.codigo === txt));
    if (exacto) productoId = exacto.id;
  }
  input.value = "";
  modal.dataset.productoId = "";
  dibujarSugerenciasFalta();
  input.focus();
  await anotarFaltante(productoId ? productosCache.find((p) => p.id === productoId).nombre : txt, productoId, tipo);
}

function dibujarFaltantes() {
  const cuerpo = document.getElementById("falta-cuerpo");
  if (!cuerpo) return;
  if (!faltantesDisponible) {
    cuerpo.innerHTML = `<p class="ayuda-panel">Para usar la lista de faltantes, corré el script <strong>33_faltantes.sql</strong> en Supabase.</p>`;
    return;
  }
  if (faltaVista === "pedidos") return dibujarPasarAPedidos(cuerpo);
  const lista = faltantesVisibles();
  const tachar = puedeTacharFaltantes();
  cuerpo.innerHTML = `
    <div class="falta-cuenta">${lista.length ? `${lista.length} ${lista.length === 1 ? "cosa" : "cosas"}` : ""}</div>
    <ul class="falta-lista">${lista.length ? lista.map((f) => {
      const t = TIPOS_FALTA[f.tipo];
      const extra = [
        f.veces > 1 ? `×${f.veces}` : "",
        f.pedido_cliente && f.tipo !== "cliente" ? "lo pidió un cliente" : "",
        f._pend ? "⏳ sin subir" : ""
      ].filter(Boolean).join(" · ");
      const abierto = faltaAbierto === claveFaltante(f);
      return `<li class="falta-item" data-k="${esc(claveFaltante(f))}">
        <button type="button" class="falta-nombre" aria-expanded="${abierto}">
          <span class="falta-txt">${esc(f.nombre)}</span>
          <span class="falta-marca ${t.clase}">${t.texto}</span>${extra ? `<span class="falta-extra">${esc(extra)}</span>` : ""}
          ${abierto ? `<span class="falta-detalle">Anotó ${esc(f.anotado_por_nombre || "alguien")} · ${esc(textoHaceFalta(f.creado_en))}${f.veces > 1 && f.ultimo_por_nombre ? ` · última vez ${esc(f.ultimo_por_nombre)}, ${esc(textoHaceFalta(f.actualizado_en))}` : ""}</span>` : ""}
        </button>
        ${tachar ? `<button type="button" class="falta-tachar" data-tachar="${esc(claveFaltante(f))}" aria-label="Tachar ${esc(f.nombre)}">✓</button>` : ""}
      </li>`;
    }).join("") : `<li class="falta-vacio">No falta nada. 🎉</li>`}</ul>
    ${tachar && lista.some((f) => f.producto_id) ? `<button type="button" class="btn-secundario falta-pasar" id="falta-pasar">🚚 Pasar a pedidos</button>` : ""}`;
  cuerpo.querySelectorAll(".falta-nombre").forEach((b) => b.addEventListener("click", () => {
    const k = b.closest("li").dataset.k;
    faltaAbierto = faltaAbierto === k ? null : k;
    dibujarFaltantes();
  }));
  cuerpo.querySelectorAll("[data-tachar]").forEach((b) => b.addEventListener("click", () => {
    const f = faltantesVisibles().find((x) => claveFaltante(x) === b.dataset.tachar);
    if (f) tacharFaltante(f);
  }));
  cuerpo.querySelector("#falta-pasar")?.addEventListener("click", () => { faltaVista = "pedidos"; dibujarFaltantes(); });
}

// Faltantes agrupados por proveedor, para armar cada pedido
function dibujarPasarAPedidos(cuerpo) {
  const grupos = new Map();
  const sinProv = [];
  faltantesVisibles().forEach((f) => {
    const prod = f.producto_id ? productosCache.find((p) => p.id === f.producto_id) : null;
    const prov = prod?.proveedor_id && proveedoresCache.find((p) => p.id === prod.proveedor_id);
    if (!prov) { sinProv.push(f); return; }
    if (!grupos.has(prov.id)) grupos.set(prov.id, { prov, filas: [] });
    grupos.get(prov.id).filas.push(f);
  });
  cuerpo.innerHTML = `
    <button type="button" class="btn-secundario falta-volver" id="falta-volver">← Volver a la lista</button>
    <p class="ayuda-panel">Tocá un proveedor: se abre su pedido con los faltantes arriba, marcados con 📋, para que pongas las cantidades.</p>
    ${[...grupos.values()].sort((a, b) => a.prov.nombre.localeCompare(b.prov.nombre, "es")).map((g) => `
      <button type="button" class="falta-grupo" data-prov="${esc(g.prov.id)}">
        <strong>${esc(g.prov.nombre)}</strong>
        <span>${g.filas.map((f) => esc(f.nombre)).join(", ")}</span>
        <em>Armar pedido (${g.filas.length})</em>
      </button>`).join("") || `<p class="ayuda-panel">Ninguno de los faltantes tiene proveedor asignado.</p>`}
    ${sinProv.length ? `<div class="falta-sinprov"><strong>Sin proveedor</strong>
      <span>${sinProv.map((f) => esc(f.nombre)).join(", ")}</span>
      <small>Para que aparezcan acá, asignales el proveedor en el producto. Los que no están en tu lista de productos se piden a mano.</small></div>` : ""}`;
  cuerpo.querySelector("#falta-volver").addEventListener("click", () => { faltaVista = "lista"; dibujarFaltantes(); });
  cuerpo.querySelectorAll("[data-prov]").forEach((b) => b.addEventListener("click", () => {
    cerrarFaltantes();
    nuevoPedido(b.dataset.prov);
  }));
}

// ---------- Botón de arriba, numerito y refresco ----------
function actualizarBotonFaltantes() {
  const btn = document.getElementById("btn-faltantes");
  if (!btn) return;
  btn.classList.toggle("oculto", !perfil);
  const n = faltantesVisibles().length;
  btn.innerHTML = `📋 Falta${n ? ` <span class="falta-num">${n}</span>` : ""}`;
  btn.setAttribute("aria-label", n ? `Faltantes: ${n}` : "Anotar faltantes");
  const pest = document.querySelector('.pestana[data-vista="pedidos"]');
  if (pest) {
    let num = pest.querySelector(".pestana-num");
    if (!num) { num = document.createElement("span"); num.className = "pestana-num"; (pest.querySelector("span") || pest.lastChild).after(num); }
    num.textContent = n ? String(n) : "";
    num.classList.toggle("oculto", !n || !puedeTacharFaltantes());
  }
}

function refrescarFaltantes() {
  actualizarBotonFaltantes();
  const modal = document.getElementById("modal-faltantes");
  if (modal && !modal.classList.contains("oculto")) dibujarFaltantes();
}

document.getElementById("btn-faltantes")?.addEventListener("click", abrirFaltantes);
actualizarBotonFaltantes();
