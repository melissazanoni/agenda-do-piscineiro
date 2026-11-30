-- Tipo de filtro da piscina (areia, zeólita, cartucho, bag, diatomita).
-- Uso (banco já existente): psql "$DATABASE_URL" -f database/migrations/003_tipo_filtro_piscina.sql

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'filter_type_enum') THEN
        CREATE TYPE public.filter_type_enum AS ENUM ('areia', 'zeolita', 'cartucho', 'bag', 'diatomita');
    END IF;
END $$;

ALTER TABLE public.pools
    ADD COLUMN IF NOT EXISTS filter_type public.filter_type_enum DEFAULT 'areia'::public.filter_type_enum NOT NULL;
