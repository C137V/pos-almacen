// ==========================================
// SOBRES: Fondo, Cuentas, Préstamo...
// - Al cerrar el turno se separan los montos de siempre (no es un gasto).
// - El dueño registra lo que se paga con cada sobre (ej: cuentas de UTE, OSE)
//   y ve cuánto queda. El préstamo muestra cuánto falta y cuántas cuotas.
// Necesita el script 21_sobres.sql.
// ==========================================
const CLAVE_SOBRES = "pos_sobres";
let sobresDatos = (() => {
  try { return JSON.parse(localStorage.getItem(CLAVE_SOBRES)) || { sobres: [], movs: [] }; } catch { return { sobres: [], movs: [] }; }
})();

function guardarSobresLocal() {
  localStorage.setItem(CLAVE_SOBRES, JSON.stringify(sobresDatos));
}

function sobresDisponibles() {
  return localStorage.getItem("pos_sobres_ok") === "si";
}

function sobresActivos() {
  return sobresDatos.sobres.filter((s) => s.activo !== false).sort((a, b) => (a.orden || 0) - (b.orden || 0));
}

function saldoSobre(id) {
  const s = sobresDatos.sobres.find((x) => x.id === id);
  let saldo = Number(s?.saldo_inicial) || 0;
  for (const m of sobresDatos.movs) {
    if (m.sobre_id !== id) continue;
    if (m.tipo === "entra") saldo += Number(m.monto);
    else if (m.tipo === "sale") saldo -= Number(m.monto);
    else saldo += Number(m.monto); // ajuste (+ o −)
  }
  return redondear(saldo);
}

function pagadoDeSobre(id) {
  return redondear(sobresDatos.movs.filter((m) => m.sobre_id === id && m.tipo === "sale").reduce((s, m) => s + Number(m.monto), 0));
}

function esPrestamo(s) {
  return Number(s.meta_total) > 0;
}

// ---------- Nube ----------
async function sincronizarSobres() {
  // 1) Subir lo pendiente (de cualquier persona de este aparato, con su pase)
  const pendientes = sobresDatos.movs.filter((m) => m._pendiente);
  const porUsuario = new Map();
  pendientes.forEach((m) => porUsuario.set(m.usuario_id, [...(porUsuario.get(m.usuario_id) || []), m]));
  for (const [usuarioId, lista] of porUsuario) {
    const headers = await headersDeUsuario(usuarioId, { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" });
    if (!headers) continue;
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/sobres_movs?on_conflict=id`, {
      method: "POST", headers, body: JSON.stringify(lista.map(({ _pendiente, ...m }) => m))
    });
    if (resp.status === 404) return;
    if (resp.ok) { lista.forEach((m) => delete m._pendiente); guardarSobresLocal(); }
  }
  // 2) Bajar sobres y movimientos (solo quien tiene permiso de sobres)
  if (!permisos.sobres) return;
  const r = await fetch(`${SUPABASE_URL}/rest/v1/sobres?select=*&order=orden.asc`, { headers: headersSupabase() });
  if (r.status === 404) { localStorage.setItem("pos_sobres_ok", "no"); return; } // falta el script 21
  if (!r.ok) return; // sin permiso de caja, etc.
  const sobres = await r.json();
  const movs = await bajarTodo("sobres_movs", "fecha.asc");
  if (movs === null) return;
  localStorage.setItem("pos_sobres_ok", "si");
  const pend = sobresDatos.movs.filter((m) => m._pendiente);
  const idsPend = new Set(pend.map((m) => m.id));
  sobresDatos = { sobres, movs: [...movs.filter((m) => !idsPend.has(m.id)), ...pend] };
  guardarSobresLocal();
  if (!document.getElementById("modal-sobres")?.classList.contains("oculto")) dibujarSobres();
}

function nuevoMovSobre(datos) {
  const m = {
    id: nuevoId(), fecha: new Date().toISOString(), detalle: "", items: [], turno_id: null,
    usuario_id: sesion.user.id, usuario_nombre: nombreUsuarioActual(), _pendiente: true, ...datos
  };
  sobresDatos.movs.push(m);
  guardarSobresLocal();
  // Se sube una sola vez aunque se registren varios juntos (ej: al separar los tres sobres)
  clearTimeout(nuevoMovSobre.espera);
  nuevoMovSobre.espera = setTimeout(() => { if (navigator.onLine) sincronizarSobres().catch(() => {}); }, 400);
  return m;
}

// ---------- Al cerrar el turno: separar la plata ----------
// Devuelve el total separado (0 si no se separó nada)
function separarAlCerrar(turnoId, contado) {
  const lista = sobresActivos().filter((s) => Number(s.monto_cierre) > 0);
  if (!sobresDisponibles() || !lista.length) return Promise.resolve(0);
  return new Promise((resolve) => {
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "modal-separar";
    modal.innerHTML = `<div class="modal-contenido modal-chico">
      <div class="modal-header"><h2>💼 Separar plata</h2></div>
      <p class="ayuda-panel">Contaste ${fmt(contado)}. Lo que separes sale de la caja pero no es un gasto: va a cada sobre.</p>
      <div class="lista-separar">${lista.map((s) => `
        <label class="fila-separar">
          <input type="checkbox" data-id="${esc(s.id)}" checked>
          <span>${esc(s.nombre)}</span>
          <input type="number" inputmode="decimal" min="0" step="1" data-monto="${esc(s.id)}" value="${Number(s.monto_cierre)}">
        </label>`).join("")}
      </div>
      <div class="total-separar">Separás <strong id="separar-total"></strong> · quedan en la caja <strong id="separar-queda"></strong></div>
      <div class="dialogo-botones">
        <button type="button" class="btn-secundario" id="separar-no">Hoy no separo</button>
        <button type="button" class="btn-primario" id="separar-si">Separar</button>
      </div>
    </div>`;
    document.body.appendChild(modal);
    const leer = () => lista.map((s) => ({
      s,
      si: modal.querySelector(`[data-id="${s.id}"]`).checked,
      monto: redondear(parseFloat(modal.querySelector(`[data-monto="${s.id}"]`).value) || 0)
    })).filter((x) => x.si && x.monto > 0);
    const actualizar = () => {
      const total = leer().reduce((a, x) => a + x.monto, 0);
      modal.querySelector("#separar-total").textContent = fmt(total);
      modal.querySelector("#separar-queda").textContent = fmt(contado - total);
      modal.querySelector("#separar-queda").classList.toggle("rojo", contado - total < 0);
    };
    modal.addEventListener("input", actualizar);
    actualizar();
    const terminar = (total) => { modal.remove(); resolve(total); };
    modal.querySelector("#separar-no").addEventListener("click", () => terminar(0));
    modal.querySelector("#separar-si").addEventListener("click", () => {
      const elegidos = leer();
      const total = redondear(elegidos.reduce((a, x) => a + x.monto, 0));
      if (total > contado) { sacudir(modal.querySelector(".total-separar")); avisar("No podés separar más de lo que contaste."); return; }
      elegidos.forEach((x) => nuevoMovSobre({ sobre_id: x.s.id, tipo: "entra", monto: x.monto, detalle: "Separado al cerrar el turno", turno_id: turnoId }));
      if (elegidos.length) avisar(`💼 Separado: ${elegidos.map((x) => `${x.s.nombre} ${fmt(x.monto)}`).join(" · ")}`);
      terminar(total);
    });
    setTimeout(() => modal.querySelector("#separar-si").focus(), 50);
  });
}

// ---------- Ventana de sobres ----------
function htmlSobre(s) {
  const saldo = saldoSobre(s.id);
  let extra = "";
  if (esPrestamo(s)) {
    const pagado = pagadoDeSobre(s.id);
    const falta = Math.max(0, Number(s.meta_total) - pagado);
    const pct = Math.min(100, (pagado / Number(s.meta_total)) * 100);
    const cuotasPagas = Number(s.cuota) > 0 ? Math.floor(pagado / Number(s.cuota) + 0.001) : null;
    extra = `<div class="prestamo-avance"><div class="barra-prestamo"><i style="width:${pct}%"></i></div>
      <div class="item-sub">Pagado ${fmt(pagado)} de ${fmt(s.meta_total)} · faltan <strong>${fmt(falta)}</strong>${cuotasPagas !== null && s.cuotas_total ? ` · cuota ${Math.min(cuotasPagas, s.cuotas_total)} de ${s.cuotas_total}` : ""}</div></div>`;
  }
  const ultimos = sobresDatos.movs.filter((m) => m.sobre_id === s.id).slice(-5).reverse();
  return `<div class="tarjeta-sobre">
    <div class="sobre-cabecera">
      <div><strong>${esc(s.nombre)}</strong><div class="item-sub">Se separan ${fmt(s.monto_cierre)} en cada cierre</div></div>
      <div class="sobre-saldo ${saldo < 0 ? "rojo" : ""}">${fmt(saldo)}</div>
    </div>
    ${extra}
    ${permisos.dueno ? `<div class="sobre-acciones">
      <button type="button" class="btn-primario btn-mini" data-usar="${esc(s.id)}">${esPrestamo(s) ? "Pagar cuota" : "Registrar pago / uso"}</button>
      <button type="button" class="btn-mini" data-ajustar="${esc(s.id)}">Ajustar saldo</button>
      <button type="button" class="btn-mini" data-editar="${esc(s.id)}">✎ Editar</button>
    </div>` : ""}
    ${ultimos.length ? `<div class="sobre-historial">${ultimos.map((m) => `
      <div class="fila-sobre-mov"><span>${new Date(m.fecha).toLocaleDateString("es-UY", { day: "2-digit", month: "2-digit" })} · ${esc(m.detalle || (m.tipo === "entra" ? "Separado" : m.tipo === "sale" ? "Pago" : "Ajuste"))}${m.items?.length ? `<small> (${esc(m.items.map((i) => i.nombre).join(", "))})</small>` : ""}${m._pendiente ? " ⏳" : ""}</span>
      <strong class="${m.tipo === "sale" || Number(m.monto) < 0 ? "rojo" : "verde"}">${m.tipo === "sale" ? "−" : Number(m.monto) < 0 ? "−" : "+"}${fmt(Math.abs(m.monto))}</strong></div>`).join("")}</div>` : ""}
  </div>`;
}

function dibujarSobres() {
  const cont = document.getElementById("lista-sobres");
  if (!cont) return;
  if (!sobresDisponibles()) {
    cont.innerHTML = `<p class="ayuda-panel">Para usar los sobres, corré el script <strong>21_sobres.sql</strong> en Supabase.</p>`;
    return;
  }
  const total = sobresActivos().reduce((a, s) => a + saldoSobre(s.id), 0);
  cont.innerHTML = `<div class="total-sobres">En sobres: <strong>${fmt(total)}</strong></div>` + sobresActivos().map(htmlSobre).join("") +
    (permisos.dueno ? `<button type="button" class="btn-secundario" id="btn-nuevo-sobre">+ Nuevo sobre</button>` : "");
  cont.querySelectorAll("[data-usar]").forEach((b) => b.addEventListener("click", () => registrarUsoSobre(b.dataset.usar)));
  cont.querySelectorAll("[data-ajustar]").forEach((b) => b.addEventListener("click", () => ajustarSobre(b.dataset.ajustar)));
  cont.querySelectorAll("[data-editar]").forEach((b) => b.addEventListener("click", () => editarSobre(b.dataset.editar)));
  cont.querySelector("#btn-nuevo-sobre")?.addEventListener("click", () => editarSobre(null));
}

function abrirSobres() {
  dibujarSobres();
  document.getElementById("modal-sobres").classList.remove("oculto");
  if (navigator.onLine) sincronizarSobres().catch(() => {});
}

// Pagar cuentas con el sobre: varias cuentas, el total se calcula solo
function registrarUsoSobre(id) {
  const s = sobresDatos.sobres.find((x) => x.id === id);
  const saldo = saldoSobre(id);
  const prestamo = esPrestamo(s);
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-uso-sobre";
  modal.innerHTML = `<div class="modal-contenido modal-chico">
    <div class="modal-header"><h2>${prestamo ? "Pagar cuota" : "Pagar con el sobre"} · ${esc(s.nombre)}</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <p class="ayuda-panel">En el sobre hay ${fmt(saldo)}.</p>
    ${prestamo ? "" : `<div id="uso-lineas"></div><button type="button" class="btn-mini" id="uso-agregar">+ Agregar cuenta</button>`}
    <div class="campo"><label for="uso-total">${prestamo ? "Monto de la cuota ($)" : "Total que sacaste del sobre ($)"}</label>
      <input type="number" id="uso-total" inputmode="decimal" min="0" step="1" value="${prestamo && Number(s.cuota) > 0 ? Number(s.cuota) : ""}"></div>
    <div class="campo"><label for="uso-detalle">Nota (opcional)</label><input type="text" id="uso-detalle" placeholder="${prestamo ? "Ej: cuota de diciembre" : "Ej: depositado en Abitab"}"></div>
    <p class="total-separar">Queda en el sobre: <strong id="uso-queda"></strong></p>
    <div class="dialogo-botones"><button type="button" class="btn-secundario" data-cerrar>Cancelar</button><button type="button" class="btn-primario" id="uso-guardar">Guardar</button></div>
  </div>`;
  document.body.appendChild(modal);
  const lineas = modal.querySelector("#uso-lineas");
  const inputTotal = modal.querySelector("#uso-total");
  let totalTocado = false;
  const agregarLinea = (nombre = "", monto = "") => {
    const fila = document.createElement("div");
    fila.className = "fila-cuenta";
    fila.innerHTML = `<input type="text" placeholder="Cuenta (UTE, OSE, Antel...)" value="${esc(nombre)}" class="cuenta-nombre">
      <input type="number" inputmode="decimal" min="0" step="1" placeholder="$" value="${monto}" class="cuenta-monto">
      <button type="button" class="btn-mini" aria-label="Quitar">✕</button>`;
    fila.querySelector("button").addEventListener("click", () => { fila.remove(); actualizar(); });
    lineas.appendChild(fila);
  };
  const items = () => lineas ? [...lineas.querySelectorAll(".fila-cuenta")].map((f) => ({
    nombre: f.querySelector(".cuenta-nombre").value.trim(), monto: redondear(parseFloat(f.querySelector(".cuenta-monto").value) || 0)
  })).filter((i) => i.nombre || i.monto) : [];
  const actualizar = () => {
    const suma = items().reduce((a, i) => a + i.monto, 0);
    if (lineas && !totalTocado && suma > 0) inputTotal.value = suma;
    const total = parseFloat(inputTotal.value) || 0;
    const queda = modal.querySelector("#uso-queda");
    queda.textContent = fmt(saldo - total);
    queda.classList.toggle("rojo", saldo - total < 0);
  };
  if (lineas) { agregarLinea(); modal.querySelector("#uso-agregar").addEventListener("click", () => agregarLinea()); }
  inputTotal.addEventListener("input", () => { totalTocado = true; });
  modal.addEventListener("input", actualizar);
  actualizar();
  const cerrar = () => modal.remove();
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", cerrar));
  modal.querySelector("#uso-guardar").addEventListener("click", () => {
    const total = redondear(parseFloat(inputTotal.value) || 0);
    if (!(total > 0)) { sacudir(inputTotal); return; }
    const lista = items();
    const nota = modal.querySelector("#uso-detalle").value.trim();
    nuevoMovSobre({
      sobre_id: id, tipo: "sale", monto: total, items: lista,
      detalle: nota || (prestamo ? "Cuota del préstamo" : lista.length ? "Pago de cuentas" : "Uso del sobre")
    });
    cerrar();
    dibujarSobres();
    confirmarBoton(document.querySelector(`[data-usar="${id}"]`), "Guardado");
    avisar(`✅ ${fmt(total)} pagados con ${s.nombre}. Quedan ${fmt(saldoSobre(id))}.`);
  });
  setTimeout(() => (lineas ? lineas.querySelector("input") : inputTotal).focus(), 50);
}

async function ajustarSobre(id) {
  const s = sobresDatos.sobres.find((x) => x.id === id);
  const r = await dialogo({
    icono: "⚖️", titulo: `Ajustar ${s.nombre}`,
    texto: `Según la app hay ${fmt(saldoSobre(id))}. Contá la plata del sobre y escribí cuánto hay de verdad.`,
    textoSi: "Guardar", campo: { etiqueta: "Hay en el sobre ($)", decimal: true }
  });
  if (r === null || r === false || r === "") return;
  const real = redondear(parseFloat(String(r).replace(",", ".")));
  if (!(real >= 0)) return;
  const dif = redondear(real - saldoSobre(id));
  if (!dif) { avisar("Coincide, no hace falta ajustar."); return; }
  nuevoMovSobre({ sobre_id: id, tipo: "ajuste", monto: dif, detalle: "Ajuste (contado a mano)" });
  dibujarSobres();
}

async function editarSobre(id) {
  const s = id ? { ...sobresDatos.sobres.find((x) => x.id === id) } : { id: null, nombre: "", monto_cierre: 0, saldo_inicial: 0, orden: sobresDatos.sobres.length + 1, activo: true };
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-editar-sobre";
  modal.innerHTML = `<div class="modal-contenido modal-chico">
    <div class="modal-header"><h2>${id ? "Editar sobre" : "Nuevo sobre"}</h2><button type="button" class="btn-cerrar" data-cerrar>✕</button></div>
    <div class="campo"><label for="es-nombre">Nombre</label><input type="text" id="es-nombre" value="${esc(s.nombre)}" placeholder="Ej: Aguinaldo"></div>
    <div class="campo"><label for="es-cierre">Se separa en cada cierre ($)</label><input type="number" id="es-cierre" min="0" step="1" value="${Number(s.monto_cierre) || 0}"></div>
    ${id ? "" : `<div class="campo"><label for="es-inicial">Lo que ya tiene hoy ($)</label><input type="number" id="es-inicial" min="0" step="1" value="0"></div>`}
    <label class="casilla-rapido"><input type="checkbox" id="es-prestamo" ${esPrestamo(s) ? "checked" : ""}><span>Es un préstamo o deuda <small>(para ver cuánto falta)</small></span></label>
    <div id="es-datos-prestamo" class="${esPrestamo(s) ? "" : "oculto"}">
      <div class="fila-triple">
        <div class="campo"><label for="es-meta">Total a pagar ($)</label><input type="number" id="es-meta" min="0" step="1" value="${Number(s.meta_total) || ""}"></div>
        <div class="campo"><label for="es-cuota">Cuota ($)</label><input type="number" id="es-cuota" min="0" step="1" value="${Number(s.cuota) || ""}"></div>
        <div class="campo"><label for="es-cuotas">Cuotas</label><input type="number" id="es-cuotas" min="0" step="1" value="${Number(s.cuotas_total) || ""}"></div>
      </div>
    </div>
    <div class="dialogo-botones">
      ${id ? `<button type="button" class="btn-secundario" id="es-desactivar">Dejar de usar</button>` : ""}
      <button type="button" class="btn-primario" id="es-guardar">Guardar</button>
    </div>
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector("#es-prestamo").addEventListener("change", (e) => modal.querySelector("#es-datos-prestamo").classList.toggle("oculto", !e.target.checked));
  modal.querySelectorAll("[data-cerrar]").forEach((b) => b.addEventListener("click", () => modal.remove()));
  const guardar = async (cambios) => {
    if (!navigator.onLine) { avisar("Para cambiar los sobres hace falta internet."); return; }
    const fila = { ...s, ...cambios };
    if (!fila.id) fila.id = sinTildes(fila.nombre).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Date.now().toString(36);
    delete fila.creado_en;
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/sobres?on_conflict=id`, {
      method: "POST",
      headers: headersSupabase({ "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify(fila)
    });
    if (!resp.ok) { avisar("No se pudo guardar el sobre."); return; }
    modal.remove();
    await sincronizarSobres();
    dibujarSobres();
  };
  modal.querySelector("#es-guardar").addEventListener("click", () => {
    const nombre = modal.querySelector("#es-nombre").value.trim();
    if (!nombre) { sacudir("es-nombre"); return; }
    const prestamo = modal.querySelector("#es-prestamo").checked;
    guardar({
      nombre,
      monto_cierre: redondear(parseFloat(modal.querySelector("#es-cierre").value) || 0),
      ...(id ? {} : { saldo_inicial: redondear(parseFloat(modal.querySelector("#es-inicial").value) || 0) }),
      meta_total: prestamo ? redondear(parseFloat(modal.querySelector("#es-meta").value) || 0) || null : null,
      cuota: prestamo ? redondear(parseFloat(modal.querySelector("#es-cuota").value) || 0) || null : null,
      cuotas_total: prestamo ? parseInt(modal.querySelector("#es-cuotas").value, 10) || null : null
    });
  });
  modal.querySelector("#es-desactivar")?.addEventListener("click", async () => {
    const ok = await dialogo({ icono: "📦", titulo: `¿Dejar de usar ${s.nombre}?`, texto: "No se va a separar más al cerrar. El historial se guarda.", textoSi: "Dejar de usar", peligro: true });
    if (ok) guardar({ activo: false });
  });
}

document.getElementById("btn-sobres")?.addEventListener("click", abrirSobres);
document.getElementById("btn-cerrar-sobres")?.addEventListener("click", () => document.getElementById("modal-sobres").classList.add("oculto"));
