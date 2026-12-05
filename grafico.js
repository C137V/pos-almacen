// ==========================================
// GRÁFICO DE VENTAS DEL PANEL
// Semana (lunes a domingo) · Mes (todos los días) · Año (los 12 meses)
// con flechas para ir hacia atrás y adelante.
// Los totales los suma la base (script 18); si no está, se suman acá.
// ==========================================
const grafico = { modo: "semana", ancla: new Date(), datos: null, anterior: null, cargando: false, elegido: null };
const MESES_CORTOS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];
const DIAS_CORTOS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function rangoGrafico(modo, ancla) {
  const a = new Date(ancla.getFullYear(), ancla.getMonth(), ancla.getDate());
  if (modo === "semana") {
    const lunes = new Date(a); lunes.setDate(a.getDate() - ((a.getDay() + 6) % 7));
    const fin = new Date(lunes); fin.setDate(lunes.getDate() + 7);
    return { desde: lunes, hasta: fin, por: "dia" };
  }
  if (modo === "mes") return { desde: new Date(a.getFullYear(), a.getMonth(), 1), hasta: new Date(a.getFullYear(), a.getMonth() + 1, 1), por: "dia" };
  return { desde: new Date(a.getFullYear(), 0, 1), hasta: new Date(a.getFullYear() + 1, 0, 1), por: "mes" };
}

function moverAncla(modo, ancla, paso) {
  const a = new Date(ancla);
  if (modo === "semana") a.setDate(a.getDate() + 7 * paso);
  else if (modo === "mes") a.setMonth(a.getMonth() + paso, 1);
  else a.setFullYear(a.getFullYear() + paso, 0, 1);
  return a;
}

function tituloRango(modo, r) {
  if (modo === "semana") {
    const fin = new Date(r.hasta); fin.setDate(fin.getDate() - 1);
    const f = (d) => `${d.getDate()}/${d.getMonth() + 1}`;
    return `Semana del ${f(r.desde)} al ${f(fin)}`;
  }
  if (modo === "mes") return nombreMes(r.desde);
  return String(r.desde.getFullYear());
}

// Trae { "AAAA-MM-DD": {ventas, cantidad, gastos} }
async function traerAgrupado(r) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ventas_agrupadas`, {
    method: "POST",
    headers: headersSupabase({ "Content-Type": "application/json" }),
    body: JSON.stringify({ desde: r.desde.toISOString(), hasta: r.hasta.toISOString(), por: r.por })
  });
  const mapa = {};
  if (resp.ok) {
    for (const f of await resp.json()) {
      const medios = {};
      for (const [k, v] of Object.entries(f.por_medio || {})) medios[k] = { total: Number(v.total), cantidad: Number(v.cantidad) };
      mapa[f.periodo] = { ventas: Number(f.ventas), cantidad: Number(f.cantidad), gastos: Number(f.gastos), descuentos: Number(f.descuentos || 0), medios };
    }
    return mapa;
  }
  if (resp.status !== 404) await lanzarErrorRespuesta(resp, "Error leyendo el gráfico");
  // Sin el script 18: se suma acá (más lento para un año entero)
  const movs = await bajarRango("movimientos", "fecha", r.desde, r.hasta, "fecha,tipo,categoria,medio,monto,descuento,anulado");
  for (const m of movs) {
    if (m.anulado) continue;
    const f = new Date(m.fecha);
    const clave = r.por === "mes" ? isoDia(new Date(f.getFullYear(), f.getMonth(), 1)) : isoDia(f);
    const c = (mapa[clave] = mapa[clave] || { ventas: 0, cantidad: 0, gastos: 0, descuentos: 0, medios: {} });
    if (m.tipo === "ingreso" && m.categoria !== "Cobro de Fiado") {
      c.ventas += Number(m.monto); c.cantidad++; c.descuentos += Number(m.descuento || 0);
      const md = (c.medios[m.medio] = c.medios[m.medio] || { total: 0, cantidad: 0 });
      md.total += Number(m.monto); md.cantidad++;
    }
    if (m.tipo === "egreso") c.gastos += Number(m.monto);
  }
  return mapa;
}

async function traerCierres(r) {
  const filas = await bajarRango("turnos", "cerrado_en", r.desde, r.hasta, "cerrado_en,cerrado_por_nombre,contado,esperado,diferencia,estado");
  return filas.filter((t) => t.estado === "cerrado" && t.cerrado_en);
}

// Arma las columnas (todos los días o meses del período, aunque no haya ventas)
function columnasGrafico(modo, r, mapa) {
  const cols = [];
  const hoy = new Date();
  if (r.por === "mes") {
    for (let m = 0; m < 12; m++) {
      const d = new Date(r.desde.getFullYear(), m, 1);
      const v = mapa[isoDia(d)] || { ventas: 0, cantidad: 0, gastos: 0, descuentos: 0, medios: {} };
      cols.push({ ...v, clave: isoDia(d), cierres: [], corto: MESES_CORTOS[m], largo: nombreMes(d), futuro: d > hoy, dias: new Date(d.getFullYear(), m + 1, 0).getDate() });
    }
  } else {
    for (let d = new Date(r.desde); d < r.hasta; d.setDate(d.getDate() + 1)) {
      const v = mapa[isoDia(d)] || { ventas: 0, cantidad: 0, gastos: 0, descuentos: 0, medios: {} };
      cols.push({
        ...v,
        clave: isoDia(d),
        cierres: [],
        corto: modo === "semana" ? DIAS_CORTOS[d.getDay()] : String(d.getDate()),
        arriba: modo === "semana" ? `${d.getDate()}/${d.getMonth() + 1}` : DIAS_CORTOS[d.getDay()].charAt(0),
        largo: `${DIAS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`,
        futuro: d > hoy,
        finde: d.getDay() === 0 || d.getDay() === 6,
        esHoy: isoDia(d) === isoDia(hoy)
      });
    }
  }
  return cols;
}

async function cargarGrafico() {
  const cont = document.getElementById("panel-grafico");
  if (!cont || !permisos.dueno) return;
  if (!navigator.onLine) { cont.innerHTML = ""; return; }
  grafico.cargando = true;
  dibujarGrafico();
  try {
    const r = rangoGrafico(grafico.modo, grafico.ancla);
    const rAnt = rangoGrafico(grafico.modo, moverAncla(grafico.modo, grafico.ancla, -1));
    const [actual, anterior, cierres] = await Promise.all([traerAgrupado(r), traerAgrupado(rAnt), traerCierres(r).catch(() => [])]);
    grafico.datos = columnasGrafico(grafico.modo, r, actual);
    // Cierres de caja de cada día (o mes): lo que realmente había al cerrar
    for (const t of cierres) {
      const f = new Date(t.cerrado_en);
      const clave = r.por === "mes" ? isoDia(new Date(f.getFullYear(), f.getMonth(), 1)) : isoDia(f);
      const col = grafico.datos.find((c) => c.clave === clave);
      if (col) col.cierres.push(t);
    }
    // Comparación justa: si el período está en curso, se compara con el anterior
    // hasta el mismo punto (ej: los primeros 5 días de cada mes)
    const colsAnt = columnasGrafico(grafico.modo, rAnt, anterior);
    const transcurridas = grafico.datos.filter((c) => !c.futuro).length;
    grafico.parcial = transcurridas < grafico.datos.length;
    grafico.anterior = colsAnt.slice(0, grafico.parcial ? transcurridas : colsAnt.length).reduce((s, x) => s + x.ventas, 0);
    grafico.rango = r;
    grafico.elegido = null;
    if (typeof cargarPanelNuevo === "function") cargarPanelNuevo(r, grafico.modo);
  } catch (err) {
    grafico.datos = null;
    grafico.error = err instanceof TypeError ? "Sin conexión." : err.message;
  } finally {
    grafico.cargando = false;
    dibujarGrafico();
  }
}

function dibujarGrafico() {
  const cont = document.getElementById("panel-grafico");
  if (!cont) return;
  const r = rangoGrafico(grafico.modo, grafico.ancla);
  const enCurso = r.desde <= new Date() && new Date() < r.hasta;
  const botonModo = (m, t) => `<button type="button" data-modo="${m}" class="${grafico.modo === m ? "activo" : ""}">${t}</button>`;
  let cuerpo = "";

  if (grafico.cargando && !grafico.datos) cuerpo = `<p class="vacio">Cargando...</p>`;
  else if (!grafico.datos) cuerpo = `<p class="vacio">No se pudo cargar el gráfico. ${esc(grafico.error || "")}</p>`;
  else {
    const cols = grafico.datos;
    const total = cols.reduce((s, c) => s + c.ventas, 0);
    const gastos = cols.reduce((s, c) => s + c.gastos, 0);
    const conVentas = cols.filter((c) => c.ventas > 0);
    const promedio = conVentas.length ? total / conVentas.length : 0;
    const mejor = [...cols].sort((a, b) => b.ventas - a.ventas)[0];
    const max = Math.max(1, ...cols.map((c) => c.ventas));
    const variacion = grafico.anterior > 0 ? Math.round(((total - grafico.anterior) / grafico.anterior) * 100) : null;
    const unidad = grafico.modo === "año" ? "mes" : "día";
    const nombreAnterior = { semana: "la semana anterior", mes: "el mes anterior", año: "el año anterior" }[grafico.modo] +
      (grafico.parcial ? (grafico.modo === "año" ? " a esta altura" : " a esta altura") : "");

    cuerpo += `<div class="grafico-numeros">
      <div><span>Ventas</span><strong>${fmt(total)}</strong>
        <small class="${variacion === null ? "" : variacion >= 0 ? "sube" : "baja"}">${variacion === null ? "sin datos para comparar" : `${variacion >= 0 ? "▲ +" : "▼ "}${variacion}% que ${nombreAnterior}`}</small></div>
      <div><span>Promedio por ${unidad}</span><strong>${fmt(Math.round(promedio))}</strong><small>${conVentas.length} ${unidad === "mes" ? "meses" : "días"} con ventas</small></div>
      <div><span>Mejor ${unidad}</span><strong>${mejor && mejor.ventas > 0 ? esc(mejor.largo) : "—"}</strong><small>${mejor && mejor.ventas > 0 ? fmt(mejor.ventas) : ""}</small></div>
      <div><span>Gastos</span><strong class="rojo">${fmt(gastos)}</strong><small>queda ${fmt(total - gastos)}</small></div>
    </div>`;

    const lineaProm = promedio > 0 ? `<div class="grafico-promedio" style="bottom:${(promedio / max) * 100}%"><span>prom. ${fmt(Math.round(promedio))}</span></div>` : "";
    cuerpo += `<div class="grafico-area modo-${grafico.modo}">${lineaProm}<div class="grafico-tip oculto" role="tooltip"></div>` + cols.map((c, i) => `
      <button type="button" class="grafico-col${c.futuro ? " futuro" : ""}${c.finde ? " finde" : ""}${c.esHoy ? " hoy" : ""}${grafico.elegido === i ? " elegido" : ""}" data-i="${i}"
        title="${esc(c.largo)}: ${fmt(c.ventas)}" aria-label="${esc(c.largo)}: ${fmt(c.ventas)}">
        ${grafico.modo !== "mes" && c.ventas > 0 ? `<em>${fmtCorto(c.ventas)}</em>` : ""}
        <i style="height:${c.ventas > 0 ? Math.max(2, (c.ventas / max) * 100) : 0}%"></i>
      </button>`).join("") + `</div>`;
    cuerpo += `<div class="grafico-ejes modo-${grafico.modo}">` + cols.map((c) => `<span>${esc(c.corto)}${c.arriba && grafico.modo === "semana" ? `<small>${esc(c.arriba)}</small>` : ""}</span>`).join("") + `</div>`;
    const el = grafico.elegido !== null ? cols[grafico.elegido] : null;
    cuerpo += el && (el.ventas || el.gastos || el.cierres.length)
      ? `<div class="grafico-detalle desglose">${htmlDesglose(el)}</div>`
      : `<p class="grafico-detalle">Pasá el cursor o tocá una barra para ver el desglose (efectivo, débito, MIDES...).</p>`;
  }

  cont.innerHTML = `<div class="panel-caja grafico-ventas">
    <div class="grafico-cabecera">
      <h4>📈 Ventas</h4>
      <div class="grafico-modos" role="group" aria-label="Ver por">${botonModo("semana", "Semana")}${botonModo("mes", "Mes")}${botonModo("año", "Año")}</div>
    </div>
    <div class="grafico-nav">
      <button type="button" class="btn-mini" data-paso="-1" aria-label="Anterior">‹</button>
      <strong>${esc(tituloRango(grafico.modo, r))}</strong>${grafico.cargando ? ` <span class="item-sub">cargando…</span>` : ""}
      <button type="button" class="btn-mini" data-paso="1" aria-label="Siguiente" ${enCurso ? "disabled" : ""}>›</button>
      ${enCurso ? "" : `<button type="button" class="btn-mini ambar" data-hoy="1">Ir a hoy</button>`}
    </div>
    ${cuerpo}
  </div>`;

  cont.querySelectorAll("[data-modo]").forEach((b) => b.addEventListener("click", () => {
    grafico.modo = b.dataset.modo; grafico.ancla = new Date(); cargarGrafico();
  }));
  cont.querySelectorAll("[data-paso]").forEach((b) => b.addEventListener("click", () => {
    grafico.ancla = moverAncla(grafico.modo, grafico.ancla, Number(b.dataset.paso)); cargarGrafico();
  }));
  cont.querySelector("[data-hoy]")?.addEventListener("click", () => { grafico.ancla = new Date(); cargarGrafico(); });
  // Computadora: el desglose aparece al pasar el cursor
  if (window.matchMedia("(hover: hover)").matches) {
    cont.querySelectorAll(".grafico-col").forEach((b) => {
      b.addEventListener("mouseenter", () => mostrarTip(b));
      b.addEventListener("focus", () => mostrarTip(b));
    });
    cont.querySelector(".grafico-area")?.addEventListener("mouseleave", (e) => e.currentTarget.querySelector(".grafico-tip").classList.add("oculto"));
  }
  cont.querySelectorAll(".grafico-col").forEach((b) => b.addEventListener("click", () => {
    const i = Number(b.dataset.i); grafico.elegido = grafico.elegido === i ? null : i; dibujarGrafico();
  }));
}

// Colores fijos por medio de pago
const COLORES_MEDIO = { efectivo: "#16a34a", debito: "#2563eb", credito: "#f59e0b", mides: "#7c3aed", transferencia: "#0891b2" };
function colorMedio(id) { return COLORES_MEDIO[id] || "#64748b"; }
function nombreMedio(id) {
  try { return medioPorId(id).nombre.replace(/^[^\p{L}]+/u, ""); } catch { return id; }
}

// Desglose de un día (o mes): total, medios de pago, descuentos y gastos
function htmlDesglose(c) {
  const medios = Object.entries(c.medios || {}).sort((a, b) => b[1].total - a[1].total);
  const filas = medios.map(([id, v]) => `
    <div class="tip-fila"><span><i style="background:${colorMedio(id)}"></i>${esc(nombreMedio(id))} <small>(${v.cantidad})</small></span>
      <strong>${fmt(Math.round(v.total))}</strong><small>${c.ventas ? Math.round((v.total / c.ventas) * 100) : 0}%</small></div>`).join("");
  return `<div class="tip-titulo">${esc(c.largo)}</div>
    <div class="tip-total"><span>Ventas</span><strong>${fmt(Math.round(c.ventas))}</strong></div>
    <div class="tip-sub">${c.cantidad} ventas${c.cantidad ? ` · ticket promedio ${fmt(Math.round(c.ventas / c.cantidad))}` : ""}</div>
    ${filas ? `<div class="tip-barra">${medios.map(([id, v]) => `<i style="width:${(v.total / c.ventas) * 100}%;background:${colorMedio(id)}"></i>`).join("")}</div>${filas}` : ""}
    ${c.descuentos ? `<div class="tip-fila otra"><span>Descuentos de tarjetas</span><strong>−${fmt(Math.round(c.descuentos))}</strong><small></small></div>` : ""}
    <div class="tip-fila otra"><span>Gastos</span><strong class="rojo">${fmt(Math.round(c.gastos))}</strong><small></small></div>
    ${htmlCierres(c)}`;
}

// Con cuánto cerró la caja: lo contado (plata real) contra lo que debía haber
function htmlCierres(c) {
  const lista = c.cierres || [];
  if (!lista.length) return `<div class="tip-cierres"><div class="tip-sub">Sin cierre de caja${grafico.modo === "año" ? " este mes" : " este día"}</div></div>`;
  const dif = (d) => {
    const n = Math.round(Number(d) || 0);
    return n === 0 ? `<span class="dif-ok">cuadró</span>` : `<span class="${n > 0 ? "dif-mas" : "dif-menos"}">${n > 0 ? "sobró" : "faltó"} ${fmt(Math.abs(n))}</span>`;
  };
  if (grafico.modo === "año") {
    const totalDif = lista.reduce((s, t) => s + (Number(t.diferencia) || 0), 0);
    return `<div class="tip-cierres"><div class="tip-cierres-titulo">💵 Cierres de caja</div>
      <div class="tip-fila"><span>${lista.length} cierres</span><strong>${dif(totalDif)}</strong><small></small></div></div>`;
  }
  return `<div class="tip-cierres"><div class="tip-cierres-titulo">💵 Cierre de caja</div>` +
    [...lista].sort((a, b) => a.cerrado_en.localeCompare(b.cerrado_en)).map((t) => {
      const h = new Date(t.cerrado_en).toLocaleTimeString("es-UY", { hour: "2-digit", minute: "2-digit", hour12: false });
      return `<div class="tip-cierre">
        <div class="tip-fila"><span>${h} · ${esc(t.cerrado_por_nombre || "")}</span><strong>${fmt(Math.round(t.contado))}</strong><small></small></div>
        <div class="tip-sub">debía haber ${fmt(Math.round(t.esperado))} · ${dif(t.diferencia)}</div>
      </div>`;
    }).join("") + `</div>`;
}

function mostrarTip(col) {
  const area = col.closest(".grafico-area");
  const tip = area.querySelector(".grafico-tip");
  const c = grafico.datos[Number(col.dataset.i)];
  if (!c || c.futuro || (!c.ventas && !c.gastos && !c.cierres.length)) { tip.classList.add("oculto"); return; }
  tip.innerHTML = htmlDesglose(c);
  tip.classList.remove("oculto");
  const a = area.getBoundingClientRect(), b = col.getBoundingClientRect();
  const ancho = tip.offsetWidth;
  let x = b.left - a.left + b.width / 2 - ancho / 2;
  x = Math.max(0, Math.min(x, a.width - ancho));
  tip.style.left = x + "px";
}

// "$12.380" -> "12,4k" para que entre arriba de la barra
function fmtCorto(n) {
  if (n >= 1000000) return (n / 1000000).toLocaleString("es-UY", { maximumFractionDigits: 1 }) + "M";
  if (n >= 1000) return (n / 1000).toLocaleString("es-UY", { maximumFractionDigits: 1 }) + "k";
  return String(Math.round(n));
}
