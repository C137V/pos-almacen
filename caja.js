// ==========================================
// CAJA: ventas, egresos, turnos y arqueo
// Todo se guarda primero en el dispositivo (funciona sin internet)
// y se sube a la nube en cuanto hay conexión.
// (Usa funciones y datos de app.js y proveedores.js)
// ==========================================
const CLAVE_CAJA = "pos_caja";
const CONFIG_CAJA_DEFECTO = {
  fondo_inicial: 2000,
  medios: [
    { id: "efectivo", nombre: "Efectivo", descuentos: [] },
    { id: "debito", nombre: "Débito", descuentos: [{ nombre: "Arancel POS", porcentaje: 0 }] },
    { id: "credito", nombre: "Crédito", descuentos: [{ nombre: "Arancel POS", porcentaje: 0 }] },
    { id: "mides", nombre: "Tarjeta MIDES", descuentos: [{ nombre: "Arancel POS", porcentaje: 0 }, { nombre: "Descuento MIDES", porcentaje: 22 }] },
    { id: "transferencia", nombre: "Transferencia", descuentos: [] }
  ]
};
const ORIGENES = { caja: "Caja", mise: "MISE" };

// Estado de la caja en este dispositivo
let caja = Object.assign(
  { config: CONFIG_CAJA_DEFECTO, turno: null, turnosPendientes: [], movimientos: [], ultimoCierre: null },
  leerJSONGuardado(CLAVE_CAJA) || {}
);

function guardarCaja() {
  localStorage.setItem(CLAVE_CAJA, JSON.stringify(caja));
}

function limpiarCaja() {
  caja = { config: CONFIG_CAJA_DEFECTO, turno: null, turnosPendientes: [], movimientos: [], ultimoCierre: null };
  localStorage.removeItem(CLAVE_CAJA);
}

function contarPendientesCaja() {
  return caja.movimientos.filter((m) => m._pendiente && !m.anulado).length + caja.turnosPendientes.length +
    (typeof contarPendientesFiados === "function" ? contarPendientesFiados() : 0);
}

const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => "$" + redondear(n).toLocaleString("es-UY", { maximumFractionDigits: 2 });

function medioPorId(id) {
  return caja.config.medios.find((m) => m.id === id) || { id, nombre: ORIGENES[id] || id, descuentos: [] };
}

function nombreUsuarioActual() {
  return perfil?.nombre || sesion?.user?.email || "";
}

function horaCorta(iso) {
  return new Date(iso).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" });
}

// ==========================================
// CÁLCULOS
// ==========================================
// Rebaja de IVA Ley 19.210: 2 puntos sobre lo gravado al 22% (como la calcula el POS).
// En débito viene prendida si no se configuró otra cosa.
const aplicaLey19210 = (medio) => medio.ley19210 ?? medio.id === "debito";
const rebajaLey19210 = (monto) => redondear((monto * 2) / 122);

function calcularDescuentos(monto, medioId) {
  const medio = medioPorId(medioId);
  const detalle = [];
  let base = monto;
  // Primero la rebaja de IVA: el cliente paga menos en el POS
  if (aplicaLey19210(medio) && monto > 0) {
    const rebaja = rebajaLey19210(monto);
    detalle.push({ nombre: "Rebaja IVA Ley 19.210", porcentaje: 2, monto: rebaja, ley: true });
    base = redondear(monto - rebaja);
  }
  // Después el arancel y los demás descuentos, sobre lo que pagó de verdad
  (medio.descuentos || [])
    .filter((d) => Number(d.porcentaje) > 0)
    .forEach((d) => detalle.push({ nombre: d.nombre, porcentaje: Number(d.porcentaje), monto: redondear((base * Number(d.porcentaje)) / 100) }));
  const descuento = redondear(detalle.reduce((s, d) => s + d.monto, 0));
  return { detalle, descuento, neto: redondear(monto - descuento), clientePaga: base };
}

function movimientosDelTurno(turnoId) {
  return caja.movimientos.filter((m) => m.turno_id === turnoId);
}

// Resumen de un turno: qué entró por cada medio, egresos y cuánto efectivo debería haber
function resumenTurno(turno) {
  const movs = movimientosDelTurno(turno.id).filter((m) => !m.anulado);
  const porMedio = {};
  let ventas = 0, cantVentas = 0, descuentos = 0, egresosCaja = 0, egresosMise = 0, efectivo = 0;
  for (const m of movs) {
    if (m.tipo === "ingreso") {
      const k = m.medio;
      porMedio[k] = porMedio[k] || { nombre: medioPorId(k).nombre, bruto: 0, descuento: 0, neto: 0, cantidad: 0 };
      porMedio[k].bruto = redondear(porMedio[k].bruto + m.monto);
      porMedio[k].descuento = redondear(porMedio[k].descuento + (m.descuento || 0));
      porMedio[k].neto = redondear(porMedio[k].neto + (m.neto ?? m.monto));
      porMedio[k].cantidad++;
      ventas = redondear(ventas + m.monto);
      descuentos = redondear(descuentos + (m.descuento || 0));
      cantVentas++;
      if (k === "efectivo") efectivo = redondear(efectivo + m.monto);
    } else if (m.medio === "mise") {
      egresosMise = redondear(egresosMise + m.monto);
    } else {
      egresosCaja = redondear(egresosCaja + m.monto);
    }
  }
  const esperado = redondear(Number(turno.efectivo_inicial) + efectivo - egresosCaja);
  return { porMedio, ventas, cantVentas, descuentos, netoVentas: redondear(ventas - descuentos), egresosCaja, egresosMise, efectivo, esperado };
}

// ==========================================
// PANTALLA PRINCIPAL DE LA CAJA
// ==========================================
function renderizarCaja() {
  document.getElementById("btn-sobres")?.classList.toggle("oculto", !permisos.sobres);
  if (typeof renderizarFiados === "function") {
    renderizarFiados();
    renderizarNotas();
  }
  const abierta = !!caja.turno;
  if (typeof renderizarTicket === "function") renderizarTicket();
  document.getElementById("caja-cerrada").classList.toggle("oculto", abierta);
  document.getElementById("caja-abierta").classList.toggle("oculto", !abierta);
  document.getElementById("btn-config-caja").classList.toggle("oculto", !permisos.dueno);
  const estado = document.getElementById("caja-estado");

  if (!abierta) {
    estado.innerHTML = "";
    const u = caja.ultimoCierre;
    const delDia = esCierreDelDia(u);
    const inicial = u && !delDia ? quedoEnCaja(u) : caja.config.fondo_inicial;
    const input = document.getElementById("caja-inicial");
    if (document.activeElement !== input) input.value = redondear(inicial);
    document.getElementById("caja-ultimo-cierre").textContent = u
      ? `Último cierre: ${u.cerrado_por_nombre || ""} el ${new Date(u.cerrado_en).toLocaleString("es-UY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}, quedaron ${fmt(quedoEnCaja(u))} en la caja${Number(u.separado) > 0 ? ` (se contaron ${fmt(u.contado)} y se separaron ${fmt(u.separado)} para los sobres)` : ""}.`
        + (delDia ? ` Después del cierre del día se arranca con el fondo de ${fmt(caja.config.fondo_inicial)}. Si en la caja hay otro monto, cambialo.` : "")
      : "Todavía no hay cierres anteriores en este dispositivo.";
    return;
  }

  const t = caja.turno;
  const r = resumenTurno(t);
  const sinSubir = caja.movimientos.filter((m) => m._pendiente && !m.anulado).length;
  // El efectivo esperado lo ve solo el dueño (así el arqueo del empleado es "a ciegas")
  estado.innerHTML = `
    <div>
      <strong>Turno abierto</strong> por ${esc(t.abierto_por_nombre)} a las ${esc(horaCorta(t.abierto_en))}
      ${t._pendiente ? '<span class="tag">⏳ sin subir</span>' : ""}
    </div>
    ${permisos.dueno ? `<div class="en-caja">💵 En caja: <strong>${fmt(r.esperado)}</strong> · Ventas: ${fmt(r.ventas)}</div>
      <div class="inicial-turno">Arrancó con ${fmt(t.efectivo_inicial)} <button type="button" class="btn-mini" id="btn-corregir-inicial">Corregir</button></div>` : ""}
    ${sinSubir ? `<div class="sin-subir">⏳ ${sinSubir} movimiento${sinSubir === 1 ? "" : "s"} de este aparato todavía no se subieron a la nube${navigator.onLine ? "" : " (sin internet)"}. Hasta que se suban, los otros aparatos no los ven.</div>` : ""}`;

  document.getElementById("btn-corregir-inicial")?.addEventListener("click", corregirInicial);

  const infoFiados = (typeof fiadosDatos === "undefined" ? [] : fiadosDatos.movs)
    .filter((f) => f.tipo === "cancelado" && f.fecha >= t.abierto_en) // anotar un fiado no es movimiento de caja
    .map((f) => ({ ...f, _fiado: true }));
  const lista = [...movimientosDelTurno(t.id), ...infoFiados].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  document.getElementById("caja-contador").textContent = `${lista.length} movimiento${lista.length === 1 ? "" : "s"}`;
  const cont = document.getElementById("caja-movimientos");
  if (lista.length === 0) {
    cont.innerHTML = `<p class="vacio">Caja limpia. Apretá Enter para registrar la primera venta.</p>`;
    return;
  }
  cont.innerHTML = "";
  lista.forEach((m) => {
    if (m._fiado) {
      const c = fiadosDatos.clientes.find((x) => x.id === m.cliente_id);
      const fila = document.createElement("div");
      fila.className = "fila-mov fila-fiado " + m.tipo;
      fila.innerHTML = `
        <div class="mov-info">
          <div><span class="tag ${m.tipo === "cargo" ? "tag-fiado" : "tag-cancelado"}">${m.tipo === "cargo" ? "📒 FIADO" : "✖ CUENTA CANCELADA"}</span>
            <strong>${esc(c ? c.nombre : "Cliente")}</strong></div>
          <div class="item-sub">🕒 ${esc(horaCorta(m.fecha))} · 👤 ${esc(m.usuario_nombre)}${m.detalle ? " · " + esc(m.detalle) : ""} · no entra a la caja${m._pendiente ? " · ⏳" : ""}</div>
        </div>
        <div class="mov-monto info">${fmt(m.monto)}</div>`;
      cont.appendChild(fila);
      return;
    }
    const ing = m.tipo === "ingreso";
    const fila = document.createElement("div");
    fila.className = "fila-mov" + (m.anulado ? " anulado" : "");
    const extra = [];
    if (m.paga_con) extra.push(`pagó con ${fmt(m.paga_con)} → vuelto ${fmt(m.vuelto)}`);
    if (m.descuento > 0 && (permisos.dueno || permisos.costos)) extra.push(`te quedan ${fmt(m.neto)}`);
    if (m.proveedor_id && nombreProveedor(m.proveedor_id)) extra.push(nombreProveedor(m.proveedor_id));
    if (m.detalle) extra.push(m.detalle);
    if (m.anulado) extra.push("ANULADO");
    fila.innerHTML = `
      <div class="mov-info">
        <div><span class="tag ${ing ? "tag-ing" : "tag-egr"}">${ing ? "INGRESO" : "EGRESO"}</span>
          <strong>${esc(m.categoria)}</strong>
          <span class="tag">${esc(ing ? medioPorId(m.medio).nombre : ORIGENES[m.medio] || m.medio)}</span></div>
        <div class="item-sub">🕒 ${esc(horaCorta(m.fecha))} · 👤 ${esc(m.usuario_nombre)}${extra.length ? " · " + extra.map(esc).join(" · ") : ""}${m._pendiente ? " · ⏳" : ""}</div>
      </div>
      <div class="mov-monto ${ing ? "ing" : "egr"}">${ing ? "+" : "−"} ${fmt(m.monto)}</div>
      ${permisos.dueno && !m.anulado ? `<button type="button" class="btn-anular" title="Anular">✕</button>` : ""}`;
    const btn = fila.querySelector(".btn-anular");
    if (btn) btn.addEventListener("click", () => anularMovimiento(m));
    cont.appendChild(fila);
  });
}

// ==========================================
// ABRIR TURNO
// ==========================================
document.getElementById("btn-abrir-turno").addEventListener("click", () => {
  const inicial = parseFloat(document.getElementById("caja-inicial").value);
  if (!(inicial >= 0)) {
    dialogo({ icono: "⚠️", titulo: "Poné con cuánto arranca la caja", soloAceptar: true });
    return;
  }
  abrirTurno(inicial);
});

// ¿El último cierre fue el cierre del día? (se eligió "Cerrar el día", o fue otro día)
function esCierreDelDia(cierre) {
  if (!cierre) return false;
  if (cierre.del_dia) return true;
  return isoDia(new Date(cierre.cerrado_en)) !== isoDia(new Date());
}

// El dueño corrige con cuánto se abrió el turno (por ejemplo, si se puso mal al abrir)
async function corregirInicial() {
  const t = caja.turno;
  if (!t || !permisos.dueno) return;
  const valor = await dialogo({
    icono: "✏️",
    titulo: "¿Con cuánto arrancó la caja?",
    texto: `Ahora dice ${fmt(t.efectivo_inicial)}. Poné lo que había de verdad al abrir; el "En caja" se recalcula solo.`,
    campo: { etiqueta: "Monto inicial ($)", valor: String(caja.config.fondo_inicial), numerico: true, decimal: true },
    textoSi: "Guardar"
  });
  if (valor === null || valor === false || valor === "") return;
  const monto = redondear(parseFloat(String(valor).replace(",", ".")));
  if (!(monto >= 0)) { avisar("Ese monto no es válido."); return; }
  t.efectivo_inicial = monto;
  t._pendiente = true;
  caja.turnosPendientes = caja.turnosPendientes.filter((x) => x.id !== t.id);
  caja.turnosPendientes.push({ ...t });
  guardarCaja();
  renderizarCaja();
  avisar(`Listo: el turno arrancó con ${fmt(monto)}.`);
  if (navigator.onLine) sincronizarTodo();
}

function abrirTurno(efectivoInicial) {
  if (caja.turno) return;
  const t = {
    id: nuevoId(),
    estado: "abierto",
    efectivo_inicial: redondear(efectivoInicial),
    abierto_por: sesion.user.id,
    abierto_por_nombre: nombreUsuarioActual(),
    abierto_en: new Date().toISOString(),
    _pendiente: true
  };
  caja.turno = t;
  caja.turnosPendientes.push({ ...t });
  guardarCaja();
  renderizarCaja();
  avisar(`Turno abierto con ${fmt(t.efectivo_inicial)}.`);
  if (navigator.onLine) sincronizarTodo();
}

// ==========================================
// VENTA
// ==========================================
const modalVenta = document.getElementById("modal-venta");
let ventaMedio = null; // nadie elige por la vendedora: hay que tocar el medio de pago cada vez
let ventaFiado = null; // { cliente, saldo } cuando se cobra un fiado junto con la venta
let pasoVenta = 1;

function abrirVenta() {
  if (!caja.turno) {
    dialogo({ icono: "🔒", titulo: "Primero abrí el turno", texto: "La caja está cerrada.", soloAceptar: true });
    return;
  }
  const conTicket = typeof ticketTieneLineas === "function" && ticketTieneLineas();
  const inputMonto = document.getElementById("venta-monto");
  inputMonto.value = conTicket ? totalTicket() : "";
  inputMonto.readOnly = conTicket;
  document.getElementById("etiqueta-monto-venta").textContent = conTicket ? `1. Total del ticket (${unidadesTicket()} artículos)` : "1. Monto ($)";
  document.querySelector('#paso-monto-venta .btn-calc').classList.toggle("oculto", conTicket);
  document.getElementById("venta-paga-con").value = "";
  document.getElementById("venta-detalle").value = "";
  document.getElementById("venta-cliente").value = "";
  document.getElementById("venta-categoria").value = "Venta Mostrador";
  if (typeof alAbrirVentaTarjeta === "function") alAbrirVentaTarjeta();
  quitarFiadoDeVenta();
  seleccionarMedioVenta(null);
  modalVenta.classList.remove("oculto");
  irPasoVenta(conTicket ? 2 : 1);
}

// Productos del ticket que se están cobrando (vacío si es venta por monto)
function itemsDeEstaVenta() {
  return document.getElementById("venta-monto").readOnly && typeof itemsDelTicket === "function" ? itemsDelTicket() : [];
}

function terminarVentaConTicket(items) {
  sonidoCaja();
  if (!items.length) return;
  ajustarStockLocal(items, 1);
  vaciarTicket();
  avisarStockBajo(items);
}

// Medios de la venta: los de la configuración + "Fiado" (se anota en la cuenta del cliente)
function mediosDeVenta() {
  return [...caja.config.medios, { id: "fiado", nombre: "📒 Fiado", descuentos: [] }];
}

function dibujarMediosVenta() {
  const cont = document.getElementById("venta-medios");
  cont.innerHTML = "";
  mediosDeVenta().forEach((m, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = `<span class="tecla-medio">${i + 1}</span> ${esc(m.nombre.replace("Tarjeta ", ""))}`;
    b.classList.toggle("activo", m.id === ventaMedio);
    b.addEventListener("click", () => {
      seleccionarMedioVenta(m.id);
      irPasoVenta(2);
    });
    cont.appendChild(b);
  });
}

function seleccionarMedioVenta(id) {
  ventaMedio = id;
  if (id) document.getElementById("venta-medios").classList.remove("pidiendo");
  dibujarMediosVenta();
  const efectivo = id === "efectivo";
  document.getElementById("paso-efectivo").classList.toggle("oculto", !efectivo);
  document.getElementById("paso-fiado-cliente").classList.toggle("oculto", id !== "fiado");
  actualizarVuelto();
  actualizarDescuentosVenta();
}

function irPasoVenta(n) {
  pasoVenta = n;
  document.getElementById("paso-monto-venta").classList.toggle("activo", n === 1);
  document.getElementById("paso-medio-venta").classList.toggle("activo", n === 2);
  document.getElementById("paso-efectivo").classList.toggle("activo", n === 3);
  if (n === 1 && !document.getElementById("venta-monto").readOnly) setTimeout(() => document.getElementById("venta-monto").focus(), 30);
  if (n === 2) document.activeElement?.blur();
  if (n === 3) setTimeout(() => document.getElementById("venta-paga-con").focus(), 30);
  document.getElementById("paso-fiado-cliente").classList.toggle("activo", n === 4);
  if (n === 4) setTimeout(() => document.getElementById("venta-cliente").focus(), 30);
}

function montoVenta() {
  const base = parseFloat(document.getElementById("venta-monto").value) || 0;
  // Premio de la tarjeta de compras (si el cliente lo usa en esta compra)
  const premio = typeof descuentoTarjetaVenta === "function" ? descuentoTarjetaVenta(base) : 0;
  return redondear(base - premio);
}

// Lo que se cobra en total: la compra + el fiado que se suma (si hay)
function totalACobrar() {
  return redondear(montoVenta() + (ventaFiado ? ventaFiado.saldo : 0));
}

// ---------- Sumar un fiado a la venta ----------
function quitarFiadoDeVenta() {
  ventaFiado = null;
  document.getElementById("venta-fiado-cliente").value = "";
  document.getElementById("venta-fiado-info").textContent = "";
  document.getElementById("bloque-fiado-venta").classList.add("oculto");
  document.getElementById("btn-sumar-fiado-venta").classList.remove("oculto");
  actualizarTotalVenta();
}

function actualizarTotalVenta() {
  const el = document.getElementById("venta-total");
  el.classList.toggle("oculto", !ventaFiado);
  if (ventaFiado) {
    el.innerHTML = `Compra ${fmt(montoVenta())} + fiado de ${esc(ventaFiado.cliente.nombre)} ${fmt(ventaFiado.saldo)} = <strong>Total a cobrar ${fmt(totalACobrar())}</strong>`;
  }
  actualizarVuelto();
  actualizarDescuentosVenta();
  if (typeof dibujarChipTarjeta === "function" && typeof ventaTarjeta !== "undefined" && ventaTarjeta) dibujarChipTarjeta();
}

document.getElementById("btn-sumar-fiado-venta").addEventListener("click", () => {
  const deben = fiadosDatos.clientes.filter((c) => saldoCliente(c.id) > 0.005);
  if (!deben.length) {
    avisar("Nadie tiene fiado pendiente.");
    return;
  }
  document.getElementById("lista-clientes-deben").innerHTML = deben.map((c) => `<option value="${esc(c.nombre)}">`).join("");
  document.getElementById("btn-sumar-fiado-venta").classList.add("oculto");
  document.getElementById("bloque-fiado-venta").classList.remove("oculto");
  document.getElementById("venta-fiado-cliente").focus();
});

document.getElementById("venta-fiado-cliente").addEventListener("input", (e) => {
  const c = e.target.value.trim() ? clientePorNombre(e.target.value) : null;
  const saldo = c ? saldoCliente(c.id) : 0;
  const info = document.getElementById("venta-fiado-info");
  if (c && saldo > 0.005) {
    ventaFiado = { cliente: c, saldo };
    info.textContent = `${c.nombre} debe ${fmt(saldo)}: se suma al total y su cuenta queda saldada.`;
  } else {
    ventaFiado = null;
    info.textContent = c ? `${c.nombre} no debe nada.` : "";
  }
  actualizarTotalVenta();
});

document.getElementById("btn-quitar-fiado-venta").addEventListener("click", quitarFiadoDeVenta);

function actualizarVuelto() {
  const monto = totalACobrar();
  const paga = parseFloat(document.getElementById("venta-paga-con").value) || 0;
  const el = document.getElementById("venta-vuelto");
  if (!paga) { el.textContent = "$0 (justo)"; el.className = ""; return; }
  if (paga < monto) { el.textContent = `faltan ${fmt(monto - paga)}`; el.className = "falta"; return; }
  el.textContent = fmt(paga - monto);
  el.className = "ok";
}

function actualizarDescuentosVenta() {
  const box = document.getElementById("paso-descuentos");
  const monto = totalACobrar();
  const { detalle, neto, clientePaga } = calcularDescuentos(monto, ventaMedio);
  const verTodo = permisos.dueno || permisos.costos;
  const ley = detalle.find((d) => d.ley);
  // La rebaja de IVA la ve todo el mundo (cambia lo que paga el cliente); el arancel, solo el dueño
  const ver = (detalle.length > 0 && verTodo) || !!ley;
  box.classList.toggle("oculto", !ver);
  if (!ver) return;
  // En el POS se digita SIEMPRE el total: la rebaja la hace el POS solo
  const lineaLey = ley ? `<div class="pos-digitar">👉 Digitá en el POS: <strong>${fmt(monto)}</strong></div>
    <div class="item-sub">El POS le descuenta solo la rebaja de IVA (Ley 19.210): −${fmt(ley.monto)}. El cliente termina pagando ${fmt(clientePaga)}.</div>` : "";
  const otros = detalle.filter((d) => !d.ley);
  document.getElementById("venta-descuentos").innerHTML = lineaLey + (verTodo
    ? (ley ? `<div class="neto">Total del ticket del POS: <strong>${fmt(clientePaga)}</strong></div>` : "") +
      otros.map((d) => `<div>${esc(d.nombre)} (${d.porcentaje}%): <strong>−${fmt(d.monto)}</strong></div>`).join("") +
      (otros.length || !ley ? `<div class="neto">Te quedan${otros.length ? ` (después de ${esc(otros.map((d) => d.nombre.toLowerCase()).join(" y "))})` : ""}: <strong>${fmt(neto)}</strong></div>` : "")
    : "");
}

document.getElementById("venta-monto").addEventListener("input", actualizarTotalVenta);
document.getElementById("venta-paga-con").addEventListener("input", actualizarVuelto);
document.getElementById("venta-monto").addEventListener("focus", () => irPasoVenta(1));
document.getElementById("venta-paga-con").addEventListener("focus", () => (pasoVenta = 3));
document.querySelectorAll("#paso-efectivo [data-billete]").forEach((b) =>
  b.addEventListener("click", () => {
    document.getElementById("venta-paga-con").value = b.dataset.billete;
    actualizarVuelto();
    irPasoVenta(3);
  })
);

function pedirMedio() {
  irPasoVenta(2);
  const cont = document.getElementById("venta-medios");
  cont.classList.remove("pidiendo"); void cont.offsetWidth; cont.classList.add("pidiendo");
  sacudir("venta-medios");
  if (typeof bip === "function") bip("aviso");
  avisar("¿Cómo paga? Tocá el medio de pago o apretá su número (1, 2, 3…).");
}

function guardarVenta() {
  if (!ventaMedio) { pedirMedio(); return; }
  const monto = montoVenta();
  if (!(monto > 0) && !ventaFiado) {
    avisar("Poné el monto de la venta.");
    irPasoVenta(1);
    sacudir("venta-monto");
    return;
  }
  if (ventaFiado && ventaMedio === "fiado") {
    avisar("No se puede fiar y cobrar un fiado en la misma venta.");
    irPasoVenta(2);
    return;
  }
  // Fiado: no entra plata a la caja, se anota en la cuenta del cliente
  if (ventaMedio === "fiado") {
    const cliente = document.getElementById("venta-cliente").value.trim();
    if (!cliente) {
      avisar("Escribí a quién se le fía.");
      irPasoVenta(4);
      return;
    }
    const itemsF = itemsDeEstaVenta();
    anotarFiado(cliente, monto, document.getElementById("venta-detalle").value.trim() || (itemsF.length ? resumenTicket() : ""), itemsF);
    modalVenta.classList.add("oculto");
    terminarVentaConTicket(itemsF);
    return;
  }
  const total = totalACobrar();
  let pagaCon = null, vuelto = null;
  if (ventaMedio === "efectivo") {
    const paga = parseFloat(document.getElementById("venta-paga-con").value) || 0;
    if (paga && paga < total) {
      avisar("Con lo que paga no alcanza.");
      irPasoVenta(3);
      return;
    }
    if (paga) { pagaCon = redondear(paga); vuelto = redondear(paga - total); }
  }
  // Fiado sumado: se registra su cobro aparte (la cuenta queda saldada)
  const fiado = ventaFiado;
  if (fiado) {
    cobrarFiadoEnCaja({
      cliente: fiado.cliente,
      monto: fiado.saldo,
      medio: ventaMedio,
      pagaCon: monto > 0 ? null : pagaCon,
      vuelto: monto > 0 ? null : vuelto
    });
  }
  if (!(monto > 0)) {
    modalVenta.classList.add("oculto");
    avisar(`✅ ${fiado.cliente.nombre} pagó su fiado de ${fmt(fiado.saldo)}${vuelto ? `. Vuelto: ${fmt(vuelto)}` : ""}`);
    return;
  }
  const { detalle, descuento, neto } = calcularDescuentos(monto, ventaMedio);
  const items = itemsDeEstaVenta();
  const montoSinPremio = redondear(parseFloat(document.getElementById("venta-monto").value) || 0);
  const movVenta = registrarMovimiento({
    tipo: "ingreso",
    categoria: document.getElementById("venta-categoria").value,
    medio: ventaMedio,
    monto,
    descuento,
    neto,
    descuentos: detalle,
    paga_con: pagaCon,
    vuelto,
    items,
    detalle: document.getElementById("venta-detalle").value.trim() || (items.length ? resumenTicket() : "")
  });
  modalVenta.classList.add("oculto");
  terminarVentaConTicket(items);
  confirmarBoton("btn-venta", "Cobrado");
  const conFiado = fiado ? ` + fiado de ${fiado.cliente.nombre} ${fmt(fiado.saldo)} = ${fmt(total)}` : "";
  avisar(vuelto ? `✅ Venta de ${fmt(monto)}${conFiado}. Vuelto: ${fmt(vuelto)}` : `✅ Venta de ${fmt(monto)}${conFiado} (${medioPorId(ventaMedio).nombre}) guardada`);
  // Tarjeta de compras: huellita o premio (lo controla Supabase)
  if (typeof alGuardarVentaTarjeta === "function" && ventaTarjeta) {
    const tarjetaDeEstaVenta = ventaTarjeta;
    ventaTarjeta = null;
    setTimeout(() => alGuardarVentaTarjeta(movVenta, montoSinPremio, tarjetaDeEstaVenta), 1200);
  }
}

document.getElementById("btn-guardar-venta").addEventListener("click", guardarVenta);

// ==========================================
// EGRESO
// ==========================================
const modalEgreso = document.getElementById("modal-egreso");
let egresoOrigen = "caja";
let pasoEgreso = 1;

function abrirEgreso() {
  if (!caja.turno) {
    dialogo({ icono: "🔒", titulo: "Primero abrí el turno", texto: "La caja está cerrada.", soloAceptar: true });
    return;
  }
  document.getElementById("egreso-monto").value = "";
  document.getElementById("egreso-detalle").value = "";
  document.getElementById("egreso-categoria").value = "Mercadería/Proveedores";
  const sel = document.getElementById("egreso-proveedor");
  sel.innerHTML = `<option value="">— Elegí el proveedor —</option>` +
    proveedoresCache.map((p) => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join("");
  seleccionarOrigen("caja");
  actualizarCamposEgreso();
  modalEgreso.classList.remove("oculto");
  pasoEgreso = 1;
  setTimeout(() => document.getElementById("egreso-monto").focus(), 30);
}

function seleccionarOrigen(o) {
  egresoOrigen = o;
  document.querySelectorAll("#egreso-origen button").forEach((b) => b.classList.toggle("activo", b.dataset.origen === o));
}

function actualizarCamposEgreso() {
  const esProveedor = document.getElementById("egreso-categoria").value === "Mercadería/Proveedores";
  document.getElementById("campo-egreso-proveedor").classList.toggle("oculto", !esProveedor || proveedoresCache.length === 0);
  document.getElementById("label-egreso-detalle").textContent = esProveedor && proveedoresCache.length
    ? "4. Detalle (opcional si elegiste proveedor)"
    : "4. Detalle (obligatorio)";
}

document.querySelectorAll("#egreso-origen button").forEach((b) =>
  b.addEventListener("click", () => { seleccionarOrigen(b.dataset.origen); pasoEgreso = 2; })
);
document.getElementById("egreso-categoria").addEventListener("change", actualizarCamposEgreso);
document.getElementById("egreso-monto").addEventListener("focus", () => (pasoEgreso = 1));
document.getElementById("egreso-categoria").addEventListener("focus", () => (pasoEgreso = 3));
document.getElementById("egreso-proveedor").addEventListener("focus", () => (pasoEgreso = 3));
document.getElementById("egreso-detalle").addEventListener("focus", () => (pasoEgreso = 4));

function guardarEgreso() {
  const monto = redondear(parseFloat(document.getElementById("egreso-monto").value) || 0);
  if (!(monto > 0)) {
    avisar("Poné el monto del egreso.");
    document.getElementById("egreso-monto").focus();
    sacudir("egreso-monto");
    return;
  }
  const categoria = document.getElementById("egreso-categoria").value;
  const proveedorId = categoria === "Mercadería/Proveedores" ? document.getElementById("egreso-proveedor").value || null : null;
  const detalle = document.getElementById("egreso-detalle").value.trim();
  if (!detalle && !proveedorId) {
    avisar("Escribí a quién o para qué fue el pago.");
    document.getElementById("egreso-detalle").focus();
    sacudir("egreso-detalle");
    return;
  }
  if (egresoOrigen === "caja" && permisos.dueno) {
    const { esperado } = resumenTurno(caja.turno);
    if (monto > esperado) avisar(`Ojo: en la caja debería haber ${fmt(esperado)}.`);
  }
  registrarMovimiento({ tipo: "egreso", categoria, medio: egresoOrigen, monto, neto: monto, proveedor_id: proveedorId, detalle });
  modalEgreso.classList.add("oculto");
  confirmarBoton("btn-egreso", "Guardado");
  avisar(`✅ Egreso de ${fmt(monto)} (${ORIGENES[egresoOrigen]}) guardado`);
}

document.getElementById("btn-guardar-egreso").addEventListener("click", guardarEgreso);

// ==========================================
// GUARDAR / ANULAR MOVIMIENTOS
// ==========================================
function registrarMovimiento(datos) {
  const m = {
    id: nuevoId(),
    turno_id: caja.turno.id,
    fecha: new Date().toISOString(),
    descuento: 0,
    descuentos: [],
    paga_con: null,
    vuelto: null,
    detalle: "",
    proveedor_id: null,
    items: [],
    usuario_id: sesion.user.id,
    usuario_nombre: nombreUsuarioActual(),
    anulado: false,
    ...datos,
    _pendiente: true
  };
  caja.movimientos.push(m);
  guardarCaja();
  renderizarCaja();
  if (navigator.onLine) sincronizarTodo();
  return m;
}

// Marca como anulado el movimiento que está guardado ahora (la lista se renueva al sincronizar)
function marcarAnuladoLocal(id) {
  const actual = caja.movimientos.find((x) => x.id === id);
  if (actual && !actual.anulado && actual.tipo === "ingreso" && actual.items?.length) ajustarStockLocal(actual.items, -1);
  if (actual) {
    actual.anulado = true;
    actual.anulado_por = sesion.user.id;
    actual.anulado_en = actual.anulado_en || new Date().toISOString();
  }
  guardarCaja();
  renderizarCaja();
}

async function anularMovimiento(m) {
  if (!permisos.dueno) return;
  const ok = await dialogo({
    icono: "⚠️",
    titulo: "¿Anular este movimiento?",
    texto: `${m.tipo === "ingreso" ? "Ingreso" : "Egreso"} de ${fmt(m.monto)} (${m.categoria}). Se ve tachado hasta que se cierre el turno; después se borra.` +
      (m.categoria === "Cobro de Fiado" ? "\nLa deuda vuelve a la cuenta del cliente." : ""),
    textoSi: "Anular",
    peligro: true
  });
  if (!ok) return;
  const actual = caja.movimientos.find((x) => x.id === m.id);
  if (actual?._pendiente) {
    // Todavía no se subió: queda tachado acá y nunca se sube
    marcarAnuladoLocal(m.id);
    if (m.categoria === "Cobro de Fiado") await deshacerPagoDeFiado(m.id);
    return;
  }
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/movimientos?id=eq.${encodeURIComponent(m.id)}`, {
      method: "PATCH",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
      body: JSON.stringify({ anulado: true, anulado_por: sesion.user.id, anulado_en: new Date().toISOString() })
    });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error anulando");
    const filas = await resp.json();
    if (!filas.length) throw new ErrorPermiso("Solo el dueño puede anular");
    marcarAnuladoLocal(m.id);
    if (m.categoria === "Cobro de Fiado") await deshacerPagoDeFiado(m.id);
    avisar(m.categoria === "Cobro de Fiado" ? "Cobro anulado: la deuda vuelve a la cuenta." : "Movimiento anulado.");
  } catch (err) {
    dialogo({ icono: "❌", titulo: "No se pudo anular", texto: err instanceof TypeError ? "Sin conexión a internet." : err.message, soloAceptar: true });
  }
}

// ==========================================
// CIERRE DE TURNO (arqueo a ciegas: primero se cuenta, después se compara)
// ==========================================
const modalCierre = document.getElementById("modal-cierre");

document.getElementById("btn-cerrar-turno").addEventListener("click", () => {
  document.getElementById("cierre-contado").value = "";
  modalCierre.classList.remove("oculto");
  setTimeout(() => document.getElementById("cierre-contado").focus(), 30);
});

async function confirmarCierre() {
  const input = document.getElementById("cierre-contado");
  const contado = redondear(parseFloat(input.value));
  if (!(contado >= 0) || input.value === "") {
    avisar("Escribí cuánto efectivo contaste.");
    return;
  }
  const t = caja.turno;
  const r = resumenTurno(t);
  const diferencia = redondear(contado - r.esperado);
  modalCierre.classList.add("oculto");

  // 1) Mostrar el resultado ANTES de cerrar: se puede volver a contar
  const resultado = diferencia === 0 ? "✅ Cuadra perfecto" : diferencia > 0 ? `⚠️ Sobran ${fmt(diferencia)}` : `❌ Faltan ${fmt(-diferencia)}`;
  let texto = `Debía haber: ${fmt(r.esperado)}\nContado: ${fmt(contado)}\n\n`;
  texto += Object.values(r.porMedio).map((m) => `${m.nombre}: ${fmt(m.bruto)} (${m.cantidad})`).join("\n") || "Sin ventas";
  if (r.egresosCaja) texto += `\nEgresos de caja: −${fmt(r.egresosCaja)}`;
  if (r.egresosMise) texto += `\nEgresos del MISE: −${fmt(r.egresosMise)}`;
  if (permisos.dueno && r.descuentos) texto += `\nDescuentos de tarjetas: −${fmt(r.descuentos)}`;
  if (diferencia !== 0) texto += `\n\n¿Querés contar de nuevo antes de cerrar?`;

  const confirmar = await dialogo({
    icono: "🔒",
    titulo: resultado,
    texto,
    textoSi: "Confirmar cierre",
    textoNo: "🔁 Volver a contar"
  });
  if (!confirmar) {
    // Volver a la ventana del conteo, con lo que se había escrito marcado para corregir
    modalCierre.classList.remove("oculto");
    setTimeout(() => { input.focus(); input.select(); }, 30);
    return;
  }

  // 2) ¿Sigue otro turno hoy o es el cierre del día?
  const finDelDia = !(await dialogo({
    icono: "🔒",
    titulo: "¿Sigue otro turno hoy?",
    texto: "Si sigue alguien más, el próximo turno arranca con lo que quedó en la caja.\nSi es el último turno, se cierra el día.",
    textoSi: `Sí, sigue otro turno`,
    textoNo: "No, cerrar el día",
    fijo: true
  }));

  // 3) Separar la plata de los sobres: solo al cerrar el día, y solo quien tiene permiso de sobres
  const separado = finDelDia && permisos.sobres && typeof separarAlCerrar === "function" ? await separarAlCerrar(t.id, contado) : 0;

  // 4) Recién ahora se cierra el turno
  const cerrado = {
    ...t,
    estado: "cerrado",
    cerrado_por: sesion.user.id,
    cerrado_por_nombre: nombreUsuarioActual(),
    cerrado_en: new Date().toISOString(),
    esperado: r.esperado,
    contado,
    diferencia,
    separado,
    resumen: r
  };
  delete cerrado._pendiente;
  caja.turnosPendientes = caja.turnosPendientes.filter((x) => x.id !== t.id);
  caja.turnosPendientes.push(cerrado);
  caja.ultimoCierre = { contado, separado, cerrado_en: cerrado.cerrado_en, cerrado_por_nombre: cerrado.cerrado_por_nombre, ...(finDelDia ? { del_dia: true } : {}) };
  caja.turno = null;
  // Los movimientos ya subidos de ese turno no hace falta guardarlos más en el dispositivo
  caja.movimientos = caja.movimientos.filter((m) => (m._pendiente && !m.anulado) || m.turno_id !== t.id);
  guardarCaja();
  renderizarCaja();
  if (navigator.onLine) sincronizarTodo();

  const quedan = redondear(contado - separado);
  if (!finDelDia) {
    abrirTurno(quedan);
    avisar(`${resultado} · Turno cerrado. El siguiente arrancó con ${fmt(quedan)}.`);
    return;
  }

  // Cierre del día: mañana se arranca con el fondo
  const fondo = caja.config.fondo_inicial;
  await dialogo({
    icono: "🌙",
    titulo: "Día cerrado",
    texto: `${resultado}${separado ? `\n💼 Separado para los sobres: ${fmt(separado)}` : ""}\n\n`
      + (quedan > fondo
        ? `Dejá ${fmt(fondo)} en la caja para mañana y retirá ${fmt(quedan - fondo)}.\n\nMañana la caja se abre con ${fmt(fondo)} (se puede cambiar al abrir).`
        : `Mañana la caja se abre con ${fmt(fondo)} (se puede cambiar al abrir).`),
    soloAceptar: true,
    textoSi: "Entendido"
  });
}

document.getElementById("btn-confirmar-cierre").addEventListener("click", confirmarCierre);
document.getElementById("cierre-contado").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); confirmarCierre(); }
});

// ==========================================
// CALCULADORA (con %)
// ==========================================
let calcValor = "";
let calcDestino = null;

function evaluarCuenta(exp) {
  if (!exp) return "0";
  try {
    const str = exp.split("×").join("*").split("÷").join("/").split(",").join(".");
    const tokens = [];
    let actual = "";
    for (const ch of str) {
      if ((ch >= "0" && ch <= "9") || ch === "." || ch === "%") actual += ch;
      else if ("+-*/".includes(ch)) {
        if (actual !== "") { tokens.push(actual); actual = ""; }
        tokens.push(ch);
      }
    }
    if (actual !== "") tokens.push(actual);
    if (!tokens.length) return "0";
    if ("+-*/".includes(tokens[tokens.length - 1])) tokens.pop();
    // 1000 - 10% = 900 ; 10% solo = 0,1
    for (let k = 0; k < tokens.length; k++) {
      const tok = String(tokens[k]);
      if (tok.includes("%")) {
        const pct = parseFloat(tok.replace("%", "")) || 0;
        tokens[k] = k >= 2 && (tokens[k - 1] === "+" || tokens[k - 1] === "-") ? ((parseFloat(tokens[k - 2]) || 0) * pct) / 100 : pct / 100;
      }
    }
    const paso = [];
    for (let p = 0; p < tokens.length; ) {
      const t = tokens[p];
      if (t === "*" || t === "/") {
        const prev = parseFloat(paso.pop()) || 0;
        const next = parseFloat(tokens[p + 1]) || 0;
        paso.push(t === "*" ? prev * next : next !== 0 ? prev / next : 0);
        p += 2;
      } else { paso.push(t); p++; }
    }
    let total = parseFloat(paso[0]) || 0;
    for (let j = 1; j < paso.length; j += 2) {
      const v = parseFloat(paso[j + 1]) || 0;
      if (paso[j] === "+") total += v;
      else if (paso[j] === "-") total -= v;
    }
    return isFinite(total) ? String(Math.round(total * 100) / 100) : "Error";
  } catch {
    return "Error";
  }
}

function abrirCalculadora(destinoId) {
  calcDestino = destinoId;
  calcValor = document.getElementById(destinoId).value || "";
  document.getElementById("calc-pantalla").textContent = calcValor || "0";
  document.getElementById("modal-calc").classList.remove("oculto");
}

function teclaCalc(v) {
  if (calcValor === "Error") calcValor = "";
  if (v === "C") calcValor = "";
  else if (v === "DEL") calcValor = calcValor.slice(0, -1);
  else if (v === "=") calcValor = evaluarCuenta(calcValor);
  else calcValor += v;
  document.getElementById("calc-pantalla").textContent = calcValor || "0";
}

function usarCalculadora() {
  const total = evaluarCuenta(calcValor);
  document.getElementById("modal-calc").classList.add("oculto");
  const input = document.getElementById(calcDestino);
  if (total !== "Error" && parseFloat(total) > 0) {
    input.value = total;
    input.dispatchEvent(new Event("input"));
  }
  input.focus();
}

document.querySelectorAll("[data-calc]").forEach((b) => b.addEventListener("click", () => abrirCalculadora(b.dataset.calc)));
document.querySelectorAll("#modal-calc [data-c]").forEach((b) => b.addEventListener("click", () => teclaCalc(b.dataset.c)));
document.getElementById("btn-calc-usar").addEventListener("click", usarCalculadora);

// ==========================================
// CONFIGURACIÓN (dueño): fondo y descuentos por medio de pago
// ==========================================
const modalConfig = document.getElementById("modal-config-caja");
let configEditando = null;

function dibujarConfigMedios() {
  const cont = document.getElementById("config-medios");
  cont.innerHTML = "";
  configEditando.medios.forEach((m, i) => {
    const card = document.createElement("div");
    card.className = "usuario-card";
    let html = `<div class="usuario-nombre">${esc(m.nombre)}</div>`;
    if (m.id !== "efectivo") {
      html += `<label class="check-linea config-ley"><input type="checkbox" data-ley="${i}" ${aplicaLey19210(m) ? "checked" : ""}>
        Rebaja de IVA Ley 19.210 (2 puntos): el cliente paga menos en el POS</label>`;
    }
    m.descuentos.forEach((d, j) => {
      html += `
        <div class="fila-descuento">
          <input type="text" value="${esc(d.nombre)}" data-i="${i}" data-j="${j}" data-campo="nombre" placeholder="Nombre">
          <input type="number" value="${d.porcentaje}" data-i="${i}" data-j="${j}" data-campo="porcentaje" step="any" min="0" max="100" inputmode="decimal">
          <span>%</span>
          <button type="button" class="btn-anular" data-quitar="${i}-${j}">✕</button>
        </div>`;
    });
    html += `<button type="button" class="btn-link" data-agregar="${i}">+ Agregar descuento</button>`;
    card.innerHTML = html;
    cont.appendChild(card);
  });
  cont.querySelectorAll("[data-ley]").forEach((c) =>
    c.addEventListener("change", () => { configEditando.medios[c.dataset.ley].ley19210 = c.checked; })
  );
  cont.querySelectorAll("input[data-campo]").forEach((inp) =>
    inp.addEventListener("input", () => {
      const d = configEditando.medios[inp.dataset.i].descuentos[inp.dataset.j];
      d[inp.dataset.campo] = inp.dataset.campo === "porcentaje" ? parseFloat(inp.value) || 0 : inp.value;
    })
  );
  cont.querySelectorAll("[data-quitar]").forEach((b) =>
    b.addEventListener("click", () => {
      const [i, j] = b.dataset.quitar.split("-").map(Number);
      configEditando.medios[i].descuentos.splice(j, 1);
      dibujarConfigMedios();
    })
  );
  cont.querySelectorAll("[data-agregar]").forEach((b) =>
    b.addEventListener("click", () => {
      configEditando.medios[b.dataset.agregar].descuentos.push({ nombre: "Arancel", porcentaje: 0 });
      dibujarConfigMedios();
    })
  );
}

document.getElementById("btn-config-caja").addEventListener("click", () => {
  if (!permisos.dueno) return;
  configEditando = JSON.parse(JSON.stringify(caja.config));
  document.getElementById("config-fondo").value = configEditando.fondo_inicial;
  dibujarConfigMedios();
  modalConfig.classList.remove("oculto");
});

document.getElementById("btn-guardar-config").addEventListener("click", async () => {
  configEditando.fondo_inicial = parseFloat(document.getElementById("config-fondo").value) || 0;
  configEditando.medios.forEach((m) => {
    m.descuentos = m.descuentos.filter((d) => String(d.nombre).trim()).map((d) => ({ nombre: String(d.nombre).trim(), porcentaje: Number(d.porcentaje) || 0 }));
  });
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/configuracion?id=eq.1`, {
      method: "PATCH",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "return=representation" }),
      body: JSON.stringify({ fondo_inicial: configEditando.fondo_inicial, medios: configEditando.medios, actualizado_en: new Date().toISOString() })
    });
    if (resp.status === 404) throw new Error("Falta correr el script 7_caja.sql en Supabase.");
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando configuración");
    const [fila] = await resp.json();
    if (!fila) throw new ErrorPermiso("Solo el dueño puede cambiar la configuración");
    caja.config = { fondo_inicial: Number(fila.fondo_inicial), medios: fila.medios };
    guardarCaja();
    modalConfig.classList.add("oculto");
    renderizarCaja();
    avisar("Configuración guardada.");
  } catch (err) {
    dialogo({ icono: "❌", titulo: "No se pudo guardar", texto: err instanceof TypeError ? "Sin conexión a internet." : err.message, soloAceptar: true });
  }
});

// ==========================================
// SINCRONIZACIÓN CON LA NUBE
// ==========================================
function datosTurnoParaNube(t) {
  const { _pendiente, ...resto } = t;
  // La columna "separado" existe recién con el script 21
  if (typeof sobresDisponibles !== "function" || !sobresDisponibles()) delete resto.separado;
  return resto;
}

// Lo que quedó en la caja después de un cierre (lo contado menos lo separado)
function quedoEnCaja(cierre) {
  return redondear(Number(cierre.contado) - (Number(cierre.separado) || 0));
}

function datosMovParaNube(m) {
  const { _pendiente, ...resto } = m;
  return resto;
}

async function sincronizarCaja() {
  // 0) Configuración
  const rc = await fetch(`${SUPABASE_URL}/rest/v1/configuracion?id=eq.1&select=fondo_inicial,medios`, { headers: headersSupabase() });
  if (rc.status === 404) return; // todavía no se corrió el script 7
  if (!rc.ok) await lanzarErrorRespuesta(rc, "Error leyendo configuración");
  const [cfg] = await rc.json();
  if (cfg) caja.config = { fondo_inicial: Number(cfg.fondo_inicial), medios: cfg.medios };

  // 1) Subir turnos (aperturas y cierres) en orden
  for (const t of [...caja.turnosPendientes]) {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/turnos?on_conflict=id`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify(datosTurnoParaNube(t))
    });
    if (resp.status === 409) {
      // Otro dispositivo ya había abierto un turno: se usa ese y se le pasan los movimientos
      const ra = await fetch(`${SUPABASE_URL}/rest/v1/turnos?estado=eq.abierto&select=*`, { headers: headersSupabase() });
      const [abierto] = ra.ok ? await ra.json() : [];
      if (abierto) {
        caja.movimientos.forEach((m) => { if (m.turno_id === t.id) m.turno_id = abierto.id; });
        if (caja.turno?.id === t.id) caja.turno = abierto;
        avisar("Ya había un turno abierto en otro dispositivo: se unió a ese.");
      }
      caja.turnosPendientes = caja.turnosPendientes.filter((x) => x.id !== t.id);
      continue;
    }
    if (!resp.ok) {
      try {
        await lanzarErrorRespuesta(resp, "Error guardando turno");
      } catch (err) {
        if (err instanceof ErrorPermiso) {
          caja.turnosPendientes = caja.turnosPendientes.filter((x) => x.id !== t.id);
          avisar(`No se guardó el turno: ${err.message}.`);
          continue;
        }
        throw err;
      }
    }
    caja.turnosPendientes = caja.turnosPendientes.filter((x) => x.id !== t.id);
    if (caja.turno?.id === t.id) caja.turno._pendiente = false;
  }
  guardarCaja();

  // 2) Subir movimientos pendientes: los de quien usa la app y también los de otras
  //    personas de este aparato (con su propio pase), así no quedan trabados
  //    si se cambió de usuario con el PIN antes de que se subieran
  const pendientesSubir = caja.movimientos.filter((m) => m._pendiente && !m.anulado);
  const porUsuario = new Map();
  pendientesSubir.forEach((m) => porUsuario.set(m.usuario_id, [...(porUsuario.get(m.usuario_id) || []), m]));
  for (const [usuarioId, lista] of porUsuario) {
    const headers = await headersDeUsuario(usuarioId, { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" });
    if (!headers) continue; // esa persona ya no está guardada en el aparato: se sube cuando vuelva a entrar
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/movimientos?on_conflict=id`, {
      method: "POST",
      headers,
      body: JSON.stringify(lista.map(datosMovParaNube))
    });
    if (!resp.ok) {
      try {
        await lanzarErrorRespuesta(resp, "Error guardando movimientos");
      } catch (err) {
        if (err instanceof ErrorPermiso) {
          caja.movimientos = caja.movimientos.filter((m) => !lista.includes(m));
          avisar(`No se guardaron ${lista.length} movimiento(s): ${err.message}.`);
        } else if (usuarioId === sesion.user.id) throw err;
      }
    } else {
      lista.forEach((m) => (m._pendiente = false));
    }
    guardarCaja();
  }

  // 3) ¿Hay un turno abierto en la nube?
  const ra = await fetch(`${SUPABASE_URL}/rest/v1/turnos?estado=eq.abierto&select=*`, { headers: headersSupabase() });
  if (!ra.ok) await lanzarErrorRespuesta(ra, "Error leyendo turno");
  const [abierto] = await ra.json();
  const local = caja.turno;
  if (abierto && (!local || (local.id !== abierto.id && !local._pendiente))) {
    caja.turno = abierto; // lo abrió otro dispositivo
  } else if (abierto && local && local.id === abierto.id && !local._pendiente) {
    caja.turno = abierto; // mismo turno: toma correcciones hechas en otro aparato (ej: monto inicial)
  } else if (!abierto && local && !local._pendiente) {
    caja.turno = null; // lo cerraron en otro dispositivo
  }
  if (!caja.turno || !abierto) {
    const rc2 = await fetch(`${SUPABASE_URL}/rest/v1/turnos?estado=eq.cerrado&select=contado,cerrado_en,cerrado_por_nombre${typeof sobresDisponibles === "function" && sobresDisponibles() ? ",separado" : ""}&order=cerrado_en.desc&limit=1`, { headers: headersSupabase() });
    if (rc2.ok) {
      const [ult] = await rc2.json();
      if (ult && (!caja.ultimoCierre || ult.cerrado_en >= caja.ultimoCierre.cerrado_en)) {
        const delDia = caja.ultimoCierre?.cerrado_en === ult.cerrado_en && caja.ultimoCierre.del_dia;
        caja.ultimoCierre = { contado: Number(ult.contado), separado: Number(ult.separado) || 0, cerrado_en: ult.cerrado_en, cerrado_por_nombre: ult.cerrado_por_nombre, ...(delDia ? { del_dia: true } : {}) };
      }
    }
  }

  // 4) Movimientos del turno actual (incluye los de otros dispositivos y las anulaciones)
  if (caja.turno && !caja.turno._pendiente) {
    const rm = await fetch(`${SUPABASE_URL}/rest/v1/movimientos?turno_id=eq.${caja.turno.id}&select=*&order=fecha.asc`, { headers: headersSupabase() });
    if (!rm.ok) await lanzarErrorRespuesta(rm, "Error leyendo movimientos");
    const remotos = (await rm.json()).map((m) => ({ ...m, monto: Number(m.monto), descuento: Number(m.descuento), neto: m.neto === null ? null : Number(m.neto) }));
    const pendientes = caja.movimientos.filter((m) => m._pendiente);
    const idsPend = new Set(pendientes.map((m) => m.id));
    caja.movimientos = [...pendientes, ...remotos.filter((r) => !idsPend.has(r.id))];
  } else {
    caja.movimientos = caja.movimientos.filter((m) => m._pendiente || m.turno_id === caja.turno?.id);
  }
  guardarCaja();
  if (vistaActual === "caja") renderizarCaja();
}

// ==========================================
// TECLADO: Enter = venta, Shift = egreso, flechas para elegir
// ==========================================
function hayModalAbierto() {
  return [...document.querySelectorAll(".modal")].some((m) => !m.classList.contains("oculto"));
}

document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || !permisos.activo || !permisos.caja) return;
  const pantallaIngreso = ["pantalla-login", "pantalla-pin", "pantalla-pendiente"].some(
    (id) => !document.getElementById(id).classList.contains("oculto")
  );
  if (pantallaIngreso) return;

  // Calculadora
  if (!document.getElementById("modal-calc").classList.contains("oculto")) {
    if (/^[\d.%+\-]$/.test(e.key)) { e.preventDefault(); teclaCalc(e.key); }
    else if (e.key === "*") { e.preventDefault(); teclaCalc("×"); }
    else if (e.key === "/") { e.preventDefault(); teclaCalc("÷"); }
    else if (e.key === "Backspace") { e.preventDefault(); teclaCalc("DEL"); }
    else if (e.key === "Enter") { e.preventDefault(); usarCalculadora(); }
    else if (e.key === "Escape") { e.preventDefault(); document.getElementById("modal-calc").classList.add("oculto"); }
    return;
  }

  // Venta
  if (!modalVenta.classList.contains("oculto")) {
    if (e.key === "Escape") { e.preventDefault(); modalVenta.classList.add("oculto"); return; }
    if (pasoVenta === 2 && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const ids = mediosDeVenta().map((m) => m.id);
      const i = ventaMedio ? ids.indexOf(ventaMedio) : (e.key === "ArrowRight" || e.key === "ArrowDown" ? -1 : 0);
      const sig = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % ids.length : (i - 1 + ids.length) % ids.length;
      seleccionarMedioVenta(ids[sig]);
      return;
    }
    // Número = elegir ese medio de pago y seguir (1 Efectivo, 2 Débito…)
    if (pasoVenta === 2 && /^[1-9]$/.test(e.key) && !e.ctrlKey && !e.altKey) {
      const m = mediosDeVenta()[Number(e.key) - 1];
      if (m) {
        e.preventDefault();
        seleccionarMedioVenta(m.id);
        if (m.id === "efectivo") irPasoVenta(3);
        else if (m.id === "fiado") irPasoVenta(4);
        return;
      }
    }
    if (e.key === "Enter") {
      const en = document.activeElement?.id;
      if (en === "venta-fiado-cliente") { e.preventDefault(); irPasoVenta(2); return; }
      if (en === "venta-detalle" || en === "venta-categoria" || en === "venta-cliente" || pasoVenta === 3) { e.preventDefault(); guardarVenta(); return; }
      e.preventDefault();
      if (pasoVenta === 1) {
        if (!(montoVenta() > 0) && !ventaFiado) { avisar("Poné el monto primero."); sacudir("venta-monto"); return; }
        irPasoVenta(2);
      } else if (pasoVenta === 2) {
        if (!ventaMedio) pedirMedio();   // Enter solo no elige: hay que decir cómo paga
        else if (ventaMedio === "efectivo") irPasoVenta(3);
        else if (ventaMedio === "fiado") irPasoVenta(4);
        else guardarVenta();
      }
    }
    return;
  }

  // Egreso
  if (!modalEgreso.classList.contains("oculto")) {
    if (e.key === "Escape") { e.preventDefault(); modalEgreso.classList.add("oculto"); return; }
    if (pasoEgreso === 2 && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      seleccionarOrigen(egresoOrigen === "caja" ? "mise" : "caja");
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (pasoEgreso === 1) { document.activeElement?.blur(); pasoEgreso = 2; }
      else if (pasoEgreso === 2) document.getElementById("egreso-categoria").focus();
      else if (pasoEgreso === 3) document.getElementById("egreso-detalle").focus();
      else guardarEgreso();
    }
    return;
  }

  if (!modalCierre.classList.contains("oculto") && e.key === "Escape") {
    modalCierre.classList.add("oculto");
    return;
  }

  // Pantalla de caja sin ventanas abiertas: Enter = venta, Shift = egreso
  if (vistaActual !== "caja" || hayModalAbierto()) return;
  const el = document.activeElement;
  if (el && ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName)) return;
  if (e.key === "Enter") { e.preventDefault(); if (!(typeof irAlCobroRapido === "function" && irAlCobroRapido())) abrirVenta(); }
  else if (e.key === "Shift") { e.preventDefault(); abrirEgreso(); }
});

document.getElementById("btn-venta").addEventListener("click", (e) => { e.currentTarget.blur(); abrirVenta(); });
document.getElementById("btn-egreso").addEventListener("click", (e) => { e.currentTarget.blur(); abrirEgreso(); });
document.querySelectorAll("[data-cerrar]").forEach((b) =>
  b.addEventListener("click", () => document.getElementById(b.dataset.cerrar).classList.add("oculto"))
);
