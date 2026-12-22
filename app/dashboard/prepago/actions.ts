"use server";

import { getCurrentProfile } from "@/lib/currentProfile";
import { createClient } from "@/lib/supabase/server";
import { tieneModulo } from "@/lib/modules";
import { cargarPrepago, cuadrarPago, calcularBase, sumarMeses, PrepagoSim } from "@/lib/prepago";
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

type Supa = Awaited<ReturnType<typeof createClient>>;

/** Reparte un pago entre las SIM elegidas según lo que le falta a cada una
 *  y lo guarda. Lo usan "Registrar pago" y "Renovar" (cuando se paga al renovar). */
async function aplicarPago(supabase: Supa, userId: string, organizationId: string, input: PagoPrepagoInput, todas: PrepagoSim[]) {
  if (!input.clienteNombre?.trim()) return { error: "Falta el cliente." };
  if (!FECHA.test(input.fechaPago)) return { error: "Falta la fecha del pago." };
  if (!Number.isFinite(input.valorRecibido) || input.valorRecibido <= 0) return { error: "El valor recibido debe ser mayor que cero." };
  if (!input.simIds?.length) return { error: "Elige al menos una SIM a la que aplicar el pago." };

  const porId = new Map(todas.map((s) => [s.id, s]));
  const elegidas = input.simIds.map((id) => porId.get(id));
  if (elegidas.some((s) => !s)) return { error: "Alguna SIM ya no está en el flujo Prepago. Recarga la página." };
  const sims = elegidas as PrepagoSim[];
  if (sims.some((s) => s.cliente !== input.clienteNombre.trim())) return { error: "Todas las SIM del pago deben ser del mismo cliente." };

  const esperado = sims.reduce((a, s) => a + s.saldo, 0);
  const cuadre = cuadrarPago(esperado, input.valorRecibido);

  // Cada SIM recibe lo que le falta, en orden, hasta agotar el dinero.
  let restante = input.valorRecibido;
  const lineas: { sim: PrepagoSim; valor: number }[] = [];
  for (const s of sims) {
    if (restante <= 0) break;
    const v = Math.min(s.saldo, restante);
    if (v <= 0) continue;
    lineas.push({ sim: s, valor: Math.round(v * 100) / 100 });
    restante -= v;
  }
  if (lineas.length === 0) return { error: "Las SIM elegidas no tienen saldo pendiente." };

  const numero = await siguienteComprobante(supabase, organizationId);
  const { data: pago, error: errPago } = await supabase
    .from("pagos_adelantados")
    .insert({
      organization_id: organizationId,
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

  return {
    ok: true as const,
    pagoId: pago.id,
    numeroComprobante: pago.numero_comprobante,
    cuadre: { ...cuadre, esperado },
    simsPagadas: lineas.length,
    simsSinCubrir: sims.length - lineas.length,
  };
}

export async function registrarPagoPrepago(input: PagoPrepagoInput) {
  try {
    const { userId, profile } = await requierePrepago();
    const supabase = await createClient();
    const r = await aplicarPago(supabase, userId, profile.organization_id, input, await cargarPrepago(supabase));
    if ("ok" in r) refrescar();
    return r;
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo registrar el pago." };
  }
}

/* ------------------------------------------------------------------ */
/* RENOVACIÓN (una o varias SIM)                                      */
/* ------------------------------------------------------------------ */

export interface RenovacionInput {
  lineas: { icc: string; valor?: number }[]; // valor propio de esta SIM (opcional)
  fechaInicio: string;      // desde cuándo corre la nueva vigencia
  duracionMeses: number;
  valorGeneral?: number;    // si se indica, aplica a las SIM sin valor propio; si no, se mantiene el anterior
  pago?: { fechaPago: string; valorRecibido: number; nota?: string }; // si el cliente ya pagó al renovar
}

/** Renueva SIM: cierra el ciclo actual y abre uno nuevo con el mismo cliente
 *  y plan. La activación del ciclo nuevo es la fecha de inicio, el valor y el
 *  consumo arrancan en cero. Opcionalmente registra el pago en el mismo paso. */
export async function renovarSims(input: RenovacionInput) {
  try {
    const { userId, profile } = await requierePrepago();
    if (!FECHA.test(input.fechaInicio)) return { error: "Falta la fecha de inicio de la nueva vigencia." };
    if (!Number.isInteger(input.duracionMeses) || input.duracionMeses < 1 || input.duracionMeses > 60) return { error: "La duración debe estar entre 1 y 60 meses." };
    const lineas = input.lineas.map((l) => ({ icc: l.icc.trim(), valor: l.valor })).filter((l) => l.icc);
    if (lineas.length === 0) return { error: "Pega al menos un ICC para renovar." };
    if (new Set(lineas.map((l) => l.icc)).size !== lineas.length) return { error: "Hay ICC repetidos en la lista." };
    for (const l of lineas) {
      if (l.valor !== undefined && (!Number.isFinite(l.valor) || l.valor < 0)) return { error: `Valor inválido para el ICC ${l.icc}.` };
    }
    if (input.valorGeneral !== undefined && (!Number.isFinite(input.valorGeneral) || input.valorGeneral < 0)) return { error: "El valor por SIM no es válido." };

    const supabase = await createClient();
    const todas = await cargarPrepago(supabase);
    const porIcc = new Map(todas.map((s) => [s.icc, s]));
    const noEncontradas = lineas.filter((l) => !porIcc.has(l.icc)).map((l) => l.icc);
    if (noEncontradas.length > 0) return { error: `Estos ICC no están en el flujo Prepago: ${noEncontradas.join(", ")}`, noEncontradas };

    const clientes = new Set(lineas.map((l) => porIcc.get(l.icc)!.cliente));
    if (input.pago && clientes.size > 1) return { error: "Para registrar el pago junto con la renovación, todas las SIM deben ser del mismo cliente." };

    const ahora = new Date().toISOString();
    const nuevasSimIds: string[] = [];
    const errores: string[] = [];

    for (const l of lineas) {
      const sim = porIcc.get(l.icc)!;
      const { data: actual, error: errLec } = await supabase.from("sim_assignments").select("*").eq("id", sim.assignmentId).is("ended_at", null).maybeSingle();
      if (errLec || !actual) { errores.push(`${l.icc}: no tiene un ciclo vigente`); continue; }

      const { error: errCierre } = await supabase.from("sim_assignments").update({ ended_at: ahora }).eq("id", actual.id);
      if (errCierre) { errores.push(`${l.icc}: ${errCierre.message}`); continue; }

      const { error: errNueva } = await supabase.from("sim_assignments").insert({
        sim_id: actual.sim_id,
        cliente_nombre: actual.cliente_nombre,
        plan_unidad: actual.plan_unidad,
        plan_cantidad: actual.plan_cantidad,
        tipo_plan: actual.tipo_plan,
        pago_momento: actual.pago_momento,
        duracion_meses: input.duracionMeses,
        precio_cliente: l.valor ?? input.valorGeneral ?? actual.precio_cliente,
        comercial_id: actual.comercial_id,
        broker_id: actual.broker_id,
        fecha_entrega: input.fechaInicio,
        fecha_activacion: input.fechaInicio,
        activacion_fuente: "manual",
        ciudad: actual.ciudad ?? null,
        renovaciones: (actual.renovaciones ?? 0) + 1,
        created_by: userId,
      });
      if (errNueva) {
        // Se reabre el ciclo anterior para no dejar la SIM sin cliente.
        await supabase.from("sim_assignments").update({ ended_at: null }).eq("id", actual.id);
        errores.push(`${l.icc}: ${errNueva.message}`);
        continue;
      }

      await supabase.from("sim_status_history").insert({
        sim_id: sim.id,
        estado: "Activa",
        changed_by: userId,
        changed_at: fechaColombiaATimestamp(input.fechaInicio),
        nota: `Renovada por ${input.duracionMeses} meses desde ${input.fechaInicio}.`,
      });
      nuevasSimIds.push(sim.id);
    }

    if (nuevasSimIds.length === 0) return { error: `No se renovó ninguna SIM. ${errores.join(" | ")}` };

    let pagoResultado: Awaited<ReturnType<typeof aplicarPago>> | null = null;
    if (input.pago && input.pago.valorRecibido > 0) {
      const recargadas = await cargarPrepago(supabase);
      const ids = recargadas.filter((s) => nuevasSimIds.includes(s.id)).map((s) => s.id);
      pagoResultado = await aplicarPago(
        supabase, userId, profile.organization_id,
        { clienteNombre: Array.from(clientes)[0], fechaPago: input.pago.fechaPago, valorRecibido: input.pago.valorRecibido, nota: input.pago.nota, simIds: ids },
        recargadas
      );
    }

    refrescar();
    return {
      ok: true as const,
      renovadas: nuevasSimIds.length,
      errores,
      pago: pagoResultado && "ok" in pagoResultado ? pagoResultado : null,
      errorPago: pagoResultado && "error" in pagoResultado ? pagoResultado.error : null,
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "No se pudo renovar." };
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
