import { differenceInCalendarDays } from "date-fns";
import { createClient } from "@/lib/supabase/server";
import { SimCurrentView } from "@/lib/types";
import { hoyColombia } from "@/lib/ui";
import { PrepagoSim, calcularBase, estadoDePago, sumarMeses } from "./prepagoCalc";

export * from "./prepagoCalc";

const PAGINA = 1000;
type Supa = Awaited<ReturnType<typeof createClient>>;

async function paginar<T>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const todo: T[] = [];
  let desde = 0;
  while (true) {
    const { data, error } = await consulta(desde, desde + PAGINA - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    todo.push(...data);
    if (data.length < PAGINA) break;
    desde += PAGINA;
  }
  return todo;
}

interface LineaPago {
  assignment_id: string | null;
  valor: number;
  pagos_adelantados: { fecha_pago: string; numero_comprobante: string } | { fecha_pago: string; numero_comprobante: string }[] | null;
}

/** Todas las SIM prepago con asignación vigente, con pagos, consumo y
 *  vencimiento ya calculados. Pagina de a 1000 (límite silencioso de
 *  PostgREST) y no depende de ningún filtro: filtrar es trabajo de la pantalla. */
export async function cargarPrepago(supabase: Supa): Promise<PrepagoSim[]> {
  const sims = await paginar<SimCurrentView>((d, h) =>
    supabase
      .from("sim_current_view")
      .select("*")
      .eq("tipo_plan", "Prepago")
      .not("assignment_id", "is", null)
      .order("cliente_actual")
      .order("icc")
      .range(d, h) as unknown as PromiseLike<{ data: SimCurrentView[] | null; error: { message: string } | null }>
  );

  const lineas = await paginar<LineaPago>((d, h) =>
    supabase
      .from("pagos_adelantados_sims")
      .select("assignment_id, valor, pagos_adelantados(fecha_pago, numero_comprobante)")
      .not("assignment_id", "is", null)
      .order("created_at")
      .order("id")
      .range(d, h) as unknown as PromiseLike<{ data: LineaPago[] | null; error: { message: string } | null }>
  );

  const consumos = await paginar<{ assignment_id: string | null; consumo: number }>((d, h) =>
    supabase
      .from("sim_consumos")
      .select("assignment_id, consumo")
      .not("assignment_id", "is", null)
      .order("id")
      .range(d, h) as unknown as PromiseLike<{ data: { assignment_id: string | null; consumo: number }[] | null; error: { message: string } | null }>
  );

  const pagosPorAsig = new Map<string, { pagado: number; primerPago: string | null; ultimoPago: string | null; comprobantes: Set<string> }>();
  for (const l of lineas) {
    if (!l.assignment_id) continue;
    const p = Array.isArray(l.pagos_adelantados) ? l.pagos_adelantados[0] : l.pagos_adelantados;
    const acc = pagosPorAsig.get(l.assignment_id) ?? { pagado: 0, primerPago: null, ultimoPago: null, comprobantes: new Set<string>() };
    acc.pagado += Number(l.valor);
    if (p) {
      if (!acc.primerPago || p.fecha_pago < acc.primerPago) acc.primerPago = p.fecha_pago;
      if (!acc.ultimoPago || p.fecha_pago > acc.ultimoPago) acc.ultimoPago = p.fecha_pago;
      acc.comprobantes.add(p.numero_comprobante);
    }
    pagosPorAsig.set(l.assignment_id, acc);
  }

  const consumoPorAsig = new Map<string, number>();
  for (const c of consumos) {
    if (!c.assignment_id) continue;
    consumoPorAsig.set(c.assignment_id, (consumoPorAsig.get(c.assignment_id) ?? 0) + Number(c.consumo));
  }

  const hoy = new Date(`${hoyColombia()}T00:00:00`);

  return sims.map((s) => {
    const asigId = s.assignment_id as string;
    const pagos = pagosPorAsig.get(asigId);
    const valorOfrecido = Number(s.precio_cliente ?? 0);
    const valorPagado = pagos?.pagado ?? 0;
    const duracionMeses = s.duracion_meses ?? 12;
    const base = calcularBase(s.fecha_activacion, pagos?.primerPago ?? null, s.fecha_entrega);
    const vencimiento = base.fecha ? sumarMeses(base.fecha, duracionMeses) : null;
    const diasRestantes = vencimiento ? differenceInCalendarDays(new Date(`${vencimiento}T00:00:00`), hoy) : null;
    const consumo = consumoPorAsig.get(asigId) ?? 0;
    const consumoPct = s.plan_cantidad && s.plan_cantidad > 0 ? Math.round((consumo / Number(s.plan_cantidad)) * 1000) / 10 : null;

    return {
      id: s.id,
      assignmentId: asigId,
      icc: s.icc,
      numeroCorto: s.numero_corto_actual,
      cliente: s.cliente_actual ?? "",
      ciudad: s.ciudad,
      proveedor: s.proveedor,
      estado: s.estado_actual,
      planUnidad: s.plan_unidad,
      planCantidad: s.plan_cantidad,
      duracionMeses,
      valorOfrecido,
      valorPagado,
      saldo: Math.max(0, valorOfrecido - valorPagado),
      estadoPago: estadoDePago(valorOfrecido, valorPagado),
      fechaEntrega: s.fecha_entrega,
      fechaActivacion: s.fecha_activacion,
      activacionFuente: s.activacion_fuente,
      renovaciones: s.renovaciones ?? 0,
      fechaPago: pagos?.ultimoPago ?? null,
      comprobantes: pagos ? Array.from(pagos.comprobantes) : [],
      baseFecha: base.fecha,
      baseFuente: base.fuente,
      vencimiento,
      diasRestantes,
      consumo,
      consumoPct,
      alerta: null, // se calcula con motivoAlerta() según el umbral elegido
    };
  });
}

