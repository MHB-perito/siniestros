// Guarda la app en el iPhone para que abra sin conexión.
// Al cambiar cualquier archivo de la app, sube la versión para que el iPhone la actualice.
const VERSION = "v18";
const ARCHIVOS = [
  "./", "index.html", "styles.css", "db.js", "drive.js", "guion.js", "mediciones.js", "croquis.js", "honorarios.js", "meteo.js", "encargos.js", "app.js", "manifest.json",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
  "pdfjs/pdf.min.mjs", "pdfjs/pdf.worker.min.mjs",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION)
    .then(c => c.addAll(ARCHIVOS.map(a => new Request(a, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(claves => Promise.all(claves.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Primero la red (para recibir cambios); si no hay conexión, lo guardado.
// "no-cache" obliga a preguntar siempre a GitHub: si no, el navegador puede mezclar
// archivos nuevos con otros viejos de su caché durante unos minutos tras subir cambios.
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request.url, { cache: "no-cache" })   // por URL: a una navegación no se le pueden dar opciones
      .then(r => {
        const copia = r.clone();
        caches.open(VERSION).then(c => c.put(e.request, copia));
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
