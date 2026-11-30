-- Agrupa os atendimentos de um serviço recorrente em uma série.
-- series_id = service_id do 1º atendimento da série (NULL = serviço avulso).
-- Permite, ao alterar um atendimento, ver e editar todas as parcelas da série.
-- Uso: psql "$DATABASE_URL" -f database/migrations/002_serie_servicos.sql

ALTER TABLE public.services ADD COLUMN IF NOT EXISTS series_id integer;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_series_id_fkey') THEN
        ALTER TABLE public.services
            ADD CONSTRAINT services_series_id_fkey FOREIGN KEY (series_id)
            REFERENCES public.services(service_id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS services_series_id_idx ON public.services (series_id);

-- Séries já existentes: atendimentos recorrentes com os mesmos dados e IDs consecutivos
-- foram criados no mesmo agendamento (todas as datas são inseridas de uma vez).
WITH ordered AS (
    SELECT service_id,
           service_id - ROW_NUMBER() OVER (
               PARTITION BY customer_id, pool_id, scheduled_time, recurrence_frequency, recurrence_months
               ORDER BY service_id
           ) AS batch,
           customer_id, pool_id, scheduled_time, recurrence_frequency, recurrence_months
    FROM public.services
    WHERE recurrence AND series_id IS NULL
),
grouped AS (
    SELECT service_id,
           MIN(service_id) OVER (
               PARTITION BY customer_id, pool_id, scheduled_time, recurrence_frequency, recurrence_months, batch
           ) AS first_id
    FROM ordered
)
UPDATE public.services s
SET series_id = g.first_id
FROM grouped g
WHERE s.service_id = g.service_id;
