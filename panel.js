// ==========================================
// PANEL DEL DUEÑO
// Todo se calcula desde los movimientos reales (no desde los cierres),
// así los totales del mes no se pueden inflar.
// (Usa funciones y datos de app.js, caja.js y fiados.js)
// ==========================================
const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];
let panelCargando = false;
let panelFiltroUsuario = "";
let panelDatos = null;

function isoDia(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function nombreMes(d) {
  return mayuscula(d.toLocaleDateString("es-UY", { month: "long", year: "numeric" }));
}

async function bajarRango(tabla, campo, desde, hasta, select) {
  let todos = [];
  for (let off = 0; ; off += 1000) {
    const url = `${SUPABASE_URL}/rest/v1/${tabla}?select=${select}&${campo}=gte.${encodeURIComponent(desde.toISOString())}` +
      `&${campo}=lt.${encodeURIComponent(hasta.toISOString())}&order=${campo}.asc&limit=1000&offset=${off}`;
    const resp = await fetch(url, { headers: headersSupabase() });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error leyendo datos del panel");
    const pagina = await resp.json();
    todos = todos.concat(pagina);
    if (pagina.length < 1000) return todos;
  }
}

async function cargarPanel() {
  if (!permisos.dueno || panelCargando) return;
  const input = document.getElementById("panel-fecha");
  if (!input.value) input.value = isoDia(new Date());
  const cont = document.getElementById("panel-contenido");
  if (!navigator.onLine) {
    cont.innerHTML = `<p class="vacio">El panel necesita internet para traer los datos.</p>`;
    return;
  }
  panelCargando = true;
  cont.innerHTML = `<p class="vacio">Cargando...</p>`;
  try {
    const [a, m, d] = input.value.split("-").map(Number);
    const dia = new Date(a, m - 1, d);
    const inicioMesAnterior = new Date(a, m - 2, 1);
    const inicioMes = new Date(a, m - 1, 1);
    const inicioMesSiguiente = new Date(a, m, 1);
    const [movs, turnos] = await Promise.all([
      bajarRango("movimientos", "fecha", inicioMesAnterior, inicioMesSiguiente,
        "fecha,tipo,categoria,medio,monto,descuento,neto,usuario_nombre,anulado,proveedor_id"),
      bajarRango("turnos", "abierto_en", inicioMes, inicioMesSiguiente, "*")
    ]);
    panelDatos = {
      dia, inicioMes,
      movs: movs.filter((x) => !x.anulado).map((x) => ({ ...x, monto: Number(x.monto), descuento: Number(x.descuento || 0), f: new Date(x.fecha) })),
      turnos
    };
    dibujarPanel();
  } catch (err) {
    cont.innerHTML = `<p class="vacio">No se pudieron traer los datos: ${esc(err instanceof TypeError ? "sin conexión." : err.message)}</p>`;
  } finally {
    panelCargando = false;
  }
}

const esVenta = (x) => x.tipo === "ingreso" && x.categoria !== "Cobro de Fiado";
const esCobroFiado = (x) => x.tipo === "ingreso" && x.categoria === "Cobro de Fiado";
const mismoDia = (f, d) => f.getFullYear() === d.getFullYear() && f.getMonth() === d.getMonth() && f.getDate() === d.getDate();
const suma = (lista, campo = "monto") => redondear(lista.reduce((s, x) => s + Number(x[campo] || 0), 0));

function tarjetaKpi(titulo, valor, sub = "", clase = "") {
  return `<div class="kpi ${clase}"><span>${titulo}</span><strong>${valor}</strong>${sub ? `<small>${sub}</small>` : ""}</div>`;
}

function barras(filas, claseColor = "") {
  const max = Math.max(1, ...filas.map((f) => f.valor));
  return filas.map((f) => `
    <div class="barra-fila">
      <div class="barra-texto"><span>${f.etiqueta}</span><strong>${fmt(f.valor)}</strong></div>
      <div class="barra-fondo"><div class="barra ${claseColor}" style="width:${Math.round((f.valor / max) * 100)}%"></div></div>
      ${f.sub ? `<small class="item-sub">${f.sub}</small>` : ""}
    </div>`).join("");
}

function dibujarPanel() {
  const { dia, inicioMes, movs, turnos } = panelDatos;
  const hoy = new Date();
  document.getElementById("panel-fecha-texto").textContent =
    mayuscula(dia.toLocaleDateString("es-UY", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));

  // ---------- Día ----------
  const delDia = movs.filter((x) => mismoDia(x.f, dia));
  const ventasDia = delDia.filter(esVenta);
  const cobrosDia = delDia.filter(esCobroFiado);
  const ingresosDia = delDia.filter((x) => x.tipo === "ingreso");
  const egresosDia = delDia.filter((x) => x.tipo === "egreso");
  const egCaja = egresosDia.filter((x) => x.medio !== "mise");
  const egMise = egresosDia.filter((x) => x.medio === "mise");
  const totalVentasDia = suma(ventasDia);
  const descuentosDia = suma(ingresosDia, "descuento");
  const fiadoDia = redondear(fiadosDatos.movs.filter((x) => x.tipo === "cargo" && mismoDia(new Date(x.fecha), dia)).reduce((s, x) => s + Number(x.monto), 0));

  let html = `<h3 class="panel-titulo">📅 El día</h3><div class="kpis">`;
  html += tarjetaKpi("Ventas", fmt(totalVentasDia), `${ventasDia.length} ventas · ticket promedio ${fmt(ventasDia.length ? totalVentasDia / ventasDia.length : 0)}`, "verde");
  html += tarjetaKpi("Cobros de fiado", fmt(suma(cobrosDia)), `${cobrosDia.length} cobros · se fió ${fmt(fiadoDia)}`, "ambar");
  html += tarjetaKpi("Egresos", "−" + fmt(suma(egresosDia)), `Caja ${fmt(suma(egCaja))} · MISE ${fmt(suma(egMise))}`, "rojo");
  html += tarjetaKpi("Te queda (neto)", fmt(suma(ingresosDia) - descuentosDia - suma(egresosDia)), `descuentos de tarjetas −${fmt(descuentosDia)}`, "oscuro");
  html += `</div>`;

  // Medios de pago del día
  const medios = {};
  for (const x of ingresosDia) {
    const k = x.medio;
    medios[k] = medios[k] || { n: 0, bruto: 0, desc: 0 };
    medios[k].n++;
    medios[k].bruto += x.monto;
    medios[k].desc += x.descuento;
  }
  html += `<div class="panel-grid"><div class="panel-caja"><h4>💳 Medios de pago</h4>`;
  html += Object.keys(medios).length
    ? `<table class="tabla-panel"><tr><th>Medio</th><th>Cant.</th><th>Cobrado</th><th>Descuentos</th><th>Te queda</th></tr>` +
      Object.entries(medios).sort((a, b) => b[1].bruto - a[1].bruto).map(([k, v]) =>
        `<tr><td>${esc(medioPorId(k).nombre)}</td><td>${v.n}</td><td>${fmt(v.bruto)}</td><td>${v.desc ? "−" + fmt(v.desc) : "-"}</td><td><strong>${fmt(v.bruto - v.desc)}</strong></td></tr>`).join("") +
      `</table>`
    : `<p class="ayuda-panel">Sin ingresos este día.</p>`;
  html += `</div>`;

  // Egresos del día por categoría
  const cats = {};
  egresosDia.forEach((x) => (cats[x.categoria] = (cats[x.categoria] || 0) + x.monto));
  html += `<div class="panel-caja"><h4>📉 Egresos por categoría</h4>`;
  html += egresosDia.length
    ? barras(Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ etiqueta: esc(k), valor: v })), "rojo")
    : `<p class="ayuda-panel">Sin egresos este día.</p>`;
  html += `</div></div>`;

  // ---------- Mes ----------
  const mesActual = movs.filter((x) => x.f >= inicioMes);
  const mesAnterior = movs.filter((x) => x.f < inicioMes);
  const ventasMes = mesActual.filter(esVenta);
  const diaN = dia.getDate();
  const ventasMesHastaDia = suma(ventasMes.filter((x) => x.f.getDate() <= diaN));
  const ventasAntHastaDia = suma(mesAnterior.filter(esVenta).filter((x) => x.f.getDate() <= diaN));
  const totalAnt = suma(mesAnterior.filter(esVenta));
  const hace7 = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate() - 6);
  const hasta = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate() + 1);
  const ventas7 = suma(movs.filter(esVenta).filter((x) => x.f >= hace7 && x.f < hasta));
  const diasConVenta = new Set(ventasMes.map((x) => x.f.getDate())).size;
  const variacion = ventasAntHastaDia > 0 ? Math.round(((ventasMesHastaDia - ventasAntHastaDia) / ventasAntHastaDia) * 100) : null;
  const descMes = suma(mesActual.filter((x) => x.tipo === "ingreso"), "descuento");

  html += `<h3 class="panel-titulo">🗓️ ${esc(nombreMes(dia))}</h3><div class="kpis">`;
  html += tarjetaKpi("Ventas del mes", fmt(suma(ventasMes)), `${ventasMes.length} ventas en ${diasConVenta} días`, "verde");
  html += tarjetaKpi(`Al día ${diaN} vs mes anterior`, variacion === null ? "—" : `${variacion >= 0 ? "+" : ""}${variacion}%`,
    `${fmt(ventasMesHastaDia)} vs ${fmt(ventasAntHastaDia)} · mes anterior completo ${fmt(totalAnt)}`, variacion !== null && variacion < 0 ? "rojo" : "azul");
  html += tarjetaKpi("Últimos 7 días", fmt(ventas7), `promedio ${fmt(ventas7 / 7)} por día`, "azul");
  html += tarjetaKpi("Descuentos de tarjetas", "−" + fmt(descMes), `egresos del mes −${fmt(suma(mesActual.filter((x) => x.tipo === "egreso")))}`, "oscuro");
  html += `</div>`;

  // Ventas por día del mes
  const finMes = new Date(dia.getFullYear(), dia.getMonth() + 1, 0).getDate();
  const ultimoDia = dia.getMonth() === hoy.getMonth() && dia.getFullYear() === hoy.getFullYear() ? Math.min(hoy.getDate(), finMes) : finMes;
  const porDiaMes = [];
  for (let i = 1; i <= ultimoDia; i++) {
    const f = new Date(dia.getFullYear(), dia.getMonth(), i);
    porDiaMes.push({ etiqueta: `${DIAS[f.getDay()].slice(0, 3)} ${i}`, valor: suma(ventasMes.filter((x) => x.f.getDate() === i)) });
  }
  const maxDia = Math.max(1, ...porDiaMes.map((x) => x.valor));
  html += `<div class="panel-caja"><h4>📊 Ventas por día</h4><div class="columnas-dias">` +
    porDiaMes.map((x) => `<div class="col-dia" title="${x.etiqueta}: ${fmt(x.valor)}"><div class="col-barra" style="height:${Math.round((x.valor / maxDia) * 100)}%"></div><span>${x.etiqueta.split(" ")[1]}</span></div>`).join("") +
    `</div></div>`;

  // ---------- Ritmo del mes ----------
  const porDiaSemana = {}, fechasDiaSemana = {};
  const franjas = { "Mañana (6 a 12)": 0, "Tarde (12 a 19)": 0, "Noche (19 a 6)": 0 };
  const porHora = new Array(24).fill(0);
  const porFecha = {};
  for (const x of ventasMes) {
    const ds = x.f.getDay(), h = x.f.getHours();
    porDiaSemana[ds] = (porDiaSemana[ds] || 0) + x.monto;
    (fechasDiaSemana[ds] = fechasDiaSemana[ds] || new Set()).add(x.f.getDate());
    porHora[h] += x.monto;
    franjas[h >= 6 && h < 12 ? "Mañana (6 a 12)" : h >= 12 && h < 19 ? "Tarde (12 a 19)" : "Noche (19 a 6)"] += x.monto;
    porFecha[x.f.getDate()] = (porFecha[x.f.getDate()] || 0) + x.monto;
  }
  const filasSemana = ORDEN_DIAS.map((ds) => ({
    etiqueta: DIAS[ds],
    valor: redondear(porDiaSemana[ds] || 0),
    sub: fechasDiaSemana[ds] ? `promedio ${fmt((porDiaSemana[ds] || 0) / fechasDiaSemana[ds].size)} por ${DIAS[ds].toLowerCase()}` : ""
  }));
  const mejorDiaSemana = [...filasSemana].sort((a, b) => b.valor - a.valor)[0];
  const horaPico = porHora.indexOf(Math.max(...porHora));
  const record = Object.entries(porFecha).sort((a, b) => b[1] - a[1])[0];

  html += `<h3 class="panel-titulo">⏱️ Ritmo de ventas del mes</h3><div class="kpis">`;
  html += tarjetaKpi("Día que más vende", ventasMes.length ? mejorDiaSemana.etiqueta : "—", ventasMes.length ? fmt(mejorDiaSemana.valor) : "", "azul");
  html += tarjetaKpi("Día récord", record ? `${record[0]}/${dia.getMonth() + 1}` : "—", record ? fmt(record[1]) : "", "verde");
  html += tarjetaKpi("Hora pico", ventasMes.length ? `${String(horaPico).padStart(2, "0")}:00 a ${String((horaPico + 1) % 24).padStart(2, "0")}:00` : "—", ventasMes.length ? fmt(porHora[horaPico]) : "", "ambar");
  html += `</div><div class="panel-grid">`;
  html += `<div class="panel-caja"><h4>Por día de la semana</h4>${barras(filasSemana, "azul")}</div>`;
  html += `<div class="panel-caja"><h4>Por franja horaria</h4>${barras(Object.entries(franjas).map(([k, v]) => ({ etiqueta: k, valor: redondear(v) })), "ambar")}</div>`;
  html += `</div>`;

  // ---------- Personas ----------
  const porEmpleado = {};
  ventasMes.forEach((x) => {
    const k = x.usuario_nombre || "—";
    porEmpleado[k] = porEmpleado[k] || { valor: 0, n: 0 };
    porEmpleado[k].valor += x.monto;
    porEmpleado[k].n++;
  });
  html += `<div class="panel-grid"><div class="panel-caja"><h4>👥 Ventas por persona (mes)</h4>` +
    (Object.keys(porEmpleado).length
      ? barras(Object.entries(porEmpleado).sort((a, b) => b[1].valor - a[1].valor).map(([k, v]) => ({ etiqueta: esc(k), valor: redondear(v.valor), sub: `${v.n} ventas` })), "verde")
      : `<p class="ayuda-panel">Sin ventas.</p>`) + `</div>`;

  // Fiados
  const cuentas = fiadosDatos.clientes.map((c) => ({ nombre: c.nombre, saldo: saldoCliente(c.id) })).filter((c) => c.saldo > 0.005).sort((a, b) => b.saldo - a.saldo);
  html += `<div class="panel-caja"><h4>📒 Fiados: te deben ${fmt(cuentas.reduce((s, c) => s + c.saldo, 0))}</h4>` +
    (cuentas.length ? barras(cuentas.slice(0, 8).map((c) => ({ etiqueta: esc(c.nombre), valor: c.saldo })), "ambar") : `<p class="ayuda-panel">Nadie debe nada.</p>`) +
    `</div></div>`;

  // Cuentas de fiado canceladas sin cobrar en el mes (quién, cuánto y por qué)
  const finDelMes = new Date(dia.getFullYear(), dia.getMonth() + 1, 1);
  const canceladas = fiadosDatos.movs
    .filter((f) => f.tipo === "cancelado" && new Date(f.fecha) >= inicioMes && new Date(f.fecha) < finDelMes)
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  html += `<div class="panel-caja"><h4>✖ Cuentas de fiado canceladas sin cobrar (${canceladas.length}) · ${fmt(suma(canceladas))}</h4>`;
  html += canceladas.length
    ? `<table class="tabla-panel"><tr><th>Cuándo</th><th>Cliente</th><th>Quién</th><th>Monto</th><th>Motivo</th></tr>` +
      canceladas.map((f) => `<tr><td>${esc(fechaHora(f.fecha))}</td><td>${esc(fiadosDatos.clientes.find((c) => c.id === f.cliente_id)?.nombre || "-")}</td>
        <td>${esc(f.usuario_nombre)}</td><td><strong>${fmt(f.monto)}</strong></td><td>${esc(f.detalle)}</td></tr>`).join("") + `</table>`
    : `<p class="ayuda-panel">Ninguna este mes.</p>`;
  html += `</div>`;

  // ---------- Cierres de turno ----------
  const cerrados = turnos.filter((t) => t.estado === "cerrado").sort((a, b) => String(b.cerrado_en).localeCompare(String(a.cerrado_en)));
  const personas = [...new Set(cerrados.map((t) => t.cerrado_por_nombre).filter(Boolean))].sort();
  const lista = panelFiltroUsuario ? cerrados.filter((t) => t.cerrado_por_nombre === panelFiltroUsuario) : cerrados;
  const totalDif = suma(lista, "diferencia");
  html += `<div class="panel-caja"><div class="panel-caja-cabecera"><h4>🔒 Cierres de turno del mes (${lista.length})</h4>
    <select id="panel-filtro-usuario"><option value="">Todas las personas</option>${personas.map((p) => `<option ${p === panelFiltroUsuario ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></div>`;
  html += lista.length
    ? `<table class="tabla-panel"><tr><th>Cierre</th><th>Quién</th><th>Debía haber</th><th>Contado</th><th>Diferencia</th></tr>` +
      lista.map((t) => {
        const dif = Number(t.diferencia || 0);
        return `<tr><td>${esc(fechaHora(t.cerrado_en))}</td><td>${esc(t.cerrado_por_nombre || "")}${t.origen === "sistema_anterior" ? ' <span class="etiqueta-anterior">sist. anterior</span>' : ""}</td><td>${fmt(t.esperado)}</td><td>${fmt(t.contado)}</td>
          <td class="${dif < 0 ? "dif-falta" : dif > 0 ? "dif-sobra" : "dif-ok"}">${dif === 0 ? "✅ Cuadra" : dif < 0 ? `Faltaron ${fmt(-dif)}` : `Sobraron ${fmt(dif)}`}</td></tr>`;
      }).join("") +
      `<tr class="total"><td colspan="4">Diferencia acumulada</td><td>${totalDif === 0 ? "$0" : (totalDif < 0 ? "−" : "+") + fmt(Math.abs(totalDif))}</td></tr></table>`
    : `<p class="ayuda-panel">No hay cierres este mes.</p>`;
  html += `</div>`;

  document.getElementById("panel-contenido").innerHTML = html;
  const sel = document.getElementById("panel-filtro-usuario");
  if (sel) sel.addEventListener("change", () => { panelFiltroUsuario = sel.value; dibujarPanel(); });
}

document.getElementById("panel-fecha").addEventListener("change", cargarPanel);
document.getElementById("btn-panel-hoy").addEventListener("click", () => {
  document.getElementById("panel-fecha").value = isoDia(new Date());
  cargarPanel();
});
document.getElementById("btn-panel-actualizar").addEventListener("click", cargarPanel);
