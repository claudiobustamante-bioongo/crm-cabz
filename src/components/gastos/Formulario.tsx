"use client";
import { useMemo, useState } from "react";
import type { Catalogo, Clasificacion, Cuenta, Evento, Rubro } from "@/lib/types";
import { CLS_LABEL, hoy } from "@/lib/format";

export interface NuevoGasto {
  fecha: string;
  grupo: Rubro;          // rubro nivel 1
  rubro: Rubro;          // subrubro
  monto: number;
  cuenta: Cuenta;
  libro: string;
  pagador: string;
  evento: string | null;
  nota: string;
  repetir: boolean;      // resto del año como presupuesto
  msi: number;           // meses sin intereses (0 = no aplica); monto = total de la compra
  foto?: File | null;    // ticket fotografiado: se adjunta como comprobante
}

interface Props {
  rubros: Rubro[];
  akelaRubroIds?: string[];   // subrubros con línea en el plan Akela (se destacan con ★ cuando el libro es Akela)
  cuentas: Cuenta[];
  libros: Catalogo[];
  pagadores: Catalogo[];
  eventos: Evento[];
  busy: boolean;
  onAgregar: (g: NuevoGasto) => Promise<void>;
  onNuevoRubro: (nombre: string, cls: Clasificacion, padre: Rubro | null) => Promise<Rubro | null>;
  arreglarSub?: (id: string, onDone: (nuevoId?: string) => void) => React.ReactNode;   // renombrar / fusionar / quitar subrubro
}

/** Libro por defecto según el rubro: Akela → AKELA, Bioongo → BIOONGO, Periplo → PERIPLO, resto PERSONAL. */
export const libroDe = (grupo: string) =>
  ({ Akela: "AKELA", Bioongo: "BIOONGO", Periplo: "PERIPLO", Cordada: "CORDADA" } as Record<string, string>)[grupo] ?? "PERSONAL";

export function Formulario({ rubros, akelaRubroIds, cuentas, libros, pagadores, eventos, busy, onAgregar, onNuevoRubro, arreglarSub }: Props) {
  const grupos = useMemo(() => rubros.filter((r) => !r.padre_id), [rubros]);
  const medios = useMemo(() => cuentas.filter((c) => c.es_medio_pago), [cuentas]);

  const [grupoId, setGrupoId] = useState(grupos[0]?.id ?? "");
  const akSet = useMemo(() => new Set(akelaRubroIds ?? []), [akelaRubroIds]);
  const subs = useMemo(() => rubros.filter((r) => r.padre_id === grupoId), [rubros, grupoId]);
  const [rubroId, setRubroId] = useState("");
  const [monto, setMonto] = useState("");
  const [cuentaId, setCuentaId] = useState(medios.find((c) => c.nombre === "AMEX")?.id ?? medios[0]?.id ?? "");
  const [fecha, setFecha] = useState(hoy());
  const [nota, setNota] = useState("");
  const [eventoId, setEventoId] = useState("");
  const [libro, setLibro] = useState("");       // '' = automático
  const [pagador, setPagador] = useState("CABZ");
  const [repetir, setRepetir] = useState(false);
  const [msi, setMsi] = useState(0);          // 0 = una vez
  const [nuevo, setNuevo] = useState<null | "grupo" | "sub">(null);
  const [arreglando, setArreglando] = useState(false);
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [nuevoCls, setNuevoCls] = useState<Clasificacion>("G");
  const [msg, setMsg] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [foto, setFoto] = useState<File | null>(null);
  /* 📷 ticket: lo lee el modelo de visión y precarga fecha, monto, rubro y nota; tú confirmas el resto */
  const leerTicket = async (f: File) => {
    setLeyendo(true); setMsg("Leyendo el ticket…");
    try {
      const fd = new FormData(); fd.append("imagen", f);
      const r = await fetch("/api/gastos/ocr", { method: "POST", body: fd }); const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      if (j.fecha) setFecha(String(j.fecha));
      if (j.monto) setMonto(String(Math.round(Number(j.monto) * 100) / 100));
      if (j.grupo_id) { setGrupoId(j.grupo_id); setNuevo(null); }
      if (j.rubro_id) setRubroId(j.rubro_id);
      setNota([j.comercio, j.descripcion].filter(Boolean).join(" · "));
      setFoto(f);
      setMsg(`Leído: ${j.comercio ?? "ticket"} · ${j.moneda ?? "MXN"} ${j.monto ?? "?"} · ${j.rubro ?? "sin rubro"}${j.subrubro ? " › " + j.subrubro : ""}${Number(j.confianza) < 0.7 ? " · revisa, poca confianza" : ""}. Confirma cuenta y libro y agrega.`);
    } catch (e) { setMsg("No se pudo leer: " + (e as Error).message); }
    setLeyendo(false);
  };

  const grupo = grupos.find((g) => g.id === grupoId) ?? null;
  const rubro = subs.find((s) => s.id === rubroId) ?? subs[0] ?? null;
  const libroEf = libro || libroDe(grupo?.nombre ?? "");

  const cambiarGrupo = (v: string) => {
    if (v === "__new") { setNuevo("grupo"); return; }
    setNuevo(null); setGrupoId(v); setRubroId(""); setLibro("");
  };
  const cambiarSub = (v: string) => {
    if (v === "__new") { setNuevo("sub"); return; }
    setNuevo(null); setRubroId(v);
  };

  /* buscador de rubro: escribe «gasol» y elige «Transporte › Gasolina» sin recorrer los dos selects */
  const [q, setQ] = useState("");
  const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const hits = useMemo(() => {
    const n = norm(q.trim()); if (n.length < 2) return [];
    return rubros.filter((r) => r.padre_id).map((r) => ({ r, g: rubros.find((x) => x.id === r.padre_id) })).filter(({ r, g }) => g && (norm(r.nombre).includes(n) || norm(g.nombre).includes(n)))
      .sort((a, b) => Number(norm(b.r.nombre).startsWith(n)) - Number(norm(a.r.nombre).startsWith(n)) || a.r.nombre.localeCompare(b.r.nombre, "es")).slice(0, 8);
  }, [q, rubros]);
  const elegir = (sub: Rubro) => { setNuevo(null); setGrupoId(sub.padre_id!); setRubroId(sub.id); setLibro(""); setQ(""); };

  const crear = async () => {
    const n = nuevoNombre.trim();
    if (!n) return;
    const r = await onNuevoRubro(n, nuevoCls, nuevo === "sub" ? grupo : null);
    if (!r) return;
    if (nuevo === "grupo") { setGrupoId(r.id); setRubroId(""); } else setRubroId(r.id);
    setNuevo(null); setNuevoNombre("");
  };

  const agregar = async () => {
    const m = Number(monto);
    if (!m || m <= 0) { setMsg("Escribe el monto."); return; }
    if (!grupo || !rubro) { setMsg("Elige rubro y subrubro."); return; }
    const cuenta = medios.find((c) => c.id === cuentaId);
    if (!cuenta) { setMsg("Elige con qué pagaste."); return; }
    setMsg("");
    await onAgregar({ fecha, grupo, rubro, monto: m, cuenta, libro: libroEf, pagador, evento: eventoId || null, nota: nota.trim(), repetir, msi, foto });
    setFoto(null);
    setMonto(""); setNota(""); setRepetir(false); setMsi(0);
  };

  return (
    <div className={"card" + (busy ? " spin" : "")}>
      <div className="ct">Registrar un gasto</div>
      <div style={{ position: "relative", marginBottom: 8 }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Buscar rubro… (gasolina, súper, farmacia)" aria-label="Buscar rubro" style={{ width: "100%" }}
          onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { e.preventDefault(); elegir(hits[0].r); } if (e.key === "Escape") setQ(""); }} />
        {hits.length > 0 && <div style={{ position: "absolute", zIndex: 5, left: 0, right: 0, top: "100%", background: "var(--paper, #fff)", border: "1px solid var(--border-soft)", borderRadius: 8, boxShadow: "0 6px 18px rgba(0,0,0,.08)", overflow: "hidden" }}>
          {hits.map(({ r, g }, i) => <button key={r.id} type="button" onClick={() => elegir(r)} style={{ display: "flex", justifyContent: "space-between", width: "100%", textAlign: "left", padding: "7px 10px", background: i === 0 ? "var(--bone)" : "transparent", border: 0, borderTop: i ? "1px solid var(--border-soft)" : 0, cursor: "pointer", fontSize: 13 }}>
            <span><span className="hint">{g!.emoji ? g!.emoji + " " : ""}{g!.nombre} › </span><b>{r.nombre}</b></span>{akSet.has(r.id) && <span className="hint">★ Akela</span>}
          </button>)}
        </div>}
      </div>
      <div className="g3">
        <div>
          <label htmlFor="g-cat">Rubro</label>
          <select id="g-cat" value={nuevo === "grupo" ? "__new" : grupoId} onChange={(e) => cambiarGrupo(e.target.value)}>
            {grupos.map((g) => <option key={g.id} value={g.id}>{g.emoji ? g.emoji + " " : ""}{g.nombre}</option>)}
            <option value="__new">+ Nuevo rubro…</option>
          </select>
        </div>
        <div>
          <label htmlFor="g-sub">Subrubro <span className="h">(Netflix, Vacaciones…)</span>{arreglarSub && rubro && <button type="button" className="link" style={{ marginLeft: 6, fontSize: 11.5 }} title="Renombrar, fusionar o quitar este subrubro" onClick={() => setArreglando(!arreglando)}>✎ arreglar</button>}</label>
          <select id="g-sub" value={nuevo === "sub" ? "__new" : (rubro?.id ?? "")} onChange={(e) => cambiarSub(e.target.value)}>
            {(libroEf === "AKELA" ? [...subs].sort((a, b) => Number(akSet.has(b.id)) - Number(akSet.has(a.id))) : subs).map((s) => <option key={s.id} value={s.id}>{libroEf === "AKELA" && akSet.has(s.id) ? `★ ${s.nombre}` : s.nombre}</option>)}
            <option value="__new">+ Nuevo subrubro…</option>
          </select>
        </div>
        <div>
          <label htmlFor="g-monto">Monto</label>
          <input id="g-monto" type="number" inputMode="decimal" step="0.01" placeholder="0" value={monto}
            onChange={(e) => setMonto(e.target.value)} onKeyDown={(e) => e.key === "Enter" && agregar()} />
        </div>
      </div>

      {arreglando && arreglarSub && rubro && arreglarSub(rubro.id, (nid) => { setArreglando(false); if (nid) { const r = rubros.find((x) => x.id === nid); if (r?.padre_id) setGrupoId(r.padre_id); setRubroId(nid); } else setRubroId(""); })}
      {nuevo && (
        <div className="g3">
          <div>
            <label htmlFor="g-new">{nuevo === "grupo" ? "Nombre del nuevo rubro" : `Nuevo subrubro de ${grupo?.nombre ?? ""}`}</label>
            <input id="g-new" type="text" value={nuevoNombre} placeholder={nuevo === "grupo" ? "p. ej. Mascotas" : "p. ej. Streaming"}
              onChange={(e) => setNuevoNombre(e.target.value)} onKeyDown={(e) => e.key === "Enter" && crear()} autoFocus />
          </div>
          <div>
            <label>Clasificación {nuevo === "sub" && <span className="h">(hereda la del rubro si la dejas igual)</span>}</label>
            <div className="pills" style={{ marginTop: 0 }}>
              {(["N", "G", "A", "D"] as Clasificacion[]).map((c) => (
                <button key={c} type="button" className="pill" aria-pressed={nuevoCls === c} onClick={() => setNuevoCls(c)}>{CLS_LABEL[c]}</button>
              ))}
            </div>
          </div>
          <div>
            <label>&nbsp;</label>
            <button className="btn ghost sm" type="button" onClick={crear}>Crear</button>
            <button className="link" type="button" style={{ marginLeft: 8 }} onClick={() => setNuevo(null)}>Cancelar</button>
          </div>
        </div>
      )}

      <div className="g3">
        <div>
          <label htmlFor="g-cta">Pagado con</label>
          <select id="g-cta" value={cuentaId} onChange={(e) => setCuentaId(e.target.value)}>
            {medios.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="g-fecha">Fecha</label>
          <input id="g-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <div>
          <label htmlFor="g-nota">Nota <span className="h">(opcional)</span></label>
          <input id="g-nota" type="text" placeholder="Huatulco, súper quincena…" value={nota} onChange={(e) => setNota(e.target.value)} />
        </div>
      </div>

      <div className="g3">
        <div>
          <label htmlFor="g-libro">Libro <span className="h">(a quién se carga)</span></label>
          <select id="g-libro" value={libroEf} onChange={(e) => setLibro(e.target.value)}>
            {libros.map((l) => <option key={l.codigo} value={l.codigo}>{l.nombre}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="g-pag">Pagado por</label>
          <select id="g-pag" value={pagador} onChange={(e) => { const v = e.target.value; setPagador(v); const nom = pagadores.find((p) => p.codigo === v)?.nombre ?? v; const ext = v !== "CABZ" ? medios.find((c) => c.nombre.toLowerCase().includes(nom.toLowerCase()) || c.nombre.toUpperCase().includes(v)) : null; if (ext) setCuentaId(ext.id); else if (v === "CABZ") setCuentaId(medios.find((c) => c.nombre === "AMEX")?.id ?? medios[0]?.id ?? ""); }}>
            {pagadores.map((p) => <option key={p.codigo} value={p.codigo}>{p.nombre}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="g-ev">Evento <span className="h">(opcional)</span></label>
          <select id="g-ev" value={eventoId} onChange={(e) => setEventoId(e.target.value)}>
            <option value="">—</option>
            {eventos.map((ev) => <option key={ev.id} value={ev.id}>{ev.nombre}</option>)}
          </select>
        </div>
      </div>

      <div className="pills">
        <button type="button" className="pill" aria-pressed={!repetir && !msi} onClick={() => { setRepetir(false); setMsi(0); }}>Una vez</button>
        <button type="button" className="pill" aria-pressed={repetir} onClick={() => { setRepetir(true); setMsi(0); }}>Se repite cada mes <span className="h">(resto del año como presupuesto)</span></button>
        <button type="button" className="pill" aria-pressed={msi > 0} onClick={() => { setRepetir(false); setMsi(msi || 12); }}>A meses sin intereses</button>
        {msi > 0 && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <input type="number" min={2} max={48} value={msi} onChange={(e) => setMsi(Math.max(2, +e.target.value || 2))} style={{ width: 64, padding: "5px 8px", fontSize: 13 }} aria-label="Número de meses" /> meses
            {Number(monto) > 0 && <span className="h">→ {(Number(monto) / msi).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 })}/mes</span>}
          </span>
        )}
      </div>
      {msi > 0 && <p className="hint">Escribe el <b>total de la compra</b>; se registran {msi} cargos mensuales iguales a partir de la fecha, cada uno en su mes (como caen en la tarjeta).</p>}
      {msg && <div className="err" role="alert">{msg}</div>}
      <div className="center" style={{ display: "flex", gap: 10, justifyContent: "center", alignItems: "center", flexWrap: "wrap" }}>
        <label className="btn ghost" style={{ cursor: leyendo ? "wait" : "pointer" }} title="Foto del ticket: se lee y precarga el gasto">📷 {leyendo ? "Leyendo…" : foto ? "Ticket leído · otra foto" : "Foto del ticket"}<input type="file" accept="image/*" capture="environment" style={{ display: "none" }} disabled={leyendo} onChange={(e) => { const f = e.target.files?.[0]; if (f) leerTicket(f); e.target.value = ""; }} /></label>
        <button className="btn" type="button" onClick={agregar} disabled={busy || leyendo}>+ Agregar gasto</button>
      </div>
      <p className="hint" style={{ textAlign: "center" }}>Se guarda en Supabase al instante vía <code>registrar_movimiento</code>. Akela, Bioongo y Periplo se cargan a su libro automáticamente.</p>
    </div>
  );
}
