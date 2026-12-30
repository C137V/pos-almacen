// ==========================================
// TIEMPO LÍMITE PARA HABLAR CON SUPABASE
// Si el celular o la compu estuvieron dormidos, a veces un pedido queda
// colgado para siempre y la app deja de actualizarse. Con esto, si en
// 25 segundos no hay respuesta, se corta y se trata como "sin conexión"
// (se reintenta solo a los pocos segundos).
// ==========================================
(() => {
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = (url, opciones = {}) => {
    const texto = typeof url === "string" ? url : url?.url || "";
    const esSupabase = /supabase\.co/.test(texto) && !/\/storage\//.test(texto);
    if (!esSupabase || opciones.signal || opciones.keepalive) return fetchOriginal(url, opciones);
    const control = new AbortController();
    const reloj = setTimeout(() => control.abort(), 25000);
    return fetchOriginal(url, { ...opciones, signal: control.signal })
      .catch((err) => {
        if (err?.name === "AbortError") throw new TypeError("El servidor no respondió a tiempo");
        throw err;
      })
      .finally(() => clearTimeout(reloj));
  };
})();

// ==========================================
// CONFIGURACIÓN SUPABASE
// ==========================================
// Las columnas boton_rapido, costo_paquete y unidades_compra existen recién después del script 15
let hayColumnasScript15 = localStorage.getItem("pos_columnas_15") === "si";
function marcarColumnasScript15() {
  if (!hayColumnasScript15) localStorage.setItem("pos_columnas_15", "si");
  hayColumnasScript15 = true;
}

// La columna precio_sugerido existe recién después del script 24
let hayPrecioSugerido = localStorage.getItem("pos_col_sugerido") === "si";
function marcarPrecioSugerido() {
  if (!hayPrecioSugerido) localStorage.setItem("pos_col_sugerido", "si");
  hayPrecioSugerido = true;
}

// ---------- Volver a la app (celular): sincroniza y busca versión nueva ----------
let registroSW = null;
let ocultaDesde = 0;
let recargaPendiente = false;

function hayAlgoAMedioHacer() {
  const ventanaAbierta = [...document.querySelectorAll(".modal")].some((m) => !m.classList.contains("oculto"));
  return ventanaAbierta || (typeof resolverDialogo !== "undefined" && resolverDialogo);
}

function recargarCuandoSeaSeguro() {
  if (!hayAlgoAMedioHacer()) { location.reload(); return; }
  if (recargaPendiente) return;
  recargaPendiente = true;
  const espera = setInterval(() => {
    if (!hayAlgoAMedioHacer()) { clearInterval(espera); location.reload(); }
  }, 2000);
}

const PAUSA_LARGA = 10 * 60 * 1000; // 10 minutos

// ==========================================
// VOLVER A LA APP DESPUÉS DE UN RATO LARGO = COMO ABRIRLA DE NUEVO
// Si la app estuvo cerrada, minimizada o la compu/celular dormidos más de
// 10 minutos, al volver se recarga entera y pide el PIN (lo mismo que
// refrescarla a mano). El ticket a medio hacer queda guardado igual.
// ==========================================
let ultimaVezViva = Date.now();
let recargandoPorPausa = false;

function volvioDespuesDeUnRato() {
  const ahora = Date.now();
  const dormida = ahora - ultimaVezViva;
  const oculta = ocultaDesde ? ahora - ocultaDesde : 0;
  return Math.max(dormida, oculta) > PAUSA_LARGA;
}

function recargarComoNueva() {
  if (recargandoPorPausa || !sesion) return;
  recargandoPorPausa = true;
  try { sessionStorage.removeItem(CLAVE_APP_ABIERTA); } catch {} // así pide el PIN
  location.reload();
}

function alVolver() {
  if (volvioDespuesDeUnRato()) { recargarComoNueva(); return true; }
  ultimaVezViva = Date.now();
  ocultaDesde = 0;
  return false;
}

// Mientras está a la vista, se marca "viva" cada 15 segundos.
// Si un tic llega muy tarde, es que estuvo dormida.
setInterval(() => {
  if (document.hidden) return;
  if (!alVolver()) ultimaVezViva = Date.now();
}, 15000);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) { ocultaDesde = Date.now(); ultimaVezViva = Date.now(); return; }
  if (alVolver()) return;
  // Volvió enseguida: datos al día y buscar versión nueva
  if (sesion && navigator.onLine && typeof sincronizarTodo === "function") sincronizarTodo();
  if (registroSW && navigator.onLine) registroSW.update().catch(() => {});
});
document.addEventListener("resume", alVolver); // el sistema la había congelado
window.addEventListener("focus", () => {
  if (alVolver()) return;
  if (registroSW && navigator.onLine) registroSW.update().catch(() => {});
});
["pointerdown", "keydown"].forEach((ev) => window.addEventListener(ev, () => { alVolver(); }, { capture: true, passive: true }));

// Buscar versión nueva cada 10 minutos
setInterval(() => { if (registroSW && navigator.onLine) registroSW.update().catch(() => {}); }, PAUSA_LARGA);

window.addEventListener("pageshow", (e) => {
  // Abierta desde la memoria del navegador (no desde cero): tratarla como recién abierta
  if (e.persisted) { recargarComoNueva(); }
});

// Marca de "la app está abierta" en esta pestaña: se borra sola al cerrar la pestaña o la app
const CLAVE_APP_ABIERTA = "pos_app_abierta";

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
let sincronizandoDesde = 0;

// A veces el celular, al abrir la app "en frío", se traba abriendo esta base
// y no contesta nunca. Si en 5 segundos no abrió, se avisa para recargar sola.
function iniciarDB() {
  return new Promise((resolve, reject) => {
    let terminado = false;
    const espera = setTimeout(() => {
      if (terminado) return;
      terminado = true;
      reject(new Error("base-trabada"));
    }, 5000);
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      clearTimeout(espera);
      reject(err);
      return;
    }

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
      const base = e.target.result;
      if (terminado) { base.close(); return; } // llegó tarde: ya se está recargando
      terminado = true;
      clearTimeout(espera);
      db = base;
      db.onversionchange = () => db.close();
      resolve(db);
    };

    request.onerror = (e) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(espera);
      reject(e.target.error);
    };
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
      usuario_id: sesion?.user?.id || null,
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

// completa = true: lo que no vino de la nube se borra del dispositivo.
// completa = false (solo cambios): se borran únicamente los ids de "borrados".
function guardarProductosRemotosEnLocal(productosRemotos, { completa = true, borrados = [] } = {}) {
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
      for (const id of borrados) {
        if (!idsPendientes.has(id)) storeProd.delete(id);
      }
      if (completa && productosRemotos.length > 0) {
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
          proveedor_id: rem.proveedor_id || null,
          venta_por_peso: !!rem.venta_por_peso,
          boton_rapido: !!rem.boton_rapido,
          costo_paquete: rem.costo_paquete ?? null,
          unidades_compra: rem.unidades_compra ?? null,
          precio_sugerido: rem.precio_sugerido == null ? null : Number(rem.precio_sugerido),
          precio_anterior: rem.precio_anterior == null ? null : Number(rem.precio_anterior),
          precio_cambiado_en: rem.precio_cambiado_en || null,
          ...(("precio_sugerido" in rem) ? (marcarPrecioSugerido(), {}) : {}),
          ...(("boton_rapido" in rem) ? (marcarColumnasScript15(), {}) : {}),
          notas: rem.notas || "",
          foto_url: rem.foto_url || null,
          foto: rem.foto_url || null,
          actualizado_en: rem.actualizado_en || new Date().toISOString(),
          creado_en: rem.creado_en || null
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

// Borra un producto solo de este dispositivo (sin mandar nada a la nube)
function borrarProductoLocal(id) {
  return new Promise((resolve) => {
    const tx = db.transaction("productos", "readwrite");
    tx.objectStore("productos").delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

function limpiarDatosLocales() {
  return new Promise((resolve) => {
    const tx = db.transaction(["productos", "cola_sincronizacion"], "readwrite");
    tx.objectStore("productos").clear();
    tx.objectStore("cola_sincronizacion").clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// ==========================================
// 1b. SESIÓN Y PERMISOS
// ==========================================
const CLAVE_SESION = "pos_sesion";
const CLAVE_PERFIL = "pos_perfil";
let sesion = null;   // { access_token, refresh_token, expires_at, user: { id, email } }
let perfil = null;   // fila de la tabla "perfiles"
let permisos = {};

class ErrorPermiso extends Error {}
class ErrorSesion extends Error {}

function leerJSONGuardado(clave) {
  try { return JSON.parse(localStorage.getItem(clave)); } catch { return null; }
}

function guardarSesion(nueva) {
  sesion = nueva;
  if (nueva) localStorage.setItem(CLAVE_SESION, JSON.stringify(nueva));
  else localStorage.removeItem(CLAVE_SESION);
  if (nueva && typeof actualizarSesionGuardada === "function") actualizarSesionGuardada(nueva);
}

function guardarPerfil(nuevo) {
  perfil = nuevo;
  if (nuevo) localStorage.setItem(CLAVE_PERFIL, JSON.stringify(nuevo));
  else localStorage.removeItem(CLAVE_PERFIL);
  calcularPermisos();
  if (nuevo && typeof actualizarPerfilGuardado === "function") actualizarPerfilGuardado(nuevo);
}

function calcularPermisos() {
  const p = perfil;
  const activo = !!(p && p.activo);
  const dueno = activo && (p.rol === "dueno" || p.rol === "socio");
  permisos = {
    activo,
    dueno,
    principal: activo && p.rol === "dueno", // solo él da y quita permisos
    socio: activo && p.rol === "socio",
    crear: dueno || (activo && !!p.puede_crear),
    stock: dueno || (activo && !!p.puede_stock),
    precios: dueno || (activo && !!p.puede_precios),
    costos: dueno || (activo && !!p.puede_ver_costos),
    borrar: dueno || (activo && !!p.puede_borrar),
    pedidos: dueno || (activo && !!p.puede_pedidos),
    caja: dueno || (activo && p.puede_caja !== false),
    sobres: dueno || (activo && p.puede_sobres === true)
  };
}

function sesionDesdeRespuesta(d) {
  return {
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
    user: { id: d.user?.id, email: d.user?.email }
  };
}

function traducirErrorAuth(d) {
  const original = d.msg || d.error_description || d.message || d.error || "";
  const m = original.toLowerCase();
  if (m.includes("invalid login")) return "Email o contraseña incorrectos.";
  if (m.includes("already registered") || m.includes("already been registered")) return "Ese email ya tiene una cuenta. Usá \"Ingresar\".";
  if (m.includes("password should") || m.includes("weak")) return "La contraseña debe tener al menos 6 caracteres.";
  if (m.includes("email not confirmed")) return "Falta confirmar el email: revisá tu correo.";
  if (m.includes("signups not allowed") || m.includes("signup is disabled")) return "La creación de cuentas está desactivada.";
  if (m.includes("rate limit")) return "Demasiados intentos. Esperá unos minutos.";
  return original || "Ocurrió un error. Probá de nuevo.";
}

async function pedirAuth(ruta, cuerpo) {
  const resp = await fetch(`${SUPABASE_URL}/auth/v1/${ruta}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo)
  });
  const datos = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(traducirErrorAuth(datos));
  return datos;
}

async function iniciarSesion(email, clave) {
  const d = await pedirAuth("token?grant_type=password", { email, password: clave });
  guardarSesion(sesionDesdeRespuesta(d));
}

// Devuelve true si quedó con la sesión iniciada (si Supabase pide confirmar email, devuelve false)
async function registrarse(nombre, email, clave) {
  const d = await pedirAuth("signup", { email, password: clave, data: { nombre } });
  if (d.access_token) {
    guardarSesion(sesionDesdeRespuesta(d));
    return true;
  }
  return false;
}

// El "pase" de Supabase dura 1 hora; se renueva solo antes de que venza
async function renovarSesionSiHaceFalta() {
  if (!sesion || !navigator.onLine) return;
  const ahora = Date.now() / 1000;
  if (sesion.expires_at - ahora > 120) return;
  try {
    const d = await pedirAuth("token?grant_type=refresh_token", { refresh_token: sesion.refresh_token });
    guardarSesion(sesionDesdeRespuesta(d));
  } catch (err) {
    if (err instanceof TypeError) return; // sin conexión: se reintenta después
    // El pase ya no sirve (por ejemplo, el dueño borró la cuenta): volver a ingresar
    await salirSinPreguntar("Tu sesión venció. Ingresá de nuevo.");
    throw new ErrorSesion("Sesión vencida");
  }
}

async function cargarPerfil() {
  const resp = await fetch(
    `${SUPABASE_URL}/rest/v1/perfiles?id=eq.${encodeURIComponent(sesion.user.id)}&select=*`,
    { headers: headersSupabase() }
  );
  if (resp.status === 401) {
    sesion.expires_at = 0; // forzar renovación en el próximo intento
    throw new ErrorSesion("Sesión vencida");
  }
  if (!resp.ok) throw new Error(`Error leyendo perfil: ${await resp.text()}`);
  const filas = await resp.json();
  guardarPerfil(filas[0] || null);
}

// ==========================================
// 2. SINCRONIZACIÓN CON SUPABASE + STORAGE
// ==========================================
function headersSupabase(extra = {}) {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${sesion?.access_token || SUPABASE_ANON_KEY}`,
    ...extra
  };
}

// Convierte una respuesta con error en el tipo de error que corresponde
async function lanzarErrorRespuesta(resp, contexto) {
  const texto = await resp.text();
  let datos = {};
  try { datos = JSON.parse(texto); } catch {}
  if (resp.status === 401 && /jwt/i.test(texto)) {
    if (sesion) sesion.expires_at = 0;
    throw new ErrorSesion("Sesión vencida");
  }
  if (resp.status === 401 || resp.status === 403 || datos.code === "42501" ||
      datos.code === "P0001" || /row-level security/i.test(texto)) {
    const msg = datos.code === "P0001" && datos.message ? datos.message : "No tenés permiso para hacer ese cambio";
    throw new ErrorPermiso(msg);
  }
  throw new Error(`${contexto}: ${texto}`);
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

  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error subiendo foto");

  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET_FOTOS}/${rutaArchivo}?t=${Date.now()}`;
}

async function upsertProductoSupabase(producto) {
  let fotoUrlFinal = producto.foto_url || null;

  // La foto solo la cambia quien puede cargar/editar datos del producto
  if (permisos.crear) {
    if (producto.foto && producto.foto.startsWith("data:image/")) {
      fotoUrlFinal = await subirFotoStorage(producto.id, producto.foto);
    } else if (!producto.foto) {
      fotoUrlFinal = null;
    }
  }

  const datosBasicos = {
    ...(hayColumnasScript15 ? { boton_rapido: !!producto.boton_rapido } : {}),
    codigo: producto.codigo,
    nombre: producto.nombre,
    categoria: producto.categoria || "Almacén",
    proveedor_id: producto.proveedor_id || null,
    venta_por_peso: !!producto.venta_por_peso,
    notas: producto.notas || "",
    foto_url: fotoUrlFinal
  };
  const datosPrecios = {
    ...(hayColumnasScript15 ? { costo_paquete: producto.costo_paquete ?? null, unidades_compra: producto.unidades_compra ?? null } : {}),
    ...(hayPrecioSugerido ? { precio_sugerido: producto.precio_sugerido ?? null } : {}),
    costo: producto.costo ?? 0,
    margen: producto.margen ?? 30,
    precio_venta: producto.precio_venta ?? 0,
    unidades_paquete: producto.unidades_paquete ?? null,
    precio_paquete: producto.precio_paquete ?? null
  };
  const datosStock = {
    stock: producto.stock ?? 0,
    stock_minimo: producto.stock_minimo ?? 5,
    vencimiento: producto.vencimiento || null
  };
  const actualizado_en = producto.actualizado_en || new Date().toISOString();

  // 1) Si el producto ya existe: se mandan SOLO los datos que esta persona puede cambiar
  const cambios = { actualizado_en };
  if (permisos.crear) Object.assign(cambios, datosBasicos);
  if (permisos.precios) Object.assign(cambios, datosPrecios);
  if (permisos.stock) Object.assign(cambios, datosStock);

  const resp = await fetch(`${SUPABASE_URL}/rest/v1/productos?id=eq.${encodeURIComponent(producto.id)}`, {
    method: "PATCH",
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
    body: JSON.stringify(cambios)
  });
  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando producto");
  const actualizados = await resp.json();

  // 2) Si no existía en la nube: es un producto nuevo y se manda completo
  if (actualizados.length === 0) {
    const fila = { id: producto.id, ...datosBasicos, ...datosPrecios, ...datosStock, actualizado_en };
    const resp2 = await fetch(`${SUPABASE_URL}/rest/v1/productos`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal" }),
      body: JSON.stringify(fila)
    });
    if (!resp2.ok) await lanzarErrorRespuesta(resp2, "Error creando producto");
  }

  // Guarda la URL de la foto en local para no re-subir la misma foto cada vez
  if (fotoUrlFinal && permisos.crear) {
    await actualizarFotoLocal(producto.id, fotoUrlFinal);
  }
}

async function eliminarProductoSupabase(idProducto) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/productos?id=eq.${encodeURIComponent(idProducto)}`, {
    method: "DELETE",
    headers: headersSupabase()
  });

  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error eliminando en Supabase");
}

async function descargarProductosSupabase() {
  const TAM_PAGINA = 500;
  let todos = [];
  for (let desde = 0; ; desde += TAM_PAGINA) {
    const resp = await fetch(
      `${SUPABASE_URL}/rest/v1/productos?select=*&order=id.asc&limit=${TAM_PAGINA}&offset=${desde}`,
      { headers: headersSupabase() }
    );
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error descargando productos");
    const pagina = await resp.json();
    todos = todos.concat(pagina);
    if (pagina.length < TAM_PAGINA) break;
  }
  return todos;
}

// ---- Bajar productos: completo (al abrir y cada 10 min) o solo lo que cambió ----
const CLAVE_ULTIMA_MARCA = "pos_ultima_marca";
const CADA_CUANTO_COMPLETA = 10 * 60 * 1000;
let ultimaCompleta = 0;
let nubeSoportaCambios = true; // false si todavía no se corrió el script 6

function guardarMarca(filas, campo) {
  let marca = localStorage.getItem(CLAVE_ULTIMA_MARCA) || "";
  for (const f of filas) if (f[campo] && f[campo] > marca) marca = f[campo];
  if (marca) localStorage.setItem(CLAVE_ULTIMA_MARCA, marca);
}

// Devuelve true si llegó algo nuevo
async function bajarProductos() {
  const marca = localStorage.getItem(CLAVE_ULTIMA_MARCA);
  const tocaCompleta = !marca || !nubeSoportaCambios || Date.now() - ultimaCompleta > CADA_CUANTO_COMPLETA;

  if (tocaCompleta) {
    const remotos = await descargarProductosSupabase();
    await guardarProductosRemotosEnLocal(remotos, { completa: true });
    ultimaCompleta = Date.now();
    if (remotos.length && remotos[0].modificado_en === undefined) nubeSoportaCambios = false;
    else guardarMarca(remotos, "modificado_en");
    return true;
  }

  // Margen de 2 minutos hacia atrás por si algún cambio se guardó con demora
  const desde = new Date(new Date(marca).getTime() - 2 * 60 * 1000).toISOString();
  const q = encodeURIComponent(desde);
  const [resp, respB] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/productos?select=*&modificado_en=gt.${q}&order=modificado_en.asc&limit=1000`, {
      headers: headersSupabase()
    }),
    fetch(`${SUPABASE_URL}/rest/v1/productos_borrados?select=id,borrado_en&borrado_en=gt.${q}`, {
      headers: headersSupabase()
    })
  ]);
  if (resp.status === 400 || respB.status === 404) {
    nubeSoportaCambios = false; // falta el script 6: se sigue bajando todo
    return bajarProductos();
  }
  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error descargando cambios");
  if (!respB.ok) await lanzarErrorRespuesta(respB, "Error descargando borrados");
  const cambios = await resp.json();
  const borrados = await respB.json();
  if (cambios.length >= 1000) {
    ultimaCompleta = 0; // muchos cambios juntos: mejor bajar todo
    return bajarProductos();
  }
  await guardarProductosRemotosEnLocal(cambios, { completa: false, borrados: borrados.map((b) => b.id) });
  guardarMarca(cambios, "modificado_en");
  guardarMarca(borrados, "borrado_en");
  return cambios.length > 0 || borrados.length > 0;
}

// Para después de una carga grande (Excel): baja todo de nuevo
async function forzarSincronizacionCompleta() {
  ultimaCompleta = 0;
  for (let i = 0; i < 40 && sincronizando; i++) await new Promise((r) => setTimeout(r, 250));
  await sincronizarTodo();
}

async function sincronizarTodo() {
  // Si una sincronización quedó trabada más de 1 minuto, se larga otra igual
  if (sincronizando && Date.now() - sincronizandoDesde < 60000) return;
  if (!navigator.onLine) return;
  if (!SUPABASE_URL || SUPABASE_ANON_KEY.includes("PEGA_AQUI")) return;
  if (!sesion || !permisos.activo) return;

  sincronizando = true;
  sincronizandoDesde = Date.now();
  try {
    // 0. Renovar el pase si está por vencer y releer permisos (por si el dueño los cambió)
    await renovarSesionSiHaceFalta();
    if (!sesion) return;
    const permisosAntes = JSON.stringify(permisos);
    await cargarPerfil();
    if (!permisos.activo) {
      mostrarPantallaPendiente();
      return;
    }
    if (JSON.stringify(permisos) !== permisosAntes) {
      aplicarPermisosUI();
      avisar("Tus permisos cambiaron.");
    }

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
      // Cambio hecho por otra persona en esta computadora: se sube cuando ella entre
      if (op.usuario_id && op.usuario_id !== sesion.user.id) continue;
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
        // Sin conexión o pase vencido: cortar y reintentar en la próxima sincronización
        if (err instanceof TypeError || err instanceof ErrorSesion) break;
        // Sin permiso: ese cambio se descarta y se vuelve a lo que hay en la nube
        if (err instanceof ErrorPermiso) {
          await eliminarPendienteSync(op.op_id);
          avisar(`No se guardó "${op.datos.nombre}": ${err.message}.`);
          continue;
        }
        // Otra persona cargó ese mismo código antes: queda el suyo y este se descarta
        if (/23505|duplicate key|already exists|productos_codigo/i.test(err.message)) {
          await eliminarPendienteSync(op.op_id);
          await borrarProductoLocal(op.datos.id);
          ultimaCompleta = 0; // traer el producto de la otra persona
          avisar(`El código ${op.datos.codigo} ya lo había cargado otra persona: quedó ese.`);
          continue;
        }
        // Error del servidor para este producto: reintentar más tarde, seguir con los demás
        await registrarFalloPendiente(op, err);
      }
    }

    // 2. Descargar catálogo actualizado desde Supabase
    const huboNovedades = await bajarProductos();

    // 3. Proveedores y pedidos (si falla, no frena lo demás)
    try {
      await bajarCategorias().catch(() => {});
      await descargarProveedores();
      if (permisos.costos && typeof sincronizarPreciosProv === "function") await sincronizarPreciosProv().catch(() => {});
      if (typeof sincronizarFaltantes === "function") await sincronizarFaltantes().catch(() => {});
      if (typeof sincronizarOfertas === "function") await sincronizarOfertas().catch(() => {});
      if (permisos.dueno && typeof sincronizarAvisos === "function") await sincronizarAvisos().catch(() => {});
      if (permisos.pedidos) await sincronizarPedidos();
      if (permisos.caja) {
        await sincronizarCaja();
        await sincronizarFiados();
        if (typeof sincronizarSobres === "function") await sincronizarSobres().catch(() => {});
        if (typeof sincronizarEspeciales === "function") await sincronizarEspeciales().catch(() => {});
        if (typeof sincronizarTarjetas === "function") await sincronizarTarjetas().catch(() => {});
        if (permisos.dueno && vistaActual === "personal" && typeof sincronizarPersonal === "function") await sincronizarPersonal().catch(() => {});
      }
    } catch (err) {
      if (err instanceof TypeError) throw err;
      console.warn("Proveedores/pedidos:", err.message);
    }

    // Solo se redibuja la lista si algo cambió (así no "salta" mientras se mira)
    if (huboNovedades || pendientes.length > 0) {
      productosCache = await obtenerTodosProductos();
      if (typeof renderizarTicket === "function") renderizarTicket();
      renderizarLista();
    }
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
    dialogo({ icono: "🖼️", titulo: "No se pudo usar esa foto", texto: "Probá con otra imagen.", soloAceptar: true });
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
  const unid = parseFloat(inputUnidadesPaquete.value) || 0;
  const precioPaq = parseFloat(inputPrecioPaquete.value) || 0;
  const precioUnit = parseFloat(inputPrecioVenta.value) || 0;

  if (unid > 0 && precioPaq > 0) {
    const unitarioEnPaquete = precioPaq / unid;
    let extra = "";
    if (precioUnit > 0) {
      const ahorro = ((1 - unitarioEnPaquete / precioUnit) * 100).toFixed(1);
      extra = ahorro > 0 ? ` (${ahorro}% más barato que suelto)` : "";
    }
    resumenPaquete.textContent = `${ventaPorPesoForm ? "Cada kg" : "Cada unidad"} en el paquete queda a $${unitarioEnPaquete.toFixed(2)}${extra}`;
  } else {
    resumenPaquete.textContent = "";
  }
}

// Costo del paquete ÷ lo que trae = costo de cada unidad (o de cada kilo)
const inputCostoPaquete = document.getElementById("costo_paquete");
const inputUnidadesCompra = document.getElementById("unidades_compra");
const resumenCompra = document.getElementById("resumen-compra");

function actualizarTextoCompra() {
  const total = parseFloat(inputCostoPaquete.value) || 0;
  const cant = parseFloat(inputUnidadesCompra.value) || 0;
  const unidad = ventaPorPesoForm ? "kilo" : "unidad";
  resumenCompra.textContent = total > 0 && cant > 0
    ? `= cada ${unidad} te cuesta ${pesos(total / cant)}`
    : "";
}

function calcularDesdePaquete() {
  const total = parseFloat(inputCostoPaquete.value) || 0;
  const cant = parseFloat(inputUnidadesCompra.value) || 0;
  if (total > 0 && cant > 0) {
    inputCosto.value = (Math.round((total / cant) * 100) / 100).toString();
    calcularDesdeCostoOMargen();
  }
  actualizarTextoCompra();
}
inputCostoPaquete.addEventListener("input", calcularDesdePaquete);
inputUnidadesCompra.addEventListener("input", calcularDesdePaquete);
// Si se escribe el costo a mano, se olvida el cálculo por paquete
inputCosto.addEventListener("input", () => {
  if (inputCostoPaquete.value || inputUnidadesCompra.value) {
    inputCostoPaquete.value = "";
    inputUnidadesCompra.value = "";
    actualizarTextoCompra();
  }
});

inputCosto.addEventListener("input", calcularDesdeCostoOMargen);
inputMargen.addEventListener("input", calcularDesdeCostoOMargen);
inputPrecioVenta.addEventListener("input", calcularDesdePrecioVenta);

// Precio sugerido por la marca: solo un dato, se compara con el nuestro
function compararConSugerido() {
  const sug = parseFloat(document.getElementById("precio_sugerido").value);
  const nuestro = parseFloat(inputPrecioVenta.value);
  const txt = document.getElementById("texto-sugerido");
  if (!(sug > 0) || !(nuestro > 0)) { txt.textContent = ""; return; }
  const dif = Math.round((nuestro - sug) * 100) / 100;
  txt.textContent = dif === 0 ? "Tu precio es igual al sugerido."
    : `Tu precio está ${pesos(Math.abs(dif))} ${dif > 0 ? "por encima" : "por debajo"} del sugerido.`;
}
document.getElementById("precio_sugerido").addEventListener("input", compararConSugerido);
inputPrecioVenta.addEventListener("input", compararConSugerido);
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
    dialogo({
      icono: "📷",
      titulo: "No se pudo abrir la cámara",
      texto: "Revisá que el navegador tenga permiso para usar la cámara.",
      soloAceptar: true
    });
    console.warn(err);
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

  if (modoEscaneo === "ticket") {
    agregarCodigoAlTicket(codigo);
  } else if (modoEscaneo === "buscar") {
    consultarCodigo(codigo);
  } else {
    bip("ok");
    if (existente) {
      avisar(`Ese código ya es de "${existente.nombre}": se abrió para editarlo.`);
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

// Bloquea o esconde campos del formulario según lo que puede hacer cada persona
const CAMPOS_BASICOS = ["codigo", "btn-escanear-form", "foto-producto", "btn-quitar-foto", "nombre", "categoria", "proveedor_id", "notas", "boton_rapido"];

const CAMPOS_PRECIOS = ["costo_paquete", "unidades_compra", "costo", "margen", "precio_venta", "precio_sugerido", "unidades_paquete", "precio_paquete"];
const CAMPOS_STOCK = ["stock", "stock_minimo", "vencimiento"];

function aplicarPermisosFormulario(esNuevo) {
  // Al cargar un producto nuevo se completa todo; al editar, solo lo permitido
  const basicos = esNuevo || permisos.crear;
  const precios = esNuevo || permisos.precios;
  const stock = esNuevo || permisos.stock;
  CAMPOS_BASICOS.forEach((id) => (document.getElementById(id).disabled = !basicos));
  CAMPOS_PRECIOS.forEach((id) => (document.getElementById(id).disabled = !precios));
  CAMPOS_STOCK.forEach((id) => (document.getElementById(id).disabled = !stock));
  document.querySelectorAll("#selector-venta button").forEach((b) => (b.disabled = !basicos));

  // Costo, % y ganancia solo a la vista de quien tiene permiso
  const verCostos = permisos.costos;
  document.getElementById("costo").closest(".campo").classList.toggle("oculto", !verCostos);
  document.getElementById("margen").closest(".campo").classList.toggle("oculto", !verCostos);
  document.getElementById("bloque-compra").classList.toggle("oculto", !verCostos);
  document.getElementById("resumen-ganancia").classList.toggle("oculto", !verCostos);
}

// "Se vende por": Unidad o Kilo. Cambia los textos del formulario.
let ventaPorPesoForm = false;

function setearVentaPorPeso(porPeso) {
  ventaPorPesoForm = porPeso;
  document.querySelectorAll("#selector-venta button").forEach((b) =>
    b.classList.toggle("activo", (b.dataset.peso === "true") === porPeso)
  );
  const u = porPeso ? "kg" : "unidad";
  document.getElementById("titulo-precios").textContent = `Precios y Ganancia (por ${u})`;
  document.getElementById("label-costo").textContent = porPeso ? "Costo por kg ($)" : "Precio Costo ($)";
  document.getElementById("label-precio").textContent = porPeso ? "Precio por kg ($) *" : "Precio Venta ($) *";
  document.getElementById("label-stock").textContent = porPeso ? "Stock actual (kg)" : "Stock actual (unid.)";
  document.getElementById("label-stock-minimo").textContent = porPeso ? "Mínimo alerta (kg)" : "Stock mínimo alerta";
  // Paquete cerrado: también para lo que va por kilo (ej: papas en bolsa de 2 kg)
  document.getElementById("label-unidades-paquete").textContent = porPeso ? "Kg que trae el paquete" : "Unidades por paquete/bulto";
  inputUnidadesPaquete.step = porPeso ? "0.001" : "1";
  inputUnidadesPaquete.placeholder = porPeso ? "Ej: 2" : "Ej: 12";
  actualizarTextoPaquete();
  document.getElementById("label-unidades-compra").textContent = porPeso ? "¿Cuántos kg trae?" : "¿Cuántas unidades trae?";
  actualizarTextoCompra();
}

document.querySelectorAll("#selector-venta button").forEach((b) =>
  b.addEventListener("click", () => setearVentaPorPeso(b.dataset.peso === "true"))
);

function abrirFormularioNuevo(codigoInicial = "") {
  if (!permisos.crear) {
    avisar("No tenés permiso para cargar productos nuevos.");
    return;
  }
  formProducto.reset();
  document.getElementById("texto-sugerido").textContent = "";
  setearPreviewFoto(null);
  document.getElementById("producto-id").value = "";
  document.getElementById("titulo-form").textContent = "Nuevo Producto";
  document.getElementById("margen").value = 30;
  document.getElementById("stock").value = 0;
  document.getElementById("stock_minimo").value = 5;
  document.getElementById("codigo").value = codigoInicial;
  llenarSelectorProveedores("");
  llenarSelectorCategorias("Almacén");
  document.getElementById("boton_rapido").checked = false;
  setearVentaPorPeso(false);
  document.getElementById("btn-eliminar").classList.add("oculto");
  aplicarPermisosFormulario(true);
  actualizarTextoGanancia();
  actualizarTextoPaquete();
  modalProducto.classList.remove("oculto");
  if (typeof alAbrirFormularioProducto === "function") alAbrirFormularioProducto();
}

function abrirFormularioEditar(prod) {
  document.getElementById("producto-id").value = prod.id;
  document.getElementById("titulo-form").textContent = "Editar Producto";
  document.getElementById("codigo").value = prod.codigo;
  setearPreviewFoto(prod.foto_url || prod.foto || null);
  document.getElementById("nombre").value = prod.nombre;
  llenarSelectorCategorias(prod.categoria || "Almacén");
  document.getElementById("costo").value = prod.costo || "";
  document.getElementById("margen").value = prod.margen ?? 30;
  document.getElementById("precio_venta").value = prod.precio_venta;
  document.getElementById("precio_sugerido").value = prod.precio_sugerido ?? "";
  compararConSugerido();
  inputCostoPaquete.value = prod.costo_paquete || "";
  inputUnidadesCompra.value = prod.unidades_compra || "";
  actualizarTextoCompra();
  document.getElementById("unidades_paquete").value = prod.unidades_paquete || "";
  document.getElementById("precio_paquete").value = prod.precio_paquete || "";
  document.getElementById("stock").value = prod.stock ?? 0;
  document.getElementById("stock_minimo").value = prod.stock_minimo ?? 5;
  document.getElementById("vencimiento").value = prod.vencimiento || "";
  llenarSelectorProveedores(prod.proveedor_id || "");
  document.getElementById("notas").value = prod.notas || "";
  document.getElementById("boton_rapido").checked = !!prod.boton_rapido;
  setearVentaPorPeso(!!prod.venta_por_peso);

  document.getElementById("btn-eliminar").classList.toggle("oculto", !permisos.borrar);
  aplicarPermisosFormulario(false);
  actualizarTextoGanancia();
  actualizarTextoPaquete();
  modalProducto.classList.remove("oculto");
  if (typeof alAbrirFormularioProducto === "function") alAbrirFormularioProducto();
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
    dialogo({
      icono: "⚠️",
      titulo: "Código repetido",
      texto: `Ese código ya lo tiene "${duplicado.nombre}".`,
      soloAceptar: true
    });
    return;
  }

  const producto = {
    // Con un pedacito al azar: dos celulares cargando en el mismo instante no chocan
    id: idExistente || "prod_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
    codigo,
    foto: fotoActualBase64,
    foto_url: fotoActualBase64?.startsWith("http") ? fotoActualBase64 : (fotoActualBase64 ? (anterior?.foto_url || null) : null),
    nombre: document.getElementById("nombre").value.trim(),
    categoria: document.getElementById("categoria").value,
    costo_paquete: parseFloat(inputCostoPaquete.value) || null,
    unidades_compra: parseFloat(inputUnidadesCompra.value) || null,
    costo: parseFloat(document.getElementById("costo").value) || 0,
    margen: parseFloat(document.getElementById("margen").value) || 0,
    precio_venta: parseFloat(document.getElementById("precio_venta").value) || 0,
    precio_sugerido: parseFloat(document.getElementById("precio_sugerido").value) || null,
    unidades_paquete: parseFloat(document.getElementById("unidades_paquete").value) || null,
    precio_paquete: parseFloat(document.getElementById("precio_paquete").value) || null,
    stock: parseFloat(document.getElementById("stock").value) || 0,
    stock_minimo: parseFloat(document.getElementById("stock_minimo").value) || 0,
    vencimiento: document.getElementById("vencimiento").value || null,
    proveedor_id: document.getElementById("proveedor_id").value || null,
    venta_por_peso: ventaPorPesoForm,
    boton_rapido: document.getElementById("boton_rapido").checked,
    notas: document.getElementById("notas").value.trim(),
    actualizado_en: new Date().toISOString(),
    // Fecha de alta: la pone la nube (script 19); acá solo para verlo "nuevo" enseguida
    creado_en: anterior?.creado_en || (idExistente ? null : new Date().toISOString())
  };
  // Si cambió el precio, recordarlo (para compartir "precios nuevos"); la nube lo confirma con el script 28
  if (anterior && Number(anterior.precio_venta) !== producto.precio_venta) {
    producto.precio_anterior = Number(anterior.precio_venta);
    producto.precio_cambiado_en = new Date().toISOString();
  } else if (anterior) {
    producto.precio_anterior = anterior.precio_anterior ?? null;
    producto.precio_cambiado_en = anterior.precio_cambiado_en ?? null;
  }

  await guardarProductoDB(producto, "UPSERT");
  // Comparador: anota el costo de la boleta para ese proveedor (script 31)
  if (typeof anotarPrecioDeBoleta === "function") anotarPrecioDeBoleta(producto, anterior);
  modalProducto.classList.add("oculto");
  await recargarDatos();
  sincronizarTodo();
});

document.getElementById("btn-eliminar").addEventListener("click", async () => {
  const id = document.getElementById("producto-id").value;
  const prod = productosCache.find((p) => p.id === id);
  if (!prod) return;
  const ok = await dialogo({
    icono: "🗑️",
    titulo: "¿Eliminar este producto?",
    texto: `"${prod.nombre}" se borra en todos los dispositivos.`,
    textoSi: "Eliminar",
    peligro: true
  });
  if (ok) {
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

// "Azúcar" -> "azucar": así se encuentra escriba como escriba
function sinTildes(s) {
  return String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

// Producto "nuevo": cargado en las últimas 24 horas
const HORAS_NUEVO = 24;
function esNuevo(p) {
  return !!p.creado_en && Date.now() - new Date(p.creado_en).getTime() < HORAS_NUEVO * 3600 * 1000;
}

const ORDENES_PRODUCTOS = {
  nombre: (a, b) => a.nombre.localeCompare(b.nombre, "es"),
  nuevos: (a, b) => (b.creado_en || "").localeCompare(a.creado_en || "") || ORDENES_PRODUCTOS.nombre(a, b),
  viejos: (a, b) => (a.creado_en || "0").localeCompare(b.creado_en || "0") || ORDENES_PRODUCTOS.nombre(a, b),
  modificados: (a, b) => (b.actualizado_en || "").localeCompare(a.actualizado_en || ""),
  "precio-menor": (a, b) => a.precio_venta - b.precio_venta,
  "precio-mayor": (a, b) => b.precio_venta - a.precio_venta,
  "stock-menor": (a, b) => a.stock - b.stock
};

function obtenerFiltrados() {
  const texto = sinTildes(document.getElementById("input-buscar").value.trim());
  const categoria = document.getElementById("filtro-categoria").value;
  const orden = document.getElementById("orden-productos").value;

  const lista = productosCache.filter((p) => {
    if (categoria && p.categoria !== categoria) return false;
    if (filtroActual === "nuevos" && !esNuevo(p)) return false;
    const coincideTexto =
      sinTildes(p.nombre).includes(texto) ||
      sinTildes(p.codigo).includes(texto) ||
      sinTildes(p.categoria).includes(texto) ||
      sinTildes(nombreProveedor(p.proveedor_id)).includes(texto);

    if (!coincideTexto) return false;
    if (filtroActual === "bajo-stock") return p.stock <= p.stock_minimo;
    if (filtroActual === "sin-costo") return sinCosto(p);
    if (filtroActual === "por-vencer") {
      const dias = diasHastaVencimiento(p.vencimiento);
      return dias !== null && dias <= 15;
    }
    return true;
  });
  lista.sort(ORDENES_PRODUCTOS[orden] || ORDENES_PRODUCTOS.nombre);
  // En el orden normal, los productos nuevos del día van arriba de todo
  if (orden === "nombre") lista.sort((a, b) => esNuevo(b) - esNuevo(a));
  return lista;
}

// Le falta el precio de costo (se cargó rápido, sin la boleta)
const sinCosto = (p) => !(Number(p.costo) > 0) && !(Number(p.costo_paquete) > 0);

// Lista de categorías del filtro y botón "Nuevos" (solo si hay)
function actualizarFiltrosProductos() {
  const sel = document.getElementById("filtro-categoria");
  const actual = sel.value;
  const cats = typeof categoriasParaElegir === "function" ? categoriasParaElegir() : [...new Set(productosCache.map((p) => p.categoria))].sort();
  sel.innerHTML = `<option value="">Todas las categorías</option>` +
    cats.map((c) => `<option value="${esc(c)}">${esc(c)} (${productosCache.filter((p) => p.categoria === c).length})</option>`).join("");
  sel.value = cats.includes(actual) ? actual : "";
  const nuevos = productosCache.filter(esNuevo).length;
  const btn = document.getElementById("filtro-nuevos");
  btn.classList.toggle("oculto", nuevos === 0);
  btn.textContent = `✨ Nuevos (${nuevos})`;
  if (!nuevos && filtroActual === "nuevos") document.querySelector('.filtro-btn[data-filtro="todos"]').click();
  // "Sin costo": solo para quien ve costos, y solo si falta alguno
  const faltan = permisos.costos ? productosCache.filter(sinCosto).length : 0;
  const btnCosto = document.getElementById("filtro-sin-costo");
  btnCosto.classList.toggle("oculto", faltan === 0 && filtroActual !== "sin-costo");
  btnCosto.textContent = `Sin costo (${faltan})`;
  if (typeof actualizarBotonesComparador === "function") actualizarBotonesComparador();
}

function renderizarLista() {
  actualizarFiltrosProductos();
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
            <div class="card-titulo">${esNuevo(p) ? '<span class="tag-nuevo">✨ NUEVO</span> ' : ""}${esc(p.nombre)}</div>
            <div class="card-precio">$${Number(p.precio_venta).toLocaleString("es-UY", { maximumFractionDigits: 2 })}${p.venta_por_peso ? '<small>/kg</small>' : ""}</div>
            <div class="card-codigo">#${esc(p.codigo)} • ${esc(p.categoria)}</div>
          </div>
        </div>
      </div>
      <div class="card-detalles">
        <span class="tag ${bajoStock ? "alerta-stock" : ""}">Stock: ${esc(formatoCantidad(p.stock, p))}</span>
        ${tagMayor}
        ${tagVence}
      </div>
      ${typeof etiquetaOfertaCard === "function" ? etiquetaOfertaCard(p) : ""}
    `;
    contenedor.appendChild(card);
  });
}

document.getElementById("input-buscar").addEventListener("input", renderizarLista);

document.getElementById("filtro-categoria").addEventListener("change", renderizarLista);
document.getElementById("orden-productos").addEventListener("change", renderizarLista);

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

// "12 un." o "3,5 kg" según cómo se vende el producto
function formatoCantidad(cantidad, prod) {
  const n = Number(cantidad) || 0;
  if (prod && prod.venta_por_peso) {
    return `${n.toLocaleString("es-UY", { maximumFractionDigits: 3 })} kg`;
  }
  return `${n.toLocaleString("es-UY", { maximumFractionDigits: 2 })} un.`;
}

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
  document.getElementById("ficha-precio").innerHTML =
    esc(pesos(prod.precio_venta)) + (prod.venta_por_peso ? '<small> por kg</small>' : "");

  // Precio sugerido por la marca (solo de referencia)
  const sug = document.getElementById("ficha-sugerido");
  if (prod.precio_sugerido > 0) {
    const dif = Math.round((prod.precio_venta - prod.precio_sugerido) * 100) / 100;
    sug.textContent = `Precio sugerido por la marca: ${pesos(prod.precio_sugerido)}`
      + (dif === 0 ? " (igual al nuestro)" : ` (el nuestro está ${pesos(Math.abs(dif))} ${dif > 0 ? "arriba" : "abajo"})`);
  } else {
    sug.textContent = "";
  }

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
      <strong>${esc(formatoCantidad(prod.stock, prod))}${bajoStock ? " ⚠️" : ""}</strong>
    </div>
    <div class="ficha-dato ${alertaVence ? "alerta-vence" : ""}">
      <span>Vencimiento</span>
      <strong>${esc(textoVencimiento(prod.vencimiento))}</strong>
    </div>`;
  if (prod.proveedor_id) {
    datos += `
    <div class="ficha-dato ancho">
      <span>Proveedor</span>
      <strong>${esc(nombreProveedor(prod.proveedor_id))}</strong>
    </div>`;
  }
  if (prod.notas) {
    datos += `
    <div class="ficha-dato ancho">
      <span>Notas</span>
      <strong>${esc(prod.notas)}</strong>
    </div>`;
  }
  document.getElementById("ficha-datos").innerHTML = datos;

  // Costo y ganancia (plegado, para que no quede a la vista del cliente)
  const costos = document.getElementById("ficha-costos-detalle");
  if (prod.costo > 0) {
    const ganancia = prod.precio_venta - prod.costo;
    const porc = ((ganancia / prod.costo) * 100).toFixed(1);
    costos.innerHTML = `
      <p>Costo${prod.venta_por_peso ? " por kg" : ""}: <strong>${pesos(prod.costo)}</strong></p>
      <p>Ganancia ${prod.venta_por_peso ? "por kg" : "por unidad"}: <strong>${pesos(ganancia)} (${porc}%)</strong></p>
      <p>Stock mínimo de alerta: <strong>${esc(formatoCantidad(prod.stock_minimo, prod))}</strong></p>`;
  } else {
    costos.innerHTML = `<p>Este producto no tiene costo cargado.</p>`;
  }
  const bloqueCostos = document.querySelector(".ficha-costos");
  bloqueCostos.open = false;
  bloqueCostos.classList.toggle("oculto", !permisos.costos);
  if (typeof dibujarPreciosProvFicha === "function") dibujarPreciosProvFicha(prod);

  const puedeEditar = permisos.crear || permisos.stock || permisos.precios;
  document.getElementById("btn-editar-ficha").classList.toggle("oculto", !puedeEditar);
  if (typeof alAbrirFichaOferta === "function") alAbrirFichaOferta(prod);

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
    dialogo({
      icono: "🔍",
      titulo: "Este producto ya no existe",
      texto: "Puede que lo hayan borrado desde otro dispositivo.",
      soloAceptar: true
    });
  }
});

// Busca un código exacto: si existe abre la ficha, si no ofrece cargarlo
async function consultarCodigo(codigo) {
  codigo = String(codigo).trim();
  if (!codigo) return;
  const existente = productosCache.find((p) => p.codigo === codigo);
  if (existente) {
    bip("ok");
    abrirFicha(existente);
    return;
  }
  bip("error");
  cerrarFicha();
  inputBuscar.value = codigo;
  renderizarLista();
  if (!permisos.crear) {
    avisar(`El código ${codigo} no está registrado.`);
    return;
  }
  const cargar = await dialogo({
    icono: "📦",
    titulo: "Producto no registrado",
    texto: `El código ${codigo} no está cargado. ¿Querés cargarlo ahora?`,
    textoSi: "Cargar producto",
    textoNo: "Ahora no"
  });
  if (cargar) {
    abrirFormularioNuevo(codigo);
  }
}

// Enter en el buscador (lo usa el lector USB cuando el cursor está en el buscador)
// Lector USB en el campo "Código" del formulario: bip, avisa si ya existe y pasa al nombre
document.getElementById("codigo").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault(); // que el Enter del lector no guarde el formulario
  const codigo = e.target.value.trim();
  if (!codigo) return;
  const existente = productosCache.find((p) => p.codigo === codigo && p.id !== document.getElementById("producto-id")?.value);
  if (existente) {
    bip("error");
    avisar(`Ese código ya es de "${existente.nombre}".`);
    sacudir(e.target);
    return;
  }
  bip("ok");
  document.getElementById("nombre").focus();
});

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
    if (exacto) bip("ok");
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
  const panelAbierto = !document.getElementById("modal-usuarios").classList.contains("oculto");
  if (!permisos.activo || resolverDialogo || escribiendoEnCampo || formularioAbierto || camaraAbierta || panelAbierto) return;

  const ahora = Date.now();
  if (ahora - ultimaTecla > 100) bufferEscaner = ""; // una persona escribe más lento que el lector
  ultimaTecla = ahora;

  if (e.key === "Enter") {
    if (bufferEscaner.length >= 4) {
      e.preventDefault();
      // En la caja con el turno abierto, lo escaneado va al ticket
      if (vistaActual === "caja" && caja.turno && !hayModalAbierto()) agregarCodigoAlTicket(bufferEscaner);
      else consultarCodigo(bufferEscaner);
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
  if (typeof renderizarTicket === "function") renderizarTicket();
  renderizarLista();
  await actualizarEstadoRed();
}

// ==========================================
// 8. INGRESO, PERMISOS EN PANTALLA Y PANEL DE USUARIOS
// ==========================================
const pantallaLogin = document.getElementById("pantalla-login");
const pantallaPendiente = document.getElementById("pantalla-pendiente");
const formLogin = document.getElementById("form-login");
const loginMensaje = document.getElementById("login-mensaje");
const modalUsuarios = document.getElementById("modal-usuarios");
let modoRegistro = false;
let temporizadorAviso = null;

function avisar(texto) {
  const aviso = document.getElementById("aviso");
  aviso.textContent = texto;
  aviso.classList.remove("oculto");
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => aviso.classList.add("oculto"), 5000);
}

// Ventana propia para confirmar o avisar (en lugar de las del navegador).
// Devuelve una promesa: true/false, o el texto escrito si se pidió un campo (null si cancela).
let resolverDialogo = null;
let dialogoFijo = false;

function dialogo({
  titulo = "",
  texto = "",
  icono = "",
  textoSi = "Aceptar",
  textoNo = "Cancelar",
  soloAceptar = false,
  peligro = false,
  campo = null, // { etiqueta, valor, generar: true, tipo: "password", numerico: true, largo: 4 }
  textoTercero = "", // tercer botón opcional: devuelve "tercero"
  fijo = false // true: no se cierra tocando afuera, con Escape ni con el botón atrás
} = {}) {
  dialogoFijo = fijo;
  const modal = document.getElementById("modal-dialogo");
  const btnSi = document.getElementById("dialogo-si");
  const btnNo = document.getElementById("dialogo-no");
  const campoBox = document.getElementById("dialogo-campo-box");
  const input = document.getElementById("dialogo-campo");

  // Si había otra ventana abierta, se cierra como cancelada
  if (resolverDialogo) resolverDialogo(campo ? null : false);

  document.getElementById("dialogo-icono").textContent = icono;
  document.getElementById("dialogo-titulo").textContent = titulo;
  document.getElementById("dialogo-texto").textContent = texto;
  btnSi.textContent = textoSi;
  btnSi.className = peligro ? "btn-peligro-lleno" : "btn-primario";
  btnNo.textContent = textoNo;
  btnNo.classList.toggle("oculto", soloAceptar);
  const btnTercero = document.getElementById("dialogo-tercero");
  btnTercero.textContent = textoTercero;
  btnTercero.classList.toggle("oculto", !textoTercero);

  campoBox.classList.toggle("oculto", !campo);
  if (campo) {
    document.getElementById("dialogo-campo-etiqueta").textContent = campo.etiqueta || "";
    input.value = campo.valor || "";
    input.type = campo.tipo || "text";
    input.inputMode = campo.decimal ? "decimal" : campo.numerico ? "numeric" : "text";
    if (campo.largo) input.maxLength = campo.largo;
    else input.removeAttribute("maxlength");
    document.getElementById("dialogo-generar").classList.toggle("oculto", !campo.generar);
  }

  modal.classList.remove("oculto");
  setTimeout(() => (campo ? input.focus() : btnSi.focus()), 50);

  return new Promise((resolve) => {
    resolverDialogo = (resultado) => {
      resolverDialogo = null;
      modal.classList.add("oculto");
      resolve(resultado);
    };
  });
}

function responderDialogo(aceptar) {
  if (!resolverDialogo) return;
  const conCampo = !document.getElementById("dialogo-campo-box").classList.contains("oculto");
  if (conCampo) resolverDialogo(aceptar ? document.getElementById("dialogo-campo").value.trim() : null);
  else resolverDialogo(aceptar);
}

document.getElementById("dialogo-si").addEventListener("click", () => responderDialogo(true));
document.getElementById("dialogo-no").addEventListener("click", () => responderDialogo(false));
document.getElementById("dialogo-tercero").addEventListener("click", () => {
  if (resolverDialogo) resolverDialogo("tercero");
});
document.getElementById("modal-dialogo").addEventListener("click", (e) => {
  if (e.target.id === "modal-dialogo" && !dialogoFijo) responderDialogo(false);
});
document.getElementById("dialogo-campo").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); responderDialogo(true); }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && resolverDialogo && !dialogoFijo) responderDialogo(false);
});

// Contraseña fácil de dictar: palabra + 4 números (ej: "yerba4827")
function generarClave() {
  const palabras = ["yerba", "arroz", "fideo", "manzana", "naranja", "pan", "queso", "leche", "khali", "dulce"];
  const palabra = palabras[Math.floor(Math.random() * palabras.length)];
  const numeros = String(Math.floor(1000 + Math.random() * 9000));
  return palabra + numeros;
}
document.getElementById("dialogo-generar").addEventListener("click", () => {
  document.getElementById("dialogo-campo").value = generarClave();
});

function mensajeLogin(texto, tipo = "") {
  loginMensaje.textContent = texto;
  loginMensaje.className = "login-mensaje " + tipo;
}

function cambiarModoLogin(registro) {
  modoRegistro = registro;
  document.getElementById("login-titulo").textContent = registro ? "Crear cuenta" : "Ingresar";
  document.getElementById("campo-nombre-registro").classList.toggle("oculto", !registro);
  document.getElementById("login-nombre").required = registro;
  document.getElementById("login-pass").autocomplete = registro ? "new-password" : "current-password";
  document.getElementById("btn-login").textContent = registro ? "Crear cuenta" : "Ingresar";
  document.getElementById("btn-modo-registro").textContent = registro
    ? "Ya tengo cuenta: Ingresar"
    : "¿Sos nuevo? Crear cuenta";
  mensajeLogin(registro ? "Después de crearla, el dueño tiene que aprobarla." : "");
}

function mostrarPantallaLogin(mensaje = "") {
  pantallaPendiente.classList.add("oculto");
  if (typeof ocultarPantallaPin === "function") ocultarPantallaPin();
  pantallaLogin.classList.remove("oculto");
  cambiarModoLogin(false);
  document.getElementById("btn-volver-pin").classList.toggle("oculto", !hayUsuariosGuardados());
  if (mensaje) mensajeLogin(mensaje, "error");
}

function mostrarPantallaPendiente() {
  pantallaLogin.classList.add("oculto");
  pantallaPendiente.classList.remove("oculto");
  const nombre = perfil?.nombre ? `${perfil.nombre}, tu` : "Tu";
  document.getElementById("pendiente-texto").textContent =
    `${nombre} cuenta (${sesion?.user?.email || ""}) está esperando que el dueño la apruebe. ` +
    `Cuando la apruebe, tocá "Volver a revisar".`;
}

function ocultarPantallasIngreso() {
  pantallaLogin.classList.add("oculto");
  pantallaPendiente.classList.add("oculto");
  ocultarPantallaPin();
}

// Muestra u oculta botones generales según los permisos
function aplicarPermisosUI() {
  document.getElementById("btn-nuevo-producto").classList.toggle("oculto", !permisos.crear);
  document.getElementById("btn-usuarios").classList.toggle("oculto", !permisos.principal);
  document.getElementById("herramientas-dueno").classList.toggle("oculto", !permisos.dueno);
  actualizarPestanas();
  const nombre = perfil?.nombre || sesion?.user?.email || "";
  document.getElementById("usuario-actual").textContent = nombre + (permisos.socio ? " (socia)" : permisos.dueno ? " (dueño)" : "");
  if (typeof actualizarBotonFaltantes === "function") actualizarBotonFaltantes();
  if (typeof alAplicarPermisosTarjetas === "function") alAplicarPermisosTarjetas();
  if (typeof alAplicarPermisosAvisos === "function") alAplicarPermisosAvisos();
}

let ciclosIniciados = false;

// Entra a la app si hay sesión y la cuenta está aprobada
// Espera una tarea como mucho "ms" milisegundos (internet lento del celular)
function conLimite(promesa, ms) {
  return Promise.race([promesa, new Promise((r) => setTimeout(r, ms))]);
}

async function verificarCuentaEnLaNube() {
  try {
    await renovarSesionSiHaceFalta();
    if (sesion) await cargarPerfil();
  } catch (err) {
    console.warn("No se pudo verificar la cuenta:", err.message);
  }
}

async function entrarALaApp() {
  if (navigator.onLine) {
    const verificacion = verificarCuentaEnLaNube();
    if (perfil && perfil.activo) {
      // Ya se conoce a esta persona: entra enseguida con lo guardado y la cuenta
      // se verifica por detrás (antes, con internet lento, la pantalla quedaba vacía)
      verificacion.then(() => {
        if (!sesion) mostrarPantallaInicio();
        else if (!perfil || !perfil.activo) mostrarPantallaPendiente();
        else aplicarPermisosUI();
      });
    } else {
      await conLimite(verificacion, 8000);
    }
  }
  if (!sesion) {
    mostrarPantallaInicio();
    return;
  }
  if (!perfil || !perfil.activo) {
    mostrarPantallaPendiente();
    return;
  }

  // Bienvenida solo al entrar de verdad (PIN, login o abrir la app), no al recargar
  let recienEntra = true;
  try { recienEntra = sessionStorage.getItem(CLAVE_APP_ABIERTA) !== sesion.user.id; } catch {}
  try { sessionStorage.setItem(CLAVE_APP_ABIERTA, sesion.user.id); } catch {}
  aplicarPermisosUI();
  await recargarDatos(); // datos guardados en el aparato: es instantáneo
  // La bienvenida aparece junto con la pantalla (no después)
  if (recienEntra && typeof mostrarBienvenida === "function") mostrarBienvenida();
  ocultarPantallasIngreso();
  sincronizarTodo();
  iniciarCiclos();
  if (typeof latidoPresencia === "function") latidoPresencia();
}

formLogin.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!navigator.onLine) {
    mensajeLogin("Necesitás internet para ingresar.", "error");
    return;
  }
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  const clave = document.getElementById("login-pass").value;
  const nombre = document.getElementById("login-nombre").value.trim();
  const boton = document.getElementById("btn-login");
  boton.disabled = true;
  mensajeLogin("Un momento...");

  try {
    if (modoRegistro) {
      const quedoAdentro = await registrarse(nombre, email, clave);
      if (!quedoAdentro) {
        cambiarModoLogin(false);
        mensajeLogin("Cuenta creada. Revisá tu email para confirmarla y después ingresá.", "ok");
        return;
      }
    } else {
      await iniciarSesion(email, clave);
    }
    document.getElementById("login-pass").value = "";
    await entrarALaApp();
    await ofrecerPin();
  } catch (err) {
    mensajeLogin(err instanceof TypeError ? "No hay conexión con el servidor." : err.message, "error");
  } finally {
    boton.disabled = false;
  }
});

document.getElementById("btn-modo-registro").addEventListener("click", () => cambiarModoLogin(!modoRegistro));

// 👁 Mostrar / ocultar la contraseña mientras se escribe
document.getElementById("btn-ver-clave").addEventListener("click", () => {
  const input = document.getElementById("login-pass");
  const mostrar = input.type === "password";
  input.type = mostrar ? "text" : "password";
  document.getElementById("btn-ver-clave").textContent = mostrar ? "🙈" : "👁";
});

// El dueño le pone una contraseña nueva a un empleado (las actuales no se pueden ver)
async function cambiarClaveEmpleado(usuario) {
  const nombre = usuario.nombre || usuario.email;
  const nueva = await dialogo({
    icono: "🔑",
    titulo: `Nueva contraseña para ${nombre}`,
    texto: "Escribila o tocá \"Generar\". Después pasásela al empleado.",
    textoSi: "Guardar",
    campo: { etiqueta: "Contraseña nueva (mínimo 6 caracteres)", valor: generarClave(), generar: true }
  });
  if (nueva === null) return;
  if (nueva.length < 6) {
    await dialogo({ icono: "⚠️", titulo: "Contraseña muy corta", texto: "Tiene que tener al menos 6 caracteres.", soloAceptar: true });
    return cambiarClaveEmpleado(usuario);
  }
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cambiar_clave_empleado`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json" }),
      body: JSON.stringify({ usuario_id: usuario.id, nueva_clave: nueva })
    });
    if (resp.status === 404) {
      throw new Error("Falta correr el script 4_cambiar_contrasenas.sql en Supabase.");
    }
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error cambiando contraseña");
    await dialogo({
      icono: "✅",
      titulo: "Contraseña cambiada",
      texto: `${nombre} ya puede entrar con:\n\n${usuario.email}\n${nueva}\n\nAnotala o pasásela ahora: después no se puede volver a ver.`,
      textoSi: "Listo",
      soloAceptar: true
    });
  } catch (err) {
    dialogo({
      icono: "❌",
      titulo: "No se pudo cambiar",
      texto: err instanceof TypeError ? "Sin conexión a internet." : err.message,
      soloAceptar: true
    });
  }
}

document.getElementById("btn-revisar-aprobacion").addEventListener("click", async () => {
  if (!navigator.onLine) {
    avisar("Sin internet: no se puede revisar ahora.");
    return;
  }
  await entrarALaApp();
  if (!permisos.activo && sesion) avisar("Todavía no fue aprobada.");
});

// Cierra la sesión de esta persona. Si nadie más usa esta computadora con PIN,
// además borra los datos guardados en el dispositivo.
async function salirSinPreguntar(mensaje = "") {
  const token = sesion?.access_token;
  if (typeof avisarMeVoy === "function") avisarMeVoy(token);
  if (token && navigator.onLine) {
    fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }
    }).catch(() => {});
  }
  if (sesion?.user?.id) olvidarUsuarioGuardado(sesion.user.id);
  if (hayUsuariosGuardados()) {
    // Otras personas siguen entrando con PIN acá: los datos del almacén se quedan
    await cambiarUsuario();
    if (mensaje) mostrarPantallaPin(mensaje);
    return;
  }
  limpiarCaja();
  limpiarFiados();
  guardarSesion(null);
  guardarPerfil(null);
  limpiarProveedoresYPedidos();
  if (typeof limpiarPreciosProv === "function") limpiarPreciosProv();
  if (typeof limpiarFaltantes === "function") limpiarFaltantes();
  if (typeof limpiarTarjetas === "function") limpiarTarjetas();
  if (typeof limpiarAvisos === "function") limpiarAvisos();
  if (typeof limpiarOfertas === "function") limpiarOfertas();
  localStorage.removeItem(CLAVE_ULTIMA_MARCA);
  ultimaCompleta = 0;
  await limpiarDatosLocales();
  productosCache = [];
  renderizarLista();
  cerrarFicha();
  modalProducto.classList.add("oculto");
  modalUsuarios.classList.add("oculto");
  await actualizarEstadoRed();
  mostrarPantallaLogin(mensaje);
}

async function cerrarSesion() {
  // Con PIN guardado: lo normal es solo cambiar de usuario
  let yaConfirmo = false;
  if (sesion && tienePinEnEsteDispositivo(sesion.user.id)) {
    const r = await dialogo({
      icono: "🔄",
      titulo: "¿Cambiar de usuario?",
      texto: "Tu sesión queda guardada: volvés a entrar con tu PIN.",
      textoSi: "Cambiar usuario",
      textoNo: "Cancelar",
      textoTercero: "Cerrar sesión del todo en esta computadora"
    });
    if (r === true) return cambiarUsuario();
    if (r !== "tercero") return;
    yaConfirmo = true;
  }
  const pendientes = (await obtenerPendientesSync()).length + contarPendientesCaja();
  if (pendientes > 0) {
    const salir = await dialogo({
      icono: "⚠️",
      titulo: "Hay cambios sin subir",
      texto: `${pendientes} cambio(s) todavía no llegaron a la nube. Si salís ahora se pierden.`,
      textoSi: "Salir igual",
      textoNo: "Esperar",
      peligro: true
    });
    if (!salir) return;
  } else if (!yaConfirmo) {
    const salir = await dialogo({
      icono: "👋",
      titulo: "¿Cerrar sesión?",
      texto: "Para volver a entrar vas a necesitar tu email y contraseña.",
      textoSi: "Cerrar sesión",
      textoTercero: sesion && permisos.activo ? "🔢 Mejor ponerme un PIN" : ""
    });
    if (salir === "tercero") return ofrecerPin();
    if (!salir) return;
  }
  await salirSinPreguntar();
}

document.getElementById("btn-salir").addEventListener("click", cerrarSesion);
document.getElementById("btn-salir-pendiente").addEventListener("click", () => salirSinPreguntar());

// ----- Panel de usuarios (solo dueño) -----
const PERMISOS_EDITABLES = [
  { campo: "puede_caja", texto: "Caja: vender, egresos y turnos" },
  { campo: "puede_sobres", texto: "Sobres: verlos y separar la plata al cerrar el día" },
  { campo: "puede_crear", texto: "Cargar productos nuevos y editar sus datos" },
  { campo: "puede_stock", texto: "Actualizar stock y vencimiento" },
  { campo: "puede_precios", texto: "Cambiar precios y packs" },
  { campo: "puede_ver_costos", texto: "Ver costo y ganancia" },
  { campo: "puede_borrar", texto: "Borrar productos" },
  { campo: "puede_pedidos", texto: "Proveedores y pedidos" }
];

async function cargarUsuarios() {
  const lista = document.getElementById("lista-usuarios");
  lista.innerHTML = `<p class="ayuda-panel">Cargando...</p>`;
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/perfiles?select=*&order=creado_en.asc`, {
      headers: headersSupabase()
    });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error cargando usuarios");
    renderizarUsuarios(await resp.json());
  } catch (err) {
    lista.innerHTML = `<p class="ayuda-panel">No se pudieron cargar los usuarios. ${
      err instanceof TypeError ? "Revisá la conexión." : esc(err.message)
    }</p>`;
  }
}

function renderizarUsuarios(usuarios) {
  const lista = document.getElementById("lista-usuarios");
  lista.innerHTML = "";

  // Primero los pendientes, después el resto
  usuarios.sort((a, b) => Number(a.activo) - Number(b.activo));

  usuarios.forEach((u) => {
    const card = document.createElement("div");
    const esDueno = u.rol === "dueno";
    const esSocio = u.rol === "socio";
    card.className = "usuario-card" + (u.activo ? "" : " inactivo");

    const estado = esDueno
      ? `<span class="estado-usuario dueno">Dueño</span>`
      : esSocio
        ? `<span class="estado-usuario dueno">Socia</span>`
      : u.activo
        ? `<span class="estado-usuario activo">Activo</span>`
        : `<span class="estado-usuario pendiente">Sin acceso</span>`;

    let html = `
      <div class="usuario-cabecera">
        <div>
          <div class="usuario-nombre">${esc(u.nombre || "Sin nombre")}</div>
          <div class="usuario-email">${esc(u.email || "")}</div>
        </div>
        ${estado}
      </div>`;

    if (esDueno) {
      html += `<p class="ayuda-panel">Acceso total.</p>`;
    } else if (esSocio) {
      html += `<p class="ayuda-panel">Ve y hace todo igual que vos. Lo único que no puede es dar o quitar permisos.</p>
        <button type="button" class="btn-clave btn-rol" data-rol="empleado">Quitarle el acceso de socia</button>`;
    } else {
      html += `
        <label class="permiso-fila principal">
          <span>Puede entrar a la app</span>
          <input type="checkbox" data-campo="activo" ${u.activo ? "checked" : ""}>
        </label>`;
      PERMISOS_EDITABLES.forEach((p) => {
        html += `
        <label class="permiso-fila">
          <span>${p.texto}</span>
          <input type="checkbox" data-campo="${p.campo}" ${u[p.campo] ? "checked" : ""}>
        </label>`;
      });
      html += `<p class="ayuda-panel" style="margin:6px 0 0">Consultar precios: siempre permitido.</p>`;
      html += `<button type="button" class="btn-clave">🔑 Ponerle una contraseña nueva</button>`;
      html += `<button type="button" class="btn-clave btn-rol" data-rol="socio">⭐ Hacerla socia (acceso total)</button>`;
    }
    card.innerHTML = html;

    const btnRol = card.querySelector(".btn-rol");
    if (btnRol) btnRol.addEventListener("click", () => cambiarRolUsuario(u, btnRol.dataset.rol));
    const btnClave = card.querySelector(".btn-clave:not(.btn-rol)");
    if (btnClave) btnClave.addEventListener("click", () => cambiarClaveEmpleado(u));

    card.querySelectorAll('input[type="checkbox"]').forEach((check) => {
      check.addEventListener("change", async () => {
        const campo = check.dataset.campo;
        const valor = check.checked;
        check.disabled = true;
        try {
          const resp = await fetch(`${SUPABASE_URL}/rest/v1/perfiles?id=eq.${encodeURIComponent(u.id)}`, {
            method: "PATCH",
            headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
            body: JSON.stringify({ [campo]: valor })
          });
          if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando permiso");
          const filas = await resp.json();
          if (filas.length === 0) throw new Error("No se guardó el cambio");
          u[campo] = valor;
          if (campo === "activo") {
            card.classList.toggle("inactivo", !valor);
            card.querySelector(".estado-usuario").outerHTML = valor
              ? `<span class="estado-usuario activo">Activo</span>`
              : `<span class="estado-usuario pendiente">Sin acceso</span>`;
          }
          avisar(`Guardado: ${u.nombre || u.email}`);
        } catch (err) {
          check.checked = !valor; // volver atrás si no se pudo guardar
          avisar(err instanceof TypeError ? "Sin conexión: no se guardó el cambio." : err.message);
        } finally {
          check.disabled = false;
        }
      });
    });

    lista.appendChild(card);
  });
}

async function cambiarRolUsuario(u, rol) {
  const nombre = u.nombre || u.email;
  const ok = await dialogo(rol === "socio"
    ? { icono: "⭐", titulo: `¿Hacer socia a ${nombre}?`, texto: "Va a ver y hacer todo igual que vos: Panel, Personal, En caja, sobres, anular. Lo único que no puede es dar o quitar permisos.", textoSi: "Sí, hacerla socia" }
    : { icono: "↩️", titulo: `¿Quitarle el acceso de socia a ${nombre}?`, texto: "Vuelve a ser empleada, con los permisos que le marques.", textoSi: "Quitar", peligro: true });
  if (!ok) return;
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/perfiles?id=eq.${encodeURIComponent(u.id)}`, {
      method: "PATCH",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
      body: JSON.stringify(rol === "socio" ? { rol, activo: true } : { rol })
    });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "No se pudo cambiar");
    if ((await resp.json()).length === 0) throw new Error("No se guardó el cambio. ¿Corriste el script 23_socia.sql?");
    avisar(rol === "socio" ? `⭐ ${nombre} ahora es socia` : `${nombre} volvió a ser empleada`);
    cargarUsuarios();
  } catch (err) {
    avisar(err instanceof TypeError ? "Sin conexión: no se guardó el cambio." : err.message);
  }
}

document.getElementById("btn-usuarios").addEventListener("click", () => {
  if (!permisos.principal) return;
  modalUsuarios.classList.remove("oculto");
  cargarUsuarios();
  if (typeof actualizarConectados === "function") actualizarConectados();
});
document.getElementById("btn-cerrar-usuarios").addEventListener("click", () => modalUsuarios.classList.add("oculto"));

// ==========================================
// 9. ARRANQUE
// ==========================================
function iniciarCiclos() {
  if (ciclosIniciados) return;
  ciclosIniciados = true;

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
}

// Si la app se traba al abrir (pasa a veces en el celular al abrirla "en frío"),
// se recarga sola, igual que cuando se refresca a mano. Hasta 2 veces seguidas;
// si sigue sin abrir, muestra un botón para recargar (nunca la pantalla vacía).
const CLAVE_REINTENTO_ARRANQUE = "pos_reintento_arranque";
let appArrancada = false;

// IMPORTANTE: la app arranca recién cuando llegaron TODOS sus archivos
// (caja.js, pin.js, etc.). Con internet lento, antes arrancaba con algunos
// todavía en camino, fallaba y quedaba la pantalla vacía hasta refrescar.
async function init() {
  setTimeout(() => { if (!appArrancada) arranqueTrabado(); }, 20000);
  try {
    await iniciarApp();
    appArrancada = true;
    try { sessionStorage.removeItem(CLAVE_REINTENTO_ARRANQUE); } catch {}
    quitarPantallaCargando();
  } catch (err) {
    console.error(err);
    // Cualquier falla al abrir: recargar sola (como refrescar a mano)
    arranqueTrabado();
  }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
else init();

function arranqueTrabado() {
  if (appArrancada) return;
  let intentos = 0;
  try { intentos = Number(sessionStorage.getItem(CLAVE_REINTENTO_ARRANQUE)) || 0; } catch {}
  if (intentos < 2) {
    try { sessionStorage.setItem(CLAVE_REINTENTO_ARRANQUE, String(intentos + 1)); } catch {}
    location.reload();
    return;
  }
  const pantalla = document.getElementById("pantalla-cargando");
  if (!pantalla) return;
  pantalla.innerHTML = `<div class="logo-cargando">K</div>
    <span>La app no terminó de abrir.</span>
    <button type="button" class="btn-primario" id="btn-reintentar-arranque">Volver a intentar</button>`;
  document.getElementById("btn-reintentar-arranque").addEventListener("click", () => {
    try { sessionStorage.removeItem(CLAVE_REINTENTO_ARRANQUE); } catch {}
    location.reload();
  });
}

function quitarPantallaCargando() {
  document.getElementById("pantalla-cargando")?.remove();
}

async function iniciarApp() {
  await iniciarDB();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").then((reg) => { registroSW = reg; }).catch(() => {});
    // Cuando se instala una versión nueva de la app, se recarga sola
    // (si no hay nada a medio hacer: ventana abierta o formulario)
    const habiaVersion = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!habiaVersion) return; // primera instalación: no hace falta
      recargarCuandoSeaSeguro();
    });
  }

  // Recuperar la sesión guardada en este dispositivo (así no hay que ingresar cada vez)
  guardarSesion(leerJSONGuardado(CLAVE_SESION));
  guardarPerfil(leerJSONGuardado(CLAVE_PERFIL));

  if (!sesion) {
    mostrarPantallaInicio();
    return;
  }
  // Se volvió a abrir la app (o la pestaña) desde cero: si tiene PIN, lo pide.
  // Recargar la página o pasar a otra app no cuenta: eso no borra la marca.
  if (tienePinEnEsteDispositivo(sesion.user.id) && sessionStorage.getItem(CLAVE_APP_ABIERTA) !== sesion.user.id) {
    mostrarPantallaPin();
    return;
  }
  await entrarALaApp();
}
