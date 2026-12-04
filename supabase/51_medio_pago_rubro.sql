-- 51: con qué se paga cada subrubro (para la caja del mes). null = se deduce del historial (lo más usado en 6 meses).
alter table rubros add column if not exists medio_pago text check (medio_pago in ('cheques', 'tarjeta'));
