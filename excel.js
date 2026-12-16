// ==========================================
// RESPALDO Y CARGA DESDE EXCEL
// Lee y escribe archivos .xlsx sin librerías externas (funciona sin internet).
// (Usa funciones y datos de app.js y proveedores.js)
// ==========================================

// ---------- ZIP (un .xlsx es un .zip con archivos XML adentro) ----------
const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = TABLA_CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// archivos: [{ nombre: "xl/workbook.xml", texto: "..." }]
function crearZip(archivos) {
  const enc = new TextEncoder();
  const partes = [];
  const central = [];
  let offset = 0;
  let tamCentral = 0;
  const FECHA_DOS = 0x21; // 01/01/1980

  for (const a of archivos) {
    const nombre = enc.encode(a.nombre);
    const datos = enc.encode(a.texto);
    const crc = crc32(datos);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nombres en UTF-8
    local.setUint16(8, 0, true);      // sin comprimir
    local.setUint16(10, 0, true);
    local.setUint16(12, FECHA_DOS, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, datos.length, true);
    local.setUint32(22, datos.length, true);
    local.setUint16(26, nombre.length, true);
    local.setUint16(28, 0, true);
    partes.push(new Uint8Array(local.buffer), nombre, datos);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, 0, true);
    cen.setUint16(14, FECHA_DOS, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, datos.length, true);
    cen.setUint32(24, datos.length, true);
    cen.setUint16(28, nombre.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nombre);

    offset += 30 + nombre.length + datos.length;
    tamCentral += 46 + nombre.length;
  }

  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, archivos.length, true);
  fin.setUint16(10, archivos.length, true);
  fin.setUint32(12, tamCentral, true);
  fin.setUint32(16, offset, true);

  return new Blob([...partes, ...central, new Uint8Array(fin.buffer)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}

function leerZip(buffer) {
  const dv = new DataView(buffer);
  const u8 = new Uint8Array(buffer);
  const dec = new TextDecoder();

  let fin = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new Error("El archivo no es un Excel (.xlsx) válido.");

  const cantidad = dv.getUint16(fin + 10, true);
  let p = dv.getUint32(fin + 16, true);
  const archivos = {};
  for (let k = 0; k < cantidad; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const tamComprimido = dv.getUint32(p + 20, true);
    const largoNombre = dv.getUint16(p + 28, true);
    const largoExtra = dv.getUint16(p + 30, true);
    const largoComentario = dv.getUint16(p + 32, true);
    const inicioLocal = dv.getUint32(p + 42, true);
    const nombre = dec.decode(u8.subarray(p + 46, p + 46 + largoNombre));
    archivos[nombre.toLowerCase()] = { metodo, tamComprimido, inicioLocal };
    p += 46 + largoNombre + largoExtra + largoComentario;
  }

  return {
    async leer(nombre) {
      const a = archivos[nombre.toLowerCase()];
      if (!a) return null;
      const ln = dv.getUint16(a.inicioLocal + 26, true);
      const le = dv.getUint16(a.inicioLocal + 28, true);
      const ini = a.inicioLocal + 30 + ln + le;
      const datos = u8.subarray(ini, ini + a.tamComprimido);
      if (a.metodo === 0) return dec.decode(datos);
      if (a.metodo === 8) {
        if (typeof DecompressionStream === "undefined") {
          throw new Error("Este navegador es muy viejo para leer Excel. Actualizalo o probá desde la computadora.");
        }
        const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return await new Response(flujo).text();
      }
      throw new Error("El Excel usa un formato de compresión que no se puede leer.");
    }
  };
}

// ---------- XLSX ----------
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function etiquetas(el, nombre) {
  return Array.from(el.getElementsByTagNameNS("*", nombre));
}

function indiceColumna(ref) {
  const letras = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let n = 0;
  for (const l of letras) n = n * 26 + (l.charCodeAt(0) - 64);
  return n - 1;
}

function letraColumna(i) {
  let s = "";
  i++;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

// Devuelve las filas de la PRIMERA hoja: [[valor, valor, ...], ...]
async function leerXlsx(buffer) {
  const zip = leerZip(buffer);
  const parser = new DOMParser();
  const xml = async (ruta) => {
    const t = await zip.leer(ruta);
    return t ? parser.parseFromString(t, "application/xml") : null;
  };

  const libro = await xml("xl/workbook.xml");
  if (!libro) throw new Error("El archivo no es un Excel (.xlsx) válido.");
  const hoja = etiquetas(libro, "sheet")[0];
  const rid = hoja ? hoja.getAttributeNS(NS_REL, "id") || hoja.getAttribute("r:id") : null;

  let destino = "worksheets/sheet1.xml";
  const rels = await xml("xl/_rels/workbook.xml.rels");
  if (rels && rid) {
    const rel = etiquetas(rels, "Relationship").find((r) => r.getAttribute("Id") === rid);
    if (rel) destino = rel.getAttribute("Target");
  }
  const ruta = destino.startsWith("/") ? destino.slice(1) : "xl/" + destino.replace(/^\.\//, "");

  const ss = await xml("xl/sharedStrings.xml");
  const compartidos = ss
    ? etiquetas(ss, "si").map((si) =>
        etiquetas(si, "t")
          .filter((t) => t.parentNode.localName !== "rPh") // sin textos fonéticos
          .map((t) => t.textContent)
          .join("")
      )
    : [];

  const datosHoja = await xml(ruta);
  if (!datosHoja) throw new Error("No se encontró la hoja dentro del Excel.");

  const filas = [];
  etiquetas(datosHoja, "row").forEach((row) => {
    const nro = row.getAttribute("r") ? parseInt(row.getAttribute("r"), 10) - 1 : filas.length;
    const fila = [];
    let col = 0;
    etiquetas(row, "c").forEach((c) => {
      const ref = c.getAttribute("r");
      if (ref) col = indiceColumna(ref);
      const tipo = c.getAttribute("t");
      const v = etiquetas(c, "v")[0]?.textContent;
      let valor = null;
      if (tipo === "s") valor = compartidos[parseInt(v, 10)] ?? "";
      else if (tipo === "inlineStr") valor = etiquetas(c, "t").map((t) => t.textContent).join("");
      else if (tipo === "str") valor = v ?? "";
      else if (tipo === "b") valor = v === "1";
      else if (tipo === "e") valor = null;
      else if (v !== undefined && v !== "") valor = Number(v);
      fila[col] = valor;
      col++;
    });
    filas[nro] = fila;
  });
  return Array.from(filas, (f) => f || []);
}

function escXml(texto) {
  return String(texto)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// hojas: [{ nombre, anchos: [16, 30, ...], filas: [[encabezados], [valores], ...] }]
// Los textos se guardan como texto (los códigos de barras no pierden ceros).
function crearXlsx(hojas) {
  const archivos = [];
  hojas.forEach((h, i) => {
    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`;
    if (h.anchos) {
      xml += "<cols>" + h.anchos.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>";
    }
    xml += "<sheetData>";
    h.filas.forEach((fila, r) => {
      xml += `<row r="${r + 1}">`;
      fila.forEach((valor, c) => {
        if (valor === null || valor === undefined || valor === "") return;
        const ref = letraColumna(c) + (r + 1);
        const estilo = r === 0 ? ' s="1"' : "";
        if (typeof valor === "number" && isFinite(valor)) {
          xml += `<c r="${ref}"${estilo}><v>${valor}</v></c>`;
        } else {
          xml += `<c r="${ref}" t="inlineStr"${estilo}><is><t xml:space="preserve">${escXml(valor)}</t></is></c>`;
        }
      });
      xml += "</row>";
    });
    xml += "</sheetData></worksheet>";
    archivos.push({ nombre: `xl/worksheets/sheet${i + 1}.xml`, texto: xml });
  });

  const hojasXml = hojas
    .map((h, i) => `<sheet name="${escXml(h.nombre.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  const relsHojas = hojas
    .map((h, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("");
  const tiposHojas = hojas
    .map((h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");

  archivos.unshift(
    {
      nombre: "[Content_Types].xml",
      texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${tiposHojas}</Types>`
    },
    {
      nombre: "_rels/.rels",
      texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    },
    {
      nombre: "xl/workbook.xml",
      texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hojasXml}</sheets></workbook>`
    },
    {
      nombre: "xl/_rels/workbook.xml.rels",
      texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsHojas}<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    },
    {
      nombre: "xl/styles.xml",
      texto: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    }
  );
  return crearZip(archivos);
}

// CSV (por si el otro sistema exporta en ese formato). Detecta ";" o ","
function leerCsv(texto) {
  texto = texto.replace(/^﻿/, "");
  const primera = texto.split(/\r?\n/)[0] || "";
  const sep = (primera.match(/;/g) || []).length >= (primera.match(/,/g) || []).length ? ";" : ",";
  const filas = [];
  let fila = [];
  let campo = "";
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') comillas = false;
      else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(campo); campo = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && texto[i + 1] === "\n") i++;
      fila.push(campo); filas.push(fila); fila = []; campo = "";
    } else campo += ch;
  }
  if (campo !== "" || fila.length) { fila.push(campo); filas.push(fila); }
  return filas;
}

// ==========================================
// COLUMNAS DEL RESPALDO (también sirven como plantilla para cargar)
// ==========================================
const COLUMNAS = [
  { campo: "codigo", titulo: "Código", ancho: 16, alias: ["codigo", "codigo de barras", "cod", "ean", "barcode", "code"] },
  { campo: "nombre", titulo: "Nombre", ancho: 32, alias: ["nombre", "producto", "descripcion", "articulo", "detalle"] },
  { campo: "categoria", titulo: "Categoría", ancho: 16, alias: ["categoria", "rubro", "seccion"] },
  { campo: "proveedor", titulo: "Proveedor", ancho: 22, alias: ["proveedor", "distribuidor", "distribuidora"] },
  { campo: "se_vende_por", titulo: "Se vende por", ancho: 13, alias: ["se vende por", "venta por", "unidad de venta", "tipo de venta"] },
  { campo: "costo", titulo: "Costo", ancho: 10, alias: ["costo", "precio costo", "precio de costo", "costo unitario"] },
  { campo: "margen", titulo: "% Ganancia", ancho: 11, alias: ["% ganancia", "ganancia", "margen", "% margen", "% de ganancia"] },
  { campo: "precio_venta", titulo: "Precio venta", ancho: 12, alias: ["precio venta", "precio de venta", "precio", "pvp", "precio publico"] },
  { campo: "unidades_paquete", titulo: "Unidades por bulto", ancho: 12, alias: ["unidades por bulto", "unidades por paquete", "unid por bulto", "unidades bulto"] },
  { campo: "precio_paquete", titulo: "Precio bulto", ancho: 12, alias: ["precio bulto", "precio paquete", "precio por bulto", "precio paquete cerrado"] },
  { campo: "stock", titulo: "Stock", ancho: 9, alias: ["stock", "stock actual", "existencia", "cantidad"] },
  { campo: "stock_minimo", titulo: "Stock mínimo", ancho: 11, alias: ["stock minimo", "minimo", "stock min"] },
  { campo: "vencimiento", titulo: "Vencimiento", ancho: 12, alias: ["vencimiento", "vence", "fecha vencimiento", "fecha de vencimiento"] },
  { campo: "notas", titulo: "Notas", ancho: 30, alias: ["notas", "nota", "observaciones", "comentario"] }
];

const CATEGORIAS = ["Almacén", "Bebidas", "Lácteos y Frescos", "Panadería", "Fiambrería", "Limpieza", "Perfumería", "Golosinas", "Otros"];

function normalizarTexto(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();
}

// ==========================================
// 📥 RESPALDO
// ==========================================
function descargarArchivo(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function exportarRespaldo() {
  const productos = [...productosCache].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  const filasProd = [COLUMNAS.map((c) => c.titulo)];
  productos.forEach((p) => {
    filasProd.push([
      p.codigo,
      p.nombre,
      p.categoria || "",
      nombreProveedor(p.proveedor_id),
      p.venta_por_peso ? "Kilo" : "Unidad",
      Number(p.costo) || 0,
      Number(p.margen) || 0,
      Number(p.precio_venta) || 0,
      p.unidades_paquete ? Number(p.unidades_paquete) : "",
      p.precio_paquete ? Number(p.precio_paquete) : "",
      Number(p.stock) || 0,
      Number(p.stock_minimo) || 0,
      p.vencimiento ? fechaUY(p.vencimiento) : "",
      p.notas || ""
    ]);
  });

  const filasProv = [["Nombre", "Contacto", "Celular", "Días", "Notas"]];
  proveedoresCache.forEach((p) => filasProv.push([p.nombre, p.contacto || "", p.telefono || "", p.dias || "", p.notas || ""]));

  const blob = crearXlsx([
    { nombre: "Productos", anchos: COLUMNAS.map((c) => c.ancho), filas: filasProd },
    { nombre: "Proveedores", anchos: [26, 18, 16, 28, 30], filas: filasProv }
  ]);
  descargarArchivo(blob, `respaldo-almacen-${hoyISO()}.xlsx`);
  avisar(`Respaldo descargado: ${productos.length} productos.`);
}

// ==========================================
// 📤 CARGA DESDE EXCEL
// ==========================================

// Acepta 1234.5, "1234,5", "1.234,50", "$ 1.234", 30% ...
function leerNumero(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (typeof valor === "number") return isFinite(valor) ? valor : null;
  let s = String(valor).replace(/[$\s%]/g, "").replace(/^U\$S|^UYU/i, "");
  if (!s) return null;
  const tienePunto = s.includes(".");
  const tieneComa = s.includes(",");
  if (tienePunto && tieneComa) {
    // El último separador es el decimal
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (tieneComa) {
    s = s.replace(",", ".");
  } else if (tienePunto && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, ""); // 1.234 = mil doscientos treinta y cuatro
  }
  const n = Number(s);
  return isFinite(n) ? n : NaN;
}

// Excel guarda las fechas como número de días desde 1900
function leerFecha(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (typeof valor === "number") {
    const d = new Date(Math.round((valor - 25569) * 86400000));
    return isNaN(d) ? undefined : d.toISOString().slice(0, 10);
  }
  const s = String(valor).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const anio = m[3].length === 2 ? "20" + m[3] : m[3];
    const mes = parseInt(m[2], 10);
    const dia = parseInt(m[1], 10);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return undefined;
    return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  }
  return undefined; // no se entiende
}

function leerCodigo(valor) {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "number") return Number.isInteger(valor) ? String(valor) : String(valor).replace(".", "");
  const s = String(valor).trim();
  if (/^\d+([.,]\d+)?e\+\d+$/i.test(s)) return "ERROR_CIENTIFICA";
  return s;
}

function leerVentaPorPeso(valor) {
  const s = normalizarTexto(valor);
  if (!s) return null;
  if (["kilo", "kilos", "kg", "k", "peso", "por kilo", "granel", "si"].includes(s)) return true;
  if (["unidad", "unidades", "u", "un", "unid", "por unidad", "no"].includes(s)) return false;
  return null;
}

function leerCategoria(valor) {
  const s = normalizarTexto(valor);
  if (!s) return null;
  return CATEGORIAS.find((c) => normalizarTexto(c) === s) ||
    CATEGORIAS.find((c) => normalizarTexto(c).startsWith(s) || s.startsWith(normalizarTexto(c))) ||
    "Otros";
}

// Encuentra la fila de títulos y qué columna es cada dato
function detectarColumnas(filas) {
  for (let r = 0; r < Math.min(filas.length, 10); r++) {
    const mapa = {};
    (filas[r] || []).forEach((celda, c) => {
      const t = normalizarTexto(celda);
      const col = COLUMNAS.find((x) => x.alias.includes(t));
      if (col && mapa[col.campo] === undefined) mapa[col.campo] = c;
    });
    if (mapa.codigo !== undefined && Object.keys(mapa).length >= 2) return { filaTitulos: r, mapa };
  }
  return null;
}

// Analiza el archivo y arma el plan: qué se crea, qué se actualiza, qué tiene problemas
function analizarFilas(filas) {
  const det = detectarColumnas(filas);
  if (!det) {
    throw new Error('No encontré la columna "Código". La primera fila tiene que tener los títulos (Código, Nombre, Precio venta...).');
  }
  const { filaTitulos, mapa } = det;
  const valor = (fila, campo) => (mapa[campo] === undefined ? undefined : fila[mapa[campo]]);

  const porCodigo = new Map(productosCache.map((p) => [p.codigo, p]));
  const provPorNombre = new Map(proveedoresCache.map((p) => [normalizarTexto(p.nombre), p]));
  const proveedoresNuevos = new Map(); // nombre normalizado -> nombre
  const resultado = new Map();         // código -> { producto, nuevo, fila }
  const problemas = [];

  for (let r = filaTitulos + 1; r < filas.length; r++) {
    const fila = filas[r] || [];
    if (fila.every((v) => v === null || v === undefined || String(v).trim() === "")) continue;
    const nroFila = r + 1;
    const errores = [];

    const codigo = leerCodigo(valor(fila, "codigo"));
    if (!codigo) { problemas.push(`Fila ${nroFila}: falta el código`); continue; }
    if (codigo === "ERROR_CIENTIFICA") {
      problemas.push(`Fila ${nroFila}: el código se ve como "7,73E+12" (Excel lo cambió). Poné la columna Código como Texto.`);
      continue;
    }

    const existente = porCodigo.get(codigo);
    const anterior = resultado.get(codigo)?.producto || existente;
    const p = anterior
      ? { ...anterior }
      : {
          id: "prod_" + Date.now() + "_" + r,
          codigo,
          nombre: "",
          categoria: "Almacén",
          proveedor_id: null,
          venta_por_peso: false,
          notas: "",
          costo: 0,
          margen: 30,
          precio_venta: 0,
          unidades_paquete: null,
          precio_paquete: null,
          stock: 0,
          stock_minimo: 5,
          vencimiento: null,
          foto_url: null
        };

    // Texto: solo se cambia si la celda tiene algo
    const nombre = String(valor(fila, "nombre") ?? "").trim();
    if (nombre) p.nombre = nombre;
    const cat = categoriaDesdeTexto(valor(fila, "categoria"));
    if (cat) p.categoria = cat;
    const notas = String(valor(fila, "notas") ?? "").trim();
    if (notas) p.notas = notas;
    const peso = leerVentaPorPeso(valor(fila, "se_vende_por"));
    if (peso !== null) p.venta_por_peso = peso;

    const nombreProv = String(valor(fila, "proveedor") ?? "").trim();
    if (nombreProv) {
      const clave = normalizarTexto(nombreProv);
      const prov = provPorNombre.get(clave);
      if (prov) p.proveedor_id = prov.id;
      else {
        if (!proveedoresNuevos.has(clave)) proveedoresNuevos.set(clave, { id: nuevoId(), nombre: nombreProv });
        p.proveedor_id = proveedoresNuevos.get(clave).id;
      }
    }

    // Números
    const numeros = {};
    for (const campo of ["costo", "margen", "precio_venta", "unidades_paquete", "precio_paquete", "stock", "stock_minimo"]) {
      const n = leerNumero(valor(fila, campo));
      if (Number.isNaN(n) || (n !== null && n < 0)) {
        errores.push(`${COLUMNAS.find((c) => c.campo === campo).titulo} no es un número válido`);
      } else if (n !== null) numeros[campo] = n;
    }
    // 0,3 en una columna de porcentaje = 30%
    if (numeros.margen !== undefined && numeros.margen > 0 && numeros.margen < 1) numeros.margen *= 100;
    Object.assign(p, numeros);

    // Si vino costo y % pero no precio, se calcula el precio
    if (numeros.precio_venta === undefined && numeros.costo > 0 && (numeros.margen !== undefined || !existente)) {
      p.precio_venta = Math.round(p.costo * (1 + (p.margen || 0) / 100) * 100) / 100;
    }
    // Si vino costo y precio, se recalcula el %
    if (numeros.precio_venta !== undefined && p.costo > 0 && numeros.margen === undefined) {
      p.margen = Math.round(((p.precio_venta - p.costo) / p.costo) * 1000) / 10;
    }
    // Si solo cambió el costo de un producto que ya existía, se actualiza el % con su precio actual
    if (existente && numeros.costo !== undefined && numeros.precio_venta === undefined && numeros.margen === undefined && p.costo > 0) {
      p.margen = Math.round(((p.precio_venta - p.costo) / p.costo) * 1000) / 10;
    }
    if (p.unidades_paquete) p.unidades_paquete = Math.round(p.unidades_paquete);
    if (p.venta_por_peso) { p.unidades_paquete = null; p.precio_paquete = null; }

    const fecha = leerFecha(valor(fila, "vencimiento"));
    if (fecha === undefined) errores.push("la fecha de vencimiento no se entiende (usá dd/mm/aaaa)");
    else if (fecha) p.vencimiento = fecha;

    if (!p.nombre) errores.push("falta el nombre");
    if (!(p.precio_venta > 0)) errores.push("falta el precio de venta (o costo + % ganancia)");

    if (errores.length) {
      problemas.push(`Fila ${nroFila} (${codigo}): ${errores.join(", ")}`);
      continue;
    }
    p.actualizado_en = new Date().toISOString();
    resultado.set(codigo, { producto: p, nuevo: !existente });
  }

  const items = [...resultado.values()];
  return {
    nuevos: items.filter((i) => i.nuevo).map((i) => i.producto),
    actualizados: items.filter((i) => !i.nuevo).map((i) => i.producto),
    proveedoresNuevos: [...proveedoresNuevos.values()],
    problemas
  };
}

function filaParaNube(p) {
  return {
    id: p.id,
    codigo: p.codigo,
    nombre: p.nombre,
    categoria: p.categoria || "Almacén",
    proveedor_id: p.proveedor_id || null,
    venta_por_peso: !!p.venta_por_peso,
    notas: p.notas || "",
    costo: Number(p.costo) || 0,
    margen: Number(p.margen) || 0,
    precio_venta: Number(p.precio_venta) || 0,
    unidades_paquete: p.unidades_paquete || null,
    precio_paquete: p.precio_paquete || null,
    stock: Number(p.stock) || 0,
    stock_minimo: Number(p.stock_minimo) || 0,
    vencimiento: p.vencimiento || null,
    foto_url: p.foto_url || null,
    actualizado_en: p.actualizado_en || new Date().toISOString()
  };
}

async function subirEnBloques(ruta, filas, alAvanzar) {
  const TAM = 200;
  for (let i = 0; i < filas.length; i += TAM) {
    const bloque = filas.slice(i, i + TAM);
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/${ruta}?on_conflict=id`, {
      method: "POST",
      headers: headersSupabase({
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal"
      }),
      body: JSON.stringify(bloque)
    });
    if (!resp.ok) await lanzarErrorRespuesta(resp, "Error cargando datos");
    if (alAvanzar) alAvanzar(Math.min(i + TAM, filas.length), filas.length);
  }
}

async function importarArchivo(archivo) {
  let filas;
  try {
    const esCsv = /\.csv$/i.test(archivo.name) || archivo.type === "text/csv";
    filas = esCsv ? leerCsv(await archivo.text()) : await leerXlsx(await archivo.arrayBuffer());
  } catch (err) {
    dialogo({ icono: "❌", titulo: "No se pudo leer el archivo", texto: err.message, soloAceptar: true });
    return;
  }

  let plan;
  try {
    plan = analizarFilas(filas);
  } catch (err) {
    dialogo({ icono: "📄", titulo: "No entiendo este Excel", texto: err.message, soloAceptar: true });
    return;
  }

  const total = plan.nuevos.length + plan.actualizados.length;
  if (total === 0) {
    dialogo({
      icono: "📄",
      titulo: "No hay nada para cargar",
      texto: plan.problemas.length ? "Problemas encontrados:\n" + plan.problemas.slice(0, 8).join("\n") : "El archivo no tiene productos.",
      soloAceptar: true
    });
    return;
  }

  let resumen = `• Productos nuevos: ${plan.nuevos.length}\n• Productos que se actualizan: ${plan.actualizados.length}`;
  if (plan.proveedoresNuevos.length) {
    resumen += `\n• Proveedores nuevos: ${plan.proveedoresNuevos.map((p) => p.nombre).join(", ")}`;
  }
  if (plan.problemas.length) {
    resumen += `\n\n⚠️ ${plan.problemas.length} fila(s) NO se cargan:\n` + plan.problemas.slice(0, 6).join("\n");
    if (plan.problemas.length > 6) resumen += `\n... y ${plan.problemas.length - 6} más`;
  }
  resumen += "\n\nLas celdas vacías no borran lo que ya está cargado.";

  const ok = await dialogo({ icono: "📤", titulo: "Revisá antes de cargar", texto: resumen, textoSi: `Cargar ${total}` });
  if (!ok) return;

  if (!navigator.onLine) {
    dialogo({ icono: "📡", titulo: "Sin internet", texto: "Para cargar desde Excel hace falta conexión.", soloAceptar: true });
    return;
  }

  try {
    avisar("Cargando...");
    if (plan.proveedoresNuevos.length) {
      await subirEnBloques("proveedores", plan.proveedoresNuevos.map((p) => ({ id: p.id, nombre: p.nombre })));
    }
    const filasNube = [...plan.nuevos, ...plan.actualizados].map(filaParaNube);
    await subirEnBloques("productos", filasNube, (hechos, de) => avisar(`Cargando productos: ${hechos} de ${de}...`));

    // Traer todo de nuevo para que el dispositivo quede igual que la nube
    await forzarSincronizacionCompleta();
    dialogo({
      icono: "✅",
      titulo: "Carga terminada",
      texto: `${plan.nuevos.length} nuevos y ${plan.actualizados.length} actualizados.` +
        (plan.problemas.length ? `\n${plan.problemas.length} fila(s) quedaron afuera por tener problemas.` : ""),
      soloAceptar: true
    });
  } catch (err) {
    let msg = err instanceof TypeError ? "Se cortó la conexión. Probá de nuevo: lo que ya se cargó no se duplica." : err.message;
    if (/duplicate key|unique/i.test(msg)) msg = "Hay un código que ya existe en la nube con otro producto. Actualizá la app (esperá unos segundos) y probá de nuevo.";
    dialogo({ icono: "❌", titulo: "No se pudo terminar la carga", texto: msg, soloAceptar: true });
  }
}

// ---------- Botones ----------
const inputImportar = document.getElementById("input-importar");

document.getElementById("btn-exportar").addEventListener("click", async () => {
  if (!permisos.dueno) return;
  if (productosCache.length === 0) {
    avisar("No hay productos para respaldar.");
    return;
  }
  const ok = await dialogo({
    icono: "📥",
    titulo: "¿Descargar el respaldo en Excel?",
    texto: `Se descarga un archivo con los ${productosCache.length} productos (precios, costos, stock y demás).\nNo cambia nada en la app.`,
    textoSi: "Descargar",
    textoNo: "Cancelar"
  });
  if (!ok) return;
  exportarRespaldo();
});

document.getElementById("btn-importar").addEventListener("click", async () => {
  if (!permisos.dueno) return;
  const elegir = await dialogo({
    icono: "📤",
    titulo: "Cargar productos desde Excel",
    texto:
      "Tiene que tener una fila de títulos con al menos \"Código\" y \"Nombre\" o \"Precio venta\".\n\n" +
      "Consejo: descargá el respaldo y usalo como plantilla.\n" +
      "Si el código ya existe, se actualiza ese producto. Si no, se crea uno nuevo.\n" +
      "Antes de cargar te muestro un resumen.",
    textoSi: "Elegir archivo"
  });
  if (elegir) inputImportar.click();
});

inputImportar.addEventListener("change", async () => {
  const archivo = inputImportar.files[0];
  inputImportar.value = "";
  if (archivo) await importarArchivo(archivo);
});
