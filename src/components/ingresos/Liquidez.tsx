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

/** Caja del mes: saldo de hoy − lo que falta pagar desde Cheques + lo que falta cobrar − el pago de tarjetas al corte.
 *  Lo que se paga con tarjeta no baja Cheques hoy: se junta en el estado de cuenta y se paga al corte con la siguiente entrada. */
export function CajaMesCard({ c, saldoHoy, aviso }: { c: import("@/lib/types").CajaMesData; saldoHoy: number; aviso: (m: string) => void }) {
  const router = useRouter(); const supabase = createClient();
  const [lineas, setLineas] = useState(c.lineas);
  const [ver, setVer] = useState<"" | "cheques" | "tarjeta">("");
  const s = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const chq = lineas.filter((l) => l.medio === "cheques"), tdc = lineas.filter((l) => l.medio === "tarjeta");
  const pendChq = s(chq.map((l) => l.pendiente)) + c.akela.pendiente, pendTdc = s(tdc.map((l) => l.pendiente));
  const minimo = saldoHoy - pendChq;
  const entradas = s(c.ingresos.map((i) => i.monto));
  const conCorte = c.tarjetas.filter((t) => t.dia_corte);
  const cargosHechos = s(conCorte.map((t) => Math.max(0, t.por_pagar) + t.ciclo_actual)), programados = s(conCorte.map((t) => t.programados));
  const pagoTdc = cargosHechos + programados + pendTdc;
  const finMes = minimo + entradas - pagoTdc;
  const fd = (d: string | null) => (d ? new Date(d + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" }) : "—");
  const corte = conCorte[0];
  const cambiar = async (l: (typeof lineas)[number]) => {
    const nuevo = l.medio === "cheques" ? "tarjeta" : "cheques";
    setLineas(lineas.map((x) => (x.rubro_id === l.rubro_id ? { ...x, medio: nuevo, fijado: true } : x)));
    const { error } = await supabase.from("rubros").update({ medio_pago: nuevo }).eq("id", l.rubro_id);
    if (error) { aviso("No se guardó: " + error.message + (/medio_pago/.test(error.message) ? " (corre 51_medio_pago_rubro.sql)" : "")); setLineas(lineas); return; }
    router.refresh();
  };
  const Lista = ({ ls }: { ls: typeof lineas }) => (
    <div className="tbl" style={{ margin: "4px 0 8px" }}><table style={{ fontSize: 12.5 }}>
      <thead><tr><th>Concepto</th><th className="n">Presupuesto</th><th className="n">Ya gastado</th><th className="n">Falta</th><th>Se paga con</th></tr></thead>
      <tbody>{ls.map((l) => <tr key={l.rubro_id} style={{ opacity: l.pendiente ? 1 : 0.5 }}>
        <td>{l.nombre} <span className="hint">{l.rubro}</span></td><td className="n">{fmt(l.ppto)}</td><td className="n">{l.real ? fmt(l.real) : "·"}</td><td className="n" style={{ fontWeight: 600 }}>{l.pendiente ? fmt(l.pendiente) : "✓"}</td>
        <td><button type="button" className="link" onClick={() => cambiar(l)} title={l.fijado ? "fijado por ti" : `deducido del historial (${l.usos} pagos en 6 meses)`}>{l.medio === "cheques" ? "Cheques" : "Tarjeta"} ⇄</button>{!l.fijado && <span className="hint" style={{ fontSize: 10.5 }}> auto</span>}</td></tr>)}</tbody>
    </table></div>);
  const fila = (label: React.ReactNode, v: number, opts: { bold?: boolean; signo?: boolean; hint?: React.ReactNode; onClick?: () => void; abierto?: boolean } = {}) => (
    <tr className={opts.bold ? "tot" : undefined} style={opts.onClick ? { cursor: "pointer" } : undefined} onClick={opts.onClick}>
      <td>{opts.onClick ? (opts.abierto ? "▾ " : "▸ ") : ""}{label}{opts.hint && <div className="hint" style={{ fontWeight: 400, fontSize: 11 }}>{opts.hint}</div>}</td>
      <td className={"n " + (v < 0 ? "neg" : opts.signo ? "pos" : "")} style={{ fontWeight: opts.bold ? 700 : 500 }}>{opts.signo && v > 0 ? "+" : ""}{fmt(v)}</td></tr>);
  return (
    <div className="card">
      <div className="ct"><span>Caja del mes · {new Date(c.mes + "-15T12:00:00").toLocaleDateString("es-MX", { month: "long", year: "numeric" })}</span><span className="tag">lo que sale de Cheques ≠ lo que va a tarjeta</span></div>
      <div className="tbl"><table><tbody>
        {fila("Saldo en Cheques hoy", saldoHoy, { hint: "Liquidez real (arriba)" })}
        {fila(<>− Falta pagar desde Cheques</>, -pendChq, { onClick: () => setVer(ver === "cheques" ? "" : "cheques"), abierto: ver === "cheques", hint: `${chq.filter((l) => l.pendiente).length} conceptos${c.akela.pendiente ? ` + Akela ${fmt(c.akela.pendiente)} (plan ${fmt(c.akela.plan)}, hecho ${fmt(c.akela.real)})` : ""}` })}
        {ver === "cheques" && <tr><td colSpan={2}><Lista ls={chq} /></td></tr>}
        {fila("= Lo más bajo antes de cobrar", minimo, { bold: true })}
        {fila("+ Por cobrar este mes", entradas, { signo: true, hint: c.ingresos.length ? c.ingresos.map((i) => `${i.concepto} ${fd(i.fecha)}`).join(" · ") : "nada presupuestado" })}
        {fila(<>− Pago de tarjeta al corte{corte ? ` (${corte.nombre} ${fd(corte.siguiente_corte)})` : ""}</>, -pagoTdc, { onClick: () => setVer(ver === "tarjeta" ? "" : "tarjeta"), abierto: ver === "tarjeta",
          hint: <>ya cargado {fmt(cargosHechos)}{programados ? <> · MSI y cargos programados {fmt(programados)}</> : null} · falta gastar con tarjeta {fmt(pendTdc)}</> })}
        {ver === "tarjeta" && <tr><td colSpan={2}><Lista ls={tdc} /></td></tr>}
        {fila("= Saldo a fin de mes, ya pagada la tarjeta", finMes, { bold: true })}
      </tbody></table></div>
      <p className="hint" style={{ marginBottom: 0 }}>«Falta» = presupuesto del mes − lo ya gastado en ese concepto (con cualquier medio). Lo de tarjeta no sale de Cheques hasta el pago del corte; se asume que pagas el corte al cobrar. El medio de cada concepto sale de tu historial (lo más usado en 6 meses); ⇄ lo cambia y queda fijo.</p>
    </div>
  );
}
