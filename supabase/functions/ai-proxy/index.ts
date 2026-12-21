// Supabase Edge Function: ai-proxy
// Keeps all AI API keys safely on the server while letting active team members use AI.
// Enforces ai_team_roles.is_active and optional daily_ai_limit per user.
// Deploy via Supabase Dashboard -> Edge Functions -> Deploy a new function -> Via Editor
// Function name: ai-proxy

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPER_ADMIN_EMAIL = 'ravi.bhargaw@meaven.in';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });

type SmartMode = 'auto' | 'complex' | 'fast';

const pickProviderAndModel = (
  keys: { gemini: string; openai: string; anthropic: string; xai: string },
  mode: SmartMode = 'auto',
  explicitModel?: string
) => {
  const cleanModel = (explicitModel || '').trim();
  if (cleanModel && !['auto', 'complex', 'fast'].includes(cleanModel)) {
    if (cleanModel.startsWith('gemini') && keys.gemini) return { provider: 'gemini', model: cleanModel, key: keys.gemini };
    if ((cleanModel.startsWith('gpt') || cleanModel.startsWith('o1') || cleanModel.startsWith('o3')) && keys.openai) {
      return { provider: 'openai', model: cleanModel, key: keys.openai };
    }
    if (cleanModel.startsWith('claude') && keys.anthropic) return { provider: 'anthropic', model: cleanModel, key: keys.anthropic };
    if (cleanModel.startsWith('grok') && keys.xai) return { provider: 'xai', model: cleanModel, key: keys.xai };
  }

  // Smart Mode mapping across whichever API key(s) are saved in ai_settings
  if (mode === 'complex') {
    if (keys.gemini) return { provider: 'gemini', model: 'gemini-2.5-pro', key: keys.gemini };
    if (keys.anthropic) return { provider: 'anthropic', model: 'claude-3-7-sonnet-20250219', key: keys.anthropic };
    if (keys.openai) return { provider: 'openai', model: 'gpt-4o', key: keys.openai };
    if (keys.xai) return { provider: 'xai', model: 'grok-3', key: keys.xai };
  } else if (mode === 'fast') {
    if (keys.openai) return { provider: 'openai', model: 'gpt-4o-mini', key: keys.openai };
    if (keys.gemini) return { provider: 'gemini', model: 'gemini-2.5-flash', key: keys.gemini };
    if (keys.anthropic) return { provider: 'anthropic', model: 'claude-3-5-haiku-20241022', key: keys.anthropic };
    if (keys.xai) return { provider: 'xai', model: 'grok-3-mini', key: keys.xai };
  } else {
    // 'auto' (recommended balance of quality, speed, cost & native PDF support)
    if (keys.gemini) return { provider: 'gemini', model: 'gemini-2.5-flash', key: keys.gemini };
    if (keys.openai) return { provider: 'openai', model: 'gpt-4o-mini', key: keys.openai };
    if (keys.anthropic) return { provider: 'anthropic', model: 'claude-3-7-sonnet-20250219', key: keys.anthropic };
    if (keys.xai) return { provider: 'xai', model: 'grok-3-mini', key: keys.xai };
  }

  return null;
};

const extractGeminiText = (data: any): string => {
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const reason = data?.promptFeedback?.blockReason || data?.error?.message || 'Empty response from Gemini.';
    throw new Error(`Gemini returned no output (${reason}).`);
  }
  const parts = candidate?.content?.parts || [];
  const textPart = parts.find((p: any) => typeof p.text === 'string' && !p.thought) || parts.find((p: any) => typeof p.text === 'string');
  if (!textPart?.text) throw new Error('Gemini response did not contain readable text.');
  return textPart.text;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authHeader = req.headers.get('Authorization') || '';

    if (!authHeader) {
      return jsonResponse({ error: 'Missing Authorization header. Please sign in.' }, 401);
    }

    // Verify caller identity using their own JWT
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false }
    });
    const { data: { user }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !user?.email) {
      return jsonResponse({ error: 'Invalid or expired login session.' }, 401);
    }

    const callerEmail = user.email.toLowerCase();
    const isSuperAdmin = callerEmail === SUPER_ADMIN_EMAIL;

    // Server-side admin client (reads keys & checks role without exposing anything to browser)
    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false }
    });

    // Check active status & daily limit
    let roleRow: any = null;
    if (!isSuperAdmin) {
      const { data: r } = await adminClient
        .from('ai_team_roles')
        .select('*')
        .eq('email', callerEmail)
        .maybeSingle();
      roleRow = r;
      if (!roleRow || roleRow.is_active === false) {
        return jsonResponse({ error: 'Your account is not authorized or has been paused by the Super Admin.' }, 403);
      }
    }

    const body = await req.json().catch(() => ({}));

    // Read API keys strictly on server
    const { data: settingsRow } = await adminClient
      .from('ai_settings')
      .select('gemini_api_key, openai_api_key, anthropic_api_key, xai_api_key, selected_model')
      .eq('id', '00000000-0000-0000-0000-000000000000')
      .maybeSingle();

    const keys = {
      gemini: (settingsRow?.gemini_api_key || '').trim(),
      openai: (settingsRow?.openai_api_key || '').trim(),
      anthropic: (settingsRow?.anthropic_api_key || '').trim(),
      xai: (settingsRow?.xai_api_key || '').trim()
    };

    const availableProviders = Object.entries(keys)
      .filter(([, v]) => Boolean(v))
      .map(([k]) => k);

    // Quick status check (never returns keys!)
    if (body.action === 'status') {
      return jsonResponse({
        ok: true,
        available: availableProviders.length > 0,
        providers: availableProviders,
        defaultModel: settingsRow?.selected_model || 'auto',
        dailyLimit: isSuperAdmin ? 0 : (roleRow?.daily_ai_limit || 0),
        callsToday: roleRow?.ai_calls_today || 0
      });
    }

    // Enforce optional daily AI call limit for non-super-admin users
    const today = new Date().toISOString().split('T')[0];
    if (!isSuperAdmin && roleRow) {
      const limit = Number(roleRow.daily_ai_limit) || 0;
      const callsToday = roleRow.ai_calls_date === today ? (Number(roleRow.ai_calls_today) || 0) : 0;
      if (limit > 0 && callsToday >= limit) {
        return jsonResponse({
          error: `Daily AI limit reached (${callsToday}/${limit} calls today). Contact the Super Admin to increase your limit.`
        }, 429);
      }
    }

    const mode: SmartMode = ['auto', 'complex', 'fast'].includes(body.mode) ? body.mode : 'auto';
    const picked = pickProviderAndModel(keys, mode, body.explicitModel);
    if (!picked) {
      return jsonResponse({
        error: 'No AI API key is saved in Super Admin Settings → AI Keys yet.'
      }, 400);
    }

    const systemPrompt = String(body.systemPrompt || 'You are a professional assistant.');
    const userPrompt = String(body.prompt || '');
    const expectJson = Boolean(body.expectJson);
    const file = body.file as { kind?: string; mimeType?: string; base64?: string; dataUrl?: string } | undefined;

    if (file?.kind === 'pdf' && picked.provider !== 'gemini' && picked.provider !== 'anthropic') {
      // Auto-upgrade to Gemini or Claude if available for PDF reading
      if (keys.gemini) {
        picked.provider = 'gemini';
        picked.model = mode === 'complex' ? 'gemini-2.5-pro' : 'gemini-2.5-flash';
        picked.key = keys.gemini;
      } else if (keys.anthropic) {
        picked.provider = 'anthropic';
        picked.model = 'claude-3-7-sonnet-20250219';
        picked.key = keys.anthropic;
      } else {
        return jsonResponse({
          error: 'PDF uploads require a Gemini or Anthropic Claude API key saved in Settings → AI Keys.'
        }, 400);
      }
    }

    let outputText = '';

    if (picked.provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${picked.model}:generateContent?key=${picked.key}`;
      const parts: any[] = [{ text: systemPrompt }, { text: userPrompt }];
      if (file && (file.kind === 'pdf' || file.kind === 'image') && file.base64) {
        parts.push({ inline_data: { mime_type: file.mimeType, data: file.base64 } });
      }
      const payload: any = { contents: [{ parts }] };
      if (expectJson) payload.generationConfig = { responseMimeType: 'application/json' };
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err?.error?.message || `Gemini HTTP ${resp.status}`);
      }
      const data = await resp.json();
      outputText = extractGeminiText(data);
    } else if (picked.provider === 'openai') {
      const isReasoning = picked.model.startsWith('o1') || picked.model.startsWith('o3');
      const userContent: any = file?.kind === 'image' && file.dataUrl
        ? [{ type: 'text', text: userPrompt }, { type: 'image_url', image_url: { url: file.dataUrl } }]
        : userPrompt;
      const payload: any = {
        model: picked.model,
        messages: [
          { role: isReasoning ? 'user' : 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      };
      if (expectJson && !isReasoning) payload.response_format = { type: 'json_object' };
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${picked.key}` },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err?.error?.message || `OpenAI HTTP ${resp.status}`);
      }
      const data = await resp.json();
      outputText = data.choices?.[0]?.message?.content || '';
    } else if (picked.provider === 'anthropic') {
      const userContent: any[] = [];
      if (file?.kind === 'pdf' && file.base64) {
        userContent.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.base64 } });
      } else if (file?.kind === 'image' && file.base64) {
        userContent.push({ type: 'image', source: { type: 'base64', media_type: file.mimeType, data: file.base64 } });
      }
      userContent.push({ type: 'text', text: userPrompt });
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': picked.key,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: picked.model,
          max_tokens: 4000,
          system: systemPrompt,
          messages: [{ role: 'user', content: userContent }]
        })
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err?.error?.message || `Anthropic HTTP ${resp.status}`);
      }
      const data = await resp.json();
      outputText = data.content?.[0]?.text || '';
    } else if (picked.provider === 'xai') {
      const payload: any = {
        model: picked.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      };
      if (expectJson) payload.response_format = { type: 'json_object' };
      const resp = await fetch('https://api.x.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${picked.key}` },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err?.error?.message || `xAI HTTP ${resp.status}`);
      }
      const data = await resp.json();
      outputText = data.choices?.[0]?.message?.content || '';
    }

    if (!outputText) throw new Error('AI model returned an empty response.');

    // Increment daily usage counter for non-super-admin users
    if (!isSuperAdmin && roleRow) {
      const nextCount = roleRow.ai_calls_date === today ? (Number(roleRow.ai_calls_today) || 0) + 1 : 1;
      await adminClient
        .from('ai_team_roles')
        .update({ ai_calls_today: nextCount, ai_calls_date: today })
        .eq('email', callerEmail);
    }

    return jsonResponse({
      text: outputText,
      provider: picked.provider,
      model: picked.model,
      mode
    });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || String(err) }, 500);
  }
});
