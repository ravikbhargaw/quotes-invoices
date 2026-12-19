-- Dedicated helper so we don't touch any existing functions in Meaven Intelligence
CREATE OR REPLACE FUNCTION public.ai_qb_update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Clients table
CREATE TABLE IF NOT EXISTS public.ai_clients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    company TEXT,
    gstin TEXT,
    email TEXT,
    phone TEXT,
    address TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Quotes table
CREATE TABLE IF NOT EXISTS public.ai_quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_number TEXT NOT NULL,
    client_id UUID REFERENCES public.ai_clients(id) ON DELETE SET NULL,
    client_name TEXT NOT NULL,
    gstin TEXT,
    date TEXT NOT NULL,
    validity TEXT NOT NULL,
    reference TEXT,
    status TEXT NOT NULL DEFAULT 'Draft', -- 'Draft', 'Sent', 'Approved', 'Declined', 'Finalised'
    format TEXT NOT NULL DEFAULT 'proposal', -- 'proposal', 'estimate'
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    payment_schedule JSONB NOT NULL DEFAULT '[]'::jsonb,
    timeline_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    terms JSONB NOT NULL DEFAULT '[]'::jsonb,
    adjustment NUMERIC DEFAULT 0,
    quote_discount_pct NUMERIC DEFAULT 0,
    subtotal NUMERIC NOT NULL DEFAULT 0,
    tax NUMERIC NOT NULL DEFAULT 0,
    total NUMERIC NOT NULL DEFAULT 0,
    "desc" TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 3. Settings table
CREATE TABLE IF NOT EXISTS public.ai_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gemini_api_key TEXT,
    openai_api_key TEXT,
    anthropic_api_key TEXT,
    xai_api_key TEXT,
    selected_model TEXT DEFAULT 'gemini-2.5-flash',
    company_logo TEXT, -- Base64 logo
    bank_details JSONB,
    payment_schedule JSONB,
    timeline_steps JSONB,
    notes JSONB,
    terms JSONB,
    predefined_products JSONB,
    logo_height INTEGER DEFAULT 45,
    service_role_key TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Insert initial default settings row if not present
INSERT INTO public.ai_settings (id, selected_model)
VALUES ('00000000-0000-0000-0000-000000000000', 'gemini-2.5-flash')
ON CONFLICT (id) DO NOTHING;

-- Updated-at triggers
DROP TRIGGER IF EXISTS update_ai_clients_updated_at ON public.ai_clients;
CREATE TRIGGER update_ai_clients_updated_at
    BEFORE UPDATE ON public.ai_clients
    FOR EACH ROW EXECUTE FUNCTION public.ai_qb_update_updated_at();

DROP TRIGGER IF EXISTS update_ai_quotes_updated_at ON public.ai_quotes;
CREATE TRIGGER update_ai_quotes_updated_at
    BEFORE UPDATE ON public.ai_quotes
    FOR EACH ROW EXECUTE FUNCTION public.ai_qb_update_updated_at();

DROP TRIGGER IF EXISTS update_ai_settings_updated_at ON public.ai_settings;
CREATE TRIGGER update_ai_settings_updated_at
    BEFORE UPDATE ON public.ai_settings
    FOR EACH ROW EXECUTE FUNCTION public.ai_qb_update_updated_at();

-- Protect tables so only logged-in users can read/write
ALTER TABLE public.ai_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated access on ai_clients" ON public.ai_clients;
CREATE POLICY "Authenticated access on ai_clients" ON public.ai_clients
    FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated access on ai_quotes" ON public.ai_quotes;
CREATE POLICY "Authenticated access on ai_quotes" ON public.ai_quotes
    FOR ALL TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated access on ai_settings" ON public.ai_settings;
CREATE POLICY "Authenticated access on ai_settings" ON public.ai_settings
    FOR ALL TO authenticated USING (true) WITH CHECK (true);
