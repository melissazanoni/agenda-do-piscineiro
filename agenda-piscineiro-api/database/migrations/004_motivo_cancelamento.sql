-- Motivo (opcional) informado ao cancelar um serviço.
-- Uso (banco já existente): psql "$DATABASE_URL" -f database/migrations/004_motivo_cancelamento.sql

ALTER TABLE public.services ADD COLUMN IF NOT EXISTS cancellation_reason character varying(500);
