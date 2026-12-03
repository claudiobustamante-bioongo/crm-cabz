"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { LiquidezReal } from "@/lib/types";
import { fmt } from "@/lib/format";

/** Liquidez real: saldo de cheques = último saldo real que capturaste + todo lo real registrado después. Sin presupuesto. */
export function LiquidezCard({ l, hoy, aviso }: { l: LiquidezReal[]; hoy: string; aviso: (m: string) => void }) {
  const router = useRouter(); const supabase = createClient();
  const [sel, setSel] = useState(l.find((c) => /^cheques$/i.test(c.nombre))?.id ?? l[0]?.id ?? "");
  const [real, setReal] = useState(""); const [busy, setBusy] = useState(false);
  const c = l.find((x) => x.id === sel);
  if (!c) return null;
  const fd = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" });
  const entradas = c.movs.filter((m) => m.monto > 0).reduce((a, m) => a + m.monto, 0), salidas = -c.movs.filter((m) => m.monto < 0).reduce((a, m) => a + m.monto, 0);
  // fijar el saldo real de HOY: todo lo registrado hasta hoy queda dentro; lo que registres después lo mueve
  const fijar = async () => {
    const v = Number(real); if (real === "" || Number.isNaN(v)) return aviso("Escribe el saldo que ves hoy en el banco.");
    setBusy(true);
    const { error } = await supabase.from("cuentas").update({ saldo_inicial: v, fecha_saldo_inicial: hoy }).eq("id", c.id);
    setBusy(false);
    if (error) return aviso("No se guardó: " + error.message);
    aviso(`${c.nombre}: saldo real ${fmt(v)} al ${fd(hoy)}. A partir de aquí cada gasto o ingreso real lo mueve.`); setReal(""); router.refresh();
  };
  let saldo = c.cierre;
  return (
    <div className="card">
      <div className="ct"><span>Liquidez real</span>
        {l.length > 1 ? <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ width: "auto" }}>{l.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select> : <span className="tag">{c.nombre}</span>}</div>
      <div className="stat-row">
        <div className="stat"><div className={"v " + (c.hoy < 0 ? "neg" : "")}>{fmt(c.hoy)}</div><div className="l">saldo hoy según lo registrado</div></div>
        <div className="stat"><div className="v">{fmt(c.cierre)}</div><div className="l">saldo real que capturaste {c.fecha_cierre ? `el ${fd(c.fecha_cierre)}` : ""}</div></div>
        <div className="stat"><div className="v"><span className="pos">+{fmt(entradas)}</span> <span className="neg">−{fmt(salidas)}</span></div><div className="l">movimientos reales desde entonces</div></div>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "8px 0" }}>
        <span className="hint">¿No coincide con el banco? Saldo real hoy:</span>
        <input type="number" value={real} onChange={(e) => setReal(e.target.value)} placeholder={String(Math.round(c.hoy))} style={{ width: 140 }} onKeyDown={(e) => e.key === "Enter" && fijar()} />
        <button className="btn sm" type="button" disabled={busy} onClick={fijar}>Fijar saldo de hoy</button>
      </div>
      {c.movs.length ? <div className="tbl"><table>
        <thead><tr><th>Fecha</th><th>Movimiento</th><th className="n">Entra</th><th className="n">Sale</th><th className="n">Saldo</th></tr></thead>
        <tbody>
          <tr className="sub"><td>{c.fecha_cierre ? fd(c.fecha_cierre) : "—"}</td><td className="hint">saldo real capturado</td><td /><td /><td className="n" style={{ fontWeight: 700 }}>{fmt(c.cierre)}</td></tr>
          {c.movs.map((m) => { saldo += m.monto; return (
            <tr key={m.id}><td>{fd(m.fecha)}</td><td>{m.concepto} <span className="hint">{m.detalle}</span></td>
              <td className="n pos">{m.monto > 0 ? fmt(m.monto) : ""}</td><td className="n neg">{m.monto < 0 ? fmt(-m.monto) : ""}</td>
              <td className={"n" + (saldo < 0 ? " neg" : "")} style={{ fontWeight: 600 }}>{fmt(saldo)}</td></tr>); })}
        </tbody>
      </table></div> : <p className="hint">Sin movimientos reales desde el último saldo capturado.</p>}
      <p className="hint" style={{ marginBottom: 0 }}>Solo lo real: gastos pagados desde {c.nombre}, pagos de tarjeta, ahorro e ingresos ya recibidos. Lo presupuestado no entra. Los gastos con tarjeta no bajan {c.nombre} hasta que pagas la tarjeta.</p>
    </div>
  );
}
