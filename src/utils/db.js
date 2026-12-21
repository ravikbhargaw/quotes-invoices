import { createClient } from '@supabase/supabase-js';

const SETTINGS_VERSION = 6;

export const DEFAULT_SUPABASE_URL = 'https://jdgvnznerrbhukmypxvq.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_pQRwQ3uY21s8fcPvXs40wg_FmwZ3dbk';

export const SUPER_ADMIN_EMAIL = 'ravi.bhargaw@meaven.in';

export const TABLES = {
  quotes: 'ai_quotes',
  clients: 'ai_clients',
  settings: 'ai_settings',
  roles: 'ai_team_roles'
};

export const getNextSeqQuoteNumber = (quotesList) => {
  const prefix = 'MEA';
  const yearStr = String(new Date().getFullYear());
  const regex = new RegExp(`^${prefix}-${yearStr}-(\\d{4})$`);
  let maxSeq = 0;

  if (Array.isArray(quotesList)) {
    for (const q of quotesList) {
      const qNum = q?.quote_number || q?.estimate_no || '';
      const match = String(qNum).match(regex);
      if (match) {
        const seq = parseInt(match[1], 10);
        if (seq > maxSeq) maxSeq = seq;
      }
    }
  }
  return `${prefix}-${yearStr}-${String(maxSeq + 1).padStart(4, '0')}`;
};

// Always check Supabase for the latest quote number to prevent cross-device duplicates
export async function getNextQuoteNumberFromCloud(fallbackQuotes = []) {
  const supabase = getSupabase();
  const isOffline = localStorage.getItem('meaven_offline_mode') === 'true';
  if (supabase && !isOffline) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const { data, error } = await supabase.from(TABLES.quotes).select('quote_number');
        if (!error && Array.isArray(data)) {
          return getNextSeqQuoteNumber([...data, ...(fallbackQuotes || [])]);
        }
      }
    } catch (e) {
      console.warn('Could not fetch latest quote number from cloud, using local list', e);
    }
  }
  return getNextSeqQuoteNumber(fallbackQuotes);
}

const isUUID = (str) => {
  if (!str) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
};

// Whitelist DB columns so internal/UI properties never break Supabase inserts/updates
const sanitizeClientForDb = (client) => ({
  name: client.name || '',
  company: client.company || null,
  gstin: client.gstin || null,
  email: client.email || null,
  phone: client.phone || null,
  address: client.address || null
});

const sanitizeQuoteForDb = (quote, clientIdOverride = undefined) => {
  const rawClientId = clientIdOverride !== undefined ? clientIdOverride : quote.client_id;
  const rawDiscount = quote.quote_discount_pct !== undefined
    ? quote.quote_discount_pct
    : quote.quoteDiscountPct;
  return {
    quote_number: quote.quote_number || quote.estimate_no || 'MEA-' + new Date().getFullYear() + '-0001',
    client_id: isUUID(rawClientId) ? rawClientId : null,
    client_name: quote.client_name || '',
    gstin: quote.gstin || null,
    date: quote.date || new Date().toISOString().split('T')[0],
    validity: quote.validity || '15 Days',
    reference: quote.reference || null,
    status: quote.status || 'Draft',
    format: quote.format || 'proposal',
    items: Array.isArray(quote.items) ? quote.items : [],
    payment_schedule: Array.isArray(quote.payment_schedule)
      ? quote.payment_schedule
      : (Array.isArray(quote.paymentSchedule) ? quote.paymentSchedule : []),
    timeline_steps: Array.isArray(quote.timeline_steps)
      ? quote.timeline_steps
      : (Array.isArray(quote.timelineSteps) ? quote.timelineSteps : []),
    notes: Array.isArray(quote.notes) ? quote.notes : [],
    terms: Array.isArray(quote.terms) ? quote.terms : [],
    adjustment: parseFloat(quote.adjustment) || 0,
    quote_discount_pct: parseFloat(rawDiscount) || 0,
    subtotal: parseFloat(quote.subtotal) || 0,
    tax: parseFloat(quote.tax) || 0,
    total: parseFloat(quote.total) || 0,
    desc: quote.desc || null,
    gst_rate: quote.gst_rate !== undefined && quote.gst_rate !== null ? parseFloat(quote.gst_rate) : 18,
    gst_type: quote.gst_type || 'igst',
    show_discount_pct: Boolean(quote.show_discount_pct),
    client_phone: quote.client_phone || null,
    client_email: quote.client_email || null,
    client_address: quote.client_address || null,
    contact_person: quote.contact_person || null
  };
};

// Remove optional extended columns if Supabase table hasn't been migrated yet
const stripOptionalQuoteColumns = (payload) => {
  const {
    gst_rate,
    gst_type,
    show_discount_pct,
    client_phone,
    client_email,
    client_address,
    contact_person,
    ...core
  } = payload;
  return core;
};

// Normalize Indian/international phone numbers to last 10 digits for reliable duplicate matching
export const normalizePhoneDigits = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

// Ensure quote's client exists in Clients Registry (matches strictly by phone OR email first to avoid same-name collisions)
export async function ensureClientInRegistry(quote, existingClients = []) {
  const billedTo = (quote.client_name || '').trim();
  const attn = (quote.contact_person || '').trim();
  const phone = (quote.client_phone || '').trim();
  const email = (quote.client_email || '').trim().toLowerCase();
  const gstin = (quote.gstin || '').trim().toUpperCase();
  const address = (quote.client_address || '').trim();

  if (!billedTo || (!phone && !email)) return null;

  const phoneNorm = normalizePhoneDigits(phone);
  const allClients = Array.isArray(existingClients) ? existingClients : [];

  // Match strictly by normalized phone OR email (never confuse two different Rahuls!)
  const matched = allClients.find((c) => {
    const cPhone = normalizePhoneDigits(c.phone);
    const cEmail = (c.email || '').trim().toLowerCase();
    const phoneHit = phoneNorm && cPhone && cPhone.length >= 7 && cPhone === phoneNorm;
    const emailHit = email && cEmail && cEmail === email;
    return phoneHit || emailHit;
  });

  if (matched) {
    // Fill in any blank fields without overwriting existing client info
    const patch = {};
    if (!matched.phone && phone) patch.phone = phone;
    if (!matched.email && email) patch.email = email;
    if (!matched.gstin && gstin) patch.gstin = gstin;
    if (!matched.address && address) patch.address = address;
    if (!matched.company && attn) {
      patch.company = billedTo;
      if (!matched.name || matched.name.toLowerCase() === billedTo.toLowerCase()) {
        patch.name = attn;
      }
    }
    if (Object.keys(patch).length > 0) {
      const updated = await saveClient({ ...matched, ...patch });
      return updated || matched;
    }
    return matched;
  }

  // Create new client record in ai_clients
  const newClientPayload = attn
    ? { name: attn, company: billedTo, gstin, email, phone, address }
    : { name: billedTo, company: '', gstin, email, phone, address };

  const created = await saveClient(newClientPayload);
  return created;
}

// Default settings object
const DEFAULT_SETTINGS = {
  _version: SETTINGS_VERSION,
  geminiApiKey: '',
  openaiApiKey: '',
  anthropicApiKey: '',
  xaiApiKey: '',
  selectedModel: 'gemini-2.5-flash',
  supabaseUrl: DEFAULT_SUPABASE_URL,
  supabaseAnonKey: DEFAULT_SUPABASE_ANON_KEY,
  companyLogo: null, // Base64 image
  bankDetails: {
    name: 'MEAVEN DESIGNS PRIVATE LIMITED',
    accountNo: '50200097556307',
    ifsc: 'HDFC0001756',
    bankName: 'HDFC Bank, Marathahalli',
    gstin: '29AAMCM4939R2ZA',
    address: 'Kadubeesanahalli, Bengaluru 560103'
  },
  paymentSchedule: [
    { pct: 60, milestone: 'Advance — on order confirmation' },
    { pct: 30, milestone: 'Before dispatch from factory' },
    { pct: 10, milestone: 'On installation completion' }
  ],
  timelineSteps: [
    'Site Measurement & Design Freeze: Day 1 (Post-Advance)',
    'Material Processing & Quality Check: Day 2-7',
    'On-Site Installation & Precision Alignment: Day 8-10',
    'Final Inspection & Handover: Day 10'
  ],
  notes: [
    "1 year free onsite service from day of project closure",
    "Total estimate value is inclusive of GST"
  ],
  terms: [
    "Toughened glass is custom-made — no changes post order",
    "Transport charged as per actuals",
    "Scaffolding & electricity to be arranged by client",
    "Price may vary if confirmation is delayed",
    "Meaven is not liable for damage after delivery/installation"
  ],
  predefinedProducts: [
    {
      name: 'Meaven Minimalist Fixed Partition Series',
      specs: 'Saint Gobain · 12mm, Toughened, Clear, Hardware: Ivory Channel',
      desc: 'High-transparency fixed glass system designed for maximum light flow and structural rigidity.',
      rate: 320,
      unit: 'sqft'
    },
    {
      name: 'Meaven Precision Swing Door System',
      specs: '12mm Toughened, Ozone Hardware, Hydraulic Soft-Close',
      desc: 'Frameless swing system with integrated hydraulic control for seamless transition and "soft-close" safety.',
      rate: 23000,
      unit: 'Units'
    },
    {
      name: 'Shower Enclosures — Sliding',
      specs: 'Saint Gobain · 8MM, Toughened, Clear, Hardware: Gold, No Profile Channels',
      desc: 'Premium sliding glass shower partition.',
      rate: 750,
      unit: 'sqft'
    },
    {
      name: 'Pergola Glass',
      specs: 'Saint Gobain · SCN-145, Toughened + Laminated, Clear',
      desc: '6MM + 1.5MM Laminated + 6MM composite build for pergola application',
      rate: 690,
      unit: 'sqft'
    },
    {
      name: 'Glass Railing — 304 Gold',
      specs: '12MM · Toughened, Grade 304 · Gold Finish, Clear, Installation Included',
      desc: 'Heavy duty railing system with premium gold-plated hardware panels.',
      rate: 900,
      unit: 'sqft'
    },
    {
      name: 'Transportation & Logistics',
      specs: 'Lumpsum',
      desc: 'Includes delivery to site, unloading at ground floor, and internal shifting.',
      rate: 5000,
      unit: 'lumpsum'
    }
  ]
};

let cachedSettings = null;

export function getCachedSettingsSync() {
  if (cachedSettings) return cachedSettings;
  try {
    const saved = localStorage.getItem('meaven_settings');
    if (!saved) {
      cachedSettings = DEFAULT_SETTINGS;
    } else {
      let parsed = JSON.parse(saved);
      const storedVersion = parsed?._version || 0;
      if (storedVersion < SETTINGS_VERSION) {
        parsed = {
          ...DEFAULT_SETTINGS,
          ...parsed,
          _version: SETTINGS_VERSION,
          supabaseUrl: DEFAULT_SETTINGS.supabaseUrl,
          supabaseAnonKey: DEFAULT_SETTINGS.supabaseAnonKey
        };
        try {
          localStorage.setItem('meaven_settings', JSON.stringify(parsed));
        } catch (err) {}
      }
      // Also force-migrate away from the deleted legacy Supabase project URL
      if (parsed.supabaseUrl && parsed.supabaseUrl.includes('xleyhzqnuptxndzdqrae.supabase.co')) {
        parsed.supabaseUrl = DEFAULT_SETTINGS.supabaseUrl;
        parsed.supabaseAnonKey = DEFAULT_SETTINGS.supabaseAnonKey;
        try {
          localStorage.setItem('meaven_settings', JSON.stringify(parsed));
        } catch (err) {}
      }
      // Filter out any "attached images" references permanently
      if (parsed.notes) {
        parsed.notes = parsed.notes.filter(note => !note.toLowerCase().includes('attached') && !note.toLowerCase().includes('image'));
      }
      if (parsed.terms) {
        parsed.terms = parsed.terms.filter(term => !term.toLowerCase().includes('attached') && !term.toLowerCase().includes('image'));
      }
      cachedSettings = { ...DEFAULT_SETTINGS, ...parsed };
    }
  } catch (e) {
    cachedSettings = DEFAULT_SETTINGS;
  }
  return cachedSettings;
}

const mapDbSettingsToApp = (db) => {
  if (!db) return DEFAULT_SETTINGS;
  const settings = getCachedSettingsSync();
  return {
    _version: db._version || SETTINGS_VERSION,
    geminiApiKey: (db.gemini_api_key && db.gemini_api_key.trim()) ? db.gemini_api_key : (settings.geminiApiKey || ''),
    openaiApiKey: (db.openai_api_key && db.openai_api_key.trim()) ? db.openai_api_key : (settings.openaiApiKey || ''),
    anthropicApiKey: (db.anthropic_api_key && db.anthropic_api_key.trim()) ? db.anthropic_api_key : (settings.anthropicApiKey || ''),
    xaiApiKey: (db.xai_api_key && db.xai_api_key.trim()) ? db.xai_api_key : (settings.xaiApiKey || ''),
    selectedModel: db.selected_model || settings.selectedModel || 'gemini-2.5-flash',
    supabaseUrl: settings.supabaseUrl || '',
    supabaseAnonKey: settings.supabaseAnonKey || '',
    companyLogo: db.company_logo || null,
    bankDetails: db.bank_details || DEFAULT_SETTINGS.bankDetails,
    paymentSchedule: db.payment_schedule || DEFAULT_SETTINGS.paymentSchedule,
    timelineSteps: db.timeline_steps || DEFAULT_SETTINGS.timelineSteps,
    notes: db.notes || DEFAULT_SETTINGS.notes,
    terms: db.terms || DEFAULT_SETTINGS.terms,
    predefinedProducts: db.predefined_products || DEFAULT_SETTINGS.predefinedProducts,
    logoHeight: db.logo_height || 45
  };
};

const mapAppSettingsToDb = (app) => {
  return {
    id: '00000000-0000-0000-0000-000000000000',
    gemini_api_key: app.geminiApiKey || '',
    openai_api_key: app.openaiApiKey || '',
    anthropic_api_key: app.anthropicApiKey || '',
    xai_api_key: app.xaiApiKey || '',
    selected_model: app.selectedModel || 'gemini-2.5-flash',
    company_logo: app.companyLogo || null,
    bank_details: app.bankDetails || {},
    payment_schedule: app.paymentSchedule || [],
    timeline_steps: app.timelineSteps || [],
    notes: app.notes || [],
    terms: app.terms || [],
    predefined_products: app.predefinedProducts || [],
    logo_height: app.logoHeight || 45
  };
};

// Retrieve Settings
export async function getSettings() {
  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data, error } = await supabase
          .from(TABLES.settings)
          .select('*')
          .eq('id', '00000000-0000-0000-0000-000000000000')
          .maybeSingle();
        if (!error && data) {
          const appSettings = mapDbSettingsToApp(data);
          cachedSettings = appSettings;
          localStorage.setItem('meaven_settings', JSON.stringify(appSettings));
          return appSettings;
        }
      }
    } catch (e) {
      console.error('Failed to load settings from Supabase, using local fallback', e);
    }
  }

  // Local Storage fallback
  try {
    const saved = localStorage.getItem('meaven_settings');
    if (!saved) {
      localStorage.setItem('meaven_settings', JSON.stringify(DEFAULT_SETTINGS));
      cachedSettings = DEFAULT_SETTINGS;
      return DEFAULT_SETTINGS;
    }
    let parsed = JSON.parse(saved);
    const storedVersion = parsed?._version || 0;
    if (storedVersion < SETTINGS_VERSION) {
      parsed = { ...DEFAULT_SETTINGS, ...parsed, _version: SETTINGS_VERSION };
      parsed.notes = [...DEFAULT_SETTINGS.notes];
      parsed.terms = [...DEFAULT_SETTINGS.terms];
      parsed.supabaseUrl = DEFAULT_SETTINGS.supabaseUrl;
      parsed.supabaseAnonKey = DEFAULT_SETTINGS.supabaseAnonKey;
      localStorage.setItem('meaven_settings', JSON.stringify(parsed));
    }
    if (parsed.notes) {
      parsed.notes = parsed.notes.filter(note => !note.toLowerCase().includes('attached') && !note.toLowerCase().includes('image'));
    }
    if (parsed.terms) {
      parsed.terms = parsed.terms.filter(term => !term.toLowerCase().includes('attached') && !term.toLowerCase().includes('image'));
    }
    const appSettings = { ...DEFAULT_SETTINGS, ...parsed };
    cachedSettings = appSettings;
    return appSettings;
  } catch (e) {
    console.error('Failed to read settings from localStorage', e);
    cachedSettings = DEFAULT_SETTINGS;
    return DEFAULT_SETTINGS;
  }
}

// Save Settings
export async function saveSettings(settings) {
  cachedSettings = settings;
  try {
    localStorage.setItem('meaven_settings', JSON.stringify(settings));
  } catch (e) {
    console.error('Failed to save settings to localStorage', e);
  }

  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const dbPayload = mapAppSettingsToDb(settings);
        const { error } = await supabase
          .from(TABLES.settings)
          .upsert(dbPayload);
        if (error) throw error;
      }
    } catch (e) {
      console.error('Failed to save settings to Supabase', e);
    }
  }
  return true;
}

// Get Supabase client
let supabaseInstance = null;
let lastSupabaseConfig = { url: '', key: '' };

export function getSupabase() {
  const settings = getCachedSettingsSync();
  const url = settings.supabaseUrl?.trim();
  const key = settings.supabaseAnonKey?.trim();

  if (!url || !key) {
    supabaseInstance = null;
    return null;
  }

  // Reuse instance if config hasn't changed
  if (supabaseInstance && lastSupabaseConfig.url === url && lastSupabaseConfig.key === key) {
    return supabaseInstance;
  }

  try {
    supabaseInstance = createClient(url, key);
    lastSupabaseConfig = { url, key };
    return supabaseInstance;
  } catch (e) {
    console.error('Failed to initialize Supabase client', e);
    supabaseInstance = null;
    return null;
  }
}

// Test Supabase Connection
export async function testSupabaseConnection(url, key) {
  try {
    if (!url || !key) {
      return { success: false, message: 'Please provide both Supabase URL and Anon Key.' };
    }
    const client = createClient(url.trim(), key.trim());
    const { error } = await client.from(TABLES.quotes).select('id').limit(1);
    if (error) {
      const isFetchErr = error.message?.toLowerCase().includes('failed to fetch') || error.message?.toLowerCase().includes('fetch failed');
      if (isFetchErr) {
        return { 
          success: false, 
          message: `Unable to connect to Supabase at "${url}". Check your network connection or verify the URL (project may be paused or deleted).` 
        };
      }
      throw error;
    }
    return { success: true, message: 'Successfully connected to Supabase database!' };
  } catch (error) {
    console.error('Supabase connection test failed:', error);
    const msg = error.message?.toLowerCase().includes('failed to fetch') || error.message?.toLowerCase().includes('fetch failed')
      ? `Unable to reach Supabase server (${url}). Check your network connection or verify if the Supabase project is active.`
      : (error.message || 'Connection failed.');
    return { success: false, message: msg };
  }
}

// --- CLIENTS DATA STORE ---

// Local Storage fallback for clients
function getLocalClients() {
  try {
    const saved = localStorage.getItem('meaven_clients');
    const backup = localStorage.getItem('meaven_clients_backup');
    let clients = saved ? JSON.parse(saved) : [];
    const backupClients = backup ? JSON.parse(backup) : [];

    for (const bc of backupClients) {
      if (!clients.some(c => (c.id && c.id === bc.id) || (c.name && c.name?.toLowerCase() === bc.name?.toLowerCase()))) {
        clients.push(bc);
      }
    }
    return clients;
  } catch (e) {
    console.error(e);
    return [];
  }
}

function saveLocalClients(clients) {
  try {
    localStorage.setItem('meaven_clients', JSON.stringify(clients));
    const backup = JSON.parse(localStorage.getItem('meaven_clients_backup') || '[]');
    const merged = [...backup];
    for (const c of clients) {
      const idx = merged.findIndex(b => (b.id && b.id === c.id) || (b.name && b.name?.toLowerCase() === c.name?.toLowerCase()));
      if (idx !== -1) merged[idx] = c;
      else merged.push(c);
    }
    localStorage.setItem('meaven_clients_backup', JSON.stringify(merged));
  } catch (e) {
    console.error('Failed to save local clients', e);
  }
}

// Get Clients list
export async function getClients() {
  const localClients = getLocalClients();
  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from(TABLES.clients)
        .select('*')
        .order('name', { ascending: true });
      if (error) throw error;
      const dbClients = data || [];
      const merged = [...dbClients];
      for (const lc of localClients) {
        if (!merged.some(mc => mc.id === lc.id || mc.name?.toLowerCase() === lc.name?.toLowerCase())) {
          merged.push(lc);
        }
      }
      return merged;
    } catch (e) {
      console.error('Failed to fetch clients from Supabase, falling back to local', e);
      return localClients;
    }
  }
  return localClients;
}

// Save Client (Create or Update)
export async function saveClient(client) {
  const supabase = getSupabase();
  if (supabase && localStorage.getItem('meaven_offline_mode') !== 'true') {
    try {
      const cleanClient = sanitizeClientForDb(client);
      if (client.id && isUUID(client.id)) {
        const { data, error } = await supabase
          .from(TABLES.clients)
          .update(cleanClient)
          .eq('id', client.id)
          .select();
        if (error) throw error;
        return data[0];
      } else {
        const { data, error } = await supabase
          .from(TABLES.clients)
          .insert(cleanClient)
          .select();
        if (error) throw error;
        return data[0];
      }
    } catch (e) {
      console.error('Failed to save client to Supabase, falling back to local', e);
    }
  }

  // Local storage fallback
  const clients = getLocalClients();
  const fallbackClient = { ...client, _isLocalFallback: true };
  if (client.id) {
    const idx = clients.findIndex(c => c.id === client.id);
    if (idx !== -1) {
      clients[idx] = { ...fallbackClient, updated_at: new Date().toISOString() };
    } else {
      clients.push(fallbackClient);
    }
  } else {
    fallbackClient.id = 'client_' + Math.random().toString(36).substr(2, 9);
    fallbackClient.created_at = new Date().toISOString();
    fallbackClient.updated_at = new Date().toISOString();
    clients.push(fallbackClient);
  }
  saveLocalClients(clients);
  return fallbackClient;
}

// Delete Client (removes from Supabase AND both local caches to prevent zombie clients)
export async function deleteClient(id) {
  const supabase = getSupabase();
  if (supabase && localStorage.getItem('meaven_offline_mode') !== 'true') {
    try {
      const { error } = await supabase.from(TABLES.clients).delete().eq('id', id);
      if (error) throw error;
    } catch (e) {
      console.error('Failed to delete client from Supabase', e);
    }
  }
  try {
    const clients = getLocalClients().filter(c => c.id !== id);
    localStorage.setItem('meaven_clients', JSON.stringify(clients));
    const backup = JSON.parse(localStorage.getItem('meaven_clients_backup') || '[]');
    localStorage.setItem('meaven_clients_backup', JSON.stringify(backup.filter(c => c.id !== id)));
  } catch (e) {
    console.error('Failed to remove client from local storage', e);
  }
  return true;
}

// --- QUOTES DATA STORE ---

const normalizeArray = (val) => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') return val.split('\n').filter(Boolean);
  return [];
};

// Local Storage fallback for quotes
function getLocalQuotes() {
  try {
    const saved = localStorage.getItem('meaven_quotes');
    const backup = localStorage.getItem('meaven_quotes_backup');
    let quotes = saved ? JSON.parse(saved) : [];
    const backupQuotes = backup ? JSON.parse(backup) : [];

    for (const bq of backupQuotes) {
      if (!quotes.some(q => (q.id && q.id === bq.id) || (q.quote_number && q.quote_number === bq.quote_number))) {
        quotes.push(bq);
      }
    }

    return quotes.map(q => {
      const cleanTerms = normalizeArray(q.terms).filter(term => !term.toLowerCase().includes('attached') && !term.toLowerCase().includes('image'));
      const cleanNotes = normalizeArray(q.notes).filter(note => !note.toLowerCase().includes('attached') && !note.toLowerCase().includes('image'));
      return {
        ...q,
        terms: cleanTerms.length > 0 ? cleanTerms : [...DEFAULT_SETTINGS.terms],
        notes: cleanNotes.length > 0 ? cleanNotes : [...DEFAULT_SETTINGS.notes],
        items: normalizeArray(q.items),
        payment_schedule: normalizeArray(q.payment_schedule || q.paymentSchedule).length > 0 ? normalizeArray(q.payment_schedule || q.paymentSchedule) : [...DEFAULT_SETTINGS.paymentSchedule],
        timeline_steps: normalizeArray(q.timeline_steps || q.timelineSteps).length > 0 ? normalizeArray(q.timeline_steps || q.timelineSteps) : [...DEFAULT_SETTINGS.timelineSteps]
      };
    });
  } catch (e) {
    console.error(e);
    return [];
  }
}

function saveLocalQuotes(quotes) {
  try {
    localStorage.setItem('meaven_quotes', JSON.stringify(quotes));
    const backup = JSON.parse(localStorage.getItem('meaven_quotes_backup') || '[]');
    const merged = [...backup];
    for (const q of quotes) {
      const idx = merged.findIndex(b => (b.id && b.id === q.id) || (b.quote_number && b.quote_number === q.quote_number));
      if (idx !== -1) merged[idx] = q;
      else merged.push(q);
    }
    localStorage.setItem('meaven_quotes_backup', JSON.stringify(merged));
  } catch (e) {
    console.error('Failed to save local quotes', e);
  }
}

// Get Quotes list
export async function getQuotes() {
  const localQuotes = getLocalQuotes();
  const supabase = getSupabase();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from(TABLES.quotes)
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      const dbQuotes = data || [];
      const normalizedDb = dbQuotes.map(q => {
        const cleanTerms = normalizeArray(q.terms).filter(term => !term.toLowerCase().includes('attached') && !term.toLowerCase().includes('image'));
        const cleanNotes = normalizeArray(q.notes).filter(note => !note.toLowerCase().includes('attached') && !note.toLowerCase().includes('image'));
        return {
          ...q,
          terms: cleanTerms.length > 0 ? cleanTerms : [...DEFAULT_SETTINGS.terms],
          notes: cleanNotes.length > 0 ? cleanNotes : [...DEFAULT_SETTINGS.notes],
          items: normalizeArray(q.items),
          payment_schedule: normalizeArray(q.payment_schedule || q.paymentSchedule).length > 0 ? normalizeArray(q.payment_schedule || q.paymentSchedule) : [...DEFAULT_SETTINGS.paymentSchedule],
          timeline_steps: normalizeArray(q.timeline_steps || q.timelineSteps).length > 0 ? normalizeArray(q.timeline_steps || q.timelineSteps) : [...DEFAULT_SETTINGS.timelineSteps]
        };
      });

      const merged = [...normalizedDb];
      for (const lq of localQuotes) {
        if (!merged.some(mq => mq.id === lq.id || mq.quote_number === lq.quote_number)) {
          merged.push(lq);
        }
      }
      return merged;
    } catch (e) {
      console.error('Failed to fetch quotes from Supabase, falling back to local', e);
      return localQuotes;
    }
  }
  return localQuotes;
}

// Save Quote (Create or Update)
export async function saveQuote(quote) {
  const supabase = getSupabase();
  const isOffline = localStorage.getItem('meaven_offline_mode') === 'true';
  let syncErrorMsg = null;

  if (supabase && !isOffline) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error('Not signed in to Supabase. Please log in to sync quotes to the cloud.');
      }

      let cleanQuote = sanitizeQuoteForDb(quote);
      const isExisting = Boolean(quote.id && isUUID(quote.id));

      // For brand-new quotes, avoid duplicate quote_number collisions across devices
      if (!isExisting) {
        const { data: dupCheck } = await supabase
          .from(TABLES.quotes)
          .select('id')
          .eq('quote_number', cleanQuote.quote_number)
          .limit(1);
        if (dupCheck && dupCheck.length > 0) {
          cleanQuote.quote_number = await getNextQuoteNumberFromCloud([quote]);
        }
      }

      const executeWrite = async (payload) => {
        if (isExisting) {
          return supabase.from(TABLES.quotes).update(payload).eq('id', quote.id).select();
        }
        return supabase.from(TABLES.quotes).insert(payload).select();
      };

      let { data, error } = await executeWrite(cleanQuote);

      // Handle unique quote_number race condition automatically
      if (error && error.code === '23505' && !isExisting) {
        cleanQuote.quote_number = await getNextQuoteNumberFromCloud([cleanQuote]);
        ({ data, error } = await executeWrite(cleanQuote));
      }

      if (error) {
        // Fallback retry if newly added optional columns haven't been added to Supabase yet
        if (error.code === 'PGRST204' || error.message?.includes('column')) {
          console.warn('Supabase save schema mismatch, retrying without optional columns...', error);
          let retryRes = await executeWrite(stripOptionalQuoteColumns(cleanQuote));
          if (retryRes.error && (retryRes.error.code === 'PGRST204' || retryRes.error.message?.includes('column'))) {
            const { quote_discount_pct, desc, ...minimal } = stripOptionalQuoteColumns(cleanQuote);
            retryRes = await executeWrite(minimal);
          }
          if (retryRes.error) throw retryRes.error;
          if (!retryRes.data?.[0]) throw new Error('Cloud save returned no rows (check login/RLS policy).');
          return {
            ...retryRes.data[0],
            gst_rate: cleanQuote.gst_rate,
            gst_type: cleanQuote.gst_type,
            show_discount_pct: cleanQuote.show_discount_pct,
            client_phone: cleanQuote.client_phone,
            client_email: cleanQuote.client_email,
            client_address: cleanQuote.client_address,
            contact_person: cleanQuote.contact_person
          };
        }
        throw error;
      }
      if (!data?.[0]) {
        throw new Error('Cloud save returned no data. Check your login session and table permissions.');
      }
      // Keep local cache clean & updated with cloud UUID
      try {
        const local = getLocalQuotes().filter(q => q.id !== data[0].id && q.quote_number !== data[0].quote_number);
        saveLocalQuotes([{ ...data[0], _synced: true, _isLocalFallback: false }, ...local]);
      } catch {}
      return data[0];
    } catch (e) {
      syncErrorMsg = e.message || String(e);
      console.error('Failed to save quote to Supabase, falling back to local', e);
    }
  } else if (isOffline) {
    syncErrorMsg = 'App is currently in Offline Mode.';
  } else {
    syncErrorMsg = 'Supabase URL / Publishable Key is not configured.';
  }

  // Local storage fallback
  const quotes = getLocalQuotes();
  const fallbackQuote = { ...quote, _isLocalFallback: true, _synced: false };
  if (quote.id) {
    const idx = quotes.findIndex(q => q.id === quote.id);
    if (idx !== -1) {
      quotes[idx] = { ...fallbackQuote, updated_at: new Date().toISOString() };
    } else {
      quotes.push(fallbackQuote);
    }
  } else {
    fallbackQuote.id = 'quote_' + Math.random().toString(36).substr(2, 9);
    fallbackQuote.created_at = new Date().toISOString();
    fallbackQuote.updated_at = new Date().toISOString();
    quotes.push(fallbackQuote);
  }
  saveLocalQuotes(quotes);
  return { ...fallbackQuote, _syncError: syncErrorMsg };
}

// Delete Quote (removes from Supabase AND both local caches to prevent zombie quotes)
export async function deleteQuote(id) {
  const supabase = getSupabase();
  if (supabase && localStorage.getItem('meaven_offline_mode') !== 'true') {
    try {
      const { error } = await supabase.from(TABLES.quotes).delete().eq('id', id);
      if (error) throw error;
    } catch (e) {
      console.error('Failed to delete quote from Supabase', e);
      return false;
    }
  }
  try {
    const quotes = getLocalQuotes().filter(q => q.id !== id);
    localStorage.setItem('meaven_quotes', JSON.stringify(quotes));
    const backup = JSON.parse(localStorage.getItem('meaven_quotes_backup') || '[]');
    localStorage.setItem('meaven_quotes_backup', JSON.stringify(backup.filter(q => q.id !== id)));
  } catch (e) {
    console.error('Failed to remove quote from local storage', e);
  }
  return true;
}

// Sync Local Data to Cloud
export async function syncLocalDataToCloud() {
  const supabase = getSupabase();
  if (!supabase) return { success: false, message: 'Supabase is not connected' };
  if (localStorage.getItem('meaven_offline_mode') === 'true') {
    return { success: false, message: 'App is in Offline Mode' };
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    return { success: false, message: 'Please sign in to sync local data to the cloud.' };
  }

  let syncErrors = [];

  try {
    const localClients = getLocalClients();
    const localQuotes = getLocalQuotes();

    // Fetch existing cloud identifiers to avoid creating duplicates
    const [{ data: existingCloudClients }, { data: existingCloudQuotes }] = await Promise.all([
      supabase.from(TABLES.clients).select('id, name'),
      supabase.from(TABLES.quotes).select('id, quote_number')
    ]);
    const cloudClientById = new Set((existingCloudClients || []).map(c => c.id));
    const cloudClientByName = new Map((existingCloudClients || []).map(c => [(c.name || '').toLowerCase(), c.id]));
    const cloudQuoteById = new Set((existingCloudQuotes || []).map(q => q.id));
    const cloudQuoteByNum = new Map((existingCloudQuotes || []).map(q => [q.quote_number, q.id]));

    let clientMapping = {}; // local_id -> supabase_uuid
    let clientsChanged = false;
    let quotesChanged = false;

    // Sync Clients
    for (const c of localClients) {
      if (c._synced && isUUID(c.id)) continue;
      if (isUUID(c.id) && cloudClientById.has(c.id)) {
        c._synced = true;
        c._isLocalFallback = false;
        clientsChanged = true;
        continue;
      }
      const existingNameId = c.name ? cloudClientByName.get(c.name.toLowerCase()) : null;
      if (existingNameId) {
        clientMapping[c.id] = existingNameId;
        c.id = existingNameId;
        c._synced = true;
        c._isLocalFallback = false;
        clientsChanged = true;
        continue;
      }
      try {
        const cleanClient = sanitizeClientForDb(c);
        const { data, error } = await supabase.from(TABLES.clients).insert(cleanClient).select();
        if (error) throw error;
        if (data && data[0]) {
          clientMapping[c.id] = data[0].id;
          c.id = data[0].id;
          c._synced = true;
          c._isLocalFallback = false;
          clientsChanged = true;
        }
      } catch (err) {
        console.error('Failed to sync client during loop:', c, err);
        syncErrors.push(`Client "${c.name || c.id}": ${err.message || err}`);
      }
    }
    if (clientsChanged) saveLocalClients(localClients);

    // Sync Quotes
    for (const q of localQuotes) {
      if (q._synced && isUUID(q.id)) continue;
      if (isUUID(q.id) && cloudQuoteById.has(q.id)) {
        q._synced = true;
        q._isLocalFallback = false;
        quotesChanged = true;
        continue;
      }
      const existingQuoteId = q.quote_number ? cloudQuoteByNum.get(q.quote_number) : null;
      if (existingQuoteId) {
        q.id = existingQuoteId;
        q._synced = true;
        q._isLocalFallback = false;
        quotesChanged = true;
        continue;
      }
      try {
        const mappedClientId = (q.client_id && clientMapping[q.client_id])
          ? clientMapping[q.client_id]
          : (isUUID(q.client_id) ? q.client_id : null);
        const cleanQuote = sanitizeQuoteForDb(q, mappedClientId);

        let { data, error } = await supabase.from(TABLES.quotes).insert(cleanQuote).select();
        if (error && (error.code === 'PGRST204' || error.message?.includes('column'))) {
          console.warn('Sync insert schema mismatch, retrying without optional columns...');
          const stripped = stripOptionalQuoteColumns(cleanQuote);
          let retryRes = await supabase.from(TABLES.quotes).insert(stripped).select();
          if (retryRes.error && (retryRes.error.code === 'PGRST204' || retryRes.error.message?.includes('column'))) {
            const { quote_discount_pct, desc, ...minimal } = stripped;
            retryRes = await supabase.from(TABLES.quotes).insert(minimal).select();
          }
          data = retryRes.data;
          error = retryRes.error;
        }
        if (error) throw error;

        if (data && data[0]) {
          q.id = data[0].id;
        }
        q._synced = true;
        q._isLocalFallback = false;
        quotesChanged = true;
      } catch (err) {
        console.error('Failed to sync quote during loop:', q, err);
        syncErrors.push(`Quote "${q.quote_number || q.id}": ${err.message || err}`);
      }
    }
    if (quotesChanged) saveLocalQuotes(localQuotes);

    if (syncErrors.length > 0) {
      return {
        success: false,
        message: `Sync completed with errors:\n- ${syncErrors.join('\n- ')}`
      };
    }

    return { success: true, message: 'Synced local data successfully.' };
  } catch (e) {
    console.error('Sync failed:', e);
    return { success: false, message: e.message };
  }
}

// Export merged quotes & clients as a JSON backup object
export function exportLocalDataBackup(extraQuotes = [], extraClients = []) {
  const localQuotes = getLocalQuotes();
  const localClients = getLocalClients();
  const mergedQuotes = [...(extraQuotes || [])];
  for (const lq of localQuotes) {
    if (!mergedQuotes.some(mq => (lq.id && mq.id === lq.id) || (lq.quote_number && mq.quote_number === lq.quote_number))) {
      mergedQuotes.push(lq);
    }
  }
  const mergedClients = [...(extraClients || [])];
  for (const lc of localClients) {
    if (!mergedClients.some(mc => (lc.id && mc.id === lc.id) || (lc.name && mc.name?.toLowerCase() === lc.name?.toLowerCase()))) {
      mergedClients.push(lc);
    }
  }
  return {
    exported_at: new Date().toISOString(),
    quotes: mergedQuotes,
    clients: mergedClients
  };
}

// Import a JSON backup file safely into localStorage (marks unsynced items ready for cloud sync)
export function importLocalDataBackup(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid backup JSON file.');
  }
  const incomingQuotes = Array.isArray(payload.quotes) ? payload.quotes : [];
  const incomingClients = Array.isArray(payload.clients) ? payload.clients : [];

  const existingQuotes = getLocalQuotes();
  let addedQuotes = 0;
  for (const q of incomingQuotes) {
    if (!q || !q.client_name) continue;
    const exists = existingQuotes.some(eq => (q.id && eq.id === q.id) || (q.quote_number && eq.quote_number === q.quote_number));
    if (!exists) {
      existingQuotes.push({ ...q, _synced: false, _isLocalFallback: true });
      addedQuotes += 1;
    }
  }
  if (addedQuotes > 0 || existingQuotes.length > 0) saveLocalQuotes(existingQuotes);

  const existingClients = getLocalClients();
  let addedClients = 0;
  for (const c of incomingClients) {
    if (!c || !c.name) continue;
    const exists = existingClients.some(ec => (c.id && ec.id === c.id) || (ec.name && ec.name.toLowerCase() === c.name.toLowerCase()));
    if (!exists) {
      existingClients.push({ ...c, _synced: false, _isLocalFallback: true });
      addedClients += 1;
    }
  }
  if (addedClients > 0 || existingClients.length > 0) saveLocalClients(existingClients);

  return { addedQuotes, addedClients, totalQuotes: incomingQuotes.length, totalClients: incomingClients.length };
}

// --- TEAM ROLES & PERMISSIONS (Super Admin controlled, no service_role key needed!) ---

const getLocalRoles = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('meaven_team_roles') || '[]');
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch {}
  return [{
    email: SUPER_ADMIN_EMAIL,
    role: 'super_admin',
    is_active: true,
    can_delete: true,
    can_edit_settings: true,
    created_at: new Date().toISOString()
  }];
};

const saveLocalRoles = (roles) => {
  try {
    localStorage.setItem('meaven_team_roles', JSON.stringify(roles));
  } catch {}
};

export async function getTeamRoles() {
  const localRoles = getLocalRoles();
  const supabase = getSupabase();
  if (supabase && localStorage.getItem('meaven_offline_mode') !== 'true') {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const { data, error } = await supabase
          .from(TABLES.roles)
          .select('*')
          .order('created_at', { ascending: true });
        if (!error && Array.isArray(data) && data.length > 0) {
          saveLocalRoles(data);
          return data;
        }
      }
    } catch (e) {
      console.warn('Could not load ai_team_roles (table may not be created yet), using local fallback', e);
    }
  }
  return localRoles;
}

export async function saveTeamRole(roleObj) {
  const cleanEmail = (roleObj.email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('Email is required.');
  const isSuper = cleanEmail === SUPER_ADMIN_EMAIL;
  const payload = {
    email: cleanEmail,
    role: isSuper ? 'super_admin' : (roleObj.role || 'staff'),
    is_active: isSuper ? true : (roleObj.is_active !== false),
    can_delete: isSuper ? true : Boolean(roleObj.can_delete),
    can_edit_settings: isSuper ? true : Boolean(roleObj.can_edit_settings),
    daily_ai_limit: isSuper ? 0 : Math.max(0, parseInt(roleObj.daily_ai_limit, 10) || 0),
    updated_at: new Date().toISOString()
  };

  const roles = getLocalRoles();
  const idx = roles.findIndex(r => (r.email || '').toLowerCase() === cleanEmail);
  if (idx !== -1) roles[idx] = { ...roles[idx], ...payload };
  else roles.push({ ...payload, created_at: new Date().toISOString() });
  saveLocalRoles(roles);

  const supabase = getSupabase();
  if (supabase && localStorage.getItem('meaven_offline_mode') !== 'true') {
    try {
      const { error } = await supabase.from(TABLES.roles).upsert(payload, { onConflict: 'email' });
      if (error) throw error;
    } catch (e) {
      console.warn('Saved role locally; run the latest SQL migration to enforce in Supabase:', e);
      return { ...payload, _localOnly: true, _error: e.message };
    }
  }
  return payload;
}

export async function deleteTeamRole(email) {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail === SUPER_ADMIN_EMAIL) {
    throw new Error('Cannot remove Super Admin.');
  }
  const roles = getLocalRoles().filter(r => (r.email || '').toLowerCase() !== cleanEmail);
  saveLocalRoles(roles);

  const supabase = getSupabase();
  if (supabase && localStorage.getItem('meaven_offline_mode') !== 'true') {
    try {
      await supabase.from(TABLES.roles).delete().eq('email', cleanEmail);
    } catch (e) {
      console.warn('Could not delete role from Supabase:', e);
    }
  }
  return true;
}

// --- TEAM-SAFE AI PROXY (Supabase Edge Function: ai-proxy) ---
export async function checkAIProxyStatus() {
  const supabase = getSupabase();
  if (!supabase || localStorage.getItem('meaven_offline_mode') === 'true') {
    return { deployed: false, available: false };
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { deployed: false, available: false };
    const { data, error } = await supabase.functions.invoke('ai-proxy', {
      body: { action: 'status' }
    });
    if (error || !data?.ok) {
      return { deployed: false, available: false };
    }
    return { deployed: true, ...data };
  } catch {
    return { deployed: false, available: false };
  }
}

export async function callAIProxy(payload) {
  const supabase = getSupabase();
  if (!supabase || localStorage.getItem('meaven_offline_mode') === 'true') {
    return { notDeployed: true };
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    return { notDeployed: true };
  }
  try {
    const { data, error } = await supabase.functions.invoke('ai-proxy', { body: payload });
    if (error) {
      const msg = error.message || '';
      const status = error.context?.status;
      if (status === 404 || msg.toLowerCase().includes('not found') || msg.toLowerCase().includes('failed to send a request')) {
        return { notDeployed: true };
      }
      // Try reading JSON error body returned by the Edge Function
      if (error.context && typeof error.context.json === 'function') {
        const errBody = await error.context.json().catch(() => null);
        if (errBody?.error) throw new Error(errBody.error);
      }
      throw new Error(msg || 'Cloud AI proxy error.');
    }
    if (data?.error) throw new Error(data.error);
    return { ok: true, ...data };
  } catch (err) {
    const m = err?.message || '';
    if (m.toLowerCase().includes('failed to send a request')) {
      return { notDeployed: true };
    }
    throw err;
  }
}

// --- PUBLIC SHARE LINK & VIEW TRACKING (Supabase Edge Function: quote-view) ---
export async function createQuoteShareLink(quoteId) {
  const supabase = getSupabase();
  if (!supabase || localStorage.getItem('meaven_offline_mode') === 'true') {
    throw new Error('Please connect and sign in to Supabase to create a trackable share link.');
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    throw new Error('Please sign in first to create a trackable share link.');
  }
  const { data, error } = await supabase.functions.invoke('quote-view', {
    body: { action: 'create_link', quoteId }
  });
  if (error) {
    if (error.context && typeof error.context.json === 'function') {
      const errBody = await error.context.json().catch(() => null);
      if (errBody?.error) throw new Error(errBody.error);
    }
    throw new Error(error.message || 'Could not create share link (make sure quote-view Edge Function is deployed).');
  }
  if (!data?.ok || !data?.token) {
    throw new Error(data?.error || 'Could not generate share link.');
  }
  const baseUrl = window.location.origin.includes('localhost')
    ? window.location.origin
    : 'https://quotes.meaven.in';
  return {
    token: data.token,
    url: `${baseUrl}/?view=${data.token}`,
    view_count: data.view_count || 0,
    first_viewed_at: data.first_viewed_at || null,
    last_viewed_at: data.last_viewed_at || null
  };
}

// Emergency Restore All Data Backup from localStorage
export function restoreAllLocalDataBackup() {
  const localQuotes = getLocalQuotes();
  const localClients = getLocalClients();
  saveLocalQuotes(localQuotes);
  saveLocalClients(localClients);
  return { quotesCount: localQuotes.length, clientsCount: localClients.length };
}

// Force Logout & Clear All Auth Tokens
export async function forceLogout() {
  try {
    const supabase = getSupabase();
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
  } catch (e) {}

  try {
    localStorage.removeItem('meaven_offline_mode');
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith('sb-') || k.includes('auth-token') || k.includes('supabase.auth'))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch (e) {}
}
