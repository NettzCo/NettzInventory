import { getCurrentProfile } from "@/lib/currentProfile";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { tieneModulo } from "@/lib/modules";
import { cargarPrepago } from "@/lib/prepago";
import { listarPagos } from "../pagos/actions";
import PrepagoManager from "./PrepagoManager";

export default async function PrepagoPage() {
  const { profile } = await getCurrentProfile();
  if (!tieneModulo(profile, "prepago")) redirect("/dashboard");

  const supabase = await createClient();
  let sims: Awaited<ReturnType<typeof cargarPrepago>> = [];
  let error: string | null = null;
  try {
    sims = await cargarPrepago(supabase);
  } catch (e) {
    error = e instanceof Error ? e.message : "No se pudo cargar el flujo Prepago.";
  }

  const pagos = await listarPagos();

  return (
    <main className="p-8">
      <h1 className="font-display text-2xl font-semibold mb-1">Prepago</h1>
      <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>
        Todo el ciclo de las líneas prepago en un solo lugar: lo que se entrega, lo que el cliente paga (con cuadre),
        cuándo se activa, cuánto consume y cuándo vence — lo que ocurra primero, el año o el plan.
      </p>
      {error ? (
        <div className="rounded-lg border p-4 text-sm" style={{ borderColor: "var(--border)" }}>
          {error.includes("assignment_id") || error.includes("sim_consumos")
            ? "Falta correr el SQL 2026-12-22_prepago.sql en Supabase."
            : error}
        </div>
      ) : (
        <PrepagoManager sims={sims} pagos={"error" in pagos ? [] : pagos} errorPagos={"error" in pagos ? pagos.error : null} />
      )}
    </main>
  );
}
