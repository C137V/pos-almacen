// ==========================================
// TICKET DE LA CAJA: escanear productos y cobrarlos juntos
// (sin lector también funciona: cámara, buscar por nombre,
//  botones rápidos o monto libre; y la venta por monto de siempre)
// ==========================================
const CLAVE_TICKET = "pos_ticket";
let ticket = (() => {
  try { return JSON.parse(localStorage.getItem(CLAVE_TICKET)) || []; } catch { return []; }
})();

function guardarTicket() {
  localStorage.setItem(CLAVE_TICKET, JSON.stringify(ticket));
}

function ticketTieneLineas() {
  return ticket.length > 0;
}

// Subtotal de una línea. Con oferta "llevá X por $": cada X juntas van al precio del combo, el resto al precio normal.
function subtotalLinea(l) {
  if (l.combo && !l.por_kilo && !l.paquete && l.cantidad >= l.combo.cantidad) {
    const juntas = Math.floor(l.cantidad / l.combo.cantidad);
    return redondear(juntas * l.combo.precio + (l.cantidad - juntas * l.combo.cantidad) * l.precio);
  }
  return redondear(l.cantidad * l.precio);
}

function totalTicket() {
  return redondear(ticket.reduce((s, l) => s + subtotalLinea(l), 0));
}

// Lo que se guarda en la venta (y con lo que la base baja el stock)
function itemsDelTicket() {
  return ticket.map((l) => ({
    producto_id: l.producto_id || null,
    codigo: l.codigo || "",
    nombre: l.nombre,
    // cantidad = lo que baja del stock (en paquetes: paquetes × lo que trae cada uno)
    cantidad: l.paquete ? Math.round(l.cantidad * l.por_paquete * 1000) / 1000 : l.cantidad,
    precio: l.precio,
    subtotal: subtotalLinea(l),
    por_kilo: !!l.por_kilo,
    ...(l.oferta_id ? { oferta_id: l.oferta_id, ahorro_oferta: Math.max(0, redondear(l.cantidad * (l.combo ? l.precio : l.precio_normal || l.precio) - subtotalLinea(l))) } : {}),
    ...(l.paquete ? { paquetes: l.cantidad, por_paquete: l.por_paquete } : {})
  }));
}

function resumenTicket() {
  const enOrden = [...ticket].reverse(); // en el orden en que se escanearon
  const partes = enOrden.slice(0, 3).map((l) => `${l.nombre}${l.paquete ? " (paq.)" : ""} ${l.por_kilo ? cantidadTexto(l) : "×" + l.cantidad}`);
  const cliente = typeof ticketCliente !== "undefined" && ticketCliente ? `🤝 ${ticketCliente.nombre}: ` : "";
  return cliente + partes.join(", ") + (ticket.length > 3 ? ` y ${ticket.length - 3} más` : "");
}

function unidadesTicket() {
  return ticket.reduce((s, l) => s + (l.por_kilo ? 1 : l.cantidad), 0);
}

function vaciarTicket() {
  ticket = [];
  if (typeof elegirClienteTicket === "function" && ticketCliente) { ticketCliente = null; localStorage.removeItem("pos_ticket_cliente"); }
  guardarTicket();
  renderizarTicket();
}

function cantidadTexto(l) {
  return l.por_kilo
    ? `${l.cantidad.toLocaleString("es-UY", { maximumFractionDigits: 3 })} kg`
    : `${l.cantidad}`;
}

// "0,350" -> 0.35 ; "350" -> 0.35 (si es 50 o más se toma como gramos)
function leerPeso(texto) {
  const n = parseFloat(String(texto || "").replace(",", "."));
  if (!(n > 0)) return null;
  return Math.round((n >= 50 ? n / 1000 : n) * 1000) / 1000;
}

async function pedirPeso(prod, valor = "") {
  const r = await dialogo({
    icono: "⚖️",
    titulo: `¿Cuánto pesa? ${prod.nombre}`,
    texto: `Precio por kg: ${fmt(prod.precio_venta)}. Podés poner kilos (0,350) o gramos (350).`,
    textoSi: "Agregar",
    campo: { etiqueta: "Peso", valor, decimal: true }
  });
  if (r === null || r === false) return null;
  const kg = leerPeso(r);
  if (!kg) { avisar("Ese peso no es válido."); bip("error"); }
  return kg;
}

async function pedirPrecio(nombre) {
  const r = await dialogo({
    icono: "💲",
    titulo: `¿A cuánto se cobra ${nombre}?`,
    texto: "Este producto no tiene precio cargado.",
    textoSi: "Agregar",
    campo: { etiqueta: "Precio ($)", decimal: true }
  });
  if (r === null || r === false) return null;
  const n = parseFloat(String(r).replace(",", "."));
  return n > 0 ? redondear(n) : null;
}

// Agrega un producto (o suma 1 si ya estaba)
function tienePaqueteCerrado(prod) {
  return Number(prod.unidades_paquete) > 0 && Number(prod.precio_paquete) > 0;
}

function textoPaquete(prod) {
  const n = Number(prod.unidades_paquete).toLocaleString("es-UY", { maximumFractionDigits: 3 });
  return prod.venta_por_peso ? `Paquete ${n} kg` : `Paquete x${n}`;
}

// Paquete cerrado: una línea por paquetes (el stock baja lo que trae cada uno)
function agregarPaqueteAlTicket(prod) {
  const precio = redondear(Number(prod.precio_paquete));
  const ya = ticket.find((l) => l.producto_id === prod.id && l.paquete);
  if (ya) {
    ya.cantidad += 1;
    ticket = [ya, ...ticket.filter((l) => l !== ya)];
  } else {
    ticket.unshift({ id: nuevoId(), producto_id: prod.id, codigo: prod.codigo, nombre: prod.nombre, precio, cantidad: 1,
      por_kilo: false, paquete: true, por_paquete: Number(prod.unidades_paquete), texto_paquete: textoPaquete(prod) });
  }
  guardarTicket();
  renderizarTicket(prod.id);
  bip("ok");
}

// desdeEscaner: si es por kilo y se escaneó, es el paquete cerrado (lo suelto no tiene código)
async function agregarProductoAlTicket(prod, desdeEscaner = false) {
  if (!caja.turno) {
    avisar("Primero abrí el turno.");
    return;
  }
  if (tienePaqueteCerrado(prod)) {
    if (desdeEscaner && prod.venta_por_peso) return agregarPaqueteAlTicket(prod);
    const r = await dialogo({
      icono: "📦",
      titulo: prod.nombre,
      texto: "¿Se lleva el paquete cerrado o suelto?",
      textoSi: `${textoPaquete(prod)} · ${fmt(prod.precio_paquete)}`,
      textoTercero: prod.venta_por_peso ? `Suelto · ${fmt(prod.precio_venta)} el kg` : `Suelto · ${fmt(prod.precio_venta)} c/u`,
      textoNo: "Cancelar"
    });
    if (r === true) return agregarPaqueteAlTicket(prod);
    if (r !== "tercero") return;
  }
  const precioNormal = redondear(Number(prod.precio_venta) || 0);
  const origen = typeof precioYOrigen === "function" ? precioYOrigen(prod) : { precio: precioNormal, especial: false, oferta_id: null, combo: null };
  let precio = origen.precio;
  const especial = origen.especial;
  const oferta = { oferta_id: origen.oferta_id || null, combo: prod.venta_por_peso ? null : origen.combo || null };
  if (!(precio > 0)) {
    precio = await pedirPrecio(prod.nombre);
    if (!precio) return;
  }
  if (prod.venta_por_peso) {
    const kg = await pedirPeso({ ...prod, precio_venta: precio });
    if (!kg) return;
    ticket.unshift({ id: nuevoId(), producto_id: prod.id, codigo: prod.codigo, nombre: prod.nombre, precio, cantidad: kg, por_kilo: true, especial, precio_normal: precioNormal, ...oferta });
  } else {
    const ya = ticket.find((l) => l.producto_id === prod.id && !l.por_kilo && !l.paquete && l.precio === precio);
    if (ya) {
      ya.cantidad += 1;
      Object.assign(ya, oferta);
      ticket = [ya, ...ticket.filter((l) => l !== ya)]; // lo último escaneado queda arriba
    } else {
      ticket.unshift({ id: nuevoId(), producto_id: prod.id, codigo: prod.codigo, nombre: prod.nombre, precio, cantidad: 1, por_kilo: false, especial, precio_normal: precioNormal, ...oferta });
    }
  }
  guardarTicket();
  renderizarTicket(prod.id);
  bip("ok");
}

async function agregarMontoLibre(montoInicial = "") {
  if (!caja.turno) { avisar("Primero abrí el turno."); return; }
  const r = await dialogo({
    icono: "✍️",
    titulo: "Monto libre",
    texto: "Para algo sin código o que no está cargado.",
    textoSi: "Agregar",
    campo: { etiqueta: "Monto ($)", valor: montoInicial, decimal: true }
  });
  if (r === null || r === false) return;
  const n = parseFloat(String(r).replace(",", "."));
  if (!(n > 0)) { avisar("Ese monto no es válido."); return; }
  ticket.unshift({ id: nuevoId(), producto_id: null, codigo: "", nombre: "Monto libre", precio: redondear(n), cantidad: 1, por_kilo: false });
  guardarTicket();
  renderizarTicket();
}

// Lo que llega del lector USB, de la cámara o del cuadro de búsqueda
async function agregarCodigoAlTicket(codigo) {
  codigo = String(codigo || "").trim();
  if (!codigo) return;
  const prod = productosCache.find((p) => p.codigo === codigo);
  if (prod) {
    agregarProductoAlTicket(prod, true);
    return;
  }
  bip("error");
  const r = await dialogo({
    icono: "⚠️",
    titulo: "Producto no cargado",
    texto: `El código ${codigo} no está en el sistema.` + (permisos.crear ? " Podés cargarlo ahora o cobrarlo como monto libre." : " Cobralo como monto libre y avisale al dueño."),
    textoSi: "Cobrar como monto libre",
    textoNo: "Cancelar",
    textoTercero: permisos.crear ? "Cargar producto" : ""
  });
  if (r === true) agregarMontoLibre();
  else if (r === "tercero") abrirFormularioNuevo(codigo);
}

function cambiarCantidad(linea, delta) {
  linea.cantidad = Math.round((linea.cantidad + delta) * 1000) / 1000;
  if (linea.cantidad <= 0) ticket = ticket.filter((l) => l !== linea);
  guardarTicket();
  renderizarTicket();
}

async function editarLinea(linea) {
  if (linea.por_kilo) {
    const kg = await pedirPeso({ nombre: linea.nombre, precio_venta: linea.precio }, String(linea.cantidad).replace(".", ","));
    if (!kg) return;
    linea.cantidad = kg;
  } else {
    const r = await dialogo({
      icono: "🔢",
      titulo: linea.nombre,
      textoSi: "Listo",
      textoTercero: "Quitar del ticket",
      campo: { etiqueta: "Cantidad", valor: String(linea.cantidad), numerico: true }
    });
    if (r === "tercero") { ticket = ticket.filter((l) => l !== linea); }
    else if (r) {
      const n = parseInt(r, 10);
      if (n > 0) linea.cantidad = n;
      else ticket = ticket.filter((l) => l !== linea);
    } else return;
  }
  guardarTicket();
  renderizarTicket();
}

// Botones rápidos: SOLO los productos marcados con ⭐ en su ficha.
// (Antes del script 15 no existe la marca: ahí se muestran los que no tienen código de barras.)
function productosRapidos() {
  const marcados = productosCache.filter((p) => p.boton_rapido);
  if (marcados.length || hayColumnasScript15) return [...marcados].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return productosCache
    .filter((p) => p.codigo && !/^\d{6,14}$/.test(p.codigo))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"))
    .slice(0, 12);
}

function renderizarTicket(resaltarId = null) {
  const caja_ = document.getElementById("ticket");
  if (!caja_) return;
  caja_.classList.toggle("oculto", !caja.turno);

  const rap = document.getElementById("ticket-rapidos");
  rap.innerHTML = "";
  productosRapidos().forEach((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rapido";
    b.innerHTML = `${esc(p.nombre)}<small>${fmt(typeof precioParaTicket === "function" ? precioParaTicket(p) : p.precio_venta)}${p.venta_por_peso ? "/kg" : ""}</small>`;
    b.addEventListener("click", () => agregarProductoAlTicket(p));
    rap.appendChild(b);
  });
  const libre = document.createElement("button");
  libre.type = "button";
  libre.className = "rapido libre";
  libre.innerHTML = "+ Monto libre<small>sin producto</small>";
  libre.addEventListener("click", () => agregarMontoLibre());
  rap.appendChild(libre);

  const chip = document.getElementById("btn-ticket-cliente");
  if (chip) {
    const cli = typeof ticketCliente !== "undefined" ? ticketCliente : null;
    chip.classList.toggle("activo", !!cli);
    chip.innerHTML = cli ? `🤝 ${esc(cli.nombre)}${cli.pide_boleta ? " 🧾" : ""} <span aria-hidden="true">✕</span>` : "🤝 Cliente especial";
    chip.title = cli ? "Sacar el cliente (vuelven los precios normales)" : "Cobrar con los precios especiales de un cliente";
    chip.classList.toggle("oculto", !cli && (typeof clientesEspActivos !== "function" || !clientesEspActivos().length));
  }

  const cont = document.getElementById("ticket-lineas");
  cont.innerHTML = "";
  ticket.forEach((l) => {
    const prod = l.producto_id ? productosCache.find((p) => p.id === l.producto_id) : null;
    const fila = document.createElement("div");
    fila.className = "linea-ticket" + (resaltarId && l.producto_id === resaltarId ? " nueva" : "");
    const foto = prod?.foto_url ? `<img src="${esc(prod.foto_url)}" alt="">` : `<span class="sin-foto">${l.producto_id ? "📦" : "✍️"}</span>`;
    const baja = l.paquete ? l.cantidad * l.por_paquete : (l.cantidad || 0);
    const quedan = prod ? ` · quedan ${esc(formatoCantidad(Number(prod.stock) - baja, prod))}` : "";
    fila.innerHTML = `
      ${foto}
      <div class="linea-info">
        <strong>${esc(l.nombre)}</strong>
        <div class="item-sub">${l.paquete ? `📦 ${esc(l.texto_paquete)} · ${fmt(l.precio)} c/u` : `${fmt(l.precio)}${l.por_kilo ? " el kg" : " c/u"}`}${l.especial ? ` <span class="tag-especial">🤝 especial${l.precio_normal && l.precio_normal !== l.precio ? ` · normal ${fmt(l.precio_normal)}` : ""}</span>` : ""}${l.oferta_id ? ` ${etiquetaOfertaLinea(l)}` : ""}${quedan}</div>
      </div>
      <div class="linea-cant">
        ${l.por_kilo
          ? `<button type="button" class="btn-peso" title="Cambiar peso">${esc(cantidadTexto(l))} ✎</button>`
          : `<button type="button" class="menos" aria-label="Uno menos">−</button><button type="button" class="num">${l.cantidad}</button><button type="button" class="mas" aria-label="Uno más">+</button>`}
      </div>
      <div class="linea-subtotal">${l.oferta_id && subtotalLinea(l) < redondear(l.cantidad * (l.combo ? l.precio : l.precio_normal || l.precio)) ? `<s>${fmt(l.cantidad * (l.combo ? l.precio : l.precio_normal))}</s>` : ""}${fmt(subtotalLinea(l))}</div>
      <button type="button" class="btn-quitar-linea" title="Quitar">✕</button>`;
    fila.querySelector(".menos")?.addEventListener("click", () => cambiarCantidad(l, -1));
    fila.querySelector(".mas")?.addEventListener("click", () => cambiarCantidad(l, 1));
    fila.querySelector(".num")?.addEventListener("click", () => editarLinea(l));
    fila.querySelector(".btn-peso")?.addEventListener("click", () => editarLinea(l));
    fila.querySelector(".btn-quitar-linea").addEventListener("click", () => {
      ticket = ticket.filter((x) => x !== l);
      guardarTicket();
      renderizarTicket();
    });
    cont.appendChild(fila);
  });

  const hay = ticket.length > 0;
  document.getElementById("ticket-pie").classList.toggle("oculto", !hay);
  document.getElementById("ticket-vacio").classList.toggle("oculto", hay);
  const unidades = unidadesTicket();
  const elTotal = document.getElementById("ticket-total");
  const nuevoTotal = fmt(totalTicket());
  if (elTotal.textContent !== nuevoTotal && hay) {
    elTotal.classList.remove("salta"); void elTotal.offsetWidth; elTotal.classList.add("salta");
  }
  elTotal.textContent = nuevoTotal;
  document.getElementById("ticket-cuenta").textContent = `${unidades} artículo${unidades === 1 ? "" : "s"}`;
  // Cobro rápido abajo del ticket (sin tocar "Cobrar")
  if (typeof actualizarCobroRapido === "function") actualizarCobroRapido();
}

// ---------- Buscador del ticket (código o nombre) ----------
const inputTicket = document.getElementById("ticket-codigo");
const sugerencias = document.getElementById("ticket-sugerencias");
let sugeridos = [];

function buscarParaTicket(texto) {
  const t = sinTildes(texto.trim());
  if (t.length < 2) return [];
  const palabras = t.split(/\s+/);
  return productosCache
    .filter((p) => {
      const base = sinTildes(p.nombre + " " + p.codigo);
      return palabras.every((w) => base.includes(w));
    })
    .slice(0, 6);
}

function mostrarSugerencias() {
  sugeridos = buscarParaTicket(inputTicket.value);
  sugerencias.classList.toggle("oculto", !sugeridos.length);
  sugerencias.innerHTML = "";
  sugeridos.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<span>${esc(p.nombre)}</span><strong>${fmt(p.precio_venta)}${p.venta_por_peso ? "/kg" : ""}</strong>`;
    b.addEventListener("click", () => elegirSugerido(p));
    sugerencias.appendChild(b);
  });
}

function limpiarBuscadorTicket() {
  inputTicket.value = "";
  sugeridos = [];
  sugerencias.classList.add("oculto");
}

function elegirSugerido(p) {
  limpiarBuscadorTicket();
  agregarProductoAlTicket(p);
}

inputTicket.addEventListener("input", mostrarSugerencias);
inputTicket.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); limpiarBuscadorTicket(); inputTicket.blur(); return; }
  if (e.key !== "Enter") return;
  e.preventDefault();
  const valor = inputTicket.value.trim();
  if (!valor) {
    // Enter con el buscador vacío: cobrar acá abajo (o venta por monto si no hay ticket)
    if (typeof irAlCobroRapido === "function" && irAlCobroRapido()) return;
    inputTicket.blur();
    abrirVenta();
    return;
  }
  const exacto = productosCache.find((p) => p.codigo === valor);
  if (exacto) { limpiarBuscadorTicket(); agregarProductoAlTicket(exacto, true); return; }
  if (sugeridos.length === 1) { elegirSugerido(sugeridos[0]); return; }
  if (/^\d{4,}$/.test(valor)) { limpiarBuscadorTicket(); agregarCodigoAlTicket(valor); return; }
  if (!sugeridos.length) { avisar("No encontré ese producto."); sacudir(inputTicket); }
});

document.getElementById("btn-ticket-camara").addEventListener("click", () => abrirCamara("ticket"));
document.getElementById("btn-cobrar-ticket").addEventListener("click", (e) => { e.currentTarget.blur(); abrirVenta(); });
document.getElementById("btn-vaciar-ticket").addEventListener("click", async () => {
  const ok = await dialogo({ icono: "🗑️", titulo: "¿Vaciar el ticket?", texto: "Se sacan todos los productos. No se cobra nada.", textoSi: "Vaciar", peligro: true });
  if (ok) vaciarTicket();
});

// ---------- Stock en este dispositivo (la nube lo baja sola con el script 12) ----------
function ajustarStockLocal(items, signo) {
  const porId = new Map();
  (items || []).forEach((it) => {
    if (it.producto_id) porId.set(it.producto_id, (porId.get(it.producto_id) || 0) + Number(it.cantidad || 0));
  });
  if (!porId.size || !db) return;
  const tx = db.transaction("productos", "readwrite");
  const store = tx.objectStore("productos");
  porId.forEach((cant, id) => {
    const p = productosCache.find((x) => x.id === id);
    if (!p) return;
    p.stock = Math.round(((Number(p.stock) || 0) - signo * cant) * 1000) / 1000;
    store.put(p);
  });
  tx.oncomplete = () => {
    if (vistaActual === "productos") renderizarLista();
  };
}

renderizarTicket();
