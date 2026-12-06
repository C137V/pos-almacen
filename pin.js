// ==========================================
// ENTRADA CON PIN (computadora del mostrador)
// Cada persona entra UNA vez con email y contraseña y elige un PIN.
// Después entra con el PIN. El PIN se guarda cifrado (nunca a la vista)
// y sirve solo en este dispositivo.
// (Usa funciones y datos de app.js)
// ==========================================
const CLAVE_USUARIOS = "pos_usuarios_guardados";
let usuariosGuardados = leerJSONGuardado(CLAVE_USUARIOS) || [];

function guardarUsuariosGuardados() {
  localStorage.setItem(CLAVE_USUARIOS, JSON.stringify(usuariosGuardados));
}

function hayUsuariosGuardados() {
  return usuariosGuardados.length > 0;
}

async function hashPin(pin, sal) {
  const datos = new TextEncoder().encode(`${sal}:${pin}`);
  const h = await crypto.subtle.digest("SHA-256", datos);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

function salAleatoria() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

// app.js avisa acá cada vez que la sesión o el perfil cambian, para mantener al día lo guardado
function actualizarSesionGuardada(nueva) {
  if (!nueva?.user?.id) return;
  const u = usuariosGuardados.find((x) => x.id === nueva.user.id);
  if (u) {
    u.sesion = nueva;
    guardarUsuariosGuardados();
  }
}

function actualizarPerfilGuardado(p) {
  if (!p?.id) return;
  const u = usuariosGuardados.find((x) => x.id === p.id);
  if (u) {
    u.perfil = p;
    u.nombre = p.nombre || u.nombre;
    guardarUsuariosGuardados();
  }
}

function olvidarUsuarioGuardado(id) {
  usuariosGuardados = usuariosGuardados.filter((u) => u.id !== id);
  guardarUsuariosGuardados();
}

function tienePinEnEsteDispositivo(id) {
  return usuariosGuardados.some((u) => u.id === id);
}

// Después de entrar con email: ofrecer elegir un PIN
async function ofrecerPin() {
  if (!sesion || !permisos.activo || tienePinEnEsteDispositivo(sesion.user.id)) return;

  while (true) {
    const pin = await dialogo({
      icono: "🔢",
      titulo: "Elegí tu PIN",
      texto: "4 números para entrar rápido en esta computadora, sin email ni contraseña.",
      textoSi: "Siguiente",
      textoNo: "Ahora no",
      fijo: true,
      campo: { etiqueta: "PIN (4 números)", valor: "", tipo: "password", numerico: true, largo: 4 }
    });
    if (pin === null) return;

    if (!/^\d{4}$/.test(pin)) {
      await dialogo({ icono: "⚠️", titulo: "Tienen que ser 4 números", soloAceptar: true, fijo: true });
      continue;
    }
    // El PIN identifica a la persona: no puede repetirse en esta computadora
    let repetido = false;
    for (const u of usuariosGuardados) {
      if ((await hashPin(pin, u.sal)) === u.pin_hash) repetido = true;
    }
    if (repetido) {
      await dialogo({ icono: "⚠️", titulo: "Ese PIN ya lo usa otra persona", texto: "Elegí otro.", soloAceptar: true });
      continue;
    }
    const repetir = await dialogo({
      icono: "🔢",
      titulo: "Repetí el PIN",
      textoSi: "Guardar PIN",
      textoNo: "Cancelar",
      fijo: true,
      campo: { etiqueta: "PIN otra vez", valor: "", tipo: "password", numerico: true, largo: 4 }
    });
    if (repetir === null) return;
    if (repetir !== pin) {
      await dialogo({ icono: "⚠️", titulo: "No coinciden", texto: "Probá de nuevo.", soloAceptar: true });
      continue;
    }

    const sal = salAleatoria();
    usuariosGuardados.push({
      id: sesion.user.id,
      email: sesion.user.email,
      nombre: perfil?.nombre || sesion.user.email,
      sal,
      pin_hash: await hashPin(pin, sal),
      sesion,
      perfil
    });
    guardarUsuariosGuardados();
    avisar("PIN guardado. La próxima vez entrás con tu PIN.");
    return;
  }
}

// ---------- Pantalla del PIN ----------
const pantallaPin = document.getElementById("pantalla-pin");
let pinEscrito = "";
let intentosFallidos = 0;
let bloqueadoHasta = 0;
let probandoPin = false;

function mensajePin(texto, tipo = "") {
  const el = document.getElementById("pin-mensaje");
  el.textContent = texto;
  el.className = "login-mensaje " + tipo;
}

function dibujarPuntosPin() {
  document.querySelectorAll("#pin-puntos span").forEach((s, i) => s.classList.toggle("lleno", i < pinEscrito.length));
}

function mostrarPantallaPin(mensaje = "") {
  document.getElementById("pantalla-login").classList.add("oculto");
  document.getElementById("pantalla-pendiente").classList.add("oculto");
  pantallaPin.classList.remove("oculto");
  pinEscrito = "";
  dibujarPuntosPin();
  mensajePin(mensaje || "Ingresá tu PIN", mensaje ? "error" : "");
}

function ocultarPantallaPin() {
  pantallaPin.classList.add("oculto");
}

// Decide qué pantalla de ingreso mostrar
function mostrarPantallaInicio(mensaje = "") {
  if (hayUsuariosGuardados()) mostrarPantallaPin(mensaje);
  else mostrarPantallaLogin(mensaje);
}

async function teclaPin(t) {
  if (probandoPin) return;
  if (Date.now() < bloqueadoHasta) {
    mensajePin(`Esperá ${Math.ceil((bloqueadoHasta - Date.now()) / 1000)} segundos.`, "error");
    return;
  }
  if (t === "borrar") pinEscrito = pinEscrito.slice(0, -1);
  else if (/^\d$/.test(t) && pinEscrito.length < 4) pinEscrito += t;
  dibujarPuntosPin();
  if (pinEscrito.length === 4) await probarPin(pinEscrito);
}

async function probarPin(pin) {
  probandoPin = true;
  try {
    for (const u of usuariosGuardados) {
      if ((await hashPin(pin, u.sal)) === u.pin_hash) {
        intentosFallidos = 0;
        pinEscrito = "";
        dibujarPuntosPin();
        guardarSesion(u.sesion);
        guardarPerfil(u.perfil || null);
        ocultarPantallaPin();
        await entrarALaApp();
        if (sesion) avisar(`Hola, ${perfil?.nombre || u.nombre}!`);
        return;
      }
    }
    intentosFallidos++;
    pinEscrito = "";
    dibujarPuntosPin();
    const caja = pantallaPin.querySelector(".login-caja");
    caja.classList.remove("sacudir");
    void caja.offsetWidth;
    caja.classList.add("sacudir");
    if (intentosFallidos >= 5) {
      intentosFallidos = 0;
      bloqueadoHasta = Date.now() + 30000;
      mensajePin("Demasiados intentos. Esperá 30 segundos.", "error");
    } else {
      mensajePin("PIN incorrecto", "error");
    }
  } finally {
    probandoPin = false;
  }
}

document.querySelectorAll("#teclado-pin button").forEach((b) =>
  b.addEventListener("click", () => teclaPin(b.dataset.tecla))
);

// Teclado físico en la pantalla del PIN
document.addEventListener("keydown", (e) => {
  if (pantallaPin.classList.contains("oculto")) return;
  if (/^\d$/.test(e.key)) { e.preventDefault(); teclaPin(e.key); }
  else if (e.key === "Backspace") { e.preventDefault(); teclaPin("borrar"); }
});

document.getElementById("btn-pin-email").addEventListener("click", () => {
  ocultarPantallaPin();
  mostrarPantallaLogin();
});

document.getElementById("btn-volver-pin").addEventListener("click", () => mostrarPantallaPin());

// "Salir": cambiar de usuario (queda todo guardado) o cerrar del todo
async function cambiarUsuario() {
  if (typeof avisarMeVoy === "function") avisarMeVoy();
  guardarSesion(null);
  guardarPerfil(null);
  document.querySelectorAll(".modal").forEach((m) => {
    if (m.id !== "modal-dialogo") m.classList.add("oculto");
  });
  mostrarPantallaInicio();
}


// Encabezados para subir a la nube algo que registró OTRA persona en este aparato
// (por ejemplo, Paula vendió y antes de que se subiera cambiaron de usuario con el PIN).
// Usa el pase guardado de esa persona; si venció, lo renueva.
async function headersDeUsuario(id, extra = {}) {
  if (id === sesion?.user?.id) return headersSupabase(extra);
  const u = usuariosGuardados.find((x) => x.id === id);
  if (!u?.sesion?.refresh_token) return null;
  if (!u.sesion.expires_at || u.sesion.expires_at - Date.now() / 1000 < 120) {
    try {
      const d = await pedirAuth("token?grant_type=refresh_token", { refresh_token: u.sesion.refresh_token });
      u.sesion = sesionDesdeRespuesta(d);
      guardarUsuariosGuardados();
    } catch {
      return null;
    }
  }
  return { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${u.sesion.access_token}`, ...extra };
}
