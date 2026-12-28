// ==========================================
// PROVEEDORES Y PEDIDOS
// (Usa funciones y datos de app.js: productosCache, permisos, dialogo, avisar, etc.)
// ==========================================
const NOMBRE_ALMACEN = "Almacén Khali";
const CLAVE_PROVEEDORES = "pos_proveedores";
const CLAVE_PEDIDOS = "pos_pedidos";

let proveedoresCache = leerJSONGuardado(CLAVE_PROVEEDORES) || [];
let pedidosCache = leerJSONGuardado(CLAVE_PEDIDOS) || [];
let vistaActual = "productos";

function guardarProveedoresLocal() {
  localStorage.setItem(CLAVE_PROVEEDORES, JSON.stringify(proveedoresCache));
}
function guardarPedidosLocal() {
  localStorage.setItem(CLAVE_PEDIDOS, JSON.stringify(pedidosCache));
}
function limpiarProveedoresYPedidos() {
  proveedoresCache = [];
  pedidosCache = [];
  localStorage.removeItem(CLAVE_PROVEEDORES);
  localStorage.removeItem(CLAVE_PEDIDOS);
  cambiarVista("productos");
}

function nombreProveedor(id) {
  if (!id) return "";
  const p = proveedoresCache.find((x) => x.id === id);
  return p ? p.nombre : "";
}

function nuevoId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // Respaldo para navegadores viejos
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// ==========================================
// PESTAÑAS
// ==========================================
const puedeVerProveedores = () => permisos.crear || permisos.pedidos;

let usuarioDeLaVista = null;

function actualizarPestanas() {
  const nav = document.getElementById("pestanas");
  const ver = {
    caja: !!permisos.caja,
    productos: true,
    proveedores: puedeVerProveedores(),
    pedidos: !!permisos.pedidos,
    panel: !!permisos.dueno,
    personal: !!permisos.dueno
  };
  Object.entries(ver).forEach(([v, si]) => nav.querySelector(`[data-vista="${v}"]`).classList.toggle("oculto", !si));
  nav.classList.toggle("oculto", Object.values(ver).filter(Boolean).length < 2);
  document.body.classList.toggle("con-menu", !nav.classList.contains("oculto"));

  // Al entrar una persona nueva: empieza en la Caja si la puede usar
  const quien = sesion?.user?.id || null;
  if (quien !== usuarioDeLaVista) {
    usuarioDeLaVista = quien;
    cambiarVista(ver.caja ? "caja" : "productos");
    return;
  }
  // Si perdió el permiso de la pestaña en la que estaba, vuelve a Productos
  if (!ver[vistaActual]) cambiarVista("productos");
}

function cambiarVista(vista) {
  vistaActual = vista;
  ["caja", "proveedores", "pedidos", "panel", "personal"].forEach((v) => {
    document.body.classList.toggle(`vista-${v}`, vista === v);
    document.getElementById(`vista-${v}`).classList.toggle("oculto", vista !== v);
  });
  document.querySelectorAll(".pestana").forEach((b) => b.classList.toggle("activa", b.dataset.vista === vista));
  if (vista === "caja") renderizarCaja();
  if (vista === "proveedores") renderizarProveedores();
  if (vista === "pedidos") renderizarPedidos();
  if (vista === "panel") (typeof abrirPanel === "function" ? abrirPanel : cargarPanel)();
  if (vista === "personal" && typeof cargarPersonal === "function") cargarPersonal();
  if (typeof enfocarVista === "function") setTimeout(() => enfocarVista(vista), 30);
}

document.querySelectorAll(".pestana").forEach((b) =>
  b.addEventListener("click", () => {
    cambiarVista(b.dataset.vista);
    if (navigator.onLine) sincronizarTodo();
  })
);

// ==========================================
// PROVEEDORES: datos
// ==========================================
async function descargarProveedores() {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/proveedores?select=*&order=nombre.asc`, {
    headers: headersSupabase()
  });
  if (resp.status === 404) return; // todavía no se corrió el script 5
  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error descargando proveedores");
  const lista = await resp.json();
  const cambio = JSON.stringify(lista) !== JSON.stringify(proveedoresCache);
  proveedoresCache = lista;
  guardarProveedoresLocal();
  if (cambio && vistaActual === "proveedores") renderizarProveedores();
}

// Llena el selector de proveedor del formulario de producto
function llenarSelectorProveedores(valor) {
  const select = document.getElementById("proveedor_id");
  let html = `<option value="">— Sin proveedor —</option>`;
  proveedoresCache.forEach((p) => {
    html += `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`;
  });
  if (permisos.crear || permisos.pedidos) {
    html += `<option value="__nuevo__">➕ Nuevo proveedor...</option>`;
  }
  select.innerHTML = html;
  select.value = valor || "";
  select.dataset.anterior = select.value;
}

document.getElementById("proveedor_id").addEventListener("change", async (e) => {
  const select = e.target;
  if (select.value !== "__nuevo__") {
    select.dataset.anterior = select.value;
    return;
  }
  select.value = select.dataset.anterior || "";
  const creado = await abrirFormularioProveedor(null);
  if (creado) llenarSelectorProveedores(creado.id);
});

// ==========================================
// PROVEEDORES: lista y ficha
// ==========================================
function productosDeProveedor(id) {
  return productosCache
    .filter((p) => p.proveedor_id === id)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

function estaBajo(p) {
  return Number(p.stock) <= Number(p.stock_minimo);
}

function renderizarProveedores() {
  const cont = document.getElementById("lista-proveedores");
  const texto = sinTildes(document.getElementById("buscar-proveedor").value.trim());
  document.getElementById("btn-nuevo-proveedor").classList.toggle("oculto", !puedeVerProveedores());

  const lista = proveedoresCache.filter(
    (p) => !texto || sinTildes(p.nombre).includes(texto) || sinTildes(p.contacto).includes(texto)
  );

  if (lista.length === 0) {
    cont.innerHTML = `<p class="vacio">${
      proveedoresCache.length ? "No hay proveedores con ese nombre." : "Todavía no cargaste proveedores. Tocá \"+ Nuevo proveedor\"."
    }</p>`;
    return;
  }

  cont.innerHTML = "";
  lista.forEach((prov) => {
    const productos = productosDeProveedor(prov.id);
    const bajos = productos.filter(estaBajo).length;
    const div = document.createElement("div");
    div.className = "item-lista";
    div.innerHTML = `
      <div class="item-titulo"><span>🚚 ${esc(prov.nombre)}</span></div>
      <div class="item-sub">${[prov.contacto, prov.telefono, prov.dias].filter(Boolean).map(esc).join(" · ") || "Sin datos de contacto"}</div>
      <div class="item-tags">
        <span class="tag">${productos.length} producto${productos.length === 1 ? "" : "s"}</span>
        ${bajos ? `<span class="tag alerta-stock">${bajos} con stock bajo</span>` : ""}
      </div>`;
    div.addEventListener("click", () => abrirDetalleProveedor(prov.id));
    cont.appendChild(div);
  });
}

document.getElementById("buscar-proveedor").addEventListener("input", renderizarProveedores);

let detalleProveedorId = null;

function telefonoWhatsApp(tel) {
  let d = String(tel || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("598")) return d;
  if (d.startsWith("0")) return "598" + d.slice(1); // 099 123 456 -> 59899123456
  if (d.length === 8) return "598" + d;             // 99123456 -> 59899123456
  return d;
}

function abrirDetalleProveedor(id) {
  const prov = proveedoresCache.find((p) => p.id === id);
  if (!prov) return;
  detalleProveedorId = id;
  document.getElementById("detalle-prov-nombre").textContent = prov.nombre;

  const wa = telefonoWhatsApp(prov.telefono);
  let datos = "";
  if (prov.contacto) datos += `<p class="dato-linea">👤 ${esc(prov.contacto)}</p>`;
  if (prov.telefono) {
    datos += `<p class="dato-linea">📞 ${esc(prov.telefono)}${
      wa ? ` · <a href="https://wa.me/${wa}" target="_blank" rel="noopener">Abrir WhatsApp</a>` : ""
    }</p>`;
  }
  if (prov.dias) datos += `<p class="dato-linea">📅 ${esc(prov.dias)}</p>`;
  if (prov.notas) datos += `<p class="dato-linea">📝 ${esc(prov.notas)}</p>`;
  document.getElementById("detalle-prov-datos").innerHTML = datos || `<p class="ayuda-panel">Sin datos de contacto.</p>`;

  document.getElementById("btn-editar-proveedor").classList.toggle("oculto", !puedeVerProveedores());
  document.getElementById("btn-pedido-proveedor").classList.toggle("oculto", !permisos.pedidos);

  const productos = productosDeProveedor(id);
  document.getElementById("detalle-prov-titulo-productos").textContent =
    `Productos que le comprás (${productos.length})`;
  const cont = document.getElementById("detalle-prov-productos");
  if (productos.length === 0) {
    cont.innerHTML = `<p class="ayuda-panel">Ningún producto tiene asignado este proveedor todavía. Se asigna desde el formulario de cada producto.</p>`;
  } else {
    cont.innerHTML = "";
    productos.forEach((p) => {
      const fila = document.createElement("div");
      fila.className = "fila-producto-prov";
      const costo = permisos.costos && p.costo > 0 ? `<div class="item-sub">Costo ${pesos(p.costo)}${p.venta_por_peso ? "/kg" : ""}</div>` : "";
      fila.innerHTML = `
        <div>${esc(p.nombre)}</div>
        <div class="derecha">
          <div class="${estaBajo(p) ? "bajo" : ""}">${esc(formatoCantidad(p.stock, p))}${estaBajo(p) ? " ⚠️" : ""}</div>
          ${costo}
        </div>`;
      fila.addEventListener("click", () => abrirFicha(p));
      cont.appendChild(fila);
    });
  }

  if (typeof dibujarPreciosEnProveedor === "function") dibujarPreciosEnProveedor(id);
  document.getElementById("modal-proveedor-detalle").classList.remove("oculto");
}

document.getElementById("btn-cerrar-proveedor-detalle").addEventListener("click", () =>
  document.getElementById("modal-proveedor-detalle").classList.add("oculto")
);
document.getElementById("btn-editar-proveedor").addEventListener("click", async () => {
  const guardado = await abrirFormularioProveedor(detalleProveedorId);
  if (guardado === "borrado") {
    document.getElementById("modal-proveedor-detalle").classList.add("oculto");
  } else if (guardado) {
    abrirDetalleProveedor(detalleProveedorId);
  }
});
document.getElementById("btn-pedido-proveedor").addEventListener("click", () => {
  document.getElementById("modal-proveedor-detalle").classList.add("oculto");
  nuevoPedido(detalleProveedorId);
});

// ==========================================
// PROVEEDORES: alta, edición y baja (necesita internet)
// ==========================================
const modalProveedor = document.getElementById("modal-proveedor");
let resolverFormProveedor = null;

// Devuelve una promesa: el proveedor guardado, "borrado" o null si se cerró
function abrirFormularioProveedor(id) {
  const prov = id ? proveedoresCache.find((p) => p.id === id) : null;
  document.getElementById("titulo-proveedor").textContent = prov ? "Editar proveedor" : "Nuevo proveedor";
  document.getElementById("proveedor-id").value = prov?.id || "";
  document.getElementById("prov-nombre").value = prov?.nombre || "";
  document.getElementById("prov-contacto").value = prov?.contacto || "";
  document.getElementById("prov-telefono").value = prov?.telefono || "";
  document.getElementById("prov-dias").value = prov?.dias || "";
  document.getElementById("prov-notas").value = prov?.notas || "";
  document.getElementById("btn-eliminar-proveedor").classList.toggle("oculto", !prov || !permisos.dueno);
  modalProveedor.classList.remove("oculto");
  setTimeout(() => document.getElementById("prov-nombre").focus(), 50);
  return new Promise((resolve) => (resolverFormProveedor = resolve));
}

function cerrarFormProveedor(resultado) {
  modalProveedor.classList.add("oculto");
  if (resolverFormProveedor) resolverFormProveedor(resultado);
  resolverFormProveedor = null;
}

document.getElementById("btn-cerrar-proveedor").addEventListener("click", () => cerrarFormProveedor(null));

document.getElementById("form-proveedor").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!navigator.onLine) {
    dialogo({ icono: "📡", titulo: "Sin internet", texto: "Para guardar proveedores hace falta conexión.", soloAceptar: true });
    return;
  }
  const id = document.getElementById("proveedor-id").value;
  const datos = {
    nombre: document.getElementById("prov-nombre").value.trim(),
    contacto: document.getElementById("prov-contacto").value.trim(),
    telefono: document.getElementById("prov-telefono").value.trim(),
    dias: document.getElementById("prov-dias").value.trim(),
    notas: document.getElementById("prov-notas").value.trim()
  };
  const repetido = proveedoresCache.find((p) => p.nombre.toLowerCase() === datos.nombre.toLowerCase() && p.id !== id);
  if (repetido) {
    dialogo({ icono: "⚠️", titulo: "Ya existe", texto: `Ya tenés un proveedor llamado "${repetido.nombre}".`, soloAceptar: true });
    return;
  }

  try {
    const url = id
      ? `${SUPABASE_URL}/rest/v1/proveedores?id=eq.${encodeURIComponent(id)}`
      : `${SUPABASE_URL}/rest/v1/proveedores`;
    const resp = await fetch(url, {
      method: id ? "PATCH" : "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
      body: JSON.stringify(id ? datos : { id: nuevoId(), ...datos })
    });
    if (resp.status === 404) throw new Error("Falta correr el script 5_proveedores_y_pedidos.sql en Supabase.");
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando proveedor");
    const [guardado] = await resp.json();
    if (!guardado) throw new ErrorPermiso("No tenés permiso para editar proveedores");

    const i = proveedoresCache.findIndex((p) => p.id === guardado.id);
    if (i >= 0) proveedoresCache[i] = guardado;
    else proveedoresCache.push(guardado);
    proveedoresCache.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    guardarProveedoresLocal();
    renderizarProveedores();
    avisar(`Proveedor guardado: ${guardado.nombre}`);
    cerrarFormProveedor(guardado);
  } catch (err) {
    dialogo({
      icono: "❌",
      titulo: "No se pudo guardar",
      texto: err instanceof TypeError ? "Sin conexión a internet." : err.message,
      soloAceptar: true
    });
  }
});

document.getElementById("btn-eliminar-proveedor").addEventListener("click", async () => {
  const id = document.getElementById("proveedor-id").value;
  const prov = proveedoresCache.find((p) => p.id === id);
  if (!prov) return;
  const cant = productosDeProveedor(id).length;
  const ok = await dialogo({
    icono: "🗑️",
    titulo: `¿Eliminar "${prov.nombre}"?`,
    texto: cant
      ? `Tiene ${cant} producto(s) asignados. Los productos NO se borran: quedan "sin proveedor".`
      : "No tiene productos asignados.",
    textoSi: "Eliminar",
    peligro: true
  });
  if (!ok) return;
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/proveedores?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: headersSupabase({ Prefer: "return=representation" })
    });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error eliminando proveedor");
    const borrados = await resp.json();
    if (borrados.length === 0) throw new ErrorPermiso("Solo el dueño puede eliminar proveedores");
    proveedoresCache = proveedoresCache.filter((p) => p.id !== id);
    guardarProveedoresLocal();
    renderizarProveedores();
    cerrarFormProveedor("borrado");
    avisar("Proveedor eliminado.");
    sincronizarTodo(); // trae los productos ya sin proveedor
  } catch (err) {
    dialogo({
      icono: "❌",
      titulo: "No se pudo eliminar",
      texto: err instanceof TypeError ? "Sin conexión a internet." : err.message,
      soloAceptar: true
    });
  }
});

document.getElementById("btn-nuevo-proveedor").addEventListener("click", () => abrirFormularioProveedor(null));

// ==========================================
// PEDIDOS: datos y sincronización
// (se guardan en el dispositivo, así la lista funciona sin señal en el mayorista)
// ==========================================
const ESTADOS = { borrador: "Borrador", enviado: "Enviado", recibido: "Recibido" };

function datosPedidoParaNube(p) {
  return {
    id: p.id,
    proveedor_id: p.proveedor_id || null,
    proveedor_nombre: p.proveedor_nombre || "",
    estado: p.estado,
    items: p.items,
    notas: p.notas || "",
    actualizado_en: p.actualizado_en
  };
}

async function sincronizarPedidos() {
  // 1) Subir lo que se cambió en este dispositivo
  for (const p of pedidosCache.filter((x) => x._pendiente || x._borrar)) {
    try {
      let resp;
      if (p._borrar) {
        resp = await fetch(`${SUPABASE_URL}/rest/v1/pedidos?id=eq.${encodeURIComponent(p.id)}`, {
          method: "DELETE",
          headers: headersSupabase()
        });
      } else {
        resp = await fetch(`${SUPABASE_URL}/rest/v1/pedidos?on_conflict=id`, {
          method: "POST",
          headers: headersSupabase({
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal"
          }),
          body: JSON.stringify(datosPedidoParaNube(p))
        });
      }
      if (resp.status === 404) return; // todavía no se corrió el script 5
      if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando pedido");
      if (p._borrar) pedidosCache = pedidosCache.filter((x) => x.id !== p.id);
      else delete p._pendiente;
      guardarPedidosLocal();
    } catch (err) {
      if (err instanceof TypeError || err instanceof ErrorSesion) throw err;
      if (err instanceof ErrorPermiso) {
        // Sin permiso: se descarta el cambio local
        delete p._pendiente;
        delete p._borrar;
        avisar(`No se guardó el pedido: ${err.message}.`);
      } else {
        console.warn("Pedido:", err.message);
      }
    }
  }

  // 2) Bajar los pedidos de la nube (últimos 100)
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/pedidos?select=*&order=creado_en.desc&limit=100`, {
    headers: headersSupabase()
  });
  if (resp.status === 404) return;
  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error descargando pedidos");
  const remotos = await resp.json();

  // Lo que todavía no se pudo subir se conserva tal cual está en el dispositivo
  const locales = pedidosCache.filter((x) => x._pendiente || x._borrar);
  const idsLocales = new Set(locales.map((x) => x.id));
  const nueva = [...locales, ...remotos.filter((r) => !idsLocales.has(r.id))];
  nueva.sort((a, b) => String(b.creado_en).localeCompare(String(a.creado_en)));

  const cambio = JSON.stringify(nueva) !== JSON.stringify(pedidosCache);
  pedidosCache = nueva;
  guardarPedidosLocal();
  if (cambio && vistaActual === "pedidos") renderizarPedidos();
}

// Guarda en el dispositivo y lo sube cuando haya internet
function guardarPedido(pedido) {
  pedido.actualizado_en = new Date().toISOString();
  pedido._pendiente = true;
  const i = pedidosCache.findIndex((p) => p.id === pedido.id);
  if (i >= 0) pedidosCache[i] = pedido;
  else pedidosCache.unshift(pedido);
  guardarPedidosLocal();
  renderizarPedidos();
  if (navigator.onLine) sincronizarTodo();
}

// ==========================================
// PEDIDOS: lista
// ==========================================
function textoCantidad(item) {
  const n = Number(item.cantidad) || 0;
  const num = n.toLocaleString("es-UY", { maximumFractionDigits: 3 });
  if (item.unidad === "kg") return `${num} kg`;
  if (item.unidad === "bulto") return `${num} bulto${n === 1 ? "" : "s"} (x${item.por_bulto})`;
  return `${num} u.`;
}

function costoItem(item) {
  const factor = item.unidad === "bulto" ? Number(item.por_bulto) || 1 : 1;
  return (Number(item.costo) || 0) * (Number(item.cantidad) || 0) * factor;
}

function totalPedido(pedido) {
  return pedido.items.reduce((s, it) => s + costoItem(it), 0);
}

function fechaCorta(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString("es-UY", { day: "2-digit", month: "2-digit" }) +
    " " + d.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" });
}

function renderizarPedidos() {
  const cont = document.getElementById("lista-pedidos");
  const visibles = pedidosCache.filter((p) => !p._borrar);
  if (visibles.length === 0) {
    cont.innerHTML = `<p class="vacio">No hay pedidos. Tocá "+ Nuevo pedido" o entrá a un proveedor.</p>`;
    return;
  }
  // Abiertos primero, después los recibidos
  const orden = { borrador: 0, enviado: 1, recibido: 2 };
  visibles.sort((a, b) => orden[a.estado] - orden[b.estado] || String(b.creado_en).localeCompare(String(a.creado_en)));

  cont.innerHTML = "";
  visibles.forEach((p) => {
    const div = document.createElement("div");
    div.className = "item-lista";
    const total = permisos.costos && totalPedido(p) > 0 ? `<span class="tag">≈ ${pesos(totalPedido(p))}</span>` : "";
    const comprados = p.items.filter((i) => i.comprado).length;
    div.innerHTML = `
      <div class="item-titulo">
        <span>📝 ${esc(p.proveedor_nombre || "Sin proveedor")}</span>
        <span class="estado-chip estado-${p.estado}">${ESTADOS[p.estado]}</span>
      </div>
      <div class="item-sub">${esc(fechaCorta(p.creado_en))}${p._pendiente ? " · ⏳ sin subir" : ""}</div>
      <div class="item-tags">
        <span class="tag">${p.items.length} producto${p.items.length === 1 ? "" : "s"}</span>
        ${comprados && p.estado !== "recibido" ? `<span class="tag">✅ ${comprados} tildados</span>` : ""}
        ${total}
      </div>`;
    div.addEventListener("click", () => abrirPedido(p.id));
    cont.appendChild(div);
  });
}

// ==========================================
// PEDIDOS: editor
// ==========================================
const modalPedido = document.getElementById("modal-pedido");
let pedidoActual = null;    // copia del pedido que se está editando
let filasPedido = [];       // productos que se muestran para poner cantidades
let modoPedido = "armar";

async function nuevoPedido(proveedorId = null) {
  if (!permisos.pedidos) return;
  if (!proveedorId) {
    if (proveedoresCache.length === 0) {
      dialogo({
        icono: "🚚",
        titulo: "Primero cargá un proveedor",
        texto: "Andá a la pestaña Proveedores y tocá \"+ Nuevo proveedor\".",
        soloAceptar: true
      });
      return;
    }
    proveedorId = await elegirProveedor();
    if (!proveedorId) return;
  }
  // Si ya hay un borrador abierto para ese proveedor, se abre ese
  const abierto = pedidosCache.find((p) => p.proveedor_id === proveedorId && p.estado === "borrador" && !p._borrar);
  if (abierto) {
    avisar("Ya tenías un borrador para este proveedor: se abrió ese.");
    abrirPedido(abierto.id);
    return;
  }
  const prov = proveedoresCache.find((p) => p.id === proveedorId);
  pedidoActual = {
    id: nuevoId(),
    proveedor_id: proveedorId,
    proveedor_nombre: prov ? prov.nombre : "",
    estado: "borrador",
    items: [],
    notas: "",
    creado_en: new Date().toISOString(),
    _nuevo: true
  };
  mostrarEditorPedido();
}

// Ventana para elegir proveedor (usa el campo del diálogo como lista)
function elegirProveedor() {
  return new Promise((resolve) => {
    const cont = document.createElement("div");
    cont.className = "lista-elegir";
    proveedoresCache.forEach((p) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-secundario";
      b.textContent = p.nombre;
      b.addEventListener("click", () => {
        cont.remove();
        resolverDialogo && resolverDialogo(false);
        resolve(p.id);
      });
      cont.appendChild(b);
    });
    dialogo({ icono: "🚚", titulo: "¿A qué proveedor?", textoSi: "Cancelar", soloAceptar: true }).then(() => {
      cont.remove();
      resolve(null);
    });
    document.getElementById("dialogo-texto").after(cont);
  });
}

function abrirPedido(id) {
  const p = pedidosCache.find((x) => x.id === id);
  if (!p) return;
  pedidoActual = JSON.parse(JSON.stringify(p)); // copia: si se cierra sin guardar, no cambia nada
  mostrarEditorPedido();
}

function unidadPorDefecto(prod) {
  if (prod.venta_por_peso) return "kg";
  return prod.unidades_paquete ? "bulto" : "u";
}

function itemDesdeProducto(prod, cantidad = 0, unidad = null) {
  return {
    producto_id: prod.id,
    nombre: prod.nombre,
    codigo: prod.codigo,
    cantidad,
    unidad: unidad || unidadPorDefecto(prod),
    por_bulto: prod.unidades_paquete || null,
    costo: Number(prod.costo) || 0,
    comprado: false
  };
}

function mostrarEditorPedido() {
  const p = pedidoActual;
  document.getElementById("pedido-titulo").textContent = `Pedido a ${p.proveedor_nombre || "proveedor"}`;
  const estado = document.getElementById("pedido-estado");
  estado.textContent = ESTADOS[p.estado];
  estado.className = `estado-pedido estado-${p.estado}`;
  document.getElementById("pedido-notas").value = p.notas || "";

  // Filas: todos los productos del proveedor + los que ya estaban en el pedido
  const enPedido = new Map(p.items.map((it) => [it.producto_id, it]));
  const delProveedor = productosDeProveedor(p.proveedor_id);
  filasPedido = delProveedor.map((prod) => {
    const it = enPedido.get(prod.id);
    // Datos frescos del producto, pero conservando lo que ya se había anotado
    return it ? { ...itemDesdeProducto(prod, it.cantidad, it.unidad), comprado: !!it.comprado } : itemDesdeProducto(prod);
  });
  p.items.forEach((it) => {
    if (!filasPedido.some((f) => f.producto_id === it.producto_id)) filasPedido.push({ ...it });
  });
  // Primero lo que tiene poco stock
  const bajo = (f) => {
    const prod = productosCache.find((x) => x.id === f.producto_id);
    return prod && estaBajo(prod) ? 0 : 1;
  };
  // Lo anotado en Faltantes va primero de todo
  const falta = (f) => (typeof faltanteDeProducto === "function" && faltanteDeProducto(f.producto_id) ? 0 : 1);
  filasPedido.sort((a, b) => falta(a) - falta(b) || bajo(a) - bajo(b) || a.nombre.localeCompare(b.nombre, "es"));

  // Lista para "agregar otro producto"
  document.getElementById("lista-todos-productos").innerHTML = productosCache
    .map((x) => `<option value="${esc(x.nombre)}">`)
    .join("");

  const recibido = p.estado === "recibido";
  document.getElementById("btn-pedido-recibir").classList.toggle("oculto", recibido || !permisos.stock);
  document.getElementById("btn-pedido-whatsapp").classList.toggle("oculto", recibido);
  document.getElementById("btn-pedido-guardar").classList.toggle("oculto", recibido);
  document.getElementById("btn-pedido-eliminar").classList.toggle("oculto", !!p._nuevo);
  document.getElementById("pedido-agregar").closest(".campo").classList.toggle("oculto", recibido);
  document.getElementById("pedido-notas").disabled = recibido;

  // Un pedido enviado o recibido se abre directo en la lista
  cambiarModoPedido(p.estado === "borrador" ? "armar" : "lista");
  modalPedido.classList.remove("oculto");
}

function renderizarFilasPedido() {
  const cont = document.getElementById("pedido-items");
  const recibido = pedidoActual.estado === "recibido";
  if (filasPedido.length === 0) {
    cont.innerHTML = `<p class="ayuda-panel">Este proveedor no tiene productos asignados. Agregalos abajo, o asigná el proveedor desde cada producto.</p>`;
    actualizarTotalPedido();
    return;
  }
  cont.innerHTML = "";
  filasPedido.forEach((f) => {
    const prod = productosCache.find((x) => x.id === f.producto_id);
    const bajo = prod && estaBajo(prod);
    const falta = typeof faltanteDeProducto === "function" ? faltanteDeProducto(f.producto_id) : null;
    const fila = document.createElement("div");
    fila.className = "fila-pedido" + (falta ? " con-faltante" : "");

    let opciones = "";
    if (prod?.venta_por_peso || f.unidad === "kg") {
      opciones = `<option value="kg">kg</option>`;
    } else {
      opciones = `<option value="u">unid.</option>`;
      if (f.por_bulto) opciones += `<option value="bulto">bulto x${esc(f.por_bulto)}</option>`;
    }

    fila.innerHTML = `
      <div>
        <div class="nombre">${esc(f.nombre)}${falta ? ` <span class="falta-marca ${falta.tipo}">📋 ${esc(TIPOS_FALTA[falta.tipo].texto)}</span>` : ""}</div>
        <div class="info ${bajo ? "bajo" : ""}">${
          prod ? `Stock: ${esc(formatoCantidad(prod.stock, prod))}${bajo ? ` (mín. ${esc(formatoCantidad(prod.stock_minimo, prod))}) ⚠️` : ""}` : "Producto ya no existe"
        }</div>
      </div>
      <input type="number" min="0" step="any" inputmode="decimal" placeholder="0" value="${f.cantidad || ""}" ${recibido ? "disabled" : ""}>
      <select ${recibido ? "disabled" : ""}>${opciones}</select>`;

    const input = fila.querySelector("input");
    const select = fila.querySelector("select");
    select.value = f.unidad;
    input.classList.toggle("con-cantidad", Number(f.cantidad) > 0);
    input.addEventListener("input", () => {
      f.cantidad = parseFloat(input.value) || 0;
      input.classList.toggle("con-cantidad", f.cantidad > 0);
      actualizarTotalPedido();
    });
    select.addEventListener("change", () => {
      f.unidad = select.value;
      actualizarTotalPedido();
    });
    cont.appendChild(fila);
  });
  actualizarTotalPedido();
}

function itemsConCantidad() {
  return filasPedido.filter((f) => Number(f.cantidad) > 0);
}

function actualizarTotalPedido() {
  const items = modoPedido === "armar" ? itemsConCantidad() : pedidoActual.items;
  const el = document.getElementById("pedido-total");
  if (!permisos.costos || items.length === 0) {
    el.textContent = items.length ? `${items.length} producto(s)` : "";
    return;
  }
  const total = items.reduce((s, it) => s + costoItem(it), 0);
  el.textContent = `${items.length} producto(s) · Total estimado: ${pesos(total)}`;
}

// Pasa lo anotado en las filas al pedido
function tomarFilas() {
  pedidoActual.items = itemsConCantidad().map((f) => ({ ...f }));
  pedidoActual.notas = document.getElementById("pedido-notas").value.trim();
}

function cambiarModoPedido(modo) {
  if (modoPedido === "armar" && modo === "lista" && pedidoActual.estado !== "recibido") tomarFilas();
  modoPedido = modo;
  document.querySelectorAll(".selector-modo button").forEach((b) => b.classList.toggle("activo", b.dataset.modo === modo));
  document.getElementById("pedido-modo-armar").classList.toggle("oculto", modo !== "armar");
  document.getElementById("pedido-modo-lista").classList.toggle("oculto", modo !== "lista");
  if (modo === "armar") renderizarFilasPedido();
  else renderizarChecklist();
}

document.querySelectorAll(".selector-modo button").forEach((b) =>
  b.addEventListener("click", () => cambiarModoPedido(b.dataset.modo))
);

// Modo lista: tildar lo comprado (se guarda al instante, aunque no haya señal)
function renderizarChecklist() {
  const cont = document.getElementById("pedido-checklist");
  const items = pedidoActual.items;
  if (items.length === 0) {
    cont.innerHTML = `<p class="ayuda-panel">El pedido está vacío. Volvé a "Armar" y poné cantidades.</p>`;
    actualizarTotalPedido();
    return;
  }
  cont.innerHTML = "";
  items.forEach((it) => {
    const label = document.createElement("label");
    label.className = "check-item" + (it.comprado ? " hecho" : "");
    label.innerHTML = `
      <input type="checkbox" ${it.comprado ? "checked" : ""} ${pedidoActual.estado === "recibido" ? "disabled" : ""}>
      <span class="cant">${esc(textoCantidad(it))}</span>
      <span>${esc(it.nombre)}</span>`;
    label.querySelector("input").addEventListener("change", (e) => {
      it.comprado = e.target.checked;
      label.classList.toggle("hecho", it.comprado);
      // Los tildes se guardan solos, así no se pierden si se cierra la app
      if (!pedidoActual._nuevo) guardarPedido(JSON.parse(JSON.stringify(pedidoActual)));
    });
    cont.appendChild(label);
  });
  actualizarTotalPedido();
}

// Agregar un producto de cualquier proveedor escribiendo su nombre
document.getElementById("pedido-agregar").addEventListener("change", (e) => {
  const nombre = sinTildes(e.target.value.trim());
  const prod = productosCache.find((p) => sinTildes(p.nombre) === nombre);
  e.target.value = "";
  if (!prod) return;
  const existente = filasPedido.find((f) => f.producto_id === prod.id);
  if (!existente) filasPedido.unshift(itemDesdeProducto(prod));
  renderizarFilasPedido();
  // Llevar el foco a la cantidad de ese producto
  const i = filasPedido.findIndex((f) => f.producto_id === prod.id);
  const input = document.querySelectorAll("#pedido-items .fila-pedido input")[i];
  if (input) input.focus();
});

function cerrarEditorPedido() {
  modalPedido.classList.add("oculto");
  pedidoActual = null;
}

document.getElementById("btn-cerrar-pedido").addEventListener("click", cerrarEditorPedido);

document.getElementById("btn-pedido-guardar").addEventListener("click", () => {
  if (modoPedido === "armar") tomarFilas();
  if (pedidoActual.items.length === 0) {
    dialogo({ icono: "📝", titulo: "El pedido está vacío", texto: "Poné la cantidad en al menos un producto.", soloAceptar: true });
    return;
  }
  delete pedidoActual._nuevo;
  guardarPedido(JSON.parse(JSON.stringify(pedidoActual)));
  avisar("Pedido guardado.");
  cerrarEditorPedido();
});

document.getElementById("btn-pedido-eliminar").addEventListener("click", async () => {
  const ok = await dialogo({
    icono: "🗑️",
    titulo: "¿Eliminar este pedido?",
    texto: pedidoActual.estado === "recibido" ? "Se borra solo el registro: el stock que ya se sumó no cambia." : "",
    textoSi: "Eliminar",
    peligro: true
  });
  if (!ok) return;
  const p = pedidosCache.find((x) => x.id === pedidoActual.id);
  if (p) {
    p._borrar = true;
    guardarPedidosLocal();
  }
  renderizarPedidos();
  cerrarEditorPedido();
  if (navigator.onLine) sincronizarTodo();
});

// 📲 WhatsApp: arma el mensaje y abre la conversación con el proveedor
function textoPedidoWhatsApp(p) {
  const prov = proveedoresCache.find((x) => x.id === p.proveedor_id);
  const saludo = prov?.contacto ? `Hola ${prov.contacto}!` : "Hola!";
  let txt = `${saludo} Te paso el pedido de ${NOMBRE_ALMACEN}:\n\n`;
  p.items.forEach((it) => (txt += `• ${textoCantidad(it)} ${it.nombre}\n`));
  if (p.notas) txt += `\n${p.notas}\n`;
  txt += `\nGracias!`;
  return txt;
}

document.getElementById("btn-pedido-whatsapp").addEventListener("click", () => {
  if (modoPedido === "armar") tomarFilas();
  if (pedidoActual.items.length === 0) {
    dialogo({ icono: "📝", titulo: "El pedido está vacío", texto: "Poné la cantidad en al menos un producto.", soloAceptar: true });
    return;
  }
  const prov = proveedoresCache.find((x) => x.id === pedidoActual.proveedor_id);
  const tel = telefonoWhatsApp(prov?.telefono);
  const url = `https://wa.me/${tel}?text=${encodeURIComponent(textoPedidoWhatsApp(pedidoActual))}`;
  window.open(url, "_blank");

  // Queda guardado como "enviado"
  delete pedidoActual._nuevo;
  if (pedidoActual.estado === "borrador") pedidoActual.estado = "enviado";
  guardarPedido(JSON.parse(JSON.stringify(pedidoActual)));
  if (!tel) avisar("El proveedor no tiene celular cargado: elegí el contacto en WhatsApp.");
  cerrarEditorPedido();
});

// 🖨️ Imprimir: hoja simple con casillas para tildar
document.getElementById("btn-pedido-imprimir").addEventListener("click", () => {
  if (modoPedido === "armar" && pedidoActual.estado !== "recibido") tomarFilas();
  const p = pedidoActual;
  if (p.items.length === 0) {
    dialogo({ icono: "📝", titulo: "El pedido está vacío", texto: "Poné la cantidad en al menos un producto.", soloAceptar: true });
    return;
  }
  const filas = p.items
    .map((it) => `<tr><td><span class="caja"></span></td><td><b>${esc(textoCantidad(it))}</b></td><td>${esc(it.nombre)}</td></tr>`)
    .join("");
  document.getElementById("zona-impresion").innerHTML = `
    <h1>${esc(NOMBRE_ALMACEN)} · Pedido a ${esc(p.proveedor_nombre)}</h1>
    <div>${esc(fechaCorta(p.creado_en))}${p.notas ? " · " + esc(p.notas) : ""}</div>
    <table><tr><th></th><th>Cantidad</th><th>Producto</th></tr>${filas}</table>`;
  document.body.classList.add("imprimiendo");
  window.print();
  setTimeout(() => document.body.classList.remove("imprimiendo"), 500);
});

// 📥 Llegó el pedido: suma las cantidades al stock
document.getElementById("btn-pedido-recibir").addEventListener("click", async () => {
  if (modoPedido === "armar") tomarFilas();
  const p = pedidoActual;
  if (p.items.length === 0) {
    dialogo({ icono: "📝", titulo: "El pedido está vacío", texto: "No hay nada para sumar al stock.", soloAceptar: true });
    return;
  }
  // Si se tildó algo en la lista, se suma solo lo tildado (lo que no se consiguió no entra)
  const hayTildes = p.items.some((it) => it.comprado);
  const aSumar = hayTildes ? p.items.filter((it) => it.comprado) : p.items;

  const lineas = aSumar.map((it) => {
    const prod = productosCache.find((x) => x.id === it.producto_id);
    const factor = it.unidad === "bulto" ? Number(it.por_bulto) || 1 : 1;
    const suma = (Number(it.cantidad) || 0) * factor;
    return { it, prod, suma };
  });
  const detalle = lineas
    .map((l) => `• ${l.it.nombre}: +${formatoCantidad(l.suma, l.prod || { venta_por_peso: l.it.unidad === "kg" })}`)
    .join("\n");

  const ok = await dialogo({
    icono: "📥",
    titulo: "¿Sumar al stock?",
    texto: (hayTildes ? "Solo lo que está tildado:\n" : "") + detalle +
      "\n\nSi llegó distinto a lo pedido, cancelá y corregí las cantidades primero.",
    textoSi: "Sumar al stock"
  });
  if (!ok) return;

  const ahora = new Date().toISOString();
  for (const l of lineas) {
    if (!l.prod) continue;
    const actualizado = { ...l.prod, stock: Math.round((Number(l.prod.stock) + l.suma) * 1000) / 1000, actualizado_en: ahora };
    await guardarProductoDB(actualizado, "UPSERT");
  }
  delete p._nuevo;
  p.estado = "recibido";
  guardarPedido(JSON.parse(JSON.stringify(p)));
  if (typeof quitarFaltantesRecibidos === "function") quitarFaltantesRecibidos(p);
  cerrarEditorPedido();
  await recargarDatos();
  sincronizarTodo();
  avisar(`Stock actualizado: ${lineas.filter((l) => l.prod).length} producto(s).`);
});

document.getElementById("btn-nuevo-pedido").addEventListener("click", () => nuevoPedido());
