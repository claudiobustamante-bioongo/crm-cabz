"use client";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import type { Cfdi, FacturacionData } from "@/lib/types";
import { fmt, fmt2, mesKey, ml } from "@/lib/format";
import { parseCfdi, FORMA_PAGO } from "@/lib/cfdi";
import { TablaFija } from "@/components/TablaFija";
import { Buscador } from "@/components/Buscador";

const TIPO_LABEL = { emitida: "Emitida", recibida: "Recibida", nomina: "Nómina", pago: "Pago (compl.)" } as const;
const TIPO_COLOR = { emitida: "var(--c6)", recibida: "var(--aho)", nomina: "var(--nec)", pago: "var(--gold)" } as const;
const ESTADO = { nueva: ["Nueva", "var(--gus)"], ligada: ["Ligada", "var(--nec)"], revisar: ["Revisar", "var(--deu)"], sin_gasto: ["Sin gasto", "var(--gray-soft)"] } as const;
const DED_LABEL: Record<string, string> = { gmm: "Primas de gastos médicos mayores", medico: "Honorarios médicos, dentales y hospital", ppr: "Aportaciones a PPR / AFORE voluntaria", funeral: "Gastos funerarios", colegiatura: "Colegiaturas", hipoteca: "Intereses hipotecarios", donativo: "Donativos" };

export function Facturacion({ initial, vista = "resumen", filtro, soloLectura = false }: { initial: FacturacionData; vista?: "resumen" | "detalle"; filtro?: { mes?: string; tipo?: string; q?: string }; soloLectura?: boolean }) {
  const ro = soloLectura;
  const base = vista === "detalle" ? "/facturacion/detalle" : "/facturacion";
  const router = useRouter();
  const supabase = createClient();
  const [cfdis, setCfdis] = useState<Cfdi[]>(initial.cfdis.filter((c) => c.tipo !== "emitida"));
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [ftipo, setFtipo] = useState(filtro?.tipo ?? ""); const [fmes, setFmes] = useState(filtro?.mes ?? ""); const [festado, setFestado] = useState(""); const [q, setQ] = useState(filtro?.q ?? "");
  const [frubros, setFrubros] = useState<Set<string>>(new Set());   // ids de rubro o de grupo (varios a la vez)
  const [fmin, setFmin] = useState(""); const [fmax, setFmax] = useState("");
  const [orden, setOrden] = useState<{ col: string; dir: 1 | -1 }>({ col: "Fecha emisión", dir: -1 });
  const [rubrosAbierto, setRubrosAbierto] = useState(false);
  const [creando, setCreando] = useState<Cfdi | null>(null);
  const [cMsi, setCMsi] = useState(0);   // 0 = un solo cargo; N = meses sin intereses
  const [cLibro, setCLibro] = useState("");   // "" = según el rubro
  const [cCuenta, setCCuenta] = useState(initial.cuentas.find((c) => c.nombre === "AMEX")?.id ?? initial.cuentas[0]?.id ?? "");
  const aviso = (t: string) => { setToast(t); setTimeout(() => setToast(""), 9000); };
  const grupos = initial.rubros.filter((r) => !r.padre_id);
  const subsDe = (gid: string) => initial.rubros.filter((r) => r.padre_id === gid);

  /* ---------- subir XML / PDF ---------- */
  const subir = async (files: FileList | null) => {
    if (!files?.length) return; setBusy(true);
    const lista = Array.from(files);
    const xmls = lista.filter((f) => f.name.toLowerCase().endsWith(".xml"));
    const pdfs = lista.filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    let ok = 0, dup = 0; const errs: string[] = []; const otroAnio = new Set<string>();
    try {
      for (const f of xmls) {
        try {
          const p = parseCfdi(await f.text(), initial.rfcPropio);
          if (cfdis.some((c) => c.uuid === p.uuid)) { dup++; continue; }
          const { data: ya } = await supabase.from("cfdi").select("uuid,fecha").eq("uuid", p.uuid).maybeSingle();   // puede estar en otro año
          if (ya) { dup++; otroAnio.add(String(ya.fecha).slice(0, 4)); continue; }
          const anio = p.fecha.slice(0, 4), base = `${initial.userId}/cfdi/${anio}/${p.uuid}`;
          const { error: e1 } = await supabase.storage.from("documentos").upload(`${base}.xml`, f, { contentType: "text/xml", upsert: true });
          if (e1) throw e1;
          const { data: dx, error: e2 } = await supabase.from("documentos").upsert({ nombre: f.name, storage_path: `${base}.xml`, mime: "text/xml", tamano_bytes: f.size, categoria: "cfdi", fecha_documento: p.fecha }, { onConflict: "storage_path" }).select("id").single();
          if (e2) throw e2;
          // PDF con el mismo nombre base (o que contenga el UUID)
          const stem = f.name.replace(/\.xml$/i, "").toLowerCase();
          const pdf = pdfs.find((x) => x.name.toLowerCase().replace(/\.pdf$/, "") === stem || x.name.toLowerCase().includes(p.uuid));
          let pdfId: string | null = null;
          if (pdf) {
            const { error: e3 } = await supabase.storage.from("documentos").upload(`${base}.pdf`, pdf, { contentType: "application/pdf", upsert: true });
            if (!e3) { const { data: dp } = await supabase.from("documentos").upsert({ nombre: pdf.name, storage_path: `${base}.pdf`, mime: "application/pdf", tamano_bytes: pdf.size, categoria: "cfdi", fecha_documento: p.fecha }, { onConflict: "storage_path" }).select("id").single(); pdfId = dp?.id ?? null; }
          }
          const row = {
            uuid: p.uuid, tipo: p.tipo, tipo_comprobante: p.tipo_comprobante, fecha: p.fecha, serie: p.serie, folio: p.folio,
            emisor_rfc: p.emisor_rfc, emisor_nombre: p.emisor_nombre, receptor_rfc: p.receptor_rfc, receptor_nombre: p.receptor_nombre,
            concepto: p.concepto, conceptos: p.conceptos, uso_cfdi: p.uso_cfdi, subtotal: p.subtotal, descuento: p.descuento, iva: p.iva, ret_isr: p.ret_isr, ret_iva: p.ret_iva, otros_impuestos: p.otros_impuestos, total: p.total,
            moneda: p.moneda, tc: p.tc, forma_pago: p.forma_pago, metodo_pago: p.metodo_pago, xml_documento_id: dx.id, pdf_documento_id: pdfId,
            estado: p.tipo === "nomina" || p.tipo === "emitida" || p.tipo === "pago" ? "sin_gasto" : "nueva", relacionados: p.relacionados ?? null,
          };
          const { error: e4 } = await supabase.from("cfdi").insert(row);
          if (e4) throw e4;
          if (p.tipo === "pago" && p.relacionados?.length) {   // marca las facturas PPD que liquida
            await supabase.from("cfdi").update({ pagada_en: p.fecha }).in("uuid", p.relacionados);
            setCfdis((prev) => prev.map((c) => (p.relacionados!.includes(c.uuid) ? { ...c, pagada_en: p.fecha } : c)));
          }
          const { data: v } = await supabase.from("v_cfdi").select("*").eq("uuid", p.uuid).single();
          if (v && p.fecha.startsWith(String(initial.anio))) setCfdis((prev) => [v as Cfdi, ...prev]);
          else otroAnio.add(p.fecha.slice(0, 4));
          ok++;
        } catch (e) { errs.push(`${f.name}: ${(e as Error).message}`); }
      }
      if (!xmls.length && pdfs.length) errs.push("Sube el XML junto con el PDF: el PDF solo se guarda como anexo del XML.");
      const anios = [...otroAnio].filter((a) => a !== String(initial.anio));
      aviso(`${ok} CFDI guardado${ok === 1 ? "" : "s"}${dup ? ` · ${dup} ya existían` : ""}${anios.length ? ` · están en ${anios.join(", ")}: cambia el año arriba` : ""}${errs.length ? ` · error: ${errs[0]}` : ""}`);
      if (errs.length) console.warn(errs);
    } finally { setBusy(false); }
  };

  const sincronizar = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/drive/sync", { method: "POST" }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.statusText);
      aviso(`Drive: ${j.cfdi} CFDI, ${j.pdf} PDF anexos, ${j.extranjeras} extranjeras${j.leidos ? ` (${j.leidos} leídas)` : ""}, ${j.duplicados} repetidas, ${j.errores} errores${j.movidos ? ` · ${j.movidos} ordenados en carpetas` : ""}${j.sin_permiso ? " · para ordenar, comparte la carpeta como Editor" : ""}${j.pendientes ? ` · faltan ${j.pendientes}, vuelve a pulsar` : ""}.`);
      setTimeout(() => window.location.reload(), 2500);
    } catch (e) { aviso("Drive: " + (e as Error).message); } finally { setBusy(false); }
  };

  /* ---------- crear / rubro / estado ---------- */
  const refrescar = async (uuid: string) => {
    const { data: v } = await supabase.from("v_cfdi").select("*").eq("uuid", uuid).single();
    if (v) setCfdis((prev) => prev.map((c) => (c.uuid === uuid ? (v as Cfdi) : c)));
  };
  const desligar = async (c: Cfdi) => {
    const { error } = await supabase.rpc("desligar_cfdi", { p_uuid: c.uuid });
    if (error) return aviso("No se desligó: " + error.message + (/function/i.test(error.message) ? " (corre 19_editar_movimiento.sql)" : ""));
    router.refresh(); await refrescar(c.uuid); aviso("Desligada; el gasto se queda en Gastos.");
  };
  const crearGasto = async (c: Cfdi) => {
    const rubro = initial.rubros.find((r) => r.id === c.rubro_id);
    if (!rubro) return aviso("Elige primero el rubro de la factura.");
    const grupo = initial.rubros.find((r) => r.id === rubro.padre_id);
    const libro = cLibro || (({ Akela: "AKELA", Bioongo: "BIOONGO", Periplo: "PERIPLO" } as Record<string, string>)[grupo?.nombre ?? ""] ?? "PERSONAL");
    setBusy(true);
    try {
      const n = cMsi > 1 ? cMsi : 1;
      const [y, m0, dia] = [+c.fecha.slice(0, 4), +c.fecha.slice(5, 7), +c.fecha.slice(8, 10)];
      const fechaMes = (i: number) => { const d = new Date(Date.UTC(y, m0 - 1 + i, 1)); const ult = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(dia, ult)).padStart(2, "0")}`; };
      const cuota = Math.round((c.total / n) * 100) / 100;
      for (let i = 0; i < n; i++) {
        const monto = i === n - 1 ? Math.round((c.total - cuota * (n - 1)) * 100) / 100 : cuota;   // la última absorbe el redondeo
        const notas = [c.emisor_nombre, n > 1 ? `MSI ${i + 1}/${n} · total ${fmt2(c.total)}` : ""].filter(Boolean).join(" · ");
        const p = { fecha: fechaMes(i), tipo: "gasto", descripcion: rubro.nombre, monto, moneda: c.moneda, cuenta_id: cCuenta, rubro_id: rubro.id, notas, asignaciones: [{ libro, pagador: "CABZ", porcentaje: 100 }], ...(i === 0 ? { cfdi_uuid: c.uuid } : {}) };
        const { error } = await supabase.rpc("registrar_movimiento", { p });
        if (error) throw error;
      }
      await supabase.from("cfdi").update({ estado: "ligada" }).eq("uuid", c.uuid);
      await refrescar(c.uuid); setCreando(null); setCMsi(0);
      aviso(`Gasto creado: ${rubro.nombre} ${fmt2(c.total)} (${initial.cuentas.find((x) => x.id === cCuenta)?.nombre}) · libro ${libro}${n > 1 ? ` · ${n} MSI de ${fmt2(cuota)}` : ""}.`);
    } catch (e) { aviso("No se creó: " + (e as Error).message); alert("No se creó el gasto: " + (e as Error).message); } finally { setBusy(false); }
  };
  /* ---------- ligar a un gasto ya registrado ---------- */
  const [ligando, setLigando] = useState<string | null>(null);   // uuid de la factura
  const sinCfdi = initial.sinCfdi;   // todos los gastos del año (con o sin factura)
  const [ext, setExt] = useState(initial.extranjeras);
  const [ligandoExt, setLigandoExt] = useState<string | null>(null);
  const [creandoExt, setCreandoExt] = useState<string | null>(null);
  const [fx, setFx] = useState({ fecha: "", monto: "", moneda: "MXN", rubro_id: "", cuenta_id: initial.cuentas.find((c) => c.nombre === "AMEX")?.id ?? initial.cuentas[0]?.id ?? "", libro: "", descripcion: "", msi: 0 });
  const crearGastoExt = async (x: typeof ext[number]) => {
    const rubro = initial.rubros.find((r) => r.id === fx.rubro_id); const monto = Number(fx.monto);
    if (!rubro) return aviso("Elige el rubro."); if (!(monto > 0)) return aviso("Monto."); if (!fx.fecha) return aviso("Fecha.");
    const grupo = initial.rubros.find((r) => r.id === rubro.padre_id);
    const libro = fx.libro || (({ Akela: "AKELA", Bioongo: "BIOONGO", Periplo: "PERIPLO" } as Record<string, string>)[grupo?.nombre ?? ""] ?? "PERSONAL");
    setBusy(true);
    try {
      const n = fx.msi > 1 ? fx.msi : 1; const cuota = Math.round((monto / n) * 100) / 100; let primero: string | null = null;
      const [y, m0, dia] = [+fx.fecha.slice(0, 4), +fx.fecha.slice(5, 7), +fx.fecha.slice(8, 10)];
      const fechaMes = (i: number) => { const d = new Date(Date.UTC(y, m0 - 1 + i, 1)); const ult = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(dia, ult)).padStart(2, "0")}`; };
      for (let i = 0; i < n; i++) {
        const m = i === n - 1 ? Math.round((monto - cuota * (n - 1)) * 100) / 100 : cuota;
        const { data, error } = await supabase.rpc("registrar_movimiento", { p: { fecha: fechaMes(i), tipo: "gasto", descripcion: fx.descripcion || x.nombre.replace(/\.pdf$/i, ""), monto: m, moneda: fx.moneda, cuenta_id: fx.cuenta_id, rubro_id: rubro.id, notas: [`Factura extranjera: ${x.nombre}`, n > 1 ? `MSI ${i + 1}/${n} · total ${fmt2(monto)}` : ""].filter(Boolean).join(" · "), asignaciones: [{ libro, pagador: "CABZ", porcentaje: 100 }] } });
        if (error) throw error; if (i === 0) primero = data as string;
      }
      if (primero) await ligarExt(x, primero);
      setCreandoExt(null); aviso(`Gasto creado${n > 1 ? ` en ${n} MSI` : ""} y ligado al comprobante.`);
    } catch (e) { aviso("No se creó: " + (e as Error).message); }
    setBusy(false);
  };
  /* gasto sugerido para una extranjera leída: fecha ±20 días y monto parecido (MXN ±2 %; USD/EUR por rango de tipo de cambio) */
  const sugerido = (x: typeof ext[number]) => {
    if (!x.monto || x.movimiento_id) return null;
    const f0 = new Date((x.fecha_factura ?? x.mes ?? "") + (x.fecha_factura ? "T12:00:00" : "")).getTime(); if (!f0) return null;
    const rango: Record<string, [number, number]> = { MXN: [0.98, 1.02], USD: [16, 22], EUR: [17.5, 25], GBP: [21, 29] };
    const [lo, hi] = rango[x.moneda ?? "MXN"] ?? [0.98, 1.02];
    const ligados = new Set(ext.map((e) => e.movimiento_id).filter(Boolean));
    const c = sinCfdi.filter((g) => !ligados.has(g.id) && Math.abs(new Date(g.fecha + "T12:00:00").getTime() - f0) <= 20 * 86400000 && g.monto_mxn / Number(x.monto) >= lo && g.monto_mxn / Number(x.monto) <= hi)
      .sort((a, b) => Math.abs(new Date(a.fecha + "T12:00:00").getTime() - f0) - Math.abs(new Date(b.fecha + "T12:00:00").getTime() - f0));
    return c[0] ?? null;
  };
  const ligarExt = async (x: typeof ext[number], movId: string | null) => {
    if (!x.documento_id) return;
    const { error } = await supabase.from("documentos").update({ movimiento_id: movId }).eq("id", x.documento_id);
    if (error) return aviso("No se ligó: " + error.message + (/movimiento_id/.test(error.message) ? " (corre 45_extranjeras_ligar.sql)" : ""));
    const { data } = await supabase.from("v_facturas_ext").select("*").eq("drive_id", x.drive_id).maybeSingle();
    setExt((prev) => prev.map((e) => e.drive_id === x.drive_id ? ({ ...e, ...(data ?? {}), movimiento_id: movId } as typeof e) : e));
    setLigandoExt(null); aviso(movId ? "Comprobante ligado al gasto." : "Comprobante desligado.");
  };
  const candidatos = (c: Cfdi) => [...sinCfdi].sort((a, b) => {
    const d = (g: typeof a) => Math.abs(g.monto_mxn - c.total_mxn) / Math.max(1, c.total_mxn) + Math.abs(new Date(g.fecha).getTime() - new Date(c.fecha).getTime()) / 8.64e7 / 60;
    return d(a) - d(b);
  });
  const ligarA = async (c: Cfdi, movId: string) => {
    const { error } = await supabase.rpc("ligar_cfdi", { p_uuid: c.uuid, p_mov: movId });
    if (error) return aviso("No se ligó: " + error.message + (/function/i.test(error.message) ? " (corre 28_varias_facturas.sql)" : ""));
    setLigando(null); await refrescar(c.uuid); aviso("Factura ligada al gasto.");
  };
  const setRubro = async (c: Cfdi, rubro_id: string) => {
    await supabase.from("cfdi").update({ rubro_id: rubro_id || null }).eq("uuid", c.uuid);
    if (c.movimiento_id && rubro_id) await supabase.from("movimientos").update({ rubro_id }).eq("id", c.movimiento_id);
    await refrescar(c.uuid);
  };
  const setEstado = async (c: Cfdi, estado: Cfdi["estado"]) => { await supabase.from("cfdi").update({ estado }).eq("uuid", c.uuid); await refrescar(c.uuid); };
  const abrir = async (path: string | null) => {
    if (!path) return;
    const { data, error } = await supabase.storage.from("documentos").createSignedUrl(path, 300);
    if (error || !data) return aviso("No se pudo abrir el archivo.");
    window.open(data.signedUrl, "_blank");
  };
  /** Abre el archivo en Drive; si la factura no tiene link, abre la búsqueda de Drive por UUID para encontrarlo y pegarlo. */
  const drive = (c: Cfdi) => window.open(c.link_drive || `https://drive.google.com/drive/search?q=${encodeURIComponent(c.uuid.toUpperCase())}`, "_blank");
  const borrar = async (c: Cfdi) => {
    if (!confirm(`¿Borrar la factura ${c.emisor_nombre ?? c.emisor_rfc} ${fmt2(c.total)}? Se desliga del gasto (el gasto se queda).`)) return;
    if (c.movimiento_id) await supabase.from("movimientos").update({ cfdi_uuid: null, tiene_cfdi: false }).eq("id", c.movimiento_id);
    const { error } = await supabase.from("cfdi").delete().eq("uuid", c.uuid);
    if (error) return aviso("No se borró: " + error.message);
    await supabase.storage.from("documentos").remove([c.xml_path, c.pdf_path].filter(Boolean) as string[]);
    setCfdis((prev) => prev.filter((x) => x.uuid !== c.uuid)); router.refresh();
  };

  /* ---------- derivados ---------- */
  const meses = useMemo(() => [...new Set(cfdis.map((c) => mesKey(c.fecha)))].sort(), [cfdis]);
  const COLS: [string, (c: Cfdi) => string | number | null][] = [
    ["Fecha emisión", (c) => c.fecha], ["Tipo", (c) => TIPO_LABEL[c.tipo]], ["Total", (c) => c.total], ["Moneda", (c) => c.moneda], ["Total en MXN", (c) => c.total_mxn],
    ["Emisor", (c) => c.emisor_nombre], ["Receptor", (c) => c.receptor_nombre],
    ["Categoría contable", (c) => c.rubro ? `${c.grupo} › ${c.rubro}` : c.tipo === "nomina" ? "Sueldo" : c.tipo === "emitida" ? "Comisión" : null], ["Uso CFDI", (c) => c.uso_cfdi],
    ["Subtotal", (c) => c.subtotal], ["IVA", (c) => c.iva], ["Ret. ISR", (c) => c.ret_isr], ["Ret. IVA", (c) => c.ret_iva], ["Tipo de cambio", (c) => c.tc],
    ["Forma de pago", (c) => c.forma_pago ? `${c.forma_pago} ${FORMA_PAGO[c.forma_pago] ?? ""}`.trim() : null], ["Método de pago", (c) => c.metodo_pago], ["Vencimiento", (c) => c.vencimiento],
    ["Link Drive", (c) => c.link_drive], ["Confianza", (c) => c.confianza ?? (c.xml_path ? "alta (XML)" : null)], ["Notas", (c) => c.notas], ["Archivo origen", (c) => c.xml_nombre],
    ["RFC emisor", (c) => c.emisor_rfc], ["RFC receptor", (c) => c.receptor_rfc], ["Serie", (c) => c.serie], ["Folio", (c) => c.folio], ["Folio Fiscal (UUID)", (c) => c.uuid.toUpperCase()], ["Concepto", (c) => c.concepto], ["ID", (c) => c.num],
  ];
  const grupoDe = (c: Cfdi) => initial.rubros.find((r) => r.id === c.rubro_id)?.padre_id ?? null;
  const pasaRubro = (c: Cfdi) => !frubros.size || (c.rubro_id ? frubros.has(c.rubro_id) || frubros.has(grupoDe(c) ?? "") : frubros.has("__sin__"));
  const listaSinOrden = cfdis.filter((c) => (!ftipo || c.tipo === ftipo) && (!fmes || mesKey(c.fecha) === fmes) && (!festado || c.estado === festado) && pasaRubro(c)
    && (!fmin || c.total_mxn >= Number(fmin)) && (!fmax || c.total_mxn <= Number(fmax))
    && (!q || `${c.emisor_nombre} ${c.receptor_nombre} ${c.concepto} ${c.folio} ${c.uuid} ${c.emisor_rfc} ${c.rubro ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const valorCol = (c: Cfdi, col: string): string | number => { const f = COLS.find((x) => x[0] === col)?.[1]; const v = f ? f(c) : null; return v == null ? "" : v; };
  const lista = [...listaSinOrden].sort((a, b) => { const va = valorCol(a, orden.col), vb = valorCol(b, orden.col); const r = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "es"); return r * orden.dir; });
  const ordenar = (col: string) => setOrden((o) => (o.col === col ? { col, dir: (o.dir * -1) as 1 | -1 } : { col, dir: ["Fecha emisión", "Total", "Total en MXN", "Subtotal", "IVA"].includes(col) ? -1 : 1 }));
  const flecha = (col: string) => (orden.col === col ? (orden.dir === 1 ? " ▲" : " ▼") : "");
  const tot = (t: Cfdi["tipo"]) => cfdis.filter((c) => c.tipo === t).reduce((a, c) => a + c.total, 0);
  const esSinRubro = (c: Cfdi) => c.tipo === "recibida" && !c.rubro_id;
  const sinRubro = cfdis.filter(esSinRubro).length;
  const sinRubroMes = (mes: string) => cfdis.filter((c) => esSinRubro(c) && c.fecha.startsWith(mes)).length;

  /* ---------- deducciones ---------- */
  const umaAnual = initial.uma * 365, tope5 = umaAnual * 5;
  const topeGeneral = Math.min(initial.ingresoAnual * 0.15, tope5);   // art. 151 último párrafo
  const topePpr = Math.min(initial.ingresoAnual * 0.10, tope5);       // art. 151 fr. V
  const ded = (k: string) => initial.deducciones.find((d) => d.categoria === k);
  const generales = ["gmm", "medico", "funeral", "colegiatura", "hipoteca", "donativo"];
  const sumGen = generales.reduce((a, k) => a + Number(ded(k)?.con_comprobante ?? 0), 0);
  const regGen = generales.reduce((a, k) => a + Number(ded(k)?.registrado ?? 0), 0);
  // PPR: cuenta lo aportado (se acredita con la constancia anual, no con CFDI)
  const pprAportado = Math.max(Number(ded("ppr")?.registrado ?? 0), Number(ded("ppr")?.con_comprobante ?? 0));
  const deducibleGen = Math.min(sumGen, topeGeneral), deduciblePpr = Math.min(pprAportado, topePpr);
  const deducibleTotal = deducibleGen + deduciblePpr;
  // facturas por categoría deducible (recibidas a tu RFC), para ubicarlas rápido
  const catDe = (c: Cfdi) => initial.rubros.find((r) => r.id === c.rubro_id)?.deduccion ?? null;
  /** Facturas vigentes de una categoría: una nota de crédito (E) anula la factura (I) del mismo emisor y monto; ambas se ocultan. */
  const factDed = (k: string) => {
    const todas = cfdis.filter((c) => c.tipo === "recibida" && ["I", "E"].includes(c.tipo_comprobante ?? "I") && catDe(c) === k && (!initial.rfcPropio || c.receptor_rfc === initial.rfcPropio.toUpperCase()))
      .sort((a, b) => a.fecha.localeCompare(b.fecha));
    const fuera = new Set<string>();
    todas.filter((c) => c.tipo_comprobante === "E").forEach((e) => {
      const i = todas.find((c) => !fuera.has(c.uuid) && c.tipo_comprobante !== "E" && c.emisor_rfc === e.emisor_rfc && Math.abs(c.total_mxn - e.total_mxn) < 1 && c.fecha <= e.fecha);
      if (i) { fuera.add(i.uuid); fuera.add(e.uuid); }
    });
    return { vigentes: todas.filter((c) => !fuera.has(c.uuid) && c.tipo_comprobante !== "E").sort((a, b) => b.fecha.localeCompare(a.fecha)), anuladas: fuera.size / 2 };
  };
  const tasa = 0.34;  // tramo marginal estimado; ajustable

  /* ---------- resumen mensual ---------- */
  const mesesRes = [...new Set(initial.mensual.map((m) => m.mes.slice(0, 7)))].sort();
  const cel = (mes: string, tipo: string, k: "facturas" | "total_mxn" | "iva" | "ret_isr" | "ret_iva" | "por_ligar") => initial.mensual.filter((m) => m.mes.startsWith(mes) && (tipo === "*" || m.tipo === tipo)).reduce((a, m) => a + Number(m[k]), 0);

  /* ---------- exportar detalle (mismas columnas que Panel_Facturas_Maestro) ---------- */
  const exportar = () => {
    const esc = (v: string | number | null) => { const t = v == null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const csv = [COLS.map((c) => c[0]).join(","), ...lista.map((c) => COLS.map(([, f]) => esc(f(c))).join(","))].join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })); a.download = `facturas_${initial.anio}.csv`; a.click();
  };
  const editar = async (c: Cfdi, campo: "vencimiento" | "notas" | "link_drive", valor: string) => {
    await supabase.from("cfdi").update({ [campo]: valor || null }).eq("uuid", c.uuid); await refrescar(c.uuid);
  };

  return (
    <section>
      <div className="idea"><b>Cómo funciona</b>Sube tus facturas a la carpeta de Drive «01 - Facturas» (o suéltalas aquí): se guardan en tu Storage privado y se leen emisor, UUID, impuestos y total. Ponle rubro a una factura y todas las de ese emisor lo heredan. Abajo, lo que llevas deducible del año: PPR y seguros de gastos médicos, con sus topes.</div>

      {vista === "resumen" && (<>
      {!ro && <div className={"card" + (busy ? " spin" : "")}>
        <div className="ct"><span>Facturas desde Drive</span><span className="tag">{initial.rfcPropio ? `tu RFC: ${initial.rfcPropio}` : "sin RFC propio: todo entra como recibida (corre 11_rfc.sql)"}</span></div>
        <div className="g2">
          <div>
            {initial.drive
              ? <><button className="btn sm" type="button" onClick={sincronizar} disabled={busy}>⟳ Traer de Drive ahora</button>
                  <p className="hint">Se revisa sola una vez al día; aquí la fuerzas. Última: {initial.ultimaSync ? new Date(initial.ultimaSync).toLocaleString("es-MX", { timeZone: "America/Mexico_City" }) : "nunca"}.</p></>
              : <p className="hint">Para que lea tu carpeta «01 - Facturas» sola: pon GOOGLE_SERVICE_ACCOUNT_JSON y DRIVE_FACTURAS_FOLDER_ID en Vercel (instrucciones en el chat).</p>}
          </div>
          <div>
        <label className="door" htmlFor="f-in" onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }} onDragLeave={(e) => e.currentTarget.classList.remove("over")}
          onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); subir(e.dataTransfer.files); }}>
          ⬆ O suelta aquí XML y PDF (varios a la vez)
        </label>
        <input id="f-in" type="file" accept=".xml,.pdf" multiple hidden onChange={(e) => { subir(e.target.files); e.target.value = ""; }} />
          </div>
        </div>
        <p className="hint">Mexicanas = XML CFDI (el PDF se anexa si se llama igual o trae el UUID). PDF sin XML en «Facturas Extranjeras» = extranjera. Cada archivo se acomoda solo en Mex o Extranjeras / año / mes. Duplicados por UUID se ignoran; nómina y emitidas quedan «sin gasto».</p>
      </div>}

      <div className="g2" style={{ marginBottom: 6 }}>
        <div><label htmlFor="f-anio">Año</label><select id="f-anio" value={initial.anio} onChange={(e) => router.push(`${base}?anio=${e.target.value}`)}>{initial.anios.map((a) => <option key={a} value={a}>{a}</option>)}</select></div>
        <div><label htmlFor="f-q">Buscar</label><input id="f-q" type="text" placeholder="emisor, concepto, folio, UUID…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="stat-row">
        <div className="stat"><div className="v">{cfdis.length}</div><div className="l">CFDI {initial.anio}</div></div>
        <div className="stat"><div className="v">{fmt(tot("recibida"))}</div><div className="l">Recibidas · {cfdis.filter((c) => c.tipo === "recibida").length}</div></div>
                <div className="stat"><div className="v">{fmt(tot("nomina"))}</div><div className="l">Nómina · {cfdis.filter((c) => c.tipo === "nomina").length}</div></div>
        <div className="stat"><div className={"v" + (sinRubro ? " neg" : "")}>{sinRubro}</div><div className="l">Recibidas sin rubro</div></div>
      </div>

      <div className="card">
        <div className="ct"><span>Resumen mensual · {initial.anio}</span><Link href={`/facturacion/detalle?anio=${initial.anio}`} className="btn ghost sm">Ver detalle (todas las columnas) →</Link></div>
        <div className="tbl"><table>
          <thead><tr><th>Mes</th><th className="n">Recibidas</th><th className="n">Total recibidas</th><th className="n">IVA acreditable</th><th className="n">Nómina</th><th className="n">Sin rubro</th></tr></thead>
          <tbody>
            {mesesRes.map((m) => (
              <tr key={m}><td>{ml(m)}</td>
                <td className="n">{cel(m, "recibida", "facturas") || "·"}</td><td className="n">{fmt(cel(m, "recibida", "total_mxn"))}</td><td className="n">{fmt(cel(m, "recibida", "iva"))}</td>
                <td className="n">{fmt(cel(m, "nomina", "total_mxn"))}</td>
                <td className={"n" + (sinRubroMes(m) ? " neg" : "")}>{sinRubroMes(m) || "·"}</td></tr>
            ))}
            {!mesesRes.length && <tr><td colSpan={6} className="hint">Sin facturas en {initial.anio}. Sube los XML arriba.</td></tr>}
            {mesesRes.length > 0 && <tr className="tot"><td>Año</td>
              <td className="n">{cel("", "recibida", "facturas")}</td><td className="n">{fmt(cel("", "recibida", "total_mxn"))}</td><td className="n">{fmt(cel("", "recibida", "iva"))}</td>
              <td className="n">{fmt(cel("", "nomina", "total_mxn"))}</td><td className="n">{sinRubro}</td></tr>}
          </tbody>
        </table></div>
        <p className="hint">Solo facturas que recibes (gastos y nómina); las que emites viven en Ingresos. Totales netos en MXN: las notas de crédito restan y los complementos de pago no suman.</p>
      </div>
      {initial.extranjeras.length > 0 && (
        <div className="card">
          <div className="ct"><span>Facturas extranjeras · {initial.anio}</span><span className="tag">{ext.length} PDF sin CFDI · {ext.filter((x) => x.movimiento_id).length} ligadas a un gasto</span></div>
          <div className="tbl"><table>
            <thead><tr><th>Mes</th><th>Archivo</th><th>Gasto</th><th></th></tr></thead>
            <tbody>{ext.map((x) => (
              <Fragment key={x.drive_id}>
              <tr><td>{x.fecha_factura ?? (x.mes ? ml(x.mes) : "—")}</td><td style={{ whiteSpace: "normal" }}>{x.proveedor ? <><b>{x.proveedor}</b>{x.monto != null && <> · {fmt2(Number(x.monto))} {x.moneda ?? ""}</>}{x.concepto && <div style={{ fontSize: 12 }}>{x.concepto}</div>}<div className="hint" style={{ fontSize: 11 }}>{x.nombre}{x.carpeta ? ` · ${x.carpeta}` : ""}</div></> : <>{x.nombre}<div className="hint" style={{ fontSize: 11 }}>{x.carpeta}</div></>}</td>
                <td style={{ whiteSpace: "normal", maxWidth: 300 }}>{x.movimiento_id ? <span><span className="badge" style={{ background: "var(--nec)" }}>ligada</span> {x.gasto_fecha} · <b>{x.gasto_rubro}</b> · {x.gasto_cuenta} · {fmt2(Number(x.gasto_monto ?? 0))}</span>
                  : (() => { const g = sugerido(x); return g ? <span>¿Es este? {g.fecha} · <b>{g.rubro}</b> · {g.cuenta} · {fmt2(g.monto_mxn)} {!ro && <button className="btn ghost sm" type="button" style={{ marginLeft: 4 }} onClick={() => ligarExt(x, g.id)}>Ligar</button>}</span> : <span className="hint">sin gasto</span>; })()}
                  {ligandoExt === x.drive_id && x.documento_id && (
                    <div style={{ marginTop: 4 }}>
                      <Buscador items={[...sinCfdi].sort((a, b) => Math.abs(new Date(a.fecha).getTime() - new Date(x.fecha_factura ?? x.mes ?? a.fecha).getTime()) - Math.abs(new Date(b.fecha).getTime() - new Date(x.fecha_factura ?? x.mes ?? b.fecha).getTime()))} texto={(g) => `${g.fecha} ${g.grupo} ${g.rubro} ${g.descripcion} ${g.cuenta} ${g.monto_mxn.toFixed(2)} ${Math.round(g.monto_mxn)}`} placeholder="buscar gasto: rubro, cuenta, monto, fecha…"
                        render={(g) => <>{g.fecha} · <b>{g.grupo} › {g.rubro}</b> · {g.cuenta} · {fmt2(g.monto_mxn)}</>} onElegir={(g) => ligarExt(x, g.id)} />
                      <button className="link" type="button" onClick={() => setLigandoExt(null)}>cancelar</button>
                    </div>)}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {!ro && !x.movimiento_id && x.documento_id && <><button className="link" type="button" onClick={() => { setCreandoExt(creandoExt === x.drive_id ? null : x.drive_id); setLigandoExt(null); setFx({ ...fx, fecha: x.fecha_factura ?? (x.mes ? `${String(x.mes).slice(0, 7)}-01` : ""), monto: x.monto != null ? String(x.monto) : "", moneda: ["MXN", "USD", "EUR"].includes(x.moneda ?? "") ? (x.moneda as string) : fx.moneda, descripcion: [x.proveedor, x.concepto].filter(Boolean).join(" · ") || x.nombre.replace(/\.pdf$/i, "") }); }}>Crear gasto</button> · <button className="link" type="button" onClick={() => { setLigandoExt(ligandoExt === x.drive_id ? null : x.drive_id); setCreandoExt(null); }}>Ligar a gasto</button> · </>}
                  {!ro && x.movimiento_id && <><button className="link" type="button" onClick={() => ligarExt(x, null)}>Desligar</button> · </>}
                  {x.storage_path && <button className="link" type="button" onClick={() => abrir(x.storage_path)}>PDF</button>}{x.link_drive && <> · <a className="link" href={x.link_drive} target="_blank" rel="noreferrer">Drive</a></>}</td></tr>
              {creandoExt === x.drive_id && !ro && (
                <tr><td colSpan={4} style={{ background: "var(--bone)", padding: "8px 10px" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                    <div><label style={{ margin: "0 0 2px" }}>Fecha</label><input type="date" value={fx.fecha} onChange={(e) => setFx({ ...fx, fecha: e.target.value })} /></div>
                    <div><label style={{ margin: "0 0 2px" }}>Monto</label><input type="number" value={fx.monto} onChange={(e) => setFx({ ...fx, monto: e.target.value })} style={{ width: 110 }} /></div>
                    <div><label style={{ margin: "0 0 2px" }}>Moneda</label><select value={fx.moneda} onChange={(e) => setFx({ ...fx, moneda: e.target.value })}><option>MXN</option><option>USD</option><option>EUR</option></select></div>
                    <div><label style={{ margin: "0 0 2px" }}>Rubro</label><select value={fx.rubro_id} onChange={(e) => setFx({ ...fx, rubro_id: e.target.value })}><option value="">—</option>{initial.rubros.filter((r) => !r.padre_id).map((g) => <optgroup key={g.id} label={g.nombre}>{initial.rubros.filter((r) => r.padre_id === g.id).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}</optgroup>)}</select></div>
                    <div><label style={{ margin: "0 0 2px" }}>Cuenta</label><select value={fx.cuenta_id} onChange={(e) => setFx({ ...fx, cuenta_id: e.target.value })}>{initial.cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>
                    <div><label style={{ margin: "0 0 2px" }}>Libro</label><select value={fx.libro} onChange={(e) => setFx({ ...fx, libro: e.target.value })}><option value="">según rubro</option>{initial.libros.map((l) => <option key={l.codigo} value={l.codigo}>{l.codigo}</option>)}</select></div>
                    <div><label style={{ margin: "0 0 2px" }}>MSI</label><select value={fx.msi} onChange={(e) => setFx({ ...fx, msi: Number(e.target.value) })}><option value={0}>no</option>{[3, 6, 9, 12, 18].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
                    <div style={{ flexBasis: 240 }}><label style={{ margin: "0 0 2px" }}>Descripción</label><input type="text" value={fx.descripcion} onChange={(e) => setFx({ ...fx, descripcion: e.target.value })} /></div>
                    <button className="btn sm" type="button" disabled={busy} onClick={() => crearGastoExt(x)}>Crear y ligar</button>
                    <button className="link" type="button" onClick={() => setCreandoExt(null)}>cancelar</button>
                  </div>
                  <p className="hint" style={{ margin: "4px 0 0" }}>Monto en la moneda del cargo (USD/EUR se convierte al TC del día). Queda ligado al PDF.</p>
                </td></tr>)}
              </Fragment>
            ))}</tbody>
          </table></div>
          <p className="hint">Las extranjeras no traen XML, así que no entran a IVA ni deducciones; ligarlas a un gasto deja el comprobante junto al movimiento (en Gastos aparece 📎). Si el gasto aún no existe, créalo en Gastos y luego lígalo aquí.</p>
        </div>
      )}

      <h2>Deducciones personales · {initial.anio}</h2>
      <div className="g2">
        <div className="card">
          <div className="ct"><span>Gastos médicos y seguros</span><span className="tag">tope: 15 % del ingreso o 5 UMA anuales, lo menor</span></div>
          <div className="tbl"><table>
            <thead><tr><th>Concepto</th><th className="n">Pagado (Gastos)</th><th className="n">Facturado (CFDI)</th><th className="n">Facturas</th></tr></thead>
            <tbody>
              {generales.filter((k) => ded(k)).map((k) => { const d = ded(k)!; return (
                <tr key={k}><td style={{ whiteSpace: "normal" }}>{DED_LABEL[k]}</td><td className="n">{fmt(Number(d.registrado))}</td><td className="n pos">{fmt(Number(d.con_comprobante ?? 0))}</td><td className="n">{d.facturas}</td></tr>); })}
              {!generales.some((k) => ded(k)) && <tr><td colSpan={4} className="hint">Sin gastos en rubros deducibles este año.</td></tr>}
              <tr className="tot"><td>Deducible</td><td className="n">{fmt(regGen)}</td><td className="n">{fmt(deducibleGen)}</td><td className="n">{sumGen > topeGeneral ? "al tope" : ""}</td></tr>
            </tbody>
          </table></div>
          <p className="hint">Tope general {fmt(topeGeneral)} (ingreso del año {fmt(initial.ingresoAnual)} × 15 % vs 5 UMA = {fmt(tope5)}). «Pagado» es lo que llevas registrado en Gastos; «Facturado» es lo que suma para la declaración: facturas a tu RFC en rubros deducibles, netas de notas de crédito. Ahorro fiscal estimado ≈ {fmt(deducibleGen * tasa)} al {Math.round(tasa * 100)} % marginal.</p>
        </div>
        <div className="card">
          <div className="ct"><span>PPR / AFORE voluntaria</span><span className="tag">art. 151 fr. V · tope aparte</span></div>
          <div className="stat-row">
            <div className="stat"><div className="v">{fmt(pprAportado)}</div><div className="l">Aportado {initial.anio}</div></div>
            <div className="stat"><div className="v">{fmt(topePpr)}</div><div className="l">Tope (10 % ingreso o 5 UMA)</div></div>
            <div className="stat"><div className={"v " + (deduciblePpr >= topePpr ? "pos" : "")}>{fmt(deduciblePpr)}</div><div className="l">Deducible</div></div>
          </div>
          <div className="catbar"><div className="lbl"><span>Avance al tope</span><span>{topePpr ? Math.round((deduciblePpr / topePpr) * 100) : 0} %</span></div><div className="track"><div className="fill" style={{ width: `${topePpr ? Math.min(100, (deduciblePpr / topePpr) * 100) : 0}%`, background: "var(--aho)" }} /></div></div>
          <p className="hint">Faltan {fmt(Math.max(0, topePpr - pprAportado))} para llegar al tope este año; ahorro fiscal estimado ≈ {fmt(deduciblePpr * tasa)}. Se acredita con la constancia anual de la aseguradora/operadora, no con CFDI. Registra las aportaciones en Gastos → Ahorro › PPR.</p>
        </div>
      </div>

      <div className="card">
        <div className="ct"><span>Total deducciones personales · {initial.anio}</span><span className="tag">declaración anual</span></div>
        <div className="stat-row">
          <div className="stat"><div className="v">{fmt(deducibleGen)}</div><div className="l">Médicos y seguros</div></div>
          <div className="stat"><div className="v">{fmt(deduciblePpr)}</div><div className="l">PPR / AFORE</div></div>
          <div className="stat"><div className="v pos">{fmt(deducibleTotal)}</div><div className="l">Total deducible</div></div>
          <div className="stat"><div className="v pos">{fmt(deducibleTotal * tasa)}</div><div className="l">Ahorro ISR ≈ {Math.round(tasa * 100)} %</div></div>
        </div>
      </div>

      <div className="card">
        <div className="ct"><span>Facturas de tus deducciones</span><span className="tag">XML · PDF · Drive</span></div>
        {[...generales, "ppr"].filter((k) => factDed(k).vigentes.length).map((k) => { const { vigentes: fs, anuladas } = factDed(k); return (
          <details key={k} style={{ marginBottom: 6 }}>
            <summary style={{ cursor: "pointer" }}><b>{DED_LABEL[k]}</b> · {fs.length} factura{fs.length === 1 ? "" : "s"} · {fmt(fs.reduce((a, c) => a + c.total_mxn, 0))}{anuladas ? <span className="hint"> · {anuladas} anulada{anuladas === 1 ? "" : "s"} con nota de crédito (oculta{anuladas === 1 ? "" : "s"})</span> : null}</summary>
            <div className="tbl" style={{ fontSize: 12 }}><table><tbody>
              {fs.map((c) => (
                <tr key={c.uuid}><td>{c.fecha}</td><td style={{ whiteSpace: "normal" }}>{c.emisor_nombre ?? c.emisor_rfc}</td><td>{c.rubro}</td><td className="n">{fmt2(c.total_mxn)}</td>
                  <td style={{ whiteSpace: "nowrap" }}><button className="link" type="button" onClick={() => abrir(c.xml_path)}>XML</button>{c.pdf_path && <> · <button className="link" type="button" onClick={() => abrir(c.pdf_path)}>PDF</button></>} · <button className="link" type="button" onClick={() => drive(c)}>{c.link_drive ? "Drive ↗" : "Drive ?"}</button></td></tr>
              ))}
            </tbody></table></div>
          </details>); })}
        {![...generales, "ppr"].some((k) => factDed(k).vigentes.length) && <p className="hint">Aún no hay facturas con rubro deducible. En Detalle, ponle rubro (Seguros › GMM, Salud › …) a una factura de cada emisor.</p>}
      </div>

      </>)}
      {vista === "detalle" && (<>
        <div className="topline" style={{ marginBottom: 8 }}><Link href={`/facturacion?anio=${initial.anio}`} className="btn ghost sm">← Resumen</Link></div>
      <div className="g2" style={{ marginBottom: 6 }}>
        <div><label htmlFor="f-anio">Año</label><select id="f-anio" value={initial.anio} onChange={(e) => router.push(`${base}?anio=${e.target.value}`)}>{initial.anios.map((a) => <option key={a} value={a}>{a}</option>)}</select></div>
        <div><label htmlFor="f-q">Buscar</label><input id="f-q" type="text" placeholder="emisor, concepto, folio, UUID…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="stat-row">
        <div className="stat"><div className="v">{cfdis.length}</div><div className="l">CFDI {initial.anio}</div></div>
        <div className="stat"><div className="v">{fmt(tot("recibida"))}</div><div className="l">Recibidas · {cfdis.filter((c) => c.tipo === "recibida").length}</div></div>
                <div className="stat"><div className="v">{fmt(tot("nomina"))}</div><div className="l">Nómina · {cfdis.filter((c) => c.tipo === "nomina").length}</div></div>
        <div className="stat"><div className={"v" + (sinRubro ? " neg" : "")}>{sinRubro}</div><div className="l">Recibidas sin rubro</div></div>
      </div>

      {creando && (
        <div className="card">
          <div className="ct"><span>Crear gasto desde la factura · {fmt2(creando.total)} · {creando.fecha}</span><button className="btn ghost sm" type="button" onClick={() => setCreando(null)}>Cerrar</button></div>
          <div className="g4">
            <div><label htmlFor="c-rubro">Rubro</label><select id="c-rubro" value={creando.rubro_id ?? ""} onChange={async (e) => { await setRubro(creando, e.target.value); const { data: v } = await supabase.from("v_cfdi").select("*").eq("uuid", creando.uuid).single(); if (v) setCreando(v as Cfdi); }}>
                <option value="">— elige —</option>{grupos.map((g) => <optgroup key={g.id} label={g.nombre}>{subsDe(g.id).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}</optgroup>)}</select></div>
            <div><label htmlFor="c-cta">Pagado con</label><select id="c-cta" value={cCuenta} onChange={(e) => setCCuenta(e.target.value)}>{initial.cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>
            <div><label htmlFor="c-libro">Libro</label><select id="c-libro" value={cLibro} onChange={(e) => setCLibro(e.target.value)}><option value="">Según el rubro</option>{initial.libros.map((l) => <option key={l.codigo} value={l.codigo}>{l.nombre}</option>)}</select></div>
            <div><label htmlFor="c-msi">Meses sin intereses</label><select id="c-msi" value={cMsi} onChange={(e) => setCMsi(+e.target.value)}>
              <option value={0}>Un solo cargo</option>{[3, 6, 9, 12, 18, 24].map((n) => <option key={n} value={n}>{n} meses · {fmt2(creando.total / n)}/mes</option>)}</select></div>
          </div>
          <div style={{ marginTop: 8 }}><button className="btn sm" type="button" onClick={() => crearGasto(creando)} disabled={busy || !creando.rubro_id}>+ Crear y ligar</button></div>
          <p className="hint">Se registra como gasto real al libro que corresponde al rubro, pagado por ti. Con meses sin intereses se crean N cargos mensuales iguales a partir de la fecha de la factura, cada uno en su mes; el primero queda ligado a la factura.</p>
        </div>
      )}

      <div className="card full-bleed">
        <div className="ct"><span>Detalle de facturas</span><span className="tag">{lista.length} de {cfdis.length} · <button className="link" type="button" onClick={exportar}>exportar CSV</button></span></div>
        <div className="g4" style={{ marginBottom: 8 }}>
          <div><label htmlFor="f-tipo">Tipo</label><select id="f-tipo" value={ftipo} onChange={(e) => setFtipo(e.target.value)}><option value="">Todas</option><option value="recibida">Recibidas</option><option value="nomina">Nómina</option><option value="pago">Complementos de pago</option></select></div>
          <div><label htmlFor="f-mes">Mes</label><select id="f-mes" value={fmes} onChange={(e) => setFmes(e.target.value)}><option value="">Todos</option>{meses.map((k) => <option key={k} value={k}>{ml(k)}</option>)}</select></div>
          <div><label htmlFor="f-est">Estado</label><select id="f-est" value={festado} onChange={(e) => setFestado(e.target.value)}><option value="">Todos</option>{(Object.keys(ESTADO) as Cfdi["estado"][]).map((k) => <option key={k} value={k}>{ESTADO[k][0]}</option>)}</select></div>
          <div style={{ position: "relative" }}><label>Rubros</label>
            <button type="button" className="btn ghost sm" style={{ width: "100%", textAlign: "left" }} onClick={() => setRubrosAbierto((v) => !v)}>{frubros.size ? `${frubros.size} seleccionado${frubros.size === 1 ? "" : "s"}` : "Todos"} ▾</button>
            {rubrosAbierto && (
              <div style={{ position: "absolute", zIndex: 20, top: "100%", left: 0, background: "var(--paper)", border: "1.5px solid var(--ink)", borderRadius: 10, padding: 8, width: 320, maxHeight: 320, overflowY: "auto", boxShadow: "3px 3px 0 var(--ink)", fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}><button className="link" type="button" onClick={() => setFrubros(new Set())}>limpiar</button><button className="link" type="button" onClick={() => setRubrosAbierto(false)}>cerrar</button></div>
                <label style={{ display: "block", margin: 0 }}><input type="checkbox" checked={frubros.has("__sin__")} onChange={(e) => setFrubros((p) => { const n = new Set(p); if (e.target.checked) n.add("__sin__"); else n.delete("__sin__"); return n; })} /> Sin rubro</label>
                {grupos.map((g) => (
                  <div key={g.id} style={{ marginTop: 4 }}>
                    <label style={{ display: "block", margin: 0, fontWeight: 700 }}><input type="checkbox" checked={frubros.has(g.id)} onChange={(e) => setFrubros((p) => { const n = new Set(p); if (e.target.checked) n.add(g.id); else n.delete(g.id); return n; })} /> {g.nombre}</label>
                    {subsDe(g.id).map((r) => <label key={r.id} style={{ display: "block", margin: 0, paddingLeft: 18 }}><input type="checkbox" checked={frubros.has(r.id)} onChange={(e) => setFrubros((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} /> {r.nombre}</label>)}
                  </div>))}
              </div>)}
          </div>
          <div><label htmlFor="f-min">Monto MXN desde</label><input id="f-min" type="number" value={fmin} onChange={(e) => setFmin(e.target.value)} placeholder="0" /></div>
          <div><label htmlFor="f-max">hasta</label><input id="f-max" type="number" value={fmax} onChange={(e) => setFmax(e.target.value)} placeholder="∞" /></div>
          <div><label htmlFor="f-q2">Buscar</label><input id="f-q2" type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="emisor, RFC, concepto, folio, rubro…" /></div>
          <div><label>&nbsp;</label><button className="btn ghost sm" type="button" style={{ width: "100%" }} onClick={() => { setFtipo(""); setFmes(""); setFestado(""); setFrubros(new Set()); setFmin(""); setFmax(""); setQ(""); }}>Quitar filtros</button></div>
        </div>
        <p className="hint" style={{ marginTop: 0 }}>Clic en un encabezado para ordenar (otra vez invierte). {lista.length} facturas · {fmt(lista.reduce((a, c) => a + c.total_mxn, 0))} MXN en la selección.</p>
        <TablaFija fontSize={12} fijarUltima={false}><table>
          <thead><tr>{COLS.slice(0, 7).map((c) => <th key={c[0]} className={["Subtotal", "IVA", "Ret. ISR", "Ret. IVA", "Total", "Total en MXN", "Tipo de cambio"].includes(c[0]) ? "n" : undefined} style={{ cursor: "pointer" }} onClick={() => ordenar(c[0])}>{c[0]}{flecha(c[0])}</th>)}<th>Estado</th><th>Acciones</th>{COLS.slice(7).map((c) => <th key={c[0]} className={["Subtotal", "IVA", "Ret. ISR", "Ret. IVA", "Tipo de cambio"].includes(c[0]) ? "n" : undefined} style={{ cursor: "pointer" }} onClick={() => ordenar(c[0])}>{c[0]}{flecha(c[0])}</th>)}</tr></thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.uuid}>
                <td>{c.fecha}</td>
                <td><span className="badge" style={{ background: TIPO_COLOR[c.tipo] }}>{TIPO_LABEL[c.tipo]}</span>{c.metodo_pago === "PPD" && c.tipo !== "pago" && <div className="hint" style={{ fontSize: 10.5, marginTop: 2 }} title="Pago en parcialidades o diferido: se deduce cuando llega el complemento de pago">{c.pagada_en ? `PPD · pagada ${c.pagada_en}` : "PPD · sin complemento de pago"}</div>}{c.tipo === "pago" && c.relacionados?.length ? <div className="hint" style={{ fontSize: 10.5, marginTop: 2 }}>paga {c.relacionados.map((u) => cfdis.find((x) => x.uuid === u) ? `${cfdis.find((x) => x.uuid === u)!.serie ?? ""} ${cfdis.find((x) => x.uuid === u)!.folio ?? u.slice(0, 8)}` : u.slice(0, 8) + "… (no cargada)").join(", ")}</div> : null}</td>
                <td className="n" style={{ fontWeight: 700, color: "var(--ink)" }}>{fmt2(c.total)}</td><td>{c.moneda}</td><td className="n">{fmt2(c.total_mxn)}</td>
                <td style={{ whiteSpace: "normal", maxWidth: 200, fontWeight: 600, color: "var(--ink)" }}>{c.emisor_nombre}</td>
                <td style={{ whiteSpace: "normal", maxWidth: 160 }}>{c.receptor_nombre}</td>
                <td><span className="badge" style={{ background: ESTADO[c.estado][1] }}>{ESTADO[c.estado][0]}</span>{c.movimiento && <div style={{ fontSize: 11, color: "var(--gray-soft)", whiteSpace: "normal" }}>{c.movimiento} · {c.cuenta}</div>}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {!ro && c.estado !== "ligada" && c.tipo === "recibida" && <><button className="link" type="button" onClick={() => { setCreando(c); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Crear gasto</button> · <button className="link" type="button" onClick={() => setLigando(ligando === c.uuid ? null : c.uuid)}>Ligar a gasto</button> · </>}
                  {ligando === c.uuid && (
                    <div style={{ marginTop: 4, whiteSpace: "normal" }}>
                      <Buscador items={candidatos(c)} texto={(g) => `${g.fecha} ${g.grupo} ${g.rubro} ${g.descripcion} ${g.cuenta} ${g.monto_mxn.toFixed(2)} ${Math.round(g.monto_mxn)}`} placeholder="buscar gasto: rubro, cuenta, monto, fecha…"
                        render={(g) => <>{g.fecha} · <b>{g.grupo} › {g.rubro}</b> · {g.cuenta} · {fmt2(g.monto_mxn)}{Math.abs(g.monto_mxn - c.total_mxn) < 1 ? " ✓" : ""}{g.facturas ? <span className="badge" style={{ background: "var(--aho)", marginLeft: 6 }}>ya tiene {g.facturas}</span> : null}</>} onElegir={(g) => ligarA(c, g.id)} />
                      <button className="link" type="button" onClick={() => setLigando(null)}>cancelar</button>
                    </div>)}
                  {!ro && c.estado === "ligada" && <><button className="link" type="button" onClick={() => desligar(c)}>Desligar</button> · </>}
                  {!ro && c.estado === "nueva" && <><button className="link" type="button" onClick={() => setEstado(c, "sin_gasto")}>Sin gasto</button> · </>}
                  <button className="link" type="button" onClick={() => abrir(c.xml_path)}>XML</button>{c.pdf_path && <> · <button className="link" type="button" onClick={() => abrir(c.pdf_path)}>PDF</button></>} · <button className="link" type="button" title={c.link_drive ? "Abrir en Drive" : "Buscar en Drive por UUID"} onClick={() => drive(c)}>{c.link_drive ? "Drive ↗" : "Drive ?"}</button>
                  {!ro && <>{" "}<button className="del" type="button" aria-label="Borrar" onClick={() => borrar(c)}>✕</button></>}
                </td>
                <td>{c.tipo === "recibida" ? ro ? (c.rubro ? `${c.grupo} › ${c.rubro}` : "—") : (
                  <select value={c.rubro_id ?? ""} onChange={(e) => setRubro(c, e.target.value)} style={{ padding: "3px 5px", fontSize: 12, width: 170 }}>
                    <option value="">— rubro —</option>
                    {grupos.map((g) => <optgroup key={g.id} label={g.nombre}>{subsDe(g.id).map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}</optgroup>)}
                  </select>) : c.tipo === "nomina" ? "Sueldo" : "Comisión"}</td>
                <td>{c.uso_cfdi}</td>
                <td className="n">{fmt2(c.subtotal)}</td><td className="n">{fmt2(c.iva)}</td><td className="n">{fmt2(c.ret_isr)}</td><td className="n">{fmt2(c.ret_iva)}</td><td className="n">{c.tc ?? ""}</td>
                <td>{c.forma_pago ? FORMA_PAGO[c.forma_pago] ?? c.forma_pago : ""}</td><td>{c.metodo_pago}</td>
                <td>{ro ? c.vencimiento ?? "" : <input type="date" defaultValue={c.vencimiento ?? ""} onBlur={(e) => e.target.value !== (c.vencimiento ?? "") && editar(c, "vencimiento", e.target.value)} style={{ padding: "3px 5px", fontSize: 12, width: 130 }} />}</td>
                <td>{ro ? (c.link_drive ? <a href={c.link_drive} target="_blank" rel="noreferrer">Drive ↗</a> : "") : <input type="url" defaultValue={c.link_drive ?? ""} placeholder="https://drive…" onBlur={(e) => e.target.value !== (c.link_drive ?? "") && editar(c, "link_drive", e.target.value)} style={{ padding: "3px 5px", fontSize: 12, width: 120 }} />}</td>
                <td>{c.confianza ?? (c.xml_path ? "alta (XML)" : "")}</td>
                <td>{ro ? c.notas ?? "" : <input type="text" defaultValue={c.notas ?? ""} onBlur={(e) => e.target.value !== (c.notas ?? "") && editar(c, "notas", e.target.value)} style={{ padding: "3px 5px", fontSize: 12, width: 140 }} />}</td>
                <td style={{ whiteSpace: "normal", maxWidth: 160, fontSize: 11 }}>{c.xml_nombre}{c.pdf_nombre ? ` · ${c.pdf_nombre}` : ""}</td>
                <td>{c.emisor_rfc}</td><td>{c.receptor_rfc}</td><td>{c.serie}</td><td>{c.folio}</td>
                <td style={{ fontFamily: "monospace", fontSize: 11 }} title={c.uuid}>{c.uuid.toUpperCase()}</td>
                <td style={{ whiteSpace: "normal", maxWidth: 260 }}>{c.concepto}</td>
                <td>{c.num}</td>
              </tr>
            ))}
            {!lista.length && <tr><td colSpan={30} className="hint">Sin facturas{cfdis.length ? " con esos filtros" : " en " + initial.anio}.</td></tr>}
          </tbody>
        </table></TablaFija>
        <p className="hint">«Drive ↗» abre el archivo; «Drive ?» busca el UUID en tu Drive para que pegues el link en la celda. Vencimiento, link y notas se editan en la celda (se guardan al salir). Confianza «alta (XML)» = leída del XML timbrado.</p>
      </div>

      </>)}
      {toast && <div className="toast" role="status">{toast}</div>}
    </section>
  );
}
