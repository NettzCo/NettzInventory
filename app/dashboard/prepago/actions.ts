"use server";

import { getCurrentProfile } from "@/lib/currentProfile";
import { createClient } from "@/lib/supabase/server";
import { tieneModulo } from "@/lib/modules";
import { cargarPrepago, cuadrarPago, calcularBase, sumarMeses } from "@/lib/prepago";
import { fechaColombiaATimestamp, hoyColombia } from "@/lib/ui";
import { revalidatePath } from "next/cache";

async function requierePrepago() {
  const { userId, profile } = await getCurrentProfile();
  if (!tieneModulo(profile, "prepago")) throw new Error("No tienes acceso al módulo Prepago.");
  return { userId, profile };
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function refrescar() {
  revalidatePath("/dashboard/prepago");
  revalidatePath("/dashboard/pagos");
  revalidatePath("/dashboard/inventario");
  revalidatePath("/dashboard/alertas");
}

/* ------------------------------------------------------------------ */
/* PAGOS                                                              */
/* ------------------------------------------------------------------ */

export interface PagoPrepagoInput {
  clienteNombre: string;
  fechaPago: string;
  valorRecibido: number;
  nota?: string;
  simIds: string[]; // SIM a las que se aplica este pago (en el orden en que se cubren)
}

async function siguienteComprobante(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string) {
  const prefijo = `ADEL-${new Date().getFullYear()}-`;
  const { count } = await supabase
    .from("pagos_adelantados")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .like("numero_comprobante", `${prefijo}%`);
  return `${prefijo}${String((count ?? 0) + 1).padStart(4, "0")}`;
}

/** Registra un pago del cliente y lo reparte entre las SIM elegidas según lo
 *  que le falta a cada una. El resultado dice si el pago quedó completo,
 *  si faltó plata o si sobró. */
export async function registrarPagoPrepago(input: PagoPrepagoInput) {
  try {
    const { userId, profile } = await requierePrepago();
    if (!input.clienteNombre?.trim()) return { error: "Falta el cliente." };
    if (!FECHA.test(input.fechaPago)) return { error: "Falta la fecha del pago." };
    if (!Number.isFinite(input.valorRecibido) || input.valorRecibido <= 0) return { error: "El valor recibido debe ser mayor que cero." };
    if (!input.simIds?.length) return { error: "Elige al menos una SIM a la que aplicar el pago." };

    const supabase = await createClient();
    const todas = await cargarPrepago(supabase);
    const porId = new Map(todas.map((s) => [s.id, s]));
    const elegidas = input.simIds.map((id) => porId.get(id));
    if (elegidas.some((s) => !s)) return { error: "Alguna SIM ya no está en el flujo Prepago. Recarga la página." };
    const sims = elegidas as NonNullable<(typeof elegidas)[number]>[];
    if (sims.some((s) => s.cliente !== input.clienteNombre.trim())) return { error: "Todas las SIM del pago deben ser del mismo cliente." };

    const esperado = sims.reduce((a, s) => a + s.saldo, 0);
    const cuadre = cuadrarPago(esperado, input.valorRecibido);

    // Reparto: cada SIM recibe lo que le falta, en orden, hasta agotar el dinero.
    let restante = input.valorRecibido;
    const lineas: { sim: (typeof sims)[number]; valor: number }[] = [];
    for (const s of sims) {
      if (restante <= 0) break;
      const v = Math.min(s.saldo, restante);
      if (v <= 0) continue;
      lineas.push({ sim: s, valor: Math.round(v * 100) / 100 });
      restante -= v;
    }
    if (lineas.length === 0) return { error: "Las SIM elegidas no tienen saldo pendiente." };

    const numero = await siguienteComprobante(supabase, profile.organization_id);
    const { data: pago, error: errPago } = await supabase
      .from("pagos_adelantados")
      .insert({
        organization_id: profile.organization_id,
        numero_comprobante: numero,
        cliente_nombre: input.clienteNombre.trim(),
        fecha_pago: input.fechaPago,
        valor_total: input.valorRecibido,
        nota: [input.nota?.trim(), cuadre.tipo !== "Completo" ? `Cuadre: ${cuadre.tipo} ${cuadre.diferencia}` : ""].filter(Boolean).join(" · ") || null,
        created_by: userId,
      })
      .select("id, numero_comprobante")
      .single();
    if (errPago || !pago) return { error: `No se pudo crear el pago: ${errPago?.message}` };

    const filas = lineas.map((l) => {
      const base = calcularBase(l.sim.fechaActivacion, input.fechaPago, l.sim.fechaEntrega);
      return {
        pago_id: pago.id,
        sim_id: l.sim.id,
        assignment_id: l.sim.assignmentId,
        valor: l.valor,
        // Informativo: hasta cuándo cubre este pago según la mejor fecha base conocida.
        fecha_renovado_hasta: sumarMeses(base.fecha ?? input.fechaPago, l.sim.duracionMeses),
      };
    });
    const { error: errLineas } = await supabase.from("pagos_adelantados_sims").insert(filas);
    if (errLineas) {
      await supabase.from("pagos_adelantados").delete().eq("id", pago.id);
      return { error: `No se pudo registrar el detalle del pago: ${errLineas.message}` };
    }

    refrescar();
    return {
      ok: true as const,
      pagoId: pago.id,
      numeroComprobante: pago.numero_comprobante,
      cuadre: { ...cuadre, esperado },
      simsPagadas: lineas.length,
      simsSinCubrir: sims.length - lineas.length,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo registrar el pago." };
  }
}

/* ------------------------------------------------------------------ */
/* ACTIVACIÓN                                                         */
/* ------------------------------------------------------------------ */

export async function registrarActivaciones(input: { iccs: string[]; fecha: string; marcarActiva: boolean }) {
  try {
    const { userId } = await requierePrepago();
    if (!FECHA.test(input.fecha)) return { error: "Falta la fecha de activación." };
    if (input.fecha > hoyColombia()) return { error: "La fecha de activación no puede ser futura." };
    const iccs = Array.from(new Set(input.iccs.map((i) => i.trim()).filter(Boolean)));
    if (iccs.length === 0) return { error: "Pega al menos un ICC." };

    const supabase = await createClient();
    const todas = await cargarPrepago(supabase);
    const porIcc = new Map(todas.map((s) => [s.icc, s]));
    const encontradas = iccs.map((i) => porIcc.get(i)).filter((s): s is NonNullable<typeof s> => !!s);
    const noEncontradas = iccs.filter((i) => !porIcc.has(i));
    if (encontradas.length === 0) return { error: "Ningún ICC está en el flujo Prepago.", noEncontradas };

    const ids = encontradas.map((s) => s.assignmentId);
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase
        .from("sim_assignments")
        .update({ fecha_activacion: input.fecha, activacion_fuente: "manual" })
        .in("id", ids.slice(i, i + 200));
      if (error) return { error: `No se pudo guardar la activación: ${error.message}` };
    }

    let cambiadasAActiva = 0;
    if (input.marcarActiva) {
      const aCambiar = encontradas.filter((s) => s.estado !== "Activa");
      const historial = aCambiar.map((s) => ({
        sim_id: s.id,
        estado: "Activa",
        changed_by: userId,
        changed_at: fechaColombiaATimestamp(input.fecha),
        nota: "Activación registrada desde Prepago.",
      }));
      for (let i = 0; i < historial.length; i += 200) {
        const { error } = await supabase.from("sim_status_history").insert(historial.slice(i, i + 200));
        if (error) return { error: `Se guardó la fecha, pero no se pudo cambiar el estado: ${error.message}` };
      }
      cambiadasAActiva = aCambiar.length;
    }
    refrescar();
    return { ok: true as const, actualizadas: encontradas.length, cambiadasAActiva, noEncontradas };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo registrar la activación." };
  }
}

/** Quita la fecha de activación (por si se registró por error). */
export async function quitarActivacion(simId: string) {
  try {
    await requierePrepago();
    const supabase = await createClient();
    const todas = await cargarPrepago(supabase);
    const s = todas.find((x) => x.id === simId);
    if (!s) return { error: "La SIM no está en el flujo Prepago." };
    const { error } = await supabase.from("sim_assignments").update({ fecha_activacion: null, activacion_fuente: null }).eq("id", s.assignmentId);
    if (error) return { error: error.message };
    refrescar();
    return { ok: true as const };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo quitar la activación." };
  }
}

/* ------------------------------------------------------------------ */
/* CONSUMO                                                            */
/* ------------------------------------------------------------------ */

export async function registrarConsumos(input: { periodo: string; filas: { icc: string; consumo: number }[] }) {
  try {
    const { userId, profile } = await requierePrepago();
    if (!/^\d{4}-\d{2}$/.test(input.periodo)) return { error: "Elige el mes del consumo." };
    if (input.filas.length === 0) return { error: "Pega al menos una línea ICC;consumo." };
    for (const f of input.filas) {
      if (!f.icc?.trim() || !Number.isFinite(f.consumo) || f.consumo < 0) return { error: `Línea inválida: ${f.icc || "(sin ICC)"}` };
    }

    const supabase = await createClient();
    const todas = await cargarPrepago(supabase);
    const porIcc = new Map(todas.map((s) => [s.icc, s]));
    const noEncontradas: string[] = [];
    const registros: {
      organization_id: string; sim_id: string; assignment_id: string; periodo: string; consumo: number; fuente: "manual"; created_by: string;
    }[] = [];
    for (const f of input.filas) {
      const s = porIcc.get(f.icc.trim());
      if (!s) { noEncontradas.push(f.icc.trim()); continue; }
      registros.push({
        organization_id: profile.organization_id,
        sim_id: s.id,
        assignment_id: s.assignmentId,
        periodo: `${input.periodo}-01`,
        consumo: f.consumo,
        fuente: "manual",
        created_by: userId,
      });
    }
    if (registros.length === 0) return { error: "Ningún ICC está en el flujo Prepago.", noEncontradas };

    for (let i = 0; i < registros.length; i += 200) {
      const { error } = await supabase.from("sim_consumos").upsert(registros.slice(i, i + 200), { onConflict: "sim_id,periodo" });
      if (error) return { error: `No se pudo guardar el consumo: ${error.message}` };
    }
    refrescar();
    return { ok: true as const, guardados: registros.length, noEncontradas };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo registrar el consumo." };
  }
}
