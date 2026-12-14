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
    const fecha = isoDia(new Date());
    archivos.push(new File([blob], `precios-${fecha}${paginas > 1 ? `-${i + 1}` : ""}.png`, { type: "image/png" }));
  }
  const texto = `${titulo} (${new Date().toLocaleDateString("es-UY")})`;
  if (navigator.canShare && navigator.canShare({ files: archivos })) {
    try {
      await navigator.share({ files: archivos, text: texto });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return; // cerró el menú de compartir
    }
  }
  // Sin menú de compartir: se descargan las imágenes y se abre WhatsApp
  archivos.forEach((f) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  avisar("📥 Imagen descargada. Adjuntala en WhatsApp con el clip 📎.");
  window.open("https://web.whatsapp.com/", "_blank", "noopener");
}

document.getElementById("btn-compartir-precios")?.addEventListener("click", abrirCompartirPrecios);
