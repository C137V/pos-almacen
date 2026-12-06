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
