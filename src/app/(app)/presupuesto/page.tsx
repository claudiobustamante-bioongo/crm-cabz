import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { rolActual, puedeVer, inicioDe } from "@/lib/rol";
import { loadPresupuesto } from "@/lib/data";
import { Presupuesto } from "@/components/presupuesto/Presupuesto";

export const dynamic = "force-dynamic";

export default async function PresupuestoPage({ searchParams }: { searchParams: Promise<{ anio?: string }> }) {
  const supabase = await createClient();
  const rol = await rolActual(supabase);
  if (!puedeVer(rol, "/presupuesto")) redirect(inicioDe(rol));
  const sp = await searchParams;
  const anio = Number(sp.anio) || new Date().getFullYear() + 1;
  const data = await loadPresupuesto(supabase, anio);
  return <Presupuesto initial={data} />;
}
