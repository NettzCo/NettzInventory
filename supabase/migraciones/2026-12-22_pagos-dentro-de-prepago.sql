-- "Pagos adelantados" ya no es un módulo aparte: vive dentro de Prepago.
-- Quien tenía la marca "pagos" pasa a tener "prepago" (la marca vieja se conserva).
update profiles set modulos = array_append(modulos, 'prepago')
  where 'pagos' = any(modulos) and not ('prepago' = any(modulos));
update roles set default_modulos = array_append(default_modulos, 'prepago')
  where 'pagos' = any(default_modulos) and not ('prepago' = any(default_modulos));
