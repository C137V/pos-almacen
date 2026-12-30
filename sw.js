// IMPORTANTE: con network-first ya no hace falta subir esta versión en cada
// cambio, pero conviene hacerlo si cambiás la lista ARCHIVOS.
const CACHE_NAME = "pos-almacen-v73";
const ARCHIVOS = [
  "./",
  "./index.html",
  "./style.css",
  "./tema.css",
  "./app.js",
  "./proveedores.js",
  "./excel.js",
  "./categorias.js",
  "./pin.js",
  "./efectos.js",
  "./caja.js",
  "./ticket.js",
  "./fiados.js",
  "./sobres.js",
  "./especiales.js",
  "./compartir.js",
  "./personal.js",
  "./comparador.js",
  "./faltantes.js",
  "./tarjetas.js",
  "./avisos.js",
  "./cobro-rapido.js",
  "./ofertas.js",
  "./navidad.js",
  "./navidad.css",
  "./tema-retro.js",
  "./tema-retro.css",
  "./fuentes/PixelifySans-Medium.ttf",
  "./fuentes/Silkscreen-Regular.ttf",
  "./panel.js",
  "./grafico.js",
  "./panelnuevo.js",
  "./paneldueno.js",
  "./paneldueno.css",
  "./navegacion.js",
  "./presencia.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js"
];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // Se cachea archivo por archivo: si uno falla, los demás igual quedan guardados
      Promise.all(ARCHIVOS.map((url) => cache.add(url).catch(() => {})))
    )
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((claves) =>
        Promise.all(claves.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const esMismoOrigen = url.origin === self.location.origin;
  const esLibreria = url.hostname === "unpkg.com";

  // Supabase y cualquier otro servicio externo pasan directo a la red
  if (!esMismoOrigen && !esLibreria) return;

  if (esLibreria) {
    // Librería externa (no cambia, versión fija): primero caché
    e.respondWith(
      caches.match(req).then(
        (guardado) =>
          guardado ||
          fetch(req).then((resp) => {
            if (resp.ok || resp.type === "opaque") {
              const copia = resp.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copia));
            }
            return resp;
          })
      )
    );
    return;
  }

  // Archivos de la app: primero red (así siempre llega la última versión),
  // y si no hay internet, usa lo guardado
  e.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((resp) => {
        if (resp.ok) {
          const copia = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copia));
        }
        return resp;
      })
      .catch(() =>
        caches.match(req).then((guardado) => guardado || caches.match("./index.html"))
      )
  );
});
