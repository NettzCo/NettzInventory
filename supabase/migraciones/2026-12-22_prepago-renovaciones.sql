-- Renovaciones: cuántas veces se ha renovado una SIM (cada renovación abre una
-- asignación nueva con su propio valor, pagos y consumo).
alter table sim_assignments add column if not exists renovaciones int not null default 0;

create or replace view sim_current_view
with (security_invoker = true) as
select
  s.id,
  s.organization_id,
  s.icc,
  s.proveedor,
  s.apn,
  s.observaciones,
  s.created_at,
  sn.numero_corto        as numero_corto_actual,
  sn.assigned_at         as numero_corto_desde,
  st.estado              as estado_actual,
  st.changed_at          as estado_desde,
  a.cliente_nombre       as cliente_actual,
  a.plan_unidad,
  a.plan_cantidad,
  a.tipo_plan,
  a.pago_momento,
  a.precio_cliente,
  a.comercial_id,
  cp.full_name           as comercial_nombre,
  a.broker_id,
  bp.full_name           as broker_nombre,
  a.fecha_entrega,
  a.assigned_at          as cliente_desde,
  a.duracion_meses,
  a.id                   as assignment_id,
  a.ciudad,
  a.fecha_activacion,
  a.activacion_fuente,
  a.renovaciones
from sim_cards s
left join lateral (
  select * from sim_short_numbers
  where sim_id = s.id and unassigned_at is null
  order by assigned_at desc limit 1
) sn on true
left join lateral (
  select * from sim_status_history
  where sim_id = s.id
  order by changed_at desc limit 1
) st on true
left join lateral (
  select * from sim_assignments
  where sim_id = s.id and ended_at is null
  order by assigned_at desc limit 1
) a on true
left join profiles cp on cp.id = a.comercial_id
left join profiles bp on bp.id = a.broker_id;

notify pgrst, 'reload schema';
