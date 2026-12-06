-- 52: datos leídos de cada factura extranjera (proveedor, fecha, total, moneda) para mostrarlos y sugerir el gasto a ligar.
alter table documentos add column if not exists proveedor text;
alter table documentos add column if not exists monto numeric(14,2);
alter table documentos add column if not exists moneda text;
alter table documentos add column if not exists concepto text;
alter table documentos add column if not exists fecha_factura date;

create or replace view v_facturas_ext with (security_invoker = true) as
select s.drive_id, s.nombre, s.carpeta, s.mes, s.link_drive, s.procesado_en, d.storage_path,
       d.id as documento_id, d.movimiento_id, d.notas,
       m.fecha as gasto_fecha, m.monto_mxn as gasto_monto, m.rubro as gasto_rubro, m.cuenta as gasto_cuenta, m.descripcion as gasto_descripcion,
       d.proveedor, d.monto, d.moneda, d.concepto, d.fecha_factura
from drive_sync s
left join documentos d on d.id = s.documento_id
left join v_movimientos m on m.id = d.movimiento_id
where s.tipo = 'extranjera';
grant select on v_facturas_ext to authenticated;
