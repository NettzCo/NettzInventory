import { NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/currentProfile";
import { createClient } from "@/lib/supabase/server";
import { tieneModulo } from "@/lib/modules";
import { cargarPrepago, motivoAlerta, resumirPorCliente } from "@/lib/prepago";
import { hoyColombia } from "@/lib/ui";

function f(iso: string | null) {
  return iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("es-CO") : "";
}

export async function GET(request: NextRequest) {
  const { profile } = await getCurrentProfile();
  if (!tieneModulo(profile, "prepago")) return new Response("No autorizado.", { status: 403 });

  const p = request.nextUrl.searchParams;
  const cliente = p.get("cliente");
  const ciudad = p.get("ciudad");
  const desde = p.get("desde");
  const hasta = p.get("hasta");
  const estadoPago = p.get("estado_pago");
  const dias = Number(p.get("dias")) || 30;

  const supabase = await createClient();
  let todas;
  try {
    todas = await cargarPrepago(supabase);
  } catch (e) {
    return new Response(`No se pudo generar el archivo: ${e instanceof Error ? e.message : "error"}`, { status: 500 });
  }
  const sims = todas.filter((s) => {
    if (cliente && s.cliente !== cliente) return false;
    if (ciudad && s.ciudad !== ciudad) return false;
    if (desde && (!s.fechaEntrega || s.fechaEntrega < desde)) return false;
    if (hasta && (!s.fechaEntrega || s.fechaEntrega > hasta)) return false;
    if (estadoPago && s.estadoPago !== estadoPago) return false;
    return true;
  });

  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const estiloEncabezado = (ws: import("exceljs").Worksheet) => {
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF101010" } };
    ws.views = [{ state: "frozen", ySplit: 1 }];
  };

  // 1) Resumen por cliente
  const r = wb.addWorksheet("Resumen por cliente");
  r.columns = [
    { header: "Cliente", key: "cliente", width: 32 },
    { header: "SIM entregadas", key: "sims", width: 16 },
    { header: "Con activación registrada", key: "activadas", width: 24 },
    { header: "SIM pagadas", key: "pagadas", width: 14 },
    { header: "Valor ofrecido", key: "ofrecido", width: 18 },
    { header: "Pagado", key: "pagado", width: 18 },
    { header: "Por cobrar", key: "saldo", width: 18 },
    { header: "Con alerta", key: "alertas", width: 12 },
  ];
  estiloEncabezado(r);
  for (const x of resumirPorCliente(sims, dias)) {
    r.addRow({ cliente: x.cliente, sims: x.sims, activadas: x.activadas, pagadas: x.pagadas, ofrecido: x.valorOfrecido, pagado: x.valorPagado, saldo: x.saldo, alertas: x.porVencer });
  }
  if (r.rowCount > 1) {
    const ultima = r.rowCount;
    const t = r.addRow({ cliente: "TOTAL" });
    for (const col of ["B", "C", "D", "E", "F", "G", "H"]) t.getCell(col).value = { formula: `SUM(${col}2:${col}${ultima})` };
    t.font = { bold: true };
  }
  for (const col of ["E", "F", "G"]) r.getColumn(col).numFmt = '"$"#,##0';

  // 2) Detalle por SIM
  const d = wb.addWorksheet("Detalle por SIM");
  d.columns = [
    { header: "ICC", key: "icc", width: 24 },
    { header: "Número corto", key: "corto", width: 14 },
    { header: "Cliente", key: "cliente", width: 30 },
    { header: "Ciudad", key: "ciudad", width: 16 },
    { header: "Proveedor", key: "proveedor", width: 14 },
    { header: "Estado", key: "estado", width: 18 },
    { header: "Plan", key: "plan", width: 14 },
    { header: "Fecha de entrega", key: "entrega", width: 16 },
    { header: "Fecha de activación", key: "activacion", width: 18 },
    { header: "Fuente activación", key: "fuente", width: 16 },
    { header: "Valor ofrecido", key: "ofrecido", width: 16 },
    { header: "Pagado", key: "pagado", width: 16 },
    { header: "Por cobrar", key: "saldo", width: 16 },
    { header: "Estado de pago", key: "estadoPago", width: 16 },
    { header: "Fecha último pago", key: "fechaPago", width: 18 },
    { header: "Comprobantes", key: "comprobantes", width: 24 },
    { header: "Vence", key: "vence", width: 14 },
    { header: "Días restantes", key: "dias", width: 14 },
    { header: "Fecha base del plazo", key: "base", width: 22 },
    { header: "Consumo acumulado", key: "consumo", width: 18 },
    { header: "% del plan", key: "pct", width: 12 },
    { header: "Alerta", key: "alerta", width: 16 },
    { header: "Renovaciones", key: "renov", width: 14 },
  ];
  estiloEncabezado(d);
  for (const s of sims) {
    d.addRow({
      icc: s.icc, corto: s.numeroCorto ?? "", cliente: s.cliente, ciudad: s.ciudad ?? "", proveedor: s.proveedor, estado: s.estado ?? "",
      plan: s.planCantidad ? `${s.planCantidad} ${s.planUnidad ?? ""}` : "",
      entrega: f(s.fechaEntrega), activacion: f(s.fechaActivacion), fuente: s.activacionFuente ?? "",
      ofrecido: s.valorOfrecido, pagado: s.valorPagado, saldo: s.saldo, estadoPago: s.estadoPago,
      fechaPago: f(s.fechaPago), comprobantes: s.comprobantes.join(", "),
      vence: f(s.vencimiento), dias: s.diasRestantes ?? "", base: s.baseFecha ? `${f(s.baseFecha)} (${s.baseFuente})` : "",
      consumo: s.consumo || "", pct: s.consumoPct ?? "", alerta: motivoAlerta(s, dias) ?? "", renov: s.renovaciones,
    });
  }
  for (const col of ["K", "L", "M"]) d.getColumn(col).numFmt = '"$"#,##0';
  d.autoFilter = { from: "A1", to: "W1" };

  // 3) Pagos (un renglón por SIM pagada, con su comprobante)
  const ids = new Set(sims.map((s) => s.assignmentId));
  const pagosWs = wb.addWorksheet("Pagos");
  pagosWs.columns = [
    { header: "Comprobante", key: "comp", width: 18 },
    { header: "Cliente", key: "cliente", width: 30 },
    { header: "Fecha de pago", key: "fecha", width: 16 },
    { header: "ICC", key: "icc", width: 24 },
    { header: "Valor aplicado a la SIM", key: "valor", width: 22 },
    { header: "Valor total recibido", key: "total", width: 20 },
    { header: "Nota", key: "nota", width: 40 },
  ];
  estiloEncabezado(pagosWs);
  const iccPorAsig = new Map(sims.map((s) => [s.assignmentId, s.icc]));
  let desdeFila = 0;
  while (true) {
    const { data } = await supabase
      .from("pagos_adelantados_sims")
      .select("assignment_id, valor, pagos_adelantados(numero_comprobante, cliente_nombre, fecha_pago, valor_total, nota)")
      .not("assignment_id", "is", null)
      .order("created_at")
      .order("id")
      .range(desdeFila, desdeFila + 999);
    if (!data || data.length === 0) break;
    for (const l of data) {
      if (!l.assignment_id || !ids.has(l.assignment_id)) continue;
      const pa = Array.isArray(l.pagos_adelantados) ? l.pagos_adelantados[0] : l.pagos_adelantados;
      if (!pa) continue;
      pagosWs.addRow({ comp: pa.numero_comprobante, cliente: pa.cliente_nombre, fecha: f(pa.fecha_pago), icc: iccPorAsig.get(l.assignment_id) ?? "", valor: Number(l.valor), total: Number(pa.valor_total), nota: pa.nota ?? "" });
    }
    if (data.length < 1000) break;
    desdeFila += 1000;
  }
  for (const col of ["E", "F"]) pagosWs.getColumn(col).numFmt = '"$"#,##0';

  const buffer = await wb.xlsx.writeBuffer();
  return new Response(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="prepago-nettz-${hoyColombia()}.xlsx"`,
    },
  });
}
