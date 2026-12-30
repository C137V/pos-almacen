// ==========================================
// COBRO RÁPIDO: apenas hay productos en el ticket, aparece abajo
// la parte de cobrar (sin tocar "Cobrar"):
//   ¿Cómo paga? · Paga con / vuelto · Tarjeta de huellitas · Guardar
// Guarda con lo mismo que la ventana de venta (guardarVenta), así
// las cuentas, el stock, la rebaja de IVA y las huellitas son iguales.
// El cursor se queda en el buscador para seguir escaneando.
// ==========================================
let cobro = { medio: null, tarjeta: null }; // tarjeta: { t, porCodigo, usarPremio }

function crearCobroRapido() {
  if (document.getElementById("cobro-rapido")) return;
  const pie = document.getElementById("ticket-pie");
  if (!pie) return;
  const div = document.createElement("div");
  div.id = "cobro-rapido";
  div.className = "cobro-rapido oculto";
  div.tabIndex = -1;
  div.innerHTML = `
    <div class="cobro-label">¿Cómo paga? <small>(tocá o apretá su número)</small></div>
    <div id="cobro-medios" class="cobro-medios"></div>
    <div id="cobro-efectivo" class="cobro-efectivo oculto">
      <label for="cobro-paga">Paga con $</label>
      <input type="text" id="cobro-paga" inputmode="numeric" autocomplete="off" placeholder="justo">
      <span id="cobro-vuelto" class="cobro-vuelto" aria-live="polite"></span>
    </div>
    <div id="cobro-pos" class="cobro-pos oculto"></div>
    <div id="cobro-tarjeta" class="cobro-tarjeta oculto">
      <label for="cobro-tarjeta-in">⭐ Tarjeta <small>código de 4 números</small></label>
      <input type="text" id="cobro-tarjeta-in" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000">
      <div id="cobro-tarjeta-chip" aria-live="polite"></div>
    </div>
    <div class="cobro-acciones">
      <button type="button" id="cobro-guardar" class="btn-primario cobro-guardar">Guardar venta <small>(Enter)</small></button>
      <button type="button" id="cobro-mas" class="btn-secundario" title="Fiado, detalle, buscar tarjeta por nombre">Más opciones…</button>
    </div>
    <div id="cobro-msg" class="cobro-msg" aria-live="polite"></div>`;
  pie.after(div);

  // Teclas dentro del panel: números = medio, Enter = guardar, Esc = volver a escanear
  div.addEventListener("keydown", (e) => {
    const enInput = e.target.tagName === "INPUT";
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); volverAEscanear(); return; }
    if (e.key === "Enter") {
      e.preventDefault(); e.stopPropagation();
      if (e.target.id === "cobro-paga" && esCodigoDeBarras(e.target.value)) return pagaConEraCodigo(e.target);
      if (e.target.id === "cobro-tarjeta-in") return;
      guardarCobroRapido();
      return;
    }
    if (!enInput && /^[1-9]$/.test(e.key)) {
      const m = mediosDeVenta()[Number(e.key) - 1];
      if (m) { e.preventDefault(); e.stopPropagation(); elegirMedioCobro(m.id); }
      return;
    }
    if (enInput) e.stopPropagation(); // que los números no hagan otra cosa
  });
  div.querySelector("#cobro-paga").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/[^\d.,]/g, "");
    actualizarVueltoCobro();
  });
  div.querySelector("#cobro-tarjeta-in").addEventListener("input", buscarTarjetaCobro);
  div.querySelector("#cobro-guardar").addEventListener("click", guardarCobroRapido);
  div.querySelector("#cobro-mas").addEventListener("click", abrirCobroConOpciones);
  // Con el cobro rápido, "Más opciones…" reemplaza al botón Cobrar
  document.getElementById("btn-cobrar-ticket")?.classList.add("oculto");
}

// Un código de barras es mucho más largo que un monto
const esCodigoDeBarras = (v) => /^\d{7,}$/.test(String(v).trim());
function pagaConEraCodigo(input) {
  const codigo = input.value.trim();
  input.value = "";
  actualizarVueltoCobro();
  const exacto = productosCache.find((p) => p.codigo === codigo);
  if (exacto) agregarProductoAlTicket(exacto, true); else agregarCodigoAlTicket(codigo);
  volverAEscanear();
}

function volverAEscanear() {
  setTimeout(() => document.getElementById("ticket-codigo")?.focus(), 20);
}

function totalCobro() {
  const total = totalTicket();
  const premio = cobro.tarjeta && cobro.tarjeta.usarPremio && tarjetaCompleta(cobro.tarjeta.t)
    ? Math.round(total * reglasTarjeta().tarjeta_pct) / 100 : 0;
  return { total, premio, aCobrar: redondear(total - premio) };
}

function actualizarCobroRapido() {
  crearCobroRapido();
  const panel = document.getElementById("cobro-rapido");
  if (!panel) return;
  const hay = typeof ticketTieneLineas === "function" && ticketTieneLineas();
  panel.classList.toggle("oculto", !hay);
  if (!hay) { cobro = { medio: null, tarjeta: null }; panel.querySelector("#cobro-paga").value = ""; panel.querySelector("#cobro-msg").textContent = ""; return; }
  // Medios
  const cont = panel.querySelector("#cobro-medios");
  cont.innerHTML = mediosDeVenta().map((m, i) =>
    `<button type="button" data-medio="${esc(m.id)}" class="${m.id === cobro.medio ? "activo" : ""}" aria-pressed="${m.id === cobro.medio}"><span class="tecla-medio">${i + 1}</span> ${esc(m.nombre.replace("Tarjeta ", ""))}</button>`).join("");
  cont.querySelectorAll("[data-medio]").forEach((b) => b.addEventListener("click", () => elegirMedioCobro(b.dataset.medio)));
  panel.querySelector("#cobro-efectivo").classList.toggle("oculto", cobro.medio !== "efectivo");
  // Débito: qué digitar en el POS
  const { total, aCobrar } = totalCobro();
  const pos = panel.querySelector("#cobro-pos");
  const ley = cobro.medio && typeof calcularDescuentos === "function" ? calcularDescuentos(aCobrar, cobro.medio).detalle.find((d) => d.ley) : null;
  pos.classList.toggle("oculto", !ley);
  if (ley) pos.innerHTML = `👉 Digitá en el POS: <strong>${fmt(aCobrar)}</strong> <span class="item-sub">(el POS descuenta solo la rebaja de IVA)</span>`;
  // Tarjeta de huellitas: solo si están activas
  const conTarjetas = typeof tarjetasActivas === "function" && tarjetasActivas();
  panel.querySelector("#cobro-tarjeta").classList.toggle("oculto", !conTarjetas);
  if (conTarjetas) dibujarChipCobro();
  actualizarVueltoCobro();
  // El total grande del ticket muestra el premio si se usa
  const totEl = document.getElementById("ticket-total");
  if (totEl) totEl.innerHTML = aCobrar !== total ? `<s class="item-sub">${fmt(total)}</s> ${fmt(aCobrar)}` : fmt(total);
}

function elegirMedioCobro(id) {
  cobro.medio = id;
  document.getElementById("cobro-msg").textContent = "";
  if (id === "fiado") { abrirCobroConOpciones(); return; } // el fiado pide a quién
  actualizarCobroRapido();
  if (id === "efectivo") setTimeout(() => document.getElementById("cobro-paga")?.focus(), 20);
  else document.getElementById("cobro-rapido").focus();
}

function actualizarVueltoCobro() {
  const el = document.getElementById("cobro-vuelto");
  if (!el) return;
  const paga = parseFloat(String(document.getElementById("cobro-paga").value).replace(",", ".")) || 0;
  const { aCobrar } = totalCobro();
  if (!paga) { el.textContent = "Vuelto: $0 (justo)"; el.className = "cobro-vuelto"; return; }
  if (paga < aCobrar) { el.textContent = `Faltan ${fmt(aCobrar - paga)}`; el.className = "cobro-vuelto falta"; return; }
  el.textContent = `Vuelto: ${fmt(paga - aCobrar)}`;
  el.className = "cobro-vuelto ok";
}

// ---------- Tarjeta en el cobro rápido ----------
function buscarTarjetaCobro(e) {
  const v = e.target.value.replace(/\D/g, "").slice(0, 4);
  e.target.value = v;
  const chip = document.getElementById("cobro-tarjeta-chip");
  if (v.length < 4) { chip.innerHTML = ""; return; }
  const t = tarjetasCache.lista.find((x) => x.codigo === v);
  if (!t) { chip.innerHTML = `<div class="tarjeta-error">No hay ninguna tarjeta con el código ${esc(v)}. Revisalo con el cliente.</div>`; e.target.select(); return; }
  if (!t.activa) { chip.innerHTML = `<div class="tarjeta-error">Esa tarjeta está dada de baja.</div>`; return; }
  cobro.tarjeta = { t, porCodigo: true, usarPremio: tarjetaCompleta(t) };
  e.target.value = "";
  actualizarCobroRapido();
  // Sigue: si ya eligió efectivo, a "paga con"; si no, a elegir medio
  if (cobro.medio === "efectivo") document.getElementById("cobro-paga").focus();
  else document.getElementById("cobro-rapido").focus();
}

function dibujarChipCobro() {
  const input = document.getElementById("cobro-tarjeta-in");
  const chip = document.getElementById("cobro-tarjeta-chip");
  const vt = cobro.tarjeta;
  input.classList.toggle("oculto", !!vt);
  input.previousElementSibling.classList.toggle("oculto", !!vt);
  if (!vt) { if (!chip.querySelector(".tarjeta-error")) chip.innerHTML = ""; return; }
  const r = reglasTarjeta(), completa = tarjetaCompleta(vt.t);
  const { premio, aCobrar } = totalCobro();
  chip.innerHTML = `<div class="tarjeta-chip"><span class="tarjeta-pata" aria-hidden="true">🐾</span>
      <div><strong>${esc(vt.t.nombre)}</strong><div class="item-sub">${vt.t.sellos}/${r.tarjeta_meta} huellitas</div></div>
      <button type="button" class="btn-secundario tarjeta-x" id="cobro-tarjeta-quitar" aria-label="Quitar tarjeta">✕</button></div>
    ${completa ? (vt.usarPremio
      ? `<div class="tarjeta-premio">🎁 <div><strong>¡Completó su tarjeta!</strong><div>−${r.tarjeta_pct}%: −${fmt(premio)} · A cobrar <strong>${fmt(aCobrar)}</strong></div></div><button type="button" class="btn-secundario" id="cobro-guardar-premio">Guardar para otra</button></div>`
      : `<div class="tarjeta-premio guardado">El premio queda para la próxima. <button type="button" class="btn-secundario" id="cobro-usar-premio">Usarlo ahora</button></div>`) : ""}`;
  chip.querySelector("#cobro-tarjeta-quitar").addEventListener("click", () => { cobro.tarjeta = null; actualizarCobroRapido(); });
  chip.querySelector("#cobro-guardar-premio")?.addEventListener("click", () => { cobro.tarjeta.usarPremio = false; actualizarCobroRapido(); });
  chip.querySelector("#cobro-usar-premio")?.addEventListener("click", () => { cobro.tarjeta.usarPremio = true; actualizarCobroRapido(); });
}

// ---------- Guardar ----------
// Prepara la ventana de venta (sin mostrarla) con lo elegido acá
function prepararVentaDesdeCobro(mostrar) {
  if (!caja.turno) { abrirVenta(); return false; } // avisa que hay que abrir el turno
  const tarjeta = cobro.tarjeta, medio = cobro.medio;
  const paga = String(document.getElementById("cobro-paga").value).replace(",", ".");
  abrirVenta();
  if (!mostrar) modalVenta.classList.add("oculto");
  if (tarjeta && typeof ventaTarjeta !== "undefined") {
    ventaTarjeta = tarjeta;
    if (typeof dibujarChipTarjeta === "function") dibujarChipTarjeta();
  }
  if (medio) seleccionarMedioVenta(medio);
  if (medio === "efectivo" && paga) document.getElementById("venta-paga-con").value = paga;
  actualizarTotalVenta();
  if (mostrar && medio === "fiado") irPasoVenta(4);
  return true;
}

function guardarCobroRapido() {
  if (!ticketTieneLineas()) return;
  const msg = document.getElementById("cobro-msg");
  if (!cobro.medio) {
    msg.textContent = "¿Cómo paga? Tocá el medio de pago o apretá su número.";
    sacudir("cobro-medios");
    if (typeof bip === "function") bip("aviso");
    document.getElementById("cobro-rapido").focus();
    return;
  }
  if (cobro.medio === "efectivo") {
    const paga = parseFloat(String(document.getElementById("cobro-paga").value).replace(",", ".")) || 0;
    if (paga && paga < totalCobro().aCobrar) {
      msg.textContent = "Con lo que paga no alcanza.";
      sacudir("cobro-paga");
      document.getElementById("cobro-paga").focus();
      return;
    }
  }
  if (!prepararVentaDesdeCobro(false)) return;
  guardarVenta();
  cobro = { medio: null, tarjeta: null };
  document.getElementById("cobro-paga").value = "";
  volverAEscanear();
}

function abrirCobroConOpciones() {
  prepararVentaDesdeCobro(true);
}

// Enter con el buscador vacío y productos en el ticket: ir a cobrar acá mismo
function irAlCobroRapido() {
  const panel = document.getElementById("cobro-rapido");
  if (!panel || panel.classList.contains("oculto")) return false;
  if (!cobro.medio) { guardarCobroRapido(); return true; } // pide el medio
  if (cobro.medio === "efectivo" && !document.getElementById("cobro-paga").value) {
    document.getElementById("cobro-paga").focus();
    return true;
  }
  guardarCobroRapido();
  return true;
}
