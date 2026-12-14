// ==========================================
// COMPARTIR PRECIOS POR WHATSAPP
// Arma una imagen prolija con los precios elegidos (y el precio de antes,
// si cambió) y la comparte. En el celular y en Windows abre el menú de
// compartir (elegís WhatsApp); si no se puede, la descarga y abre WhatsApp.
// ==========================================
let compartirElegidos = new Set();

const HORAS = 60 * 60 * 1000;
const cambioReciente = (p, horas) => p.precio_cambiado_en && Date.now() - new Date(p.precio_cambiado_en).getTime() < horas * HORAS;
const precioTexto = (n) => "$" + Number(n).toLocaleString("es-UY", { maximumFractionDigits: 2 });

function abrirCompartirPrecios() {
  // Arranca con los que cambiaron de precio en las últimas 24 horas
  compartirElegidos = new Set(productosCache.filter((p) => cambioReciente(p, 24)).map((p) => p.id));
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-compartir";
  modal.innerHTML = `<div class="modal-contenido">
    <div class="modal-header"><h2>📲 Compartir precios</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <p class="ayuda-panel">Marcá los productos. Se arma una imagen con los precios para mandar al grupo.</p>
    <div class="compartir-rapidos">
      <button type="button" class="filtro-btn" data-rapido="24">Cambiados hoy</button>
      <button type="button" class="filtro-btn" data-rapido="168">Últimos 7 días</button>
      <button type="button" class="filtro-btn" data-rapido="0">Ninguno</button>
    </div>
    <input type="search" id="compartir-buscar" placeholder="Buscar para agregar otro producto…" autocomplete="off">
    <div id="compartir-lista" class="compartir-lista"></div>
    <div class="campo"><label for="compartir-titulo">Título de la imagen</label><input type="text" id="compartir-titulo" value="Precios nuevos"></div>
    <div class="botones-form">
      <span id="compartir-cuenta" class="item-sub"></span>
      <button type="button" class="btn-primario btn-grande" id="compartir-ok">Compartir imagen</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const cerrar = () => modal.remove();
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", cerrar));
  modal.querySelectorAll("[data-rapido]").forEach((b) => b.addEventListener("click", () => {
    const h = Number(b.dataset.rapido);
    compartirElegidos = new Set(h ? productosCache.filter((p) => cambioReciente(p, h)).map((p) => p.id) : []);
    dibujarListaCompartir();
  }));
  modal.querySelector("#compartir-buscar").addEventListener("input", dibujarListaCompartir);
  modal.querySelector("#compartir-ok").addEventListener("click", async () => {
    const lista = productosCache.filter((p) => compartirElegidos.has(p.id)).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    if (!lista.length) { avisar("Marcá al menos un producto."); return; }
    const titulo = modal.querySelector("#compartir-titulo").value.trim() || "Precios";
    const boton = modal.querySelector("#compartir-ok");
    boton.disabled = true;
    try {
      await compartirImagenes(lista, titulo);
      cerrar();
    } finally {
      boton.disabled = false;
    }
  });
  dibujarListaCompartir();
}

function dibujarListaCompartir() {
  const cont = document.getElementById("compartir-lista");
  if (!cont) return;
  const q = (document.getElementById("compartir-buscar").value || "").trim().toLowerCase();
  let lista = productosCache.filter((p) => !q || p.nombre.toLowerCase().includes(q) || String(p.codigo).includes(q));
  // Los marcados y los que cambiaron hace poco, arriba
  lista.sort((a, b) =>
    (compartirElegidos.has(b.id) - compartirElegidos.has(a.id)) ||
    (String(b.precio_cambiado_en || "").localeCompare(String(a.precio_cambiado_en || ""))) ||
    a.nombre.localeCompare(b.nombre, "es"));
  lista = lista.slice(0, 60);
  cont.innerHTML = lista.length ? lista.map((p) => {
    const cambio = p.precio_anterior != null && p.precio_cambiado_en && Number(p.precio_anterior) !== Number(p.precio_venta);
    return `<label class="compartir-item">
      <input type="checkbox" data-id="${esc(p.id)}" ${compartirElegidos.has(p.id) ? "checked" : ""}>
      <span class="compartir-nombre">${esc(p.nombre)}${cambio ? `<small>cambió ${esc(cuandoCambio(p.precio_cambiado_en))}: antes ${precioTexto(p.precio_anterior)}</small>` : ""}</span>
      <strong>${precioTexto(p.precio_venta)}${p.venta_por_peso ? "/kg" : ""}</strong>
    </label>`;
  }).join("") : `<p class="vacio">No hay productos con "${esc(q)}".</p>`;
  cont.querySelectorAll("input[data-id]").forEach((c) => c.addEventListener("change", () => {
    if (c.checked) compartirElegidos.add(c.dataset.id); else compartirElegidos.delete(c.dataset.id);
    actualizarCuentaCompartir();
  }));
  actualizarCuentaCompartir();
}

function actualizarCuentaCompartir() {
  const n = compartirElegidos.size;
  const el = document.getElementById("compartir-cuenta");
  if (el) el.textContent = n ? `${n} producto${n === 1 ? "" : "s"} marcado${n === 1 ? "" : "s"}` : "Ninguno marcado";
}

function cuandoCambio(fecha) {
  const d = new Date(fecha), hoy = new Date();
  const dias = Math.floor((new Date(hoy.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (dias <= 0) return "hoy";
  if (dias === 1) return "ayer";
  return `el ${d.getDate()}/${d.getMonth() + 1}`;
}

// ---------- La imagen ----------
const POR_IMAGEN = 18;

function dibujarImagenPrecios(lista, titulo, pagina, paginas) {
  const W = 1080, PAD = 60, FILA = 92, CAB = 230, PIE = 110;
  const H = CAB + lista.length * FILA + PIE;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const letra = (peso, tam) => `${peso} ${tam}px "Plus Jakarta Sans", system-ui, sans-serif`;

  // Fondo y cabecera (los colores de la app)
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#1e293b"; g.fillRect(0, 0, W, CAB - 40);
  g.fillStyle = "#2563eb"; g.beginPath(); g.roundRect(PAD, 48, 72, 72, 16); g.fill();
  g.fillStyle = "#fff"; g.font = letra(800, 42); g.textBaseline = "middle"; g.textAlign = "center"; g.fillText("K", PAD + 36, 85);
  g.textAlign = "left"; g.font = letra(800, 44); g.fillText(titulo, PAD + 96, 72);
  const hoy = new Date().toLocaleDateString("es-UY", { weekday: "long", day: "numeric", month: "long" });
  g.font = letra(500, 26); g.fillStyle = "#cbd5e1";
  g.fillText(`Almacén Khali · ${hoy}${paginas > 1 ? ` · ${pagina}/${paginas}` : ""}`, PAD + 96, 118);

  // Filas
  let y = CAB;
  lista.forEach((p, i) => {
    if (i % 2 === 1) { g.fillStyle = "#f8fafc"; g.fillRect(0, y, W, FILA); }
    const cambio = p.precio_anterior != null && Number(p.precio_anterior) !== Number(p.precio_venta) && p.precio_cambiado_en;
    const precio = precioTexto(p.precio_venta) + (p.venta_por_peso ? "/kg" : "");
    g.textBaseline = "middle";
    // precio nuevo
    g.font = letra(800, 40); g.fillStyle = "#0f172a"; g.textAlign = "right";
    g.fillText(precio, W - PAD, y + FILA / 2);
    const anchoPrecio = g.measureText(precio).width;
    // precio de antes, tachado
    let finNombre = W - PAD - anchoPrecio - 30;
    if (cambio) {
      const antes = precioTexto(p.precio_anterior);
      g.font = letra(500, 28); g.fillStyle = "#94a3b8";
      const xAntes = W - PAD - anchoPrecio - 24;
      g.fillText(antes, xAntes, y + FILA / 2 + 2);
      const a = g.measureText(antes).width;
      g.strokeStyle = "#94a3b8"; g.lineWidth = 2;
      g.beginPath(); g.moveTo(xAntes - a, y + FILA / 2 + 2); g.lineTo(xAntes, y + FILA / 2 + 2); g.stroke();
      const sube = Number(p.precio_venta) > Number(p.precio_anterior);
      g.font = letra(800, 26); g.fillStyle = sube ? "#dc2626" : "#16a34a";
      g.fillText(sube ? "▲" : "▼", xAntes - a - 12, y + FILA / 2 + 2);
      finNombre = xAntes - a - 50;
    }
    // nombre (se corta si es muy largo)
    g.textAlign = "left"; g.font = letra(600, 32); g.fillStyle = "#1e293b";
    let nombre = p.nombre;
    while (g.measureText(nombre).width > finNombre - PAD && nombre.length > 4) nombre = nombre.slice(0, -2);
    if (nombre !== p.nombre) nombre = nombre.trimEnd() + "…";
    g.fillText(nombre, PAD, y + FILA / 2);
    y += FILA;
  });

  // Pie
  g.fillStyle = "#e2e8f0"; g.fillRect(PAD, y + 20, W - PAD * 2, 2);
  g.font = letra(500, 24); g.fillStyle = "#64748b"; g.textAlign = "left";
  g.fillText(`${lista.length} producto${lista.length === 1 ? "" : "s"}`, PAD, y + 62);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}

async function compartirImagenes(lista, titulo) {
  const paginas = Math.ceil(lista.length / POR_IMAGEN);
  const archivos = [];
  for (let i = 0; i < paginas; i++) {
    const blob = await dibujarImagenPrecios(lista.slice(i * POR_IMAGEN, (i + 1) * POR_IMAGEN), titulo, i + 1, paginas);
    archivos.push(new File([blob], `precios-${isoDia(new Date())}${paginas > 1 ? `-${i + 1}` : ""}.png`, { type: "image/png" }));
  }
  await compartirArchivos(archivos, `${titulo} (${new Date().toLocaleDateString("es-UY")})`);
}

// Lo más directo posible:
// 1) celular / Edge / Chrome: abre el menú de compartir → WhatsApp → el grupo
// 2) si no hay menú: copia la imagen y abre WhatsApp, solo hay que pegar (Ctrl+V)
// 3) último recurso: la descarga
async function compartirArchivos(archivos, texto) {
  if (navigator.canShare && navigator.canShare({ files: archivos })) {
    try {
      await navigator.share({ files: archivos, text: texto });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return; // cerró el menú de compartir
    }
  }
  if (archivos.length === 1 && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": archivos[0] })]);
      avisoPegarEnWhatsapp();
      return;
    } catch {}
  }
  archivos.forEach((f) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  avisar("📥 Imagen descargada. Adjuntala en WhatsApp con el clip 📎.");
}

function avisoPegarEnWhatsapp() {
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-pegar";
  modal.innerHTML = `<div class="modal-contenido modal-chico" style="text-align:center">
    <div style="font-size:2.4rem">📋</div>
    <h2 style="margin:6px 0">Imagen copiada</h2>
    <p>Abrí el grupo en WhatsApp y apretá <strong>Ctrl + V</strong> para pegarla. Después, Enter.</p>
    <div class="dialogo-botones">
      <button type="button" class="btn-secundario" data-cerrar>Listo</button>
      <button type="button" class="btn-primario" id="abrir-whatsapp">Abrir WhatsApp</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const cerrar = () => modal.remove();
  modal.querySelector("[data-cerrar]").addEventListener("click", cerrar);
  modal.querySelector("#abrir-whatsapp").addEventListener("click", () => {
    // Si está instalada la app de WhatsApp en la compu, abre esa; si no, WhatsApp Web
    const t = Date.now();
    window.location.href = "whatsapp://";
    setTimeout(() => { if (!document.hidden && Date.now() - t < 2500) window.open("https://web.whatsapp.com/", "whatsapp"); }, 1200);
    cerrar();
  });
}

// ==========================================
// COMPARTIR LA FICHA DE UN PRODUCTO (como una captura)
// Sin costos ni ganancia: solo lo que ve cualquiera en la ficha.
// ==========================================
function cargarImagen(src) {
  return new Promise((ok) => {
    if (!src) return ok(null);
    const img = new Image();
    if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = () => ok(null);
    img.src = src;
  });
}

async function dibujarFicha(p, conFoto = true) {
  const W = 1080, PAD = 64;
  const foto = conFoto ? await cargarImagen(p.foto_url || p.foto) : null;
  const FOTO_H = foto ? 560 : 0;
  const datos = [];
  datos.push(["Stock", formatoCantidad(p.stock, p) + (p.stock <= p.stock_minimo ? "  ⚠" : "")]);
  datos.push(["Vencimiento", textoVencimiento(p.vencimiento)]);
  if (p.proveedor_id) datos.push(["Proveedor", nombreProveedor(p.proveedor_id)]);
  if (p.notas) datos.push(["Notas", p.notas]);
  const extras = [];
  const cambio = p.precio_anterior != null && p.precio_cambiado_en && Number(p.precio_anterior) !== Number(p.precio_venta) && cambioReciente(p, 24 * 7);
  if (p.unidades_paquete && p.precio_paquete) extras.push(`📦 Pack x${p.unidades_paquete}: ${precioTexto(p.precio_paquete)} (${precioTexto(p.precio_paquete / p.unidades_paquete)} c/u)`);
  if (p.precio_sugerido > 0) extras.push(`Precio sugerido por la marca: ${precioTexto(p.precio_sugerido)}`);

  const c = document.createElement("canvas");
  const g = c.getContext("2d");
  const letra = (peso, tam) => `${peso} ${tam}px "Plus Jakarta Sans", system-ui, sans-serif`;
  // Medir el nombre en varias líneas
  g.font = letra(800, 56);
  const lineas = partirTexto(g, p.nombre, W - PAD * 2).slice(0, 3);
  const notasLineas = p.notas ? (g.font = letra(700, 30), partirTexto(g, p.notas, W - PAD * 2 - 40).slice(0, 4)) : [];
  const H = 3000; // se dibuja en grande y al final se recorta a lo justo
  c.width = W; c.height = H;

  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  // Cabecera: categoría y almacén
  g.textBaseline = "middle"; g.textAlign = "left";
  g.font = letra(700, 28);
  const cat = p.categoria || "Sin categoría";
  const anchoCat = g.measureText(cat).width + 40;
  g.fillStyle = "#e0e7ff"; g.beginPath(); g.roundRect(PAD, 34, anchoCat, 52, 26); g.fill();
  g.fillStyle = "#3730a3"; g.fillText(cat, PAD + 20, 61);
  g.textAlign = "right"; g.font = letra(600, 26); g.fillStyle = "#94a3b8"; g.fillText("Almacén Khali", W - PAD, 61);

  let y = 100;
  if (foto) {
    g.fillStyle = "#f1f5f9"; g.beginPath(); g.roundRect(PAD, y, W - PAD * 2, FOTO_H, 24); g.fill();
    const escala = Math.min((W - PAD * 2 - 40) / foto.width, (FOTO_H - 40) / foto.height);
    const fw = foto.width * escala, fh = foto.height * escala;
    g.drawImage(foto, (W - fw) / 2, y + (FOTO_H - fh) / 2, fw, fh);
    y += FOTO_H;
  }
  y += 40;
  // Nombre
  g.textAlign = "left"; g.textBaseline = "top"; g.fillStyle = "#0f172a"; g.font = letra(800, 56);
  lineas.forEach((l) => { g.fillText(l, PAD, y); y += 68; });
  g.font = letra(500, 28); g.fillStyle = "#94a3b8"; g.fillText(`#${p.codigo}`, PAD, y + 6); y += 50;
  // Precio
  g.font = letra(800, 104); g.fillStyle = "#16a34a";
  const precio = precioTexto(p.precio_venta);
  g.fillText(precio, PAD, y);
  if (p.venta_por_peso) { const w = g.measureText(precio).width; g.font = letra(600, 36); g.fillStyle = "#64748b"; g.fillText("por kg", PAD + w + 16, y + 56); }
  y += 130;
  if (cambio) {
    const sube = Number(p.precio_venta) > Number(p.precio_anterior);
    g.font = letra(600, 30); g.fillStyle = sube ? "#dc2626" : "#16a34a";
    g.fillText(`${sube ? "▲ Subió" : "▼ Bajó"} · antes ${precioTexto(p.precio_anterior)}`, PAD, y); y += 50;
  }
  g.font = letra(600, 30); g.fillStyle = "#334155";
  extras.forEach((t) => { g.fillText(t, PAD, y); y += 50; });
  y += 20;
  // Datos en cajitas de a dos
  const cajas = datos.filter(([k]) => k !== "Notas");
  const anchoCaja = (W - PAD * 2 - 24) / 2;
  cajas.forEach(([k, v], i) => {
    const x = PAD + (i % 2) * (anchoCaja + 24), yy = y + Math.floor(i / 2) * 130;
    const alerta = (k === "Stock" && p.stock <= p.stock_minimo) || (k === "Vencimiento" && (diasHastaVencimiento(p.vencimiento) ?? 99) <= 15);
    g.fillStyle = alerta ? "#fef2f2" : "#f8fafc"; g.beginPath(); g.roundRect(x, yy, anchoCaja, 110, 18); g.fill();
    g.font = letra(600, 24); g.fillStyle = "#64748b"; g.fillText(k, x + 24, yy + 20);
    g.font = letra(800, 34); g.fillStyle = alerta ? "#b91c1c" : "#0f172a";
    let txt = String(v); while (g.measureText(txt).width > anchoCaja - 48 && txt.length > 3) txt = txt.slice(0, -2);
    g.fillText(txt + (txt !== String(v) ? "…" : ""), x + 24, yy + 58);
  });
  y += Math.ceil(cajas.length / 2) * 130;
  if (p.notas) {
    const hN = 70 + notasLineas.length * 40;
    g.fillStyle = "#f8fafc"; g.beginPath(); g.roundRect(PAD, y, W - PAD * 2, hN, 18); g.fill();
    g.font = letra(600, 24); g.fillStyle = "#64748b"; g.fillText("Notas", PAD + 24, y + 20);
    g.font = letra(700, 30); g.fillStyle = "#0f172a";
    notasLineas.forEach((l, i) => g.fillText(l, PAD + 24, y + 56 + i * 40));
    y += hN + 20;
  }
  // Pie
  y += 10;
  g.font = letra(500, 24); g.fillStyle = "#94a3b8";
  g.fillText(new Date().toLocaleString("es-UY", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }), PAD, y);
  y += 70;
  const final = document.createElement("canvas");
  final.width = W; final.height = y;
  final.getContext("2d").drawImage(c, 0, 0);
  return await new Promise((ok) => {
    try { final.toBlob((b) => ok(b), "image/png"); } catch { ok(null); } // foto de otro sitio sin permiso: se rehace sin foto
  });
}

function partirTexto(g, texto, ancho) {
  const palabras = String(texto).split(/\s+/), lineas = [];
  let actual = "";
  palabras.forEach((w) => {
    const prueba = actual ? actual + " " + w : w;
    if (g.measureText(prueba).width > ancho && actual) { lineas.push(actual); actual = w; } else actual = prueba;
  });
  if (actual) lineas.push(actual);
  return lineas;
}

async function compartirFicha() {
  const p = productosCache.find((x) => x.id === fichaProductoId);
  if (!p) return;
  const boton = document.getElementById("btn-compartir-ficha");
  boton.disabled = true;
  try {
    let blob = await dibujarFicha(p, true);
    if (!blob) blob = await dibujarFicha(p, false);
    const nombre = p.nombre.normalize("NFD").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40) || "producto";
    await compartirArchivos([new File([blob], `${nombre}.png`, { type: "image/png" })], `${p.nombre}: ${precioTexto(p.precio_venta)}${p.venta_por_peso ? " el kg" : ""}`);
  } finally {
    boton.disabled = false;
  }
}
document.getElementById("btn-compartir-ficha")?.addEventListener("click", compartirFicha);

document.getElementById("btn-compartir-precios")?.addEventListener("click", abrirCompartirPrecios);
