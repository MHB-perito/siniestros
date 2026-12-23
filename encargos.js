// Estados del siniestro, secciones del menú, encargos que crea el PC, avisos y antecedentes.
//
// El PC lee los correos de encargo y deja en Siniestros/<nº>_<dirección>/encargo.json:
// { numero, compania, direccion, fechaEncargo, tomador, telefono, telefono2, direccionCompleta,
//   descripcion, fechaOcurrencia, fechaDeclaracion, tipoSiniestro,
//   poliza: { numero, producto, efecto, continente, contenido, franquicia, anioConstruccion, m2 },
//   avisos: ["…"], antecedentes: [{ numero, fecha, causa, resultado }], faltan: ["…"] }
// La app lo importa y crea (o completa) la ficha en el iPhone.
const Encargos = (() => {
  const ESTADOS = [
    ["pendiente", "Pendiente de cita"],
    ["citado", "Citado"],
    ["visitado", "Visitado"],
    ["pedido", "Informe pedido"],
    ["hecho", "Informe hecho"],
    ["enviado", "Enviado"],
  ];
  const NOMBRE = Object.fromEntries(ESTADOS);
  const SECCIONES = {
    pendientes: { titulo: "Pendientes de visita", icono: "📥", estados: ["pendiente", "citado"] },
    visitados: { titulo: "Visitados", icono: "🏠", estados: ["visitado", "pedido", "hecho"] },
    enviados: { titulo: "Enviados", icono: "📤", estados: ["enviado"] },
  };

  // Siniestros de antes de esta versión no tienen estado: se deduce de lo que tienen.
  function estadoDe(s) {
    if (s.estado) return s.estado;
    if (s.estadoInforme?.fase === "hecho") return "hecho";
    if (s.informePedido) return "pedido";
    if (s.modalidad || s.notas?.trim() || s.fechaVisita) return "visitado";
    return s.cita ? "citado" : "pendiente";
  }
  const seccionDe = s => Object.keys(SECCIONES).find(k => SECCIONES[k].estados.includes(estadoDe(s)));
  const orden = e => ESTADOS.findIndex(x => x[0] === e);

  // Solo avanza (salvo que se fuerce desde los botones de estado).
  function avanzar(s, nuevo, forzar = false) {
    if (!forzar && orden(estadoDe(s)) >= orden(nuevo)) return false;
    s.estado = nuevo;
    s.estadoFecha = { ...(s.estadoFecha || {}), [nuevo]: hoy() };
    return true;
  }

  const fechaDe = s => s.encargo?.fechaEncargo || new Date(s.creado || Date.now()).toISOString().slice(0, 10);
  const dias = f => Math.max(0, Math.round((new Date(hoy()) - new Date(f)) / 864e5));

  // ---------- Teléfono, WhatsApp y mapa ----------
  function telefonoLimpio(t) {
    let n = String(t || "").replace(/[^\d+]/g, "");
    if (n.startsWith("00")) n = "+" + n.slice(2);
    if (/^[6789]\d{8}$/.test(n)) n = "+34" + n;
    return n;
  }
  function enlaceWhatsApp(s) {
    const tel = telefonoLimpio(s.encargo?.telefono || s.telefono).replace("+", "");
    if (!tel) return "";
    const nombre = s.encargo?.tomador ? ` ${s.encargo.tomador}` : "";
    const texto = `Buenos días${nombre}. Soy Miguel Hinojosa, perito de ${s.compania}, por el siniestro nº ${s.numero} ` +
      `en ${s.encargo?.direccionCompleta || s.direccion}. ¿Qué día y hora le vendría bien para la visita? Un saludo.`;
    return `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
  }
  const enlaceMapa = s => "https://www.google.com/maps/search/?api=1&query=" +
    encodeURIComponent(s.encargo?.direccionCompleta || s.direccion);

  // ---------- Avisos antes de la visita ----------
  function avisos(s) {
    const e = s.encargo || {}, p = e.poliza || {};
    const lista = [...(e.avisos || [])].map(t => ({ texto: t, grave: false }));
    const diasEntre = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
    if (p.efecto && e.fechaOcurrencia) {
      const d = diasEntre(p.efecto, e.fechaOcurrencia);
      if (d < 0) lista.push({ texto: `El siniestro (${fechaBonita(e.fechaOcurrencia)}) es ANTERIOR al efecto de la póliza (${fechaBonita(p.efecto)}).`, grave: true });
      else if (d <= 90) lista.push({ texto: `Póliza contratada solo ${d} días antes del siniestro (efecto ${fechaBonita(p.efecto)}).`, grave: d <= 30 });
    }
    if (e.fechaOcurrencia && e.fechaDeclaracion) {
      const d = diasEntre(e.fechaOcurrencia, e.fechaDeclaracion);
      if (d > 30) lista.push({ texto: `Declarado ${d} días después de ocurrir.`, grave: d > 90 });
    }
    if (p.contenido === 0) lista.push({ texto: "Contenido NO contratado.", grave: false });
    if (p.continente === 0) lista.push({ texto: "Continente NO contratado.", grave: false });
    if (p.franquicia > 0) lista.push({ texto: `Franquicia de ${Honorarios.euros(p.franquicia)}.`, grave: false });
    const tiempo = Meteo.aviso(s);
    if (tiempo) lista.push(tiempo);
    if (e.faltan?.length) lista.push({ texto: "Falta: " + e.faltan.join(", ") + ".", grave: false });
    return lista;
  }

  // ---------- Antecedentes: lo que diga el PC y lo que hay en este iPhone ----------
  const normalDir = t => normal(t || "").replace(/\b(calle|c\/|avda|avenida|av|urb|urbanizacion|plaza|pza|n[ºo]?|portal|piso|pta|puerta)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
  async function antecedentes(s) {
    const lista = (s.encargo?.antecedentes || []).map(a => ({ ...a, origen: "PC" }));
    const pol = s.encargo?.poliza?.numero, tel = telefonoLimpio(s.encargo?.telefono), dir = normalDir(s.direccion);
    for (const o of await DB.siniestros()) {
      if (o.numero === s.numero || lista.some(a => a.numero === o.numero)) continue;
      const motivos = [];
      if (pol && o.encargo?.poliza?.numero === pol) motivos.push("misma póliza");
      if (dir.length > 6 && normalDir(o.direccion) === dir) motivos.push("misma dirección");
      if (tel && telefonoLimpio(o.encargo?.telefono) === tel) motivos.push("mismo teléfono");
      if (motivos.length) lista.push({ numero: o.numero, fecha: fechaDe(o), causa: Guion.nombreTipo(o) || "", resultado: motivos.join(", "), origen: "app" });
    }
    return lista;
  }

  // ---------- Ficha: datos del encargo ----------
  function el(etiqueta, props = {}, hijos = []) {
    const e = Object.assign(document.createElement(etiqueta), props);
    e.append(...hijos);
    return e;
  }
  const num = n => n == null || n === "" ? "" : (typeof n === "number" ? n.toLocaleString("es-ES") : n);

  async function pintarFicha(s) {
    const e = s.encargo || {}, p = e.poliza || {};
    // Estado: fila de botones para cambiarlo a mano
    const est = estadoDe(s);
    const fila = $("estados");
    fila.innerHTML = "";
    for (const [clave, nombre] of ESTADOS) {
      const b = el("button", { type: "button", className: "estado-btn" + (clave === est ? " activo" : ""), textContent: nombre });
      b.onclick = async () => { avanzar(actual, clave, true); await tocar(); pintarFicha(actual); };
      fila.append(b);
    }
    $("dias-encargo").textContent = `Encargo del ${fechaBonita(fechaDe(s))} · lleva ${dias(fechaDe(s))} días`;

    // Contacto
    const tel = telefonoLimpio(e.telefono || s.telefono);
    $("enc-tomador").textContent = e.tomador || s.tomador || "";
    $("enc-tomador").hidden = !(e.tomador || s.tomador);
    $("btn-llamar-asegurado").hidden = !tel;
    $("btn-llamar-asegurado").href = "tel:" + tel;
    $("btn-whatsapp").hidden = !tel;
    $("btn-whatsapp").href = enlaceWhatsApp(s);
    $("btn-mapa").href = enlaceMapa(s);
    $("det-cita").value = s.cita || "";

    // Avisos
    const av = avisos(s);
    const cajaAv = $("avisos");
    cajaAv.innerHTML = "";
    cajaAv.hidden = !av.length;
    av.forEach(a => cajaAv.append(el("div", { className: "aviso" + (a.grave ? " grave" : ""), textContent: (a.grave ? "🚨 " : "⚠️ ") + a.texto })));

    // Parte y póliza
    const datos = $("enc-datos");
    datos.innerHTML = "";
    const dato = (k, v) => { if (v !== "" && v != null) datos.append(el("div", {}, [el("span", { textContent: k }), el("b", { textContent: v })])); };
    dato("Ocurrencia", fechaBonita(e.fechaOcurrencia));
    dato("Declaración", fechaBonita(e.fechaDeclaracion));
    dato("Póliza", [p.numero, p.producto].filter(Boolean).join(" · "));
    dato("Efecto", fechaBonita(p.efecto));
    dato("Continente", p.continente != null ? Honorarios.euros(p.continente) : "");
    dato("Contenido", p.contenido != null ? Honorarios.euros(p.contenido) : "");
    dato("Franquicia", p.franquicia != null ? Honorarios.euros(p.franquicia) : "");
    dato("Año construcción", num(p.anioConstruccion));
    dato("Superficie", p.m2 ? `${num(p.m2)} m²` : "");
    dato("Teléfono 2", e.telefono2 || "");
    $("enc-descripcion").textContent = e.descripcion || "";
    $("enc-descripcion").hidden = !e.descripcion;
    $("bloque-encargo").hidden = !s.encargo;

    // Antecedentes
    const ant = await antecedentes(s);
    const cajaAnt = $("antecedentes");
    cajaAnt.innerHTML = "";
    $("bloque-antecedentes").hidden = !ant.length;
    $("resumen-antecedentes").textContent = ant.length ? `(${ant.length})` : "";
    for (const a of ant) {
      const li = el("div", { className: "antecedente" }, [
        el("b", { textContent: `${a.numero}${a.fecha ? " · " + fechaBonita(a.fecha) : ""}` }),
        el("span", { textContent: [a.causa, a.resultado].filter(Boolean).join(" — ") }),
      ]);
      if (a.origen === "app") li.onclick = () => abrir(a.numero);
      cajaAnt.append(li);
    }
  }

  $("det-cita").onchange = async () => {
    actual.cita = $("det-cita").value;
    if (actual.cita) avanzar(actual, "citado");
    await tocar();
    pintarFicha(actual);
  };

  // ---------- Importar encargos desde Drive ----------
  // interactivo: el usuario pulsó «Buscar encargos» (si hace falta, va a Google a dar permiso).
  async function importar(interactivo, aviso = () => {}) {
    if (!Drive.hayPermiso()) {
      if (interactivo) { try { localStorage.setItem("tras-google", "encargos"); } catch {} Drive.pedirPermiso(""); }
      return 0;
    }
    aviso("Buscando encargos nuevos en Drive…");
    const lista = await Drive.encargos();
    if (!lista) { if (interactivo) Drive.pedirPermiso(""); return 0; }
    const existentes = new Map((await DB.siniestros()).map(s => [s.numero, s]));
    let nuevos = 0;
    for (const a of lista) {
      const numero = limpiar(a.carpeta.split("_")[0]);
      const previo = existentes.get(numero);
      if (previo?.encargoDrive === a.modificado) continue;
      let j;
      try { j = await Drive.leerJson(a.id); } catch { continue; }
      const direccion = limpiar(a.carpeta.slice(a.carpeta.indexOf("_") + 1)) || limpiar(j.direccion || "");
      const s = previo || { numero, direccion, notas: "", creado: Date.now(), estado: "pendiente" };
      s.compania = /sabadell/i.test(j.compania || "") ? "Sabadell" : /zurich/i.test(j.compania || "") ? "Zurich" : (s.compania || "Zurich");
      s.encargo = { ...(s.encargo || {}), ...j };
      s.encargoDrive = a.modificado;
      if (!s.tipo && j.tipoSiniestro && Guion.existe(j.tipoSiniestro)) s.tipo = j.tipoSiniestro;
      s.actualizado = Date.now();
      await DB.guardarSiniestro(s);
      if (!previo) nuevos++;
    }
    aviso(nuevos ? `${nuevos} encargo${nuevos === 1 ? "" : "s"} nuevo${nuevos === 1 ? "" : "s"} ✓` : "No hay encargos nuevos.");
    return nuevos;
  }

  return { ESTADOS, NOMBRE, SECCIONES, estadoDe, seccionDe, avanzar, dias, fechaDe, pintarFicha, importar, enlaceWhatsApp, telefonoLimpio };
})();
