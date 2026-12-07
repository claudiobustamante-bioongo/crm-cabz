"use client";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { PresupuestoData, PresupuestoFila } from "@/lib/types";
import { MESN, fmt } from "@/lib/format";

/** Presupuesto de gastos del año como hoja de cálculo: lo que defines es el presupuesto.
 *  El histórico solo sugiere (gastos recurrentes de los últimos 12 meses); viajes y gastos de 1–2 veces no se sugieren. Akela va por su plan. */
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const r10 = (v: number) => Math.round(v / 10) * 10;
const FUERA = /^viajes$/i;                                   // por ahora fuera del presupuesto
const num = (s: string) => { const t = s.replace(/[$,\s]/g, "").replace(/^[-–]$/, "0"); const n = Number(t); return Number.isFinite(n) ? Math.max(0, n) : 0; };
const miles = (n: number) => (n ? Math.round(n).toLocaleString("es-MX") : "");

function propuesta(hist: number[], inf: number): number[] {
  const tot = sum(hist); if (tot <= 0) return Array(12).fill(0);
  const conGasto = hist.filter((v) => v > 0).length, top2 = [...hist].sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
  if (conGasto <= 3 && top2 / tot >= 0.8) return hist.map((v) => r10(v * (1 + inf)));   // estacional: en sus meses
  return Array(12).fill(r10((tot / 12) * (1 + inf)));
}

/** Celda tipo Excel: muestra miles con coma, edita el número; Enter/↓/↑ cambian de renglón, ←/→ en los bordes cambian de mes; pegar desde Excel llena hacia la derecha y abajo. */
function Celda({ v, r, c, onSet, onPaste, bold, gris, lazy }: { v: number; r: number; c: number; onSet: (n: number) => void; onPaste: (r: number, c: number, m: number[][]) => void; bold?: boolean; gris?: boolean; lazy?: boolean }) {
  const [txt, setTxt] = useState<string | null>(null);
  const ir = (rr: number, cc: number) => { const el = document.querySelector<HTMLInputElement>(`input[data-cel="${rr}-${cc}"]`); if (el) { el.focus(); el.select(); } };
  return (
    <input data-cel={`${r}-${c}`} inputMode="decimal" value={txt ?? miles(v)} placeholder="·"
      onFocus={(e) => { setTxt(v ? String(v) : ""); setTimeout(() => e.target.select(), 0); }}
      onBlur={() => { if (lazy && txt !== null && num(txt) !== v) onSet(num(txt)); setTxt(null); }}
      onChange={(e) => { setTxt(e.target.value); if (!lazy) onSet(num(e.target.value)); }}
      onKeyDown={(e) => {
        const el = e.currentTarget, ini = el.selectionStart === 0 && el.selectionEnd === 0, fin = el.selectionStart === el.value.length;
        if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); ir(r + 1, c); }
        else if (e.key === "ArrowUp") { e.preventDefault(); ir(r - 1, c); }
        else if (e.key === "ArrowRight" && (fin || el.selectionEnd! - el.selectionStart! === el.value.length)) { e.preventDefault(); ir(r, c + 1); }
        else if (e.key === "ArrowLeft" && (ini || el.selectionEnd! - el.selectionStart! === el.value.length)) { e.preventDefault(); ir(r, c - 1); }
        else if (e.key === "Escape") { setTxt(null); el.blur(); }
      }}
      onPaste={(e) => { const t = e.clipboardData.getData("text"); if (!/[\t\n]/.test(t.trim())) return; e.preventDefault(); onPaste(r, c, t.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t").map(num))); }}
      style={{ width: "100%", minWidth: 64, padding: "3px 5px", textAlign: "right", fontSize: 12.5, fontWeight: bold ? 700 : 400, border: "1px solid transparent", borderRadius: 4, background: "transparent", color: gris ? "var(--gray, #888)" : undefined, fontVariantNumeric: "tabular-nums" }}
      onMouseEnter={(e) => { if (document.activeElement !== e.currentTarget) e.currentTarget.style.borderColor = "var(--border-soft)"; }}
      onMouseLeave={(e) => { if (document.activeElement !== e.currentTarget) e.currentTarget.style.borderColor = "transparent"; }}
    />
  );
}

export function Presupuesto({ initial }: { initial: PresupuestoData }) {
  const router = useRouter(); const supabase = createClient();
  const base = useMemo(() => initial.filas.filter((f) => !FUERA.test(f.rubro)), [initial.filas]);
  const [inf, setInf] = useState(4);
  const [filas, setFilas] = useState<PresupuestoFila[]>(base);
  const [edit, setEdit] = useState<Record<string, number[]>>({});          // cambios sin guardar
  const [quitadas, setQuitadas] = useState<Set<string>>(new Set());        // guardadas que vas a borrar
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const [nueva, setNueva] = useState(""); const [nuevoLibro, setNuevoLibro] = useState("PERSONAL");
  const [verSug, setVerSug] = useState(false);

  const enPpto = (f: PresupuestoFila) => !!(edit[f.key] || f.guardado);
  const valores = (f: PresupuestoFila) => edit[f.key] ?? f.guardado ?? Array(12).fill(0);
  const incluidas = filas.filter(enPpto);
  const sugerencias = filas.filter((f) => !enPpto(f) && f.hist.filter((v) => v > 0).length >= 3).sort((a, b) => sum(b.hist) - sum(a.hist));
  const grupos = useMemo(() => { const m = new Map<string, PresupuestoFila[]>(); incluidas.forEach((f) => m.set(f.rubro, [...(m.get(f.rubro) ?? []), f])); return [...m]; }, [incluidas]);
  const orden = grupos.flatMap(([, fs]) => fs);                            // orden visual = índice de renglón para el teclado
  const esAhorro = (f: PresupuestoFila) => /^ahorro$/i.test(f.rubro);
  const vivo = (f: PresupuestoFila) => !quitadas.has(f.key);
  const tot = (pred: (f: PresupuestoFila) => boolean) => Array.from({ length: 12 }, (_, i) => sum(incluidas.filter((f) => vivo(f) && pred(f)).map((f) => valores(f)[i])));
  const totGasto = tot((f) => !esAhorro(f)), totAhorro = tot(esAhorro), totAkela = initial.akela;
  const totSalidas = totGasto.map((v, i) => v + totAkela[i] + totAhorro[i]);
  const histIncl = sum(incluidas.filter((f) => !esAhorro(f)).flatMap((f) => f.hist));
  const pendientes = Object.keys(edit).length + quitadas.size;

  const setFila = (f: PresupuestoFila, meses: number[]) => setEdit((e) => ({ ...e, [f.key]: meses }));
  const setMes = (f: PresupuestoFila, i: number, v: number) => setFila(f, valores(f).map((x, j) => (j === i ? v : x)));
  const setAnual = (f: PresupuestoFila, total: number) => { const cur = valores(f), s = sum(cur); setFila(f, s > 0 ? cur.map((x) => Math.round((x / s) * total)) : Array(12).fill(Math.round(total / 12))); };
  const pegar = (r: number, c: number, m: number[][]) => {
    setEdit((e) => { const n = { ...e }; m.forEach((linea, dr) => { const f = orden[r + dr]; if (!f) return; const cur = [...(n[f.key] ?? f.guardado ?? Array(12).fill(0))]; linea.forEach((v, dc) => { if (c + dc < 12) cur[c + dc] = v; }); n[f.key] = cur; }); return n; });
    setMsg(`Pegado: ${m.length} renglón(es) × ${m[0]?.length ?? 0} mes(es).`);
  };
  const quitar = (f: PresupuestoFila) => {
    if (!f.guardado) { const e = { ...edit }; delete e[f.key]; setEdit(e); return; }    // nueva sin guardar: se va
    const n = new Set(quitadas); if (n.has(f.key)) n.delete(f.key); else n.add(f.key); setQuitadas(n);
  };
  const incluir = (f: PresupuestoFila) => setFila(f, propuesta(f.hist, inf / 100));
  const agregar = () => {
    const sr = initial.subrubros.find((s) => s.id === nueva); if (!sr) return;
    const key = `${sr.id}|${nuevoLibro}`; const ya = filas.find((f) => f.key === key);
    if (ya && enPpto(ya)) { setMsg("Ese subrubro ya está en el presupuesto."); return; }
    if (!ya) setFilas([...filas, { key, rubro_id: sr.id, libro: nuevoLibro, subrubro: sr.nombre, rubro: sr.rubro, emoji: null, hist: Array(12).fill(0), guardado: null }]);
    setEdit({ ...edit, [key]: ya ? propuesta(ya.hist, inf / 100) : Array(12).fill(0) }); setNueva("");
    setTimeout(() => { const el = document.querySelector<HTMLInputElement>(`tr[data-key="${key}"] input`); el?.focus(); }, 50);
  };

  const guardar = async () => {
    setBusy(true); setMsg("Guardando…");
    try {
      const libroId = new Map(initial.libros.map((l) => [l.codigo, l.id]));
      const tocar = filas.filter((f) => edit[f.key] || quitadas.has(f.key));
      for (const [libro, fs] of Object.entries(tocar.reduce<Record<string, PresupuestoFila[]>>((a, f) => { (a[f.libro] ??= []).push(f); return a; }, {}))) {
        const lid = libroId.get(libro); if (!lid) throw new Error(`Libro ${libro} no existe`);
        const { error: e1 } = await supabase.from("presupuestos").delete().eq("libro_id", lid).in("rubro_id", fs.map((f) => f.rubro_id)).gte("mes", `${initial.anio}-01-01`).lte("mes", `${initial.anio}-12-31`);
        if (e1) throw e1;
        const rows = fs.filter((f) => !quitadas.has(f.key)).flatMap((f) => valores(f).map((m, i) => ({ mes: `${initial.anio}-${String(i + 1).padStart(2, "0")}-01`, libro_id: lid, rubro_id: f.rubro_id, monto: m, notas: `Presupuesto ${initial.anio}` })).filter((r) => r.monto > 0));
        if (rows.length) { const { error: e2 } = await supabase.from("presupuestos").insert(rows); if (e2) throw e2; }
      }
      setFilas(filas.map((f) => (quitadas.has(f.key) ? { ...f, guardado: null } : edit[f.key] ? { ...f, guardado: sum(edit[f.key]) > 0 ? edit[f.key] : null } : f)));
      setEdit({}); setQuitadas(new Set()); setMsg("Guardado. Caja del mes ya compara contra esto."); router.refresh();
    } catch (e) { setMsg("No se guardó: " + (e as Error).message); }
    setBusy(false);
  };

  const anualG = sum(totGasto), anualA = sum(totAhorro), anualK = sum(totAkela);
  const th = { position: "sticky" as const, top: 0, background: "var(--cream)", zIndex: 3 };
  return (
    <section style={{ position: "relative", left: "50%", transform: "translateX(-50%)", width: "min(1560px, calc(100vw - 24px))" }}>
      <h2>Presupuesto de gastos {initial.anio}</h2>
      <div className="stat-row">
        <div className="stat"><div className="v">{fmt(anualG)}</div><div className="l">gastos · {fmt(anualG / 12)}/mes{histIncl ? ` · ${anualG >= histIncl ? "+" : "−"}${Math.abs(Math.round((anualG / histIncl - 1) * 100))} % vs lo gastado en los mismos conceptos` : ""}</div></div>
        <div className="stat"><div className="v">{fmt(anualK)}</div><div className="l">Akela · pago yo (plan Akela)</div></div>
        <div className="stat"><div className="v">{fmt(anualA)}</div><div className="l">ahorro</div></div>
        <div className="stat"><div className="v">{fmt(anualG + anualK + anualA)}</div><div className="l">total salidas · {fmt((anualG + anualK + anualA) / 12)}/mes</div></div>
      </div>

      <div className="card">
        <div className="ct"><span>Gastos fuertes y recurrentes · por mes</span>
          <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12 }}>
            {msg && <span className="hint">{msg}</span>}
            {pendientes > 0 && <button className="btn ghost sm" type="button" disabled={busy} onClick={() => { setEdit({}); setQuitadas(new Set()); setMsg("Cambios descartados."); }}>Descartar</button>}
            <button className="btn sm" type="button" disabled={busy || !pendientes} onClick={guardar}>{pendientes ? `Guardar ${pendientes} cambio${pendientes === 1 ? "" : "s"}` : "Todo guardado"}</button>
          </span></div>
        <p className="hint" style={{ marginTop: 0 }}>
          Edita como en Excel: escribe en cualquier mes o en el total (reparte en los mismos meses), Enter baja, ←/→ cambian de mes. <b>Pega desde Excel</b> un bloque de montos en la primera celda y se llena hacia la derecha y abajo. ⇉ copia enero a todo el año. Viajes queda fuera por ahora; Akela sale de su plan.
        </p>
        <div className="tbl tbl-fija" style={{ overflow: "auto", maxHeight: "72vh" }}><table style={{ fontSize: 12.5, tableLayout: "fixed", minWidth: 1280 }}>
          <colgroup><col style={{ width: 210 }} /><col style={{ width: 84 }} />{MESN.map((m) => <col key={m} />)}<col style={{ width: 100 }} /><col style={{ width: 56 }} /></colgroup>
          <thead><tr><th style={{ ...th, left: 0, zIndex: 4 }}>Concepto</th><th className="n" style={th} title="Lo gastado en los últimos 12 meses cerrados">Real 12m</th>{MESN.map((m) => <th key={m} className="n" style={th}>{m}</th>)}<th className="n" style={{ ...th, right: 0, zIndex: 4 }}>Total {initial.anio}</th><th style={th} /></tr></thead>
          <tbody>
            {grupos.map(([rubro, fs]) => { const sub = Array.from({ length: 12 }, (_, i) => sum(fs.filter(vivo).map((f) => valores(f)[i]))); return (
              <Fragment key={rubro}>
                <tr className="sec"><td>{fs[0].emoji ? fs[0].emoji + " " : ""}{rubro}</td><td className="n hint">{miles(sum(fs.flatMap((f) => f.hist)))}</td>{sub.map((v, i) => <td key={i} className="n">{miles(v) || "·"}</td>)}<td className="n">{fmt(sum(sub))}</td><td /></tr>
                {fs.map((f) => { const r = orden.indexOf(f), v = valores(f), off = quitadas.has(f.key), h = sum(f.hist), t = sum(v); return (
                  <tr key={f.key} data-key={f.key} style={{ opacity: off ? 0.35 : 1, background: edit[f.key] ? "rgba(214,178,94,.08)" : undefined }}>
                    <td style={{ paddingLeft: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={`${f.rubro} › ${f.subrubro} · libro ${f.libro}`}>{f.subrubro}{f.libro !== "PERSONAL" && <span className="badge" style={{ marginLeft: 6, fontSize: 10 }}>{f.libro}</span>}{edit[f.key] && <span style={{ color: "#8C6D38", fontSize: 10, marginLeft: 6 }}>●</span>}</td>
                    <td className="n hint" title={h && t ? `${t >= h ? "+" : "−"}${Math.abs(Math.round((t / h - 1) * 100))} % presupuesto vs real` : undefined}>{miles(h) || "·"}</td>
                    {v.map((x, i) => <td key={i} style={{ padding: "1px 2px" }}><Celda v={x} r={r} c={i} onSet={(n) => setMes(f, i, n)} onPaste={pegar} /></td>)}
                    <td style={{ padding: "1px 2px" }}><Celda v={t} r={r} c={12} bold lazy onSet={(n) => setAnual(f, n)} onPaste={() => setMsg("Pega en los meses, no en el total.")} /></td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <button className="link" type="button" title="Copiar enero a todo el año" onClick={() => setFila(f, Array(12).fill(v[0]))} style={{ fontSize: 13, padding: "0 3px" }}>⇉</button>
                      <button className="del" type="button" title={off ? "volver a incluir" : "quitar del presupuesto"} onClick={() => quitar(f)} style={{ background: "none", border: "none", color: "var(--deu)", cursor: "pointer", fontWeight: 900 }}>{off ? "↺" : "✕"}</button>
                    </td>
                  </tr>); })}
              </Fragment>); })}
            <tr className="tot"><td>Gastos</td><td className="n">{miles(histIncl)}</td>{totGasto.map((v, i) => <td key={i} className="n">{miles(v)}</td>)}<td className="n">{fmt(anualG)}</td><td /></tr>
            <tr><td>Akela · pago yo <span className="hint">(en Akela)</span></td><td />{totAkela.map((v, i) => <td key={i} className="n">{miles(v) || "·"}</td>)}<td className="n">{fmt(anualK)}</td><td /></tr>
            <tr className="tot"><td>Total salidas</td><td />{totSalidas.map((v, i) => <td key={i} className="n">{miles(v)}</td>)}<td className="n">{fmt(sum(totSalidas))}</td><td /></tr>
          </tbody>
        </table></div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, flexWrap: "wrap" }}>
          <select value={nueva} onChange={(e) => { setNueva(e.target.value); const s = initial.subrubros.find((x) => x.id === e.target.value); if (s) setNuevoLibro(/^bioongo$/i.test(s.rubro) ? "BIOONGO" : /^periplo$/i.test(s.rubro) ? "PERIPLO" : "PERSONAL"); }} style={{ width: "auto", minWidth: 260 }}>
            <option value="">+ agregar concepto…</option>
            {initial.subrubros.filter((s) => !FUERA.test(s.rubro)).map((s) => <option key={s.id} value={s.id}>{s.rubro} › {s.nombre}</option>)}
          </select>
          {nueva && <><select value={nuevoLibro} onChange={(e) => setNuevoLibro(e.target.value)} style={{ width: "auto" }}>{initial.libros.map((l) => <option key={l.id} value={l.codigo}>{l.nombre}</option>)}</select>
            <button className="btn ghost sm" type="button" onClick={agregar}>Agregar</button></>}
        </div>
      </div>

      {sugerencias.length > 0 && <div className="card">
        <div className="ct"><span>Recurrentes de los últimos 12 meses que no están en el presupuesto ({sugerencias.length})</span>
          <span style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 12 }}>
            <label style={{ margin: 0, fontWeight: 400 }}>+ inflación <input type="number" step={0.5} value={inf} onChange={(e) => setInf(Number(e.target.value))} style={{ width: 56, padding: "2px 6px" }} /> %</label>
            <button className="link" type="button" onClick={() => setVerSug(!verSug)}>{verSug ? "ocultar" : "ver"}</button>
          </span></div>
        {verSug && <div className="tbl"><table style={{ fontSize: 12.5 }}>
          <thead><tr><th>Concepto</th><th>Rubro</th><th className="n">Meses con gasto</th><th className="n">Real 12m</th><th className="n">Sugerido / mes</th><th /></tr></thead>
          <tbody>{sugerencias.map((f) => { const p = propuesta(f.hist, inf / 100); return (
            <tr key={f.key}><td>{f.subrubro}{f.libro !== "PERSONAL" && <span className="badge" style={{ marginLeft: 6, fontSize: 10 }}>{f.libro}</span>}</td><td className="hint">{f.rubro}</td><td className="n">{f.hist.filter((v) => v > 0).length}</td><td className="n">{fmt(sum(f.hist))}</td><td className="n">{fmt(sum(p) / 12)}</td>
              <td><button className="btn ghost sm" type="button" onClick={() => incluir(f)}>+ incluir</button></td></tr>); })}</tbody>
        </table></div>}
      </div>}
    </section>
  );
}
