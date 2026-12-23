// Honorarios de Miguel Hinojosa (TABLA_HONORARIOS_MIGUEL_HINOJOSA_2.pdf) y sección de Facturación.
//
// Con valoración: el % del tramo sobre la valoración de daños; si no llega al mínimo del tramo,
// el mínimo. Hasta 300 € es fijo (24 €). Sin valoración: el mínimo (24 €).
// Solo si la inspección es «Visita presencial» se suman 6,50 € (desplazamiento y fotos);
// en video peritación o contacto, no.
// Más de 6.000 €: «Consultar», el honorario se pone a mano (y se suma el plus si es presencial).
// A la base se le suma el IVA (21 %) y se le resta el IRPF (15 %).
//
//   s.minuta = { valoracion, concepto, base, iva, irpf, total, fecha, manual,
//                facturado: "AAAA-MM-DD" | null, factura: "nº", cobrado: "AAAA-MM-DD" | null }
const Honorarios = (() => {
  const PLUS = 6.5, IVA = 0.21, IRPF = 0.15;
  const TRAMOS = [   // [hasta, %, mínimo]
    [300, null, 24],
    [600, 4.8, 27],
    [1200, 3.6, 33],
    [1800, 3.0, 43],
    [3000, 2.7, 54],
    [4500, 2.4, 81],
    [6000, 2.25, 110.01],
  ];
  const SIN_VALORACION = 24;
  const r2 = n => Math.round(Number((n * 100).toFixed(6))) / 100;   // 8,925 → 8,93 (sin errores de coma flotante)
  const euros = n => (n ?? 0).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

  // Honorario sin plus: { concepto, honorario } o null si hay que consultar (más de 6.000 €).
  function calcular(valoracion) {
    const v = Number(valoracion) || 0;
    if (v <= 0) return { concepto: "Sin valoración (mínimo)", honorario: SIN_VALORACION };
    const tramo = TRAMOS.find(t => v <= t[0]);
    if (!tramo) return null;
    const [hasta, pct, min] = tramo;
    const porcentaje = pct == null ? 0 : v * pct / 100;
    const concepto = `Valoración ${euros(v)} · ` + (pct == null ? "fijo hasta 300 €"
      : porcentaje < min ? `mínimo del tramo hasta ${hasta.toLocaleString("es-ES")} €`
      : `${pct.toLocaleString("es-ES")} %`);
    return { concepto, honorario: r2(Math.max(min, porcentaje)) };
  }

  // presencial: la inspección fue «Visita presencial» → +6,50 €.
  function minuta(valoracion, presencial, honorarioManual) {
    const c = honorarioManual != null ? { concepto: "Honorario a mano", honorario: r2(honorarioManual) } : calcular(valoracion);
    if (!c) return null;
    const plus = presencial ? PLUS : 0;
    const base = r2(c.honorario + plus);
    const iva = r2(base * IVA), irpf = r2(base * IRPF);
    return { valoracion: Number(valoracion) || 0, concepto: c.concepto, honorario: c.honorario, plus, base, iva, irpf,
      total: r2(base + iva - irpf), manual: honorarioManual != null };
  }

  const esPresencial = s => s.modalidad === "Visita presencial";

  // Apunta (o recalcula) la minuta de un siniestro, conservando lo ya facturado o cobrado.
  function apuntar(s, valoracion, honorarioManual) {
    const m = minuta(valoracion, esPresencial(s), honorarioManual);
    if (!m) return false;
    s.minuta = { ...(s.minuta || {}), ...m, fecha: s.minuta?.fecha || hoy() };
    return true;
  }

  // ---------- Pantalla de facturación ----------
  let mes = null;   // se fija al abrir la pantalla (hoy() está en app.js, que carga después)
  let compania = "";
  const marcados = new Set();

  function el(etiqueta, props = {}, hijos = []) {
    const e = Object.assign(document.createElement(etiqueta), props);
    e.append(...hijos);
    return e;
  }
  const nombreMes = m => new Date(m + "-15").toLocaleDateString("es-ES", { month: "long", year: "numeric" });

  async function pintar() {
    mes ||= hoy().slice(0, 7);
    const todos = (await DB.siniestros()).filter(s => s.minuta);
    const delMes = todos.filter(s => s.minuta.fecha.slice(0, 7) === mes && (!compania || s.compania === compania));
    const cont = $("facturacion");
    cont.innerHTML = "";

    const anterior = el("button", { className: "btn-texto", textContent: "‹" });
    const siguiente = el("button", { className: "btn-texto", textContent: "›" });
    const mover = d => { const f = new Date(mes + "-15"); f.setMonth(f.getMonth() + d); mes = f.toISOString().slice(0, 7); pintar(); };
    anterior.onclick = () => mover(-1);
    siguiente.onclick = () => mover(1);
    const filtro = el("select", { className: "selector" }, ["", "Zurich", "Sabadell"].map(c =>
      el("option", { value: c, textContent: c || "Todas las compañías", selected: c === compania })));
    filtro.onchange = () => { compania = filtro.value; pintar(); };
    cont.append(el("div", { className: "fact-mes" }, [anterior, el("h3", { textContent: nombreMes(mes) }), siguiente]), filtro);

    const suma = (lista, k) => r2(lista.reduce((a, s) => a + (s.minuta[k] || 0), 0));
    const tarjeta = (titulo, valor, extra = "") => el("div", { className: "fact-tarjeta" }, [
      el("span", { textContent: titulo }), el("b", { textContent: valor }), el("small", { textContent: extra })]);
    const porCompania = ["Zurich", "Sabadell"].map(c => {
      const l = delMes.filter(s => s.compania === c);
      return l.length ? `${c}: ${l.length} · ${euros(suma(l, "base"))}` : "";
    }).filter(Boolean).join("  ·  ");
    cont.append(el("div", { className: "fact-totales" }, [
      tarjeta("Informes", String(delMes.length), porCompania),
      tarjeta("Base", euros(suma(delMes, "base")), `IVA ${euros(suma(delMes, "iva"))} · IRPF −${euros(suma(delMes, "irpf"))}`),
      tarjeta("Total a cobrar", euros(suma(delMes, "total"))),
    ]));

    const sinFacturar = todos.filter(s => !s.minuta.facturado && (!compania || s.compania === compania));
    const sinCobrar = todos.filter(s => s.minuta.facturado && !s.minuta.cobrado && (!compania || s.compania === compania));
    cont.append(
      el("div", { className: "fact-resumen" }, [
        el("div", {}, [el("span", { textContent: "Pendiente de facturar" }), el("b", { textContent: `${euros(suma(sinFacturar, "total"))} (${sinFacturar.length})` })]),
        el("div", {}, [el("span", { textContent: "Pendiente de cobro" }), el("b", { textContent: `${euros(suma(sinCobrar, "total"))} (${sinCobrar.length})` })]),
      ]));

    const excel = el("button", { className: "btn-secundario grande ancho-total", textContent: "📊 Excel del mes para facturar" });
    excel.onclick = () => exportar(delMes);
    cont.append(excel);

    lista(cont, "Pendiente de facturar", sinFacturar, "Marcar como facturadas", async elegidos => {
      const n = prompt("Nº de factura (opcional):") ?? null;
      if (n === null) return;
      for (const s of elegidos) await guardar(s, { facturado: hoy(), factura: n.trim() });
    });
    lista(cont, "Facturado, pendiente de cobro", sinCobrar, "Marcar como cobradas", async elegidos => {
      for (const s of elegidos) await guardar(s, { cobrado: hoy() });
    });
    lista(cont, `Informes de ${nombreMes(mes)}`, delMes, null);
  }

  async function guardar(s, cambios) {
    const fresco = await DB.siniestro(s.numero);
    fresco.minuta = { ...fresco.minuta, ...cambios };
    await DB.guardarSiniestro(fresco);
  }

  function lista(cont, titulo, siniestros, accion, alPulsar) {
    cont.append(el("h4", { className: "sub", textContent: `${titulo} (${siniestros.length})` }));
    if (!siniestros.length) { cont.append(el("p", { className: "subtitulo", textContent: "Nada por aquí." })); return; }
    const ul = el("ul", { className: "fact-lista" });
    for (const s of siniestros.sort((a, b) => a.minuta.fecha.localeCompare(b.minuta.fecha))) {
      const m = s.minuta;
      const casilla = el("input", { type: "checkbox", checked: marcados.has(s.numero) });
      casilla.onclick = e => e.stopPropagation();
      casilla.onchange = () => casilla.checked ? marcados.add(s.numero) : marcados.delete(s.numero);
      const estado = m.cobrado ? `Cobrado ${fechaBonita(m.cobrado)}` : m.facturado ? `Facturado ${fechaBonita(m.facturado)}${m.factura ? " · nº " + m.factura : ""}` : "Sin facturar";
      const li = el("li", {}, [
        ...(accion ? [casilla] : []),
        el("div", { className: "fact-info" }, [
          el("b", { textContent: `${s.numero} · ${s.compania}` }),
          el("span", { textContent: s.direccion }),
          el("small", { textContent: `${fechaBonita(m.fecha)} · ${m.concepto} · ${estado}` }),
        ]),
        el("b", { className: "fact-importe", textContent: euros(m.total) }),
      ]);
      li.querySelector(".fact-info").onclick = () => abrir(s.numero);
      ul.append(li);
    }
    cont.append(ul);
    if (accion) {
      const b = el("button", { className: "btn-primario grande ancho-total", textContent: accion });
      b.onclick = async () => {
        const elegidos = siniestros.filter(s => marcados.has(s.numero));
        if (!elegidos.length) { alert("Marca primero los informes."); return; }
        await alPulsar(elegidos);
        elegidos.forEach(s => marcados.delete(s.numero));
        pintar();
      };
      cont.append(b);
    }
  }

  // CSV con punto y coma y BOM: Excel en español lo abre directamente con tildes y decimales bien.
  function exportar(siniestros) {
    if (!siniestros.length) { alert("Este mes no hay informes con minuta."); return; }
    const num = n => (n ?? 0).toFixed(2).replace(".", ",");
    const celda = t => `"${String(t ?? "").replace(/"/g, '""')}"`;
    const filas = [["Fecha informe", "Compañía", "Nº siniestro", "Dirección", "Tomador", "Valoración", "Concepto",
      "Base", "IVA 21%", "IRPF 15%", "Total", "Nº factura", "Facturado", "Cobrado"]];
    for (const s of siniestros) {
      const m = s.minuta;
      filas.push([fechaBonita(m.fecha), s.compania, s.numero, s.direccion, s.encargo?.tomador || "", num(m.valoracion),
        m.concepto, num(m.base), num(m.iva), num(m.irpf), num(m.total), m.factura || "", fechaBonita(m.facturado), fechaBonita(m.cobrado)]);
    }
    const csv = "\uFEFF" + filas.map(f => f.map(celda).join(";")).join("\r\n");
    const nombre = `honorarios_${mes}${compania ? "_" + compania : ""}.csv`;
    const archivo = new File([csv], nombre, { type: "text/csv" });
    if (navigator.canShare?.({ files: [archivo] })) navigator.share({ files: [archivo], title: nombre }).catch(() => {});
    else {
      const a = el("a", { href: URL.createObjectURL(archivo), download: nombre });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  }

  // Si cambia el tipo de inspección, la minuta se recalcula (con o sin los 6,50 €).
  function recalcular(s) {
    if (!s.minuta) return;
    apuntar(s, s.minuta.valoracion, s.minuta.manual ? s.minuta.honorario : undefined);
  }

  return { calcular, minuta, apuntar, recalcular, esPresencial, pintar, euros };
})();
