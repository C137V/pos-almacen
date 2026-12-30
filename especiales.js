// ==========================================
// CLIENTES CON PRECIOS ESPECIALES
// - Cada cliente tiene su lista: producto → su precio.
// - En la caja: elegís el cliente y el ticket usa sus precios.
// - Todos ven los precios; costo y ganancia solo el dueño.
// Necesita el script 29_precios_especiales.sql.
// ==========================================
const CLAVE_ESPECIALES = "pos_especiales";
let especiales = (() => {
  try { return JSON.parse(localStorage.getItem(CLAVE_ESPECIALES)) || { clientes: [], precios: [] }; } catch { return { clientes: [], precios: [] }; }
})();
let especialesDisponible = true;
let clienteEspAbierto = null;

function guardarEspecialesLocal() {
  localStorage.setItem(CLAVE_ESPECIALES, JSON.stringify(especiales));
}

const clientesEspActivos = () => especiales.clientes.filter((c) => c.activo !== false).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
const preciosDeCliente = (id) => especiales.precios.filter((p) => p.cliente_id === id);

// El precio especial de un producto para un cliente (o null si no tiene)
function precioEspecial(clienteId, productoId) {
  if (!clienteId || !productoId) return null;
  const r = especiales.precios.find((p) => p.cliente_id === clienteId && p.producto_id === productoId);
  return r ? Number(r.precio) : null;
}

// ---------- Nube ----------
async function sincronizarEspeciales() {
  if (!sesion || !navigator.onLine) return;
  const rc = await fetch(`${SUPABASE_URL}/rest/v1/clientes_especiales?select=*&order=nombre.asc`, { headers: headersSupabase() });
  if (rc.status === 404) { especialesDisponible = false; return; }
  if (!rc.ok) return;
  const rp = await fetch(`${SUPABASE_URL}/rest/v1/precios_especiales?select=*&limit=10000`, { headers: headersSupabase() });
  if (!rp.ok) return;
  especialesDisponible = true;
  const nuevo = { clientes: await rc.json(), precios: await rp.json() };
  if (JSON.stringify(nuevo) === JSON.stringify(especiales)) return;
  especiales = nuevo;
  guardarEspecialesLocal();
  if (document.getElementById("modal-especiales")) dibujarEspeciales();
  if (typeof renderizarTicket === "function") { repreciarTicket(); renderizarTicket(); }
}

async function pedirNube(ruta, metodo, cuerpo, extra = {}) {
  if (!navigator.onLine) { avisar("Para cambiar precios especiales hace falta internet."); return false; }
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, {
    method: metodo,
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal", ...extra }),
    body: cuerpo ? JSON.stringify(cuerpo) : undefined
  });
  if (!resp.ok) {
    avisar(resp.status === 404 ? "Falta correr el script 29_precios_especiales.sql." : "No se pudo guardar. Probá de nuevo.");
    return false;
  }
  return true;
}

// ---------- Ventana ----------
function abrirEspeciales() {
  document.getElementById("modal-especiales")?.remove();
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-especiales";
  modal.innerHTML = `<div class="modal-contenido modal-ancho">
    <div class="modal-header"><h2>🤝 Clientes con precios especiales</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div id="especiales-cuerpo"></div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector("[data-cerrar]").addEventListener("click", () => modal.remove());
  if (!clienteEspAbierto || !especiales.clientes.some((c) => c.id === clienteEspAbierto)) clienteEspAbierto = clientesEspActivos()[0]?.id || null;
  dibujarEspeciales();
  sincronizarEspeciales().catch(() => {});
}

function dibujarEspeciales() {
  const cuerpo = document.getElementById("especiales-cuerpo");
  if (!cuerpo) return;
  if (!especialesDisponible) {
    cuerpo.innerHTML = `<p class="ayuda-panel">Para usar esta parte, corré el script <strong>29_precios_especiales.sql</strong> en Supabase.</p>`;
    return;
  }
  const clientes = clientesEspActivos();
  const c = clientes.find((x) => x.id === clienteEspAbierto);
  cuerpo.innerHTML = `
    <div class="esp-layout">
      <div class="esp-clientes">
        ${clientes.map((x) => `<button type="button" class="esp-cliente ${x.id === clienteEspAbierto ? "activo" : ""}" data-cli="${x.id}">
          <strong>${esc(x.nombre)}${x.pide_boleta ? " 🧾" : ""}</strong><small>${preciosDeCliente(x.id).length} productos</small></button>`).join("")}
        ${permisos.dueno ? `<button type="button" class="btn-secundario" id="esp-nuevo">+ Nuevo cliente</button>` : ""}
        ${!clientes.length && !permisos.dueno ? `<p class="vacio">Todavía no hay clientes especiales.</p>` : ""}
      </div>
      <div class="esp-detalle">${c ? htmlDetalleCliente(c) : `<p class="vacio">${permisos.dueno ? 'Creá un cliente con "+ Nuevo cliente" y agregale los productos con su precio.' : "Elegí un cliente."}</p>`}</div>
    </div>`;
  cuerpo.querySelectorAll("[data-cli]").forEach((b) => b.addEventListener("click", () => { clienteEspAbierto = b.dataset.cli; dibujarEspeciales(); }));
  cuerpo.querySelector("#esp-nuevo")?.addEventListener("click", () => editarClienteEsp(null));
  if (!c) return;
  cuerpo.querySelector("#esp-editar-cli")?.addEventListener("click", () => editarClienteEsp(c));
  cuerpo.querySelector("#esp-compartir")?.addEventListener("click", () => compartirListaCliente(c));
  const buscar = cuerpo.querySelector("#esp-buscar");
  buscar?.addEventListener("input", () => sugerirParaCliente(c, buscar.value));
  buscar?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); cuerpo.querySelector(".esp-sugerencia")?.click(); }
  });
  cuerpo.querySelectorAll("input[data-precio]").forEach((inp) => {
    inp.addEventListener("change", () => guardarPrecioEsp(c, inp.dataset.precio, inp.value));
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
  });
  cuerpo.querySelectorAll("[data-quitar]").forEach((b) => b.addEventListener("click", () => quitarPrecioEsp(c, b.dataset.quitar)));
}

function htmlDetalleCliente(c) {
  const dueno = permisos.dueno;
  const filas = preciosDeCliente(c.id)
    .map((r) => ({ r, p: productosCache.find((x) => x.id === r.producto_id) }))
    .filter((x) => x.p)
    .sort((a, b) => a.p.nombre.localeCompare(b.p.nombre, "es"));
  let sumaNormal = 0, sumaEsp = 0, sumaCosto = 0, conCosto = 0;
  const html = filas.map(({ r, p }) => {
    const normal = Number(p.precio_venta), esp = Number(r.precio), costo = Number(p.costo) || 0;
    const desc = normal - esp;
    const porKg = p.venta_por_peso ? "/kg" : "";
    let ganancia = "";
    if (dueno) {
      if (costo > 0) {
        const gN = normal - costo, gE = esp - costo;
        const pN = (gN / costo) * 100, pE = (gE / costo) * 100;
        sumaNormal += normal; sumaEsp += esp; sumaCosto += costo; conCosto++;
        ganancia = `<td class="num">${pesos(costo)}</td>
          <td class="num"><span class="tachado">${pesos(gN)} (${pN.toFixed(0)}%)</span><br><strong class="${gE <= 0 ? "rojo" : gE < gN * 0.5 ? "ambar" : "verde"}">${pesos(gE)} (${pE.toFixed(0)}%)</strong></td>`;
      } else {
        ganancia = `<td class="num item-sub">—</td><td class="num item-sub">sin costo</td>`;
      }
    }
    return `<tr>
      <td>${esc(p.nombre)}</td>
      <td class="num">${pesos(normal)}${porKg}</td>
      <td class="num">${dueno
        ? `<input type="number" class="esp-precio" data-precio="${esc(p.id)}" value="${esp}" min="0" step="0.01" inputmode="decimal">`
        : `<strong>${pesos(esp)}${porKg}</strong>`}</td>
      <td class="num ${desc > 0 ? "verde" : desc < 0 ? "rojo" : ""}">${desc === 0 ? "igual" : `${desc > 0 ? "−" : "+"}${pesos(Math.abs(desc))}`}</td>
      ${ganancia}
      ${dueno ? `<td><button type="button" class="btn-mini" data-quitar="${esc(p.id)}" aria-label="Quitar">✕</button></td>` : ""}
    </tr>`;
  }).join("");
  const resumen = dueno && conCosto
    ? `<div class="esp-resumen">
        <div><span>Ganancia con precio normal</span><strong>${(((sumaNormal - sumaCosto) / sumaCosto) * 100).toFixed(0)}%</strong></div>
        <div><span>Ganancia con su precio</span><strong>${(((sumaEsp - sumaCosto) / sumaCosto) * 100).toFixed(0)}%</strong></div>
        <div><span>Le dejás más barato</span><strong>${(((sumaNormal - sumaEsp) / sumaNormal) * 100).toFixed(0)}%</strong></div>
      </div><p class="item-sub">Calculado sobre ${conCosto} producto${conCosto === 1 ? "" : "s"} con costo cargado, una unidad de cada uno.</p>`
    : "";
  return `
    <div class="esp-cabecera">
      <div><h3>${esc(c.nombre)}${c.pide_boleta ? ' <span class="tag-boleta" title="Pide boleta oficial">🧾</span>' : ""}</h3>${c.nota ? `<p class="item-sub">${esc(c.nota)}</p>` : ""}</div>
      <div class="esp-acciones">
        ${filas.length ? `<button type="button" class="btn-secundario" id="esp-compartir">📲 Compartir lista</button>` : ""}
        ${dueno ? `<button type="button" class="btn-mini" id="esp-editar-cli">✎ Ficha</button>` : ""}
      </div>
    </div>
    ${htmlFichaCliente(c)}
    ${resumen}
    ${dueno ? `<div class="esp-agregar"><input type="search" id="esp-buscar" placeholder="Agregar producto: escribí el nombre o el código…" autocomplete="off"><div id="esp-sugerencias" class="esp-sugerencias"></div></div>` : ""}
    ${filas.length ? `<div class="tabla-scroll"><table class="tabla-panel tabla-esp">
      <tr><th>Producto</th><th class="num">Normal</th><th class="num">Su precio</th><th class="num">Diferencia</th>${dueno ? `<th class="num">Costo</th><th class="num">Ganancia c/u<br><small>normal → la suya</small></th><th></th>` : ""}</tr>
      ${html}
    </table></div>` : `<p class="vacio">${dueno ? "Todavía no tiene productos. Buscalos arriba para agregarlos." : "Todavía no tiene productos con precio especial."}</p>`}`;
}

function sugerirParaCliente(c, texto) {
  const cont = document.getElementById("esp-sugerencias");
  const q = texto.trim().toLowerCase();
  if (!q) { cont.innerHTML = ""; return; }
  const ya = new Set(preciosDeCliente(c.id).map((r) => r.producto_id));
  const lista = productosCache.filter((p) => !ya.has(p.id) && (p.nombre.toLowerCase().includes(q) || String(p.codigo) === q)).slice(0, 8);
  cont.innerHTML = lista.length
    ? lista.map((p) => `<button type="button" class="esp-sugerencia" data-add="${esc(p.id)}"><span>${esc(p.nombre)}</span><strong>${pesos(p.precio_venta)}</strong></button>`).join("")
    : `<p class="item-sub">No hay productos con "${esc(texto)}" (o ya están en la lista).</p>`;
  cont.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", async () => {
    const p = productosCache.find((x) => x.id === b.dataset.add);
    const valor = await dialogo({
      icono: "🤝", titulo: p.nombre,
      texto: `Precio normal: ${pesos(p.precio_venta)}${p.costo > 0 ? ` · costo ${pesos(p.costo)}` : ""}. ¿A cuánto se lo dejás a ${c.nombre}?`,
      campo: { etiqueta: "Su precio ($)", valor: String(p.precio_venta), numerico: true, decimal: true },
      textoSi: "Agregar"
    });
    if (valor === null || valor === false || valor === "") return;
    await guardarPrecioEsp(c, p.id, valor);
  }));
}

async function guardarPrecioEsp(c, productoId, valor) {
  const precio = redondear(parseFloat(String(valor).replace(",", ".")));
  if (!(precio >= 0)) { avisar("Ese precio no es válido."); return; }
  const ok = await pedirNube("precios_especiales?on_conflict=cliente_id,producto_id", "POST",
    { cliente_id: c.id, producto_id: productoId, precio, actualizado_en: new Date().toISOString() },
    { Prefer: "resolution=merge-duplicates,return=minimal" });
  if (!ok) return;
  const r = especiales.precios.find((x) => x.cliente_id === c.id && x.producto_id === productoId);
  if (r) r.precio = precio; else especiales.precios.push({ cliente_id: c.id, producto_id: productoId, precio });
  guardarEspecialesLocal();
  dibujarEspeciales();
  document.getElementById("esp-buscar")?.focus();
}

async function quitarPrecioEsp(c, productoId) {
  const p = productosCache.find((x) => x.id === productoId);
  const ok = await dialogo({ icono: "🗑️", titulo: `¿Sacar ${p?.nombre || "este producto"} de la lista de ${c.nombre}?`, texto: "Vuelve a cobrarse al precio normal.", textoSi: "Sacar", peligro: true });
  if (!ok) return;
  if (!(await pedirNube(`precios_especiales?cliente_id=eq.${c.id}&producto_id=eq.${encodeURIComponent(productoId)}`, "DELETE"))) return;
  especiales.precios = especiales.precios.filter((x) => !(x.cliente_id === c.id && x.producto_id === productoId));
  guardarEspecialesLocal();
  dibujarEspeciales();
}

// RUT uruguayo: 12 números, el último es el dígito verificador
function rutValido(rut) {
  const d = String(rut).replace(/\D/g, "");
  if (d.length !== 12) return false;
  const pesos_ = [4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const suma = pesos_.reduce((s, w, i) => s + w * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) return false;
  return dv === Number(d[11]);
}

const FORMAS_PAGO = ["", "Efectivo", "Transferencia", "Débito / crédito", "Cuenta corriente (paga después)"];

function editarClienteEsp(c) {
  const v = (k) => esc(c?.[k] || "");
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-cliente-esp";
  modal.innerHTML = `<div class="modal-contenido">
    <div class="modal-header"><h2>${c ? "Ficha del cliente" : "Nuevo cliente"}</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div class="fila-doble">
      <div class="campo"><label for="esp-nombre">Nombre (como lo llamás)</label><input type="text" id="esp-nombre" value="${v("nombre")}" placeholder="Ej: Zarachanita"></div>
      <div class="campo"><label for="esp-contacto">Persona de contacto</label><input type="text" id="esp-contacto" value="${v("contacto")}" placeholder="Ej: Marta"></div>
    </div>
    <label class="check-cartel"><input type="checkbox" id="esp-boleta" ${c?.pide_boleta ? "checked" : ""}> 🧾 Pide boleta oficial (factura con RUT)</label>
    <div class="fila-doble">
      <div class="campo"><label for="esp-razon">Razón social</label><input type="text" id="esp-razon" value="${v("razon_social")}" placeholder="Ej: Zarachanita S.R.L."></div>
      <div class="campo"><label for="esp-rut">RUT</label><input type="text" id="esp-rut" value="${v("rut")}" inputmode="numeric" placeholder="12 números"><small id="esp-rut-aviso" class="item-sub"></small></div>
    </div>
    <div class="campo"><label for="esp-direccion">Dirección</label><input type="text" id="esp-direccion" value="${v("direccion")}" placeholder="Calle, número, barrio"></div>
    <div class="fila-doble">
      <div class="campo"><label for="esp-telefono">Teléfono / WhatsApp</label><input type="tel" id="esp-telefono" value="${v("telefono")}" placeholder="09X XXX XXX"></div>
      <div class="campo"><label for="esp-email">Correo (para mandar la boleta)</label><input type="email" id="esp-email" value="${v("email")}" placeholder="opcional"></div>
    </div>
    <div class="fila-doble">
      <div class="campo"><label for="esp-pago">Cómo paga normalmente</label><select id="esp-pago">${FORMAS_PAGO.map((f) => `<option value="${esc(f)}" ${f === (c?.forma_pago || "") ? "selected" : ""}>${f || "—"}</option>`).join("")}</select></div>
      <div class="campo"><label for="esp-nota">Nota</label><input type="text" id="esp-nota" value="${v("nota")}" placeholder="Ej: compra los lunes, entregar antes de las 10"></div>
    </div>
    <div class="dialogo-botones">
      ${c ? `<button type="button" class="btn-secundario" id="esp-borrar">Borrar cliente</button>` : ""}
      <button type="button" class="btn-primario" id="esp-guardar">Guardar</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const $ = (id) => modal.querySelector(id);
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", () => modal.remove()));
  setTimeout(() => $("#esp-nombre").focus(), 50);
  const revisarRut = () => {
    const r = $("#esp-rut").value.trim();
    const aviso = $("#esp-rut-aviso");
    if (!r) { aviso.textContent = ""; aviso.className = "item-sub"; return; }
    const ok = rutValido(r);
    aviso.textContent = ok ? "✓ RUT válido" : "⚠ Revisá el RUT: no cierra el dígito verificador";
    aviso.className = ok ? "item-sub verde" : "item-sub ambar";
  };
  $("#esp-rut").addEventListener("input", revisarRut);
  revisarRut();
  $("#esp-guardar").addEventListener("click", async () => {
    const nombre = $("#esp-nombre").value.trim();
    if (!nombre) { sacudir("esp-nombre"); return; }
    const pideBoleta = $("#esp-boleta").checked;
    const rut = $("#esp-rut").value.replace(/\D/g, "");
    if (pideBoleta && !rut) { avisar("Si pide boleta oficial, cargale el RUT."); sacudir("esp-rut"); return; }
    const fila = {
      id: c?.id || crypto.randomUUID(), nombre, activo: true,
      nota: $("#esp-nota").value.trim(), contacto: $("#esp-contacto").value.trim(),
      razon_social: $("#esp-razon").value.trim(), rut, direccion: $("#esp-direccion").value.trim(),
      telefono: $("#esp-telefono").value.trim(), email: $("#esp-email").value.trim(),
      forma_pago: $("#esp-pago").value, pide_boleta: pideBoleta
    };
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/clientes_especiales?on_conflict=id`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify(fila)
    }).catch(() => null);
    if (!resp) { avisar("Para guardar la ficha hace falta internet."); return; }
    if (!resp.ok) {
      const t = await resp.text().catch(() => "");
      avisar(resp.status === 404 ? "Falta correr el script 29_precios_especiales.sql."
        : /column|rut|pide_boleta/i.test(t) ? "Falta correr el script 30_ficha_cliente.sql en Supabase." : "No se pudo guardar. Probá de nuevo.");
      return;
    }
    especiales.clientes = [...especiales.clientes.filter((x) => x.id !== fila.id), fila];
    guardarEspecialesLocal();
    clienteEspAbierto = fila.id;
    modal.remove();
    dibujarEspeciales();
  });
  $("#esp-borrar")?.addEventListener("click", async () => {
    const ok = await dialogo({ icono: "🗑️", titulo: `¿Borrar a ${c.nombre}?`, texto: "Se borra el cliente, su ficha y su lista de precios.", textoSi: "Borrar", peligro: true });
    if (!ok) return;
    if (!(await pedirNube(`clientes_especiales?id=eq.${c.id}`, "DELETE"))) return;
    especiales.clientes = especiales.clientes.filter((x) => x.id !== c.id);
    especiales.precios = especiales.precios.filter((x) => x.cliente_id !== c.id);
    guardarEspecialesLocal();
    clienteEspAbierto = clientesEspActivos()[0]?.id || null;
    modal.remove();
    dibujarEspeciales();
  });
}

// La ficha a la vista, arriba de la lista de precios
function htmlFichaCliente(c) {
  const rutFmt = c.rut ? String(c.rut).replace(/^(\d{2})(\d{6})(\d{3})(\d)$/, "$1 $2 $3 $4") : "";
  const tel = String(c.telefono || "").replace(/\D/g, "");
  const whatsapp = tel ? `https://wa.me/${tel.startsWith("598") ? tel : "598" + tel.replace(/^0/, "")}` : "";
  const datos = [
    c.razon_social && ["Razón social", esc(c.razon_social)],
    c.rut && ["RUT", esc(rutFmt) + (rutValido(c.rut) ? "" : ' <span class="ambar" title="No cierra el dígito verificador">⚠</span>')],
    c.direccion && ["Dirección", esc(c.direccion)],
    c.contacto && ["Contacto", esc(c.contacto)],
    c.telefono && ["Teléfono", `${esc(c.telefono)}${whatsapp ? ` <a href="${whatsapp}" target="_blank" rel="noopener">WhatsApp</a>` : ""}`],
    c.email && ["Correo", `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`],
    c.forma_pago && ["Paga con", esc(c.forma_pago)]
  ].filter(Boolean);
  if (!datos.length && !c.pide_boleta) return permisos.dueno ? `<p class="item-sub">Sin datos en la ficha. Tocá "✎ Ficha" para cargar RUT, dirección y demás.</p>` : "";
  return `<div class="esp-ficha">
    ${c.pide_boleta ? `<div class="esp-boleta">🧾 Pide boleta oficial${c.rut ? ` · RUT ${esc(rutFmt)}` : ""}</div>` : ""}
    <dl>${datos.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
  </div>`;
}

// Compartir su lista de precios (imagen), con lo mismo que "Compartir precios"
async function compartirListaCliente(c) {
  const lista = preciosDeCliente(c.id)
    .map((r) => { const p = productosCache.find((x) => x.id === r.producto_id); return p ? { ...p, precio_venta: Number(r.precio), precio_anterior: null } : null; })
    .filter(Boolean).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  if (lista.length && typeof compartirImagenes === "function") await compartirImagenes(lista, `Precios para ${c.nombre}`);
}

// ==========================================
// EN LA CAJA: elegir el cliente del ticket
// ==========================================
const CLAVE_TICKET_CLIENTE = "pos_ticket_cliente";
let ticketCliente = (() => { try { return JSON.parse(localStorage.getItem(CLAVE_TICKET_CLIENTE)) || null; } catch { return null; } })();

// Precio para la caja: el normal, el especial del cliente o la oferta (el más barato).
// Devuelve también de dónde salió, para marcarlo en el ticket.
function precioYOrigen(prod) {
  const normal = redondear(Number(prod.precio_venta) || 0);
  const esp = ticketCliente ? precioEspecial(ticketCliente.id, prod.id) : null;
  const o = typeof ofertaVigente === "function" ? ofertaVigente(prod.id) : null;
  const deOferta = o && o.tipo !== "combo" ? redondear(precioConOferta(prod, o)) : null;
  let precio = normal, especial = false;
  if (esp != null) { precio = redondear(esp); especial = true; }
  if (deOferta != null && deOferta > 0 && (deOferta < precio || !(precio > 0))) { precio = deOferta; especial = false; }
  const of = typeof ofertaDeLinea === "function" ? ofertaDeLinea(prod, precio, !!prod.venta_por_peso) : { oferta_id: null, combo: null };
  return { precio, especial, normal, oferta_id: of.oferta_id, combo: of.combo };
}
function precioParaTicket(prod) { return precioYOrigen(prod).precio; }

// Al elegir o sacar el cliente (o cambiar una oferta), se recalculan los precios de lo que ya está en el ticket
function repreciarTicket() {
  if (typeof ticket === "undefined") return;
  ticket.forEach((l) => {
    if (!l.producto_id || l.paquete || l.precio_a_mano) return;
    const prod = productosCache.find((p) => p.id === l.producto_id);
    if (!prod) return;
    const r = precioYOrigen(prod);
    l.precio = r.precio;
    l.especial = r.especial;
    l.precio_normal = r.normal;
    l.oferta_id = r.oferta_id;
    l.combo = l.por_kilo ? null : r.combo;
  });
  guardarTicket();
}

function elegirClienteTicket(c) {
  ticketCliente = c ? { id: c.id, nombre: c.nombre, pide_boleta: !!c.pide_boleta, rut: c.rut || "", razon_social: c.razon_social || "" } : null;
  if (c?.pide_boleta) avisar(`🧾 ${c.nombre} pide boleta oficial${c.rut ? ` · RUT ${c.rut}` : ""}${c.razon_social ? ` · ${c.razon_social}` : ""}`);
  if (ticketCliente) localStorage.setItem(CLAVE_TICKET_CLIENTE, JSON.stringify(ticketCliente));
  else localStorage.removeItem(CLAVE_TICKET_CLIENTE);
  repreciarTicket();
  renderizarTicket();
}

async function pedirClienteTicket() {
  const clientes = clientesEspActivos();
  if (!clientes.length) {
    if (permisos.dueno) { abrirEspeciales(); avisar("Primero creá un cliente con sus precios."); }
    else avisar("Todavía no hay clientes con precios especiales.");
    return;
  }
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-elegir-cliente";
  modal.innerHTML = `<div class="modal-contenido modal-chico">
    <div class="modal-header"><h2>🤝 ¿Para qué cliente?</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <p class="ayuda-panel">Los productos de su lista se cobran a su precio.</p>
    <div class="esp-elegir">${clientes.map((c) => `<button type="button" class="esp-cliente" data-elegir="${c.id}"><strong>${esc(c.nombre)}</strong><small>${preciosDeCliente(c.id).length} productos</small></button>`).join("")}</div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector("[data-cerrar]").addEventListener("click", () => modal.remove());
  modal.querySelectorAll("[data-elegir]").forEach((b) => b.addEventListener("click", () => {
    elegirClienteTicket(clientes.find((c) => c.id === b.dataset.elegir));
    modal.remove();
    document.getElementById("ticket-codigo")?.focus();
  }));
}

document.getElementById("btn-especiales")?.addEventListener("click", abrirEspeciales);
document.getElementById("btn-ticket-cliente")?.addEventListener("click", () => {
  if (ticketCliente) elegirClienteTicket(null); else pedirClienteTicket();
});
