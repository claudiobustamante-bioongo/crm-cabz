-- 50: ciclo de corte de tarjetas. Los cargos después del día de corte van al siguiente estado de cuenta.
alter table cuentas add column if not exists dia_corte smallint check (dia_corte between 1 and 31);
alter table cuentas add column if not exists dias_para_pagar smallint not null default 20 check (dias_para_pagar between 0 and 60);
update cuentas set dia_corte = 27 where tipo = 'tarjeta_credito' and nombre ilike '%amex%' and dia_corte is null;
