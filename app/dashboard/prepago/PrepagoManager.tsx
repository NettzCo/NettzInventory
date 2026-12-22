"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrepagoSim, cuadrarPago, motivoAlerta, resumirPorCliente } from "@/lib/prepagoCalc";
import { formatFecha, formatMoneda, hoyColombia } from "@/lib/ui";
import { traducirError } from "@/lib/friendlyError";
import { subirComprobantePago, PagoListado } from "../pagos/actions";
import PagosManager from "../pagos/PagosManager";
import { registrarActivaciones, registrarConsumos, registrarPagoPrepago, quitarActivacion, renovarSims } from "./actions";

type Tab = "resumen" | "sims" | "pago" | "historial" | "renovar" | "activacion" | "vencimientos";
const TABS: { key: Tab; label: string }[] = [
  { key: "resumen", label: "Resumen por cliente" },
  { key: "sims", label: "SIMs" },
  { key: "pago", label: "Registrar pago" },
  { key: "historial", label: "Historial de pagos" },
  { key: "renovar", label: "Renovar" },
  { key: "activacion", label: "Activación y consumo" },
  { key: "vencimientos", label: "Vencimientos" },
];

const POR_PAGINA = 100;
const inputCls = "rounded-lg border px-3 py-2 text-sm bg-white";
const btnCls = "rounded-lg px-4 py-2 text-sm font-medium cursor-pointer disabled:opacity-50";
const btnPrimario = { background: "var(--ink-900)", color: "white" } as const;

export default function PrepagoManager({ sims, pagos, errorPagos }: { sims: PrepagoSim[]; pagos: PagoListado[]; errorPagos: string | null }) {
  const [tab, setTab] = useState<Tab>("resumen");
  const [cliente, setCliente] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [estadoPago, setEstadoPago] = useState("");
  const [umbral, setUmbral] = useState(30);

  const clientes = useMemo(() => Array.from(new Set(sims.map((s) => s.cliente))).sort((a, b) => a.localeCompare(b, "es")), [sims]);
  const ciudades = useMemo(() => Array.from(new Set(sims.map((s) => s.ciudad).filter((c): c is string => !!c))).sort((a, b) => a.localeCompare(b, "es")), [sims]);

  const filtradas = useMemo(
    () =>
      sims.filter((s) => {
        if (cliente && s.cliente !== cliente) return false;
        if (ciudad && s.ciudad !== ciudad) return false;
        if (desde && (!s.fechaEntrega || s.fechaEntrega < desde)) return false;
        if (hasta && (!s.fechaEntrega || s.fechaEntrega > hasta)) return false;
        if (estadoPago && s.estadoPago !== estadoPago) return false;
        return true;
      }),
    [sims, cliente, ciudad, desde, hasta, estadoPago]
  );

  const totales = useMemo(() => {
    const ofrecido = filtradas.reduce((a, s) => a + s.valorOfrecido, 0);
    const pagado = filtradas.reduce((a, s) => a + s.valorPagado, 0);
    return {
      sims: filtradas.length,
      activadas: filtradas.filter((s) => s.fechaActivacion).length,
      ofrecido,
      pagado,
      saldo: filtradas.reduce((a, s) => a + s.saldo, 0),
      alertas: filtradas.filter((s) => motivoAlerta(s, umbral)).length,
    };
  }, [filtradas, umbral]);

  const qs = new URLSearchParams();
  if (cliente) qs.set("cliente", cliente);
  if (ciudad) qs.set("ciudad", ciudad);
  if (desde) qs.set("desde", desde);
  if (hasta) qs.set("hasta", hasta);
  if (estadoPago) qs.set("estado_pago", estadoPago);
  qs.set("dias", String(umbral));

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <label className="text-xs flex flex-col gap-1">
          Cliente
          <select className={inputCls} value={cliente} onChange={(e) => setCliente(e.target.value)} style={{ borderColor: "var(--border)", maxWidth: 240 }}>
            <option value="">Todos</option>
            {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-xs flex flex-col gap-1">
          Ciudad
          <select className={inputCls} value={ciudad} onChange={(e) => setCiudad(e.target.value)} style={{ borderColor: "var(--border)" }}>
            <option value="">Todas</option>
            {ciudades.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-xs flex flex-col gap-1">
          Entregadas desde
          <input type="date" className={inputCls} value={desde} onChange={(e) => setDesde(e.target.value)} style={{ borderColor: "var(--border)" }} />
        </label>
        <label className="text-xs flex flex-col gap-1">
          hasta
          <input type="date" className={inputCls} value={hasta} onChange={(e) => setHasta(e.target.value)} style={{ borderColor: "var(--border)" }} />
        </label>
        <label className="text-xs flex flex-col gap-1">
          Pago
          <select className={inputCls} value={estadoPago} onChange={(e) => setEstadoPago(e.target.value)} style={{ borderColor: "var(--border)" }}>
            <option value="">Todos</option>
            <option value="Pendiente">Pendiente</option>
            <option value="Parcial">Parcial</option>
            <option value="Pagada">Pagada</option>
            <option value="Sobrepagada">Sobrepagada</option>
          </select>
        </label>
        <a href={`/dashboard/prepago/exportar?${qs.toString()}`} className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }}>
          {"\u2B07"} Descargar Excel
        </a>
        <Link href="/dashboard/nueva" className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }}>
          + Registrar entrega
        </Link>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-5">
        <Kpi label="SIM entregadas" valor={String(totales.sims)} />
        <Kpi label="Con activación registrada" valor={String(totales.activadas)} />
        <Kpi label="Valor ofrecido" valor={formatMoneda(totales.ofrecido)} />
        <Kpi label="Pagado" valor={formatMoneda(totales.pagado)} />
        <Kpi label="Por cobrar" valor={formatMoneda(totales.saldo)} destacado={totales.saldo > 0} />
        <Kpi label="Con alerta" valor={String(totales.alertas)} destacado={totales.alertas > 0} />
      </div>

      <div className="flex gap-1 border-b mb-5 overflow-x-auto" style={{ borderColor: "var(--border)" }}>
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className="px-4 py-2 text-sm cursor-pointer whitespace-nowrap"
            style={{
              borderBottom: tab === t.key ? "2px solid var(--ink-900)" : "2px solid transparent",
              fontWeight: tab === t.key ? 600 : 400,
              color: tab === t.key ? "var(--ink-900)" : "var(--text-secondary)",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "resumen" && <Resumen sims={filtradas} umbral={umbral} onElegirCliente={(c) => { setCliente(c); setTab("sims"); }} />}
      {tab === "sims" && <TablaSims sims={filtradas} umbral={umbral} />}
      {tab === "pago" && <RegistrarPago sims={sims} clienteInicial={cliente} />}
      {tab === "historial" && <PagosManager pagosIniciales={pagos} errorInicial={errorPagos} soloHistorial />}
      {tab === "renovar" && <Renovar sims={sims} clienteInicial={cliente} umbral={umbral} />}
      {tab === "activacion" && <ActivacionConsumo sims={sims} clienteInicial={cliente} />}
      {tab === "vencimientos" && <Vencimientos sims={filtradas} umbral={umbral} setUmbral={setUmbral} />}
    </div>
  );
}

function Kpi({ label, valor, destacado }: { label: string; valor: string; destacado?: boolean }) {
  return (
    <div className="rounded-xl border bg-white p-3" style={{ borderColor: "var(--border)" }}>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{label}</p>
      <p className="font-display text-lg font-semibold" style={{ color: destacado ? "var(--state-lista)" : undefined }}>{valor}</p>
    </div>
  );
}

function Vacio({ texto }: { texto: string }) {
  return <p className="text-sm py-8 text-center" style={{ color: "var(--text-muted)" }}>{texto}</p>;
}

function Etiqueta({ texto, tono }: { texto: string; tono: "ok" | "warn" | "bad" | "neutral" }) {
  const colores = { ok: "#1f7a45", warn: "#9a6a00", bad: "#b3261e", neutral: "var(--text-secondary)" };
  return <span className="text-xs font-medium" style={{ color: colores[tono] }}>{texto}</span>;
}

function tonoPago(e: PrepagoSim["estadoPago"]): "ok" | "warn" | "bad" | "neutral" {
  return e === "Pagada" ? "ok" : e === "Parcial" ? "warn" : e === "Sobrepagada" ? "neutral" : "bad";
}

function Paginador({ total, pagina, setPagina }: { total: number; pagina: number; setPagina: (n: number) => void }) {
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  if (paginas <= 1) return null;
  return (
    <div className="flex items-center gap-3 mt-3 text-sm">
      <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</button>
      <span>Página {pagina} de {paginas}</span>
      <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
    </div>
  );
}

/* ---------------------------- RESUMEN ---------------------------- */

function Resumen({ sims, umbral, onElegirCliente }: { sims: PrepagoSim[]; umbral: number; onElegirCliente: (c: string) => void }) {
  const filas = useMemo(() => resumirPorCliente(sims, umbral), [sims, umbral]);
  if (filas.length === 0) return <Vacio texto="Todavía no hay SIM prepago entregadas con estos filtros." />;
  return (
    <div className="overflow-x-auto rounded-xl border bg-white" style={{ borderColor: "var(--border)" }}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs" style={{ color: "var(--text-secondary)" }}>
            {["Cliente", "SIM", "Activadas", "Pagadas", "Valor ofrecido", "Pagado", "Por cobrar", "Con alerta"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.cliente} className="border-t cursor-pointer hover:bg-black/[0.02]" style={{ borderColor: "var(--border)" }} onClick={() => onElegirCliente(f.cliente)}>
              <td className="px-3 py-2 font-medium">{f.cliente}</td>
              <td className="px-3 py-2">{f.sims}</td>
              <td className="px-3 py-2">{f.activadas}</td>
              <td className="px-3 py-2">{f.pagadas}</td>
              <td className="px-3 py-2">{formatMoneda(f.valorOfrecido)}</td>
              <td className="px-3 py-2">{formatMoneda(f.valorPagado)}</td>
              <td className="px-3 py-2" style={{ color: f.saldo > 0 ? "#b3261e" : undefined }}>{formatMoneda(f.saldo)}</td>
              <td className="px-3 py-2">{f.porVencer}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------ SIMs ----------------------------- */

function TablaSims({ sims, umbral }: { sims: PrepagoSim[]; umbral: number }) {
  const [pagina, setPagina] = useState(1);
  const [busqueda, setBusqueda] = useState("");
  const lista = useMemo(() => {
    const q = busqueda.trim();
    return q ? sims.filter((s) => s.icc.includes(q) || (s.numeroCorto ?? "").includes(q)) : sims;
  }, [sims, busqueda]);
  const visibles = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const router = useRouter();
  const [, start] = useTransition();

  return (
    <div>
      <input className={`${inputCls} mb-3 w-72`} style={{ borderColor: "var(--border)" }} placeholder="Buscar por ICC o número corto" value={busqueda} onChange={(e) => { setBusqueda(e.target.value); setPagina(1); }} />
      {lista.length === 0 ? (
        <Vacio texto="No hay SIM con estos filtros." />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white" style={{ borderColor: "var(--border)" }}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs" style={{ color: "var(--text-secondary)" }}>
                {["ICC", "Corto", "Cliente", "Ciudad", "Entrega", "Activación", "Renov.", "Valor", "Pagado", "Pago", "Último pago", "Vence", "Consumo", "Alerta"].map((h) => <th key={h} className="px-3 py-2 whitespace-nowrap">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {visibles.map((s) => {
                const a = motivoAlerta(s, umbral);
                return (
                  <tr key={s.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="px-3 py-2 font-mono text-xs"><Link href={`/dashboard/sim/${s.id}`} className="hover:underline">{s.icc}</Link></td>
                    <td className="px-3 py-2">{s.numeroCorto ?? "—"}</td>
                    <td className="px-3 py-2">{s.cliente}</td>
                    <td className="px-3 py-2">{s.ciudad ?? "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatFecha(s.fechaEntrega)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {s.fechaActivacion ? (
                        <span>
                          {formatFecha(s.fechaActivacion)}{" "}
                          <button title="Quitar la fecha de activación" className="text-xs cursor-pointer" style={{ color: "var(--text-muted)" }}
                            onClick={() => { if (confirm("¿Quitar la fecha de activación de esta SIM?")) start(async () => { await quitarActivacion(s.id); router.refresh(); }); }}>×</button>
                        </span>
                      ) : "Sin registrar"}
                    </td>
                    <td className="px-3 py-2">{s.renovaciones || "—"}</td>
                    <td className="px-3 py-2">{formatMoneda(s.valorOfrecido)}</td>
                    <td className="px-3 py-2">{formatMoneda(s.valorPagado)}</td>
                    <td className="px-3 py-2"><Etiqueta texto={s.estadoPago} tono={tonoPago(s.estadoPago)} /></td>
                    <td className="px-3 py-2 whitespace-nowrap">{s.fechaPago ? `${formatFecha(s.fechaPago)} · ${s.comprobantes.join(", ")}` : "—"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {s.vencimiento ? <>{formatFecha(s.vencimiento)} <span className="text-xs" style={{ color: "var(--text-muted)" }}>(desde {s.baseFuente?.toLowerCase()})</span></> : "—"}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{s.consumo > 0 ? `${s.consumo} ${s.planUnidad ?? ""}${s.consumoPct !== null ? ` · ${s.consumoPct}%` : ""}` : "—"}</td>
                    <td className="px-3 py-2">{a ? <Etiqueta texto={a} tono={a === "Por vencer" || a === "Consumo alto" ? "warn" : "bad"} /> : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Paginador total={lista.length} pagina={pagina} setPagina={setPagina} />
    </div>
  );
}

/* --------------------------- REGISTRAR PAGO ---------------------------- */

function RegistrarPago({ sims, clienteInicial }: { sims: PrepagoSim[]; clienteInicial: string }) {
  const router = useRouter();
  const [cliente, setCliente] = useState(clienteInicial);
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [fecha, setFecha] = useState(hoyColombia());
  const [valor, setValor] = useState("");
  const [nota, setNota] = useState("");
  const [listaIcc, setListaIcc] = useState("");
  const [archivos, setArchivos] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ pagoId: string; numero: string; tipo: string; diferencia: number; sinCubrir: number } | null>(null);
  const [archivosMsg, setArchivosMsg] = useState<string | null>(null);
  const [pendiente, start] = useTransition();

  const clientesConSaldo = useMemo(
    () => Array.from(new Set(sims.filter((s) => s.saldo > 0).map((s) => s.cliente))).sort((a, b) => a.localeCompare(b, "es")),
    [sims]
  );
  const pendientes = useMemo(() => sims.filter((s) => s.cliente === cliente && s.saldo > 0), [sims, cliente]);
  const esperado = pendientes.filter((s) => elegidas.has(s.id)).reduce((a, s) => a + s.saldo, 0);
  const recibido = Number(valor.replace(/[^\d.]/g, "")) || 0;
  const cuadre = recibido > 0 ? cuadrarPago(esperado, recibido) : null;

  function marcarPorLista() {
    const iccs = new Set(listaIcc.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean));
    setElegidas(new Set(pendientes.filter((s) => iccs.has(s.icc)).map((s) => s.id)));
  }

  function guardar() {
    setError(null);
    start(async () => {
      const r = await registrarPagoPrepago({
        clienteNombre: cliente,
        fechaPago: fecha,
        valorRecibido: recibido,
        nota,
        simIds: pendientes.filter((s) => elegidas.has(s.id)).map((s) => s.id),
      });
      if ("error" in r && r.error) { setError(traducirError(r.error)); return; }
      if ("ok" in r && r.ok) {
        setResultado({ pagoId: r.pagoId, numero: r.numeroComprobante, tipo: r.cuadre.tipo, diferencia: r.cuadre.diferencia, sinCubrir: r.simsSinCubrir });
        // El soporte que ya venía adjunto se sube de una vez al comprobante recién creado.
        if (archivos.length > 0) {
          setArchivosMsg("Subiendo el soporte…");
          const fd = new FormData();
          archivos.forEach((f) => fd.append("files", f));
          const up = await subirComprobantePago(r.pagoId, fd);
          setArchivosMsg(up.error ? `El pago quedó registrado, pero el soporte no se pudo subir: ${traducirError(up.error)}` : `Se adjuntaron ${up.archivos?.length ?? 0} archivo(s) al comprobante.`);
        } else {
          setArchivosMsg(null);
        }
        setArchivos([]);
        setElegidas(new Set());
        setValor("");
        setNota("");
        router.refresh();
      }
    });
  }

  async function subir(e: React.ChangeEvent<HTMLInputElement>) {
    if (!resultado || !e.target.files?.length) return;
    const fd = new FormData();
    Array.from(e.target.files).forEach((f) => fd.append("files", f));
    setArchivosMsg("Subiendo…");
    const r = await subirComprobantePago(resultado.pagoId, fd);
    setArchivosMsg(r.error ? traducirError(r.error) : `Se adjuntaron ${r.archivos?.length ?? 0} archivo(s) al comprobante.`);
  }

  return (
    <div className="grid lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2">
        <label className="text-xs flex flex-col gap-1 mb-3 max-w-sm">
          Cliente que paga
          <select className={inputCls} style={{ borderColor: "var(--border)" }} value={cliente} onChange={(e) => { setCliente(e.target.value); setElegidas(new Set()); setResultado(null); }}>
            <option value="">Elige un cliente con saldo pendiente…</option>
            {clientesConSaldo.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>

        {cliente && (
          <>
            <div className="flex flex-wrap gap-2 mb-2">
              <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} onClick={() => setElegidas(new Set(pendientes.map((s) => s.id)))}>Elegir todas ({pendientes.length})</button>
              <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} onClick={() => setElegidas(new Set())}>Ninguna</button>
            </div>
            <div className="flex gap-2 mb-3">
              <textarea className={`${inputCls} flex-1 h-16 font-mono text-xs`} style={{ borderColor: "var(--border)" }} placeholder="O pega aquí la lista de ICC a la que aplica este pago" value={listaIcc} onChange={(e) => setListaIcc(e.target.value)} />
              <button className={`${btnCls} border bg-white self-start`} style={{ borderColor: "var(--border)" }} onClick={marcarPorLista}>Marcar</button>
            </div>
            <div className="rounded-xl border bg-white overflow-auto" style={{ borderColor: "var(--border)", maxHeight: 420 }}>
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-left text-xs" style={{ color: "var(--text-secondary)" }}>
                    <th className="px-3 py-2 w-8"></th><th className="px-3 py-2">ICC</th><th className="px-3 py-2">Ciudad</th><th className="px-3 py-2">Valor</th><th className="px-3 py-2">Pagado</th><th className="px-3 py-2">Falta</th>
                  </tr>
                </thead>
                <tbody>
                  {pendientes.map((s) => (
                    <tr key={s.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="px-3 py-1.5"><input type="checkbox" checked={elegidas.has(s.id)} onChange={(e) => { const n = new Set(elegidas); if (e.target.checked) n.add(s.id); else n.delete(s.id); setElegidas(n); }} /></td>
                      <td className="px-3 py-1.5 font-mono text-xs">{s.icc}</td>
                      <td className="px-3 py-1.5">{s.ciudad ?? "—"}</td>
                      <td className="px-3 py-1.5">{formatMoneda(s.valorOfrecido)}</td>
                      <td className="px-3 py-1.5">{formatMoneda(s.valorPagado)}</td>
                      <td className="px-3 py-1.5">{formatMoneda(s.saldo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="rounded-xl border bg-white p-4 h-fit" style={{ borderColor: "var(--border)" }}>
        <h3 className="font-display font-semibold mb-3">Pago recibido</h3>
        <label className="text-xs flex flex-col gap-1 mb-3">Fecha del pago
          <input type="date" className={inputCls} style={{ borderColor: "var(--border)" }} value={fecha} max={hoyColombia()} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="text-xs flex flex-col gap-1 mb-3">Valor recibido (COP)
          <input inputMode="numeric" className={inputCls} style={{ borderColor: "var(--border)" }} value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Lo que dice el comprobante" />
        </label>
        <label className="text-xs flex flex-col gap-1 mb-3">Nota (opcional)
          <input className={inputCls} style={{ borderColor: "var(--border)" }} value={nota} onChange={(e) => setNota(e.target.value)} />
        </label>
        <label className="text-xs flex flex-col gap-1 mb-3">Comprobante del pago (imagen o PDF)
          <input type="file" multiple accept="image/*,application/pdf" className="text-xs" onChange={(e) => setArchivos(Array.from(e.target.files ?? []))} />
          {archivos.length > 0 && <span style={{ color: "var(--text-secondary)" }}>{archivos.length} archivo(s): {archivos.map((f) => f.name).join(", ")}</span>}
        </label>

        <div className="rounded-lg p-3 mb-3 text-sm" style={{ background: "var(--bg)" }}>
          <div className="flex justify-between"><span>SIM elegidas</span><b>{elegidas.size}</b></div>
          <div className="flex justify-between"><span>Esperado</span><b>{formatMoneda(esperado)}</b></div>
          <div className="flex justify-between"><span>Recibido</span><b>{formatMoneda(recibido)}</b></div>
          {cuadre && (
            <p className="mt-2 font-medium" style={{ color: cuadre.tipo === "Completo" ? "#1f7a45" : cuadre.tipo === "Falta" ? "#b3261e" : "#9a6a00" }}>
              {cuadre.tipo === "Completo" ? "✓ Pago completo" : cuadre.tipo === "Falta" ? `Falta ${formatMoneda(cuadre.diferencia)}` : `Sobra ${formatMoneda(cuadre.diferencia)}`}
            </p>
          )}
          {cuadre?.tipo === "Falta" && <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>El dinero se aplica en orden; las últimas SIM quedarán con saldo pendiente.</p>}
        </div>

        {error && <p className="text-sm mb-2" style={{ color: "#b3261e" }}>{error}</p>}
        <button className={`${btnCls} w-full`} style={btnPrimario} disabled={pendiente || !cliente || elegidas.size === 0 || recibido <= 0} onClick={guardar}>
          {pendiente ? "Guardando…" : "Registrar pago"}
        </button>

        {resultado && (
          <div className="mt-4 text-sm rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
            <p className="font-medium">Comprobante {resultado.numero}</p>
            <p>{resultado.tipo === "Completo" ? "Pago completo." : resultado.tipo === "Falta" ? `Faltaron ${formatMoneda(resultado.diferencia)}.` : `Sobraron ${formatMoneda(resultado.diferencia)} (quedan como saldo a favor del cliente).`}</p>
            {resultado.sinCubrir > 0 && <p>{resultado.sinCubrir} SIM quedaron sin cubrir.</p>}
            <label className="block mt-2 text-xs">¿Falta algún soporte? Adjúntalo aquí (imagen o PDF)
              <input type="file" multiple accept="image/*,application/pdf" className="block mt-1" onChange={subir} />
            </label>
            {archivosMsg && <p className="mt-1 text-xs">{archivosMsg}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Cuando pegan ICC que no existen en la plataforma: se avisa y se ofrece
 *  registrarlos, preguntando si son SIM antiguas del cliente (renovación)
 *  o SIM nuevas (entrega). */
function IccNoRegistrados({ iccs, cliente }: { iccs: string[]; cliente?: string }) {
  if (iccs.length === 0) return null;
  const q = new URLSearchParams({ iccs: iccs.join(","), ...(cliente ? { cliente } : {}) });
  return (
    <div className="rounded-lg border p-3 mt-2 text-sm" style={{ borderColor: "#e0b4b0", background: "#fdf3f2" }}>
      <p className="font-medium" style={{ color: "#b3261e" }}>
        {iccs.length === 1 ? "Este ICC no está registrado en la plataforma" : `${iccs.length} ICC no están registrados en la plataforma`}
      </p>
      <p className="text-xs my-1 font-mono break-all" style={{ color: "var(--text-secondary)" }}>
        {iccs.slice(0, 6).join(", ")}{iccs.length > 6 ? ` y ${iccs.length - 6} más` : ""}
      </p>
      <p className="text-xs mb-2">¿Qué son? Primero hay que registrarlos:</p>
      <div className="flex flex-wrap gap-2">
        <Link href={`/dashboard/nueva?${q.toString()}&origen=antigua`} className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }}>
          Ya los tenía el cliente y los renueva
        </Link>
        <Link href={`/dashboard/nueva?${q.toString()}&origen=nueva`} className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }}>
          Son SIM nuevas (entrega)
        </Link>
      </div>
    </div>
  );
}

function iccsDeTexto(texto: string): string[] {
  return Array.from(new Set(texto.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)));
}

/* ------------------------------ RENOVAR ------------------------------ */

function Renovar({ sims, clienteInicial, umbral }: { sims: PrepagoSim[]; clienteInicial: string; umbral: number }) {
  const router = useRouter();
  const [cliente, setCliente] = useState(clienteInicial);
  const [texto, setTexto] = useState("");
  const [fechaInicio, setFechaInicio] = useState(hoyColombia());
  const [duracion, setDuracion] = useState("12");
  const [valorGeneral, setValorGeneral] = useState("");
  const [conPago, setConPago] = useState(false);
  const [fechaPago, setFechaPago] = useState(hoyColombia());
  const [valorRecibido, setValorRecibido] = useState("");
  const [nota, setNota] = useState("");
  const [archivos, setArchivos] = useState<File[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [pend, start] = useTransition();

  const clientes = useMemo(() => Array.from(new Set(sims.map((s) => s.cliente))).sort((a, b) => a.localeCompare(b, "es")), [sims]);
  const porIcc = useMemo(() => new Map(sims.map((s) => [s.icc, s])), [sims]);

  // Cada línea: "ICC" o "ICC;valor propio de esta SIM"
  const lineas = useMemo(
    () =>
      texto.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
        const [icc, v] = l.split(/[;,\t]+/);
        const valor = v !== undefined && v.trim() !== "" ? Number(v.replace(/[^\d.]/g, "")) : undefined;
        return { icc: (icc ?? "").trim(), valor };
      }),
    [texto]
  );
  const reconocidas = lineas.filter((l) => porIcc.has(l.icc));
  const desconocidas = lineas.filter((l) => !porIcc.has(l.icc));
  const general = valorGeneral ? Number(valorGeneral.replace(/[^\d.]/g, "")) : undefined;
  const esperado = reconocidas.reduce((a, l) => a + (l.valor ?? general ?? porIcc.get(l.icc)!.valorOfrecido), 0);
  const recibido = Number(valorRecibido.replace(/[^\d.]/g, "")) || 0;
  const cuadre = conPago && recibido > 0 ? cuadrarPago(esperado, recibido) : null;
  const clientesDeLista = new Set(reconocidas.map((l) => porIcc.get(l.icc)!.cliente));

  function traer(modo: "vencen" | "todas") {
    const base = sims.filter((s) => s.cliente === cliente && s.estado !== "Desactivada");
    const lista = modo === "todas" ? base : base.filter((s) => motivoAlerta(s, umbral));
    setTexto(lista.map((s) => s.icc).join("\n"));
  }

  function renovar() {
    setMsg(null);
    if (!confirm(`¿Renovar ${reconocidas.length} SIM por ${duracion} meses desde ${formatFecha(fechaInicio)}?`)) return;
    start(async () => {
      const r = await renovarSims({
        lineas: reconocidas,
        fechaInicio,
        duracionMeses: Number(duracion),
        valorGeneral: general,
        pago: conPago && recibido > 0 ? { fechaPago, valorRecibido: recibido, nota } : undefined,
      });
      if (!("renovadas" in r)) { setMsg(traducirError(r.error ?? "No se pudo renovar.")); return; }
      {
        const partes = [`Renovadas ${r.renovadas} SIM.`];
        const errs = r.errores ?? [];
        if (errs.length) partes.push(`Con problema: ${errs.join(" | ")}`);
        const pg = r.pago;
        if (pg && pg.cuadre) partes.push(`Pago ${pg.numeroComprobante}: ${pg.cuadre.tipo === "Completo" ? "completo" : pg.cuadre.tipo === "Falta" ? `faltaron ${formatMoneda(pg.cuadre.diferencia)}` : `sobraron ${formatMoneda(pg.cuadre.diferencia)}`}.`);
        if (r.errorPago) partes.push(`La renovación quedó, pero el pago no se registró: ${traducirError(r.errorPago)}`);
        if (pg && archivos.length > 0) {
          const fd = new FormData();
          archivos.forEach((f) => fd.append("files", f));
          const up = await subirComprobantePago(pg.pagoId, fd);
          partes.push(up.error ? `El soporte no se pudo subir: ${traducirError(up.error)}` : "Soporte adjuntado al comprobante.");
        }
        setArchivos([]);
        setMsg(partes.join(" "));
        setTexto("");
        setValorRecibido("");
        router.refresh();
      }
    });
  }

  return (
    <div className="grid lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2">
        <p className="text-xs mb-3" style={{ color: "var(--text-secondary)" }}>
          Renovar cierra el ciclo actual de la SIM y abre uno nuevo con el mismo cliente y plan: el año vuelve a contar desde la fecha de inicio, el valor y los pagos arrancan nuevos y el consumo vuelve a cero. Sirve para una SIM o para muchas.
        </p>
        <div className="flex flex-wrap gap-2 mb-2">
          <select className={`${inputCls} flex-1 min-w-48`} style={{ borderColor: "var(--border)" }} value={cliente} onChange={(e) => setCliente(e.target.value)}>
            <option value="">Cliente (para traer sus SIM)…</option>
            {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} disabled={!cliente} onClick={() => traer("vencen")}>Traer las que vencen ({umbral} días)</button>
          <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} disabled={!cliente} onClick={() => traer("todas")}>Traer todas</button>
        </div>
        <textarea
          className={`${inputCls} w-full h-40 font-mono text-xs`}
          style={{ borderColor: "var(--border)" }}
          placeholder={"Un ICC por línea. Si una SIM tiene un valor distinto: ICC;valor"}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
        />
        <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
          {reconocidas.length} reconocidas
          {clientesDeLista.size > 1 && <span> · de {clientesDeLista.size} clientes distintos</span>}
        </p>
        <IccNoRegistrados iccs={desconocidas.map((d) => d.icc)} cliente={cliente} />
      </div>

      <div className="rounded-xl border bg-white p-4 h-fit" style={{ borderColor: "var(--border)" }}>
        <h3 className="font-display font-semibold mb-3">Nueva vigencia</h3>
        <label className="text-xs flex flex-col gap-1 mb-3">Empieza el
          <input type="date" className={inputCls} style={{ borderColor: "var(--border)" }} value={fechaInicio} onChange={(e) => setFechaInicio(e.target.value)} />
        </label>
        <label className="text-xs flex flex-col gap-1 mb-3">Duración (meses)
          <input type="number" min={1} max={60} className={inputCls} style={{ borderColor: "var(--border)" }} value={duracion} onChange={(e) => setDuracion(e.target.value)} />
        </label>
        <label className="text-xs flex flex-col gap-1 mb-3">Valor por SIM (opcional)
          <input inputMode="numeric" className={inputCls} style={{ borderColor: "var(--border)" }} value={valorGeneral} onChange={(e) => setValorGeneral(e.target.value)} placeholder="Vacío = mantener el valor anterior" />
        </label>
        <label className="text-sm flex items-center gap-2 mb-3"><input type="checkbox" checked={conPago} onChange={(e) => setConPago(e.target.checked)} /> El cliente paga al renovar</label>
        {conPago && (
          <div className="rounded-lg p-3 mb-3 text-sm" style={{ background: "var(--bg)" }}>
            <label className="text-xs flex flex-col gap-1 mb-2">Fecha del pago
              <input type="date" className={inputCls} style={{ borderColor: "var(--border)" }} max={hoyColombia()} value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} />
            </label>
            <label className="text-xs flex flex-col gap-1 mb-2">Valor recibido (COP)
              <input inputMode="numeric" className={inputCls} style={{ borderColor: "var(--border)" }} value={valorRecibido} onChange={(e) => setValorRecibido(e.target.value)} />
            </label>
            <label className="text-xs flex flex-col gap-1 mb-2">Nota (opcional)
              <input className={inputCls} style={{ borderColor: "var(--border)" }} value={nota} onChange={(e) => setNota(e.target.value)} />
            </label>
            <label className="text-xs flex flex-col gap-1 mb-2">Comprobante del pago (imagen o PDF)
              <input type="file" multiple accept="image/*,application/pdf" className="text-xs" onChange={(e) => setArchivos(Array.from(e.target.files ?? []))} />
            </label>
            <div className="flex justify-between"><span>Esperado</span><b>{formatMoneda(esperado)}</b></div>
            <div className="flex justify-between"><span>Recibido</span><b>{formatMoneda(recibido)}</b></div>
            {cuadre && (
              <p className="mt-1 font-medium" style={{ color: cuadre.tipo === "Completo" ? "#1f7a45" : cuadre.tipo === "Falta" ? "#b3261e" : "#9a6a00" }}>
                {cuadre.tipo === "Completo" ? "✓ Pago completo" : cuadre.tipo === "Falta" ? `Falta ${formatMoneda(cuadre.diferencia)}` : `Sobra ${formatMoneda(cuadre.diferencia)}`}
              </p>
            )}
            {clientesDeLista.size > 1 && <p className="text-xs mt-1" style={{ color: "#b3261e" }}>Para registrar el pago aquí, las SIM deben ser de un solo cliente.</p>}
          </div>
        )}
        <button className={`${btnCls} w-full`} style={btnPrimario} disabled={pend || reconocidas.length === 0 || (conPago && clientesDeLista.size > 1)} onClick={renovar}>
          {pend ? "Renovando…" : `Renovar ${reconocidas.length} SIM`}
        </button>
        {msg && <p className="text-sm mt-3">{msg}</p>}
      </div>
    </div>
  );
}

/* ------------------------ ACTIVACIÓN Y CONSUMO ------------------------- */

function ActivacionConsumo({ sims, clienteInicial }: { sims: PrepagoSim[]; clienteInicial: string }) {
  const router = useRouter();
  const [cliente, setCliente] = useState(clienteInicial);
  const [iccs, setIccs] = useState("");
  const [fecha, setFecha] = useState(hoyColombia());
  const [marcarActiva, setMarcarActiva] = useState(true);
  const [msgA, setMsgA] = useState<string | null>(null);
  const [pendA, startA] = useTransition();

  const [periodo, setPeriodo] = useState(hoyColombia().slice(0, 7));
  const [consumoTxt, setConsumoTxt] = useState("");
  const [msgC, setMsgC] = useState<string | null>(null);
  const [pendC, startC] = useTransition();

  const clientes = useMemo(() => Array.from(new Set(sims.map((s) => s.cliente))).sort((a, b) => a.localeCompare(b, "es")), [sims]);
  const iccConocidos = useMemo(() => new Set(sims.map((s) => s.icc)), [sims]);
  const iccSinRegistrar = useMemo(() => iccsDeTexto(iccs).filter((i) => !iccConocidos.has(i)), [iccs, iccConocidos]);

  function cargarSinActivar() {
    setIccs(sims.filter((s) => s.cliente === cliente && !s.fechaActivacion).map((s) => s.icc).join("\n"));
  }

  function guardarActivaciones() {
    setMsgA(null);
    startA(async () => {
      const r = await registrarActivaciones({ iccs: iccs.split(/[\s,;]+/), fecha, marcarActiva });
      if ("error" in r && r.error) { setMsgA(traducirError(r.error)); return; }
      if ("ok" in r) {
        setMsgA(`Activación registrada en ${r.actualizadas} SIM${r.cambiadasAActiva ? ` (${r.cambiadasAActiva} pasaron a estado Activa)` : ""}.${(r.noEncontradas ?? []).length ? ` No están en Prepago: ${(r.noEncontradas ?? []).join(", ")}` : ""}`);
        setIccs("");
        router.refresh();
      }
    });
  }

  function guardarConsumos() {
    setMsgC(null);
    const filas = consumoTxt.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
      const [icc, c] = l.split(/[;,\t]+/);
      return { icc: (icc ?? "").trim(), consumo: Number((c ?? "").replace(",", ".").trim()) };
    });
    startC(async () => {
      const r = await registrarConsumos({ periodo, filas });
      if ("error" in r && r.error) { setMsgC(traducirError(r.error)); return; }
      if ("ok" in r) {
        setMsgC(`Consumo guardado en ${r.guardados} SIM.${(r.noEncontradas ?? []).length ? ` No están en Prepago: ${(r.noEncontradas ?? []).join(", ")}` : ""}`);
        setConsumoTxt("");
        router.refresh();
      }
    });
  }

  return (
    <div className="grid md:grid-cols-2 gap-6">
      <div className="rounded-xl border bg-white p-4" style={{ borderColor: "var(--border)" }}>
        <h3 className="font-display font-semibold mb-1">Registrar activación</h3>
        <p className="text-xs mb-3" style={{ color: "var(--text-secondary)" }}>
          Cuando sepas que el cliente activó una o varias SIM, pega los ICC y la fecha. El año se empieza a contar desde esa fecha, no desde el pago.
        </p>
        <div className="flex gap-2 mb-2">
          <select className={`${inputCls} flex-1`} style={{ borderColor: "var(--border)" }} value={cliente} onChange={(e) => setCliente(e.target.value)}>
            <option value="">Cliente (para traer sus SIM sin activación)…</option>
            {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className={`${btnCls} border bg-white`} style={{ borderColor: "var(--border)" }} disabled={!cliente} onClick={cargarSinActivar}>Traer sin activar</button>
        </div>
        <textarea className={`${inputCls} w-full h-32 font-mono text-xs mb-2`} style={{ borderColor: "var(--border)" }} placeholder="Un ICC por línea" value={iccs} onChange={(e) => setIccs(e.target.value)} />
        <IccNoRegistrados iccs={iccSinRegistrar} cliente={cliente} />
        <div className="mb-2" />
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <label className="text-xs flex items-center gap-2">Fecha de activación
            <input type="date" className={inputCls} style={{ borderColor: "var(--border)" }} max={hoyColombia()} value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </label>
          <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={marcarActiva} onChange={(e) => setMarcarActiva(e.target.checked)} /> También pasarlas a estado «Activa»</label>
        </div>
        <button className={btnCls} style={btnPrimario} disabled={pendA || iccsDeTexto(iccs).every((i) => !iccConocidos.has(i))} onClick={guardarActivaciones}>{pendA ? "Guardando…" : "Guardar activación"}</button>
        {msgA && <p className="text-sm mt-2">{msgA}</p>}
      </div>

      <div className="rounded-xl border bg-white p-4" style={{ borderColor: "var(--border)" }}>
        <h3 className="font-display font-semibold mb-1">Registrar consumo del mes</h3>
        <p className="text-xs mb-3" style={{ color: "var(--text-secondary)" }}>
          Opcional. Una línea por SIM: <code>ICC;consumo del mes</code>, en la misma unidad del plan (Megas o Gigas). Si pones el mismo mes otra vez, se reemplaza. Cuando el consumo acumulado llega al plan, la SIM genera alerta aunque no haya pasado el año.
        </p>
        <label className="text-xs flex items-center gap-2 mb-2">Mes
          <input type="month" className={inputCls} style={{ borderColor: "var(--border)" }} value={periodo} onChange={(e) => setPeriodo(e.target.value)} />
        </label>
        <textarea className={`${inputCls} w-full h-32 font-mono text-xs mb-3`} style={{ borderColor: "var(--border)" }} placeholder={"8957123456789012345;350\n8957123456789012346;1200"} value={consumoTxt} onChange={(e) => setConsumoTxt(e.target.value)} />
        <button className={btnCls} style={btnPrimario} disabled={pendC || !consumoTxt.trim()} onClick={guardarConsumos}>{pendC ? "Guardando…" : "Guardar consumo"}</button>
        {msgC && <p className="text-sm mt-2">{msgC}</p>}
      </div>
    </div>
  );
}

/* ---------------------------- VENCIMIENTOS ---------------------------- */

function Vencimientos({ sims, umbral, setUmbral }: { sims: PrepagoSim[]; umbral: number; setUmbral: (n: number) => void }) {
  const [pagina, setPagina] = useState(1);
  const alertas = useMemo(
    () =>
      sims
        .map((s) => ({ s, motivo: motivoAlerta(s, umbral) }))
        .filter((x): x is { s: PrepagoSim; motivo: NonNullable<ReturnType<typeof motivoAlerta>> } => !!x.motivo)
        .sort((a, b) => (a.s.diasRestantes ?? 9999) - (b.s.diasRestantes ?? 9999)),
    [sims, umbral]
  );
  const visibles = alertas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  return (
    <div>
      <div className="flex items-center gap-3 mb-3 text-sm">
        <span>Avisar cuando falten</span>
        <select className={inputCls} style={{ borderColor: "var(--border)" }} value={umbral} onChange={(e) => { setUmbral(Number(e.target.value)); setPagina(1); }}>
          {[7, 15, 30, 60, 90].map((d) => <option key={d} value={d}>{d} días</option>)}
        </select>
        <span style={{ color: "var(--text-secondary)" }}>o cuando el consumo llegue al plan.</span>
      </div>
      <p className="text-xs mb-3" style={{ color: "var(--text-secondary)" }}>
        «Estimada desde pago/entrega» significa que aún no registras la activación real: puede que el cliente la haya activado después, así que esto es un aviso preventivo — pregúntale al cliente antes de desactivar.
      </p>
      {alertas.length === 0 ? (
        <Vacio texto="Ninguna SIM está por vencer con estos filtros." />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-white" style={{ borderColor: "var(--border)" }}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs" style={{ color: "var(--text-secondary)" }}>
                {["ICC", "Cliente", "Ciudad", "Motivo", "Vence", "Días", "Fecha base", "Consumo", "Pago"].map((h) => <th key={h} className="px-3 py-2 whitespace-nowrap">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {visibles.map(({ s, motivo }) => (
                <tr key={s.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                  <td className="px-3 py-2 font-mono text-xs"><Link href={`/dashboard/sim/${s.id}`} className="hover:underline">{s.icc}</Link></td>
                  <td className="px-3 py-2">{s.cliente}</td>
                  <td className="px-3 py-2">{s.ciudad ?? "—"}</td>
                  <td className="px-3 py-2"><Etiqueta texto={motivo} tono={motivo === "Por vencer" || motivo === "Consumo alto" ? "warn" : "bad"} /></td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatFecha(s.vencimiento)}</td>
                  <td className="px-3 py-2">{s.diasRestantes ?? "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatFecha(s.baseFecha)} · {s.baseFuente === "Activación" ? "activación real" : `estimada desde ${s.baseFuente?.toLowerCase()}`}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{s.consumo > 0 ? `${s.consumo} ${s.planUnidad ?? ""}${s.consumoPct !== null ? ` · ${s.consumoPct}%` : ""}` : "—"}</td>
                  <td className="px-3 py-2"><Etiqueta texto={s.estadoPago} tono={tonoPago(s.estadoPago)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Paginador total={alertas.length} pagina={pagina} setPagina={setPagina} />
    </div>
  );
}
