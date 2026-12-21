// Supabase Edge Function: quote-view
// Public read-only quote viewer with live open tracking (no login needed for clients).
// Also creates private unguessable share tokens for authenticated active team members.
// Deploy via Supabase Dashboard -> Edge Functions -> Deploy a new function -> Via Editor
// Function name: quote-view
// IMPORTANT: Turn OFF "Verify JWT" for this function so clients can open public share links!

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPER_ADMIN_EMAIL = 'ravi.bhargaw@meaven.in';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });

const generateToken = () => {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false }
    });

    let body: any = {};
    if (req.method === 'POST') {
      body = await req.json().catch(() => ({}));
    } else {
      const url = new URL(req.url);
      body = {
        action: 'view',
        token: url.searchParams.get('token') || '',
        preview: url.searchParams.get('preview') === '1'
      };
    }

    // 1. Authenticated action: create or fetch share_token for a quote
    if (body.action === 'create_link') {
      const authHeader = req.headers.get('Authorization') || '';
      if (!authHeader) return jsonResponse({ error: 'Please sign in to create a share link.' }, 401);

      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false }
      });
      const { data: { user }, error: userErr } = await userClient.auth.getUser();
      if (userErr || !user?.email) return jsonResponse({ error: 'Invalid or expired login session.' }, 401);

      const callerEmail = user.email.toLowerCase();
      if (callerEmail !== SUPER_ADMIN_EMAIL) {
        const { data: roleRow } = await adminClient
          .from('ai_team_roles')
          .select('is_active')
          .eq('email', callerEmail)
          .maybeSingle();
        if (!roleRow || roleRow.is_active === false) {
          return jsonResponse({ error: 'Account is not authorized.' }, 403);
        }
      }

      const quoteId = String(body.quoteId || '').trim();
      if (!quoteId) return jsonResponse({ error: 'quoteId is required.' }, 400);

      const { data: qRow, error: qErr } = await adminClient
        .from('ai_quotes')
        .select('id, share_token, view_count, first_viewed_at, last_viewed_at')
        .eq('id', quoteId)
        .maybeSingle();

      if (qErr || !qRow) {
        return jsonResponse({ error: 'Quote not found in cloud database.' }, 404);
      }

      let token = qRow.share_token;
      if (!token) {
        token = generateToken();
        const { error: updErr } = await adminClient
          .from('ai_quotes')
          .update({ share_token: token })
          .eq('id', quoteId);
        if (updErr) throw updErr;
      }

      return jsonResponse({
        ok: true,
        token,
        view_count: qRow.view_count || 0,
        first_viewed_at: qRow.first_viewed_at || null,
        last_viewed_at: qRow.last_viewed_at || null
      });
    }

    // 2. Public action: view quote by unguessable share_token & log view
    const token = String(body.token || '').trim();
    const isPreview = Boolean(body.preview);
    if (!token || token.length < 10) {
      return jsonResponse({ error: 'Invalid quote link.' }, 400);
    }

    const { data: quote, error: fetchErr } = await adminClient
      .from('ai_quotes')
      .select('id, quote_number, client_name, contact_person, client_phone, client_email, client_address, gstin, date, validity, reference, status, format, items, payment_schedule, timeline_steps, notes, terms, adjustment, quote_discount_pct, gst_rate, gst_type, show_discount_pct, subtotal, tax, total, desc, view_count, first_viewed_at, last_viewed_at')
      .eq('share_token', token)
      .maybeSingle();

    if (fetchErr || !quote) {
      return jsonResponse({ error: 'This quote link is invalid or no longer available.' }, 404);
    }

    // Increment view tracking unless owner is previewing with &preview=1
    if (!isPreview) {
      const nowIso = new Date().toISOString();
      const nextCount = (Number(quote.view_count) || 0) + 1;
      await adminClient
        .from('ai_quotes')
        .update({
          view_count: nextCount,
          first_viewed_at: quote.first_viewed_at || nowIso,
          last_viewed_at: nowIso
        })
        .eq('id', quote.id);
    }

    // Fetch ONLY safe public branding fields (never API keys!)
    const { data: brand } = await adminClient
      .from('ai_settings')
      .select('company_logo, bank_details, logo_height')
      .eq('id', '00000000-0000-0000-0000-000000000000')
      .maybeSingle();

    const { id: _hideId, ...safeQuote } = quote;

    return jsonResponse({
      ok: true,
      quote: safeQuote,
      branding: {
        companyLogo: brand?.company_logo || null,
        bankDetails: brand?.bank_details || null,
        logoHeight: brand?.logo_height || 40
      }
    });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || String(err) }, 500);
  }
});
