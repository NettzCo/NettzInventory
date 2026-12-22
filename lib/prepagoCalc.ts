import { addMonths } from "date-fns";
import { fechaISODesdeDate } from "@/lib/ui";

/** De dónde sale la fecha desde la que se cuenta el plazo de cada SIM. */
export type BaseVigencia = "Activación" | "Pago" | "Entrega";
export type EstadoPagoSim = "Pagada" | "Parcial" | "Pendiente" | "Sobrepagada";
export type MotivoAlerta = "Plazo vencido" | "Por vencer" | "Plan consumido" | "Consumo alto";

export interface PrepagoSim {
  id: string;
  assignmentId: string;
  icc: string;
  numeroCorto: string | null;
  cliente: string;
  ciudad: string | null;
  proveedor: string;
  estado: string | null;
  planUnidad: string | null;
  planCantidad: number | null;
  duracionMeses: number;
  valorOfrecido: number;
  valorPagado: number;
  saldo: number; // lo que falta por pagar (nunca negativo)
  estadoPago: EstadoPagoSim;
  fechaEntrega: string | null;
  fechaActivacion: string | null;
  activacionFuente: "manual" | "operador" | null;
  renovaciones: number;
  fechaPago: string | null; // último pago aplicado a esta SIM
  comprobantes: string[];
  baseFecha: string | null;
  baseFuente: BaseVigencia | null;
  vencimiento: string | null;
  diasRestantes: number | null; // negativo = ya pasó
  consumo: number;
  consumoPct: number | null;
  alerta: MotivoAlerta | null;
}

/** Cascada: activación real > fecha del primer pago > fecha de entrega.
 *  Así, apenas se registra la activación real, el plazo se recalcula solo. */
export function calcularBase(
  fechaActivacion: string | null,
  fechaPago: string | null,
  fechaEntrega: string | null
): { fecha: string | null; fuente: BaseVigencia | null } {
  if (fechaActivacion) return { fecha: fechaActivacion, fuente: "Activación" };
  if (fechaPago) return { fecha: fechaPago, fuente: "Pago" };
  if (fechaEntrega) return { fecha: fechaEntrega, fuente: "Entrega" };
  return { fecha: null, fuente: null };
}

export function sumarMeses(fechaISO: string, meses: number): string {
  return fechaISODesdeDate(addMonths(new Date(`${fechaISO}T00:00:00`), meses));
}

export function estadoDePago(valorOfrecido: number, valorPagado: number): EstadoPagoSim {
  if (valorPagado <= 0) return "Pendiente";
  if (valorPagado < valorOfrecido) return "Parcial";
  if (valorPagado > valorOfrecido) return "Sobrepagada";
  return "Pagada";
}

/** Cuadre de un pago: cuánto llegó vs. cuánto se esperaba. */
export function cuadrarPago(esperado: number, recibido: number): { tipo: "Completo" | "Falta" | "Sobra"; diferencia: number } {
  const diff = Math.round((recibido - esperado) * 100) / 100;
  if (diff === 0) return { tipo: "Completo", diferencia: 0 };
  return diff < 0 ? { tipo: "Falta", diferencia: -diff } : { tipo: "Sobra", diferencia: diff };
}

/** Una SIM genera alerta si ya pasó el plazo, está por vencerse, o el
 *  consumo alcanzó (o casi) el plan — lo que ocurra primero. Las SIM
 *  desactivadas definitivamente no alertan. */
export function motivoAlerta(sim: PrepagoSim, umbralDias: number): MotivoAlerta | null {
  if (sim.estado === "Desactivada") return null;
  if (sim.planCantidad && sim.consumo >= sim.planCantidad) return "Plan consumido";
  if (sim.diasRestantes !== null && sim.diasRestantes < 0) return "Plazo vencido";
  if (sim.diasRestantes !== null && sim.diasRestantes <= umbralDias) return "Por vencer";
  if (sim.consumoPct !== null && sim.consumoPct >= 90) return "Consumo alto";
  return null;
}

export interface ResumenCliente {
  cliente: string;
  sims: number;
  activadas: number;
  pagadas: number;
  valorOfrecido: number;
  valorPagado: number;
  saldo: number;
  porVencer: number;
}

export function resumirPorCliente(sims: PrepagoSim[], umbralDias: number): ResumenCliente[] {
  const m = new Map<string, ResumenCliente>();
  for (const s of sims) {
    const r = m.get(s.cliente) ?? { cliente: s.cliente, sims: 0, activadas: 0, pagadas: 0, valorOfrecido: 0, valorPagado: 0, saldo: 0, porVencer: 0 };
    r.sims += 1;
    if (s.fechaActivacion) r.activadas += 1;
    if (s.estadoPago === "Pagada" || s.estadoPago === "Sobrepagada") r.pagadas += 1;
    r.valorOfrecido += s.valorOfrecido;
    r.valorPagado += s.valorPagado;
    r.saldo += s.saldo;
    if (motivoAlerta(s, umbralDias)) r.porVencer += 1;
    m.set(s.cliente, r);
  }
  return Array.from(m.values()).sort((a, b) => a.cliente.localeCompare(b.cliente, "es"));
}
