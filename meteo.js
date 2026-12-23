// Tiempo que hizo el día del siniestro en la dirección del riesgo (lluvia y rachas de viento).
//
// Fuente: Open-Meteo (gratis y sin clave). Mezcla datos de modelos meteorológicos y reanálisis
// ERA5 en una cuadrícula de unos 10 km: sirve para detectar partes que no cuadran, no como
// certificado. Para el informe, el certificado oficial es el de AEMET (lo puede pedir el PC).
// La dirección se sitúa en el mapa con OpenStreetMap (Nominatim).
//
//   s.meteo = { fecha, lugar: { lat, lon, nombre }, dias: [{ fecha, lluvia, lluviaHora, racha }],
//               maxLluvia, maxLluviaHora, maxRacha, consultado }
const Meteo = (() => {
  // Valores habituales en las pólizas de hogar (revisa siempre el condicionado de cada póliza).
  const UMBRAL_LLUVIA_HORA = 40;   // l/m² en una hora
  const UMBRAL_VIENTO = 80;        // km/h de racha
  const TIPOS_LLUVIA = ["lluvia", "terraza", "terraza_propia"];
  const TIPOS_VIENTO = ["viento"];

  const num = n => (Math.round(n * 10) / 10).toLocaleString("es-ES");
  const json = async url => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`respuesta ${r.status}`);
    return r.json();
  };

  async function situar(s) {
    const completa = s.encargo?.direccionCompleta || s.direccion;
    const intentos = [completa];
    const cp = completa.match(/\b\d{5}\b/)?.[0];
    if (cp) intentos.push(cp);
    const partes = completa.split(",").map(t => t.replace(/\b\d{5}\b/, "").trim()).filter(Boolean);
    if (partes.length > 1) intentos.push(partes.slice(-2).join(", "));
    for (const q of intentos) {
      const p = new URLSearchParams({ q, format: "json", countrycodes: "es", limit: "1", "accept-language": "es" });
      const r = await json(`https://nominatim.openstreetmap.org/search?${p}`);
      if (r[0]) return { lat: +(+r[0].lat).toFixed(4), lon: +(+r[0].lon).toFixed(4), nombre: r[0].display_name.split(",").slice(0, 3).join(",") };
    }
    return null;
  }

  const sumarDias = (f, d) => { const x = new Date(f + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

  // Del día anterior al siguiente al siniestro.
  async function consultar(s, fecha) {
    const lugar = s.meteo?.lugar && s.meteo.direccion === s.direccion ? s.meteo.lugar : await situar(s);
    if (!lugar) throw new Error("no encuentro la dirección en el mapa");
    const desde = sumarDias(fecha, -1), hasta = sumarDias(fecha, 1);
    const reciente = (Date.now() - new Date(desde)) / 864e5 < 80;
    const base = reciente ? "https://api.open-meteo.com/v1/forecast" : "https://archive-api.open-meteo.com/v1/archive";
    const p = new URLSearchParams({ latitude: lugar.lat, longitude: lugar.lon, start_date: desde, end_date: hasta,
      hourly: "precipitation,wind_gusts_10m", timezone: "Europe/Madrid", wind_speed_unit: "kmh" });
    const r = await json(`${base}?${p}`);
    const h = r.hourly || {};
    const dias = [];
    (h.time || []).forEach((t, i) => {
      const f = t.slice(0, 10);
      let d = dias.find(x => x.fecha === f);
      if (!d) dias.push(d = { fecha: f, lluvia: 0, lluviaHora: 0, racha: 0 });
      const ll = h.precipitation?.[i] ?? 0, v = h.wind_gusts_10m?.[i] ?? 0;
      d.lluvia += ll;
      d.lluviaHora = Math.max(d.lluviaHora, ll);
      d.racha = Math.max(d.racha, v);
    });
    if (!dias.length) throw new Error("no hay datos para esa fecha");
    dias.forEach(d => { d.lluvia = Math.round(d.lluvia * 10) / 10; });
    return { fecha, direccion: s.direccion, lugar, dias,
      maxLluvia: Math.max(...dias.map(d => d.lluvia)), maxLluviaHora: Math.max(...dias.map(d => d.lluviaHora)),
      maxRacha: Math.max(...dias.map(d => d.racha)), consultado: Date.now() };
  }

  // Aviso si el tipo de siniestro no cuadra con el tiempo que hizo.
  function aviso(s) {
    const m = s.meteo;
    if (!m) return null;
    if (TIPOS_LLUVIA.includes(s.tipo)) {
      if (m.maxLluvia < 1) return { texto: `Tiempo: no llovió en la zona entre el ${fechaBonita(m.dias[0].fecha)} y el ${fechaBonita(m.dias.at(-1).fecha)}.`, grave: true };
      if (m.maxLluviaHora < UMBRAL_LLUVIA_HORA) return { texto: `Tiempo: llovió ${num(m.maxLluvia)} l/m² en un día, como mucho ${num(m.maxLluviaHora)} l/m² en una hora (la póliza suele pedir ${UMBRAL_LLUVIA_HORA}).`, grave: false };
    }
    if (TIPOS_VIENTO.includes(s.tipo) && m.maxRacha < UMBRAL_VIENTO)
      return { texto: `Tiempo: racha máxima de ${num(m.maxRacha)} km/h (la póliza suele pedir ${UMBRAL_VIENTO}).`, grave: m.maxRacha < UMBRAL_VIENTO * 0.6 };
    return null;
  }

  function texto(s) {
    const m = s.meteo;
    if (!m) return "";
    return ["TIEMPO EN LA ZONA (Open-Meteo, orientativo; no es certificado AEMET)",
      `Lugar: ${m.lugar.nombre} (${m.lugar.lat}, ${m.lugar.lon})`,
      ...m.dias.map(d => `${fechaBonita(d.fecha)}: lluvia ${num(d.lluvia)} l/m² (máx. ${num(d.lluviaHora)} l/m² en una hora), racha máx. ${num(d.racha)} km/h`),
    ].join("\n");
  }

  function pintar(s) {
    const fecha = s.encargo?.fechaOcurrencia || s.meteoFecha || "";
    $("meteo-fecha").value = s.meteo?.fecha || fecha;
    const cont = $("meteo-datos");
    cont.innerHTML = "";
    $("resumen-meteo").textContent = s.meteo ? `${num(s.meteo.maxLluvia)} l/m² · ${num(s.meteo.maxRacha)} km/h` : "";
    $("meteo-lugar").textContent = s.meteo ? `📍 ${s.meteo.lugar.nombre}` : "";
    if (!s.meteo) return;
    for (const d of s.meteo.dias) {
      const fila = document.createElement("div");
      fila.innerHTML = "<span></span><b></b>";
      fila.children[0].textContent = fechaBonita(d.fecha) + (d.fecha === s.meteo.fecha ? " (siniestro)" : "");
      fila.children[1].textContent = `🌧️ ${num(d.lluvia)} l/m² (${num(d.lluviaHora)}/h) · 💨 ${num(d.racha)} km/h`;
      cont.append(fila);
    }
  }

  $("btn-meteo").onclick = async () => {
    const fecha = $("meteo-fecha").value;
    if (!fecha) { $("estado-meteo").textContent = "Pon la fecha del siniestro."; return; }
    if (fecha > hoy()) { $("estado-meteo").textContent = "La fecha no puede ser futura."; return; }
    $("btn-meteo").disabled = true;
    $("estado-meteo").textContent = "Consultando el tiempo…";
    try {
      actual.meteo = await consultar(actual, fecha);
      $("estado-meteo").textContent = "";
      await tocar();
      pintar(actual);
      Encargos.pintarFicha(actual);
    } catch (e) {
      $("estado-meteo").textContent = navigator.onLine ? `No se pudo consultar: ${e.message}.` : "Sin conexión.";
    } finally {
      $("btn-meteo").disabled = false;
    }
  };

  return { pintar, aviso, texto };
})();
