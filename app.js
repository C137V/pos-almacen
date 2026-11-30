// ==========================================
// CONFIGURACIÓN SUPABASE
// ==========================================
const SUPABASE_URL = "https://nakkgpxdalqtcegauesv.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_FEPHmCnIzLaijhSZgCWpBQ_tgtZC0IY";
const BUCKET_FOTOS = "fotos-productos";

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
let sincronizando = false;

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

function obtenerPendientesSync() {
  return new Promise((resolve) => {
    const tx = db.transaction("cola_sincronizacion", "readonly");
    const req = tx.objectStore("cola_sincronizacion").getAll();
    req.onsuccess = () => resolve(req.result || []);
  });
}

function eliminarPendienteSync(opId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("cola_sincronizacion", "readwrite");
    tx.objectStore("cola_sincronizacion").delete(opId);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

function guardarProductosRemotosEnLocal(productosRemotos) {
  return new Promise((resolve, reject) => {
    // Todo en UNA transacción: así lo pendiente y lo local no cambian mientras decidimos
    const tx = db.transaction(["productos", "cola_sincronizacion"], "readwrite");
    const storeProd = tx.objectStore("productos");
    const storeCola = tx.objectStore("cola_sincronizacion");
    const reqCola = storeCola.getAll();
    const reqLocales = storeProd.getAll();
    let pendientes = null;
    let locales = null;

    const aplicar = () => {
      if (pendientes === null || locales === null) return;

      const idsPendientes = new Set(pendientes.map((p) => p.datos?.id).filter(Boolean));
      const idsRemotos = new Set(productosRemotos.map((r) => r.id));

      // 1) Borrar lo que ya no existe en Supabase (borrado desde otro dispositivo).
      //    Seguridad: si la nube devuelve 0 productos no borramos nada local,
      //    para no vaciar el catálogo por un error de permisos o de red.
      //    Tampoco se toca nada que tenga cambios locales sin subir.
      //    Se borra ANTES de insertar para no chocar con el índice único de código.
      if (productosRemotos.length > 0) {
        for (const loc of locales) {
          if (!idsRemotos.has(loc.id) && !idsPendientes.has(loc.id)) {
            storeProd.delete(loc.id);
          }
        }
      }

      // 2) Guardar/actualizar lo que viene de la nube
      for (const rem of productosRemotos) {
        // No pisar cambios locales que aún están en cola sin subir
        if (idsPendientes.has(rem.id)) continue;

        const prodLocal = {
          id: rem.id,
          codigo: rem.codigo,
          nombre: rem.nombre,
          categoria: rem.categoria || "Almacén",
          costo: Number(rem.costo) || 0,
          margen: Number(rem.margen) || 0,
          precio_venta: Number(rem.precio_venta) || 0,
          unidades_paquete: rem.unidades_paquete || null,
          precio_paquete: rem.precio_paquete || null,
          stock: Number(rem.stock) || 0,
          stock_minimo: Number(rem.stock_minimo) || 0,
          vencimiento: rem.vencimiento || null,
          proveedor: rem.proveedor || "",
          foto_url: rem.foto_url || null,
          foto: rem.foto_url || null,
          actualizado_en: rem.actualizado_en || new Date().toISOString()
        };

        const req = storeProd.put(prodLocal);
        // Si un producto choca (ej: código repetido en la nube), se omite ese solo
        // en vez de cancelar toda la sincronización
        req.onerror = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          console.warn(`No se pudo guardar "${rem.nombre}" (código ${rem.codigo}):`, req.error?.message);
        };
      }
    };

    reqCola.onsuccess = () => { pendientes = reqCola.result || []; aplicar(); };
    reqLocales.onsuccess = () => { locales = reqLocales.result || []; aplicar(); };

    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Anota que una operación falló y cuándo volver a intentarla (espera creciente, máx. 10 min)
function registrarFalloPendiente(op, err) {
  return new Promise((resolve) => {
    const tx = db.transaction("cola_sincronizacion", "readwrite");
    const store = tx.objectStore("cola_sincronizacion");
    const req = store.get(op.op_id);
    req.onsuccess = () => {
      const actual = req.result;
      if (!actual) return;
      const intentos = (actual.intentos || 0) + 1;
      actual.intentos = intentos;
      actual.ultimo_error = String(err?.message || err).slice(0, 300);
      actual.proximo_intento = Date.now() + Math.min(60000 * intentos, 600000);
      store.put(actual);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// Tras subir una foto, guarda la URL en local sin pisar el resto del producto
// (por si mientras tanto lo editaron)
function actualizarFotoLocal(idProducto, fotoUrl) {
  return new Promise((resolve) => {
    const tx = db.transaction("productos", "readwrite");
    const store = tx.objectStore("productos");
    const req = store.get(idProducto);
    req.onsuccess = () => {
      const prod = req.result;
      if (prod && typeof prod.foto === "string" && prod.foto.startsWith("data:image/")) {
        prod.foto_url = fotoUrl;
        prod.foto = fotoUrl;
        store.put(prod);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// ==========================================
// 2. SINCRONIZACIÓN CON SUPABASE + STORAGE
// ==========================================
function headersSupabase(extra = {}) {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    ...extra
  };
}

async function base64ABlob(dataUrl) {
  const res = await fetch(dataUrl);
  return await res.blob();
}

async function subirFotoStorage(productoId, dataUrl) {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    return dataUrl || null;
  }

  const blob = await base64ABlob(dataUrl);
  const rutaArchivo = `${productoId}.jpg`;
  const urlSubida = `${SUPABASE_URL}/storage/v1/object/${BUCKET_FOTOS}/${rutaArchivo}`;

  const resp = await fetch(urlSubida, {
    method: "POST",
    headers: headersSupabase({
      "Content-Type": blob.type || "image/jpeg",
      "x-upsert": "true"
    }),
    body: blob
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Error subiendo foto: ${errText}`);
  }

  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET_FOTOS}/${rutaArchivo}?t=${Date.now()}`;
}

async function upsertProductoSupabase(producto) {
  let fotoUrlFinal = producto.foto_url || null;

  if (producto.foto && producto.foto.startsWith("data:image/")) {
    fotoUrlFinal = await subirFotoStorage(producto.id, producto.foto);
  } else if (!producto.foto) {
    fotoUrlFinal = null;
  }

  const fila = {
    id: producto.id,
    codigo: producto.codigo,
    nombre: producto.nombre,
    categoria: producto.categoria || "Almacén",
    costo: producto.costo ?? 0,
    margen: producto.margen ?? 30,
    precio_venta: producto.precio_venta ?? 0,
    unidades_paquete: producto.unidades_paquete ?? null,
    precio_paquete: producto.precio_paquete ?? null,
    stock: producto.stock ?? 0,
    stock_minimo: producto.stock_minimo ?? 5,
    vencimiento: producto.vencimiento || null,
    proveedor: producto.proveedor || "",
    foto_url: fotoUrlFinal,
    actualizado_en: producto.actualizado_en || new Date().toISOString()
  };

  const resp = await fetch(`${SUPABASE_URL}/rest/v1/productos?on_conflict=id`, {
    method: "POST",
    headers: headersSupabase({
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation"
    }),
    body: JSON.stringify(fila)
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Error guardando producto en Supabase: ${errText}`);
  }

  // Guarda la URL de la foto en local para no re-subir la misma foto cada vez
  if (fotoUrlFinal) {
    await actualizarFotoLocal(producto.id, fotoUrlFinal);
  }
}

async function eliminarProductoSupabase(idProducto) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/productos?id=eq.${encodeURIComponent(idProducto)}`, {
    method: "DELETE",
    headers: headersSupabase()
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Error eliminando en Supabase: ${errText}`);
  }
}

async function descargarProductosSupabase() {
  const TAM_PAGINA = 500;
  let todos = [];
  for (let desde = 0; ; desde += TAM_PAGINA) {
    const resp = await fetch(
      `${SUPABASE_URL}/rest/v1/productos?select=*&order=id.asc&limit=${TAM_PAGINA}&offset=${desde}`,
      { headers: headersSupabase() }
    );
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Error descargando productos: ${errText}`);
    }
    const pagina = await resp.json();
    todos = todos.concat(pagina);
    if (pagina.length < TAM_PAGINA) break;
  }
  return todos;
}

async function sincronizarTodo() {
  if (sincronizando || !navigator.onLine) return;
  if (!SUPABASE_URL || SUPABASE_ANON_KEY.includes("PEGA_AQUI")) return;

  sincronizando = true;
  try {
    // 1. Subir operaciones pendientes.
    // De cada producto solo importa la ÚLTIMA operación (guarda la fila completa),
    // así un error en un producto no bloquea a los demás ni resucita borrados.
    const pendientes = await obtenerPendientesSync();
    const ultimaPorProducto = new Map();
    for (const op of pendientes) {
      if (op.datos?.id) ultimaPorProducto.set(op.datos.id, op);
    }

    for (const op of pendientes) {
      if (op.tabla !== "productos" || !op.datos?.id) {
        await eliminarPendienteSync(op.op_id);
        continue;
      }
      // Operación vieja reemplazada por otra más nueva del mismo producto
      if (ultimaPorProducto.get(op.datos.id) !== op) {
        await eliminarPendienteSync(op.op_id);
        continue;
      }
      // Falló antes: esperar hasta su próximo intento
      if (op.proximo_intento && op.proximo_intento > Date.now()) continue;

      try {
        if (op.accion === "DELETE") {
          await eliminarProductoSupabase(op.datos.id);
        } else {
          await upsertProductoSupabase(op.datos);
        }
        await eliminarPendienteSync(op.op_id);
      } catch (err) {
        console.warn(`No se pudo subir "${op.datos.nombre}":`, err.message);
        // Sin conexión: cortar y reintentar en la próxima sincronización
        if (err instanceof TypeError) break;
        // Error del servidor para este producto: reintentar más tarde, seguir con los demás
        await registrarFalloPendiente(op, err);
      }
    }

    // 2. Descargar catálogo actualizado desde Supabase
    const remotos = await descargarProductosSupabase();
    await guardarProductosRemotosEnLocal(remotos);

    productosCache = await obtenerTodosProductos();
    renderizarLista();
  } catch (err) {
    console.warn("Sincronización pendiente o con error:", err.message);
  } finally {
    sincronizando = false;
    await actualizarEstadoRed();
  }
}

// ==========================================
// 3. FOTO DE REFERENCIA (CÁMARA / GALERÍA)
// ==========================================
const inputFoto = document.getElementById("foto-producto");
const previewFotoBox = document.getElementById("preview-foto-box");
const previewFotoImg = document.getElementById("preview-foto-img");
const btnQuitarFoto = document.getElementById("btn-quitar-foto");

function setearPreviewFoto(src) {
  fotoActualBase64 = src || null;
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
// 4. CÁLCULOS AUTOMÁTICOS DE PRECIOS Y GANANCIA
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
// 5. ESCÁNER DE CÓDIGO DE BARRAS CON CÁMARA
// ==========================================
const modalCamara = document.getElementById("modal-camara");

function abrirCamara(modo) {
  modoEscaneo = modo;
  modalCamara.classList.remove("oculto");

  let yaLeyo = false; // evita que el mismo código se procese dos veces
  html5QrCode = new Html5Qrcode("lector-qr");
  html5QrCode.start(
    { facingMode: "environment" },
    { fps: 10, qrbox: { width: 250, height: 140 } },
    (codigoLeido) => {
      if (yaLeyo) return;
      yaLeyo = true;
      cerrarCamara();
      procesarCodigoEscaneado(codigoLeido.trim());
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
    consultarCodigo(codigo);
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
// 6. INTERFAZ, FORMULARIO Y LISTA DE PRODUCTOS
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
  setearPreviewFoto(prod.foto_url || prod.foto || null);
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
  const anterior = productosCache.find((p) => p.id === idExistente);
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
    foto_url: fotoActualBase64?.startsWith("http") ? fotoActualBase64 : (fotoActualBase64 ? (anterior?.foto_url || null) : null),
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
  sincronizarTodo();
});

document.getElementById("btn-eliminar").addEventListener("click", async () => {
  const id = document.getElementById("producto-id").value;
  const prod = productosCache.find((p) => p.id === id);
  if (prod && confirm(`¿Seguro que quieres eliminar "${prod.nombre}"?`)) {
    await guardarProductoDB(prod, "DELETE");
    modalProducto.classList.add("oculto");
    await recargarDatos();
    sincronizarTodo();
  }
});

function esc(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function diasHastaVencimiento(fechaStr) {
  if (!fechaStr) return null;
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const vence = new Date(fechaStr + "T00:00:00");
  return Math.ceil((vence - hoy) / (1000 * 60 * 60 * 24));
}

function obtenerFiltrados() {
  const texto = document.getElementById("input-buscar").value.toLowerCase().trim();

  return productosCache.filter((p) => {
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
}

function renderizarLista() {
  const contenedor = document.getElementById("lista-productos");
  const filtrados = obtenerFiltrados();

  document.getElementById("contador-productos").textContent = `${productosCache.length} productos cargados`;

  if (filtrados.length === 0) {
    contenedor.innerHTML = `<p style="color:#64748b; grid-column: 1/-1; text-align:center; padding:30px;">No hay productos para mostrar.</p>`;
    return;
  }

  contenedor.innerHTML = "";
  filtrados.forEach((p) => {
    const card = document.createElement("div");
    card.className = "card-producto";
    card.onclick = () => abrirFicha(p);

    const bajoStock = p.stock <= p.stock_minimo;
    const diasVence = diasHastaVencimiento(p.vencimiento);
    const alertaVence = diasVence !== null && diasVence <= 15;

    let tagVence = "";
    if (p.vencimiento) {
      const textoVence = diasVence < 0 ? `Vencido (${fechaUY(p.vencimiento)})` : `Vence: ${fechaUY(p.vencimiento)}`;
      tagVence = `<span class="tag ${alertaVence ? "alerta-vence" : ""}">${esc(textoVence)}</span>`;
    }

    let tagMayor = "";
    if (p.unidades_paquete && p.precio_paquete) {
      tagMayor = `<span class="tag mayor">Pack x${esc(p.unidades_paquete)}: $${esc(p.precio_paquete)}</span>`;
    }

    const imagenSrc = p.foto_url || p.foto;
    const miniatura = imagenSrc
      ? `<img src="${esc(imagenSrc)}" alt="${esc(p.nombre)}" class="card-thumb">`
      : "";

    card.innerHTML = `
      <div class="card-top">
        <div class="card-cuerpo">
          ${miniatura}
          <div class="card-info">
            <div class="card-titulo">${esc(p.nombre)}</div>
            <div class="card-codigo">#${esc(p.codigo)} • ${esc(p.categoria)}</div>
          </div>
        </div>
        <div class="card-precio">$${Number(p.precio_venta).toFixed(2)}</div>
      </div>
      <div class="card-detalles">
        <span class="tag ${bajoStock ? "alerta-stock" : ""}">Stock: ${esc(p.stock)} un.</span>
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
// 6b. FICHA DEL PRODUCTO (solo lectura) Y CONSULTA DE PRECIO
// ==========================================
const modalFicha = document.getElementById("modal-ficha");
const inputBuscar = document.getElementById("input-buscar");
let fichaProductoId = null;

function pesos(n) {
  return "$" + Number(n || 0).toFixed(2);
}

// "2026-12-05" -> "05/12/2026"
function fechaUY(fechaStr) {
  if (!fechaStr) return "";
  const [a, m, d] = fechaStr.split("-");
  return `${d}/${m}/${a}`;
}

function textoVencimiento(fechaStr) {
  const dias = diasHastaVencimiento(fechaStr);
  if (dias === null) return "Sin fecha";
  if (dias < 0) return `Vencido hace ${-dias} día${dias === -1 ? "" : "s"}`;
  if (dias === 0) return "Vence HOY";
  if (dias === 1) return "Vence mañana";
  return `En ${dias} días (${fechaUY(fechaStr)})`;
}

function abrirFicha(prod) {
  fichaProductoId = prod.id;

  // Foto grande
  const fotoBox = document.getElementById("ficha-foto-box");
  const img = document.getElementById("ficha-foto");
  const src = prod.foto_url || prod.foto;
  if (src) {
    img.src = src;
    img.alt = prod.nombre;
    fotoBox.classList.remove("sin-foto");
  } else {
    img.removeAttribute("src");
    fotoBox.classList.add("sin-foto");
  }

  document.getElementById("ficha-categoria").textContent = prod.categoria || "Sin categoría";
  document.getElementById("ficha-nombre").textContent = prod.nombre;
  document.getElementById("ficha-codigo").textContent = `#${prod.codigo}`;
  document.getElementById("ficha-precio").textContent = pesos(prod.precio_venta);

  // Precio por paquete cerrado
  const paquete = document.getElementById("ficha-paquete");
  if (prod.unidades_paquete && prod.precio_paquete) {
    const unit = prod.precio_paquete / prod.unidades_paquete;
    paquete.textContent = `📦 Pack x${prod.unidades_paquete}: ${pesos(prod.precio_paquete)} (${pesos(unit)} c/u)`;
  } else {
    paquete.textContent = "";
  }

  // Stock, vencimiento y proveedor
  const bajoStock = prod.stock <= prod.stock_minimo;
  const dias = diasHastaVencimiento(prod.vencimiento);
  const alertaVence = dias !== null && dias <= 15;

  let datos = `
    <div class="ficha-dato ${bajoStock ? "alerta-stock" : ""}">
      <span>Stock</span>
      <strong>${esc(prod.stock)} un.${bajoStock ? " ⚠️" : ""}</strong>
    </div>
    <div class="ficha-dato ${alertaVence ? "alerta-vence" : ""}">
      <span>Vencimiento</span>
      <strong>${esc(textoVencimiento(prod.vencimiento))}</strong>
    </div>`;
  if (prod.proveedor) {
    datos += `
    <div class="ficha-dato ancho">
      <span>Proveedor / Notas</span>
      <strong>${esc(prod.proveedor)}</strong>
    </div>`;
  }
  document.getElementById("ficha-datos").innerHTML = datos;

  // Costo y ganancia (plegado, para que no quede a la vista del cliente)
  const costos = document.getElementById("ficha-costos-detalle");
  if (prod.costo > 0) {
    const ganancia = prod.precio_venta - prod.costo;
    const porc = ((ganancia / prod.costo) * 100).toFixed(1);
    costos.innerHTML = `
      <p>Costo: <strong>${pesos(prod.costo)}</strong></p>
      <p>Ganancia por unidad: <strong>${pesos(ganancia)} (${porc}%)</strong></p>
      <p>Stock mínimo de alerta: <strong>${esc(prod.stock_minimo)} un.</strong></p>`;
  } else {
    costos.innerHTML = `<p>Este producto no tiene costo cargado.</p>`;
  }
  document.querySelector(".ficha-costos").open = false;

  modalFicha.classList.remove("oculto");
}

function cerrarFicha() {
  modalFicha.classList.add("oculto");
  fichaProductoId = null;
}

document.getElementById("btn-cerrar-ficha").addEventListener("click", cerrarFicha);

// Tocar el fondo oscuro también cierra la ficha
modalFicha.addEventListener("click", (e) => {
  if (e.target === modalFicha) cerrarFicha();
});

document.getElementById("btn-editar-ficha").addEventListener("click", () => {
  // Se toma la versión más reciente por si se sincronizó mientras estaba abierta
  const prod = productosCache.find((p) => p.id === fichaProductoId);
  cerrarFicha();
  if (prod) {
    abrirFormularioEditar(prod);
  } else {
    alert("Este producto ya no existe (puede que lo hayan borrado desde otro dispositivo).");
  }
});

// Busca un código exacto: si existe abre la ficha, si no ofrece cargarlo
function consultarCodigo(codigo) {
  codigo = String(codigo).trim();
  if (!codigo) return;
  const existente = productosCache.find((p) => p.codigo === codigo);
  if (existente) {
    abrirFicha(existente);
    return;
  }
  cerrarFicha();
  inputBuscar.value = codigo;
  renderizarLista();
  if (confirm(`El código ${codigo} no está registrado. ¿Quieres cargarlo ahora?`)) {
    abrirFormularioNuevo(codigo);
  }
}

// Enter en el buscador (lo usa el lector USB cuando el cursor está en el buscador)
inputBuscar.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const valor = inputBuscar.value.trim();
  if (!valor) return;

  const exacto = productosCache.find((p) => p.codigo === valor);
  const filtrados = obtenerFiltrados();

  if (exacto || filtrados.length === 1) {
    // Se limpia el buscador para que el próximo escaneo empiece de cero
    inputBuscar.value = "";
    inputBuscar.blur();
    renderizarLista();
    abrirFicha(exacto || filtrados[0]);
  } else if (filtrados.length === 0 && /^\d{6,}$/.test(valor)) {
    // Parece un código de barras que no está cargado
    consultarCodigo(valor);
  }
});

// Lector USB sin tocar nada: el lector "escribe" el código muy rápido y aprieta Enter.
// Si nadie está escribiendo en un campo, se juntan esas teclas y se abre la ficha.
let bufferEscaner = "";
let ultimaTecla = 0;

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !modalFicha.classList.contains("oculto")) {
    cerrarFicha();
    return;
  }

  const el = document.activeElement;
  const escribiendoEnCampo = el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
  const formularioAbierto = !modalProducto.classList.contains("oculto");
  const camaraAbierta = !modalCamara.classList.contains("oculto");
  if (escribiendoEnCampo || formularioAbierto || camaraAbierta) return;

  const ahora = Date.now();
  if (ahora - ultimaTecla > 100) bufferEscaner = ""; // una persona escribe más lento que el lector
  ultimaTecla = ahora;

  if (e.key === "Enter") {
    if (bufferEscaner.length >= 4) {
      e.preventDefault();
      consultarCodigo(bufferEscaner);
    }
    bufferEscaner = "";
    return;
  }

  if (e.key.length === 1) bufferEscaner += e.key;
});

// ==========================================
// 7. CONTROL DE CONEXIÓN Y SINCRONIZACIÓN
// ==========================================
async function actualizarEstadoRed() {
  const badgeRed = document.getElementById("badge-red");
  const badgePend = document.getElementById("badge-pendientes");
  const pendientes = (await obtenerPendientesSync()).length;

  if (navigator.onLine) {
    badgeRed.textContent = sincronizando ? "↻ Subiendo..." : "● Online";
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

window.addEventListener("online", () => {
  actualizarEstadoRed();
  sincronizarTodo();
});

window.addEventListener("offline", actualizarEstadoRed);

async function recargarDatos() {
  productosCache = await obtenerTodosProductos();
  renderizarLista();
  await actualizarEstadoRed();
}

(async function init() {
  await iniciarDB();
  await recargarDatos();
  if (navigator.onLine) {
    await sincronizarTodo();
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  // Revisar cambios cada 5 segundos si hay internet y no está editando un formulario
  setInterval(async () => {
    const editandoProducto = !modalProducto.classList.contains("oculto");
    const usandoCamara = !modalCamara.classList.contains("oculto");
    if (navigator.onLine && !editandoProducto && !usandoCamara) {
      await sincronizarTodo();
    }
  }, 5000);

  // Actualizar al volver a mirar la pestaña o ventana
  document.addEventListener("visibilitychange", async () => {
    if (!document.hidden && navigator.onLine) {
      await sincronizarTodo();
    }
  });

  window.addEventListener("focus", async () => {
    if (navigator.onLine) {
      await sincronizarTodo();
    }
  });
})();