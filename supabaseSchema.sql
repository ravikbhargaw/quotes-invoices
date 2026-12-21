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
    status TEXT NOT NULL DEFAULT 'Draft',
    format TEXT NOT NULL DEFAULT 'proposal',
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    payment_schedule JSONB NOT NULL DEFAULT '[]'::jsonb,
    timeline_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    terms JSONB NOT NULL DEFAULT '[]'::jsonb,
    adjustment NUMERIC DEFAULT 0,
    quote_discount_pct NUMERIC DEFAULT 0,
    gst_rate NUMERIC DEFAULT 18,
    gst_type TEXT DEFAULT 'igst',
    show_discount_pct BOOLEAN DEFAULT false,
    client_phone TEXT,
    client_email TEXT,
    client_address TEXT,
    subtotal NUMERIC NOT NULL DEFAULT 0,
    tax NUMERIC NOT NULL DEFAULT 0,
    total NUMERIC NOT NULL DEFAULT 0,
    "desc" TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Safe migrations for existing ai_quotes table
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS gst_rate NUMERIC DEFAULT 18;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS gst_type TEXT DEFAULT 'igst';
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS show_discount_pct BOOLEAN DEFAULT false;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS client_phone TEXT;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS client_email TEXT;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS client_address TEXT;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS contact_person TEXT;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS share_token TEXT;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS first_viewed_at TIMESTAMPTZ;
ALTER TABLE public.ai_quotes ADD COLUMN IF NOT EXISTS last_viewed_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS ai_quotes_share_token_unique_idx ON public.ai_quotes (share_token) WHERE share_token IS NOT NULL;

-- Prevent duplicate quote numbers across devices (only creates index if no duplicates currently exist)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ai_quotes_quote_number_unique_idx'
    ) AND NOT EXISTS (
        SELECT quote_number FROM public.ai_quotes GROUP BY quote_number HAVING count(*) > 1
    ) THEN
        CREATE UNIQUE INDEX ai_quotes_quote_number_unique_idx ON public.ai_quotes (quote_number);
    END IF;
END $$;

-- 3. Settings table (API keys & company defaults — Super Admin / authorized only)
CREATE TABLE IF NOT EXISTS public.ai_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gemini_api_key TEXT,
    openai_api_key TEXT,
    anthropic_api_key TEXT,
    xai_api_key TEXT,
    selected_model TEXT DEFAULT 'gemini-2.5-flash',
    company_logo TEXT,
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

INSERT INTO public.ai_settings (id, selected_model)
VALUES ('00000000-0000-0000-0000-000000000000', 'gemini-2.5-flash')
ON CONFLICT (id) DO NOTHING;

-- 4. Team Roles & Permissions table (managed from Settings → Team Directory inside the web app!)
CREATE TABLE IF NOT EXISTS public.ai_team_roles (
    email TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'staff', -- 'super_admin' | 'admin' | 'staff'
    is_active BOOLEAN NOT NULL DEFAULT true,
    can_delete BOOLEAN NOT NULL DEFAULT false,
    can_edit_settings BOOLEAN NOT NULL DEFAULT false,
    daily_ai_limit INTEGER NOT NULL DEFAULT 0, -- 0 = unlimited
    ai_calls_today INTEGER NOT NULL DEFAULT 0,
    ai_calls_date TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.ai_team_roles ADD COLUMN IF NOT EXISTS daily_ai_limit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.ai_team_roles ADD COLUMN IF NOT EXISTS ai_calls_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.ai_team_roles ADD COLUMN IF NOT EXISTS ai_calls_date TEXT;

INSERT INTO public.ai_team_roles (email, role, is_active, can_delete, can_edit_settings)
VALUES ('ravi.bhargaw@meaven.in', 'super_admin', true, true, true)
ON CONFLICT (email) DO UPDATE SET
    role = 'super_admin',
    is_active = true,
    can_delete = true,
    can_edit_settings = true;

-- Security helper functions (reads JWT email securely inside Postgres)
CREATE OR REPLACE FUNCTION public.is_ai_super_admin()
RETURNS BOOLEAN AS $$
  SELECT lower(coalesce(auth.jwt() ->> 'email', '')) = 'ravi.bhargaw@meaven.in';
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_ai_active_user()
RETURNS BOOLEAN AS $$
  SELECT public.is_ai_super_admin() OR EXISTS (
    SELECT 1 FROM public.ai_team_roles
    WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      AND is_active = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.can_ai_delete()
RETURNS BOOLEAN AS $$
  SELECT public.is_ai_super_admin() OR EXISTS (
    SELECT 1 FROM public.ai_team_roles
    WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      AND is_active = true
      AND can_delete = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.can_ai_edit_settings()
RETURNS BOOLEAN AS $$
  SELECT public.is_ai_super_admin() OR EXISTS (
    SELECT 1 FROM public.ai_team_roles
    WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      AND is_active = true
      AND can_edit_settings = true
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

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

DROP TRIGGER IF EXISTS update_ai_team_roles_updated_at ON public.ai_team_roles;
CREATE TRIGGER update_ai_team_roles_updated_at
    BEFORE UPDATE ON public.ai_team_roles
    FOR EACH ROW EXECUTE FUNCTION public.ai_qb_update_updated_at();

-- Strict Row Level Security policies
ALTER TABLE public.ai_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_team_roles ENABLE ROW LEVEL SECURITY;

-- Remove old permissive policies
DROP POLICY IF EXISTS "Authenticated access on ai_clients" ON public.ai_clients;
DROP POLICY IF EXISTS "Authenticated access on ai_quotes" ON public.ai_quotes;
DROP POLICY IF EXISTS "Authenticated access on ai_settings" ON public.ai_settings;

-- ai_clients: active team members can read/insert/update; only authorized users can delete
DROP POLICY IF EXISTS "ai_clients_select" ON public.ai_clients;
CREATE POLICY "ai_clients_select" ON public.ai_clients FOR SELECT TO authenticated USING (public.is_ai_active_user());
DROP POLICY IF EXISTS "ai_clients_insert" ON public.ai_clients;
CREATE POLICY "ai_clients_insert" ON public.ai_clients FOR INSERT TO authenticated WITH CHECK (public.is_ai_active_user());
DROP POLICY IF EXISTS "ai_clients_update" ON public.ai_clients;
CREATE POLICY "ai_clients_update" ON public.ai_clients FOR UPDATE TO authenticated USING (public.is_ai_active_user()) WITH CHECK (public.is_ai_active_user());
DROP POLICY IF EXISTS "ai_clients_delete" ON public.ai_clients;
CREATE POLICY "ai_clients_delete" ON public.ai_clients FOR DELETE TO authenticated USING (public.can_ai_delete());

-- ai_quotes: active team members can read/insert/update; only authorized users can delete
DROP POLICY IF EXISTS "ai_quotes_select" ON public.ai_quotes;
CREATE POLICY "ai_quotes_select" ON public.ai_quotes FOR SELECT TO authenticated USING (public.is_ai_active_user());
DROP POLICY IF EXISTS "ai_quotes_insert" ON public.ai_quotes;
CREATE POLICY "ai_quotes_insert" ON public.ai_quotes FOR INSERT TO authenticated WITH CHECK (public.is_ai_active_user());
DROP POLICY IF EXISTS "ai_quotes_update" ON public.ai_quotes;
CREATE POLICY "ai_quotes_update" ON public.ai_quotes FOR UPDATE TO authenticated USING (public.is_ai_active_user()) WITH CHECK (public.is_ai_active_user());
DROP POLICY IF EXISTS "ai_quotes_delete" ON public.ai_quotes;
CREATE POLICY "ai_quotes_delete" ON public.ai_quotes FOR DELETE TO authenticated USING (public.can_ai_delete());

-- ai_settings: ONLY Super Admin / users with can_edit_settings (protects API keys!)
DROP POLICY IF EXISTS "ai_settings_admin_only" ON public.ai_settings;
CREATE POLICY "ai_settings_admin_only" ON public.ai_settings FOR ALL TO authenticated
    USING (public.can_ai_edit_settings()) WITH CHECK (public.can_ai_edit_settings());

-- ai_team_roles: users can read their own row; only Super Admin can view/manage all rows
DROP POLICY IF EXISTS "ai_team_roles_select" ON public.ai_team_roles;
CREATE POLICY "ai_team_roles_select" ON public.ai_team_roles FOR SELECT TO authenticated
    USING (public.is_ai_super_admin() OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
DROP POLICY IF EXISTS "ai_team_roles_manage" ON public.ai_team_roles;
CREATE POLICY "ai_team_roles_manage" ON public.ai_team_roles FOR ALL TO authenticated
    USING (public.is_ai_super_admin()) WITH CHECK (public.is_ai_super_admin());
