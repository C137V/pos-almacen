// ==========================================
// BOTÓN "ATRÁS" DEL CELULAR
// En vez de cerrar la app: cierra la ventana abierta o vuelve a la pantalla inicial.
// En la pantalla inicial pide apretarlo dos veces para salir.
// (Usa funciones y datos de los otros archivos)
// ==========================================

// Algunas ventanas necesitan cerrarse "a su manera" (apagar la cámara, avisar que se canceló...)
const CERRAR_VENTANA = {
  "modal-camara": () => cerrarCamara(),
  "modal-ficha": () => cerrarFicha(),
  "modal-proveedor": () => cerrarFormProveedor(null),
  "modal-pedido": () => cerrarEditorPedido(),
  "modal-categorias": () => cerrarCategorias()
};

function ventanaDeArriba() {
  const abiertas = [...document.querySelectorAll(".modal")].filter((m) => !m.classList.contains("oculto"));
  if (!abiertas.length) return null;
  // La que está más arriba: mayor z-index y, a igual z-index, la última en la página
  return abiertas.reduce((arriba, m) => {
    const z = parseInt(getComputedStyle(m).zIndex, 10) || 0;
    const zArriba = parseInt(getComputedStyle(arriba).zIndex, 10) || 0;
    return z >= zArriba ? m : arriba;
  });
}

function pantallaDeInicio() {
  return permisos.caja ? "caja" : "productos";
}

// Devuelve true si "atrás" hizo algo dentro de la app
function manejarAtras() {
  const enIngreso = ["pantalla-login", "pantalla-pin", "pantalla-pendiente"].some(
    (id) => !document.getElementById(id).classList.contains("oculto")
  );
  if (enIngreso) return false;

  // 1) Una ventana de confirmación abierta: se cancela
  if (resolverDialogo) {
    if (!dialogoFijo) responderDialogo(false);
    return true;
  }
  // 2) Cualquier otra ventana: se cierra la de más arriba
  const ventana = ventanaDeArriba();
  if (ventana) {
    const cerrar = CERRAR_VENTANA[ventana.id];
    if (cerrar) cerrar();
    else ventana.classList.add("oculto");
    return true;
  }
  // 3) En otra pestaña: volver a la de inicio
  if (vistaActual !== pantallaDeInicio()) {
    cambiarVista(pantallaDeInicio());
    window.scrollTo(0, 0);
    return true;
  }
  // 4) Buscando algo en Productos: limpiar la búsqueda
  const buscar = document.getElementById("input-buscar");
  if (vistaActual === "productos" && buscar.value) {
    buscar.value = "";
    renderizarLista();
    return true;
  }
  return false;
}

// ---------- Pasos "de reserva" en el historial ----------
// Chrome en Android ignora los pasos que una página agrega sin que la persona haya
// tocado algo (para que ninguna página impida salir). Por eso los pasos de reserva
// se agregan cuando se toca la pantalla o una tecla, y se dejan varios por si se
// aprieta "atrás" muchas veces seguidas (cerrar varias ventanas).
const MAX_RESERVAS = 3;
let reservas = 0;
let ignorarPop = 0;
let esperandoSalida = false;

history.replaceState({ nav: "inicio" }, "");

function recargarReservas() {
  esperandoSalida = false;
  while (reservas < MAX_RESERVAS) {
    history.pushState({ nav: "reserva" }, "");
    reservas++;
  }
}

["click", "keydown", "touchend", "pointerup"].forEach((ev) =>
  document.addEventListener(ev, recargarReservas, true)
);

window.addEventListener("popstate", () => {
  if (ignorarPop > 0) {
    ignorarPop--;
    return;
  }
  reservas = Math.max(0, reservas - 1);
  if (manejarAtras()) return;

  // En la pantalla de inicio sin nada abierto: el próximo "atrás" sale de la app
  if (!esperandoSalida) {
    esperandoSalida = true;
    avisar("Apretá atrás otra vez para salir");
  }
  // Se sacan las reservas que queden, así el siguiente "atrás" cierra de verdad
  if (reservas > 0) {
    ignorarPop++;
    history.go(-reservas);
    reservas = 0;
  }
});

// ==========================================
// ATAJOS DE PESTAÑAS (F1 a F5) Y CURSOR LISTO PARA ESCRIBIR
// ==========================================
const TECLAS_PESTANAS = { F1: "caja", F2: "productos", F3: "proveedores", F4: "pedidos", F5: "panel", F6: "personal" };
const CAMPO_DE_VISTA = { caja: "ticket-codigo", productos: "input-buscar", proveedores: "buscar-proveedor" };
// En celulares y tablets no se pone el cursor solo (abriría el teclado en pantalla)
const hayTecladoFisico = window.matchMedia("(pointer: fine)").matches;

// Muestra la tecla en cada pestaña (solo en la computadora)
document.querySelectorAll(".pestana").forEach((b) => {
  const tecla = Object.keys(TECLAS_PESTANAS).find((k) => TECLAS_PESTANAS[k] === b.dataset.vista);
  if (tecla && hayTecladoFisico) b.insertAdjacentHTML("beforeend", ` <kbd class="tecla-pestana">${tecla}</kbd>`);
});

function enfocarVista(vista = vistaActual) {
  if (!hayTecladoFisico || hayModalAbierto() || resolverDialogo) return;
  const el = document.getElementById(CAMPO_DE_VISTA[vista]);
  if (!el || el.offsetParent === null) return; // oculto (por ej. caja sin turno abierto)
  el.focus({ preventScroll: true });
}

document.addEventListener("keydown", (e) => {
  const vista = TECLAS_PESTANAS[e.key];
  if (!vista) return;
  e.preventDefault(); // F1 abre la ayuda del navegador y F5 recarga: acá cambian de pestaña
  if (hayModalAbierto() || resolverDialogo) return;
  const pestana = document.querySelector(`.pestana[data-vista="${vista}"]`);
  const pestanas = document.getElementById("pestanas");
  if (!pestana || pestana.classList.contains("oculto") || pestanas.classList.contains("oculto")) return;
  pestana.click();
});

// Al cerrar cualquier ventana, el cursor vuelve al buscador de la pestaña
// (solo si no quedó en otro campo)
const observadorVentanas = new MutationObserver(() => {
  setTimeout(() => {
    const libre = !document.activeElement || document.activeElement === document.body;
    if (libre) enfocarVista();
  }, 50);
});
document.querySelectorAll(".modal").forEach((m) => observadorVentanas.observe(m, { attributes: true, attributeFilter: ["class"] }));

// En la caja con el cursor en el buscador: Shift solo (sin escribir) = egreso
let shiftSolo = false;
document.getElementById("ticket-codigo").addEventListener("keydown", (e) => {
  shiftSolo = e.key === "Shift" && !e.repeat;
});
document.getElementById("ticket-codigo").addEventListener("keyup", (e) => {
  if (e.key === "Shift" && shiftSolo && !e.target.value) {
    e.target.blur();
    abrirEgreso();
  }
  shiftSolo = false;
});
