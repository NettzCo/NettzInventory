-- =========================================================
-- FLUJO PREPAGO
-- Entrega -> pago (con cuadre) -> activación -> consumo -> vencimiento.
-- Todo cuelga de la asignación vigente de cada SIM (sim_assignments), así
-- una renovación empieza un ciclo nuevo sin mezclar pagos ni consumos.
-- =========================================================

-- 1) Datos nuevos en la asignación
alter table sim_assignments add column if not exists ciudad text;
-- Fecha REAL en que el cliente activó la SIM. Mientras sea null, el
-- vencimiento se estima (pago o entrega). Más adelante la puede llenar un
-- operador (fuente = 'operador') sin tocar nada más.
alter table sim_assignments add column if not exists fecha_activacion date;
alter table sim_assignments add column if not exists activacion_fuente text
  check (activacion_fuente in ('manual', 'operador'));

-- 2) Cada línea de pago queda atada a la asignación (ciclo) que paga
alter table pagos_adelantados_sims add column if not exists assignment_id uuid references sim_assignments(id) on delete set null;
create index if not exists idx_pagos_sims_assignment on pagos_adelantados_sims (assignment_id);

-- 3) Consumo por mes (manual hoy; 'operador' cuando haya integración)
create table if not exists sim_consumos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  sim_id uuid not null references sim_cards(id) on delete cascade,
  assignment_id uuid references sim_assignments(id) on delete set null,
  periodo date not null,                 -- primer día del mes
  consumo numeric not null check (consumo >= 0), -- en la unidad del plan (Megas o Gigas)
  fuente text not null default 'manual' check (fuente in ('manual', 'operador')),
  created_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  unique (sim_id, periodo)
);
create index if not exists idx_sim_consumos_assignment on sim_consumos (assignment_id);
create index if not exists idx_sim_consumos_org on sim_consumos (organization_id);
alter table sim_consumos enable row level security;

drop policy if exists "consumos select" on sim_consumos;
create policy "consumos select" on sim_consumos for select
  using (organization_id = current_org_id() and (tiene_modulo('inventario') or tiene_modulo('prepago')));
drop policy if exists "consumos insert" on sim_consumos;
create policy "consumos insert" on sim_consumos for insert
  with check (organization_id = current_org_id() and tiene_modulo('prepago'));
drop policy if exists "consumos update" on sim_consumos;
create policy "consumos update" on sim_consumos for update
  using (organization_id = current_org_id() and tiene_modulo('prepago'))
  with check (organization_id = current_org_id() and tiene_modulo('prepago'));
drop policy if exists "consumos delete" on sim_consumos;
create policy "consumos delete" on sim_consumos for delete
  using (organization_id = current_org_id() and tiene_modulo('prepago'));

-- 4) Quien tiene el módulo "prepago" también puede leer/escribir lo que el
--    flujo necesita (inventario y pagos) sin tener que activarle esos módulos.
create or replace function tiene_modulo(modulo text) returns boolean
language sql security definer stable as $$
  select current_role_is_system()
    or modulo = any(current_modulos())
    or (modulo in ('inventario', 'pagos') and 'prepago' = any(current_modulos()));
$$;

-- 5) La vista suma ciudad, activación y el id de la asignación (al final,
--    para no romper nada de lo que ya la usa).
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
  a.activacion_fuente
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
