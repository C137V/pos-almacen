// ==========================================
// EFECTOS DE LOS BOTONES
// - Se levantan al pasar el cursor (en style.css)
// - Tilde verde al cobrar o guardar
// - Tiemblan si falta un dato
// - Bip (y vibración en el celular) al escanear
// - Ruedita mientras se guarda algo que necesita internet
// - Latido suave para llamar la atención (Cerrar turno de noche)
// ==========================================

// Hace temblar un campo o botón (ej: falta el monto)
function sacudir(el) {
  if (typeof el === "string") el = document.getElementById(el);
  if (!el) return;
  el.classList.remove("sacudir");
  void el.offsetWidth; // reinicia la animación
  el.classList.add("sacudir");
  if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
  setTimeout(() => el.classList.remove("sacudir"), 450);
}

// Pone el botón en verde con un tilde un ratito (ej: "✓ Cobrado")
function confirmarBoton(el, texto = "Listo") {
  if (typeof el === "string") el = document.getElementById(el);
  if (!el || el.dataset.confirmando) return;
  el.dataset.confirmando = "1";
  const antes = el.innerHTML;
  el.classList.add("confirmado");
  el.innerHTML = `✓ ${esc(texto)}`;
  setTimeout(() => {
    el.innerHTML = antes;
    el.classList.remove("confirmado");
    delete el.dataset.confirmando;
  }, 1500);
}

// Bip corto: "ok" agudo al escanear bien, "error" grave y doble si no se encontró
let audioBip = null;
function bip(tipo = "ok") {
  if (!sonidosActivos()) { if (navigator.vibrate) navigator.vibrate(tipo === "ok" ? 35 : [60, 60, 60]); return; }
  if (tipo === "aviso") return tonos([[880, 0, 0.12, "sine"], [660, 0.15, 0.18, "sine"]]);
  try {
    audioBip = audioBip || new (window.AudioContext || window.webkitAudioContext)();
    const notas = tipo === "ok" ? [[1800, 0, 0.07]] : [[320, 0, 0.12], [320, 0.17, 0.12]];
    for (const [frec, desde, dura] of notas) {
      const o = audioBip.createOscillator(), g = audioBip.createGain();
      o.type = "square";
      o.frequency.value = frec;
      g.gain.value = 0.04;
      o.connect(g); g.connect(audioBip.destination);
      o.start(audioBip.currentTime + desde);
      o.stop(audioBip.currentTime + desde + dura);
    }
  } catch {}
  if (navigator.vibrate) navigator.vibrate(tipo === "ok" ? 35 : [60, 60, 60]);
}

// Ruedita en el botón mientras dura una tarea; después ✓ o vuelve como estaba
async function conRuedita(el, tarea) {
  if (!el || el.dataset.cargando) return tarea();
  el.dataset.cargando = "1";
  const antes = el.innerHTML;
  el.disabled = true;
  el.innerHTML = `<span class="ruedita"></span>`;
  try {
    const r = await tarea();
    return r;
  } finally {
    el.innerHTML = antes;
    el.disabled = false;
    delete el.dataset.cargando;
  }
}

// "Cerrar turno" late suave a partir de las 22 h si el turno sigue abierto
function revisarLatidos() {
  const btn = document.getElementById("btn-cerrar-turno");
  if (btn) btn.classList.toggle("late", !!caja?.turno && new Date().getHours() >= 22);
}
setInterval(revisarLatidos, 60 * 1000);
setTimeout(revisarLatidos, 1500);


// ==========================================
// SONIDOS: encendidos o apagados en cada aparato (botón 🔊 arriba)
// ==========================================
function sonidosActivos() {
  return localStorage.getItem("pos_sonidos") !== "no";
}

function tonos(lista, volumen = 0.06) {
  try {
    audioBip = audioBip || new (window.AudioContext || window.webkitAudioContext)();
    for (const [frec, desde, dura, tipo] of lista) {
      const o = audioBip.createOscillator(), g = audioBip.createGain();
      o.type = tipo || "sine";
      o.frequency.value = frec;
      const t0 = audioBip.currentTime + desde;
      g.gain.setValueAtTime(volumen, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dura);
      o.connect(g); g.connect(audioBip.destination);
      o.start(t0); o.stop(t0 + dura);
    }
  } catch {}
}

// "Ka-ching" corto al cobrar
function sonidoCaja() {
  if (navigator.vibrate) navigator.vibrate(50);
  if (!sonidosActivos()) return;
  tonos([[1318, 0, 0.12, "triangle"], [1976, 0.08, 0.35, "triangle"], [2637, 0.12, 0.3, "sine"]], 0.07);
}

function actualizarBotonSonido() {
  const b = document.getElementById("btn-sonido");
  if (!b) return;
  b.textContent = sonidosActivos() ? "🔊" : "🔇";
  b.title = sonidosActivos() ? "Sonidos encendidos (tocá para apagar)" : "Sonidos apagados (tocá para encender)";
}
document.getElementById("btn-sonido")?.addEventListener("click", () => {
  localStorage.setItem("pos_sonidos", sonidosActivos() ? "no" : "si");
  actualizarBotonSonido();
  if (sonidosActivos()) bip("ok");
  avisar(sonidosActivos() ? "🔊 Sonidos encendidos" : "🔇 Sonidos apagados");
});
actualizarBotonSonido();

// ==========================================
// AVISO DE STOCK BAJO AL VENDER
// ==========================================
function avisarStockBajo(items) {
  const ids = [...new Set((items || []).map((it) => it.producto_id).filter(Boolean))];
  const bajos = ids.map((id) => productosCache.find((p) => p.id === id))
    .filter((p) => p && Number(p.stock_minimo) > 0 && Number(p.stock) <= Number(p.stock_minimo));
  if (!bajos.length) return;
  setTimeout(() => {
    bip("aviso");
    avisar("⚠️ " + bajos.slice(0, 3).map((p) => `Quedan ${formatoCantidad(Math.max(0, p.stock), p)} de ${p.nombre}`).join(" · "));
  }, 700);
}

// ==========================================
// MODO NOCHE: automático (20 a 7 h), siempre claro o siempre oscuro (botón 🌙)
// ==========================================
const MODOS_PANTALLA = ["auto", "claro", "oscuro"];
function modoPantalla() {
  const m = localStorage.getItem("pos_modo_pantalla");
  return MODOS_PANTALLA.includes(m) ? m : "auto";
}
function aplicarModoPantalla() {
  const m = modoPantalla();
  const h = new Date().getHours();
  const oscuro = m === "oscuro" || (m === "auto" && (h >= 20 || h < 7));
  document.body.classList.toggle("modo-noche", oscuro);
  const b = document.getElementById("btn-modo");
  if (b) {
    b.textContent = m === "auto" ? "🌓" : m === "oscuro" ? "🌙" : "☀️";
    b.title = { auto: "Pantalla: automática (oscura de 20 a 7 h)", claro: "Pantalla: siempre clara", oscuro: "Pantalla: siempre oscura" }[m];
  }
}
document.getElementById("btn-modo")?.addEventListener("click", () => {
  const sig = MODOS_PANTALLA[(MODOS_PANTALLA.indexOf(modoPantalla()) + 1) % 3];
  localStorage.setItem("pos_modo_pantalla", sig);
  aplicarModoPantalla();
  avisar({ auto: "🌓 Pantalla automática: oscura de 20 a 7 h", claro: "☀️ Pantalla siempre clara", oscuro: "🌙 Pantalla siempre oscura" }[sig]);
});
aplicarModoPantalla();
setInterval(aplicarModoPantalla, 60 * 1000);

// ==========================================
// BIENVENIDA AL ENTRAR (PIN o login): saludo, notas recientes y novedades
// ==========================================
function saludoDelMomento() {
  const h = new Date().getHours();
  return h < 13 ? "Buen día" : h < 20 ? "Buenas tardes" : "Buenas noches";
}
function mostrarBienvenida(intentos = 0) {
  if (!permisos.activo) return;
  // Si hay otra ventana abierta (ej: elegir el PIN), espera a que se cierre
  if (resolverDialogo || hayModalAbierto()) {
    if (intentos < 20) setTimeout(() => mostrarBienvenida(intentos + 1), 1500);
    return;
  }
  const nombre = (perfil?.nombre || "").split(" ")[0];
  const partes = [];
  const hace = Date.now() - 24 * 3600 * 1000;
  const notas = (fiadosDatos.notas || []).filter((n) => new Date(n.fecha).getTime() >= hace);
  if (notas.length) partes.push(`📌 ${notas.length} nota${notas.length === 1 ? "" : "s"} nueva${notas.length === 1 ? "" : "s"}: ${notas.slice(0, 2).map((n) => `"${n.texto}"`).join(", ")}${notas.length > 2 ? "…" : ""}`);
  const nuevos = typeof esNuevo === "function" ? productosCache.filter(esNuevo) : [];
  if (nuevos.length) partes.push(`✨ ${nuevos.length} producto${nuevos.length === 1 ? "" : "s"} nuevo${nuevos.length === 1 ? "" : "s"}: ${nuevos.slice(0, 3).map((p) => p.nombre).join(", ")}${nuevos.length > 3 ? "…" : ""}`);
  const vencen = productosCache.filter((p) => { const d = diasHastaVencimiento(p.vencimiento); return d !== null && d <= 3; });
  if (vencen.length) partes.push(`⏰ Vencen pronto: ${vencen.slice(0, 3).map((p) => p.nombre).join(", ")}`);
  if (caja.turno) partes.push(`💵 El turno de ${caja.turno.abierto_por_nombre || "otra persona"} está abierto`);
  else if (permisos.caja) partes.push("💵 No hay turno abierto: abrilo antes de vender");
  dialogo({
    icono: "👋",
    titulo: `${saludoDelMomento()}${nombre ? ", " + nombre : ""}`,
    texto: partes.length ? partes.join("\n") : "Todo tranquilo por acá. ¡Buena jornada!",
    soloAceptar: true,
    textoSi: "¡Vamos!"
  });
}

// ==========================================
// TOTAL GRANDE PARA MOSTRARLE AL CLIENTE
// ==========================================
function mostrarTotalAlCliente() {
  if (!ticketTieneLineas()) return;
  const capa = document.createElement("div");
  capa.className = "pantalla-cliente";
  capa.innerHTML = `
    <div class="pc-lineas">${ticket.slice().reverse().map((l) => `<div><span>${esc(l.nombre)} ${l.por_kilo ? esc(cantidadTexto(l)) : "×" + l.cantidad}</span><strong>${l.oferta_id ? "🏷️ " : ""}${fmt(typeof subtotalLinea === "function" ? subtotalLinea(l) : l.cantidad * l.precio)}</strong></div>`).join("")}</div>
    <div class="pc-total"><span>Total</span><strong>${fmt(totalTicket())}</strong></div>
    <p class="pc-ayuda">Tocá la pantalla o apretá Esc para volver</p>`;
  document.activeElement?.blur?.(); // que el Enter no vuelva a abrirla
  const cerrar = () => {
    capa.remove();
    document.removeEventListener("keydown", teclas, true);
    if (typeof enfocarVista === "function") enfocarVista();
  };
  const teclas = (e) => { if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); cerrar(); } };
  capa.addEventListener("click", cerrar);
  document.addEventListener("keydown", teclas, true);
  document.body.appendChild(capa);
}
document.getElementById("btn-total-cliente")?.addEventListener("click", mostrarTotalAlCliente);

// ==========================================
// COLOR POR CATEGORÍA (barrita al costado de cada producto)
// ==========================================
const COLORES_CATEGORIA = { "Almacén": "#d97706", "Bebidas": "#2563eb", "Lácteos y Frescos": "#0ea5e9", "Panadería": "#b45309",
  "Fiambrería": "#e11d48", "Limpieza": "#16a34a", "Perfumería": "#db2777", "Golosinas": "#7c3aed", "Otros": "#64748b" };
const PALETA_EXTRA = ["#0891b2", "#65a30d", "#c026d3", "#ea580c", "#4f46e5", "#059669", "#be123c", "#0d9488"];
function colorCategoria(cat) {
  if (COLORES_CATEGORIA[cat]) return COLORES_CATEGORIA[cat];
  let h = 0;
  for (const ch of String(cat || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETA_EXTRA[h % PALETA_EXTRA.length];
}
