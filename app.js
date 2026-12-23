let actual = null;          // siniestro abierto
let editando = null;        // nº del siniestro que se edita en el diálogo (null = nuevo)
let stream = null;          // cámara
let fotoAbierta = null;
const urls = [];            // miniaturas, para liberarlas al salir

// Igual que limpiar() de scripts/carpeta_siniestro.py: quita lo que Windows no admite.
function limpiar(texto) {
  return texto.replace(/[<>:"/\\|?*]/g, "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
}
const carpeta = s => `${limpiar(s.numero)}_${limpiar(s.direccion)}`;

// Fechas: se guardan como "2026-11-02" (lo que da <input type="date">) y se enseñan como 02/11/2026.
const dos = n => String(n).padStart(2, "0");
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`; };
const fechaBonita = f => f ? f.split("-").reverse().join("/") : "";

// ---------- Fotos más ligeras ----------
// Toda foto (cámara, cámara iPhone o galería) se reduce antes de guardarla: lado largo de 2000 px
// y JPEG al 80 %. Pasa de 3-6 MB a unos 400-700 KB y sigue viéndose nítida en el informe.
const LADO_MAX = 2000;
const CALIDAD = 0.8;
async function aligerar(origen) {
  let img, url;
  if (origen instanceof Blob) {
    url = URL.createObjectURL(origen);
    img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch { URL.revokeObjectURL(url); return origen; }   // formato que Safari no sabe leer: se guarda tal cual
  } else img = origen;                                    // <video> de la cámara de la app
  const w = img.naturalWidth || img.videoWidth, h = img.naturalHeight || img.videoHeight;
  const k = Math.min(1, LADO_MAX / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  if (url) URL.revokeObjectURL(url);
  const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", CALIDAD));
  c.width = c.height = 0;   // libera memoria en el iPhone
  return blob && (!(origen instanceof Blob) || blob.size < origen.size) ? blob : origen;
}

// Guarda varias fotos del móvil (cámara iPhone o galería) ya aligeradas.
async function guardarArchivos(archivos) {
  const lista = [...archivos];
  for (let i = 0; i < lista.length; i++) {
    $("estado-fotos").textContent = `Guardando foto ${i + 1} de ${lista.length}…`;
    await DB.añadirFoto(actual.numero, await aligerar(lista[i]));
  }
  $("estado-fotos").textContent = lista.length > 1 ? `${lista.length} fotos añadidas ✓` : "";
  await tocar();
  await pintarGaleria();
}

function mostrar(vista) {
  for (const v of ["vista-lista", "vista-detalle", "vista-camara", "vista-foto", "vista-croquis", "vista-pdf"]) $(v).hidden = v !== vista;
  window.scrollTo(0, 0);
}

// ---------- Lista ----------
// Para buscar sin importar mayúsculas ni tildes.
const normal = t => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---------- Secciones (menú de tres rayas) ----------
let seccion = "pendientes";
try { seccion = localStorage.getItem("seccion") || "pendientes"; } catch {}
const TITULOS = { ...Object.fromEntries(Object.entries(Encargos.SECCIONES).map(([k, v]) => [k, v.titulo])),
  facturacion: "Facturación", todos: "Todos los siniestros" };

function abrirMenu(abierto) {
  $("menu").classList.toggle("abierto", abierto);
  $("menu-fondo").hidden = !abierto;
}
$("btn-menu").onclick = () => abrirMenu(true);
$("menu-fondo").onclick = () => abrirMenu(false);
document.querySelectorAll(".menu-op").forEach(b => b.onclick = () => {
  seccion = b.dataset.seccion;
  try { localStorage.setItem("seccion", seccion); } catch {}
  $("buscar").value = "";
  abrirMenu(false);
  pintarLista();
});

// Orden: en pendientes, primero los citados por fecha de cita y luego los más antiguos.
function ordenar(lista) {
  if (seccion === "pendientes") return lista.sort((a, b) =>
    (a.cita ? 0 : 1) - (b.cita ? 0 : 1) || (a.cita || "").localeCompare(b.cita || "") ||
    Encargos.fechaDe(a).localeCompare(Encargos.fechaDe(b)));
  return lista.sort((a, b) => b.actualizado - a.actualizado);
}

const citaBonita = c => {
  if (!c) return "";
  const d = new Date(c), h = hoy();
  const dia = c.slice(0, 10) === h ? "Hoy" : fechaBonita(c.slice(0, 10));
  return `${dia} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
};

let pintando = 0;   // al teclear rápido, solo vale la última búsqueda
async function pintarLista() {
  const yo = ++pintando;
  const todos = (await DB.siniestros()).sort((a, b) => b.actualizado - a.actualizado);
  // Contadores del menú
  const cuenta = { todos: todos.length, facturacion: todos.filter(s => s.minuta && !s.minuta.cobrado).length };
  for (const s of todos) { const k = Encargos.seccionDe(s); cuenta[k] = (cuenta[k] || 0) + 1; }
  document.querySelectorAll(".menu-num").forEach(e => { e.textContent = cuenta[e.dataset.num] || ""; });
  document.querySelectorAll(".menu-op").forEach(b => b.classList.toggle("activa", b.dataset.seccion === seccion));
  $("titulo-seccion").textContent = TITULOS[seccion] || "PERITACIONES";
  $("btn-volver").textContent = "‹ " + (TITULOS[seccion] || "Peritaciones");
  $("barra-encargos").hidden = seccion !== "pendientes";

  const facturando = seccion === "facturacion";
  $("facturacion").hidden = !facturando;
  $("lista").hidden = $("buscador").hidden = $("btn-nuevo").hidden = facturando;
  if (facturando) {
    $("lista-vacia").hidden = true;
    $("resumen").textContent = "Minutas de los informes terminados";
    await Honorarios.pintar();
    return;
  }

  const busca = normal($("buscar").value.trim());
  const deSeccion = seccion === "todos" ? todos : todos.filter(s => Encargos.seccionDe(s) === seccion);
  const vistos = ordenar(deSeccion.filter(s =>
    normal(`${s.numero} ${s.direccion} ${s.compania} ${s.encargo?.tomador || ""}`).includes(busca)));
  const fotosDe = {};
  for (const s of vistos) fotosDe[s.numero] = await DB.fotos(s.numero);
  if (yo !== pintando) return;
  $("resumen").textContent = `${deSeccion.length} siniestro${deSeccion.length === 1 ? "" : "s"}`;

  const ul = $("lista");
  ul.innerHTML = "";
  $("lista-vacia").hidden = vistos.length > 0;
  $("lista-vacia").textContent = deSeccion.length ? "Ningún siniestro coincide con la búsqueda."
    : seccion === "pendientes" ? "No hay encargos pendientes. Pulsa «Buscar encargos nuevos» o «+ Nuevo»."
    : "No hay siniestros en esta sección.";

  for (const s of vistos) {
    const fotos = fotosDe[s.numero];
    const sinSubir = fotos.filter(f => !f.subida).length;
    const li = document.createElement("li");
    li.className = s.compania;
    li.innerHTML = `<div class="fila"><span class="num"></span><span class="etiqueta ${s.compania}"></span></div>
      <div class="dir"></div><div class="meta"></div>`;
    li.querySelector(".num").textContent = s.numero;
    li.querySelector(".etiqueta").textContent = s.compania;
    li.querySelector(".dir").textContent = s.direccion + (s.encargo?.tomador ? ` · ${s.encargo.tomador}` : "");
    const chip = (texto, clase = "") => {
      const c = document.createElement("span");
      c.className = `chip ${clase}`;
      c.textContent = texto;
      li.querySelector(".meta").appendChild(c);
    };
    const est = Encargos.estadoDe(s);
    if (seccion === "todos") chip(Encargos.NOMBRE[est]);
    if (s.cita && ["pendiente", "citado"].includes(est)) chip(`🗓️ ${citaBonita(s.cita)}`, s.cita.slice(0, 10) === hoy() ? "dudas" : "informe");
    if (["pendiente", "citado"].includes(est)) {
      const d = Encargos.dias(Encargos.fechaDe(s));
      chip(`⏱️ ${d} día${d === 1 ? "" : "s"}`, d > 7 ? "pendiente" : "");
    }
    if (s.fechaVisita) chip(`📅 ${fechaBonita(s.fechaVisita)}`);
    if (s.modalidad) chip(s.modalidad);
    if (Guion.nombreTipo(s)) chip(Guion.nombreTipo(s));
    chip(`📷 ${fotos.length}`);
    if (s.notas) chip("📝 Notas");
    const ei = s.estadoInforme || {};
    if (ei.nDudas && !ei.respondidas) chip(`❓ ${ei.nDudas} duda${ei.nDudas === 1 ? "" : "s"} del PC`, "dudas");
    else if (ei.fase === "borrador" && !ei.revisionEnviada) chip("👀 Borrador para revisar", "dudas");
    else if (ei.fase === "hecho") chip("✅ Informe hecho", "ok");
    else if (s.informePedido) chip(`📄 Informe pedido ${fechaBonita(new Date(s.informePedido).toISOString().slice(0, 10))}`, "informe");
    if (Mediciones.hayAlgo(s)) chip("📏 Mediciones");
    if (sinSubir) chip(`${sinSubir} sin pasar al PC`, "pendiente");
    else if (fotos.length) chip("✓ En el PC", "ok");
    const papelera = document.createElement("button");
    papelera.className = "papelera";
    papelera.setAttribute("aria-label", `Borrar el siniestro ${s.numero}`);
    papelera.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>`;
    papelera.onclick = e => { e.stopPropagation(); borrarSiniestro(s.numero); };
    li.querySelector(".meta").appendChild(papelera);
    li.onclick = () => abrir(s.numero);
    ul.appendChild(li);
  }
  revisarInformes(todos);
}

// En la lista: pregunta a Drive cómo van los informes pedidos (como mucho una vez por minuto).
let ultimaRevision = 0;
async function revisarInformes(todos) {
  if (!Drive.hayPermiso() || Date.now() - ultimaRevision < 60000) return;
  ultimaRevision = Date.now();
  let cambio = false;
  for (const s of todos.filter(x => x.informePedido && x.estadoInforme?.fase !== "hecho")) {
    try {
      const e = await Drive.estadoInforme(s, carpeta(s));
      if (!e) return;
      // Se relee justo antes de guardar para no pisar lo que se haya cambiado mientras tanto.
      if (actual?.numero === s.numero) continue;   // el abierto ya se comprueba solo
      const fresco = await DB.siniestro(s.numero);
      if (!fresco) continue;
      const nuevo = resumirEstado(e);
      const { comprobado: _a, ...n1 } = nuevo, { comprobado: _b, ...n0 } = fresco.estadoInforme || {};
      if (JSON.stringify(n1) !== JSON.stringify(n0)) {
        fresco.estadoInforme = nuevo;
        alTerminar(fresco, e);
        await DB.guardarSiniestro(fresco);
        cambio = true;
      }
    } catch {}
  }
  if (cambio && !$("vista-lista").hidden) pintarLista();
}
// Cuando el PC termina el informe: pasa a «Informe hecho» y apunta la minuta con su valoración.
function alTerminar(s, e) {
  if (e.fase !== "hecho") return;
  Encargos.avanzar(s, "hecho");
  if (!s.minuta && e.resultado) Honorarios.apuntar(s, e.resultado.valoracion);
}

const resumirEstado = e => ({
  fase: e.fase, nDudas: (e.dudas || []).length, respondidas: !!e.respondidas, revisionEnviada: !!e.revisionEnviada,
  word: e.word?.enlace || "", comprobado: Date.now(),
});
$("buscar").addEventListener("input", pintarLista);

// ---------- Detalle ----------
async function abrir(numero) {
  actual = await DB.siniestro(numero);
  $("det-numero").textContent = actual.numero;
  $("det-direccion").textContent = actual.direccion;
  $("det-compania").textContent = actual.compania;
  $("det-compania").className = `etiqueta ${actual.compania}`;
  $("det-carpeta").textContent = `Carpeta: Siniestros/${carpeta(actual)}`;
  $("det-fecha").value = actual.fechaVisita || "";
  $("det-modalidad").value = actual.modalidad || "";
  $("estado-fotos").textContent = "";
  $("notas").value = actual.notas || "";
  $("estado-notas").textContent = "";
  await pintarGaleria();
  Guion.pintar();
  Mediciones.pintar();
  await Croquis.pintar();
  const nc = (await DB.croquis(numero)).length;
  $("resumen-croquis").textContent = nc ? `(${nc})` : "";
  resumenes();
  ultimoEstado = null;
  pintarInforme();
  Meteo.pintar(actual);
  $("estado-meteo").textContent = "";
  await Encargos.pintarFicha(actual);
  pintarMinuta();
  mostrar("vista-detalle");
  if (actual.informePedido && (actual.estadoInforme?.fase !== "hecho" || !actual.informePdf)) comprobarInforme(false);
}

// (Se sigue llamando fechaVisita por dentro para no perder lo ya guardado; en pantalla es «Fecha de inspección».)
$("det-fecha").onchange = async () => {
  actual.fechaVisita = $("det-fecha").value;
  await tocar();
};
// Elegir cómo se ha hecho la inspección es el momento natural de pasarlo a «Visitados».
$("det-modalidad").onchange = async () => {
  actual.modalidad = $("det-modalidad").value;
  Honorarios.recalcular(actual);
  if (actual.modalidad && Encargos.avanzar(actual, "visitado")) {
    if (!actual.fechaVisita) $("det-fecha").value = actual.fechaVisita = hoy();
    aviso("Pasado a «Visitados» ✓");
  }
  await tocar();
  Encargos.pintarFicha(actual);
  pintarMinuta();
};

// Al cambiar el tipo de siniestro se revisan los avisos (p. ej., lluvia sin lluvia).
$("tipo-siniestro").addEventListener("change", () => setTimeout(() => Encargos.pintarFicha(actual)));

// Aviso corto que desaparece solo.
function aviso(texto) {
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.append(t); }
  t.textContent = texto;
  t.classList.add("visible");
  clearTimeout(aviso.temporizador);
  aviso.temporizador = setTimeout(() => t.classList.remove("visible"), 2500);
}

// ---------- Minuta del siniestro ----------
const aNumero = t => parseFloat(String(t || "").replace(/\./g, "").replace(",", ".")) || 0;
function pintarMinuta() {
  const est = Encargos.estadoDe(actual);
  $("bloque-minuta").hidden = !(actual.minuta || ["hecho", "enviado"].includes(est));
  const m = actual.minuta;
  $("min-valoracion").value = m ? String(m.valoracion).replace(".", ",") : "";
  $("resumen-minuta").textContent = m ? Honorarios.euros(m.total) : "";
  $("btn-minuta").textContent = m ? "Recalcular minuta" : "Apuntar minuta";
  calcularMinuta();
}
function calcularMinuta() {
  const presencial = Honorarios.esPresencial(actual);
  $("min-inspeccion").textContent = actual.modalidad
    ? `${actual.modalidad}: ${presencial ? "se suman 6,50 €" : "sin los 6,50 €"}`
    : "Elige arriba el «Tipo de inspección» (solo la visita presencial suma 6,50 €).";
  const c = Honorarios.minuta(aNumero($("min-valoracion").value), presencial);
  const cont = $("min-calculo");
  cont.innerHTML = "";
  const fila = (k, v) => { const d = document.createElement("div"); d.innerHTML = "<span></span><b></b>"; d.children[0].textContent = k; d.children[1].textContent = v; cont.append(d); };
  if (!c) { fila("Más de 6.000 €", "Consultar: se pedirá la base a mano"); return; }
  fila("Concepto", c.concepto);
  fila("Honorario", Honorarios.euros(c.honorario));
  if (c.plus) fila("Visita presencial", "+" + Honorarios.euros(c.plus));
  fila("Base", Honorarios.euros(c.base));
  fila("IVA 21 %", Honorarios.euros(c.iva));
  fila("IRPF 15 %", "−" + Honorarios.euros(c.irpf));
  fila("Total", Honorarios.euros(c.total));
  if (actual.minuta?.facturado) fila("Facturada", fechaBonita(actual.minuta.facturado) + (actual.minuta.factura ? " · nº " + actual.minuta.factura : ""));
  if (actual.minuta?.cobrado) fila("Cobrada", fechaBonita(actual.minuta.cobrado));
}
$("min-valoracion").oninput = calcularMinuta;
$("btn-minuta").onclick = async () => {
  const v = aNumero($("min-valoracion").value);
  let ok = Honorarios.apuntar(actual, v);
  if (!ok) {
    const h = aNumero(prompt("Valoración de más de 6.000 €: ¿qué honorario pongo (sin IVA ni los 6,50 €)?"));
    if (!h) return;
    ok = Honorarios.apuntar(actual, v, h);
  }
  await tocar();
  pintarMinuta();
  aviso("Minuta apuntada ✓");
};

async function pintarGaleria() {
  urls.splice(0).forEach(URL.revokeObjectURL);
  const fotos = (await DB.fotos(actual.numero)).sort((a, b) => a.fecha - b.fecha);
  $("num-fotos").textContent = fotos.length ? `(${fotos.length})` : "";
  const sinSubir = fotos.filter(f => !f.subida).length;
  $("estado-sync").textContent = sinSubir ? `${sinSubir} foto${sinSubir === 1 ? "" : "s"} sin pasar al PC.` : "";
  const g = $("galeria");
  g.innerHTML = "";
  for (const f of fotos) {
    const url = URL.createObjectURL(f.blob);
    urls.push(url);
    const img = document.createElement("img");
    img.src = url;
    img.loading = "lazy";
    img.onclick = () => verFoto(f, url);
    g.appendChild(img);
  }
}

async function tocar() {
  actual.actualizado = Date.now();
  resumenes();
  await DB.guardarSiniestro(actual);
}

// Lo que se ve en la cabecera de cada bloque aunque esté plegado.
function resumenes() {
  if (!actual) return;
  const n = (actual.terceros || []).filter(t => t.nombre?.trim() || t.telefono?.trim()).length;
  $("resumen-terceros").textContent = n ? `(${n})` : "";
  $("resumen-notas").textContent = actual.notas?.trim() ? "✓" : "";
  $("resumen-mediciones").textContent = Mediciones.resumen(actual);
}

// Bloques plegables: el iPhone recuerda cuáles dejaste abiertos.
document.querySelectorAll(".seccion").forEach(d => {
  const clave = "seccion-" + d.dataset.seccion;
  try { const v = localStorage.getItem(clave); if (v !== null) d.open = v === "1"; } catch {}
  d.addEventListener("toggle", () => { try { localStorage.setItem(clave, d.open ? "1" : "0"); } catch {} });
});

// Las notas se guardan solas mientras se escribe.
let temporizador;
$("notas").addEventListener("input", () => {
  $("estado-notas").textContent = "Guardando…";
  clearTimeout(temporizador);
  temporizador = setTimeout(guardarNotas, 600);
});
async function guardarNotas() {
  clearTimeout(temporizador);
  if (!actual || actual.notas === $("notas").value) return;
  actual.notas = $("notas").value;
  // Si no se ha puesto otra, la fecha de inspección es el día en que se empiezan las notas.
  if (!actual.fechaVisita && actual.notas.trim()) $("det-fecha").value = actual.fechaVisita = hoy();
  await tocar();
  $("estado-notas").textContent = "Guardado en el iPhone ✓";
}

$("btn-volver").onclick = async () => {
  await guardarNotas();
  actual = null;
  urls.splice(0).forEach(URL.revokeObjectURL);
  await pintarLista();
  mostrar("vista-lista");
};

// ---------- Cámara dentro de la app ----------
$("btn-camara").onclick = async () => {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 4032 }, height: { ideal: 3024 } },
      audio: false,
    });
  } catch (e) {
    alert("No se pudo abrir la cámara. Revisa el permiso de cámara para esta app o usa «Cámara iPhone».\n\n" + e.message);
    return;
  }
  $("video").srcObject = stream;
  $("camara-contador").textContent = "0";
  mostrar("vista-camara");
};

$("btn-disparar").onclick = async () => {
  const v = $("video");
  if (!v.videoWidth) return;
  $("flash").classList.add("on");
  setTimeout(() => $("flash").classList.remove("on"), 80);
  await DB.añadirFoto(actual.numero, await aligerar(v));
  $("camara-contador").textContent = String(+$("camara-contador").textContent + 1);
};

$("btn-cerrar-camara").onclick = async () => {
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  await tocar();
  await pintarGaleria();
  mostrar("vista-detalle");
};

// Cámara nativa del iPhone (más calidad, enfoque y flash). La foto tampoco va al carrete.
$("input-foto").onchange = async e => {
  const archivos = [...e.target.files];
  e.target.value = "";
  await guardarArchivos(archivos);
};

// Fotos que ya están en la galería del iPhone (por ejemplo, las que manda el asegurado).
// Se copian a la app; las originales siguen en la galería.
$("input-galeria").onchange = async e => {
  const archivos = [...e.target.files];
  e.target.value = "";
  await guardarArchivos(archivos);
};

// ---------- Sincronizar con Google Drive ----------
// conInforme: además deja en la carpeta PEDIR_INFORME.txt para que el PC haga el informe.
async function sincronizar(conInforme = false) {
  await guardarNotas();
  const botones = [$("btn-sincronizar"), $("btn-informe")];
  const aviso = t => { $("estado-sync").textContent = t; };
  botones.forEach(b => b.disabled = true);
  // Por si hay que ir a Google a dar permiso: al volver se sigue pidiendo el informe.
  try { conInforme ? localStorage.setItem("pedir-informe", actual.numero) : localStorage.removeItem("pedir-informe"); } catch {}
  try {
    const notas = [
      [actual.fechaVisita ? `Fecha de inspección: ${fechaBonita(actual.fechaVisita)}` : "",
       actual.modalidad ? `Tipo de inspección: ${actual.modalidad}` +
         (actual.modalidad === "Se contacta" ? " (sin visita; informe con las fotos que aporta el asegurado)" : "") : "",
      ].filter(Boolean).join("\n"),
      Guion.texto(actual),
      Mediciones.texto(actual),
      Meteo.texto(actual),
      actual.notas?.trim() ? `Notas:\n${actual.notas.trim()}` : "",
    ].filter(Boolean).join("\n\n") + "\n";
    const textos = { "notas.txt": notas };
    if (conInforme) {
      const total = (await DB.fotos(actual.numero)).length;
      const ahora = new Date();
      textos["PEDIR_INFORME.txt"] = [
        `Informe pedido desde el iPhone el ${ahora.toLocaleString("es-ES")}.`,
        `Siniestro: ${actual.numero}`,
        `Compañía: ${actual.compania}`,
        `Dirección: ${actual.direccion}`,
        `Tipo de inspección: ${actual.modalidad || "sin indicar"}`,
        `Fotos enviadas desde la app: ${total}`,
        "",
        "Haz el informe ya, sin esperar a las fotos: el perito las añade por su cuenta.",
      ].join("\n") + "\n";
    }
    const r = await Drive.sincronizar(actual, carpeta(actual), textos, aviso);
    if (r) {
      try { localStorage.removeItem("pedir-informe"); } catch {}
      await pintarGaleria();
      const fotos = `${r.fotos} foto${r.fotos === 1 ? "" : "s"} nueva${r.fotos === 1 ? "" : "s"}`;
      if (conInforme) {
        actual.informePedido = Date.now();
        Encargos.avanzar(actual, "pedido");
        actual.estadoInforme = { fase: "pedido", nDudas: 0, respondidas: false, word: "" };
        actual.borradorRespuestas = {};
        actual.ultimaRevision = "";
        actual.borradorPdf = null;
        await tocar();
        ultimoEstado = null;
        pintarInforme();
        aviso(`Informe pedido ✓ (${fotos} y notas en Drive). El PC lo empezará en unos minutos; ` +
          "si tiene dudas te las preguntará aquí, y te enseñará el borrador antes de hacer el PDF.");
      } else {
        aviso(`Hecho ✓ ${fotos} y notas en Drive. En unos minutos estarán en la carpeta del PC.`);
      }
    }
  } catch (e) {
    aviso("No se pudo sincronizar: " + e.message);
  } finally {
    botones.forEach(b => b.disabled = false);
  }
}
$("btn-sincronizar").onclick = () => sincronizar(false);
$("btn-informe").onclick = () => {
  const faltan = [];
  if (!actual.modalidad) faltan.push("el tipo de inspección");
  if (!actual.tipo) faltan.push("el tipo de siniestro");
  const aviso = faltan.length ? `\n\nFalta ${faltan.join(" y ")}; el PC te lo preguntará.` : "";
  const ya = actual.informePedido ? "\n\nYa lo pediste antes: se hará de nuevo con los datos actuales." : "";
  if (confirm(`¿Pedir al PC el informe del siniestro ${actual.numero}?${aviso}${ya}`)) sincronizar(true);
};

// ---------- Estado del informe y dudas del PC ----------
let ultimoEstado = null;   // lo último leído de Drive para el siniestro abierto (con el texto de las dudas)

function pintarInforme() {
  const e = actual.estadoInforme;
  const caja = $("informe");
  caja.hidden = !actual.informePedido && !e?.fase;
  if (caja.hidden) return;
  const dudas = ultimoEstado?.dudas || [];
  const pendientes = dudas.length > 0 && !ultimoEstado.respondidas;
  const revisar = e?.fase === "borrador" && !e.revisionEnviada && !pendientes;
  caja.className = "informe" + (pendientes || (e?.nDudas && !e.respondidas) ? " dudas-pendientes"
    : revisar ? " revisar" : e?.fase === "hecho" ? " hecho" : "");
  let titulo, detalle = "";
  if (pendientes) {
    titulo = `❓ El PC tiene ${dudas.length} duda${dudas.length === 1 ? "" : "s"}`;
    detalle = "Contesta aquí y pulsa «Enviar respuestas al PC». Lo que no sepas, déjalo en blanco.";
  } else if (e?.nDudas && !e.respondidas) {
    titulo = `❓ El PC tiene ${e.nDudas} duda${e.nDudas === 1 ? "" : "s"}`;
    detalle = "Pulsa «Comprobar» para verlas.";
  } else if (revisar) {
    titulo = "👀 Borrador listo para revisar";
    detalle = actual.borradorPdf
      ? "Ábrelo y revísalo. Luego escribe los cambios o pulsa «Está bien»."
      : "Descargando el borrador… Si no aparece, pulsa «Comprobar».";
  } else if (e?.fase === "borrador" && e.revisionEnviada) {
    titulo = actual.ultimaRevision === "aprobar" ? "✅ Aprobado" : "📨 Cambios enviados";
    detalle = actual.ultimaRevision === "aprobar"
      ? "El PC está generando el PDF final (unos minutos)."
      : "El PC aplicará los cambios y te mandará un borrador nuevo (unos minutos).";
  } else if (e?.fase === "hecho") {
    titulo = "✅ Informe hecho";
    detalle = "Está en la carpeta del siniestro del PC. No se ha enviado nada por correo.";
  } else if (e?.nDudas && e.respondidas) {
    titulo = "📨 Respuestas enviadas";
    detalle = "El PC seguirá con el informe en unos minutos.";
  } else if (e?.fase === "curso") {
    titulo = "⏳ El PC está haciendo el informe";
    detalle = "Si tiene dudas aparecerán aquí. Pulsa «Comprobar» de vez en cuando.";
  } else if (e?.fase === "pedido") {
    titulo = "📄 Informe pedido";
    detalle = "Esperando a que el PC lo recoja (suele tardar 5-15 minutos).";
  } else {
    titulo = "📄 Informe pedido";
    detalle = "Pulsa «Comprobar» para ver cómo va.";
  }
  if (e?.comprobado) detalle += ` Comprobado a las ${new Date(e.comprobado).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}.`;
  $("informe-estado").textContent = titulo;
  $("informe-detalle").textContent = detalle;
  const enlace = ultimoEstado?.word?.enlace || e?.word;
  $("btn-word").hidden = !(e?.fase === "hecho" && enlace);
  if (enlace) $("btn-word").href = enlace;
  $("btn-pdf").hidden = !(actual.informePdf && e?.fase === "hecho");
  $("btn-borrador").hidden = !(revisar && actual.borradorPdf);
  $("form-revision").hidden = !revisar;
  if (revisar) $("revision-texto").value = actual.comentarioRevision || "";
  if (e?.fase === "hecho" && !actual.informePdf) $("informe-detalle").textContent += " El PDF aún no está en la carpeta.";
  pintarDudas(pendientes ? dudas : []);
}

function pintarDudas(dudas) {
  $("form-dudas").hidden = !dudas.length;
  const cont = $("lista-dudas");
  cont.innerHTML = "";
  const borrador = (actual.borradorRespuestas ||= {});
  for (const d of dudas) {
    const caja = document.createElement("div");
    caja.className = "duda";
    const p = document.createElement("p");
    p.textContent = d.pregunta;
    const texto = document.createElement("textarea");
    texto.rows = 2;
    texto.placeholder = "Tu respuesta…";
    texto.value = borrador[d.id] || "";
    texto.oninput = () => { borrador[d.id] = texto.value; tocar(); marcar(); };
    caja.append(p);
    const botones = [];
    if (Array.isArray(d.opciones) && d.opciones.length) {
      const fila = document.createElement("div");
      fila.className = "opciones";
      for (const o of d.opciones) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = o;
        b.onclick = () => { texto.value = borrador[d.id] = o; tocar(); marcar(); };
        botones.push(b);
        fila.append(b);
      }
      caja.append(fila);
    }
    const marcar = () => botones.forEach(b => b.classList.toggle("elegida", b.textContent === texto.value));
    marcar();
    caja.append(texto);
    cont.append(caja);
  }
}

// interactivo: el usuario pulsó «Comprobar» (si hace falta, se va a Google a dar permiso).
async function comprobarInforme(interactivo) {
  const numero = actual.numero;
  if (!Drive.hayPermiso()) {
    if (!interactivo) return;
    try { localStorage.setItem("tras-google", "comprobar"); } catch {}
    return Drive.pedirPermiso(numero);
  }
  $("btn-comprobar").disabled = true;
  if (interactivo) $("informe-detalle").textContent = "Comprobando en Drive…";
  try {
    const e = await Drive.estadoInforme(actual, carpeta(actual));
    if (actual?.numero !== numero) return;
    if (!e) {
      if (interactivo) { try { localStorage.setItem("tras-google", "comprobar"); } catch {} Drive.pedirPermiso(numero); }
      return;
    }
    ultimoEstado = e;
    actual.estadoInforme = resumirEstado(e);
    alTerminar(actual, e);
    await tocar();
    Encargos.pintarFicha(actual);
    pintarMinuta();
    pintarInforme();
    // El borrador para revisar se descarga en cuanto aparece (o cambia).
    if (e.fase === "borrador" && e.borrador && actual.borradorPdf?.modificado !== e.borrador.modificado) {
      $("informe-detalle").textContent = "Descargando el borrador…";
      const blob = await Drive.descargar(e.borrador.id);
      if (actual?.numero !== numero) return;
      actual.borradorPdf = { blob, nombre: e.borrador.nombre, modificado: e.borrador.modificado };
      await tocar();
      pintarInforme();
    }
    // El PDF del informe se guarda en el iPhone para verlo dentro de la app (también sin conexión).
    if (e.fase === "hecho" && e.pdf && actual.informePdf?.modificado !== e.pdf.modificado) {
      $("informe-detalle").textContent = "Descargando el PDF del informe…";
      const blob = await Drive.descargar(e.pdf.id);
      if (actual?.numero !== numero) return;
      actual.informePdf = { blob, nombre: e.pdf.nombre, modificado: e.pdf.modificado };
      await tocar();
      pintarInforme();
    }
  } catch (err) {
    if (interactivo) $("informe-detalle").textContent = "No se pudo comprobar: " + err.message;
  } finally {
    $("btn-comprobar").disabled = false;
  }
}
$("btn-comprobar").onclick = () => comprobarInforme(true);

$("form-dudas").onsubmit = async ev => {
  ev.preventDefault();
  const dudas = ultimoEstado?.dudas || [];
  const borrador = actual.borradorRespuestas || {};
  const respuestas = dudas.map(d => ({ id: d.id, pregunta: d.pregunta, respuesta: (borrador[d.id] || "").trim() }));
  if (!respuestas.some(r => r.respuesta)) { alert("No has contestado ninguna duda."); return; }
  const vacias = respuestas.filter(r => !r.respuesta).length;
  if (vacias && !confirm(`Hay ${vacias} duda${vacias === 1 ? "" : "s"} sin contestar. ¿Enviar igualmente?`)) return;
  const boton = $("btn-responder");
  boton.disabled = true;
  try {
    if (!Drive.hayPermiso()) { try { localStorage.setItem("tras-google", "responder"); } catch {} }
    const ok = await Drive.responder(actual, carpeta(actual), respuestas);
    if (!ok) return;   // se ha ido a Google; al volver se envían solas
    try { localStorage.removeItem("tras-google"); } catch {}
    ultimoEstado = { ...ultimoEstado, respondidas: true };
    actual.estadoInforme = { ...resumirEstado(ultimoEstado), comprobado: Date.now() };
    actual.borradorRespuestas = {};
    await tocar();
    pintarInforme();
  } catch (err) {
    $("informe-detalle").textContent = "No se pudieron enviar: " + err.message;
  } finally {
    boton.disabled = false;
  }
};

// ---------- Revisión del borrador ----------
$("revision-texto").addEventListener("input", () => { actual.comentarioRevision = $("revision-texto").value; tocar(); });

async function enviarRevision(accion) {
  const comentarios = $("revision-texto").value.trim();
  if (accion === "cambios" && !comentarios) { alert("Escribe qué quieres cambiar."); $("revision-texto").focus(); return; }
  if (accion === "aprobar" && !confirm(comentarios
    ? "Has escrito cambios. ¿Aprobar igualmente? Se aplicarán como retoques finales antes del PDF."
    : "¿El borrador está bien? El PC generará el PDF final.")) return;
  const botones = [$("btn-cambios"), $("btn-aprobar")];
  botones.forEach(b => b.disabled = true);
  try {
    if (!Drive.hayPermiso()) { try { localStorage.setItem("tras-google", "revision-" + accion); } catch {} }
    const ok = await Drive.enviarRevision(actual, carpeta(actual), accion, comentarios);
    if (!ok) return;   // se ha ido a Google; al volver se envía sola
    try { localStorage.removeItem("tras-google"); } catch {}
    actual.ultimaRevision = accion;
    actual.comentarioRevision = "";
    actual.estadoInforme = { ...actual.estadoInforme, revisionEnviada: true, comprobado: Date.now() };
    if (ultimoEstado) ultimoEstado = { ...ultimoEstado, revisionEnviada: true };
    await tocar();
    pintarInforme();
  } catch (err) {
    $("informe-detalle").textContent = "No se pudo enviar: " + err.message;
  } finally {
    botones.forEach(b => b.disabled = false);
  }
}
$("form-revision").onsubmit = ev => { ev.preventDefault(); enviarRevision("cambios"); };
$("btn-aprobar").onclick = () => enviarRevision("aprobar");

// ---------- Lector de PDF (informe final y borrador) ----------
let pdfjs = null;
let pdfAbierto = 0;   // para cancelar el pintado si se cierra a medias
$("btn-pdf").onclick = () => abrirPdf(actual.informePdf);
$("btn-borrador").onclick = () => abrirPdf(actual.borradorPdf);
async function abrirPdf(pdf) {
  if (!pdf) return;
  const yo = ++pdfAbierto;
  const cont = $("pdf-paginas");
  cont.innerHTML = "<p>Abriendo el informe…</p>";
  $("pdf-titulo").textContent = pdf.nombre.replace(/\.pdf$/i, "");
  const archivo = new File([pdf.blob], pdf.nombre, { type: "application/pdf" });
  $("btn-compartir-pdf").hidden = !navigator.canShare?.({ files: [archivo] });
  $("btn-compartir-pdf").onclick = () => navigator.share({ files: [archivo], title: pdf.nombre }).catch(() => {});
  mostrar("vista-pdf");
  try {
    if (!pdfjs) {
      pdfjs = await import("./pdfjs/pdf.min.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs/pdf.worker.min.mjs", location.href).href;
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await pdf.blob.arrayBuffer()) }).promise;
    if (yo !== pdfAbierto) return;
    cont.innerHTML = "";
    const ancho = cont.clientWidth - 16;
    const nitidez = Math.min(window.devicePixelRatio || 1, 2) * 1.5;   // permite ampliar con los dedos
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      if (yo !== pdfAbierto) return;
      const vista = pagina.getViewport({ scale: (ancho / pagina.getViewport({ scale: 1 }).width) * nitidez });
      const c = document.createElement("canvas");
      c.width = Math.floor(vista.width);
      c.height = Math.floor(vista.height);
      cont.appendChild(c);
      await pagina.render({ canvasContext: c.getContext("2d"), viewport: vista }).promise;
    }
  } catch (err) {
    if (yo === pdfAbierto) cont.innerHTML = `<p>No se pudo abrir el PDF: ${err.message}</p>`;
  }
}
$("btn-cerrar-pdf").onclick = () => {
  pdfAbierto++;
  $("pdf-paginas").innerHTML = "";   // libera la memoria de las páginas
  mostrar("vista-detalle");
};

// ---------- Visor ----------
function verFoto(f, url) {
  fotoAbierta = f;
  $("foto-grande").src = url;
  mostrar("vista-foto");
}
$("btn-cerrar-foto").onclick = () => mostrar("vista-detalle");
$("btn-borrar-foto").onclick = async () => {
  if (!confirm("¿Borrar esta foto?")) return;
  await DB.borrarFoto(fotoAbierta.id);
  await pintarGaleria();
  mostrar("vista-detalle");
};

// ---------- Nuevo / editar ----------
function abrirDialogo(s) {
  editando = s ? s.numero : null;
  $("dialogo-titulo").textContent = s ? "Editar siniestro" : "Nuevo siniestro";
  $("f-numero").value = s ? s.numero : "";
  $("f-compania").value = s ? s.compania : "Zurich";
  $("f-direccion").value = s ? s.direccion : "";
  $("f-tomador").value = s?.encargo?.tomador || "";
  $("f-telefono").value = s?.encargo?.telefono || "";
  $("f-error").textContent = "";
  $("btn-borrar-siniestro").hidden = !s;
  $("dialogo").showModal();
}
$("btn-nuevo").onclick = () => abrirDialogo(null);
$("btn-editar").onclick = () => abrirDialogo(actual);
$("btn-cancelar").onclick = () => $("dialogo").close();

$("formulario").onsubmit = async e => {
  e.preventDefault();
  const numero = limpiar($("f-numero").value);
  const direccion = limpiar($("f-direccion").value);
  if (!numero || !direccion) {
    $("f-error").textContent = "Faltan el nº de siniestro o la dirección.";
    return;
  }
  if (numero !== editando && await DB.siniestro(numero)) {
    $("f-error").textContent = "Ya existe un siniestro con ese número.";
    return;
  }
  const previo = editando ? await DB.siniestro(editando) : null;
  const s = {
    ...(previo || { notas: "", creado: Date.now(), estado: "pendiente" }),
    numero, direccion, compania: $("f-compania").value, actualizado: Date.now(),
  };
  const tomador = $("f-tomador").value.trim(), telefono = $("f-telefono").value.trim();
  if (tomador || telefono || s.encargo) s.encargo = { ...(s.encargo || {}), tomador, telefono };
  if (previo && numero !== editando) await DB.renombrarSiniestro(editando, s);
  else await DB.guardarSiniestro(s);
  $("dialogo").close();
  await abrir(numero);
};

// Borra del iPhone el siniestro con sus fotos, notas, mediciones y croquis (lo que ya está en el PC se queda).
async function borrarSiniestro(numero) {
  const fotos = await DB.fotos(numero);
  const sinSubir = fotos.filter(f => !f.subida).length;
  const aviso = sinSubir ? `\n\n⚠️ ${sinSubir} foto${sinSubir === 1 ? "" : "s"} aún no se ha${sinSubir === 1 ? "" : "n"} pasado al PC y se perderá${sinSubir === 1 ? "" : "n"}.` : "";
  if (!confirm(`¿Borrar el siniestro ${numero} y sus ${fotos.length} fotos de este iPhone?\nNo se puede deshacer.${aviso}`)) return false;
  await DB.borrarSiniestro(numero);
  actual = null;
  await pintarLista();
  mostrar("vista-lista");
  return true;
}

$("btn-borrar-siniestro").onclick = async () => {
  if (await borrarSiniestro(editando)) $("dialogo").close();
};

// ---------- Arranque ----------
// Pide al navegador que no borre los datos por falta de espacio.
navigator.storage?.persist?.();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
window.addEventListener("pagehide", guardarNotas);
document.addEventListener("visibilitychange", () => { if (document.hidden) guardarNotas(); });

// Encargos nuevos del PC: se buscan solos al abrir la app (si hay permiso de Drive) y con el botón.
async function buscarEncargos(interactivo) {
  const boton = $("btn-buscar-encargos");
  boton.disabled = true;
  try {
    const n = await Encargos.importar(interactivo, t => { $("estado-encargos").textContent = t; });
    if (n) await pintarLista();
  } catch (e) {
    $("estado-encargos").textContent = "No se pudo buscar: " + e.message;
  } finally {
    boton.disabled = false;
  }
}
$("btn-buscar-encargos").onclick = () => buscarEncargos(true);

(async () => {
  await pintarLista();
  // Si volvemos de dar permiso en Google, seguimos con lo que se quedó a medias.
  const vuelta = Drive.volverDeGoogle();
  let trasEncargos = false;
  try { trasEncargos = localStorage.getItem("tras-google") === "encargos"; if (trasEncargos) localStorage.removeItem("tras-google"); } catch {}
  if (trasEncargos || !vuelta) buscarEncargos(trasEncargos);
  if (!vuelta?.numero || !await DB.siniestro(vuelta.numero)) return;
  await abrir(vuelta.numero);
  let conInforme = false, tras = null;
  try {
    conInforme = localStorage.getItem("pedir-informe") === vuelta.numero;
    tras = localStorage.getItem("tras-google");
    localStorage.removeItem("tras-google");
  } catch {}
  if (vuelta.error) $("estado-sync").textContent = vuelta.error;
  else if (tras === "comprobar") comprobarInforme(true);
  else if (tras?.startsWith("revision-")) {
    await comprobarInforme(true);
    if (!$("form-revision").hidden) enviarRevision(tras.slice(9));
  }
  else if (tras === "responder") {
    await comprobarInforme(true);
    if (!$("form-dudas").hidden) $("form-dudas").requestSubmit();
  }
  else sincronizar(conInforme);
})();
