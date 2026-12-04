// ==========================================
// QUIÉN ESTÁ CONECTADO (abajo del menú de la izquierda, en la computadora)
// Cada aparato avisa "estoy acá" cada minuto (script 16).
// ==========================================
const CADA_CUANTO_PRESENCIA = 60 * 1000;
let presenciaDisponible = true; // se apaga si todavía no se corrió el script 16

function dondeEstoy() {
  return window.matchMedia("(pointer: fine)").matches ? "Computadora" : "Celular";
}

function hayAlguienAdentro() {
  const enIngreso = ["pantalla-login", "pantalla-pin", "pantalla-pendiente"].some(
    (id) => !document.getElementById(id).classList.contains("oculto")
  );
  return !enIngreso && sesion && permisos.activo;
}

async function rpcPresencia(nombre, cuerpo = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nombre}`, {
    method: "POST",
    headers: headersSupabase({ "Content-Type": "application/json" }),
    body: JSON.stringify(cuerpo)
  });
  if (r.status === 404) { presenciaDisponible = false; return null; }
  if (!r.ok) return null;
  const texto = await r.text();
  return texto ? JSON.parse(texto) : null;
}

function dibujarConectados(lista) {
  const cont = document.getElementById("en-linea-lista");
  const caja = document.getElementById("en-linea");
  if (!cont) return;
  caja.classList.toggle("oculto", !lista);
  if (!lista) return;
  const yo = sesion?.user?.id;
  cont.innerHTML = lista.length
    ? lista.map((u) => `
        <div class="conectado">
          <span class="punto-verde"></span>
          <span class="conectado-nombre">${esc(u.nombre || "Sin nombre")}${u.id === yo ? " <small>(vos)</small>" : ""}</span>
          <span class="conectado-donde" title="${esc(u.donde || "")}">${u.donde === "Celular" ? "📱" : "💻"}</span>
        </div>`).join("")
    : `<div class="item-sub">Nadie más conectado</div>`;
}

async function latidoPresencia() {
  if (!presenciaDisponible || !navigator.onLine || document.hidden || !hayAlguienAdentro()) return;
  try {
    await rpcPresencia("marcar_conectado", { donde: dondeEstoy() });
    if (!presenciaDisponible) { dibujarConectados(null); return; }
    const lista = await rpcPresencia("quienes_conectados");
    if (Array.isArray(lista)) dibujarConectados(lista);
  } catch {
    // sin conexión: se vuelve a intentar en el próximo minuto
  }
}

setInterval(latidoPresencia, CADA_CUANTO_PRESENCIA);
document.addEventListener("visibilitychange", () => { if (!document.hidden) latidoPresencia(); });
window.addEventListener("online", latidoPresencia);
setTimeout(latidoPresencia, 3000);
