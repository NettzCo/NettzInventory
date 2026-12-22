import { addMonths } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import { fechaISODesdeDate } from "@/lib/ui";

type Supa = Awaited<ReturnType<typeof createClient>>;

/** Fecha de activación de cada SIM, para los Excel.
 *  1) Si la asignación vigente trae la fecha real (módulo Prepago), esa manda.
 *  2) Si no, la vez más reciente que la SIM pasó a "Activa" en su historial.
 *  El historial se recorre por páginas de 1000: antes se pedía con un
 *  .in(<miles de ids>) que se rompía (URL gigante) o se cortaba en 1000
 *  filas, y la columna salía vacía. */
export async function traerFechasActivacion(
  supabase: Supa,
  sims: { id: string | null; fecha_activacion?: string | null }[]
): Promise<Map<string, string>> {
  const resultado = new Map<string, string>();
  const pendientes = new Set<string>();
  for (const s of sims) {
    if (!s.id) continue;
    if (s.fecha_activacion) resultado.set(s.id, s.fecha_activacion);
    else pendientes.add(s.id);
  }
  if (pendientes.size === 0) return resultado;

  const PAGINA = 1000;
  for (let desde = 0; desde < 500_000 && pendientes.size > 0; desde += PAGINA) {
    const { data, error } = await supabase
      .from("sim_status_history")
      .select("sim_id, changed_at")
      .eq("estado", "Activa")
      .order("changed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(desde, desde + PAGINA - 1);
    if (error || !data || data.length === 0) break;
    for (const h of data) {
      // Viene de la más reciente a la más vieja: la primera que se ve de cada SIM es la última activación.
      if (pendientes.has(h.sim_id)) {
        resultado.set(h.sim_id, h.changed_at);
        pendientes.delete(h.sim_id);
      }
    }
    if (data.length < PAGINA) break;
  }
  return resultado;
}

/** Fecha de vencimiento de una SIM prepago: inicio del plan (activación real
 *  si está registrada; si no, la fecha de entrega) + la duración del plan.
 *  Es la misma regla que usa el módulo de Alertas. Vacío si no es prepago. */
export function fechaVencimientoSim(sim: {
  tipo_plan: string | null;
  fecha_entrega: string | null;
  fecha_activacion?: string | null;
  duracion_meses: number | null;
}): string | null {
  if (sim.tipo_plan !== "Prepago") return null;
  const base = sim.fecha_activacion ?? sim.fecha_entrega;
  if (!base) return null;
  return fechaISODesdeDate(addMonths(new Date(`${base}T00:00:00`), sim.duracion_meses ?? 12));
}
