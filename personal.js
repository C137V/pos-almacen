// ==========================================
// PERSONAL (solo el dueño): empleados, horas y sueldos
// - Cada empleado tiene su valor por hora y su horario de siempre.
// - "Anotar día": de qué hora a qué hora, cuántas horas, cuánto se le pagó.
//   Si se le pagó de más (ej: sábado con extra), se ve a cuánto le quedó la hora.
// - Se paga en el momento (sale de la caja o de un sobre) o queda pendiente.
// - Aguinaldo: lo ganado en el semestre ÷ 12 (aproximado).
// Necesita el script 22_personal.sql.
// ==========================================
const CLAVE_PERSONAL = "pos_personal";
let personal = (() => {
  try { return JSON.parse(localStorage.getItem(CLAVE_PERSONAL)) || { empleados: [], jornadas: [] }; } catch { return { empleados: [], jornadas: [] }; }
})();
let personalDisponible = true;
let empleadoAbierto = null;

function guardarPersonalLocal() {
  localStorage.setItem(CLAVE_PERSONAL, JSON.stringify(personal));
}

const hoyPersonal = () => isoDia(new Date());
const horasEntre = (desde, hasta) => {
  if (!desde || !hasta) return 0;
  const [h1, m1] = desde.split(":").map(Number), [h2, m2] = hasta.split(":").map(Number);
  let min = h2 * 60 + m2 - (h1 * 60 + m1);
  if (min < 0) min += 24 * 60; // pasó la medianoche
  return Math.round((min / 60) * 100) / 100;
};
const textoHoras = (h) => `${Number(h).toLocaleString("es-UY", { maximumFractionDigits: 2 })} h`;

// ---------- Nube ----------
async function sincronizarPersonal() {
  if (!permisos.dueno) return;
  const pend = personal.jornadas.filter((j) => j._pendiente);
  if (pend.length) {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/jornadas?on_conflict=id`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify(pend.map(({ _pendiente, ...j }) => j))
    });
    if (resp.status === 404) { personalDisponible = false; return; }
    if (resp.ok) { pend.forEach((j) => delete j._pendiente); guardarPersonalLocal(); }
  }
  const re = await fetch(`${SUPABASE_URL}/rest/v1/empleados?select=*&order=nombre.asc`, { headers: headersSupabase() });
  if (re.status === 404) { personalDisponible = false; return; }
  if (!re.ok) return;
  personalDisponible = true;
  const empleados = await re.json();
  const desde = new Date(); desde.setMonth(desde.getMonth() - 13);
  const rj = await fetch(`${SUPABASE_URL}/rest/v1/jornadas?select=*&fecha=gte.${isoDia(desde)}&order=fecha.desc&limit=5000`, { headers: headersSupabase() });
  if (!rj.ok) return;
  const remotas = await rj.json();
  const pendientes = personal.jornadas.filter((j) => j._pendiente);
  const ids = new Set(pendientes.map((j) => j.id));
  personal = { empleados, jornadas: [...pendientes, ...remotas.filter((j) => !ids.has(j.id))] };
  guardarPersonalLocal();
  if (vistaActual === "personal") renderizarPersonal();
}

function guardarJornada(j) {
  const i = personal.jornadas.findIndex((x) => x.id === j.id);
  j._pendiente = true;
  if (i >= 0) personal.jornadas[i] = j; else personal.jornadas.unshift(j);
  guardarPersonalLocal();
  if (navigator.onLine) sincronizarPersonal().catch(() => {});
}

// ---------- Cálculos ----------
function jornadasDe(id) {
  return personal.jornadas.filter((j) => j.empleado_id === id).sort((a, b) => b.fecha.localeCompare(a.fecha));
}
function pendienteDe(id) {
  return redondear(jornadasDe(id).filter((j) => !j.pagado).reduce((s, j) => s + Number(j.monto), 0));
}
// Uruguay: aguinaldo = lo ganado de dic a may (se paga en junio) o de jun a nov (se paga en diciembre), dividido 12
function semestreAguinaldo(fecha = new Date()) {
  const y = fecha.getFullYear(), m = fecha.getMonth();
  if (m === 11) return { desde: `${y}-12-01`, hasta: `${y + 1}-05-31`, paga: `junio ${y + 1}` };
  if (m <= 4) return { desde: `${y - 1}-12-01`, hasta: `${y}-05-31`, paga: `junio ${y}` };
  return { desde: `${y}-06-01`, hasta: `${y}-11-30`, paga: `diciembre ${y}` };
}
function aguinaldoDe(id) {
  const s = semestreAguinaldo();
  const ganado = jornadasDe(id).filter((j) => j.fecha >= s.desde && j.fecha <= s.hasta).reduce((a, j) => a + Number(j.monto), 0);
  return { ...s, ganado, aguinaldo: redondear(ganado / 12) };
}
function resumenMes(id, ref = new Date()) {
  const pref = isoDia(ref).slice(0, 7);
  const js = jornadasDe(id).filter((j) => j.fecha.startsWith(pref));
  const horas = js.reduce((a, j) => a + Number(j.horas), 0);
  const monto = js.reduce((a, j) => a + Number(j.monto), 0);
  return { dias: js.length, horas, monto, porHora: horas ? monto / horas : 0 };
}

// ---------- Pantalla ----------
function renderizarPersonal() {
  const cont = document.getElementById("personal-contenido");
  if (!cont) return;
  if (!personalDisponible) {
    cont.innerHTML = `<p class="ayuda-panel">Para usar esta parte, corré el script <strong>22_personal.sql</strong> en Supabase.</p>`;
    return;
  }
  const activos = personal.empleados.filter((e) => e.activo !== false);
  cont.innerHTML = `
    <div class="personal-cabecera">
      <p class="ayuda-panel">Anotá las horas de cada día. Los valores de siempre vienen puestos y los cambiás cuando haga falta (un extra, un sábado).</p>
      <button type="button" class="btn-secundario" id="btn-nuevo-empleado">+ Agregar persona</button>
    </div>
    ${activos.length ? `<div class="grilla-personal">${activos.map((e) => {
      const mes = resumenMes(e.id), pend = pendienteDe(e.id), ag = aguinaldoDe(e.id);
      return `<div class="tarjeta-empleado">
        <div class="empleado-cabecera">
          <div class="avatar-empleado">${esc((e.nombre || "?").charAt(0).toUpperCase())}</div>
          <div><strong>${esc(e.nombre)}</strong><div class="item-sub">${fmt(e.valor_hora)} la hora · ${esc(e.hora_desde)} a ${esc(e.hora_hasta)}</div></div>
        </div>
        <div class="empleado-numeros">
          <div><span>Este mes</span><strong>${fmt(Math.round(mes.monto))}</strong><small>${mes.dias} días · ${textoHoras(mes.horas)}</small></div>
          <div><span>Le debés</span><strong class="${pend > 0 ? "ambar" : ""}">${fmt(pend)}</strong><small>${pend > 0 ? "sin pagar" : "al día"}</small></div>
          <div><span>Aguinaldo</span><strong>${fmt(ag.aguinaldo)}</strong><small>aprox., se paga en ${ag.paga}</small></div>
        </div>
        <div class="empleado-acciones">
          <button type="button" class="btn-primario" data-anotar="${e.id}">+ Anotar día</button>
          ${pend > 0 ? `<button type="button" class="btn-secundario" data-pagar="${e.id}">Pagar ${fmt(pend)}</button>` : ""}
          <button type="button" class="btn-mini" data-ver="${e.id}">${empleadoAbierto === e.id ? "Ocultar" : "Ver días"}</button>
          <button type="button" class="btn-mini" data-editar-emp="${e.id}">✎</button>
        </div>
        ${empleadoAbierto === e.id ? htmlHistorial(e) : ""}
      </div>`;
    }).join("")}</div>` : `<p class="vacio">Todavía no cargaste a nadie. Tocá "+ Agregar persona".</p>`}`;
  cont.querySelector("#btn-nuevo-empleado").addEventListener("click", () => editarEmpleado(null));
  cont.querySelectorAll("[data-anotar]").forEach((b) => b.addEventListener("click", () => anotarDia(b.dataset.anotar)));
  cont.querySelectorAll("[data-pagar]").forEach((b) => b.addEventListener("click", () => pagarPendiente(b.dataset.pagar)));
  cont.querySelectorAll("[data-ver]").forEach((b) => b.addEventListener("click", () => { empleadoAbierto = empleadoAbierto === b.dataset.ver ? null : b.dataset.ver; renderizarPersonal(); }));
  cont.querySelectorAll("[data-editar-emp]").forEach((b) => b.addEventListener("click", () => editarEmpleado(b.dataset.editarEmp)));
  cont.querySelectorAll("[data-editar-dia]").forEach((b) => b.addEventListener("click", () => {
    const j = personal.jornadas.find((x) => x.id === b.dataset.editarDia);
    if (j) anotarDia(j.empleado_id, j);
  }));
}

function htmlHistorial(e) {
  const js = jornadasDe(e.id).slice(0, 40);
  if (!js.length) return `<p class="ayuda-panel">Todavía no hay días anotados.</p>`;
  return `<table class="tabla-panel tabla-dias">
    <tr><th>Día</th><th>Horario</th><th>Horas</th><th>Pagado</th><th>La hora</th><th></th></tr>
    ${js.map((j) => {
      const d = new Date(j.fecha + "T12:00:00");
      const porHora = Number(j.horas) ? Number(j.monto) / Number(j.horas) : 0;
      const extra = porHora > Number(e.valor_hora) + 0.5;
      return `<tr>
        <td>${DIAS[d.getDay()].slice(0, 3)} ${d.getDate()}/${d.getMonth() + 1}${j.nota ? `<br><small>${esc(j.nota)}</small>` : ""}</td>
        <td>${j.desde ? `${esc(j.desde)}–${esc(j.hasta)}` : "—"}</td>
        <td>${textoHoras(j.horas)}</td>
        <td>${fmt(j.monto)}${j.pagado ? "" : ' <span class="tag-pendiente">debe</span>'}</td>
        <td class="${extra ? "verde" : ""}">${fmt(Math.round(porHora))}${extra ? " ★" : ""}</td>
        <td><button type="button" class="btn-mini" data-editar-dia="${j.id}" aria-label="Editar">✎</button>${j._pendiente ? " ⏳" : ""}</td>
      </tr>`;
    }).join("")}
  </table>`;
}

// ---------- Origen del pago (caja, MISE o un sobre) ----------
function opcionesOrigen(pendienteOpcion = true) {
  const ops = [];
  if (caja.turno) ops.push(["caja", "💵 De la caja"]);
  ops.push(["mise", "🗃️ Del MISE"]);
  if (typeof sobresDisponibles === "function" && sobresDisponibles()) sobresActivos().forEach((s) => ops.push([`sobre:${s.id}`, `💼 Del sobre ${s.nombre}`]));
  if (pendienteOpcion) ops.push(["pendiente", "⏳ Todavía no se le pagó"]);
  return ops;
}

// Registra la salida de la plata donde corresponde y devuelve el id del movimiento de caja (si hubo)
function registrarPagoSueldo(origen, monto, nombre, detalle) {
  if (origen === "pendiente") return null;
  if (origen.startsWith("sobre:")) {
    nuevoMovSobre({ sobre_id: origen.slice(6), tipo: "sale", monto, detalle: `Sueldo ${nombre}: ${detalle}` });
    return null;
  }
  if (!caja.turno) { avisar("No hay turno abierto: se anotó, pero el pago no salió de la caja."); return null; }
  const m = registrarMovimiento({ tipo: "egreso", categoria: "Sueldos", medio: origen, monto, neto: monto, detalle: `Sueldo ${nombre}: ${detalle}` });
  return m?.id || null;
}

// ---------- Anotar un día (con desglose, como el costo de un producto) ----------
function anotarDia(empleadoId, existente = null) {
  const e = personal.empleados.find((x) => x.id === empleadoId);
  if (!e) return;
  const j = existente || { id: nuevoId(), empleado_id: e.id, fecha: hoyPersonal(), desde: e.hora_desde, hasta: e.hora_hasta, nota: "", pagado: false };
  const horasIni = existente ? Number(j.horas) : horasEntre(j.desde, j.hasta);
  const montoIni = existente ? Number(j.monto) : redondear(horasIni * Number(e.valor_hora));
  const origenes = opcionesOrigen();
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-dia";
  modal.innerHTML = `<div class="modal-contenido modal-chico">
    <div class="modal-header"><h2>${existente ? "Editar día" : "Anotar día"} · ${esc(e.nombre)}</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div class="campo"><label for="dia-fecha">Día</label><input type="date" id="dia-fecha" value="${j.fecha}"></div>
    <div class="fila-triple">
      <div class="campo"><label for="dia-desde">Desde</label><input type="time" id="dia-desde" value="${esc(j.desde || "")}"></div>
      <div class="campo"><label for="dia-hasta">Hasta</label><input type="time" id="dia-hasta" value="${esc(j.hasta || "")}"></div>
      <div class="campo"><label for="dia-horas">Horas</label><input type="number" id="dia-horas" min="0" step="0.25" inputmode="decimal" value="${horasIni}"></div>
    </div>
    <div class="campo"><label for="dia-monto">Le pagás ($)</label><input type="number" id="dia-monto" min="0" step="1" inputmode="decimal" value="${montoIni}"></div>
    <p id="dia-desglose" class="dato-calculado"></p>
    <div class="campo"><label for="dia-nota">Nota (opcional)</label><input type="text" id="dia-nota" value="${esc(j.nota || "")}" placeholder="Ej: sábado, con extra"></div>
    ${existente && j.pagado ? `<p class="ayuda-panel">✅ Ya pagado${j.pagado_desde ? ` (${esc(j.pagado_desde)})` : ""}. Si cambiás el monto, la caja no se corrige sola.</p>`
      : `<div class="campo"><label for="dia-origen">¿Cómo se pagó?</label><select id="dia-origen">${origenes.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div>`}
    <div class="dialogo-botones">
      ${existente ? `<button type="button" class="btn-secundario" id="dia-borrar">Borrar</button>` : `<button type="button" class="btn-secundario" data-cerrar>Cancelar</button>`}
      <button type="button" class="btn-primario" id="dia-guardar">Guardar</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  const $ = (id) => modal.querySelector(id);
  let montoTocado = !!existente;
  const desglose = () => {
    const horas = parseFloat($("#dia-horas").value) || 0, monto = parseFloat($("#dia-monto").value) || 0;
    const normal = redondear(horas * Number(e.valor_hora));
    const porHora = horas ? monto / horas : 0;
    let t = horas ? `= ${fmt(Math.round(porHora))} la hora` : "";
    if (horas && monto > normal + 0.5) t += ` · incluye ${fmt(Math.round(monto - normal))} de extra`;
    else if (horas && monto < normal - 0.5) t += ` · ${fmt(Math.round(normal - monto))} menos que lo normal`;
    $("#dia-desglose").textContent = t;
  };
  const recalcularMonto = () => { if (!montoTocado) $("#dia-monto").value = redondear((parseFloat($("#dia-horas").value) || 0) * Number(e.valor_hora)); desglose(); };
  ["#dia-desde", "#dia-hasta"].forEach((s) => $(s).addEventListener("input", () => { $("#dia-horas").value = horasEntre($("#dia-desde").value, $("#dia-hasta").value); recalcularMonto(); }));
  $("#dia-horas").addEventListener("input", recalcularMonto);
  $("#dia-monto").addEventListener("input", () => { montoTocado = true; desglose(); });
  desglose();
  const cerrar = () => modal.remove();
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", cerrar));
  $("#dia-borrar")?.addEventListener("click", async () => {
    const ok = await dialogo({ icono: "🗑️", titulo: "¿Borrar este día?", texto: j.pagado ? "Ya estaba pagado: el pago en la caja no se borra." : "", textoSi: "Borrar", peligro: true });
    if (!ok) return;
    personal.jornadas = personal.jornadas.filter((x) => x.id !== j.id);
    guardarPersonalLocal();
    if (navigator.onLine) fetch(`${SUPABASE_URL}/rest/v1/jornadas?id=eq.${j.id}`, { method: "DELETE", headers: headersSupabase() }).catch(() => {});
    cerrar(); renderizarPersonal();
  });
  $("#dia-guardar").addEventListener("click", () => {
    const horas = redondear(parseFloat($("#dia-horas").value) || 0), monto = redondear(parseFloat($("#dia-monto").value) || 0);
    if (!(horas > 0)) { sacudir($("#dia-horas")); return; }
    if (!(monto >= 0)) { sacudir($("#dia-monto")); return; }
    const nueva = { ...j, fecha: $("#dia-fecha").value || hoyPersonal(), desde: $("#dia-desde").value, hasta: $("#dia-hasta").value, horas, monto, nota: $("#dia-nota").value.trim(), usuario_nombre: nombreUsuarioActual() };
    const origenSel = $("#dia-origen")?.value;
    if (!existente && origenSel && origenSel !== "pendiente") {
      nueva.movimiento_id = registrarPagoSueldo(origenSel, monto, e.nombre, `${textoHoras(horas)} del ${nueva.fecha.split("-").reverse().slice(0, 2).join("/")}`);
      nueva.pagado = true; nueva.pagado_en = new Date().toISOString(); nueva.pagado_desde = origenSel;
    }
    guardarJornada(nueva);
    cerrar(); renderizarPersonal();
    avisar(`✅ ${e.nombre}: ${textoHoras(horas)}, ${fmt(monto)}${nueva.pagado ? " (pagado)" : " (queda pendiente)"}`);
  });
}

// ---------- Pagar todo lo pendiente ----------
async function pagarPendiente(empleadoId) {
  const e = personal.empleados.find((x) => x.id === empleadoId);
  const pendientes = jornadasDe(empleadoId).filter((j) => !j.pagado);
  const total = redondear(pendientes.reduce((s, j) => s + Number(j.monto), 0));
  const origenes = opcionesOrigen(false);
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-pagar-sueldo";
  modal.innerHTML = `<div class="modal-contenido modal-chico">
    <div class="modal-header"><h2>Pagar a ${esc(e.nombre)}</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <p>${pendientes.length} día${pendientes.length === 1 ? "" : "s"} sin pagar · ${textoHoras(pendientes.reduce((s, j) => s + Number(j.horas), 0))}</p>
    <p class="sobre-saldo">${fmt(total)}</p>
    <div class="campo"><label for="pago-origen">Sale de</label><select id="pago-origen">${origenes.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></div>
    <div class="dialogo-botones"><button type="button" class="btn-secundario" data-cerrar>Cancelar</button><button type="button" class="btn-primario" id="pago-ok">Pagar</button></div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", () => modal.remove()));
  modal.querySelector("#pago-ok").addEventListener("click", () => {
    const origen = modal.querySelector("#pago-origen").value;
    const movId = registrarPagoSueldo(origen, total, e.nombre, `${pendientes.length} día${pendientes.length === 1 ? "" : "s"}`);
    const ahora = new Date().toISOString();
    pendientes.forEach((j) => guardarJornada({ ...j, pagado: true, pagado_en: ahora, pagado_desde: origen, movimiento_id: movId }));
    modal.remove();
    renderizarPersonal();
    avisar(`✅ Pagado ${fmt(total)} a ${e.nombre}`);
  });
}

// ---------- Alta / edición de una persona ----------
function editarEmpleado(id) {
  const e = id ? personal.empleados.find((x) => x.id === id) : { nombre: "", valor_hora: 0, hora_desde: "08:00", hora_hasta: "14:00", activo: true };
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-empleado";
  modal.innerHTML = `<div class="modal-contenido modal-chico">
    <div class="modal-header"><h2>${id ? "Editar" : "Agregar persona"}</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div class="campo"><label for="emp-nombre">Nombre</label><input type="text" id="emp-nombre" value="${esc(e.nombre)}" placeholder="Ej: Mamá"></div>
    <div class="campo"><label for="emp-valor">Valor de la hora ($)</label><input type="number" id="emp-valor" min="0" step="1" inputmode="decimal" value="${Number(e.valor_hora) || ""}"></div>
    <div class="fila-doble">
      <div class="campo"><label for="emp-desde">Entra normalmente</label><input type="time" id="emp-desde" value="${esc(e.hora_desde)}"></div>
      <div class="campo"><label for="emp-hasta">Sale normalmente</label><input type="time" id="emp-hasta" value="${esc(e.hora_hasta)}"></div>
    </div>
    <p class="ayuda-panel">Son los valores que vienen puestos al anotar cada día. Se pueden cambiar en el momento.</p>
    <div class="dialogo-botones">
      ${id ? `<button type="button" class="btn-secundario" id="emp-baja">Ya no trabaja</button>` : ""}
      <button type="button" class="btn-primario" id="emp-guardar">Guardar</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", () => modal.remove()));
  const guardar = async (cambios) => {
    if (!navigator.onLine) { avisar("Para cargar personas hace falta internet."); return; }
    const fila = { ...(id ? { id } : {}), nombre: e.nombre, valor_hora: e.valor_hora, hora_desde: e.hora_desde, hora_hasta: e.hora_hasta, activo: e.activo !== false, ...cambios };
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/empleados${id ? "?on_conflict=id" : ""}`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: `${id ? "resolution=merge-duplicates," : ""}return=minimal` }),
      body: JSON.stringify(fila)
    });
    if (!resp.ok) { avisar(resp.status === 404 ? "Falta correr el script 22_personal.sql." : "No se pudo guardar."); return; }
    modal.remove();
    await sincronizarPersonal();
    renderizarPersonal();
  };
  modal.querySelector("#emp-guardar").addEventListener("click", () => {
    const nombre = modal.querySelector("#emp-nombre").value.trim();
    if (!nombre) { sacudir("emp-nombre"); return; }
    guardar({ nombre, valor_hora: redondear(parseFloat(modal.querySelector("#emp-valor").value) || 0),
      hora_desde: modal.querySelector("#emp-desde").value || "08:00", hora_hasta: modal.querySelector("#emp-hasta").value || "14:00" });
  });
  modal.querySelector("#emp-baja")?.addEventListener("click", async () => {
    const ok = await dialogo({ icono: "👋", titulo: `¿${e.nombre} ya no trabaja?`, texto: "Deja de aparecer en la lista. Sus días quedan guardados.", textoSi: "Sí", peligro: true });
    if (ok) guardar({ activo: false });
  });
}

function cargarPersonal() {
  renderizarPersonal();
  if (navigator.onLine) sincronizarPersonal().catch(() => {});
}
