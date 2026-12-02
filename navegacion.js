// ==========================================
// BOTÓN "ATRÁS" DEL CELULAR
// En vez de cerrar la app: cierra la ventana abierta o vuelve a la pantalla inicial.
// En la pantalla inicial pide apretarlo dos veces para salir.
// (Usa funciones y datos de los otros archivos)
// ==========================================
let ultimoAtrasParaSalir = 0;

// Algunas ventanas necesitan cerrarse "a su manera" (apagar la cámara, avisar que se canceló...)
const CERRAR_VENTANA = {
  "modal-camara": () => cerrarCamara(),
  "modal-ficha": () => cerrarFicha(),
  "modal-proveedor": () => cerrarFormProveedor(null),
  "modal-pedido": () => cerrarEditorPedido()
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
    responderDialogo(false);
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

// Se deja siempre un paso "de reserva" en el historial para poder atrapar el botón atrás
history.replaceState({ inicio: true }, "");
history.pushState({ reserva: true }, "");

window.addEventListener("popstate", () => {
  if (manejarAtras()) {
    history.pushState({ reserva: true }, "");
    return;
  }
  if (Date.now() - ultimoAtrasParaSalir < 2500) {
    history.back(); // segunda vez seguida: se sale de la app
    return;
  }
  ultimoAtrasParaSalir = Date.now();
  avisar("Apretá atrás otra vez para salir");
  history.pushState({ reserva: true }, "");
});
