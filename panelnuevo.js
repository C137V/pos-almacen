// ==========================================
// PANEL NUEVO (solo el dueño)
// 1. Para atender · 2. ¿Estoy ganando plata? · 3. Dónde está la plata
// 4. En qué se va la plata. Usa el mismo período que el gráfico de ventas.
// Datos: script 20 (panel_detalle) + productos, fiados y caja de este aparato.
// ==========================================
let panelNuevoPedido = 0;

function irAProductosConFiltro(filtro) {
  document.querySelector('.pestana[data-vista="productos"]')?.click();
  setTimeout(() => document.querySelector(`.filtro-btn[data-filtro="${filtro}"]`)?.click(), 50);
}

// ---------- 1. Para atender ----------
async function avisosPanel() {
  const bajos = productosCache.filter((p) => Number(p.stock_minimo) > 0 && Number(p.stock) <= Number(p.stock_minimo));
  const vencen = productosCache.filter((p) => { const d = diasHastaVencimiento(p.vencimiento); return d !== null && d <= 7; });
  const viejos = (fiadosDatos.clientes || [])
    .map((c) => ({ c, saldo: saldoCliente(c.id), desde: deudaDesde(c.id) }))
    .filter((x) => x.saldo > 0.005 && x.desde && Date.now() - new Date(x.desde).getTime() > 15 * 86400000)
    .sort((a, b) => b.saldo - a.saldo);

  let cierres = null;
  try {
    const desde = new Date(Date.now() - 7 * 86400000).toISOString();
    const r = await fetch(`${SUPABASE_URL}/rest/v1/turnos?select=cerrado_por_nombre,diferencia,cerrado_en&estado=eq.cerrado&cerrado_en=gte.${encodeURIComponent(desde)}`, { headers: headersSupabase() });
    if (r.ok) cierres = (await r.json()).filter((t) => Math.abs(Number(t.diferencia) || 0) >= 50);
  } catch {}

  const nombres = (lista, f) => lista.slice(0, 3).map(f).join(", ") + (lista.length > 3 ? ` y ${lista.length - 3} más` : "");
  const tarjeta = (n, color, titulo, detalle, accion) => `
    <button type="button" class="aviso-panel${accion === "por-vencer" && n > 0 ? " late" : ""}" data-accion="${accion}">
      <strong style="color:${n ? color : "#16a34a"}">${n}</strong>
      <span class="aviso-titulo">${titulo}</span>
      <span class="aviso-detalle">${detalle}</span>
    </button>`;
  return `<section class="panel-seccion">
    <h3 class="titulo-seccion">Para atender</h3>
    <div class="avisos-panel">
      ${tarjeta(bajos.length, "#e11d48", "Con poco stock", bajos.length ? esc(nombres(bajos, (p) => p.nombre)) + " · <u>ver</u>" : "Todo con stock", "bajo-stock")}
      ${tarjeta(vencen.length, "#d97706", "Vencen en 7 días", vencen.length ? esc(nombres(vencen, (p) => p.nombre)) + " · <u>ver</u>" : "Nada por vencer", "por-vencer")}
      ${tarjeta(viejos.length, "#d97706", "Fiados de más de 15 días", viejos.length ? esc(nombres(viejos, (x) => `${x.c.nombre} ${fmt(x.saldo)}`)) : "Nadie atrasado", "fiados")}
      ${tarjeta(cierres ? cierres.length : "–", "#e11d48", "Cierres con diferencia (7 días)", cierres === null ? "Sin conexión" : cierres.length ? esc(nombres(cierres, (t) => `${t.cerrado_por_nombre || ""} ${Number(t.diferencia) > 0 ? "+" : ""}${fmt(t.diferencia)}`)) : "Todo cuadró", "cierres")}
    </div>
  </section>`;
}

// ---------- 2. ¿Estoy ganando plata? ----------
async function traerDetalle(r) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/panel_detalle`, {
    method: "POST",
    headers: headersSupabase({ "Content-Type": "application/json" }),
    body: JSON.stringify({ desde: r.desde.toISOString(), hasta: r.hasta.toISOString() })
  });
  if (resp.status === 404) return null; // falta el script 20
  if (!resp.ok) await lanzarErrorRespuesta(resp, "Error leyendo el panel");
  return resp.json();
}

function seccionGanancia(det, nombrePeriodo) {
  if (!det) return `<section class="panel-seccion"><p class="ayuda-panel">Para ver ganancia y más vendidos, corré el script <strong>20_panel_nuevo.sql</strong> en Supabase.</p></section>`;
  const porId = new Map(productosCache.map((p) => [p.id, p]));
  const filas = det.productos.map((x) => {
    const p = porId.get(x.producto_id);
    const costo = p ? Number(p.costo) || 0 : 0;
    const ganancia = costo > 0 ? Number(x.importe) - Number(x.cantidad) * costo : null;
    return { ...x, p, ganancia, porKilo: p?.venta_por_peso };
  });
  const conCosto = filas.filter((f) => f.ganancia !== null);
  const ganancia = conCosto.reduce((s, f) => s + f.ganancia, 0);
  const sinCosto = filas.filter((f) => f.ganancia === null).length;
  const pctDetalle = det.ventas_total > 0 ? Math.round((det.ventas_con_productos / det.ventas_total) * 100) : 0;
  const top = [...filas].sort((a, b) => b.importe - a.importe).slice(0, 8);
  const cant = (f) => f.porKilo ? `${Number(f.cantidad).toLocaleString("es-UY", { maximumFractionDigits: 2 })} kg` : Number(f.cantidad).toLocaleString("es-UY", { maximumFractionDigits: 2 });

  // Lo que no se mueve: hay stock y no se vendió en 30 días (recién cuando el ticket lleva 30 días en uso)
  const ultimas = det.ultimas || {};
  const fechas = Object.values(ultimas).map((f) => new Date(f).getTime());
  const inicioTicket = fechas.length ? Math.min(...fechas) : null;
  const hace30 = Date.now() - 30 * 86400000;
  let quietos = null;
  if (inicioTicket && inicioTicket <= hace30) {
    quietos = productosCache
      .filter((p) => Number(p.stock) > 0 && (!p.creado_en || new Date(p.creado_en).getTime() < hace30))
      .filter((p) => !ultimas[p.id] || new Date(ultimas[p.id]).getTime() < hace30)
      .map((p) => ({ p, parado: Number(p.stock) * (Number(p.costo) || 0) }))
      .sort((a, b) => b.parado - a.parado);
  }
  const totalQuieto = quietos ? quietos.reduce((s, x) => s + x.parado, 0) : 0;

  return `<section class="panel-seccion">
    <h3 class="titulo-seccion">¿Estoy ganando plata? <small>${esc(nombrePeriodo)}</small></h3>
    <div class="ganancia-grid">
      <div class="panel-caja ganancia-destacada">
        <span>Ganancia en productos</span>
        <strong>${conCosto.length ? fmt(Math.round(ganancia)) : "—"}</strong>
        <small>sobre el ${pctDetalle}% de las ventas (las hechas con el ticket)${sinCosto ? ` · ${sinCosto} producto${sinCosto === 1 ? "" : "s"} sin costo cargado` : ""}</small>
        ${pctDetalle < 50 ? `<p class="consejo">💡 Para que sea más exacta, cobrá escaneando o con los botones rápidos en vez de por monto.</p>` : ""}
      </div>
      <div class="panel-caja">
        <h4>🏆 Más vendidos</h4>
        ${top.length ? `<table class="tabla-panel"><tr><th>Producto</th><th>Cant.</th><th>Vendido</th><th>Ganancia</th></tr>
          ${top.map((f) => `<tr><td>${esc(f.p?.nombre || f.nombre || "—")}</td><td>${cant(f)}</td><td>${fmt(Math.round(f.importe))}</td>
            <td class="verde">${f.ganancia === null ? '<span class="item-sub">sin costo</span>' : fmt(Math.round(f.ganancia))}</td></tr>`).join("")}
        </table>` : `<p class="ayuda-panel">Todavía no hay ventas con productos en este período. Aparecen cuando se cobra con el ticket.</p>`}
      </div>
      <div class="panel-caja">
        <h4>🐌 No se mueven <small>(30 días sin venderse)</small></h4>
        ${quietos === null
          ? `<p class="ayuda-panel">Se va a poder ver cuando el ticket lleve 30 días en uso${inicioTicket ? ` (desde el ${new Date(inicioTicket + 30 * 86400000).toLocaleDateString("es-UY")})` : ""}.</p>`
          : quietos.length
            ? `<table class="tabla-panel">${quietos.slice(0, 6).map((x) => `<tr><td>${esc(x.p.nombre)}</td><td>${esc(formatoCantidad(x.p.stock, x.p))}</td><td>${fmt(Math.round(x.parado))}</td></tr>`).join("")}</table>
               <p class="ayuda-panel">Plata parada: <strong class="ambar">${fmt(Math.round(totalQuieto))}</strong>${quietos.length > 6 ? ` · ${quietos.length} productos` : ""}</p>`
            : `<p class="ayuda-panel">Todo se vendió en los últimos 30 días. 👍</p>`}
      </div>
    </div>
  </section>`;
}

// ---------- 3. Dónde está la plata ----------
async function seccionPlata() {
  const conStock = productosCache.filter((p) => Number(p.stock) > 0);
  const mercaderia = conStock.reduce((s, p) => s + Number(p.stock) * (Number(p.costo) || 0), 0);
  const sinCosto = conStock.filter((p) => !(Number(p.costo) > 0)).length;
  const fiados = (fiadosDatos.clientes || []).map((c) => saldoCliente(c.id)).filter((x) => x > 0.005);
  const enCaja = caja.turno ? resumenTurno(caja.turno).esperado : null;

  // Tarjetas: crédito tarda hasta 27 días y débito hasta 5 en depositarse (aproximado)
  let tarjetas = null;
  try {
    const desde = new Date(Date.now() - 27 * 86400000).toISOString();
    const r = await fetch(`${SUPABASE_URL}/rest/v1/movimientos?select=medio,neto,monto,fecha&tipo=eq.ingreso&anulado=eq.false&medio=in.(credito,debito)&fecha=gte.${encodeURIComponent(desde)}&limit=5000`, { headers: headersSupabase() });
    if (r.ok) {
      const hace5 = Date.now() - 5 * 86400000;
      tarjetas = (await r.json())
        .filter((m) => m.medio === "credito" || new Date(m.fecha).getTime() >= hace5)
        .reduce((s, m) => s + Number(m.neto ?? m.monto), 0);
    }
  } catch {}

  const fila = (t, v, extra = "", clase = "") => `<div class="fila-plata"><span>${t}${extra ? ` <small>${extra}</small>` : ""}</span><strong class="${clase}">${v}</strong></div>`;
  return `<div class="panel-caja">
    <h4>💰 Dónde está tu plata</h4>
    ${fila("Mercadería en stock", fmt(Math.round(mercaderia)), `a costo${sinCosto ? ` · ${sinCosto} sin costo` : ""}`)}
    ${fila("Por cobrar de tarjetas", tarjetas === null ? "—" : fmt(Math.round(tarjetas)), "aprox., crédito 27 días y débito 5")}
    ${fila("Fiados en la calle", fmt(Math.round(fiados.reduce((s, x) => s + x, 0))), `${fiados.length} cliente${fiados.length === 1 ? "" : "s"}`, "ambar")}
    ${fila("En caja ahora", enCaja === null ? "Sin turno" : fmt(Math.round(enCaja)), "efectivo")}
    ${typeof sobresDisponibles === "function" && sobresDisponibles() ? sobresActivos().map((s) => fila(`💼 ${esc(s.nombre)}`, fmt(Math.round(saldoSobre(s.id))),
      esPrestamo(s) ? `faltan ${fmt(Math.max(0, Number(s.meta_total) - pagadoDeSobre(s.id)))} de la deuda` : "sobre")).join("") : ""}
  </div>`;
}

// ---------- 4. En qué se va la plata ----------
function seccionGastos(det) {
  if (!det) return "";
  const max = Math.max(1, ...det.gastos.map((g) => Number(g.total)));
  return `<div class="panel-caja">
    <h4>📉 En qué se va la plata</h4>
    ${det.gastos.length
      ? det.gastos.slice(0, 8).map((g) => `<div class="fila-gasto"><span>${esc(g.categoria)}</span>
          <div class="barra-gasto"><i style="width:${(Number(g.total) / max) * 100}%"></i></div><strong>${fmt(Math.round(g.total))}</strong></div>`).join("")
      : `<p class="ayuda-panel">No hubo gastos en este período.</p>`}
  </div>`;
}

async function cargarPanelNuevo(r, modo) {
  const cont = document.getElementById("panel-resumen");
  if (!cont || !permisos.dueno) return;
  const pedido = ++panelNuevoPedido;
  const nombrePeriodo = { semana: "esta semana", mes: "este mes", año: "este año" }[modo] || "";
  const titulo = tituloRango(modo, r);
  try {
    const [avisos, det, plata] = await Promise.all([avisosPanel(), traerDetalle(r).catch(() => null), seccionPlata()]);
    if (pedido !== panelNuevoPedido) return; // llegó otro pedido más nuevo
    const contAvisos = document.getElementById("panel-resumen-avisos");
    contAvisos.innerHTML = avisos;
    cont.innerHTML = seccionGanancia(det, titulo || nombrePeriodo) +
      `<section class="panel-seccion"><div class="plata-grid">${plata}${seccionGastos(det)}</div></section>`;
    contAvisos.querySelectorAll(".aviso-panel").forEach((b) => b.addEventListener("click", () => {
      const a = b.dataset.accion;
      if (a === "bajo-stock" || a === "por-vencer") irAProductosConFiltro(a);
      else if (a === "fiados") document.querySelector('.pestana[data-vista="caja"]')?.click();
      else document.getElementById("panel-contenido-detalle")?.setAttribute("open", "");
    }));
  } catch (err) {
    cont.innerHTML = `<p class="ayuda-panel">No se pudo cargar el resumen: ${esc(err.message || "")}</p>`;
  }
}
