// ==========================================
// PANEL DEL DUEÑO, VERSIÓN 2
// Todo parte de una sola cuenta:
//   Vendiste − Mercadería − Tarjetas − Gastos = Te queda
// Solo LEE datos: no guarda ni cambia nada en la base.
// El panel anterior sigue entero (panel.js, grafico.js, panelnuevo.js) y se
// vuelve a él con el botón "Volver al panel anterior".
// ==========================================
const CLAVE_PANEL_ANTERIOR = "pos_panel_anterior";
const CLAVE_PANEL_LISTOS = "pos_panel_listos";
const DIA_MS = 86400000;
const pd = { modo: "hoy", ancla: new Date(), paso: "queda", barra: null, abierto: null, lista: "ganan", sim: { ventas: 0, precio: 0, gastos: 0 }, datos: null, pedido: 0 };
const PD_COLORES = { ventas: "#ffffff", costo: "#cbd5e1", tarj: "#c4b5fd", fijo: "#fdba74", queda: "#4ade80" };

// ---------- Cuál de los dos paneles se muestra ----------
const usaPanelAnterior = () => localStorage.getItem(CLAVE_PANEL_ANTERIOR) === "si";

function abrirPanel() {
  if (!permisos.dueno) return;
  const anterior = usaPanelAnterior();
  document.getElementById("panel-v1").classList.toggle("oculto", !anterior);
  document.getElementById("panel-v2").classList.toggle("oculto", anterior);
  if (anterior) cargarPanel();
  else cargarPanelDueno();
}

function elegirPanel(anterior) {
  localStorage.setItem(CLAVE_PANEL_ANTERIOR, anterior ? "si" : "no");
  abrirPanel();
  window.scrollTo(0, 0);
}

// ---------- Fechas ----------
const pdDia = (d, mas = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + mas);

function pdRango(modo, ancla) {
  if (modo === "hoy") return { desde: pdDia(ancla), hasta: pdDia(ancla, 1) };
  if (modo === "semana") return { desde: pdDia(ancla, -6), hasta: pdDia(ancla, 1) };
  return { desde: new Date(ancla.getFullYear(), ancla.getMonth(), 1), hasta: new Date(ancla.getFullYear(), ancla.getMonth() + 1, 1) };
}

function pdMover(paso) {
  const a = pd.ancla;
  if (pd.modo === "mes") {
    // Meses pasados: el ancla queda en el último día; el mes en curso, en hoy
    const fin = new Date(a.getFullYear(), a.getMonth() + paso + 1, 0);
    pd.ancla = fin > new Date() ? new Date() : fin;
  } else {
    const d = pdDia(a, paso * (pd.modo === "hoy" ? 1 : 7));
    pd.ancla = d > new Date() ? new Date() : d;
  }
  pd.barra = null;
  cargarPanelDueno();
}

function pdTitulo(r) {
  const largo = { weekday: "long", day: "numeric", month: "long" };
  if (pd.modo === "hoy") return mayuscula(r.desde.toLocaleDateString("es-UY", largo));
  if (pd.modo === "mes") return nombreMes(r.desde);
  const f = (d) => d.toLocaleDateString("es-UY", { day: "numeric", month: "long" });
  return `7 días: del ${f(r.desde)} al ${f(pdDia(r.hasta, -1))}`;
}

// ---------- Traer los datos ----------
async function cargarPanelDueno() {
  const cont = document.getElementById("panel-v2");
  if (!cont || !permisos.dueno) return;
  if (!navigator.onLine) {
    pd.datos = null;
    cont.innerHTML = pdCabecera() + `<p class="vacio">El panel necesita internet para traer los datos.</p>`;
    return;
  }
  const pedido = ++pd.pedido;
  if (pd.datos) {
    document.getElementById("pd-cabecera").innerHTML = pdCabeceraInterior("Cargando…");
    document.getElementById("pd-cuerpo").classList.add("pd-cargando");
  } else cont.innerHTML = pdCabecera() + `<p class="vacio">Cargando…</p>`;

  try {
    const r = pdRango(pd.modo, pd.ancla);
    const ahora = new Date();
    const fin = r.hasta < ahora ? r.hasta : ahora;
    // Período anterior, cortado a la misma altura si el actual está en curso
    const largo = fin - r.desde;
    const antDesde = pd.modo === "mes" ? new Date(r.desde.getFullYear(), r.desde.getMonth() - 1, 1) : pdDia(r.desde, -7);
    const antFin = new Date(Math.min(antDesde.getTime() + largo, r.desde.getTime()));
    // Últimos 30 días: de ahí sale el gasto promedio por día
    const hace30 = pdDia(new Date(fin.getTime() - 1), -29);
    const conItems = hace30 < r.desde ? hace30 : r.desde;
    const campos = "fecha,tipo,categoria,medio,monto,descuento,usuario_nombre,anulado,detalle";
    const [recientes, viejos, turnos, det, cierres7, tarjetas] = await Promise.all([
      bajarRango("movimientos", "fecha", conItems, r.hasta, campos + ",items"),
      antDesde < conItems ? bajarRango("movimientos", "fecha", antDesde, conItems, campos) : [],
      bajarRango("turnos", "cerrado_en", r.desde, r.hasta, "cerrado_en,cerrado_por_nombre,contado,diferencia,estado").catch(() => []),
      traerDetalle(r).catch(() => null),
      bajarRango("turnos", "cerrado_en", pdDia(ahora, -7), pdDia(ahora, 1), "cerrado_en,cerrado_por_nombre,diferencia,estado").catch(() => null),
      pdTarjetasPorCobrar()
    ]);
    if (pedido !== pd.pedido) return; // llegó otro pedido más nuevo

    const movs = [...viejos, ...recientes].filter((m) => !m.anulado).map((m) => ({ ...m, monto: Number(m.monto) || 0, descuento: Number(m.descuento) || 0, f: new Date(m.fecha) }));
    pd.datos = pdCalcular({ r, fin, antDesde, antFin, hace30, movs, turnos: turnos.filter((t) => t.estado === "cerrado"), det, tarjetas, cierres7: cierres7 && cierres7.filter((t) => t.estado === "cerrado") });
    pdDibujar();
  } catch (err) {
    if (pedido !== pd.pedido) return;
    pd.datos = null;
    cont.innerHTML = pdCabecera() + `<p class="vacio">No se pudieron traer los datos: ${esc(err instanceof TypeError ? "sin conexión." : err.message)}</p>`;
  }
}

// Crédito: hasta 27 días en depositarse. Débito: hasta 5 (aproximado)
async function pdTarjetasPorCobrar() {
  try {
    const filas = await bajarRango("movimientos", "fecha", new Date(Date.now() - 27 * DIA_MS), new Date(Date.now() + DIA_MS), "fecha,tipo,medio,monto,neto,anulado");
    return filas.filter((m) => !m.anulado && m.tipo === "ingreso" && (m.medio === "credito" || (m.medio === "debito" && Date.now() - new Date(m.fecha) <= 5 * DIA_MS)))
      .reduce((s, m) => s + Number(m.neto ?? m.monto), 0);
  } catch { return null; }
}

// ---------- Las cuentas ----------
// Mercadería comprada, retiros y préstamos NO se restan de la ganancia
const pdNoResta = (categoria) => /mercader|proveedor/i.test(categoria) ? "Mercadería comprada" : /retiro/i.test(categoria) ? "Retiros de dueños" : null;

function pdSalidas(movs, desde, hasta) {
  const gastos = [], aparte = [];
  const anotar = (lista, nombre, monto, f, detalle = "", origen = "") => { if (f >= desde && f < hasta) lista.push({ nombre, monto: Number(monto) || 0, f, detalle, origen }); };
  movs.filter((m) => m.tipo === "egreso").forEach((m) => {
    const fuera = pdNoResta(m.categoria || "");
    anotar(fuera ? aparte : gastos, fuera || m.categoria || "Otro", m.monto, m.f, m.detalle, ORIGENES[m.medio] || m.medio);
  });
  // Lo que se pagó con los sobres (UTE, OSE, sueldos...) no pasa por la caja
  (sobresDatos.movs || []).filter((m) => m.tipo === "sale").forEach((m) => {
    const s = sobresDatos.sobres.find((x) => x.id === m.sobre_id);
    const f = new Date(m.fecha);
    if (s && esPrestamo(s)) anotar(aparte, "Cuotas de préstamo", m.monto, f, m.detalle, `Sobre ${s.nombre}`);
    else anotar(gastos, /^sueldo/i.test(m.detalle || "") ? "Sueldos" : `Sobre ${s?.nombre || ""}`.trim(), m.monto, f, m.detalle, `Sobre ${s?.nombre || ""}`.trim());
  });
  // Días trabajados que todavía no se pagaron
  (personal.jornadas || []).filter((j) => !j.pagado).forEach((j) => anotar(gastos, "Sueldos sin pagar", j.monto, new Date(j.fecha + "T12:00:00"), "", "sin pagar"));
  return { gastos, aparte };
}

const pdSuma = (lista, campo = "monto") => lista.reduce((s, x) => s + x[campo], 0);

function pdAgrupar(lista) {
  const g = {};
  lista.forEach((x) => (g[x.nombre] = (g[x.nombre] || 0) + x.monto));
  return Object.entries(g).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
}

// Lo vendido de cada producto, con el costo que tiene cargado hoy
function pdProductos(ventas) {
  const porId = new Map(productosCache.map((p) => [p.id, p]));
  const mapa = new Map();
  let importe = 0, costo = 0;
  for (const v of ventas) for (const it of v.items || []) {
    if (!it.producto_id) continue;
    const p = porId.get(it.producto_id);
    const cant = Number(it.cantidad) || 0, imp = Number(it.subtotal) || 0, c = Number(p?.costo) || 0;
    const fila = mapa.get(it.producto_id) || { nombre: p?.nombre || it.nombre || "—", p, cantidad: 0, importe: 0, ganancia: c > 0 ? 0 : null };
    fila.cantidad += cant; fila.importe += imp;
    if (c > 0) { fila.ganancia += imp - cant * c; importe += imp; costo += cant * c; }
    mapa.set(it.producto_id, fila);
  }
  return { filas: [...mapa.values()], importe, costo };
}

function pdCalcular(x) {
  const { r, fin, movs } = x;
  const cobradas = movs.filter(esVenta);
  // Lo que se llevan fiado también es venta: la mercadería salió ese día
  const fiadas = (fiadosDatos.movs || []).filter((m) => m.tipo === "cargo")
    .map((m) => ({ ...m, medio: "fiado", monto: Number(m.monto) || 0, descuento: 0, f: new Date(m.fecha) }));
  const todas = [...cobradas, ...fiadas];
  const entre = (a, b) => todas.filter((v) => v.f >= a && v.f < b);
  const ventas = entre(r.desde, r.hasta);
  const total = pdSuma(ventas);

  // Costo de la mercadería: se calcula con los productos que tienen costo y se
  // estima el resto con el mismo margen. Con poco dato, se usan los últimos 30 días.
  const prod = pdProductos(ventas);
  const v30 = entre(x.hace30, fin), prod30 = pdProductos(v30);
  const cobertura = total > 0 ? prod.importe / total : 0;
  let parteCosto = null, estimado30 = false;
  if (cobertura >= 0.2) parteCosto = prod.costo / prod.importe;
  else if (prod30.importe > 0) { parteCosto = prod30.costo / prod30.importe; estimado30 = true; }
  else if (prod.importe > 0) parteCosto = prod.costo / prod.importe;

  // Gastos: siempre los reales del período. El promedio de 30 días solo se usa
  // para la línea de "cuánto hay que vender" y para el "¿Y si...?".
  const primera = todas.length ? Math.min(...todas.map((v) => v.f.getTime())) : fin.getTime();
  const dias30 = Math.max(1, Math.min(30, Math.ceil((fin - pdDia(new Date(Math.max(primera, x.hace30.getTime())))) / DIA_MS)));
  const salidas30 = pdSalidas(movs, x.hace30, fin);
  const gastoDia = pdSuma(salidas30.gastos) / dias30;
  const salidas = pdSalidas(movs, r.desde, r.hasta);
  const fijo = pdSuma(salidas.gastos);

  const tarj = pdSuma(ventas, "descuento");
  const costo = parteCosto === null ? null : total * parteCosto;
  const queda = costo === null ? null : total - costo - tarj - fijo;
  const parteTarj30 = pdSuma(v30) > 0 ? pdSuma(v30, "descuento") / pdSuma(v30) : 0;
  const margen = parteCosto === null ? null : 1 - parteCosto - parteTarj30;
  const cubre = margen > 0 && gastoDia > 0 ? gastoDia / margen : null;

  // Comparación (solo si el período anterior tiene datos desde el principio)
  const antes = entre(x.antDesde, x.antFin);
  const completo = antes.length && Math.min(...antes.map((v) => v.f.getTime())) < x.antDesde.getTime() + DIA_MS;
  const anterior = completo ? pdSuma(antes) : 0;

  return { ...x, ventas, total, fiado: pdSuma(ventas.filter((v) => v.medio === "fiado")), tarj, costo, fijo, queda, parteCosto, parteTarj30, cobertura, estimado30, gastoDia, cubre, salidas, prod,
    porDia30: pdSuma(v30) / dias30, variacion: anterior > 0 ? Math.round((total / anterior - 1) * 100) : null };
}

// ---------- Dibujar ----------
const pdPlata = (n) => n === null ? "—" : (Math.round(n) < 0 ? "−" : "") + fmt(Math.abs(Math.round(n)));

function pdCabeceraInterior(estado = "") {
  const r = pdRango(pd.modo, pd.ancla);
  const enCurso = r.hasta > new Date();
  const nombre = (perfil?.nombre || "").trim().split(" ")[0];
  return `<div class="pd-saludo"><h2>${nombre ? `Hola, ${esc(nombre)}` : "Panel"}</h2>
      <div class="pd-fecha"><button type="button" data-pd="mover" data-v="-1" aria-label="Período anterior">‹</button>
        <strong>${esc(pdTitulo(r))}</strong>
        <button type="button" data-pd="mover" data-v="1" aria-label="Período siguiente" ${enCurso ? "disabled" : ""}>›</button>
        <span role="status">${estado}</span></div></div>
    <div class="pd-modos" role="group" aria-label="Período">${[["hoy", "Día"], ["semana", "7 días"], ["mes", "Mes"]].map(([k, t]) =>
      `<button type="button" data-pd="modo" data-v="${k}" aria-pressed="${pd.modo === k}">${t}</button>`).join("")}</div>
    <div class="pd-acciones"><button type="button" data-pd="actualizar">Actualizar</button><button type="button" data-pd="anterior">Volver al panel anterior</button></div>`;
}
const pdCabecera = () => `<header id="pd-cabecera" class="pd-cabecera">${pdCabeceraInterior()}</header>`;

function pdDibujar() {
  document.getElementById("panel-v2").innerHTML = pdCabecera() + `<div id="pd-cuerpo">
    <section id="pd-flujo" class="pd-caja pd-flujo" aria-label="Lo que entró y lo que salió"></section>
    <section id="pd-cuenta" class="pd-cuenta" aria-label="La cuenta de tu ganancia"></section>
    <section id="pd-grafico" class="pd-caja pd-grafico"></section>
    <div class="pd-dos"><section id="pd-avisos" class="pd-caja"></section><section id="pd-plata" class="pd-caja"></section></div>
    <div class="pd-dos pd-desparejo"><section id="pd-productos" class="pd-caja"></section><section id="pd-sim" class="pd-caja pd-sim"></section></div>
    <section id="pd-final" class="pd-caja pd-final"></section>
  </div>`;
  pdCuenta(); pdFlujo(); pdGrafico(); pdAvisos(); pdDondeEsta(); pdListas(); pdSimulador(); pdFinal();
}

function pdCuenta() {
  const d = pd.datos;
  const parte = (n) => n === null ? "Faltan costos" : d.total > 0 ? `$${Math.round((n / d.total) * 100).toString().replace("-", "−")} de cada $100` : "";
  const contra = { hoy: "el mismo día de la semana pasada", semana: "los 7 días anteriores", mes: "el mes anterior" }[pd.modo];
  const altura = d.r.hasta > d.fin && pd.modo !== "semana" ? " a esta altura" : "";
  const comp = d.variacion === null ? `${d.ventas.length} ventas` : d.variacion === 0 ? `Igual que ${contra}${altura}` : `${Math.abs(d.variacion)}% ${d.variacion > 0 ? "más" : "menos"} que ${contra}${altura}`;
  const pasos = [
    ["ventas", "Vendiste", pdPlata(d.total), comp],
    ["costo", "− Mercadería", pdPlata(d.costo), parte(d.costo)],
    ["tarj", "− Tarjetas", pdPlata(d.tarj), parte(d.tarj)],
    ["fijo", "− Gastos", pdPlata(d.fijo), pdSuma(d.salidas.aparte) > 0 ? `y ${fmt(Math.round(pdSuma(d.salidas.aparte)))} en compras y retiros` : parte(d.fijo)],
    ["queda", d.queda !== null && d.queda < 0 ? "= Perdés" : "= Te queda", pdPlata(d.queda), parte(d.queda)]
  ];
  const lista = (l) => l.map(([n, v]) => `${esc(n)} <strong>${fmt(Math.round(v))}</strong>`).join(" · ");
  const gastos = pdAgrupar(d.salidas.gastos), aparte = pdAgrupar(d.salidas.aparte);
  const cob = Math.round(d.cobertura * 100);
  const texto = {
    ventas: `Todo lo que cobraste${d.fiado > 0 ? `, más <strong>${fmt(Math.round(d.fiado))}</strong> que se llevaron fiado` : " y lo que se llevaron fiado"}. Los cobros de fiados viejos no se suman, porque esa venta ya se contó el día que se llevaron la mercadería.`,
    costo: d.costo === null
      ? "Todavía no se puede calcular: hacen falta ventas cobradas con el ticket y productos con el costo cargado."
      : `Lo que te costó lo que vendiste, no lo que les pagaste a los proveedores. ${d.estimado30 ? `En este período solo el ${cob}% de las ventas tiene productos con costo, así que se usó el margen de los últimos 30 días.` : `Se calculó con el <strong>${cob}%</strong> de las ventas, las que tienen producto y costo. El resto se estima con el mismo margen.`}`,
    tarj: "Lo que se quedan el débito, el crédito y MIDES, según los porcentajes que cargaste en la configuración de la Caja.",
    fijo: (gastos.length ? `Lo que se gastó ${pd.modo === "hoy" ? "este día" : "en este período"}: ${lista(gastos)}.` : `No hay gastos anotados ${pd.modo === "hoy" ? "este día" : "en este período"}.`) +
      (aparte.length ? ` Además salió plata que no se cuenta como gasto: ${lista(aparte)}. La mercadería ya se resta en su propio número, a medida que se vende.` : ""),
    queda: d.queda === null
      ? "Para saber tu ganancia hacen falta productos con el costo cargado y ventas cobradas con el ticket."
      : `${pdPlata(d.total)} de ventas, menos la mercadería, las tarjetas y los gastos.${d.queda >= 0 ? " De acá salen tus retiros, las cuotas de préstamos y lo que reinvertís." : " En este período los gastos fueron más que lo que dejaron las ventas."}${cob < 50 ? " Es aproximada: mejora cuanto más se cobra con el ticket." : ""}`
  }[pd.paso];
  const total = Math.max(d.total, (d.costo || 0) + d.tarj + d.fijo, 1);
  const tramos = d.costo === null || !d.total ? "" : `<div class="pd-tramos" aria-hidden="true">${[["costo", d.costo], ["tarj", d.tarj], ["fijo", d.fijo], ["queda", Math.max(0, d.queda)]].filter((t) => t[1] > 0)
    .map(([k, v]) => `<i style="width:${(v / total) * 100}%;background:${PD_COLORES[k]}" class="${pd.paso === k || pd.paso === "ventas" ? "" : "tenue"}"></i>`).join("")}</div>`;
  document.getElementById("pd-cuenta").innerHTML = `<h3>¿Cuánto ganaste?</h3><div class="pd-pasos">${pasos.map(([k, n, m, p]) => {
    const color = k === "queda" && d.queda < 0 ? "#fda4af" : PD_COLORES[k];
    return `<button type="button" data-pd="paso" data-v="${k}" aria-pressed="${pd.paso === k}" style="--c:${color}"><span>${n}</span><strong>${m}</strong><small>${esc(p)}</small></button>`;
  }).join("")}</div>${tramos}<p aria-live="polite">${texto}</p>`;
}

// ---------- El resumen: cuánto entró por cada medio, egresos de Caja y MISE, y cuánto hay ----------
const PD_MEDIOS = ["efectivo", "debito", "credito", "mides", "transferencia"]; // siempre se muestran, aunque estén en $0

// Efectivo en la caja: hoy, lo del turno abierto. Otro día (o sin turno), lo contado en el último cierre.
function pdEnCaja() {
  const d = pd.datos;
  if (d.r.hasta > new Date() && caja.turno) return { monto: resumenTurno(caja.turno).esperado, nota: "Efectivo del turno abierto, con el fondo incluido" };
  const ultimo = [...d.turnos].sort((a, b) => String(b.cerrado_en).localeCompare(String(a.cerrado_en)))[0];
  if (ultimo && ultimo.contado != null) return { monto: Number(ultimo.contado) || 0, nota: `Contado en el cierre de las ${horaCorta(ultimo.cerrado_en)}` };
  return { monto: null, nota: "No hay turno abierto ni cierres este día" };
}

function pdFlujo() {
  const d = pd.datos, dia = pd.modo === "hoy", pesos = (n) => fmt(Math.round(n));
  const ingresos = d.movs.filter((m) => m.tipo === "ingreso" && m.f >= d.r.desde && m.f < d.r.hasta);
  const medios = {};
  PD_MEDIOS.forEach((k) => (medios[k] = { n: 0, monto: 0, desc: 0 }));
  ingresos.forEach((m) => { const g = (medios[m.medio] = medios[m.medio] || { n: 0, monto: 0, desc: 0 }); g.n++; g.monto += m.monto; g.desc += m.descuento; });
  const cobros = pdSuma(ingresos.filter(esCobroFiado));
  const pagos = [...d.salidas.gastos.filter((g) => g.origen !== "sin pagar"), ...d.salidas.aparte].sort((a, b) => a.f - b.f);
  const grupo = (titulo, lista) => `<div class="pd-egresos"><h4>${titulo}</h4><strong class="pd-grande pd-salio">${pesos(pdSuma(lista))}</strong><div class="pd-lista-pagos">${
    (dia ? lista.map((p) => [p.nombre, [horaCorta(p.f), p.detalle].filter(Boolean).join(" · "), p.monto])
      : pdAgrupar(lista).map(([n, v]) => { const c = lista.filter((p) => p.nombre === n).length; return [n, `${c} pago${c === 1 ? "" : "s"}`, v]; }))
      .map(([n, nota, v]) => `<div class="pd-lugar"><span>${esc(n)}<small>${esc(nota)}</small></span><strong>${pesos(v)}</strong></div>`).join("") || `<p class="pd-nota">Sin egresos.</p>`}</div></div>`;
  const deSobres = pagos.filter((p) => p.origen.startsWith("Sobre"));
  const deMise = pagos.filter((p) => p.origen === ORIGENES.mise);
  const deCaja = pagos.filter((p) => !deSobres.includes(p) && !deMise.includes(p));
  const enCaja = dia ? pdEnCaja() : null, debito = medios.debito.monto;
  const notas = [cobros > 0 ? `Incluye ${pesos(cobros)} de cobros de fiado.` : "", d.fiado > 0 ? `Aparte se llevaron ${pesos(d.fiado)} fiado, que todavía no entró.` : ""].filter(Boolean).join(" ");
  document.getElementById("pd-flujo").innerHTML = `
    <div class="pd-entradas"><div class="pd-total"><h3>${dia ? "Entró en el día" : "Entró en el período"}</h3><strong class="pd-grande pd-entro">${pesos(pdSuma(ingresos))}</strong></div>
      <div class="pd-medios">${Object.entries(medios).map(([k, v]) => `<div style="--c:${colorMedio(k)}"><span>${esc(nombreMedio(k))}</span><strong>${pesos(v.monto)}</strong><small>${v.n} cobro${v.n === 1 ? "" : "s"}${v.desc > 0 ? `<br>te quedan ${pesos(v.monto - v.desc)}` : ""}</small></div>`).join("")}</div>
      ${notas ? `<p class="pd-nota">${notas}</p>` : ""}</div>
    ${dia ? `<div class="pd-hay"><div><span>Hay en caja</span><strong>${pdPlata(enCaja.monto)}</strong><small>${esc(enCaja.nota)}</small></div>
      <div><span>Caja + débito</span><strong>${enCaja.monto === null ? "—" : pesos(enCaja.monto + debito)}</strong><small>${enCaja.monto === null ? "Falta saber cuánto hay en caja" : `${pesos(enCaja.monto)} en caja + ${pesos(debito)} de débito del día`}</small></div></div>` : ""}
    <div class="pd-salidas">${grupo("Egresos de la Caja", deCaja)}${grupo("Egresos del MISE", deMise)}${deSobres.length ? grupo("Pagado con los sobres", deSobres) : ""}</div>`;
}

function pdColumnas() {
  const d = pd.datos, cols = [];
  if (pd.modo === "hoy") {
    const horas = d.ventas.map((v) => v.f.getHours());
    if (!horas.length) return [];
    const ultima = Math.max(...horas);
    for (let h = Math.min(...horas); h <= ultima; h++) cols.push({ corto: `${h} h`, largo: `De ${h} a ${h + 1} h`, ventas: d.ventas.filter((v) => v.f.getHours() === h) });
  } else {
    for (let f = new Date(d.r.desde); f < d.r.hasta; f = pdDia(f, 1)) {
      const sig = pdDia(f, 1);
      cols.push({ corto: pd.modo === "semana" ? `${DIAS_CORTOS[f.getDay()]} ${f.getDate()}` : String(f.getDate()), largo: `${DIAS[f.getDay()]} ${f.getDate()}/${f.getMonth() + 1}`,
        futuro: f > new Date(), desde: f, hasta: sig, ventas: d.ventas.filter((v) => v.f >= f && v.f < sig) });
    }
  }
  cols.forEach((c) => (c.total = pdSuma(c.ventas)));
  return cols;
}

function pdGrafico() {
  const d = pd.datos, cols = pdColumnas(), dia = pd.modo === "hoy";
  const cont = document.getElementById("pd-grafico");
  const titulo = dia ? "Cómo vino el día, hora por hora" : "Cuánto vendiste cada día";
  if (!cols.length || !d.total) { cont.innerHTML = `<div><h3>${titulo}</h3><p class="pd-nota">Todavía no hay ventas en este período.</p></div>`; return; }
  const max = Math.max(...cols.map((c) => c.total), dia ? 0 : d.cubre || 0) * 1.04;
  const mejor = cols.reduce((m, c, i) => (c.total > cols[m].total ? i : m), 0);
  const ultimo = cols.reduce((m, c, i) => (c.total > 0 ? i : m), 0);
  const elegida = pd.barra !== null && cols[pd.barra];
  const i = elegida ? pd.barra : dia ? -1 : ultimo; // en Día, sin elegir hora se ve el día entero
  const c = i < 0 ? { largo: "Todo el día", ventas: d.ventas, total: d.total } : cols[i];
  let acum = 0, horaCubre = null;
  if (dia && d.cubre) for (const x of cols) { acum += x.total; if (acum >= d.cubre) { horaCubre = x; break; } }
  const cubierto = horaCubre ? ` Entre las ${horaCubre.corto.replace(" h", "")} y la hora siguiente ya habías vendido lo necesario para un día promedio (${fmt(Math.round(d.cubre))}).` : d.cubre && dia ? ` En un día promedio necesitás vender ${fmt(Math.round(d.cubre))} para no perder.` : "";
  const nota = dia ? `Tocá una hora para ver solo esa hora; tocala de nuevo para volver al día entero.${cubierto}` : `Tocá un día para ver el detalle.${d.cubre ? ` La línea marca los <strong>${fmt(Math.round(d.cubre))}</strong> que necesitás vender por día para no perder.` : ""}`;

  const filas = [["Ventas hechas", String(c.ventas.length)], ["Cada venta, en promedio", c.ventas.length ? fmt(Math.round(c.total / c.ventas.length)) : "—"]];
  if (dia && i >= 0) filas.push(["Llevabas vendido", fmt(Math.round(pdSuma(cols.slice(0, i + 1), "total")))]);
  else if (!dia) {
    const pagos = pdSalidas(d.movs, c.desde, c.hasta);
    if (d.parteCosto !== null && c.total > 0) filas.unshift(["Te quedó (aprox.)", pdPlata(c.total * (1 - d.parteCosto) - pdSuma(c.ventas, "descuento") - pdSuma(pagos.gastos))]);
    const salio = pdSuma(pagos.gastos) + pdSuma(pagos.aparte);
    if (salio > 0) filas.push(["Pagos de ese día", fmt(Math.round(salio))]);
  }
  const medios = {};
  c.ventas.forEach((v) => (medios[v.medio] = (medios[v.medio] || 0) + v.monto));
  Object.entries(medios).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => filas.push([k === "fiado" ? "Fiado" : nombreMedio(k), fmt(Math.round(v))]));
  const frase = i < 0 ? `La hora más fuerte fue de ${cols[mejor].corto.replace(" h", "")} a ${parseInt(cols[mejor].corto, 10) + 1} h` : i === mejor ? (dia ? "Fue la hora más fuerte" : "El mejor día de este período") : dia ? `${Math.round((c.total / d.total) * 100)}% de lo vendido en el día`
    : d.cubre && c.total ? (c.total >= d.cubre ? `${fmt(Math.round(c.total - d.cubre))} más de lo necesario` : `Faltaron ${fmt(Math.round(d.cubre - c.total))} para cubrir los gastos`) : "";

  cont.innerHTML = `<div class="pd-izq"><h3>${titulo}</h3><p class="pd-nota">${nota}</p>
      <div class="pd-barras">${cols.map((x, n) => `<button type="button" data-pd="barra" data-v="${n}" aria-pressed="${n === i}" aria-label="${esc(x.largo)}: ${fmt(Math.round(x.total))}" ${x.futuro ? "disabled" : ""}><i style="height:${x.total > 0 ? Math.max(1.5, (x.total / max) * 100) : 0}%"></i></button>`).join("")}
        ${!dia && d.cubre ? `<div class="pd-linea" style="bottom:${(d.cubre / max) * 100}%"></div>` : ""}</div>
      <div class="pd-ejes${pd.modo === "mes" ? " muchos" : ""}">${cols.map((x, n) => `<span class="${n === i ? "elegido" : ""}">${esc(x.corto)}</span>`).join("")}</div></div>
    <div class="pd-detalle" aria-live="polite"><h4>${esc(c.largo)}</h4><strong class="pd-grande">${fmt(Math.round(c.total))}</strong><p>${frase}</p>
      ${filas.map(([n, v]) => `<div class="pd-fila"><span>${esc(n)}</span><strong>${v}</strong></div>`).join("")}</div>`;
}

// ---------- Para resolver ----------
function pdListosHoy() {
  const g = leerJSONGuardado(CLAVE_PANEL_LISTOS);
  return g && g.dia === isoDia(new Date()) ? g.claves : [];
}

function pdProductosPocoMargen() {
  return productosCache.map((p) => ({ p, m: Number(p.costo) > 0 && Number(p.precio_venta) > 0 ? 1 - Number(p.costo) / Number(p.precio_venta) : null }))
    .filter((x) => x.m !== null && x.m < 0.1).sort((a, b) => a.m - b.m);
}

function pdAvisos() {
  const d = pd.datos;
  const bajos = productosCache.filter((p) => Number(p.stock_minimo) > 0 && Number(p.stock) <= Number(p.stock_minimo));
  const vencen = productosCache.map((p) => ({ p, n: diasHastaVencimiento(p.vencimiento) })).filter((x) => x.n !== null && x.n <= 7).sort((a, b) => a.n - b.n);
  const viejos = (fiadosDatos.clientes || []).map((c) => ({ c, saldo: saldoCliente(c.id), desde: deudaDesde(c.id) }))
    .filter((x) => x.saldo > 0.005 && x.desde && Date.now() - new Date(x.desde) > 15 * DIA_MS).sort((a, b) => b.saldo - a.saldo);
  const flojos = pdProductosPocoMargen();
  const sinCostoV = d.prod.filas.filter((f) => f.ganancia === null).sort((a, b) => b.importe - a.importe);
  const cierres = (d.cierres7 || []).filter((t) => Math.abs(Number(t.diferencia) || 0) >= 50);
  const cuando = (n) => n < 0 ? "ya venció" : n === 0 ? "vence hoy" : n === 1 ? "vence mañana" : `vence en ${n} días`;
  const base = [
    ["stock", bajos, "Con poco stock", (p) => `${p.nombre}: quedan ${formatoCantidad(p.stock, p)}`, "Ver productos", "bajo-stock"],
    ["margen", flojos, "Casi sin ganancia", (x) => `${x.p.nombre}: ${x.m < 0 ? `perdés $${Math.round(-x.m * 100)}` : `te quedan $${Math.round(x.m * 100)}`} de cada $100`, null],
    ["vence", vencen, "Vencen en 7 días", (x) => `${x.p.nombre}: ${cuando(x.n)}`, "Ver productos", "por-vencer"],
    ["fiado", viejos, "Fiados de más de 15 días", (x) => `${x.c.nombre} debe ${fmt(x.saldo)}`, "Ir a la Caja", "caja"],
    ["cierre", cierres, "Cierres con diferencia esta semana", (t) => `${fechaHora(t.cerrado_en)}, ${t.cerrado_por_nombre || ""}: ${Number(t.diferencia) < 0 ? "faltaron" : "sobraron"} ${fmt(Math.abs(t.diferencia))}`, null],
    ["costo", sinCostoV, "Se vendieron sin costo cargado", (f) => f.nombre, "Ver productos", "sin-costo"]
  ].filter((a) => a[1].length);
  const listos = pdListosHoy();
  const quedan = base.filter((a) => !listos.includes(a[0])).length;
  document.getElementById("pd-avisos").innerHTML = `<h3>Para resolver</h3><p class="pd-nota" role="status">${!base.length ? "No hay nada pendiente." : quedan ? `${quedan === 1 ? "Queda 1 aviso" : `Quedan ${quedan} avisos`}. Tocá uno para ver el detalle.` : "Todo revisado por hoy."}</p>` +
    base.map(([k, lista, titulo, linea, boton, destino]) => {
      const abierto = pd.abierto === k, listo = listos.includes(k);
      return `<div class="pd-aviso${listo ? " listo" : ""}"><button type="button" class="pd-aviso-boton" data-pd="aviso" data-v="${k}" aria-expanded="${abierto}"><b>${lista.length}</b><span>${titulo}</span><em>${abierto ? "Cerrar" : "Ver"}</em></button>
        ${abierto ? `<div class="pd-aviso-detalle"><ul>${lista.slice(0, 8).map((x) => `<li>${esc(linea(x))}</li>`).join("")}</ul>${lista.length > 8 ? `<p>y ${lista.length - 8} más</p>` : ""}
          <div>${boton ? `<button type="button" class="pd-boton" data-pd="ir" data-v="${destino}">${boton}</button>` : ""}<button type="button" class="pd-boton claro" data-pd="listo" data-v="${k}">${listo ? "Volver a pendiente" : "Listo por hoy"}</button></div></div>` : ""}</div>`;
    }).join("");
}

// ---------- Dónde está tu plata ----------
function pdDondeEsta() {
  const conStock = productosCache.filter((p) => Number(p.stock) > 0);
  const sinC = conStock.filter((p) => !(Number(p.costo) > 0)).length;
  const deudas = (fiadosDatos.clientes || []).map((c) => saldoCliente(c.id)).filter((s) => s > 0.005);
  const filas = [["Mercadería, a precio de costo", sinC ? `${sinC === 1 ? "Hay 1 producto" : `Hay ${sinC} productos`} sin costo cargado, no se ${sinC === 1 ? "suma" : "suman"}` : "Todo lo que hay en stock", conStock.reduce((s, p) => s + Number(p.stock) * (Number(p.costo) || 0), 0), "#1d4ed8"],
    ["Tarjetas por cobrar", "Aproximado: crédito 27 días, débito 5", pd.datos.tarjetas, "#7c3aed"],
    ["En la caja", caja.turno ? "Efectivo del turno abierto" : "No hay turno abierto", caja.turno ? resumenTurno(caja.turno).esperado : null, "#16a34a"],
    ["Fiados", deudas.length ? `Te ${deudas.length === 1 ? "debe 1 cliente" : `deben ${deudas.length} clientes`}` : "Nadie debe nada", deudas.reduce((s, x) => s + x, 0), "#d97706"]];
  if (sobresDisponibles()) sobresActivos().forEach((s) => filas.push([`Sobre ${s.nombre}`, esPrestamo(s) ? `Faltan ${fmt(Math.max(0, Number(s.meta_total) - pagadoDeSobre(s.id)))} de la deuda` : "Plata separada", saldoSobre(s.id), "#0891b2"]));
  const total = filas.reduce((s, f) => s + (f[2] || 0), 0);
  document.getElementById("pd-plata").innerHTML = `<h3>Dónde está tu plata ahora</h3><strong class="pd-grande">${pdPlata(total)}</strong><p class="pd-nota">Entre mercadería, efectivo y lo que te deben</p>
    <div class="pd-tramos chico" aria-hidden="true">${filas.filter((f) => f[2] > 0).map((f) => `<i style="flex:${f[2]} 1 0;background:${f[3]}"></i>`).join("")}</div>
    ${filas.map(([n, s, v, c]) => `<div class="pd-lugar"><i style="background:${c}"></i><span>${esc(n)}<small>${esc(s)}</small></span><strong>${pdPlata(v)}</strong></div>`).join("")}`;
}

// ---------- Productos ----------
function pdListas() {
  const d = pd.datos, filas = d.prod.filas;
  const cant = (f) => formatoCantidad(f.cantidad, f.p);
  const gan = (f) => f.ganancia === null ? "sin costo" : pdPlata(f.ganancia);
  let quietos = null;
  const ultimas = d.det?.ultimas || {}, fechas = Object.values(ultimas).map((f) => new Date(f).getTime()), hace30 = Date.now() - 30 * DIA_MS;
  if (fechas.length && Math.min(...fechas) <= hace30) {
    quietos = productosCache.filter((p) => Number(p.stock) > 0 && (!p.creado_en || new Date(p.creado_en).getTime() < hace30) && (!ultimas[p.id] || new Date(ultimas[p.id]).getTime() < hace30))
      .map((p) => ({ p, v: Number(p.stock) * (Number(p.costo) || 0) })).sort((a, b) => b.v - a.v);
  }
  const listas = {
    ganan: ["Más ganancia", "Los que más plata te dejan. Que no falten nunca.", ["Vendidos", "Te dejaron"], filas.filter((f) => f.ganancia !== null).sort((a, b) => b.ganancia - a.ganancia).map((f) => [f.nombre, cant(f), gan(f)]), "Aparecen cuando se cobran productos con el ticket y tienen el costo cargado."],
    venden: ["Más vendidos", "En los que más plata entra, aunque no siempre sean los que más dejan.", ["Vendido", "Te dejaron"], [...filas].sort((a, b) => b.importe - a.importe).map((f) => [f.nombre, fmt(Math.round(f.importe)), gan(f)]), "Aparecen cuando se cobra con el ticket."],
    margen: ["Casi sin ganancia", "Te queda menos de $10 de cada $100. Revisá el precio.", ["Precio", "De cada $100"], pdProductosPocoMargen().map((x) => [x.p.nombre, fmt(x.p.precio_venta), pdPlata(x.m * 100)]), "Ningún producto está tan justo."],
    quietos: ["No se mueven", quietos?.length ? `Más de 30 días sin venderse. Plata parada: ${fmt(Math.round(quietos.reduce((s, x) => s + x.v, 0)))}.` : "Más de 30 días sin venderse.", ["Quedan", "Plata parada"], (quietos || []).map((x) => [x.p.nombre, formatoCantidad(x.p.stock, x.p), fmt(Math.round(x.v))]),
      quietos ? "Todo se vendió en los últimos 30 días." : `Se va a poder ver cuando el ticket lleve 30 días en uso${fechas.length ? `, desde el ${new Date(Math.min(...fechas) + 30 * DIA_MS).toLocaleDateString("es-UY")}` : ""}.`]
  };
  const [, nota, cols, datos, vacio] = listas[pd.lista];
  document.getElementById("pd-productos").innerHTML = `<h3>Tus productos</h3><div class="pd-chips" role="group" aria-label="Qué productos ver">${Object.keys(listas).map((k) => `<button type="button" data-pd="lista" data-v="${k}" aria-pressed="${pd.lista === k}">${listas[k][0]}</button>`).join("")}</div>
    <p class="pd-nota">${nota}</p>${datos.length ? `<table class="pd-tabla"><thead><tr><th>Producto</th><th>${cols[0]}</th><th>${cols[1]}</th></tr></thead><tbody>${datos.slice(0, 8).map((f) => `<tr><td>${esc(f[0])}</td><td>${esc(f[1])}</td><td>${esc(f[2])}</td></tr>`).join("")}</tbody></table>` : `<p class="pd-vacio">${vacio}</p>`}`;
}

// ---------- ¿Y si...? ----------
function pdGananciaMes(s) {
  const d = pd.datos, base = d.porDia30 * 30 * (1 + s.ventas / 100), cobrado = base * (1 + s.precio / 100);
  return cobrado - base * d.parteCosto - cobrado * d.parteTarj30 - d.gastoDia * 30 * (1 - s.gastos / 100);
}

function pdSimulador() {
  const cont = document.getElementById("pd-sim");
  if (pd.datos.parteCosto === null || !pd.datos.porDia30) { cont.innerHTML = `<h3>¿Y si…?</h3><p class="pd-nota">Se activa cuando haya ventas con productos que tengan el costo cargado.</p>`; return; }
  const control = (k, nombre, max) => `<label><span>${nombre}<b id="pd-sim-${k}"></b></span><input type="range" min="0" max="${max}" step="1" value="${pd.sim[k]}" data-sim="${k}"></label>`;
  cont.innerHTML = `<h3>¿Y si…?</h3><p class="pd-nota">Mové las barras y mirá tu ganancia en un mes de 30 días, según tus últimos 30</p>
    <div aria-live="polite"><strong class="pd-grande" id="pd-sim-total"></strong><p id="pd-sim-dif"></p></div>
    ${control("ventas", "Vendo más", 30)}${control("precio", "Subo los precios", 10)}${control("gastos", "Bajo los gastos", 30)}
    <button type="button" class="pd-boton claro" data-pd="sim-volver">Volver a como está hoy</button>`;
  pdSimTextos();
}

function pdSimTextos() {
  const total = pdGananciaMes(pd.sim), dif = Math.round(total - pdGananciaMes({ ventas: 0, precio: 0, gastos: 0 }));
  document.getElementById("pd-sim-total").textContent = pdPlata(total);
  document.getElementById("pd-sim-dif").textContent = dif ? `${pdPlata(dif)} más por mes${pd.sim.precio ? ", si vendés la misma cantidad" : ""}` : "Así cerrarías si todo sigue igual";
  Object.keys(pd.sim).forEach((k) => (document.getElementById(`pd-sim-${k}`).textContent = pd.sim[k] ? `${k === "gastos" ? "−" : "+"}${pd.sim[k]}%` : "igual"));
}

// ---------- Cómo pagan, a qué hora y quién vendió ----------
function pdFinal() {
  const d = pd.datos;
  const juntar = (clave) => { const g = {}; d.ventas.forEach((v) => { const k = clave(v); g[k] = (g[k] || 0) + v.monto; }); return Object.entries(g); };
  const grupo = (titulo, nota, filas, color, pie) => {
    const max = Math.max(1, ...filas.map((f) => f[2]));
    return `<div><h3>${titulo}</h3><p class="pd-nota">${nota}</p>${filas.length ? filas.map(([n, t, v]) => `<div class="pd-medida"><span>${esc(n)}<strong>${t}</strong></span><div><i style="width:${(v / max) * 100}%;background:${color}"></i></div></div>`).join("") : `<p class="pd-vacio">Sin ventas.</p>`}<p>${pie}</p></div>`;
  };
  const orden = (a, b) => b[1] - a[1];
  const franja = (h) => h < 6 ? "Madrugada, 0 a 6 h" : h < 10 ? "6 a 10 h" : h < 14 ? "10 a 14 h" : h < 18 ? "14 a 18 h" : "18 a 24 h";
  const dif = d.turnos.reduce((s, t) => s + (Number(t.diferencia) || 0), 0), conDif = d.turnos.filter((t) => Math.abs(Number(t.diferencia) || 0) > 0.005).length;
  const cancelados = (fiadosDatos.movs || []).filter((m) => m.tipo === "cancelado" && new Date(m.fecha) >= d.r.desde && new Date(m.fecha) < d.r.hasta);
  const cobros = d.movs.filter((m) => esCobroFiado(m) && m.f >= d.r.desde && m.f < d.r.hasta);
  document.getElementById("pd-final").innerHTML =
    grupo("Cómo te pagan", "De cada $100 vendidos", juntar((v) => v.medio).sort(orden).map(([k, v]) => [k === "fiado" ? "Fiado" : nombreMedio(k), `$${Math.round((v / d.total) * 100)}`, v]), "#1d4ed8", cobros.length ? `Además cobraste ${fmt(Math.round(pdSuma(cobros)))} de fiados anteriores.` : "") +
    grupo("A qué hora se vende", "Total del período", juntar((v) => franja(v.f.getHours())).sort(orden).map(([k, v]) => [k, fmt(Math.round(v)), v]), "#7c3aed", "") +
    grupo("Quién vendió", "Total del período", juntar((v) => v.usuario_nombre || "Sin nombre").sort(orden).map(([k, v]) => [k, fmt(Math.round(v)), v]), "#15803d",
      `${d.turnos.length} cierres de caja, ${conDif} con diferencia${conDif ? `. En total ${dif < 0 ? `faltan ${fmt(-dif)}` : dif > 0 ? `sobran ${fmt(dif)}` : "se compensan"}` : ""}.${cancelados.length ? ` Fiados cancelados sin cobrar: ${fmt(Math.round(cancelados.reduce((s, m) => s + Number(m.monto), 0)))}.` : ""}`);
}

// ---------- Toques ----------
document.getElementById("panel-v2").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pd]");
  if (!b) return;
  const { pd: accion, v } = b.dataset;
  const hacer = {
    modo: () => { pd.modo = v; pd.ancla = new Date(); pd.barra = null; cargarPanelDueno(); },
    mover: () => pdMover(Number(v)),
    actualizar: () => cargarPanelDueno(),
    anterior: () => elegirPanel(true),
    paso: () => { pd.paso = v; pdCuenta(); },
    barra: () => { pd.barra = pd.modo === "hoy" && pd.barra === Number(v) ? null : Number(v); pdGrafico(); },
    aviso: () => { pd.abierto = pd.abierto === v ? null : v; pdAvisos(); },
    listo: () => {
      const l = pdListosHoy();
      localStorage.setItem(CLAVE_PANEL_LISTOS, JSON.stringify({ dia: isoDia(new Date()), claves: l.includes(v) ? l.filter((x) => x !== v) : [...l, v] }));
      pd.abierto = null; pdAvisos();
    },
    ir: () => (v === "caja" ? document.querySelector('.pestana[data-vista="caja"]')?.click() : irAProductosConFiltro(v)),
    lista: () => { pd.lista = v; pdListas(); },
    "sim-volver": () => { pd.sim = { ventas: 0, precio: 0, gastos: 0 }; pdSimulador(); }
  }[accion];
  if (!hacer) return;
  hacer();
  // Al redibujar se pierde el foco del teclado: se devuelve al mismo botón
  document.querySelector(`#panel-v2 [data-pd="${accion}"]${v === undefined ? "" : `[data-v="${v}"]`}`)?.focus({ preventScroll: true });
});
document.getElementById("panel-v2").addEventListener("input", (e) => {
  if (!e.target.dataset.sim) return;
  pd.sim[e.target.dataset.sim] = Number(e.target.value);
  pdSimTextos();
});
document.getElementById("btn-panel-v2").addEventListener("click", () => elegirPanel(false));
