// ==========================================
// COMPARADOR DE PRECIOS DE PROVEEDORES
// - "⚖️ Comparar precio": ponés lo que te ofrece un vendedor y te dice si es más barato.
// - Cada precio anotado queda guardado por proveedor (uno por producto y proveedor).
// - "Consultas": productos que no vendés, solo con nombre y costo.
// - "Podés comprar más barato": dónde un proveedor te ofreció menos de lo que pagás.
// - Aviso en el formulario del producto cuando otro proveedor lo daba más barato.
// Solo para quien tiene permiso de ver costos. Necesita el script 31_precios_proveedores.sql.
// ==========================================
const CLAVE_PRECIOS_PROV = "pos_precios_prov";
let preciosProv = (() => {
  try { return JSON.parse(localStorage.getItem(CLAVE_PRECIOS_PROV)) || []; } catch { return []; }
})();
let preciosProvDisponible = true;
let consultaPendiente = null; // consulta que se está cargando como producto nuevo

function guardarPreciosProvLocal() {
  localStorage.setItem(CLAVE_PRECIOS_PROV, JSON.stringify(preciosProv));
}
function limpiarPreciosProv() {
  preciosProv = [];
  localStorage.removeItem(CLAVE_PRECIOS_PROV);
}

const DIA_CMP_MS = 86400000;
const normalizarNombreCmp = (s) => sinTildes(String(s || "")).trim().replace(/\s+/g, " ");
const esConsulta = (r) => !r.producto_id;
const redondearCmp = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function textoHace(iso) {
  if (!iso) return "";
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / DIA_CMP_MS);
  if (dias <= 0) return "hoy";
  if (dias === 1) return "ayer";
  if (dias < 30) return `hace ${dias} días`;
  const meses = Math.floor(dias / 30);
  if (meses < 12) return meses === 1 ? "hace 1 mes" : `hace ${meses} meses`;
  return "hace más de un año";
}
const esViejo = (iso) => iso && Date.now() - new Date(iso).getTime() > 90 * DIA_CMP_MS;

function preciosDeProducto(productoId) {
  return preciosProv.filter((r) => r.producto_id === productoId).sort((a, b) => a.costo - b.costo);
}
function preciosDeConsulta(nombre) {
  const n = normalizarNombreCmp(nombre);
  return preciosProv.filter((r) => esConsulta(r) && normalizarNombreCmp(r.nombre) === n).sort((a, b) => a.costo - b.costo);
}

// Productos donde algún proveedor ofreció menos que el costo actual
function oportunidadesMasBarato() {
  const res = [];
  productosCache.forEach((p) => {
    const costo = Number(p.costo);
    if (!(costo > 0)) return;
    const mejor = preciosDeProducto(p.id)[0];
    if (!mejor) return;
    const ahorro = costo - Number(mejor.costo);
    if (ahorro < 0.005) return;
    res.push({ p, mejor, ahorro, pct: (ahorro / costo) * 100 });
  });
  return res.sort((a, b) => b.pct - a.pct);
}

// Consultas agrupadas por nombre (la más barata primero)
function consultasAgrupadas() {
  const grupos = new Map();
  preciosProv.filter(esConsulta).forEach((r) => {
    const k = normalizarNombreCmp(r.nombre);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  });
  return [...grupos.values()]
    .map((filas) => filas.sort((a, b) => a.costo - b.costo))
    .sort((a, b) => a[0].nombre.localeCompare(b[0].nombre, "es"));
}

// ---------- Nube ----------
async function sincronizarPreciosProv() {
  if (!sesion || !navigator.onLine || !permisos.costos) return;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/precios_proveedor?select=*&order=actualizado_en.desc&limit=20000`, { headers: headersSupabase() });
  if (r.status === 404) { preciosProvDisponible = false; return; }
  if (!r.ok) return;
  preciosProvDisponible = true;
  const lista = (await r.json()).map((f) => ({ ...f, costo: Number(f.costo) }));
  if (JSON.stringify(lista) === JSON.stringify(preciosProv)) return;
  preciosProv = lista;
  guardarPreciosProvLocal();
  refrescarVistasComparador();
}

async function nubePreciosProv(ruta, metodo, cuerpo, { silencioso = false, prefer = "return=representation" } = {}) {
  if (!navigator.onLine) {
    if (!silencioso) avisar("Para anotar precios de proveedores hace falta internet.");
    return null;
  }
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}`, {
    method: metodo,
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: prefer }),
    body: cuerpo ? JSON.stringify(cuerpo) : undefined
  });
  if (!resp.ok) {
    if (resp.status === 404) preciosProvDisponible = false;
    if (!silencioso) avisar(resp.status === 404 ? "Falta correr el script 31_precios_proveedores.sql en Supabase." : "No se pudo guardar. Probá de nuevo.");
    return null;
  }
  const t = await resp.text();
  return t ? JSON.parse(t) : [];
}

function ponerEnCache(filas) {
  (filas || []).forEach((f) => {
    f = { ...f, costo: Number(f.costo) };
    preciosProv = preciosProv.filter((r) => r.id !== f.id &&
      !(f.producto_id && r.producto_id === f.producto_id && r.proveedor_id === f.proveedor_id));
    preciosProv.unshift(f);
  });
  guardarPreciosProvLocal();
  refrescarVistasComparador();
}

// Anota un precio. dato: { producto_id } o { nombre } (consulta)
async function anotarPrecioProveedor(dato, opciones = {}) {
  const cuerpo = {
    proveedor_id: dato.proveedor_id,
    costo: redondearCmp(dato.costo, 4),
    precio_bulto: dato.precio_bulto || null,
    unidades_bulto: dato.unidades_bulto || null,
    nota: dato.nota || "",
    actualizado_en: new Date().toISOString()
  };
  let filas;
  if (dato.producto_id) {
    filas = await nubePreciosProv("precios_proveedor?on_conflict=producto_id,proveedor_id", "POST",
      { ...cuerpo, producto_id: dato.producto_id }, { ...opciones, prefer: "resolution=merge-duplicates,return=representation" });
  } else {
    const previa = preciosDeConsulta(dato.nombre).find((r) => r.proveedor_id === dato.proveedor_id);
    filas = previa
      ? await nubePreciosProv(`precios_proveedor?id=eq.${previa.id}`, "PATCH", { ...cuerpo, nombre: dato.nombre }, opciones)
      : await nubePreciosProv("precios_proveedor", "POST", { ...cuerpo, nombre: dato.nombre }, opciones);
  }
  if (!filas) return false;
  ponerEnCache(filas);
  return true;
}

async function borrarPrecioProveedor(fila) {
  const nombre = fila.producto_id ? (productosCache.find((p) => p.id === fila.producto_id)?.nombre || "este producto") : fila.nombre;
  const ok = await dialogo({
    icono: "🗑️", titulo: "¿Borrar este precio?",
    texto: `${nombreProveedor(fila.proveedor_id)}: ${nombre} a ${pesos(fila.costo)}.`,
    textoSi: "Borrar", peligro: true
  });
  if (!ok) return;
  if (!(await nubePreciosProv(`precios_proveedor?id=eq.${fila.id}`, "DELETE", null, { prefer: "return=minimal" }))) return;
  preciosProv = preciosProv.filter((r) => r.id !== fila.id);
  guardarPreciosProvLocal();
  refrescarVistasComparador();
}

// ---------- Lista de precios (ficha, comparador) ----------
// filas: precios anotados. prod: el producto (para marcar tu costo actual)
function htmlListaPrecios(filas, prod) {
  const lista = filas.map((r) => ({ ...r }));
  // Tu proveedor actual con tu costo, aunque no esté anotado
  if (prod && Number(prod.costo) > 0 && prod.proveedor_id && !lista.some((r) => r.proveedor_id === prod.proveedor_id)) {
    lista.push({ proveedor_id: prod.proveedor_id, costo: Number(prod.costo), virtual: true });
  }
  if (!lista.length) return `<p class="ayuda-panel">Todavía no anotaste precios de proveedores para este producto.</p>`;
  lista.sort((a, b) => a.costo - b.costo);
  const por = prod?.venta_por_peso ? "kg" : "u.";
  return `<div class="cmp-tabla">${lista.map((r, i) => {
    const tags = [];
    if (i === 0 && lista.length > 1 && lista[1].costo - r.costo >= 0.005) tags.push(`<span class="cmp-tag barato">el más barato</span>`);
    if (prod && r.proveedor_id === prod.proveedor_id) tags.push(`<span class="cmp-tag actual">tu proveedor</span>`);
    const bulto = r.precio_bulto && r.unidades_bulto ? `${pesos(r.precio_bulto)} el bulto de ${r.unidades_bulto}` : "";
    const sub = [bulto, r.nota].filter(Boolean).map(esc).join(" · ");
    return `<div class="cmp-fila">
      <div class="cmp-fila-nombre">${esc(nombreProveedor(r.proveedor_id) || "Proveedor borrado")} ${tags.join(" ")}
        ${sub ? `<div class="item-sub">${sub}</div>` : ""}</div>
      <div class="cmp-fila-precio"><strong>${pesos(r.costo)}</strong><span class="item-sub">/${por}</span></div>
      <div class="cmp-fila-cuando ${esViejo(r.actualizado_en) ? "viejo" : ""}">${r.virtual ? "tu costo" : esc(textoHace(r.actualizado_en))}</div>
      ${r.virtual ? `<span></span>` : `<button type="button" class="cmp-borrar" data-borrar="${esc(r.id)}" title="Borrar este precio" aria-label="Borrar este precio">✕</button>`}
    </div>`;
  }).join("")}</div>`;
}

function conectarBorrar(cont) {
  cont.querySelectorAll("[data-borrar]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const fila = preciosProv.find((r) => r.id === b.dataset.borrar);
    if (fila) borrarPrecioProveedor(fila);
  }));
}

// En la ficha del producto, dentro de "Ver costo y ganancia"
function dibujarPreciosProvFicha(prod) {
  const detalle = document.getElementById("ficha-costos-detalle");
  if (!detalle || !permisos.costos) return;
  let cont = document.getElementById("ficha-precios-prov");
  if (!cont) {
    cont = document.createElement("div");
    cont.id = "ficha-precios-prov";
    cont.className = "ficha-precios-prov";
    detalle.appendChild(cont);
  }
  cont.innerHTML = `<h4>Precios de proveedores</h4>${htmlListaPrecios(preciosDeProducto(prod.id), prod)}
    <button type="button" class="btn-secundario cmp-btn-ficha">⚖️ Comparar un precio</button>`;
  conectarBorrar(cont);
  cont.querySelector(".cmp-btn-ficha").addEventListener("click", () => abrirComparador({ producto: prod }));
}

// En la ficha del proveedor: todo lo que te cotizó
function dibujarPreciosEnProveedor(provId) {
  const productos = document.getElementById("detalle-prov-productos");
  if (!productos) return;
  let cont = document.getElementById("detalle-prov-precios");
  if (!cont) {
    cont = document.createElement("div");
    cont.id = "detalle-prov-precios";
    productos.after(cont);
  }
  if (!permisos.costos) { cont.innerHTML = ""; return; }
  const filas = preciosProv.filter((r) => r.proveedor_id === provId)
    .map((r) => ({ r, prod: r.producto_id ? productosCache.find((p) => p.id === r.producto_id) : null }))
    .filter((x) => esConsulta(x.r) || x.prod)
    .sort((a, b) => (a.prod?.nombre || a.r.nombre).localeCompare(b.prod?.nombre || b.r.nombre, "es"));
  cont.innerHTML = `<h3 class="subtitulo">Precios que te pasó (${filas.length})</h3>
    ${filas.length ? "" : `<p class="ayuda-panel">Cuando anotes precios de este proveedor en el comparador, aparecen acá. También los productos que le consultaste y no vendés.</p>`}
    <div class="cmp-tabla">${filas.map(({ r, prod }) => {
      let detalle = "";
      if (prod && Number(prod.costo) > 0) {
        const dif = redondearCmp(r.costo - Number(prod.costo));
        detalle = dif === 0 ? "igual a tu costo" : dif < 0 ? `<span class="cmp-verde">${pesos(-dif)} menos que tu costo</span>` : `tu costo ${pesos(prod.costo)}`;
      }
      const sub = [prod ? detalle : `<span class="cmp-tag consulta">no lo vendés</span>`, r.nota ? esc(r.nota) : ""].filter(Boolean).join(" · ");
      return `<div class="cmp-fila ${prod ? "cmp-tocable" : ""}" ${prod ? `data-prod="${esc(prod.id)}"` : ""}>
        <div class="cmp-fila-nombre">${esc(prod ? prod.nombre : r.nombre)}<div class="item-sub">${sub}</div>
          ${!prod && permisos.crear ? `<button type="button" class="btn-secundario cmp-cargar" data-cargar="${esc(r.id)}">➕ Cargarlo como producto</button>` : ""}</div>
        <div class="cmp-fila-precio"><strong>${pesos(r.costo)}</strong></div>
        <div class="cmp-fila-cuando ${esViejo(r.actualizado_en) ? "viejo" : ""}">${esc(textoHace(r.actualizado_en))}</div>
        <button type="button" class="cmp-borrar" data-borrar="${esc(r.id)}" title="Borrar este precio" aria-label="Borrar este precio">✕</button>
      </div>`;
    }).join("")}</div>
    <button type="button" class="btn-secundario cmp-btn-prov">⚖️ Anotar un precio de este proveedor</button>`;
  conectarBorrar(cont);
  cont.querySelectorAll("[data-prod]").forEach((f) => f.addEventListener("click", () => {
    const p = productosCache.find((x) => x.id === f.dataset.prod);
    if (p) { abrirFicha(p); abrirPlegadoCostos(); }
  }));
  cont.querySelectorAll("[data-cargar]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const fila = preciosProv.find((r) => r.id === b.dataset.cargar);
    if (fila) cargarConsultaComoProducto(fila);
  }));
  cont.querySelector(".cmp-btn-prov").addEventListener("click", () => abrirComparador({ proveedorId: provId }));
}

function abrirPlegadoCostos() {
  const bloque = document.querySelector(".ficha-costos");
  if (bloque && !bloque.classList.contains("oculto")) bloque.open = true;
}

// ---------- Comparador ----------
let cmp = null; // estado del comparador abierto

function abrirComparador({ producto = null, proveedorId = "", consulta = "" } = {}) {
  if (!permisos.costos) return;
  document.getElementById("modal-comparador")?.remove();
  const modal = document.createElement("div");
  modal.className = "modal modal-encima";
  modal.id = "modal-comparador";
  modal.innerHTML = `<div class="modal-contenido">
    <div class="modal-header"><h2>⚖️ Comparar precio</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div class="campo">
      <label for="cmp-buscar">Producto</label>
      <div id="cmp-elegido" class="cmp-elegido oculto"><strong></strong><button type="button" class="btn-secundario" id="cmp-cambiar">Cambiar</button></div>
      <div id="cmp-buscar-box">
        <input type="text" id="cmp-buscar" placeholder="Buscá por nombre o escaneá el código" autocomplete="off">
        <div id="cmp-sugerencias" class="cmp-sugerencias"></div>
      </div>
    </div>
    <p id="cmp-actual" class="cmp-actual"></p>
    <div class="fila-doble">
      <div class="campo"><label for="cmp-precio">Precio que te ofrecen ($)</label>
        <input type="number" id="cmp-precio" step="0.01" min="0" inputmode="decimal" placeholder="0"></div>
      <div class="campo"><label for="cmp-por">Ese precio es</label>
        <select id="cmp-por"><option value="unidad">Por unidad</option><option value="bulto">Por bulto / caja</option></select></div>
    </div>
    <div class="campo oculto" id="cmp-campo-cant"><label for="cmp-cant" id="cmp-label-cant">¿Cuántas unidades trae el bulto?</label>
      <input type="number" id="cmp-cant" step="any" min="0" inputmode="decimal" placeholder="Ej: 10"></div>
    <div class="campo"><label for="cmp-prov">Proveedor que te lo ofrece</label><select id="cmp-prov"></select></div>
    <div class="campo"><label for="cmp-nota">Nota <small>opcional</small></label>
      <input type="text" id="cmp-nota" maxlength="120" placeholder="Ej: mínimo 5 cajas, paga a 15 días"></div>
    <div id="cmp-resultado" class="cmp-resultado oculto" aria-live="polite"></div>
    <button type="button" id="cmp-guardar" class="btn-primario btn-grande">Guardar este precio</button>
    <p class="ayuda-panel cmp-ayuda">Guardarlo no cambia tu costo: eso lo decidís vos editando el producto.</p>
    <div id="cmp-lista"></div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector("[data-cerrar]").addEventListener("click", cerrarComparador);
  cmp = { modal, producto: null, consulta: "" };

  const $ = (id) => modal.querySelector("#" + id);
  $("cmp-buscar").addEventListener("input", dibujarSugerencias);
  $("cmp-buscar").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const txt = $("cmp-buscar").value.trim();
    const porCodigo = productosCache.find((p) => p.codigo && p.codigo === txt);
    if (porCodigo) return elegirProducto(porCodigo);
    const primera = $("cmp-sugerencias").querySelector("button");
    if (primera) primera.click();
  });
  $("cmp-cambiar").addEventListener("click", () => elegirProducto(null));
  ["cmp-precio", "cmp-cant"].forEach((id) => $(id).addEventListener("input", calcularComparacion));
  $("cmp-por").addEventListener("change", () => { actualizarCampoBulto(); calcularComparacion(); });
  $("cmp-prov").addEventListener("change", elegirProveedorCmp);
  $("cmp-guardar").addEventListener("click", guardarDesdeComparador);

  llenarProveedoresCmp(proveedorId);
  if (producto) elegirProducto(producto);
  else if (consulta) elegirConsulta(consulta);
  else elegirProducto(null);
}

function cerrarComparador() {
  cmp?.modal.remove();
  cmp = null;
}

function llenarProveedoresCmp(valor) {
  const sel = cmp.modal.querySelector("#cmp-prov");
  sel.innerHTML = `<option value="">— Elegí el proveedor —</option>` +
    proveedoresCache.map((p) => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join("") +
    (permisos.crear || permisos.pedidos ? `<option value="__nuevo__">➕ Nuevo proveedor (un vendedor nuevo)…</option>` : "");
  sel.value = proveedoresCache.some((p) => p.id === valor) ? valor : "";
  sel.dataset.anterior = sel.value;
}

async function elegirProveedorCmp() {
  const sel = cmp.modal.querySelector("#cmp-prov");
  if (sel.value !== "__nuevo__") { sel.dataset.anterior = sel.value; calcularComparacion(); return; }
  sel.value = sel.dataset.anterior || "";
  const creado = await abrirFormularioProveedor(null);
  if (!cmp) return;
  llenarProveedoresCmp(creado && creado.id ? creado.id : sel.dataset.anterior);
  calcularComparacion();
}

function dibujarSugerencias() {
  const caja = cmp.modal.querySelector("#cmp-sugerencias");
  const txt = cmp.modal.querySelector("#cmp-buscar").value.trim();
  if (!txt) { caja.innerHTML = ""; return; }
  const t = normalizarNombreCmp(txt);
  const prods = productosCache
    .filter((p) => sinTildes(p.nombre).includes(t) || (p.codigo && p.codigo.startsWith(txt)))
    .sort((a, b) => sinTildes(a.nombre).indexOf(t) - sinTildes(b.nombre).indexOf(t) || a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, 6);
  const consultas = consultasAgrupadas().filter((g) => normalizarNombreCmp(g[0].nombre).includes(t)).slice(0, 3);
  const exacta = consultas.some((g) => normalizarNombreCmp(g[0].nombre) === t);
  caja.innerHTML =
    prods.map((p) => `<button type="button" data-p="${esc(p.id)}">${esc(p.nombre)}${p.costo > 0 ? `<span class="item-sub">hoy ${pesos(p.costo)}</span>` : ""}</button>`).join("") +
    consultas.map((g) => `<button type="button" data-c="${esc(g[0].nombre)}">📝 ${esc(g[0].nombre)}<span class="item-sub">consulta · ${g.length} precio${g.length > 1 ? "s" : ""}</span></button>`).join("") +
    (exacta ? "" : `<button type="button" class="cmp-nueva-consulta" data-c="${esc(txt)}">📝 «${esc(txt)}» no lo vendo: anotarlo como consulta</button>`);
  caja.querySelectorAll("[data-p]").forEach((b) => b.addEventListener("click", () => elegirProducto(productosCache.find((p) => p.id === b.dataset.p))));
  caja.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => elegirConsulta(b.dataset.c)));
}

function mostrarElegido(texto) {
  const m = cmp.modal;
  m.querySelector("#cmp-elegido").classList.toggle("oculto", !texto);
  m.querySelector("#cmp-buscar-box").classList.toggle("oculto", !!texto);
  m.querySelector("#cmp-elegido strong").textContent = texto || "";
  if (!texto) {
    m.querySelector("#cmp-buscar").value = "";
    m.querySelector("#cmp-sugerencias").innerHTML = "";
    setTimeout(() => m.querySelector("#cmp-buscar")?.focus(), 50);
  } else {
    setTimeout(() => m.querySelector("#cmp-precio")?.focus(), 50);
  }
}

function elegirProducto(prod) {
  cmp.producto = prod || null;
  cmp.consulta = "";
  mostrarElegido(prod ? prod.nombre : "");
  const m = cmp.modal;
  const cant = m.querySelector("#cmp-cant");
  if (prod && !cant.value && prod.unidades_compra) cant.value = prod.unidades_compra;
  actualizarCampoBulto();
  dibujarListaCmp();
  calcularComparacion();
}

function elegirConsulta(nombre) {
  const previa = preciosDeConsulta(nombre)[0];
  cmp.producto = null;
  cmp.consulta = previa ? previa.nombre : nombre.trim();
  mostrarElegido("📝 " + cmp.consulta + " (no lo vendés)");
  actualizarCampoBulto();
  dibujarListaCmp();
  calcularComparacion();
}

function actualizarCampoBulto() {
  const m = cmp.modal;
  const porPeso = !!cmp.producto?.venta_por_peso;
  m.querySelector("#cmp-por option[value=unidad]").textContent = porPeso ? "Por kg" : "Por unidad";
  m.querySelector("#cmp-label-cant").textContent = porPeso ? "¿Cuántos kg trae el bulto?" : "¿Cuántas unidades trae el bulto?";
  m.querySelector("#cmp-campo-cant").classList.toggle("oculto", m.querySelector("#cmp-por").value !== "bulto");
}

// Precio por unidad (o kg) de lo que se escribió
function leerOfertaCmp() {
  const m = cmp.modal;
  const precio = parseFloat(m.querySelector("#cmp-precio").value) || 0;
  const bulto = m.querySelector("#cmp-por").value === "bulto";
  const cant = parseFloat(m.querySelector("#cmp-cant").value) || 0;
  if (!(precio > 0)) return null;
  if (bulto && !(cant > 0)) return { falta: "cant" };
  return {
    unidad: bulto ? precio / cant : precio,
    precio_bulto: bulto ? precio : null,
    unidades_bulto: bulto ? cant : null
  };
}

function filasElegidas() {
  if (cmp.producto) return preciosDeProducto(cmp.producto.id);
  if (cmp.consulta) return preciosDeConsulta(cmp.consulta);
  return [];
}

function calcularComparacion() {
  if (!cmp) return;
  const m = cmp.modal;
  const res = m.querySelector("#cmp-resultado");
  const actual = m.querySelector("#cmp-actual");
  const prod = cmp.producto;
  const provSel = m.querySelector("#cmp-prov").value;
  const u = prod?.venta_por_peso ? "kg" : "unidad";
  const costoHoy = prod && Number(prod.costo) > 0 ? Number(prod.costo) : 0;

  actual.innerHTML = prod
    ? (costoHoy ? `Hoy lo pagás <strong>${pesos(costoHoy)}</strong>${prod.proveedor_id ? ` a ${esc(nombreProveedor(prod.proveedor_id))}` : ""} y lo vendés a <strong>${pesos(prod.precio_venta)}</strong>.`
      : `Este producto todavía no tiene costo cargado. Lo vendés a <strong>${pesos(prod.precio_venta)}</strong>.`)
    : cmp.consulta ? "Es un producto que no vendés: queda anotado como consulta en la ficha del proveedor." : "";

  const oferta = leerOfertaCmp();
  const elegido = prod || cmp.consulta;
  m.querySelector("#cmp-guardar").disabled = !(elegido && oferta?.unidad > 0 && provSel && provSel !== "__nuevo__");
  if (!elegido || !oferta) { res.classList.add("oculto"); return; }
  res.classList.remove("oculto");
  if (oferta.falta) {
    res.className = "cmp-resultado neutro";
    res.innerHTML = `Poné cuántas trae el bulto para calcular la ${u}.`;
    return;
  }
  const x = oferta.unidad;
  // Mejor precio anotado de otro proveedor
  const otros = filasElegidas().filter((r) => r.proveedor_id !== provSel);
  const mejorOtro = otros[0] || null;
  let base = costoHoy, baseTexto = "";
  if (costoHoy) baseTexto = `Hoy pagás ${pesos(costoHoy)}${prod.proveedor_id ? ` a ${esc(nombreProveedor(prod.proveedor_id))}` : ""}.`;
  else if (mejorOtro) { base = Number(mejorOtro.costo); baseTexto = `Lo más barato anotado: ${pesos(base)} en ${esc(nombreProveedor(mejorOtro.proveedor_id))} (${textoHace(mejorOtro.actualizado_en)}).`; }

  const venta = prod ? Number(prod.precio_venta) : 0;
  const lineaUnidad = oferta.precio_bulto ? `Sale ${pesos(x)} la ${u} (${pesos(oferta.precio_bulto)} ÷ ${oferta.unidades_bulto}).` : "";
  if (!base) {
    res.className = "cmp-resultado neutro";
    res.innerHTML = `<div class="cmp-titulo">${pesos(x)} la ${u}</div>
      <div>${lineaUnidad} Todavía no hay con qué compararlo. Guardalo y queda anotado para la próxima.</div>`;
    return;
  }
  const dif = redondearCmp(base - x, 2);
  const pct = Math.round((Math.abs(base - x) / base) * 100);
  let extra = "";
  if (venta > 0 && costoHoy) extra = ` Con tu precio de venta ganarías ${pesos(venta - x)} por ${u} en vez de ${pesos(venta - costoHoy)}.`;
  // Ojo: otro proveedor anotado lo da todavía más barato
  let ojo = "";
  if (mejorOtro && Number(mejorOtro.costo) < x - 0.005 && Number(mejorOtro.costo) < base - 0.005) {
    ojo = `<div class="cmp-ojo">Ojo: ${esc(nombreProveedor(mejorOtro.proveedor_id))} te lo daba a ${pesos(mejorOtro.costo)} (${textoHace(mejorOtro.actualizado_en)}).</div>`;
  }
  if (dif > 0) {
    res.className = "cmp-resultado barato";
    res.innerHTML = `<div class="cmp-titulo">✅ Más barato: ahorrás ${pesos(dif)} por ${u} (${pct}%)</div><div>${lineaUnidad} ${baseTexto}${extra}</div>${ojo}`;
  } else if (dif < 0) {
    res.className = "cmp-resultado caro";
    res.innerHTML = `<div class="cmp-titulo">❌ Más caro: ${pesos(-dif)} más por ${u} (${pct}%)</div><div>${lineaUnidad} ${baseTexto}</div>${ojo}`;
  } else {
    res.className = "cmp-resultado neutro";
    res.innerHTML = `<div class="cmp-titulo">🟰 Mismo precio</div><div>${lineaUnidad} ${baseTexto}</div>${ojo}`;
  }
}

function dibujarListaCmp() {
  if (!cmp) return;
  const cont = cmp.modal.querySelector("#cmp-lista");
  if (!cmp.producto && !cmp.consulta) { cont.innerHTML = ""; return; }
  cont.innerHTML = `<h4>Precios anotados</h4>${htmlListaPrecios(filasElegidas(), cmp.producto)}`;
  conectarBorrar(cont);
}

async function guardarDesdeComparador() {
  const m = cmp.modal;
  const oferta = leerOfertaCmp();
  const proveedor_id = m.querySelector("#cmp-prov").value;
  if (!oferta?.unidad || !proveedor_id || proveedor_id === "__nuevo__") return;
  const btn = m.querySelector("#cmp-guardar");
  btn.disabled = true;
  const ok = await anotarPrecioProveedor({
    producto_id: cmp.producto?.id || null,
    nombre: cmp.producto ? "" : cmp.consulta,
    proveedor_id,
    costo: oferta.unidad,
    precio_bulto: oferta.precio_bulto,
    unidades_bulto: oferta.unidades_bulto,
    nota: m.querySelector("#cmp-nota").value.trim()
  });
  if (!cmp) return;
  btn.disabled = false;
  if (!ok) return;
  avisar(`Precio de ${nombreProveedor(proveedor_id)} anotado ✔`);
  m.querySelector("#cmp-precio").value = "";
  m.querySelector("#cmp-nota").value = "";
  calcularComparacion();
}

// ---------- Resumen: podés comprar más barato ----------
function abrirResumenBarato() {
  if (!permisos.costos) return;
  document.getElementById("modal-mas-barato")?.remove();
  const modal = document.createElement("div");
  modal.className = "modal modal-encima";
  modal.id = "modal-mas-barato";
  modal.innerHTML = `<div class="modal-contenido modal-ancho">
    <div class="modal-header"><h2>💰 Podés comprar más barato</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div id="barato-cuerpo"></div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector("[data-cerrar]").addEventListener("click", () => modal.remove());
  dibujarResumenBarato();
  sincronizarPreciosProv().catch(() => {});
}

function dibujarResumenBarato() {
  const cuerpo = document.getElementById("barato-cuerpo");
  if (!cuerpo) return;
  if (!preciosProvDisponible) {
    cuerpo.innerHTML = `<p class="ayuda-panel">Para usar esta parte, corré el script <strong>31_precios_proveedores.sql</strong> en Supabase.</p>`;
    return;
  }
  const lista = oportunidadesMasBarato();
  const consultas = consultasAgrupadas();
  cuerpo.innerHTML = `
    <p class="ayuda-panel">Productos donde algún proveedor te ofreció menos de lo que pagás hoy. Los que más ahorran, arriba. Tocá uno para ver su ficha; si decidís cambiar, editás el costo del producto.</p>
    ${lista.length ? `<div class="cmp-tabla">${lista.map(({ p, mejor, ahorro, pct }) => `
      <div class="cmp-fila cmp-tocable" data-prod="${esc(p.id)}">
        <div class="cmp-fila-nombre"><strong>${esc(p.nombre)}</strong>
          <div class="item-sub">Hoy ${pesos(p.costo)}${p.proveedor_id ? ` (${esc(nombreProveedor(p.proveedor_id))})` : ""} → <strong>${pesos(mejor.costo)}</strong> en ${esc(nombreProveedor(mejor.proveedor_id))}
          · <span class="${esViejo(mejor.actualizado_en) ? "cmp-viejo" : ""}">${esc(textoHace(mejor.actualizado_en))}</span></div></div>
        <div class="cmp-ahorro">−${pesos(ahorro)}<span>${Math.round(pct)}% menos</span></div>
      </div>`).join("")}</div>`
    : `<p class="cmp-vacio">Por ahora no hay ninguno. Cuando anotes precios de proveedores con ⚖️ Comparar precio, acá vas a ver dónde podés ahorrar.</p>`}
    <h3 class="subtitulo">📝 Novedades que consultaste (${consultas.length})</h3>
    ${consultas.length ? `<div class="cmp-tabla">${consultas.map((g) => `
      <div class="cmp-fila">
        <div class="cmp-fila-nombre"><strong>${esc(g[0].nombre)}</strong>
          <div class="item-sub">${g.map((r) => `${esc(nombreProveedor(r.proveedor_id))} ${pesos(r.costo)} (${esc(textoHace(r.actualizado_en))})`).join(" · ")}</div>
          ${permisos.crear ? `<button type="button" class="btn-secundario cmp-cargar" data-cargar="${esc(g[0].id)}">➕ Cargarlo como producto</button>` : ""}</div>
        <div class="cmp-fila-precio"><strong>${pesos(g[0].costo)}</strong></div>
      </div>`).join("")}</div>`
    : `<p class="ayuda-panel">Cuando un vendedor te cotice algo que no vendés, anotalo en ⚖️ Comparar precio como consulta y aparece acá.</p>`}`;
  cuerpo.querySelectorAll("[data-prod]").forEach((f) => f.addEventListener("click", () => {
    const p = productosCache.find((x) => x.id === f.dataset.prod);
    if (!p) return;
    document.getElementById("modal-mas-barato")?.remove();
    abrirFicha(p);
    abrirPlegadoCostos();
  }));
  cuerpo.querySelectorAll("[data-cargar]").forEach((b) => b.addEventListener("click", () => {
    const fila = preciosProv.find((r) => r.id === b.dataset.cargar);
    if (fila) cargarConsultaComoProducto(fila);
  }));
}

// ---------- Consulta → producto nuevo ----------
function cargarConsultaComoProducto(fila) {
  if (!permisos.crear) return;
  document.getElementById("modal-mas-barato")?.remove();
  document.getElementById("modal-proveedor-detalle")?.classList.add("oculto");
  cerrarComparador();
  abrirFormularioNuevo();
  if (document.getElementById("modal-producto")?.classList.contains("oculto")) return;
  document.getElementById("nombre").value = fila.nombre;
  llenarSelectorProveedores(fila.proveedor_id);
  if (fila.precio_bulto && fila.unidades_bulto) {
    inputCostoPaquete.value = fila.precio_bulto;
    inputUnidadesCompra.value = fila.unidades_bulto;
    calcularDesdePaquete();
  } else {
    document.getElementById("costo").value = redondearCmp(Number(fila.costo));
    calcularDesdeCostoOMargen();
  }
  consultaPendiente = normalizarNombreCmp(fila.nombre);
  avisar("Completá el código y el precio de venta, y guardalo.");
}

// ---------- Ganchos del formulario de producto ----------
// Se llama al abrir el formulario (nuevo o editar)
function alAbrirFormularioProducto() {
  consultaPendiente = null;
  actualizarAvisoProveedor();
}

// Aviso al cargar la boleta: otro proveedor te lo daba más barato
function actualizarAvisoProveedor() {
  const el = document.getElementById("aviso-proveedor");
  if (!el) return;
  const id = document.getElementById("producto-id").value;
  const costo = parseFloat(document.getElementById("costo").value) || 0;
  const prov = document.getElementById("proveedor_id").value;
  const mejor = permisos.costos && id && costo > 0
    ? preciosDeProducto(id).find((r) => r.proveedor_id !== prov && r.costo < costo - 0.005)
    : null;
  el.classList.toggle("oculto", !mejor);
  if (!mejor) { el.innerHTML = ""; return; }
  const u = ventaPorPesoForm ? "kg" : "unidad";
  el.innerHTML = `💡 <strong>${esc(nombreProveedor(mejor.proveedor_id))}</strong> te lo ofreció a <strong>${pesos(mejor.costo)}</strong>
    (${esc(textoHace(mejor.actualizado_en))}): ${pesos(costo - mejor.costo)} menos por ${u}.${mejor.nota ? ` <span class="item-sub">${esc(mejor.nota)}</span>` : ""}`;
}

// Al guardar un producto: anotar el costo de la boleta para su proveedor
async function anotarPrecioDeBoleta(producto, anterior) {
  if (!permisos.costos || !preciosProvDisponible || !navigator.onLine) return;
  try {
    // Una consulta que se cargó como producto: sus precios pasan al producto
    if (consultaPendiente && !anterior) {
      const filas = preciosDeConsulta(consultaPendiente);
      consultaPendiente = null;
      for (const r of filas) {
        const hecho = await nubePreciosProv(`precios_proveedor?id=eq.${r.id}`, "PATCH",
          { producto_id: producto.id, nombre: "" }, { silencioso: true });
        if (hecho) ponerEnCache(hecho);
      }
    }
    const costo = Number(producto.costo);
    if (!(costo > 0) || !producto.proveedor_id) return;
    const cambio = !anterior || Number(anterior.costo) !== costo || anterior.proveedor_id !== producto.proveedor_id;
    if (!cambio) return;
    const previo = preciosProv.find((r) => r.producto_id === producto.id && r.proveedor_id === producto.proveedor_id);
    if (previo && Math.abs(previo.costo - costo) < 0.005) return;
    const porBulto = producto.costo_paquete > 0 && producto.unidades_compra > 0;
    await anotarPrecioProveedor({
      producto_id: producto.id,
      proveedor_id: producto.proveedor_id,
      costo,
      precio_bulto: porBulto ? producto.costo_paquete : null,
      unidades_bulto: porBulto ? producto.unidades_compra : null,
      nota: previo?.nota || ""
    }, { silencioso: true });
  } catch { /* no frena el guardado del producto */ }
}

// ---------- Botones en Productos y refresco ----------
function actualizarBotonesComparador() {
  const sec = document.getElementById("herramientas-costos");
  if (!sec) return;
  sec.classList.toggle("oculto", !permisos.costos);
  if (!permisos.costos) return;
  const n = oportunidadesMasBarato().length;
  const btn = document.getElementById("btn-mas-barato");
  btn.textContent = n ? `💰 Más barato (${n})` : "💰 Más barato";
  btn.classList.toggle("hay", n > 0);
}

function refrescarVistasComparador() {
  if (typeof actualizarBotonesComparador === "function") actualizarBotonesComparador();
  dibujarResumenBarato();
  dibujarListaCmp();
  calcularComparacion();
  if (fichaProductoId && !modalFicha.classList.contains("oculto")) {
    const p = productosCache.find((x) => x.id === fichaProductoId);
    if (p) dibujarPreciosProvFicha(p);
  }
  const det = document.getElementById("modal-proveedor-detalle");
  if (det && !det.classList.contains("oculto") && typeof detalleProveedorId !== "undefined" && detalleProveedorId) {
    dibujarPreciosEnProveedor(detalleProveedorId);
  }
  if (!document.getElementById("modal-producto")?.classList.contains("oculto")) actualizarAvisoProveedor();
}

document.getElementById("btn-comparar-precio")?.addEventListener("click", () => abrirComparador());
document.getElementById("btn-mas-barato")?.addEventListener("click", abrirResumenBarato);
document.getElementById("form-producto")?.addEventListener("input", actualizarAvisoProveedor);
document.getElementById("form-producto")?.addEventListener("change", actualizarAvisoProveedor);
