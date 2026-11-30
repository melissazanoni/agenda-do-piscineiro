-- Vincula as cobranças aos serviços.
-- Uso (banco já existente): psql "$DATABASE_URL" -f database/migrations/001_vincular_cobranca_servico.sql
--
-- service_id          serviço a que a cobrança se refere (NULL = lançamento manual)
-- installment_number  nº da parcela (serviço recorrente), ex.: 2 de 6
-- installment_total   total de parcelas do serviço recorrente

ALTER TABLE public.charges
    ADD COLUMN IF NOT EXISTS service_id integer,
    ADD COLUMN IF NOT EXISTS installment_number smallint,
    ADD COLUMN IF NOT EXISTS installment_total smallint;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'charges_service_id_fkey') THEN
        ALTER TABLE public.charges
            ADD CONSTRAINT charges_service_id_fkey FOREIGN KEY (service_id)
            REFERENCES public.services(service_id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'charges_installment_check') THEN
        ALTER TABLE public.charges
            ADD CONSTRAINT charges_installment_check CHECK (
                (installment_number IS NULL AND installment_total IS NULL)
                OR (installment_number BETWEEN 1 AND installment_total)
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS charges_service_id_idx ON public.charges (service_id);
