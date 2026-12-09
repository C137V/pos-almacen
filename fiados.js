// ==========================================
// FIADOS Y NOTAS DEL MOSTRADOR
// Se guardan primero en el dispositivo (funcionan sin internet) y se suben después.
// (Usa funciones y datos de app.js y caja.js)
// ==========================================
const CLAVE_FIADOS = "pos_fiados";

let fiadosDatos = Object.assign(
  { clientes: [], movs: [], notas: [], notasBorradas: [] },
  leerJSONGuardado(CLAVE_FIADOS) || {}
);

function guardarFiadosLocal() {
  localStorage.setItem(CLAVE_FIADOS, JSON.stringify(fiadosDatos));
}

function limpiarFiados() {
  fiadosDatos = { clientes: [], movs: [], notas: [], notasBorradas: [] };
  localStorage.removeItem(CLAVE_FIADOS);
}

function contarPendientesFiados() {
  return (
    fiadosDatos.clientes.filter((c) => c._pendiente).length +
    fiadosDatos.movs.filter((m) => m._pendiente).length +
    fiadosDatos.notas.filter((n) => n._pendiente).length +
    fiadosDatos.notasBorradas.length
  );
}

function fechaHora(iso) {
  return new Date(iso).toLocaleString("es-UY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// ==========================================
// CUENTAS
// ==========================================
function movsDeCliente(id) {
  return fiadosDatos.movs.filter((m) => m.cliente_id === id).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}

function saldoCliente(id) {
  // "pago" y "cancelado" bajan la deuda; "cargo" la sube
  return redondear(movsDeCliente(id).reduce((s, m) => s + (m.tipo === "cargo" ? Number(m.monto) : -Number(m.monto)), 0));
}

function clientePorNombre(nombre) {
  const n = sinTildes(nombre.trim());
  return fiadosDatos.clientes.find((c) => sinTildes(c.nombre) === n);
}

// Desde cuándo debe: el primer cargo después de la última vez que quedó en cero
function deudaDesde(id) {
  let saldo = 0, desde = null;
  for (const m of movsDeCliente(id)) {
    if (m.tipo === "cargo" && saldo <= 0.005) desde = m.fecha;
    saldo += m.tipo === "cargo" ? Number(m.monto) : -Number(m.monto);
  }
  return desde;
}

function renderizarFiados() {
  const cont = document.getElementById("lista-fiados");
  const texto = sinTildes(document.getElementById("buscar-fiado").value.trim());
  const cuentas = fiadosDatos.clientes
    .map((c) => ({ ...c, saldo: saldoCliente(c.id) }))
    .filter((c) => (texto ? sinTildes(c.nombre).includes(texto) : c.saldo > 0.005))
    .sort((a, b) => b.saldo - a.saldo);

  const pendientes = fiadosDatos.clientes.map((c) => saldoCliente(c.id)).filter((s) => s > 0.005);
  document.getElementById("resumen-fiados").textContent = pendientes.length
    ? `${pendientes.length} cuenta${pendientes.length === 1 ? "" : "s"} · ${fmt(pendientes.reduce((a, b) => a + b, 0))}`
    : "Sin cuentas pendientes";

  document.getElementById("lista-clientes").innerHTML = fiadosDatos.clientes
    .map((c) => `<option value="${esc(c.nombre)}">`)
    .join("");

  if (cuentas.length === 0) {
    cont.innerHTML = `<p class="vacio">${texto ? "No hay clientes con ese nombre." : 'No hay fiados anotados. Tocá "+ Fiado".'}</p>`;
    return;
  }
  cont.innerHTML = "";
  cuentas.forEach((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tarjeta-fiado";
    const desde = deudaDesde(c.id);
    b.innerHTML = `
      <div><strong>👤 ${esc(c.nombre)}</strong><div class="item-sub">${desde ? "desde " + esc(fechaHora(desde)) : "al día"}${c._pendiente || movsDeCliente(c.id).some((m) => m._pendiente) ? " · ⏳" : ""}</div></div>
      <div class="monto-fiado">${fmt(c.saldo)}<small>${c.saldo > 0.005 ? "Cobrar" : "Ver"}</small></div>`;
    b.addEventListener("click", () => abrirCuenta(c.id));
    cont.appendChild(b);
  });
}

document.getElementById("buscar-fiado").addEventListener("input", renderizarFiados);

// Anota un fiado (crea la cuenta si no existe). Lo usan "+ Fiado" y la venta con medio "Fiado".
function anotarFiado(nombreCliente, monto, detalle, items = []) {
  let cliente = clientePorNombre(nombreCliente);
  if (!cliente) {
    cliente = { id: nuevoId(), nombre: nombreCliente.trim(), telefono: "", creado_en: new Date().toISOString(), _pendiente: true };
    fiadosDatos.clientes.push(cliente);
  }
  fiadosDatos.movs.push({
    id: nuevoId(),
    cliente_id: cliente.id,
    tipo: "cargo",
    monto: redondear(monto),
    detalle: detalle || "",
    fecha: new Date().toISOString(),
    movimiento_id: null,
    usuario_id: sesion.user.id,
    usuario_nombre: nombreUsuarioActual(),
    ...(items.length ? { items } : {}), // productos que se llevó (la base baja el stock)
    _pendiente: true
  });
  guardarFiadosLocal();
  renderizarFiados();
  avisar(`📒 Anotado a ${cliente.nombre}: ${fmt(monto)} (debe ${fmt(saldoCliente(cliente.id))})`);
  if (navigator.onLine) sincronizarTodo();
  return cliente;
}

// ---------- Anotar fiado ----------
const modalFiado = document.getElementById("modal-fiado");

function abrirNuevoFiado(nombre = "") {
  document.getElementById("fiado-cliente").value = nombre;
  document.getElementById("fiado-monto").value = "";
  document.getElementById("fiado-detalle").value = "";
  document.getElementById("titulo-fiado").textContent = nombre ? `➕ Sumar a ${nombre}` : "📒 Anotar fiado";
  modalFiado.classList.remove("oculto");
  document.getElementById(nombre ? "fiado-monto" : "fiado-cliente").focus();
}

function guardarFiadoDesdeModal() {
  const nombre = document.getElementById("fiado-cliente").value.trim();
  const monto = redondear(parseFloat(document.getElementById("fiado-monto").value) || 0);
  if (!nombre) { avisar("Escribí el nombre del cliente."); document.getElementById("fiado-cliente").focus(); return; }
  if (!(monto > 0)) { avisar("Poné un monto."); document.getElementById("fiado-monto").focus(); return; }
  anotarFiado(nombre, monto, document.getElementById("fiado-detalle").value.trim());
  modalFiado.classList.add("oculto");
}

document.getElementById("btn-nuevo-fiado").addEventListener("click", () => abrirNuevoFiado());
document.getElementById("btn-guardar-fiado").addEventListener("click", guardarFiadoDesdeModal);
modalFiado.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { modalFiado.classList.add("oculto"); return; }
  if (e.key !== "Enter") return;
  e.preventDefault();
  const id = document.activeElement?.id;
  if (id === "fiado-cliente") document.getElementById("fiado-monto").focus();
  else if (id === "fiado-monto") document.getElementById("fiado-detalle").focus();
  else guardarFiadoDesdeModal();
});

// ---------- Cuenta: historial y cobro ----------
const modalCuenta = document.getElementById("modal-cuenta");
let cuentaId = null;
let cobroMedio = "efectivo";

function abrirCuenta(id) {
  cuentaId = id;
  const c = fiadosDatos.clientes.find((x) => x.id === id);
  const saldo = saldoCliente(id);
  document.getElementById("cuenta-nombre").textContent = "👤 " + c.nombre;
  const desde = deudaDesde(id);
  document.getElementById("cuenta-desde").textContent = desde ? `Debe desde el ${fechaHora(desde)}` : "No debe nada";
  document.getElementById("cuenta-saldo").textContent = fmt(saldo);

  const hist = movsDeCliente(id).slice().reverse();
  document.getElementById("cuenta-historial").innerHTML = hist.length
    ? hist.map((m) => `
        <div class="linea-cuenta ${m.tipo}">
          <span>${esc(fechaHora(m.fecha))} · ${esc(m.usuario_nombre)}${m.tipo === "cancelado" ? " · ✖ CANCELADA SIN COBRAR" : ""}${m.detalle ? " · " + esc(m.detalle) : ""}</span>
          <strong>${m.tipo === "cargo" ? "+" : "−"}${fmt(m.monto)}</strong>
        </div>`).join("")
    : `<p class="ayuda-panel">Sin movimientos.</p>`;

  document.getElementById("cobro-monto").value = saldo > 0 ? saldo : "";
  document.getElementById("cobro-paga-con").value = "";
  seleccionarMedioCobro("efectivo");
  document.querySelector("#modal-cuenta .bloque-cobro").classList.toggle("oculto", saldo <= 0.005);
  document.getElementById("btn-borrar-cuenta").classList.toggle("oculto", saldo <= 0.005);
  modalCuenta.classList.remove("oculto");
}

function seleccionarMedioCobro(id) {
  cobroMedio = id;
  const cont = document.getElementById("cobro-medios");
  cont.innerHTML = "";
  caja.config.medios.forEach((m) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = m.nombre.replace("Tarjeta ", "");
    b.classList.toggle("activo", m.id === cobroMedio);
    b.addEventListener("click", () => seleccionarMedioCobro(m.id));
    cont.appendChild(b);
  });
  const ef = id === "efectivo";
  document.getElementById("campo-cobro-paga").classList.toggle("oculto", !ef);
  document.querySelector("#modal-cuenta .vuelto").classList.toggle("oculto", !ef);
  calcularVueltoCobro();
}

function calcularVueltoCobro() {
  const monto = parseFloat(document.getElementById("cobro-monto").value) || 0;
  const paga = parseFloat(document.getElementById("cobro-paga-con").value) || 0;
  const el = document.getElementById("cobro-vuelto");
  if (!paga) { el.textContent = "$0 (justo)"; el.className = ""; return; }
  if (paga < monto) { el.textContent = `faltan ${fmt(monto - paga)}`; el.className = "falta"; return; }
  el.textContent = fmt(paga - monto);
  el.className = "ok";
}

document.getElementById("cobro-monto").addEventListener("input", calcularVueltoCobro);
document.getElementById("cobro-paga-con").addEventListener("input", calcularVueltoCobro);
document.getElementById("btn-sumar-cuenta").addEventListener("click", () => {
  const c = fiadosDatos.clientes.find((x) => x.id === cuentaId);
  modalCuenta.classList.add("oculto");
  abrirNuevoFiado(c.nombre);
});

// Registra un cobro de fiado: entra a la caja como "Cobro de Fiado" y baja la deuda.
// La usan la ventana de la cuenta y la venta con "Sumar un fiado".
function cobrarFiadoEnCaja({ cliente, monto, medio, pagaCon = null, vuelto = null }) {
  const { detalle, descuento, neto } = calcularDescuentos(monto, medio);
  const mov = registrarMovimiento({
    tipo: "ingreso",
    categoria: "Cobro de Fiado",
    medio,
    monto,
    descuento,
    neto,
    descuentos: detalle,
    paga_con: pagaCon,
    vuelto,
    detalle: `Fiado: ${cliente.nombre}`
  });
  fiadosDatos.movs.push({
    id: nuevoId(),
    cliente_id: cliente.id,
    tipo: "pago",
    monto,
    detalle: medioPorId(medio).nombre,
    fecha: mov.fecha,
    movimiento_id: mov.id,
    usuario_id: sesion.user.id,
    usuario_nombre: nombreUsuarioActual(),
    _pendiente: true
  });
  guardarFiadosLocal();
  renderizarFiados();
  return mov;
}

// Cobrar: entra a la caja como "Cobro de Fiado" y baja la deuda (se puede pagar una parte)
document.getElementById("btn-cobrar-fiado").addEventListener("click", () => {
  const c = fiadosDatos.clientes.find((x) => x.id === cuentaId);
  const saldo = saldoCliente(cuentaId);
  const monto = redondear(parseFloat(document.getElementById("cobro-monto").value) || 0);
  if (!caja.turno) {
    dialogo({ icono: "🔒", titulo: "Primero abrí el turno", texto: "El cobro entra a la caja: hace falta un turno abierto.", soloAceptar: true });
    return;
  }
  if (!(monto > 0)) { avisar("Poné cuánto paga."); return; }
  if (monto > saldo + 0.005) { avisar(`Debe ${fmt(saldo)}: no puede pagar más que eso.`); return; }

  let pagaCon = null, vuelto = null;
  if (cobroMedio === "efectivo") {
    const paga = parseFloat(document.getElementById("cobro-paga-con").value) || 0;
    if (paga && paga < monto) { avisar("Con lo que paga no alcanza."); return; }
    if (paga) { pagaCon = redondear(paga); vuelto = redondear(paga - monto); }
  }
  cobrarFiadoEnCaja({ cliente: c, monto, medio: cobroMedio, pagaCon, vuelto });
  modalCuenta.classList.add("oculto");
  const resta = saldoCliente(c.id);
  avisar(`✅ ${c.nombre} pagó ${fmt(monto)}${vuelto ? ` · vuelto ${fmt(vuelto)}` : ""}${resta > 0.005 ? ` · todavía debe ${fmt(resta)}` : " · cuenta saldada"}`);
  if (navigator.onLine) sincronizarTodo();
});

// Si el dueño anula un cobro de fiado en la caja, la deuda vuelve
async function deshacerPagoDeFiado(movimientoId) {
  const pago = fiadosDatos.movs.find((m) => m.movimiento_id === movimientoId);
  if (pago && !pago._pendiente) {
    try {
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/fiados?movimiento_id=eq.${encodeURIComponent(movimientoId)}`, {
        method: "DELETE",
        headers: headersSupabase()
      });
      if (!resp.ok) await lanzarErrorRespuesta(resp, "Error deshaciendo el pago");
    } catch (err) {
      avisar("No se pudo devolver la deuda a la cuenta: " + (err instanceof TypeError ? "sin conexión." : err.message));
      return;
    }
  }
  fiadosDatos.movs = fiadosDatos.movs.filter((m) => m.movimiento_id !== movimientoId);
  guardarFiadosLocal();
  renderizarFiados();
}

// Cancelar la cuenta sin cobrar: la puede hacer cualquiera, pero queda registrado
// (quién, cuándo, cuánto y por qué). No entra plata a la caja.
document.getElementById("btn-borrar-cuenta").addEventListener("click", async () => {
  const c = fiadosDatos.clientes.find((x) => x.id === cuentaId);
  const saldo = saldoCliente(c.id);
  const motivo = await dialogo({
    icono: "✖",
    titulo: `¿Cancelar la cuenta de ${c.nombre} sin cobrar?`,
    texto: `Debe ${fmt(saldo)}. La cuenta queda en cero y NO entra plata a la caja. Queda registrado quién la canceló.\n\nSi el cliente paga ahora, mejor usá "Cobrar" o "Sumar un fiado" en la venta.`,
    textoSi: "Cancelar la cuenta",
    textoNo: "Volver",
    peligro: true,
    campo: { etiqueta: "¿Por qué? (obligatorio)", valor: "" }
  });
  if (motivo === null) return;
  if (!motivo.trim()) {
    avisar("Escribí el motivo para poder cancelarla.");
    return;
  }
  fiadosDatos.movs.push({
    id: nuevoId(),
    cliente_id: c.id,
    tipo: "cancelado",
    monto: saldo,
    detalle: motivo.trim(),
    fecha: new Date().toISOString(),
    movimiento_id: null,
    usuario_id: sesion.user.id,
    usuario_nombre: nombreUsuarioActual(),
    _pendiente: true
  });
  guardarFiadosLocal();
  modalCuenta.classList.add("oculto");
  renderizarFiados();
  renderizarCaja();
  avisar(`Cuenta de ${c.nombre} cancelada (${fmt(saldo)}). Quedó registrado.`);
  if (navigator.onLine) sincronizarTodo();
});

modalCuenta.addEventListener("keydown", (e) => {
  if (e.key === "Escape") modalCuenta.classList.add("oculto");
});

// ==========================================
// NOTAS DEL MOSTRADOR
// ==========================================
const modalNota = document.getElementById("modal-nota");
let notaEditando = null;
let notaColor = "amarillo";

// "hoy 18:30", "ayer 21:05", "hace 3 días (29/11 10:12)"
function cuandoFue(iso) {
  const f = new Date(iso);
  const hora = f.toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit" });
  const hoy = new Date();
  const dias = Math.round((new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()) - new Date(f.getFullYear(), f.getMonth(), f.getDate())) / 86400000);
  if (dias <= 0) return `hoy ${hora}`;
  if (dias === 1) return `ayer ${hora}`;
  return `hace ${dias} días (${f.toLocaleDateString("es-UY", { day: "2-digit", month: "2-digit" })} ${hora})`;
}

function renderizarNotas() {
  actualizarCartel();
  const cont = document.getElementById("lista-notas");
  const notas = [...fiadosDatos.notas].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  if (notas.length === 0) {
    cont.innerHTML = `<p class="vacio">Sin notas. Tocá "+ Nota".</p>`;
    return;
  }
  cont.innerHTML = "";
  notas.forEach((n) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `tarjeta-nota ${n.color || "amarillo"}`;
    b.innerHTML = `
      <p>${n.en_cartel ? '<span class="en-cartel" title="Pasa en el cartel">📢</span> ' : ""}${esc(n.texto)}</p>
      ${n.destacado ? `<span class="destacado">${esc(n.destacado)}</span>` : ""}
      <div class="item-sub">👤 ${esc(n.usuario_nombre || "-")} · 🕒 ${esc(cuandoFue(n.fecha))}${n._pendiente ? " · ⏳" : ""}<span>Editar</span></div>`;
    b.title = `Escrita el ${fechaHora(n.fecha)}` + (n.editada_por ? ` · editada por ${n.editada_por}` : "");
    b.addEventListener("click", () => abrirNota(n));
    cont.appendChild(b);
  });
}

function elegirColorNota(color) {
  notaColor = color;
  document.querySelectorAll("#colores-nota button").forEach((b) => b.classList.toggle("activo", b.dataset.color === color));
}

function abrirNota(nota = null) {
  notaEditando = nota;
  document.getElementById("titulo-nota").textContent = nota ? `✏️ Nota de ${nota.usuario_nombre || "-"} · ${cuandoFue(nota.fecha)}` : "📌 Nueva nota";
  document.getElementById("nota-texto").value = nota?.texto || "";
  document.getElementById("nota-destacado").value = nota?.destacado || "";
  document.getElementById("nota-cartel").checked = !!nota?.en_cartel;
  elegirColorNota(nota?.color || "amarillo");
  document.getElementById("btn-borrar-nota").classList.toggle("oculto", !nota);
  modalNota.classList.remove("oculto");
  setTimeout(() => document.getElementById("nota-texto").focus(), 30);
}

document.querySelectorAll("#colores-nota button").forEach((b) => b.addEventListener("click", () => elegirColorNota(b.dataset.color)));
document.getElementById("btn-nueva-nota").addEventListener("click", () => abrirNota());

document.getElementById("btn-guardar-nota").addEventListener("click", () => {
  const texto = document.getElementById("nota-texto").value.trim();
  if (!texto) { avisar("Escribí el texto de la nota."); return; }
  const datos = {
    texto,
    destacado: document.getElementById("nota-destacado").value.trim(),
    color: notaColor,
    en_cartel: document.getElementById("nota-cartel").checked,
    _pendiente: true
  };
  if (notaEditando) {
    // Al editarla se mantiene quién y cuándo la escribió
    Object.assign(fiadosDatos.notas.find((n) => n.id === notaEditando.id) || notaEditando, datos);
  } else {
    fiadosDatos.notas.push({
      id: nuevoId(),
      ...datos,
      usuario_id: sesion.user.id,
      usuario_nombre: nombreUsuarioActual(),
      fecha: new Date().toISOString()
    });
  }
  guardarFiadosLocal();
  modalNota.classList.add("oculto");
  renderizarNotas();
  avisar("📌 Nota guardada.");
  if (navigator.onLine) sincronizarTodo();
});

document.getElementById("btn-borrar-nota").addEventListener("click", () => {
  if (!notaEditando) return;
  fiadosDatos.notas = fiadosDatos.notas.filter((n) => n.id !== notaEditando.id);
  if (!notaEditando._nueva) fiadosDatos.notasBorradas.push(notaEditando.id);
  guardarFiadosLocal();
  modalNota.classList.add("oculto");
  renderizarNotas();
  avisar("🗑️ Nota borrada.");
  if (navigator.onLine) sincronizarTodo();
});

modalNota.addEventListener("keydown", (e) => {
  if (e.key === "Escape") modalNota.classList.add("oculto");
});

// ==========================================
// SINCRONIZACIÓN
// ==========================================
const sinMarca = ({ _pendiente, ...resto }) => resto;

async function bajarTodo(tabla, orden) {
  let todos = [];
  for (let desde = 0; ; desde += 1000) {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?select=*&order=${orden}&limit=1000&offset=${desde}`, {
      headers: headersSupabase()
    });
    if (resp.status === 404) return null; // falta el script 8
    if (!resp.ok) await lanzarErrorRespuesta(resp, `Error leyendo ${tabla}`);
    const pagina = await resp.json();
    todos = todos.concat(pagina);
    if (pagina.length < 1000) return todos;
  }
}

async function subir(tabla, filas, resolucion = "merge-duplicates") {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?on_conflict=id`, {
    method: "POST",
    headers: headersSupabase({ "Content-Type": "application/json", Prefer: `resolution=${resolucion},return=minimal` }),
    body: JSON.stringify(filas)
  });
  return resp;
}

async function sincronizarFiados() {
  // 1) Clientes nuevos (uno por uno, por si el nombre ya existe en la nube)
  for (const c of fiadosDatos.clientes.filter((x) => x._pendiente)) {
    const resp = await subir("clientes", [sinMarca(c)]);
    if (resp.status === 404) return;
    if (resp.status === 409) {
      // Otro dispositivo ya creó un cliente con ese nombre: se usa ese
      const r = await fetch(`${SUPABASE_URL}/rest/v1/clientes?nombre=ilike.${encodeURIComponent(c.nombre)}&select=*`, { headers: headersSupabase() });
      const [existente] = r.ok ? await r.json() : [];
      if (existente) {
        fiadosDatos.movs.forEach((m) => { if (m.cliente_id === c.id) m.cliente_id = existente.id; });
        fiadosDatos.clientes = fiadosDatos.clientes.filter((x) => x.id !== c.id);
      }
      continue;
    }
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando cliente");
    delete c._pendiente;
  }
  guardarFiadosLocal();

  // 2) Cargos y pagos (los de quien está usando la app; los pagos, cuando su cobro ya está en la caja)
  const movsCaja = new Map(caja.movimientos.map((m) => [m.id, m]));
  //    (también los de otras personas de este aparato, con su propio pase)
  const movs = fiadosDatos.movs.filter((m) => {
    if (!m._pendiente) return false;
    if (fiadosDatos.clientes.find((c) => c.id === m.cliente_id)?._pendiente) return false;
    const cobro = m.movimiento_id && movsCaja.get(m.movimiento_id);
    return !(cobro && cobro._pendiente);
  });
  const fiadosPorUsuario = new Map();
  movs.forEach((m) => fiadosPorUsuario.set(m.usuario_id, [...(fiadosPorUsuario.get(m.usuario_id) || []), m]));
  for (const [usuarioId, lista] of fiadosPorUsuario) {
    const headers = await headersDeUsuario(usuarioId, { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" });
    if (!headers) continue;
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/fiados?on_conflict=id`, { method: "POST", headers, body: JSON.stringify(lista.map(sinMarca)) });
    if (!resp.ok) {
      if (usuarioId === sesion.user.id) await lanzarErrorRespuesta(resp, "Error guardando fiados");
      continue;
    }
    lista.forEach((m) => delete m._pendiente);
    guardarFiadosLocal();
  }

  // 3) Notas: cambios y borradas
  const notas = fiadosDatos.notas.filter((n) => n._pendiente);
  if (notas.length) {
    const resp = await subir("notas", notas.map(sinMarca).map((n) => {
      if (hayColumnaCartel) return n;
      const { en_cartel, ...resto } = n; // falta el script 27
      return resto;
    }));
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error guardando notas");
    notas.forEach((n) => delete n._pendiente);
  }
  for (const id of [...fiadosDatos.notasBorradas]) {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/notas?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: headersSupabase() });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error borrando nota");
    fiadosDatos.notasBorradas = fiadosDatos.notasBorradas.filter((x) => x !== id);
  }
  guardarFiadosLocal();

  // 4) Bajar todo (lo de otros dispositivos), conservando lo que todavía no se subió
  const [clientes, movsNube, notasNube] = await Promise.all([
    bajarTodo("clientes", "nombre.asc"),
    bajarTodo("fiados", "fecha.asc"),
    bajarTodo("notas", "fecha.desc")
  ]);
  if (!clientes || !movsNube || !notasNube) return;
  if (notasNube.length && "en_cartel" in notasNube[0]) marcarColumnaCartel();
  const mezclar = (local, nube) => {
    const pend = local.filter((x) => x._pendiente);
    const ids = new Set(pend.map((x) => x.id));
    return [...pend, ...nube.filter((x) => !ids.has(x.id))];
  };
  const borradas = new Set(fiadosDatos.notasBorradas);
  const antes = JSON.stringify([fiadosDatos.clientes, fiadosDatos.movs, fiadosDatos.notas]);
  fiadosDatos.clientes = mezclar(fiadosDatos.clientes, clientes);
  fiadosDatos.movs = mezclar(fiadosDatos.movs, movsNube.map((m) => ({ ...m, monto: Number(m.monto) })));
  fiadosDatos.notas = mezclar(fiadosDatos.notas, notasNube).filter((n) => !borradas.has(n.id));
  guardarFiadosLocal();
  actualizarCartel();
  if (antes !== JSON.stringify([fiadosDatos.clientes, fiadosDatos.movs, fiadosDatos.notas]) && vistaActual === "caja") {
    renderizarFiados();
    renderizarNotas();
  }
}


// ==========================================
// CARTEL DE NOTAS (arriba, como un cartel de luces)
// Pasan de a una las notas marcadas con 📢.
// ==========================================
let hayColumnaCartel = localStorage.getItem("pos_col_cartel") === "si";
function marcarColumnaCartel() {
  if (!hayColumnaCartel) localStorage.setItem("pos_col_cartel", "si");
  hayColumnaCartel = true;
}

let cartelTextos = [];
let cartelIndice = 0;
let cartelReloj = null;

function actualizarCartel() {
  const cartel = document.getElementById("cartel");
  if (!cartel) return;
  const textos = (fiadosDatos.notas || [])
    .filter((n) => n.en_cartel)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
    .map((n) => n.texto + (n.destacado ? `  ·  ${n.destacado}` : ""));
  if (JSON.stringify(textos) === JSON.stringify(cartelTextos)) return; // nada cambió: no cortar el que está pasando
  cartelTextos = textos;
  cartelIndice = 0;
  cartel.classList.toggle("oculto", textos.length === 0);
  if (textos.length) mostrarSiguienteCartel();
}

function mostrarSiguienteCartel() {
  const cartel = document.getElementById("cartel");
  const span = document.getElementById("cartel-texto");
  clearTimeout(cartelReloj);
  if (!cartelTextos.length) return;
  const texto = cartelTextos[cartelIndice % cartelTextos.length];
  cartelIndice++;
  span.textContent = texto;
  span.classList.remove("pasando", "quieto");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    span.classList.add("quieto"); // sin movimiento: cambia cada 6 segundos
    cartelReloj = setTimeout(mostrarSiguienteCartel, 6000);
    return;
  }
  void span.offsetWidth; // reiniciar la animación
  const desde = cartel.clientWidth, hasta = -span.scrollWidth;
  span.style.setProperty("--desde", `${desde}px`);
  span.style.setProperty("--hasta", `${hasta}px`);
  span.style.animationDuration = `${Math.max(6, (desde - hasta) / 75)}s`; // ~75 px por segundo
  span.classList.add("pasando");
}

document.getElementById("cartel-texto")?.addEventListener("animationend", () => {
  cartelReloj = setTimeout(mostrarSiguienteCartel, 400);
});
window.addEventListener("resize", () => { if (cartelTextos.length) { cartelIndice = Math.max(0, cartelIndice - 1); mostrarSiguienteCartel(); } });
