// ==========================================
// QUIÉN ESTÁ CONECTADO
// - Computadora: abajo del menú de la izquierda.
// - Celular y computadora: arriba de todo en la ventana 👥 Usuarios.
// Cada aparato avisa "estoy acá" cada 20 segundos y "me voy" al cerrar (script 16).
// La lista se actualiza cada 10 segundos.
// ==========================================
const CADA_CUANTO_AVISO = 20 * 1000;
const CADA_CUANTO_LISTA = 10 * 1000;
let presenciaDisponible = true; // se apaga si todavía no se corrió el script 16
let ultimaListaConectados = null;

function dondeEstoy() {
  return window.matchMedia("(pointer: fine)").matches ? "Computadora" : "Celular";
}

function hayAlguienAdentro() {
  const enIngreso = ["pantalla-login", "pantalla-pin", "pantalla-pendiente"].some(
    (id) => !document.getElementById(id).classList.contains("oculto")
  );
  return !enIngreso && !!sesion && !!permisos.activo;
}

async function rpcPresencia(nombre, cuerpo = {}, token = sesion?.access_token) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nombre}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo)
  });
  if (r.status === 404) { presenciaDisponible = false; return null; }
  if (!r.ok) return null;
  const texto = await r.text();
  return texto ? JSON.parse(texto) : null;
}

function htmlConectados(lista) {
  const yo = sesion?.user?.id;
  if (!lista.length) return `<div class="item-sub">Nadie conectado</div>`;
  return lista.map((u) => `
    <div class="conectado">
      <span class="punto-verde"></span>
      <span class="conectado-nombre">${esc(u.nombre || "Sin nombre")}${u.id === yo ? " <small>(vos)</small>" : ""}</span>
      <span class="conectado-donde" title="${esc(u.donde || "")}">${u.donde === "Celular" ? "📱" : "💻"}</span>
    </div>`).join("");
}

function dibujarConectados(lista) {
  ultimaListaConectados = lista;
  const html = lista ? htmlConectados(lista) : "";
  [["en-linea", "en-linea-lista"], ["usuarios-en-linea", "usuarios-en-linea-lista"]].forEach(([cajaId, listaId]) => {
    const caja = document.getElementById(cajaId);
    if (!caja) return;
    caja.classList.toggle("oculto", !lista);
    document.getElementById(listaId).innerHTML = html;
  });
}

async function avisarEstoyAca() {
  if (!presenciaDisponible || !navigator.onLine || document.hidden || !hayAlguienAdentro()) return;
  try { await rpcPresencia("marcar_conectado", { donde: dondeEstoy() }); } catch {}
}

async function actualizarConectados() {
  if (!presenciaDisponible || !navigator.onLine || document.hidden || !hayAlguienAdentro()) return;
  try {
    const lista = await rpcPresencia("quienes_conectados");
    if (!presenciaDisponible) dibujarConectados(null);
    else if (Array.isArray(lista)) dibujarConectados(lista);
  } catch {}
}

// "Me voy": se manda aunque la página se esté cerrando (keepalive)
function avisarMeVoy(token = sesion?.access_token) {
  if (!presenciaDisponible || !token) return;
  try {
    fetch(`${SUPABASE_URL}/rest/v1/rpc/marcar_desconectado`, {
      method: "POST",
      keepalive: true,
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}"
    }).catch(() => {});
  } catch {}
}

// Apenas alguien entra (o cambia de usuario con el PIN)
async function latidoPresencia() {
  await avisarEstoyAca();
  await actualizarConectados();
}

setInterval(avisarEstoyAca, CADA_CUANTO_AVISO);
setInterval(actualizarConectados, CADA_CUANTO_LISTA);

// Al volver a la app: aviso enseguida. Al cerrarla o pasar a otra app (celular): "me voy".
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (dondeEstoy() === "Celular") avisarMeVoy(); }
  else latidoPresencia();
});
window.addEventListener("pagehide", () => avisarMeVoy());
window.addEventListener("online", latidoPresencia);
setTimeout(latidoPresencia, 2000);
