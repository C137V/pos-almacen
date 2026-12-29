// ==========================================
// TEMA DE FIESTAS (solo del 15 al 31 de diciembre)
// - Guirnalda de luces que titilan en la barra de arriba
// - Nieve suave que cae (no tapa ventanas ni botones)
// - Papá Noel con su trineo, que cruza cada 2 a 4 minutos
// - Gorrito en el logo y saludo de fiestas
// - Botón 🎄 para apagarlo en este aparato
// El 1° de enero se apaga solo. Vuelve el 15 de diciembre.
// ==========================================
(function () {
  const hoy = new Date();
  const enFiestas = hoy.getMonth() === 11 && hoy.getDate() >= 15;
  if (!enFiestas) return;

  const CLAVE = "pos_fiestas_apagado";
  const sinMovimiento = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let apagado = false;
  try { apagado = localStorage.getItem(CLAVE) === "1"; } catch {}

  // ---------- Guirnalda ----------
  const COLORES = ["#e53935", "#43a047", "#fbc02d", "#1e88e5", "#ff7043"];
  function armarGuirnalda() {
    const barra = document.querySelector(".topbar");
    if (!barra) return;
    let g = document.getElementById("guirnalda");
    if (!g) {
      g = document.createElement("div");
      g.id = "guirnalda";
      g.className = "guirnalda";
      g.setAttribute("aria-hidden", "true");
      barra.appendChild(g);
    }
    const ancho = barra.clientWidth || window.innerWidth;
    const paso = 44;
    const n = Math.max(6, Math.floor(ancho / paso));
    let cable = "M0 4";
    for (let i = 0; i < n; i++) cable += ` Q${i * paso + paso / 2} 16 ${(i + 1) * paso} 4`;
    g.innerHTML = `<svg width="${n * paso}" height="26" viewBox="0 0 ${n * paso} 26"><path d="${cable}" fill="none" stroke="#1b5e20" stroke-width="2"/></svg>` +
      Array.from({ length: n }, (_, i) =>
        `<span class="foquito" style="left:${i * paso + paso / 2 - 5}px;--c:${COLORES[i % COLORES.length]};animation-delay:${((i * 0.37) % 1.6).toFixed(2)}s"></span>`).join("");
  }

  // ---------- Saludo ----------
  function ponerSaludo() {
    const sub = document.querySelector(".topbar .subtexto");
    if (!sub || document.getElementById("saludo-fiestas")) return;
    const s = document.createElement("span");
    s.id = "saludo-fiestas";
    s.className = "saludo-fiestas";
    s.textContent = hoy.getDate() === 31 ? " · 🥂 ¡Feliz año nuevo!" : " · 🎄 ¡Felices fiestas!";
    sub.appendChild(s);
  }

  // ---------- Nieve ----------
  let lienzo = null, ctx = null, copos = [], animando = false, ultimo = 0;
  function armarNieve() {
    if (sinMovimiento || lienzo) return;
    lienzo = document.createElement("canvas");
    lienzo.id = "nieve";
    lienzo.setAttribute("aria-hidden", "true");
    document.body.appendChild(lienzo);
    ctx = lienzo.getContext("2d");
    medir();
    const cuantos = window.innerWidth < 700 ? 22 : 40;
    copos = Array.from({ length: cuantos }, () => nuevoCopo(true));
    window.addEventListener("resize", () => { medir(); armarGuirnalda(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) arrancar(); });
    arrancar();
  }
  function medir() {
    if (!lienzo) return;
    const r = Math.min(window.devicePixelRatio || 1, 2);
    lienzo.width = window.innerWidth * r;
    lienzo.height = window.innerHeight * r;
    ctx.setTransform(r, 0, 0, r, 0, 0);
  }
  function nuevoCopo(alAzar) {
    return {
      x: Math.random() * window.innerWidth,
      y: alAzar ? Math.random() * window.innerHeight : -10,
      r: 1.4 + Math.random() * 2.4,
      v: 0.35 + Math.random() * 0.6,
      fase: Math.random() * Math.PI * 2,
      o: 0.5 + Math.random() * 0.45
    };
  }
  function arrancar() {
    if (animando || apagado || !lienzo) return;
    animando = true;
    requestAnimationFrame(cuadro);
  }
  function cuadro(t) {
    if (apagado || document.hidden) { animando = false; return; }
    // ~30 cuadros por segundo: liviano para el celular
    if (t - ultimo >= 33) {
      ultimo = t;
      const w = window.innerWidth, h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);
      for (const c of copos) {
        c.fase += 0.02;
        c.y += c.v;
        c.x += Math.sin(c.fase) * 0.4;
        if (c.y > h + 10) Object.assign(c, nuevoCopo(false));
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(236,244,255,${c.o})`;
        ctx.shadowColor = "rgba(90,130,190,.55)";
        ctx.shadowBlur = 4;
        ctx.fill();
      }
    }
    requestAnimationFrame(cuadro);
  }

  // ---------- Papá Noel con su trineo (cruza cada tanto) ----------
  const TRINEO_SVG = `<svg viewBox="0 0 296 90" aria-hidden="true"> <g fill="#ffe082"><circle class="tn-chispa" cx="246" cy="58" r="2.2" style="animation-delay:0s"/><circle class="tn-chispa" cx="256" cy="51" r="1.7" style="animation-delay:0.15s"/><circle class="tn-chispa" cx="264" cy="61" r="1.4" style="animation-delay:0.3s"/><circle class="tn-chispa" cx="272" cy="54" r="1.1" style="animation-delay:0.45s"/><circle class="tn-chispa" cx="280" cy="62" r="1" style="animation-delay:0.2s"/><circle class="tn-chispa" cx="288" cy="56" r="0.9" style="animation-delay:0.35s"/><circle class="tn-chispa" cx="252" cy="66" r="1.3" style="animation-delay:0.5s"/><path class="tn-chispa" style="animation-delay:.25s" d="M262 70 l1.5 -4 l1.5 4 l4 1.5 l-4 1.5 l-1.5 4 l-1.5 -4 l-4 -1.5 z"/><path class="tn-chispa" style="animation-delay:.55s" d="M278 46 l1 -3 l1 3 l3 1 l-3 1 l-1 3 l-1 -3 l-3 -1 z"/></g> <g class="tn-riendas" stroke="#a1887f" stroke-width="1.3" fill="none"><path d="M150 46 Q122 44 98 40"/><path d="M150 48 Q100 48 44 40"/></g> <g transform="translate(0 0)"><g class="tn-reno "> <g class="tn-pa" stroke="#6d4220" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M36 46 l-11 6 l-3 5"/><path d="M40 47 l-8 9 l-2 2"/><path d="M55 47 l8 7 l4 4"/><path d="M59 45 l11 5 l3 3"/></g> <g class="tn-pb" stroke="#6d4220" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M36 47 l3 6 l-4 5"/><path d="M41 48 l4 8 l-1 3"/><path d="M54 48 l-4 8 l2 3"/><path d="M58 47 l-6 7 l3 4"/></g> <ellipse cx="47" cy="42" rx="17" ry="8" fill="#8d5a2b"/> <ellipse cx="50" cy="45" rx="10" ry="3.5" fill="#a87545"/> <path d="M62 38 q7 -3 8 2" stroke="#8d5a2b" stroke-width="3" fill="none" stroke-linecap="round"/> <path d="M64 37 q3 -2 4 0" stroke="#efe3d3" stroke-width="2" fill="none" stroke-linecap="round"/> <g class="tn-cabeza"> <path d="M33 39 Q27 33 25 27" stroke="#8d5a2b" stroke-width="6" stroke-linecap="round" fill="none"/> <ellipse cx="21" cy="26" rx="7" ry="5" fill="#8d5a2b"/> <circle cx="15" cy="27" r="2.2" fill="#3e2723"/> <circle cx="21" cy="24" r="1.2" fill="#1b0f0a"/> <path d="M25 22 l4 -2" stroke="#6d4220" stroke-width="2" stroke-linecap="round"/> <path d="M24 21 Q26 14 22 9 M24 17 l5 -4 M23 12 l-4 -2 M27 22 Q32 16 31 10 M30 15 l5 -2" stroke="#5d3a1a" stroke-width="1.8" fill="none" stroke-linecap="round"/> </g> <path d="M33 40 q3 4 0 7" stroke="#c62828" stroke-width="2.5" fill="none"/> <circle cx="34" cy="45" r="1.8" fill="#fbc02d"/> </g></g> <g transform="translate(56 2)"><g class="tn-reno tn-reno2"> <g class="tn-pa" stroke="#6d4220" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M36 46 l-11 6 l-3 5"/><path d="M40 47 l-8 9 l-2 2"/><path d="M55 47 l8 7 l4 4"/><path d="M59 45 l11 5 l3 3"/></g> <g class="tn-pb" stroke="#6d4220" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M36 47 l3 6 l-4 5"/><path d="M41 48 l4 8 l-1 3"/><path d="M54 48 l-4 8 l2 3"/><path d="M58 47 l-6 7 l3 4"/></g> <ellipse cx="47" cy="42" rx="17" ry="8" fill="#8d5a2b"/> <ellipse cx="50" cy="45" rx="10" ry="3.5" fill="#a87545"/> <path d="M62 38 q7 -3 8 2" stroke="#8d5a2b" stroke-width="3" fill="none" stroke-linecap="round"/> <path d="M64 37 q3 -2 4 0" stroke="#efe3d3" stroke-width="2" fill="none" stroke-linecap="round"/> <g class="tn-cabeza"> <path d="M33 39 Q27 33 25 27" stroke="#8d5a2b" stroke-width="6" stroke-linecap="round" fill="none"/> <ellipse cx="21" cy="26" rx="7" ry="5" fill="#8d5a2b"/> <circle cx="15" cy="27" r="2.2" fill="#3e2723"/> <circle cx="21" cy="24" r="1.2" fill="#1b0f0a"/> <path d="M25 22 l4 -2" stroke="#6d4220" stroke-width="2" stroke-linecap="round"/> <path d="M24 21 Q26 14 22 9 M24 17 l5 -4 M23 12 l-4 -2 M27 22 Q32 16 31 10 M30 15 l5 -2" stroke="#5d3a1a" stroke-width="1.8" fill="none" stroke-linecap="round"/> </g> <path d="M33 40 q3 4 0 7" stroke="#c62828" stroke-width="2.5" fill="none"/> <circle cx="34" cy="45" r="1.8" fill="#fbc02d"/> </g></g> <g class="tn-trineo"> <g class="tn-bolsa"><circle cx="206" cy="26" r="11" fill="#6d4c41"/><path d="M200 16 q6 -5 12 0" stroke="#4e342e" stroke-width="2" fill="none"/><rect x="211" y="12" width="7" height="7" rx="1" fill="#43a047" transform="rotate(12 214 15)"/><path d="M214.5 11.5 v8 M211 15.5 h7" stroke="#fbc02d" stroke-width="1.2" transform="rotate(12 214 15)"/></g> <circle cx="186" cy="31" r="11" fill="#d32f2f"/> <path d="M183 33 Q168 37 157 41" stroke="#d32f2f" stroke-width="5" stroke-linecap="round" fill="none"/> <circle cx="156" cy="41" r="2.6" fill="#fff"/> <g class="tn-saludo"><path d="M191 27 L199 14" stroke="#d32f2f" stroke-width="5" stroke-linecap="round"/><circle cx="200" cy="12" r="3" fill="#fff"/></g> <circle cx="180" cy="19" r="6" fill="#f6c9a8"/> <path d="M174 20 q-1 9 6 10 q6 -1 6 -9 q-3 3 -6 2 q-3 1 -6 -3 z" fill="#fff"/> <circle cx="177.5" cy="18" r="1" fill="#3e2723"/> <path d="M174 16 Q178 4 189 6 Q186 10 186 15 Z" fill="#d32f2f"/> <circle class="tn-pompon" cx="190" cy="6" r="2.6" fill="#fff"/> <rect x="172.5" y="13.5" width="15" height="4" rx="2" fill="#fff"/> <path d="M148 34 h58 q16 0 16 15 v6 h-64 q-12 0 -12 -12 z" fill="#c62828"/> <path d="M148 34 h58 q16 0 16 15" stroke="#fbc02d" stroke-width="2" fill="none"/> <path d="M158 47 h56" stroke="#8e1b1b" stroke-width="1.5"/> <g stroke="#fbc02d" stroke-width="3" fill="none" stroke-linecap="round"><path d="M162 55 v7 M208 55 v7"/><path d="M140 62 h88 q9 0 11 -8"/></g> </g> </svg>`;
  let vuelo = null;
  function pasarTrineo() {
    if (apagado || sinMovimiento || document.hidden) return programarTrineo();
    let t = document.getElementById("trineo");
    if (!t) {
      t = document.createElement("div");
      t.id = "trineo";
      t.setAttribute("aria-hidden", "true");
      t.innerHTML = `<div class="trineo-salto">${TRINEO_SVG}</div>`;
      t.addEventListener("animationend", (e) => { if (e.target === t) { t.classList.remove("volando"); programarTrineo(); } });
      document.body.appendChild(t);
    }
    t.classList.remove("volando");
    void t.offsetWidth; // reinicia la animación
    t.classList.add("volando");
  }
  function programarTrineo(espera) {
    clearTimeout(vuelo);
    // Cada 2 a 4 minutos
    vuelo = setTimeout(pasarTrineo, espera ?? (120000 + Math.random() * 120000));
  }

  // ---------- Prender / apagar ----------
  function aplicar() {
    document.body.classList.toggle("fiestas", !apagado);
    const b = document.getElementById("btn-fiestas");
    if (b) {
      b.setAttribute("aria-pressed", String(!apagado));
      b.title = apagado ? "Prender el tema de fiestas" : "Apagar el tema de fiestas";
    }
    if (apagado) {
      if (ctx) ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      clearTimeout(vuelo);
      document.getElementById("trineo")?.classList.remove("volando");
    } else {
      armarGuirnalda();
      ponerSaludo();
      armarNieve();
      arrancar();
      programarTrineo(15000); // la primera vez, a los 15 segundos
    }
  }
  function botonFiestas() {
    const modo = document.getElementById("btn-modo");
    if (!modo || document.getElementById("btn-fiestas")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.id = "btn-fiestas";
    b.className = "btn-topbar";
    b.textContent = "🎄";
    b.addEventListener("click", () => {
      apagado = !apagado;
      try { localStorage.setItem(CLAVE, apagado ? "1" : "0"); } catch {}
      // Prender las fiestas apaga el modo arcade (van uno o el otro)
      if (!apagado && window.temaRetro?.prendido()) window.temaRetro.apagar(false);
      aplicar();
    });
    modo.before(b);
  }

  function cambiar(prender) {
    apagado = !prender;
    try { localStorage.setItem(CLAVE, apagado ? "1" : "0"); } catch {}
    aplicar();
  }
  window.fiestas = { prendido: () => !apagado, apagar: () => cambiar(false), prender: () => cambiar(true) };

  function iniciar() { botonFiestas(); aplicar(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar, { once: true });
  else iniciar();
})();
