// ==========================================
// TEMA RETRO ARCADE: botón 🕹️ arriba para prenderlo o apagarlo.
// Se recuerda en cada aparato (no cambia nada de los datos).
// Al prenderlo se apaga solo el tema de fiestas; al apagarlo, las fiestas
// vuelven si estaban prendidas antes.
// ==========================================
(function () {
  const CLAVE = "pos_tema_retro";
  const CLAVE_FIESTAS_ANTES = "pos_fiestas_antes_retro";
  let prendido = false;
  try { prendido = localStorage.getItem(CLAVE) === "1"; } catch {}
  function aplicar() {
    document.body.classList.toggle("tema-retro", prendido);
    const b = document.getElementById("btn-retro");
    if (b) {
      b.setAttribute("aria-pressed", String(prendido));
      b.title = prendido ? "Volver al diseño clásico" : "Modo retro arcade";
    }
  }
  function guardar() { try { localStorage.setItem(CLAVE, prendido ? "1" : "0"); } catch {} }
  function prender() {
    prendido = true;
    guardar();
    // Las fiestas se apagan solas (y se recuerda si estaban prendidas)
    if (window.fiestas?.prendido()) {
      try { localStorage.setItem(CLAVE_FIESTAS_ANTES, "1"); } catch {}
      window.fiestas.apagar();
    }
    aplicar();
  }
  // devolverFiestas: al apagar con el 🕹️, las fiestas vuelven si estaban
  function apagar(devolverFiestas) {
    prendido = false;
    guardar();
    aplicar();
    let antes = false;
    try { antes = localStorage.getItem(CLAVE_FIESTAS_ANTES) === "1"; localStorage.removeItem(CLAVE_FIESTAS_ANTES); } catch {}
    if (devolverFiestas && antes) window.fiestas?.prender();
  }
  window.temaRetro = { prendido: () => prendido, prender, apagar };

  function iniciar() {
    const modo = document.getElementById("btn-modo");
    if (modo && !document.getElementById("btn-retro")) {
      const b = document.createElement("button");
      b.type = "button";
      b.id = "btn-retro";
      b.className = "btn-topbar";
      b.textContent = "🕹️";
      b.addEventListener("click", () => (prendido ? apagar(true) : prender()));
      modo.before(b);
    }
    // Si quedó prendido, que no se mezcle con las fiestas
    if (prendido && window.fiestas?.prendido()) {
      try { localStorage.setItem(CLAVE_FIESTAS_ANTES, "1"); } catch {}
      window.fiestas.apagar();
    }
    aplicar();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar, { once: true });
  else iniciar();
})();
