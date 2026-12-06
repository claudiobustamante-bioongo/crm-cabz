/** Lee un PDF sin XML con Claude y dice qué es: factura extranjera, CFDI mexicano (falta su XML) u otra cosa,
 *  con proveedor, fecha, total y moneda. Sin ANTHROPIC_API_KEY o si falla, devuelve null (el sync usa el nombre del archivo). */
export type PdfClase = { tipo: "extranjera" | "cfdi_mx" | "otro"; proveedor: string | null; fecha: string | null; total: number | null; moneda: string | null; concepto: string | null };

export async function clasificarPdf(bytes: Uint8Array, nombre: string, carpeta: string): Promise<PdfClase | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || bytes.length > 4.5 * 1024 * 1024) return null;
  const prompt = `Archivo «${nombre}» (carpeta «${carpeta || "raíz"}»). Clasifícalo y devuelve SOLO un JSON:
{"tipo":"extranjera|cfdi_mx|otro","proveedor":"quién cobra o null","fecha":"YYYY-MM-DD o null","total":número o null,"moneda":"USD|EUR|MXN|… o null","concepto":"qué se pagó, 3-8 palabras, o null"}
- cfdi_mx: factura mexicana del SAT (trae «Folio fiscal»/UUID, RFC, «CFDI», sello digital).
- extranjera: factura, recibo o invoice de un proveedor fuera de México (o sin requisitos del SAT) por un servicio o compra.
- otro: no es factura ni recibo de pago (CV, contrato, estado de cuenta, recibo de nómina, cotización…).
total = monto total pagado, en la moneda del documento.`;
  const modelos = [process.env.ANTHROPIC_MODEL, "claude-haiku-5-5", "claude-sonnet-5-5", "claude-sonnet-4-5"].filter(Boolean) as string[];
  for (const model of modelos) {
    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model, max_tokens: 300, messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") } }, { type: "text", text: prompt }] }] }),
      });
      if (r.status === 404) continue;
      if (!r.ok) return null;
      const j = await r.json();
      const t: string = (j.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
      const m = t.match(/\{[\s\S]*\}/); if (!m) return null;
      const o = JSON.parse(m[0]);
      const tipo = ["extranjera", "cfdi_mx", "otro"].includes(o.tipo) ? o.tipo : "otro";
      const fecha = typeof o.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.fecha) ? o.fecha : null;
      return { tipo, proveedor: o.proveedor ?? null, fecha, total: Number.isFinite(Number(o.total)) && o.total !== null ? Number(o.total) : null, moneda: o.moneda ? String(o.moneda).toUpperCase().slice(0, 3) : null, concepto: o.concepto ?? null };
    } catch { return null; }
  }
  return null;
}
