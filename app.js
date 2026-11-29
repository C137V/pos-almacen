// ==========================================
// 1. BASE DE DATOS OFFLINE (IndexedDB)
// ==========================================
const DB_NAME = "POS_Almacen_DB";
const DB_VERSION = 1;
let db;
let productosCache = [];
let filtroActual = "todos";
let html5QrCode = null;
let modoEscaneo = "formulario"; // "formulario" o "buscar"
let fotoActualBase64 = null;

function iniciarDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains("productos")) {
        const store = database.createObjectStore("productos", { keyPath: "id" });
        store.createIndex("codigo", "codigo", { unique: true });
      }
      if (!database.objectStoreNames.contains("cola_sincronizacion")) {
        database.createObjectStore("cola_sincronizacion", { keyPath: "op_id", autoIncrement: true });
      }
    };

    request.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };

    request.onerror = (e) => reject(e.target.error);
  });
}

function obtenerTodosProductos() {
  return new Promise((resolve) => {
    const tx = db.transaction("productos", "readonly");
    const store = tx.objectStore("productos");
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
  });
}

function guardarProductoDB(producto, accion = "UPSERT") {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["productos", "cola_sincronizacion"], "readwrite");
    const storeProd = tx.objectStore("productos");
    const storeCola = tx.objectStore("cola_sincronizacion");

    if (accion === "DELETE") {
      storeProd.delete(producto.id);
    } else {
      storeProd.put(producto);
    }

    storeCola.add({
      tabla: "productos",
      accion,
      datos: producto,
      fecha: new Date().toISOString()
    });

    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

function contarPendientesSync() {
  return new Promise((resolve) => {
    const tx = db.transaction("cola_sincronizacion", "readonly");
    const req = tx.objectStore("cola_sincronizacion").count();
    req.onsuccess = () => resolve(req.result || 0);
  });
}

// ==========================================
// 2. FOTO DE REFERENCIA (CÁMARA / GALERÍA)
// ==========================================
const inputFoto = document.getElementById("foto-producto");
const previewFotoBox = document.getElementById("preview-foto-box");
const previewFotoImg = document.getElementById("preview-foto-img");
const btnQuitarFoto = document.getElementById("btn-quitar-foto");

function setearPreviewFoto(base64) {
  fotoActualBase64 = base64 || null;
  if (fotoActualBase64) {
    previewFotoImg.src = fotoActualBase64;
    previewFotoBox.classList.remove("oculto");
  } else {
    previewFotoImg.src = "";
    previewFotoBox.classList.add("oculto");
    inputFoto.value = "";
  }
}

function comprimirImagen(file, maxAncho = 500, calidad = 0.72) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, maxAncho / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * escala);
        canvas.height = Math.round(img.height * escala);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", calidad));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    lector.onerror = reject;
    lector.readAsDataURL(file);
  });
}

inputFoto.addEventListener("change", async (e) => {
  const archivo = e.target.files[0];
  if (!archivo) return;
  try {
    const comprimida = await comprimirImagen(archivo);
    setearPreviewFoto(comprimida);
  } catch {
    alert("No se pudo procesar la imagen.");
  }
});

btnQuitarFoto.addEventListener("click", () => setearPreviewFoto(null));

// ==========================================
// 3. CÁLCULOS AUTOMÁTICOS DE PRECIOS Y GANANCIA
// ==========================================
const inputCosto = document.getElementById("costo");
const inputMargen = document.getElementById("margen");
const inputPrecioVenta = document.getElementById("precio_venta");
const resumenGanancia = document.getElementById("resumen-ganancia");

const inputUnidadesPaquete = document.getElementById("unidades_paquete");
const inputPrecioPaquete = document.getElementById("precio_paquete");
const resumenPaquete = document.getElementById("resumen-paquete");

function calcularDesdeCostoOMargen() {
  const costo = parseFloat(inputCosto.value) || 0;
  const margen = parseFloat(inputMargen.value) || 0;
  if (costo > 0) {
    const venta = costo * (1 + margen / 100);
    inputPrecioVenta.value = venta.toFixed(2);
  }
  actualizarTextoGanancia();
  actualizarTextoPaquete();
}

function calcularDesdePrecioVenta() {
  const costo = parseFloat(inputCosto.value) || 0;
  const venta = parseFloat(inputPrecioVenta.value) || 0;
  if (costo > 0 && venta > 0) {
    const margenReal = ((venta - costo) / costo) * 100;
    inputMargen.value = margenReal.toFixed(1);
  }
  actualizarTextoGanancia();
  actualizarTextoPaquete();
}

function actualizarTextoGanancia() {
  const costo = parseFloat(inputCosto.value) || 0;
  const venta = parseFloat(inputPrecioVenta.value) || 0;
  const gananciaPesos = venta - costo;
  const margenReal = costo > 0 ? ((gananciaPesos / costo) * 100).toFixed(1) : 0;

  resumenGanancia.textContent = `Ganancia neta: $${gananciaPesos.toFixed(2)} (${margenReal}%)`;
  resumenGanancia.style.color = gananciaPesos < 0 ? "#dc2626" : "#1d4ed8";
}

function actualizarTextoPaquete() {
  const unid = parseInt(inputUnidadesPaquete.value) || 0;
  const precioPaq = parseFloat(inputPrecioPaquete.value) || 0;
  const precioUnit = parseFloat(inputPrecioVenta.value) || 0;

  if (unid > 0 && precioPaq > 0) {
    const unitarioEnPaquete = precioPaq / unid;
    let extra = "";
    if (precioUnit > 0) {
      const ahorro = ((1 - unitarioEnPaquete / precioUnit) * 100).toFixed(1);
      extra = ahorro > 0 ? ` (${ahorro}% más barato que suelto)` : "";
    }
    resumenPaquete.textContent = `Cada unidad en el paquete queda a $${unitarioEnPaquete.toFixed(2)}${extra}`;
  } else {
    resumenPaquete.textContent = "";
  }
}

inputCosto.addEventListener("input", calcularDesdeCostoOMargen);
inputMargen.addEventListener("input", calcularDesdeCostoOMargen);
inputPrecioVenta.addEventListener("input", calcularDesdePrecioVenta);
inputUnidadesPaquete.addEventListener("input", actualizarTextoPaquete);
inputPrecioPaquete.addEventListener("input", actualizarTextoPaquete);

// ==========================================
// 4. ESCÁNER DE CÓDIGO DE BARRAS CON CÁMARA
// ==========================================
const modalCamara = document.getElementById("modal-camara");

function abrirCamara(modo) {
  modoEscaneo = modo;
  modalCamara.classList.remove("oculto");

  html5QrCode = new Html5Qrcode("lector-qr");
  html5QrCode.start(
    { facingMode: "environment" },
    { fps: 10, qrbox: { width: 250, height: 140 } },
    (codigoLeido) => {
      cerrarCamara();
      procesarCodigoEscaneado(codigoLeido);
    },
    () => {}
  ).catch((err) => {
    alert("No se pudo abrir la cámara. Verifica los permisos del navegador.\n" + err);
    cerrarCamara();
  });
}

function cerrarCamara() {
  modalCamara.classList.add("oculto");
  if (html5QrCode) {
    html5QrCode.stop().then(() => html5QrCode.clear()).catch(() => {});
  }
}

function procesarCodigoEscaneado(codigo) {
  const existente = productosCache.find((p) => p.codigo === codigo);

  if (modoEscaneo === "buscar") {
    document.getElementById("input-buscar").value = codigo;
    renderizarLista();
    if (!existente && confirm(`El código ${codigo} no está registrado. ¿Quieres cargarlo ahora?`)) {
      abrirFormularioNuevo(codigo);
    }
  } else {
    if (existente) {
      alert(`Este código ya pertenece a "${existente.nombre}". Se abrirá para editarlo.`);
      abrirFormularioEditar(existente);
    } else {
      document.getElementById("codigo").value = codigo;
      document.getElementById("nombre").focus();
    }
  }
}

document.getElementById("btn-escanear-buscar").addEventListener("click", () => abrirCamara("buscar"));
document.getElementById("btn-escanear-form").addEventListener("click", () => abrirCamara("formulario"));
document.getElementById("btn-cerrar-camara").addEventListener("click", cerrarCamara);

// ==========================================
// 5. INTERFAZ, FORMULARIO Y LISTA DE PRODUCTOS
// ==========================================
const modalProducto = document.getElementById("modal-producto");
const formProducto = document.getElementById("form-producto");

function abrirFormularioNuevo(codigoInicial = "") {
  formProducto.reset();
  setearPreviewFoto(null);
  document.getElementById("producto-id").value = "";
  document.getElementById("titulo-form").textContent = "Nuevo Producto";
  document.getElementById("margen").value = 30;
  document.getElementById("stock").value = 0;
  document.getElementById("stock_minimo").value = 5;
  document.getElementById("codigo").value = codigoInicial;
  document.getElementById("btn-eliminar").classList.add("oculto");
  actualizarTextoGanancia();
  actualizarTextoPaquete();
  modalProducto.classList.remove("oculto");
}

function abrirFormularioEditar(prod) {
  document.getElementById("producto-id").value = prod.id;
  document.getElementById("titulo-form").textContent = "Editar Producto";
  document.getElementById("codigo").value = prod.codigo;
  setearPreviewFoto(prod.foto || null);
  document.getElementById("nombre").value = prod.nombre;
  document.getElementById("categoria").value = prod.categoria || "Almacén";
  document.getElementById("costo").value = prod.costo || "";
  document.getElementById("margen").value = prod.margen ?? 30;
  document.getElementById("precio_venta").value = prod.precio_venta;
  document.getElementById("unidades_paquete").value = prod.unidades_paquete || "";
  document.getElementById("precio_paquete").value = prod.precio_paquete || "";
  document.getElementById("stock").value = prod.stock ?? 0;
  document.getElementById("stock_minimo").value = prod.stock_minimo ?? 5;
  document.getElementById("vencimiento").value = prod.vencimiento || "";
  document.getElementById("proveedor").value = prod.proveedor || "";

  document.getElementById("btn-eliminar").classList.remove("oculto");
  actualizarTextoGanancia();
  actualizarTextoPaquete();
  modalProducto.classList.remove("oculto");
}

document.getElementById("btn-nuevo-producto").addEventListener("click", () => abrirFormularioNuevo());
document.getElementById("btn-cerrar-form").addEventListener("click", () => modalProducto.classList.add("oculto"));

formProducto.addEventListener("submit", async (e) => {
  e.preventDefault();

  const idExistente = document.getElementById("producto-id").value;
  const codigo = document.getElementById("codigo").value.trim();

  const duplicado = productosCache.find((p) => p.codigo === codigo && p.id !== idExistente);
  if (duplicado) {
    alert(`Ya existe otro producto con ese código: ${duplicado.nombre}`);
    return;
  }

  const producto = {
    id: idExistente || "prod_" + Date.now(),
    codigo,
    foto: fotoActualBase64,
    nombre: document.getElementById("nombre").value.trim(),
    categoria: document.getElementById("categoria").value,
    costo: parseFloat(document.getElementById("costo").value) || 0,
    margen: parseFloat(document.getElementById("margen").value) || 0,
    precio_venta: parseFloat(document.getElementById("precio_venta").value) || 0,
    unidades_paquete: parseInt(document.getElementById("unidades_paquete").value) || null,
    precio_paquete: parseFloat(document.getElementById("precio_paquete").value) || null,
    stock: parseFloat(document.getElementById("stock").value) || 0,
    stock_minimo: parseFloat(document.getElementById("stock_minimo").value) || 0,
    vencimiento: document.getElementById("vencimiento").value || null,
    proveedor: document.getElementById("proveedor").value.trim(),
    actualizado_en: new Date().toISOString()
  };

  await guardarProductoDB(producto, "UPSERT");
  modalProducto.classList.add("oculto");
  await recargarDatos();
});

document.getElementById("btn-eliminar").addEventListener("click", async () => {
  const id = document.getElementById("producto-id").value;
  const prod = productosCache.find((p) => p.id === id);
  if (prod && confirm(`¿Seguro que quieres eliminar "${prod.nombre}"?`)) {
    await guardarProductoDB(prod, "DELETE");
    modalProducto.classList.add("oculto");
    await recargarDatos();
  }
});

function diasHastaVencimiento(fechaStr) {
  if (!fechaStr) return null;
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const vence = new Date(fechaStr + "T00:00:00");
  return Math.ceil((vence - hoy) / (1000 * 60 * 60 * 24));
}

function renderizarLista() {
  const contenedor = document.getElementById("lista-productos");
  const texto = document.getElementById("input-buscar").value.toLowerCase().trim();

  const filtrados = productosCache.filter((p) => {
    const coincideTexto =
      p.nombre.toLowerCase().includes(texto) ||
      p.codigo.toLowerCase().includes(texto) ||
      (p.categoria && p.categoria.toLowerCase().includes(texto));

    if (!coincideTexto) return false;
    if (filtroActual === "bajo-stock") return p.stock <= p.stock_minimo;
    if (filtroActual === "por-vencer") {
      const dias = diasHastaVencimiento(p.vencimiento);
      return dias !== null && dias <= 15;
    }
    return true;
  });

  document.getElementById("contador-productos").textContent = `${productosCache.length} productos cargados`;

  if (filtrados.length === 0) {
    contenedor.innerHTML = `<p style="color:#64748b; grid-column: 1/-1; text-align:center; padding:30px;">No hay productos para mostrar.</p>`;
    return;
  }

  contenedor.innerHTML = "";
  filtrados.forEach((p) => {
    const card = document.createElement("div");
    card.className = "card-producto";
    card.onclick = () => abrirFormularioEditar(p);

    const bajoStock = p.stock <= p.stock_minimo;
    const diasVence = diasHastaVencimiento(p.vencimiento);
    const alertaVence = diasVence !== null && diasVence <= 15;

    let tagVence = "";
    if (p.vencimiento) {
      const textoVence = diasVence < 0 ? `Vencido (${p.vencimiento})` : `Vence: ${p.vencimiento}`;
      tagVence = `<span class="tag ${alertaVence ? "alerta-vence" : ""}">${textoVence}</span>`;
    }

    let tagMayor = "";
    if (p.unidades_paquete && p.precio_paquete) {
      tagMayor = `<span class="tag mayor">Pack x${p.unidades_paquete}: $${p.precio_paquete}</span>`;
    }

    const miniatura = p.foto
      ? `<img src="${p.foto}" alt="${p.nombre}" class="card-thumb">`
      : "";

    card.innerHTML = `
      <div class="card-top">
        <div class="card-cuerpo">
          ${miniatura}
          <div class="card-info">
            <div class="card-titulo">${p.nombre}</div>
            <div class="card-codigo">#${p.codigo} • ${p.categoria}</div>
          </div>
        </div>
        <div class="card-precio">$${Number(p.precio_venta).toFixed(2)}</div>
      </div>
      <div class="card-detalles">
        <span class="tag ${bajoStock ? "alerta-stock" : ""}">Stock: ${p.stock} un.</span>
        ${tagMayor}
        ${tagVence}
      </div>
    `;
    contenedor.appendChild(card);
  });
}

document.getElementById("input-buscar").addEventListener("input", renderizarLista);

document.querySelectorAll(".filtro-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filtro-btn").forEach((b) => b.classList.remove("activo"));
    btn.classList.add("activo");
    filtroActual = btn.dataset.filtro;
    renderizarLista();
  });
});

// ==========================================
// 6. CONTROL DE CONEXIÓN (ONLINE / OFFLINE)
// ==========================================
async function actualizarEstadoRed() {
  const badgeRed = document.getElementById("badge-red");
  const badgePend = document.getElementById("badge-pendientes");
  const pendientes = await contarPendientesSync();

  if (navigator.onLine) {
    badgeRed.textContent = "● Online";
    badgeRed.className = "badge online";
  } else {
    badgeRed.textContent = "● Sin internet (Offline)";
    badgeRed.className = "badge offline";
  }

  if (pendientes > 0) {
    badgePend.textContent = `${pendientes} sin subir`;
    badgePend.classList.remove("oculto");
  } else {
    badgePend.classList.add("oculto");
  }
}

window.addEventListener("online", actualizarEstadoRed);
window.addEventListener("offline", actualizarEstadoRed);

async function recargarDatos() {
  productosCache = await obtenerTodosProductos();
  renderizarLista();
  await actualizarEstadoRed();
}

(async function init() {
  await iniciarDB();
  await recargarDatos();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();