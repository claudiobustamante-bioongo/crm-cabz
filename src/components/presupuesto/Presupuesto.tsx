"use client";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { PresupuestoData, PresupuestoFila } from "@/lib/types";
import { MESN, fmt } from "@/lib/format";

/** Presupuesto de gastos del año: lo que ya fijaste queda; lo que no, se propone desde los últimos 12 meses (+ inflación).
 *  Gastos estacionales (pagos de 1–3 meses al año, p. ej. seguros o predial) se proponen en los mismos meses. Akela va por su plan. */
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const r10 = (v: number) => Math.round(v / 10) * 10;

function propuesta(hist: number[], inf: number): { meses: number[]; estacional: boolean } {
  const tot = sum(hist); if (tot <= 0) return { meses: Array(12).fill(0), estacional: false };
  const conGasto = hist.filter((v) => v > 0).length, top2 = [...hist].sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
  if (conGasto <= 3 && top2 / tot >= 0.8) return { meses: hist.map((v) => r10(v * (1 + inf))), estacional: true };
  const m = r10((tot / 12) * (1 + inf)); return { meses: Array(12).fill(m), estacional: false };
}

export function Presupuesto({ initial }: { initial: PresupuestoData }) {
  const router = useRouter(); const supabase = createClient();
  const [inf, setInf] = useState(4);
  const [filas, setFilas] = useState<PresupuestoFila[]>(initial.filas);
  const [edit, setEdit] = useState<Record<string, number[]>>({});         // cambios no guardados
  // ocasional = sin presupuesto fijo y con gasto en ≤ 2 de los últimos 12 meses (viaje, boda, impuesto de un año…): fuera por default
  const ocasional = (f: PresupuestoFila) => !f.guardado && f.hist.filter((v) => v > 0).length <= 2;
  const [fuera, setFuera] = useState<Set<string>>(() => new Set(initial.filas.filter(ocasional).map((f) => f.key)));   // propuestas que no quieres
  const [soloFijo, setSoloFijo] = useState(false);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const [nueva, setNueva] = useState("");

  const valores = (f: PresupuestoFila) => edit[f.key] ?? f.guardado ?? propuesta(f.hist, inf / 100).meses;
  const fuente = (f: PresupuestoFila): "editado" | "fijo" | "propuesta" => (edit[f.key] ? "editado" : f.guardado ? "fijo" : "propuesta");
  const activa = (f: PresupuestoFila) => !fuera.has(f.key) && (!soloFijo || fuente(f) !== "propuesta");
  const grupos = useMemo(() => { const m = new Map<string, PresupuestoFila[]>(); filas.forEach((f) => m.set(f.rubro, [...(m.get(f.rubro) ?? []), f])); return [...m]; }, [filas]);
  const esAhorro = (f: PresupuestoFila) => /^ahorro$/i.test(f.rubro);
  const tot = (pred: (f: PresupuestoFila) => boolean) => Array.from({ length: 12 }, (_, i) => sum(filas.filter((f) => activa(f) && pred(f)).map((f) => valores(f)[i])));
  const totGasto = tot((f) => !esAhorro(f)), totAhorro = tot(esAhorro), totAkela = initial.akela;
  const totSalidas = totGasto.map((v, i) => v + totAkela[i] + totAhorro[i]);
  const histGasto = sum(filas.filter((f) => !esAhorro(f)).flatMap((f) => f.hist));
  const pendientes = filas.filter((f) => activa(f) && fuente(f) !== "fijo").length + filas.filter((f) => fuera.has(f.key) && f.guardado).length;
  const [verOcasionales, setVerOcasionales] = useState(false);

  const setMes = (f: PresupuestoFila, i: number, v: number) => setEdit({ ...edit, [f.key]: valores(f).map((x, j) => (j === i ? Math.max(0, v) : x)) });
  const setAnual = (f: PresupuestoFila, total: number) => {
    const cur = valores(f), s = sum(cur);
    setEdit({ ...edit, [f.key]: s > 0 ? cur.map((x) => r10((x / s) * total)) : Array(12).fill(r10(total / 12)) });   // conserva la forma por mes
  };
  const quitar = (f: PresupuestoFila) => { const n = new Set(fuera); if (n.has(f.key)) n.delete(f.key); else n.add(f.key); setFuera(n); };
  const agregar = () => {
    const sr = initial.subrubros.find((s) => s.id === nueva); if (!sr) return;
    const key = `${sr.id}|PERSONAL`; if (filas.some((f) => f.key === key)) { setMsg("Ese subrubro ya está en la lista."); return; }
    setFilas([...filas, { key, rubro_id: sr.id, libro: "PERSONAL", subrubro: sr.nombre, rubro: sr.rubro, emoji: null, hist: Array(12).fill(0), guardado: null }]);
    setEdit({ ...edit, [key]: Array(12).fill(0) }); setNueva("");
  };

  const guardar = async () => {
    setBusy(true); setMsg("Guardando…");
    try {
      const libroId = new Map(initial.libros.map((l) => [l.codigo, l.id]));
      const tocar = filas.filter((f) => (activa(f) && fuente(f) !== "fijo") || (fuera.has(f.key) && f.guardado));
      for (const [libro, fs] of Object.entries(tocar.reduce<Record<string, PresupuestoFila[]>>((a, f) => { (a[f.libro] ??= []).push(f); return a; }, {}))) {
        const lid = libroId.get(libro); if (!lid) throw new Error(`Libro ${libro} no existe`);
        const { error: e1 } = await supabase.from("presupuestos").delete().eq("libro_id", lid).in("rubro_id", fs.map((f) => f.rubro_id)).gte("mes", `${initial.anio}-01-01`).lte("mes", `${initial.anio}-12-31`);
        if (e1) throw e1;
        const rows = fs.filter((f) => !fuera.has(f.key)).flatMap((f) => valores(f).map((m, i) => ({ mes: `${initial.anio}-${String(i + 1).padStart(2, "0")}-01`, libro_id: lid, rubro_id: f.rubro_id, monto: m, notas: `Presupuesto ${initial.anio}` })).filter((r) => r.monto > 0));
        if (rows.length) { const { error: e2 } = await supabase.from("presupuestos").insert(rows); if (e2) throw e2; }
      }
      setFilas(filas.filter((f) => !(fuera.has(f.key))).map((f) => (tocar.includes(f) ? { ...f, guardado: valores(f) } : f)));
      setEdit({}); setFuera(new Set()); setMsg(`Guardado. Gastos → Caja del mes ya compara contra este presupuesto.`); router.refresh();
    } catch (e) { setMsg("No se guardó: " + (e as Error).message); }
    setBusy(false);
  };

  const anualG = sum(totGasto), anualA = sum(totAhorro), anualK = sum(totAkela);
  const celda = { width: 74, padding: "2px 4px", textAlign: "right" as const, fontSize: 12.5, border: "1px solid transparent", background: "transparent" };
  return (
    <section>
      <h2>Presupuesto de gastos {initial.anio}</h2>
      <div className="stat-row">
        <div className="stat"><div className="v">{fmt(anualG)}</div><div className="l">gastos al año · {fmt(anualG / 12)}/mes · histórico {fmt(histGasto)} ({histGasto ? `${anualG >= histGasto ? "+" : "−"}${Math.abs(Math.round((anualG / histGasto - 1) * 100))} %` : "—"})</div></div>
        <div className="stat"><div className="v">{fmt(anualK)}</div><div className="l">Akela · lo que sale de ti (plan Akela)</div></div>
        <div className="stat"><div className="v">{fmt(anualA)}</div><div className="l">ahorro presupuestado</div></div>
        <div className="stat"><div className="v">{fmt(anualG + anualK + anualA)}</div><div className="l">total salidas · {fmt((anualG + anualK + anualA) / 12)}/mes</div></div>
      </div>

      <div className="card">
        <div className="ct"><span>Por subrubro y mes</span>
          <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12 }}>
            <label style={{ margin: 0, fontWeight: 400 }}>inflación sobre el histórico <input type="number" step={0.5} value={inf} onChange={(e) => setInf(Number(e.target.value))} style={{ width: 56, padding: "2px 6px" }} /> %</label>
            <label style={{ margin: 0, fontWeight: 400, display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={verOcasionales} onChange={(e) => setVerOcasionales(e.target.checked)} style={{ width: "auto" }} /> ver ocasionales ({initial.filas.filter(ocasional).length})</label>
            <label style={{ margin: 0, fontWeight: 400, display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={soloFijo} onChange={(e) => setSoloFijo(e.target.checked)} style={{ width: "auto" }} /> solo lo fijado</label>
            <button className="btn sm" type="button" disabled={busy || !pendientes} onClick={guardar}>{pendientes ? `Guardar ${pendientes} línea${pendientes === 1 ? "" : "s"}` : "Todo guardado"}</button>
          </span></div>
        <p className="hint" style={{ marginTop: 0 }}>
          <b>Fijo</b> = lo que ya habías definido. <span style={{ color: "#8C6D38" }}><b>Propuesta</b></span> = promedio de {initial.desde.slice(0, 7)} a {initial.hasta.slice(0, 7)} + {inf} % (lo que se paga en 3 meses o menos, como seguros, se propone en esos meses). Lo que solo apareció 1–2 veces —viajes, bodas, impuestos de un año— sale como <b>ocasional</b> y fuera: ↺ lo incluye. Edita cualquier celda o el total del año; ✕ quita una propuesta. Akela no va aquí: sale de su plan.
        </p>
        <div className="tbl" style={{ overflowX: "auto" }}><table style={{ fontSize: 12.5 }}>
          <thead><tr><th style={{ minWidth: 190 }}>Subrubro</th><th className="n" title="Últimos 12 meses cerrados">Histórico</th>{MESN.map((m) => <th key={m} className="n">{m}</th>)}<th className="n">Total {initial.anio}</th><th /></tr></thead>
          <tbody>
            {grupos.map(([rubro, fs]) => { const vis = fs.filter((f) => (!soloFijo || fuente(f) !== "propuesta") && (verOcasionales || !ocasional(f) || !fuera.has(f.key))); if (!vis.length) return null; const sub = Array.from({ length: 12 }, (_, i) => sum(vis.filter(activa).map((f) => valores(f)[i]))); return (
              <Fragment key={rubro}>
                <tr className="lead"><td><b>{fs[0].emoji ? fs[0].emoji + " " : ""}{rubro}</b></td><td className="n hint">{fmt(sum(fs.flatMap((f) => f.hist)))}</td>{sub.map((v, i) => <td key={i} className="n" style={{ fontWeight: 600 }}>{v ? fmt(v) : "·"}</td>)}<td className="n" style={{ fontWeight: 700 }}>{fmt(sum(sub))}</td><td /></tr>
                {vis.map((f) => { const v = valores(f), src = fuente(f), off = fuera.has(f.key), p = src === "propuesta" ? propuesta(f.hist, inf / 100) : null, h = sum(f.hist), t = sum(v); return (
                  <tr key={f.key} style={{ opacity: off ? 0.4 : 1 }}>
                    <td style={{ paddingLeft: 18 }}>{f.subrubro}{f.libro !== "PERSONAL" && <span className="badge" style={{ marginLeft: 6, fontSize: 10 }}>{f.libro}</span>}
                      <div style={{ fontSize: 10.5 }}>{src === "fijo" ? <span className="hint">fijo</span> : src === "editado" ? <span style={{ color: "var(--ink)" }}>editado · sin guardar</span> : <span style={{ color: "#8C6D38" }}>{ocasional(f) ? "ocasional · ↺ para incluir" : `propuesta${p?.estacional ? " · estacional" : ""}`}</span>}</div></td>
                    <td className="n hint">{h ? fmt(h) : "·"}</td>
                    {v.map((x, i) => <td key={i} className="n" style={{ padding: "1px 2px" }}><input type="number" value={x || ""} placeholder="·" disabled={off} onChange={(e) => setMes(f, i, Number(e.target.value))} style={{ ...celda, color: src === "propuesta" ? "#8C6D38" : undefined }} onFocus={(e) => (e.target.style.borderColor = "var(--border-soft)")} onBlur={(e) => (e.target.style.borderColor = "transparent")} /></td>)}
                    <td className="n" style={{ padding: "1px 2px" }}><input type="number" value={t || ""} placeholder="·" disabled={off} onChange={(e) => setAnual(f, Number(e.target.value))} style={{ ...celda, width: 96, fontWeight: 700 }} title={h ? `${t >= h ? "+" : "−"}${Math.abs(Math.round((t / h - 1) * 100))} % vs histórico` : undefined} /></td>
                    <td><button className="del" type="button" title={off ? "volver a incluir" : f.guardado ? "quitar del presupuesto" : "descartar propuesta"} onClick={() => quitar(f)}>{off ? "↺" : "✕"}</button></td>
                  </tr>); })}
              </Fragment>); })}
            <tr className="tot"><td>Gastos</td><td className="n">{fmt(histGasto)}</td>{totGasto.map((v, i) => <td key={i} className="n">{fmt(v)}</td>)}<td className="n">{fmt(anualG)}</td><td /></tr>
            <tr className="sub"><td>Akela · pago yo <span className="hint">(se edita en Akela)</span></td><td />{totAkela.map((v, i) => <td key={i} className="n">{v ? fmt(v) : "·"}</td>)}<td className="n">{fmt(anualK)}</td><td /></tr>
            <tr className="sub"><td>Ahorro</td><td />{totAhorro.map((v, i) => <td key={i} className="n">{v ? fmt(v) : "·"}</td>)}<td className="n">{fmt(anualA)}</td><td /></tr>
            <tr className="tot"><td>Total salidas</td><td />{totSalidas.map((v, i) => <td key={i} className="n">{fmt(v)}</td>)}<td className="n">{fmt(sum(totSalidas))}</td><td /></tr>
          </tbody>
        </table></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, flexWrap: "wrap" }}>
          <select value={nueva} onChange={(e) => setNueva(e.target.value)} style={{ width: "auto", minWidth: 240 }}><option value="">+ agregar subrubro…</option>{initial.subrubros.filter((s) => !filas.some((f) => f.rubro_id === s.id)).map((s) => <option key={s.id} value={s.id}>{s.rubro} › {s.nombre}</option>)}</select>
          {nueva && <button className="btn ghost sm" type="button" onClick={agregar}>Agregar</button>}
          {msg && <span className="hint">{msg}</span>}
        </div>
      </div>
    </section>
  );
}
