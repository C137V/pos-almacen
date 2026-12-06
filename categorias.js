// ==========================================
// CATEGORÍAS DE PRODUCTOS (las arma el dueño)
// Se guardan en Supabase (configuracion.categorias, script 13)
// y una copia en el dispositivo para usar sin internet.
// ==========================================
const CLAVE_CATEGORIAS = "pos_categorias";
const CATEGORIAS_INICIALES = ["Almacén", "Bebidas", "Lácteos y Frescos", "Panadería", "Fiambrería", "Limpieza", "Perfumería", "Golosinas", "Otros"];

let categorias = (() => {
  try {
    const l = JSON.parse(localStorage.getItem(CLAVE_CATEGORIAS));
    return Array.isArray(l) && l.length ? l : [...CATEGORIAS_INICIALES];
  } catch {
    return [...CATEGORIAS_INICIALES];
  }
})();

function guardarCategoriasLocal() {
  localStorage.setItem(CLAVE_CATEGORIAS, JSON.stringify(categorias));
}

function ordenarCategorias(lista) {
  // "Otros" siempre al final
  return [...new Set(lista)].sort((a, b) => (a === "Otros") - (b === "Otros") || a.localeCompare(b, "es"));
}

// Todas las que hay que mostrar: las de la lista + las que ya tienen productos
function categoriasParaElegir(extra = "") {
  const deProductos = productosCache.map((p) => p.categoria).filter(Boolean);
  return ordenarCategorias([...categorias, ...deProductos, ...(extra ? [extra] : [])]);
}

function llenarSelectorCategorias(valor = "Almacén") {
  const select = document.getElementById("categoria");
  select.innerHTML = categoriasParaElegir(valor).map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  select.value = valor;
  document.getElementById("btn-editar-categorias").classList.toggle("oculto", !permisos.dueno);
}

// Para el Excel: busca la categoría parecida; si no existe, queda con el nombre que traía
function categoriaDesdeTexto(texto) {
  const limpio = String(texto ?? "").trim();
  if (!limpio) return null;
  const s = sinTildes(limpio);
  const lista = categoriasParaElegir();
  return lista.find((c) => sinTildes(c) === s) || lista.find((c) => sinTildes(c).startsWith(s) || s.startsWith(sinTildes(c))) || limpio;
}

// ---------- Nube ----------
async function bajarCategorias() {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/configuracion?id=eq.1&select=categorias`, { headers: headersSupabase() });
  if (!r.ok) return; // todavía no se corrió el script 13
  const [fila] = await r.json();
  if (fila && Array.isArray(fila.categorias) && fila.categorias.length) {
    categorias = ordenarCategorias(fila.categorias);
    guardarCategoriasLocal();
  }
}

async function subirCategorias(lista) {
  lista = ordenarCategorias(lista);
  const r = await fetch(`${SUPABASE_URL}/rest/v1/configuracion?id=eq.1`, {
    method: "PATCH",
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
    body: JSON.stringify({ categorias: lista })
  });
  if (r.status === 400) throw new Error("Falta correr el script 13_categorias.sql en Supabase.");
  if (!r.ok) await lanzarErrorRespuesta(r, "Error guardando categorías");
  const filas = await r.json();
  if (!filas.length) throw new Error("Solo el dueño puede cambiar las categorías.");
  categorias = lista;
  guardarCategoriasLocal();
}

// Pasa todos los productos de una categoría a otra (en la nube y en este dispositivo)
async function moverProductosDeCategoria(desde, hacia) {
  const afectados = productosCache.filter((p) => p.categoria === desde);
  if (!afectados.length) return 0;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/productos?categoria=eq.${encodeURIComponent(desde)}`, {
    method: "PATCH",
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=minimal" }),
    body: JSON.stringify({ categoria: hacia, actualizado_en: new Date().toISOString() })
  });
  if (!r.ok) await lanzarErrorRespuesta(r, "Error moviendo productos");
  await new Promise((resolve) => {
    const tx = db.transaction("productos", "readwrite");
    const store = tx.objectStore("productos");
    afectados.forEach((p) => { p.categoria = hacia; store.put(p); });
    tx.oncomplete = resolve;
    tx.onerror = resolve;
  });
  renderizarLista();
  return afectados.length;
}

// ---------- Ventana para editar ----------
const modalCategorias = document.getElementById("modal-categorias");

function cuantosEn(cat) {
  return productosCache.filter((p) => p.categoria === cat).length;
}

function dibujarCategorias() {
  const cont = document.getElementById("lista-categorias");
  cont.innerHTML = "";
  categoriasParaElegir().forEach((c) => {
    const n = cuantosEn(c);
    const fila = document.createElement("div");
    fila.className = "fila-categoria";
    fila.innerHTML = `
      <div><strong>${esc(c)}</strong> <span class="item-sub">${n} producto${n === 1 ? "" : "s"}</span></div>
      <div class="acciones-categoria">
        <button type="button" class="btn-mini" data-accion="renombrar" title="Cambiar nombre">✎</button>
        <button type="button" class="btn-mini peligro" data-accion="borrar" title="Borrar">🗑</button>
      </div>`;
    fila.querySelector('[data-accion="renombrar"]').addEventListener("click", () => renombrarCategoria(c));
    fila.querySelector('[data-accion="borrar"]').addEventListener("click", () => borrarCategoria(c));
    cont.appendChild(fila);
  });
}

function abrirCategorias() {
  if (!permisos.dueno) return;
  document.getElementById("nueva-categoria").value = "";
  dibujarCategorias();
  modalCategorias.classList.remove("oculto");
}

function cerrarCategorias() {
  modalCategorias.classList.add("oculto");
  // Si el formulario de producto está abierto, se actualiza su lista
  const select = document.getElementById("categoria");
  const lista = categoriasParaElegir();
  llenarSelectorCategorias(lista.includes(select.value) ? select.value : lista[0]);
}

async function conInternet(accion) {
  if (!navigator.onLine) {
    dialogo({ icono: "📶", titulo: "Sin internet", texto: "Para cambiar las categorías hace falta conexión.", soloAceptar: true });
    return;
  }
  const boton = document.activeElement?.tagName === "BUTTON" ? document.activeElement : document.getElementById("btn-agregar-categoria");
  try {
    await conRuedita(boton, accion);
  } catch (err) {
    dialogo({ icono: "❌", titulo: "No se pudo guardar", texto: err instanceof TypeError ? "Sin conexión a internet." : err.message, soloAceptar: true });
  }
  dibujarCategorias();
}

function existeCategoria(nombre, salvo = "") {
  return categoriasParaElegir().find((c) => sinTildes(c) === sinTildes(nombre) && c !== salvo);
}

async function agregarCategoria() {
  const input = document.getElementById("nueva-categoria");
  const nombre = input.value.trim().replace(/\s+/g, " ");
  if (!nombre) { input.focus(); return; }
  if (existeCategoria(nombre)) { avisar(`"${nombre}" ya existe.`); return; }
  await conInternet(async () => {
    await subirCategorias([...categoriasParaElegir(), nombre]);
    input.value = "";
    avisar(`Categoría "${nombre}" creada.`);
  });
}

async function renombrarCategoria(vieja) {
  const r = await dialogo({ icono: "✎", titulo: `Cambiar nombre de "${vieja}"`, textoSi: "Guardar", campo: { etiqueta: "Nombre nuevo", valor: vieja } });
  const nueva = (r || "").trim().replace(/\s+/g, " ");
  if (!nueva || nueva === vieja) return;
  const yaExiste = existeCategoria(nueva, vieja);
  if (yaExiste) {
    const ok = await dialogo({
      icono: "🔀",
      titulo: `"${yaExiste}" ya existe`,
      texto: `¿Juntar las dos? Los ${cuantosEn(vieja)} productos de "${vieja}" pasan a "${yaExiste}".`,
      textoSi: "Juntar"
    });
    if (!ok) return;
  }
  const destino = yaExiste || nueva;
  await conInternet(async () => {
    const n = await moverProductosDeCategoria(vieja, destino);
    await subirCategorias(categoriasParaElegir().filter((c) => c !== vieja).concat(destino));
    avisar(`Listo: "${vieja}" ahora es "${destino}"${n ? ` (${n} productos)` : ""}.`);
  });
}

async function borrarCategoria(cat) {
  const resto = categoriasParaElegir().filter((c) => c !== cat);
  if (!resto.length) { avisar("Tiene que quedar al menos una categoría."); return; }
  const destino = resto.includes("Otros") ? "Otros" : resto[0];
  const n = cuantosEn(cat);
  const ok = await dialogo({
    icono: "🗑",
    titulo: `¿Borrar "${cat}"?`,
    texto: n ? `Tiene ${n} producto${n === 1 ? "" : "s"}: pasan a "${destino}". Los productos no se borran.` : "No tiene productos.",
    textoSi: "Borrar",
    peligro: true
  });
  if (!ok) return;
  await conInternet(async () => {
    await moverProductosDeCategoria(cat, destino);
    const lista = resto.includes(destino) ? resto : [...resto, destino];
    await subirCategorias(lista);
    avisar(`Categoría "${cat}" borrada.`);
  });
}

document.getElementById("btn-editar-categorias").addEventListener("click", abrirCategorias);
document.getElementById("btn-cerrar-categorias").addEventListener("click", cerrarCategorias);
document.getElementById("btn-agregar-categoria").addEventListener("click", agregarCategoria);
document.getElementById("nueva-categoria").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); agregarCategoria(); }
});
