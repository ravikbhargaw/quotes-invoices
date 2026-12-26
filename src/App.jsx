import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { 
  Sparkles, FileText, History, Users, Settings as SettingsIcon, 
  Plus, Printer, Save, Database, Trash2, Copy, Trash, ArrowRight,
  TrendingUp, Clock, CheckCircle, ChevronUp, ChevronDown, LogOut, WifiOff,
  Upload, X, Share2, Link2, MessageCircle, Mail, Eye, ExternalLink
} from 'lucide-react';
import { 
  getQuotes, saveQuote, deleteQuote, 
  getClients, saveClient, deleteClient, 
  getSettings, saveSettings, getSupabase,
  getCachedSettingsSync, syncLocalDataToCloud,
  restoreAllLocalDataBackup, forceLogout,
  getTeamRoles, getNextSeqQuoteNumber, SUPER_ADMIN_EMAIL,
  checkAIProxyStatus, callAIProxy, ensureClientInRegistry,
  createQuoteShareLink, normalizePhoneDigits
} from './utils/db';
import DocumentPreview from './components/DocumentPreview';
import PublicQuoteView from './components/PublicQuoteView';
import Clients from './components/Clients';
import Settings from './components/Settings';
import Dashboard from './components/Dashboard';
import Login from './components/Login';

const GEMINI_SYSTEM_PROMPT = `You are a structured quote parser for meaven.in, a premium commercial glass and aluminium solutions company based in Bangalore.

Read the raw input text and output ONLY a valid JSON object with this exact schema. No explanation, no markdown, no preamble.

{
  "client_name": "",
  "contact_person": "",
  "client_phone": "",
  "client_email": "",
  "client_address": "",
  "gstin": "",
  "quote_number": "",
  "date": "today's date in DD MMM YYYY",
  "validity": "15 Days",
  "reference": "",
  "format": "estimate",
  "adjustment": 0,
  "quote_discount_pct": 0,
  "items": [
    {
      "name": "",
      "specs": [],
      "desc": "",
      "client_spec": "",
      "our_offer": "",
      "hardware": "",
      "qty": 0,
      "unit": "sqft",
      "rate": 0,
      "discount": 0,
      "sizes": []
    }
  ],
  "payment_schedule": [
    { "pct": 50, "milestone": "Advance on order confirmation" },
    { "pct": 45, "milestone": "Before material is dispatched from factory" },
    { "pct": 5,  "milestone": "On day of work completion" }
  ],
  "notes": [],
  "terms": []
}

Rules:
- If the quote is for an individual at a company (e.g., "Rahul from ABC Interiors Pvt Ltd"), put the company name in client_name ("ABC Interiors Pvt Ltd") and the person's name in contact_person ("Rahul"). Otherwise leave contact_person empty.
- Extract any phone number, email address, or billing address into client_phone, client_email, and client_address.
- If the user specifies a comparison (what client asked vs what you are offering), populate client_spec and our_offer per item. Otherwise leave them empty.
- Default payment_schedule to the 50/45/5 split unless the user specifies otherwise.
- If no GST is mentioned, do not add it — leave it for the UI to calculate.
- Extract sizes as formatted strings like "1200 × 2400 mm".
- Specs should be short tags like "Saint Gobain · 10MM", "Toughened", "Clear Glass".
- If the user mentions a discount on an item, set that item's discount field. If it's an overall discount, set quote_discount_pct.
- date should always be today's real date.
- If the input mentions "glass partition", "frameless", "shower", "railing", or "pergola", 
  automatically populate relevant specs tags even if the user didn't specify them explicitly. 
  Example: "frameless glass partition" → specs: ["Frameless", "Toughened", "Clear Glass"].`;

export default function App() {
  const urlParams = new URLSearchParams(window.location.search);
  const publicViewToken = urlParams.get('view');
  const publicIsPreview = urlParams.get('preview') === '1';
  if (publicViewToken) {
    return <PublicQuoteView token={publicViewToken} isPreview={publicIsPreview} />;
  }
  return <QuoteBuilderApp />;
}

function QuoteBuilderApp() {
  const [activeTab, setActiveTab] = useState('form'); // 'ai', 'form', 'history', 'clients'
  const [showShareMenu, setShowShareMenu] = useState(false);
  const [shareState, setShareState] = useState({ loading: false, url: '', token: '', error: '', copied: '' });
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState('defaults');
  const openSettings = (tab = 'defaults') => {
    setSettingsModalTab(tab);
    setShowSettingsModal(true);
  };
  const [isDirty, setIsDirty] = useState(false);
  const [quotes, setQuotes] = useState([]);
  const [pushedEstimateNos, setPushedEstimateNos] = useState(new Set());
  const [clients, setClients] = useState([]);
  const [settings, setSettings] = useState(getCachedSettingsSync());
  const [dbConnected, setDbConnected] = useState(false);
  const [isOfflineMode, setIsOfflineMode] = useState(() => localStorage.getItem('meaven_offline_mode') === 'true');
  const [session, setSession] = useState(null);
  const [loadingSession, setLoadingSession] = useState(true);

  // Password reset state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [resetError, setResetError] = useState('');

  useEffect(() => {
    const supabase = getSupabase();
    if (supabase) {
      // Check current session
      supabase.auth.getSession().then(({ data: { session } }) => {
        setSession(session);
        setLoadingSession(false);
      });

      // Listen to auth changes
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        setSession(session);
      });

      return () => subscription.unsubscribe();
    } else {
      setLoadingSession(false);
    }
  }, [settings]);

  const navigateToTab = (newTab) => {
    if (activeTab === 'form' && newTab !== 'form' && isDirty) {
      const confirmLeave = window.confirm("You have unsaved changes in your active quote. If you leave, you will lose your unsaved edits. Are you sure you want to proceed?");
      if (!confirmLeave) return;
    }
    setActiveTab(newTab);
    if (newTab === 'history') {
      if (quotes && quotes.length > 0) {
        const sorted = [...quotes].sort((a, b) => {
          const getVal = (val) => {
            if (!val) return 0;
            const parsed = new Date(val).getTime();
            return isNaN(parsed) ? 0 : parsed;
          };
          const timeA = getVal(a.updated_at) || getVal(a.created_at) || getVal(a.date);
          const timeB = getVal(b.updated_at) || getVal(b.created_at) || getVal(b.date);
          return timeB - timeA;
        });
        setPreviewQuote(sorted[0]);
      } else {
        setPreviewQuote(null);
      }
    } else {
      setPreviewQuote(null);
    }
  };

  const handleForcePasswordReset = async (e) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setResetError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setResetError('Passwords do not match.');
      return;
    }

    setUpdatingPassword(true);
    setResetError('');

    try {
      const supabase = getSupabase();
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
        data: { force_password_reset: false }
      });
      if (error) throw error;
      alert('Password updated successfully! Welcome to the portal.');
      
      // Refresh session
      const { data: { session: updatedSession } } = await supabase.auth.getSession();
      setSession(updatedSession);
    } catch (err) {
      console.error(err);
      setResetError(err.message || 'Failed to update password.');
    } finally {
      setUpdatingPassword(false);
    }
  };

  const user = session?.user;
  const userMetadata = user?.user_metadata || {};
  const userRole = userMetadata.role || 'user';
  const userEmail = user?.email?.toLowerCase() || '';
  const [teamRoles, setTeamRoles] = useState([]);
  const isSuperAdmin = !dbConnected || isOfflineMode || !session || userEmail === SUPER_ADMIN_EMAIL;
  const currentUserRoleRow = teamRoles.find(r => (r.email || '').toLowerCase() === userEmail);
  const isBlockedUser = Boolean(session && !isOfflineMode && userEmail !== SUPER_ADMIN_EMAIL && currentUserRoleRow && currentUserRoleRow.is_active === false);
  const canDeleteQuotes = isSuperAdmin || Boolean(currentUserRoleRow?.can_delete) || (!currentUserRoleRow && userRole === 'admin');
  const isAdmin = isSuperAdmin || Boolean(currentUserRoleRow?.can_edit_settings) || (!currentUserRoleRow && userRole === 'admin');
  const forcePasswordReset = userMetadata.force_password_reset === true;

  // Active Quote State
  const [activeQuote, setActiveQuote] = useState({
    quote_number: 'MEA-' + new Date().getFullYear() + '-0001',
    client_name: '',
    contact_person: '',
    gstin: '',
    date: new Date().toISOString().split('T')[0],
    validity: '15 Days',
    reference: '',
    status: 'Draft',
    format: 'proposal',
    items: [],
    payment_schedule: [...settings.paymentSchedule],
    timeline_steps: [...settings.timelineSteps],
    notes: [...settings.notes],
    terms: [...settings.terms],
    adjustment: 0,
    gst_rate: 18,
    gst_type: 'igst',
    show_discount_pct: false,
    client_phone: '',
    client_email: '',
    client_address: '',
    subtotal: 0,
    tax: 0,
    total: 0
  });

  // State for previewing historical quotes in the log
  const [previewQuote, setPreviewQuote] = useState(null);

  // State for AI Prompt Pane
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiMode, setAiMode] = useState('auto'); // 'auto' | 'complex' | 'fast'
  const [showAdvancedModel, setShowAdvancedModel] = useState(false);
  const [aiProxyStatus, setAiProxyStatus] = useState({ deployed: false, available: false });
  const [uploadedAIFile, setUploadedAIFile] = useState(null); // { name, size, kind: 'text'|'pdf'|'image', mimeType, base64, dataUrl, text }
  const [parsingAIFile, setParsingAIFile] = useState(false);
  const [loadingAI, setLoadingAI] = useState(false);
  const [parsedAIResult, setParsedAIResult] = useState(null);
  const [showNewQuoteModal, setShowNewQuoteModal] = useState(false);
  const [newQuoteOption, setNewQuoteOption] = useState('ai');
  const [showFormAiPrompt, setShowFormAiPrompt] = useState(false);
  const [loadingFormAI, setLoadingFormAI] = useState(false);
  const [showPrintTip, setShowPrintTip] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const handleBeforePrint = () => setIsPrinting(true);
    const handleAfterPrint = () => setIsPrinting(false);

    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  // State for Form line items sizes input
  const [sizeW, setSizeW] = useState('');
  const [sizeH, setSizeH] = useState('');
  const [sizeUnit, setSizeUnit] = useState('mm');
  const [activeSizeItemIdx, setActiveSizeItemIdx] = useState(null);

  // Load Initial Data
  const loadData = async () => {
    const loadedSettings = await getSettings();
    setSettings(loadedSettings);
    
    const supabase = getSupabase();
    const isConn = !!supabase;
    setDbConnected(isConn);

    const offlineActive = localStorage.getItem('meaven_offline_mode') === 'true';

    if (isConn && !offlineActive) {
      try {
        const { data: { session: activeSession } } = await supabase.auth.getSession();
        if (activeSession) {
          const localQuotes = JSON.parse(localStorage.getItem('meaven_quotes') || '[]');
          const localClients = JSON.parse(localStorage.getItem('meaven_clients') || '[]');
          if (localQuotes.length > 0 || localClients.length > 0) {
            console.log(`Auto-syncing local quotes/clients to cloud...`);
            const syncRes = await syncLocalDataToCloud();
            if (!syncRes.success) {
              console.warn('Auto-sync issue:', syncRes.message);
            }
          }
        }
      } catch (err) {
        console.error('Auto-sync failed:', err);
      }
    }

    let loadedQuotes = await getQuotes();
    let loadedClients = await getClients();

    if (loadedQuotes.length === 0 || loadedClients.length === 0) {
      restoreAllLocalDataBackup();
      loadedQuotes = await getQuotes();
      loadedClients = await getClients();
    }

    setQuotes(loadedQuotes);

    const supabase = getSupabase();
    if (supabase) {
      const { data: lp } = await supabase.from('lite_projects').select('estimate_no');
      setPushedEstimateNos(new Set((lp || []).map((r) => r.estimate_no).filter(Boolean)));
    }
    setClients(loadedClients);

    try {
      const roles = await getTeamRoles();
      setTeamRoles(roles);
    } catch {}

    try {
      const proxy = await checkAIProxyStatus();
      setAiProxyStatus(proxy);
    } catch {}
  };

  const handleDuplicateQuote = async (quoteToDup) => {
    const nextNum = getNextSeqQuoteNumber(quotes);
    const dup = {
      ...quoteToDup,
      id: undefined,
      quote_number: nextNum,
      date: new Date().toISOString().split('T')[0]
    };
    await saveQuote(dup);
    alert('Quote duplicated successfully!');
    loadData();
  };

  const handleDeleteQuote = async (id) => {
    if (!canDeleteQuotes) {
      alert('Permission Denied: Only authorized users / Super Admin can delete quotes.');
      return;
    }
    if (confirm('Are you sure you want to delete this quote?')) {
      await deleteQuote(id);
      if (previewQuote && previewQuote.id === id) {
        setPreviewQuote(null);
      }
      loadData();
    }
  };

  const handleToggleQuoteStatus = async (quoteToToggle, newStatus) => {
    const nextStatus = newStatus || (quoteToToggle.status === 'Finalised' ? 'Draft' : 'Finalised');
    const updated = { ...quoteToToggle, status: nextStatus };
    await saveQuote(updated);
    if (previewQuote && previewQuote.id === quoteToToggle.id) {
      setPreviewQuote(updated);
    }
    loadData();
  };

  useEffect(() => {
    loadData();
  }, []);

  // Browser refresh / tab close warning when active quote has unsaved edits
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Update active quote totals when items, adjustment, discount, or GST rate change
  useEffect(() => {
    const items = activeQuote.items || [];
    const grossSubtotal = items.reduce((sum, item) => sum + ((parseFloat(item.qty) || 0) * (parseFloat(item.rate) || 0)), 0);
    
    const totalItemDiscounts = items.reduce((sum, item) => {
      const discountPct = parseFloat(item.discount) || 0;
      if (discountPct > 0) {
        return sum + ((parseFloat(item.qty) || 0) * (parseFloat(item.rate) || 0) * (discountPct / 100));
      }
      return sum;
    }, 0);

    const subtotalAfterItemDiscounts = grossSubtotal - totalItemDiscounts;
    
    const quoteDiscountPct = parseFloat(activeQuote.quote_discount_pct) || parseFloat(activeQuote.quoteDiscountPct) || 0;
    const quoteDiscountAmount = subtotalAfterItemDiscounts * (quoteDiscountPct / 100);
    
    const adjustedSubtotal = subtotalAfterItemDiscounts - quoteDiscountAmount;
    const flatAdjustment = parseFloat(activeQuote.adjustment) || 0;
    const taxableAmount = adjustedSubtotal + flatAdjustment;
    const gstRate = activeQuote.gst_rate !== undefined && activeQuote.gst_rate !== null && activeQuote.gst_rate !== ''
      ? parseFloat(activeQuote.gst_rate)
      : 18;
    
    const taxAmount = taxableAmount * (gstRate / 100);
    const grandTotal = Math.round(taxableAmount + taxAmount);

    setActiveQuote(prev => ({
      ...prev,
      subtotal: adjustedSubtotal,
      tax: taxAmount,
      total: grandTotal
    }));
  }, [
    activeQuote.items, 
    activeQuote.adjustment, 
    activeQuote.format, 
    activeQuote.quote_discount_pct, 
    activeQuote.quoteDiscountPct,
    activeQuote.gst_rate
  ]);

  // Universal Smart Paste: converts rich HTML (ChatGPT, Claude, Gemini, Word, Google Docs, web pages)
  // into clean plain text preserving paragraphs, blank-line gaps, bullets, numbered lists, and **bold**.
  const convertHtmlToFormattedText = (html) => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    const isBoldNode = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'strong' || tag === 'b' || /^h[1-6]$/.test(tag)) return true;
      const style = el.getAttribute('style') || '';
      const match = style.match(/font-weight\s*:\s*([^;]+)/i);
      if (match) {
        const fw = match[1].trim().toLowerCase();
        if (fw === 'bold' || fw === 'bolder' || parseInt(fw, 10) >= 600) return true;
      }
      return false;
    };

    const wrapBold = (text) => {
      if (!text) return '';
      const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!m || !m[2]) return text;
      // Avoid wrapping pure bullet symbols
      const trimmed = m[2].replace(/\*/g, '');
      if (!trimmed.trim()) return text;
      return `${m[1]}**${trimmed}**${m[3]}`;
    };

    const walkInline = (node, inBold = false) => {
      if (!node) return '';
      if (node.nodeType === 3) {
        const txt = (node.nodeValue || '').replace(/\u00A0/g, ' ');
        return inBold ? wrapBold(txt) : txt;
      }
      if (node.nodeType !== 1) return '';
      const tag = node.tagName.toLowerCase();
      if (['script', 'style', 'meta', 'link', 'head', 'title', 'noscript'].includes(tag)) return '';
      if (tag === 'br') return '\n';

      // Google Docs wraps entire doc in <b style="font-weight:normal"> — check explicit normal weight!
      const style = node.getAttribute('style') || '';
      const fwMatch = style.match(/font-weight\s*:\s*([^;]+)/i);
      const explicitNormal = fwMatch && (fwMatch[1].trim().toLowerCase() === 'normal' || parseInt(fwMatch[1], 10) <= 500);
      const nextBold = explicitNormal ? false : (inBold || isBoldNode(node));

      let out = '';
      node.childNodes.forEach((child) => {
        out += walkInline(child, nextBold);
      });
      return out;
    };

    const blocks = [];

    const cleanInline = (s) =>
      s
        .replace(/\u00A0/g, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\*\*\s*\*\*/g, ' ')
        .replace(/\*\*\*\*/g, '')
        .trim();

    const stripWordBulletPrefix = (text) => {
      // Remove Word/Symbol bullet characters like · o §  • - * at the start
      return text
        .replace(/^\s*(?:\*\*)?[•·◦▪●■◆◇○‣⁃\uF0B7\uF0A7\u00A7\-*–—](?:\*\*)?\s+/, '')
        .replace(/^\s*(?:\*\*)?o(?:\*\*)?\s{2,}/, '') // Word sub-bullet letter 'o'
        .trim();
    };

    const handleList = (listEl, ordered = false) => {
      const items = [];
      let index = 1;
      Array.from(listEl.children).forEach((child) => {
        if (child.tagName.toLowerCase() !== 'li') return;
        // Collect inline content excluding nested ul/ol (handled cleanly after)
        let lineParts = [];
        let nestedLists = [];
        child.childNodes.forEach((c) => {
          if (c.nodeType === 1 && (c.tagName.toLowerCase() === 'ul' || c.tagName.toLowerCase() === 'ol')) {
            nestedLists.push(c);
          } else {
            lineParts.push(walkInline(c, isBoldNode(child)));
          }
        });
        const text = cleanInline(lineParts.join('').replace(/\n+/g, ' '));
        if (text) {
          const cleanItem = stripWordBulletPrefix(text);
          items.push(ordered ? `${index}. ${cleanItem}` : `• ${cleanItem}`);
          index += 1;
        }
        nestedLists.forEach((nl) => {
          const isOrd = nl.tagName.toLowerCase() === 'ol';
          const subItems = [];
          let subIdx = 1;
          Array.from(nl.children).forEach((sli) => {
            if (sli.tagName.toLowerCase() !== 'li') return;
            const st = cleanInline(walkInline(sli, isBoldNode(sli)).replace(/\n+/g, ' '));
            if (st) {
              subItems.push(isOrd ? `  ${subIdx}. ${stripWordBulletPrefix(st)}` : `  • ${stripWordBulletPrefix(st)}`);
              subIdx += 1;
            }
          });
          if (subItems.length > 0) items.push(subItems.join('\n'));
        });
      });
      if (items.length > 0) {
        blocks.push({ type: 'list', text: items.join('\n') });
      }
    };

    const walkBlocks = (parent) => {
      let inlineBuffer = '';
      const flushInline = () => {
        const cleaned = cleanInline(inlineBuffer);
        if (cleaned) blocks.push({ type: 'p', text: cleaned });
        inlineBuffer = '';
      };

      Array.from(parent.childNodes).forEach((node) => {
        if (node.nodeType === 3) {
          inlineBuffer += node.nodeValue || '';
          return;
        }
        if (node.nodeType !== 1) return;
        const tag = node.tagName.toLowerCase();
        if (['script', 'style', 'meta', 'link', 'head', 'title', 'noscript'].includes(tag)) return;

        if (tag === 'ul' || tag === 'ol') {
          flushInline();
          handleList(node, tag === 'ol');
          return;
        }

        if (tag === 'li') {
          flushInline();
          const t = cleanInline(walkInline(node, isBoldNode(node)).replace(/\n+/g, ' '));
          if (t) blocks.push({ type: 'list', text: `• ${stripWordBulletPrefix(t)}` });
          return;
        }

        if (/^h[1-6]$/.test(tag)) {
          flushInline();
          const t = cleanInline(walkInline(node, true));
          if (t) blocks.push({ type: 'p', text: t });
          return;
        }

        if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article' || tag === 'blockquote' || tag === 'tr') {
          // If container holds nested block elements (div/p/ul/ol), recurse instead of flattening
          const hasChildBlock = Array.from(node.children || []).some((ch) =>
            ['p', 'div', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'section', 'article'].includes(ch.tagName.toLowerCase())
          );
          if (hasChildBlock) {
            flushInline();
            walkBlocks(node);
            return;
          }

          flushInline();
          const className = node.getAttribute('class') || '';
          const style = node.getAttribute('style') || '';
          const isWordListPara = /MsoListParagraph/i.test(className) || /mso-list\s*:/i.test(style);
          const t = cleanInline(walkInline(node, false));
          if (!t) return;

          if (isWordListPara) {
            const ordMatch = t.replace(/^\*\*/, '').match(/^(\d+)[.)]\s+(.+)$/);
            if (ordMatch) {
              blocks.push({ type: 'list', text: t });
            } else {
              blocks.push({ type: 'list', text: `• ${stripWordBulletPrefix(t)}` });
            }
          } else {
            blocks.push({ type: 'p', text: t });
          }
          return;
        }

        if (tag === 'table' || tag === 'tbody' || tag === 'thead') {
          flushInline();
          walkBlocks(node);
          return;
        }

        inlineBuffer += walkInline(node, isBoldNode(node));
      });

      flushInline();
    };

    walkBlocks(doc.body);

    // Join consecutive list blocks tightly; separate paragraphs from everything else with a blank line
    let result = '';
    blocks.forEach((blk, idx) => {
      if (idx === 0) {
        result = blk.text;
        return;
      }
      const prev = blocks[idx - 1];
      if (prev.type === 'list' && blk.type === 'list') {
        result += '\n' + blk.text;
      } else {
        result += '\n\n' + blk.text;
      }
    });

    // Final cleanup: merge adjacent bold spans caused by split DOM text nodes (e.g. **Glass:** **8 mm** stays clean)
    return result
      .replace(/\*\*([^*]+)\*\*\s+\*\*([^*]+)\*\*/g, '**$1 $2**')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  // Normalize plain-text pastes (from PDFs, Notepad, Markdown copy buttons)
  const normalizePlainPasteText = (plain) => {
    const normalized = (plain || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\u00A0/g, ' ');
    // Merge standalone bullet glyph line with the following line (common PDF copy quirk)
    const lines = normalized.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (/^[•·◦▪●■◆◇○‣⁃\uF0B7\uF0A7]$/.test(trimmed) && i + 1 < lines.length && lines[i + 1].trim()) {
        out.push(`• ${lines[i + 1].trim()}`);
        i += 1;
      } else if (/^\s*[·◦▪●■◆◇○‣⁃\uF0B7\uF0A7]\s+/.test(lines[i])) {
        out.push(lines[i].replace(/^\s*[·◦▪●■◆◇○‣⁃\uF0B7\uF0A7]\s+/, '• '));
      } else {
        out.push(lines[i]);
      }
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
  };

  const handleSmartPaste = (e, currentVal, onChangeVal) => {
    const clipboard = e.clipboardData;
    if (!clipboard) return;
    const html = clipboard.getData('text/html');
    const plain = clipboard.getData('text/plain');

    let converted = '';
    if (html && html.trim()) {
      converted = convertHtmlToFormattedText(html);
    }
    // Fall back to plain text if HTML produced nothing useful
    if (!converted) {
      converted = normalizePlainPasteText(plain);
    }
    if (!converted) return;

    e.preventDefault();
    const el = e.target;
    const value = currentVal || '';
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const nextValue = value.slice(0, start) + converted + value.slice(end);
    const nextCursor = start + converted.length;

    onChangeVal(nextValue);
    requestAnimationFrame(() => {
      try {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {}
    });
  };

  // Quick formatting helper for description textareas (bullets, numbered list, bold)
  const applyTextFormat = (textareaId, currentVal, onChangeVal, mode) => {
    const el = document.getElementById(textareaId);
    const value = currentVal || '';
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const selected = value.slice(start, end);

    let nextValue = value;
    let nextCursorStart = start;
    let nextCursorEnd = end;

    if (mode === 'bold') {
      const inner = selected || 'bold text';
      const replacement = `**${inner}**`;
      nextValue = value.slice(0, start) + replacement + value.slice(end);
      nextCursorStart = start + 2;
      nextCursorEnd = start + 2 + inner.length;
    } else if (mode === 'bullet' || mode === 'number') {
      if (selected) {
        const lines = selected.split('\n');
        const formatted = lines
          .map((line, i) => {
            const clean = line.replace(/^\s*(?:[•◦▪●\-*–—]|\d+[.)])\s+/, '');
            if (!clean.trim()) return line;
            return mode === 'bullet' ? `• ${clean}` : `${i + 1}. ${clean}`;
          })
          .join('\n');
        nextValue = value.slice(0, start) + formatted + value.slice(end);
        nextCursorStart = start;
        nextCursorEnd = start + formatted.length;
      } else {
        const prefix = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
        const marker = mode === 'bullet' ? '• ' : '1. ';
        const insertText = `${prefix}${marker}`;
        nextValue = value.slice(0, start) + insertText + value.slice(end);
        nextCursorStart = start + insertText.length;
        nextCursorEnd = nextCursorStart;
      }
    }

    onChangeVal(nextValue);
    if (el) {
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCursorStart, nextCursorEnd);
      });
    }
  };

  // Active Quote Field Changer
  const updateQuoteField = (field, val) => {
    if (previewQuote) {
      setPreviewQuote(prev => ({ ...prev, [field]: val }));
    } else {
      setActiveQuote(prev => ({ ...prev, [field]: val }));
      setIsDirty(true);
    }
  };

  // Saved client dropdown selection handler (fills company/name, contact person, phone, email, address & client_id)
  const handleClientSelect = (clientId) => {
    if (!clientId) return;
    const client = clients.find(c => c.id === clientId);
    if (client) {
      const hasCompany = Boolean(client.company && client.company.trim());
      setActiveQuote(prev => ({
        ...prev,
        client_id: client.id,
        client_name: hasCompany ? client.company.trim() : client.name,
        contact_person: hasCompany ? client.name : '',
        gstin: client.gstin || '',
        client_phone: client.phone || '',
        client_email: client.email || '',
        client_address: client.address || ''
      }));
      setIsDirty(true);
    }
  };

  // Line Item Handlers
  const handleAddItem = (predefinedProduct = null) => {
    const newItem = predefinedProduct 
      ? {
          name: predefinedProduct.name,
          specs: predefinedProduct.specs.split(',').map(s => s.trim()).filter(s => s),
          desc: predefinedProduct.desc,
          qty: 1,
          unit: predefinedProduct.unit,
          rate: predefinedProduct.rate,
          sizes: [],
          hardware: ''
        }
      : {
          name: 'New Custom Glass Item',
          specs: ['10mm Toughened'],
          desc: 'Custom glass installation description.',
          qty: 10,
          unit: 'sqft',
          rate: 500,
          sizes: [],
          hardware: ''
        };
    
    setActiveQuote(prev => ({
      ...prev,
      items: [...(prev.items || []), newItem]
    }));
    setIsDirty(true);
  };

  const handleUpdateItem = (index, field, val) => {
    const list = [...activeQuote.items];
    list[index][field] = val;
    setActiveQuote(prev => ({ ...prev, items: list }));
    setIsDirty(true);
  };

  const handleUpdateItemSpecs = (index, commaString) => {
    const list = [...activeQuote.items];
    list[index].specs = commaString.split(',').map(s => s.trim()).filter(s => s);
    setActiveQuote(prev => ({ ...prev, items: list }));
    setIsDirty(true);
  };

  const handleRemoveItem = (index) => {
    const list = activeQuote.items.filter((_, idx) => idx !== index);
    setActiveQuote(prev => ({ ...prev, items: list }));
    setIsDirty(true);
  };

  const handleMoveItem = (index, direction) => {
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === activeQuote.items.length - 1) return;

    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    const list = [...activeQuote.items];
    const temp = list[index];
    list[index] = list[targetIdx];
    list[targetIdx] = temp;

    setActiveQuote(prev => ({ ...prev, items: list }));
    setIsDirty(true);
  };

  const handleAddSizeToItem = (idx) => {
    if (!sizeW || !sizeH) return;
    const list = [...activeQuote.items];
    const sizeTag = `${sizeW} × ${sizeH} ${sizeUnit}`;
    list[idx].sizes = [...(list[idx].sizes || []), sizeTag];
    setActiveQuote(prev => ({ ...prev, items: list }));
    setSizeW('');
    setSizeH('');
    setActiveSizeItemIdx(null);
    setIsDirty(true);
  };

  const handleRemoveSizeFromItem = (itemIdx, sizeIdx) => {
    const list = [...activeQuote.items];
    list[itemIdx].sizes = list[itemIdx].sizes.filter((_, idx) => idx !== sizeIdx);
    setActiveQuote(prev => ({ ...prev, items: list }));
    setIsDirty(true);
  };

  // Payment Schedule handlers
  const handleMilestoneChange = (index, field, val) => {
    const list = [...activeQuote.payment_schedule];
    list[index][field] = field === 'pct' ? (parseFloat(val) || 0) : val;
    setActiveQuote(prev => ({ ...prev, payment_schedule: list }));
    setIsDirty(true);
  };

  const handleAddMilestone = () => {
    setActiveQuote(prev => ({
      ...prev,
      payment_schedule: [...(prev.payment_schedule || []), { pct: 10, milestone: 'On day of delivery' }]
    }));
    setIsDirty(true);
  };

  const handleRemoveMilestone = (index) => {
    setActiveQuote(prev => ({
      ...prev,
      payment_schedule: prev.payment_schedule.filter((_, idx) => idx !== index)
    }));
    setIsDirty(true);
  };

  // Timeline handlers
  const handleTimelineChange = (index, val) => {
    const list = [...activeQuote.timeline_steps];
    list[index] = val;
    setActiveQuote(prev => ({ ...prev, timeline_steps: list }));
    setIsDirty(true);
  };

  const handleAddTimelineStep = () => {
    setActiveQuote(prev => ({
      ...prev,
      timeline_steps: [...(prev.timeline_steps || []), 'Processing stage: Day X']
    }));
    setIsDirty(true);
  };

  const handleRemoveTimelineStep = (index) => {
    setActiveQuote(prev => ({
      ...prev,
      timeline_steps: prev.timeline_steps.filter((_, idx) => idx !== index)
    }));
    setIsDirty(true);
  };

  // Note/terms textarea list updater
  const handleTextareaListChange = (field, textVal) => {
    const list = textVal.split('\n').filter(t => t.trim() !== '');
    setActiveQuote(prev => ({ ...prev, [field]: list }));
    setIsDirty(true);
  };

  // Load Presets in AI Assistant
  const handleLoadPresetPrompt = (presetId) => {
    if (presetId === 1) {
      setAiPrompt(`Draft a proposal for Mr. Chandru. 
Quote 228 sqft of our Meaven Minimalist Fixed Partition Series at 320/sqft and 2 swing door units at 23000/unit. 
Add 2000 for transport and logistics.
Payment: 60% advance, 30% dispatch, 10% completion.`);
    } else if (presetId === 2) {
      setAiPrompt(`Estimate number EST-000565 for Mr. Prashad, GSTIN: 29AAMCM4939R2ZA. 
Quote:
- Shower Enclosures (sliding) 186 sqft at 750/sqft. Specs: Saint Gobain 8MM Toughened Clear, Hardware Gold, No Profile. Sizes: 1950x2100, 1980x2100, 1920x2100, 2040x2100. Hardware A1 Kit, B3 Track.`);
    } else if (presetId === 3) {
      setAiPrompt(`Estimate for Mr. Chandru. 
Quote:
- Glass Railing 304 Gold 250 sqft at 900/sqft. Specs: 12MM Toughened, Grade 304, Gold Finish.
Add transport lumpsum of 5000.`);
    } else if (presetId === 4) {
      setAiPrompt(`Estimate for Mr. Prashad.
Quote:
- Pergola glass 300 sqft at 690/sqft. Specs: Saint Gobain SCN-145, Toughened + Laminated. 6MM + 1.5MM Laminated + 6MM composite build.`);
    }
  };

  const cleanAndParseJSON = (text) => {
    let cleaned = text.trim();
    // Remove markdown code blocks if present
    if (cleaned.startsWith('```')) {
      // Remove starting ```json or ```
      cleaned = cleaned.replace(/^```[a-zA-Z]*\s*/, '');
      // Remove ending ```
      cleaned = cleaned.replace(/\s*```$/, '');
    }
    
    // Find first '{' and last '}' to extract raw JSON
    const startIdx = cleaned.indexOf('{');
    const endIdx = cleaned.lastIndexOf('}');
    if (startIdx !== -1 && endIdx !== -1) {
      cleaned = cleaned.substring(startIdx, endIdx + 1);
    }
    
    return JSON.parse(cleaned);
  };

  const getIsoDate = (dateStr) => {
    if (!dateStr) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
    return dateStr;
  };

  // Helper to resolve active model & key using simple Smart Modes ('auto' | 'complex' | 'fast') or explicit model
  const resolveAIModelAndKey = (currentSettings = settings, overrideMode = aiMode) => {
    const keys = {
      gemini: currentSettings.geminiApiKey?.trim() || '',
      openai: currentSettings.openaiApiKey?.trim() || '',
      anthropic: currentSettings.anthropicApiKey?.trim() || '',
      xai: currentSettings.xaiApiKey?.trim() || ''
    };
    const explicit = showAdvancedModel ? (currentSettings.selectedModel || '').trim() : '';

    const pickByMode = (mode) => {
      if (mode === 'complex') {
        if (keys.gemini) return { model: 'gemini-2.5-pro', provider: 'gemini', key: keys.gemini };
        if (keys.anthropic) return { model: 'claude-3-7-sonnet-20250219', provider: 'anthropic', key: keys.anthropic };
        if (keys.openai) return { model: 'gpt-4o', provider: 'openai', key: keys.openai };
        if (keys.xai) return { model: 'grok-3', provider: 'xai', key: keys.xai };
      } else if (mode === 'fast') {
        if (keys.openai) return { model: 'gpt-4o-mini', provider: 'openai', key: keys.openai };
        if (keys.gemini) return { model: 'gemini-2.5-flash', provider: 'gemini', key: keys.gemini };
        if (keys.anthropic) return { model: 'claude-3-5-haiku-20241022', provider: 'anthropic', key: keys.anthropic };
        if (keys.xai) return { model: 'grok-3-mini', provider: 'xai', key: keys.xai };
      } else {
        // 'auto' — recommended balance of speed, accuracy, cost & native PDF reading
        if (keys.gemini) return { model: 'gemini-2.5-flash', provider: 'gemini', key: keys.gemini };
        if (keys.openai) return { model: 'gpt-4o-mini', provider: 'openai', key: keys.openai };
        if (keys.anthropic) return { model: 'claude-3-7-sonnet-20250219', provider: 'anthropic', key: keys.anthropic };
        if (keys.xai) return { model: 'grok-3-mini', provider: 'xai', key: keys.xai };
      }
      return null;
    };

    if (explicit) {
      const getProvider = (m) => {
        if (m.startsWith('gemini')) return 'gemini';
        if (m.startsWith('gpt') || m.startsWith('o1') || m.startsWith('o3')) return 'openai';
        if (m.startsWith('claude')) return 'anthropic';
        if (m.startsWith('grok')) return 'xai';
        return 'gemini';
      };
      const targetProvider = getProvider(explicit);
      if (keys[targetProvider]) {
        return { model: explicit, provider: targetProvider, key: keys[targetProvider], autoSwitched: false, mode: overrideMode };
      }
    }

    const picked = pickByMode(overrideMode);
    if (picked) {
      return { ...picked, autoSwitched: Boolean(explicit), originalModel: explicit, mode: overrideMode };
    }

    return { model: explicit || overrideMode, provider: 'gemini', key: null, autoSwitched: false, mode: overrideMode };
  };

  // Parse uploaded Excel / CSV / Text / PDF / Image file in the browser for AI quote generation
  const handleAIFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = ''; // allow re-selecting the same file

    const maxBytes = 15 * 1024 * 1024;
    if (file.size > maxBytes) {
      alert('File is too large (max 15 MB). Please upload a smaller PDF, image, or spreadsheet.');
      return;
    }

    const name = file.name || 'uploaded-file';
    const lower = name.toLowerCase();
    const mime = file.type || '';

    setParsingAIFile(true);
    try {
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sections = [];
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
          if (csv) {
            sections.push(`--- Sheet: ${sheetName} ---\n${csv}`);
          }
        }
        const combined = sections.join('\n\n').slice(0, 30000);
        if (!combined) {
          throw new Error('The spreadsheet appears to be empty.');
        }
        setUploadedAIFile({ name, size: file.size, kind: 'text', mimeType: 'text/csv', text: combined });
      } else if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.json')) {
        const text = (await file.text()).slice(0, 30000);
        if (!text.trim()) throw new Error('The file appears to be empty.');
        setUploadedAIFile({ name, size: file.size, kind: 'text', mimeType: 'text/plain', text });
      } else if (lower.endsWith('.pdf') || mime === 'application/pdf') {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Failed to read PDF file.'));
          reader.readAsDataURL(file);
        });
        const base64 = String(dataUrl).split(',')[1] || '';
        setUploadedAIFile({ name, size: file.size, kind: 'pdf', mimeType: 'application/pdf', base64, dataUrl });
      } else if (mime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lower)) {
        const inferredMime = mime || (lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Failed to read image file.'));
          reader.readAsDataURL(file);
        });
        const base64 = String(dataUrl).split(',')[1] || '';
        setUploadedAIFile({ name, size: file.size, kind: 'image', mimeType: inferredMime, base64, dataUrl });
      } else {
        throw new Error('Unsupported file type. Please upload Excel (.xlsx/.xls/.csv), PDF (.pdf), Image (.png/.jpg/.webp), or Text (.txt).');
      }
    } catch (err) {
      console.error('File upload parse error:', err);
      alert('Could not read file: ' + (err.message || err));
    } finally {
      setParsingAIFile(false);
    }
  };

  // Safely extract non-thought text from Gemini generateContent responses
  const extractGeminiText = (data) => {
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      const reason = data?.promptFeedback?.blockReason || data?.error?.message || 'Empty response from Gemini.';
      throw new Error(`Gemini returned no output (${reason}).`);
    }
    const parts = candidate?.content?.parts || [];
    const textPart = parts.find(p => typeof p.text === 'string' && !p.thought) || parts.find(p => typeof p.text === 'string');
    if (!textPart?.text) {
      throw new Error('Gemini response did not contain readable text.');
    }
    return textPart.text;
  };

  // Shared parser calling secure Edge Function ai-proxy FIRST (keeps keys server-side for team use!)
  // Falls back cleanly to local Super Admin API key if ai-proxy isn't deployed yet.
  const requestParsedQuoteFromAI = async (promptText, fileObj, resolved) => {
    const systemPrompt = GEMINI_SYSTEM_PROMPT;
    const trimmedPrompt = (promptText || '').trim();
    const userInstruction = trimmedPrompt
      ? `Parse this request into the quote JSON schema:\n${trimmedPrompt}`
      : 'Extract all client details, line items, quantities, units, rates, discounts, specs, sizes, payment schedule, notes, and terms from the attached file into the quote JSON schema.';

    const fullTextPrompt = fileObj?.kind === 'text'
      ? `${userInstruction}\n\nAttached File Content (${fileObj.name}):\n${fileObj.text}`
      : userInstruction;

    // 1. Try secure team-safe Supabase Edge Function first
    const proxyRes = await callAIProxy({
      mode: aiMode,
      explicitModel: showAdvancedModel ? settings.selectedModel : undefined,
      systemPrompt,
      prompt: fullTextPrompt,
      expectJson: true,
      file: fileObj && (fileObj.kind === 'pdf' || fileObj.kind === 'image')
        ? { kind: fileObj.kind, mimeType: fileObj.mimeType, base64: fileObj.base64, dataUrl: fileObj.dataUrl }
        : undefined
    });
    if (proxyRes?.ok && proxyRes.text) {
      return cleanAndParseJSON(proxyRes.text);
    }

    // 2. Fallback to direct browser call (Super Admin / local key only) when Edge Function isn't deployed yet
    const { model: selectedModel, provider, key } = resolved;
    if (!key) {
      throw new Error('No AI API Key configured yet. Ask Super Admin to save a key in Settings → AI Keys.');
    }

    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${key}`;
      const parts = [
        { text: systemPrompt },
        { text: fullTextPrompt }
      ];
      if (fileObj && (fileObj.kind === 'pdf' || fileObj.kind === 'image')) {
        parts.push({ inline_data: { mime_type: fileObj.mimeType, data: fileObj.base64 } });
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: "application/json" }
        })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      return cleanAndParseJSON(extractGeminiText(data));
    }

    if (provider === 'openai') {
      const url = 'https://api.openai.com/v1/chat/completions';
      const isReasoningModel = selectedModel.startsWith('o1') || selectedModel.startsWith('o3');
      const userContent = fileObj?.kind === 'image'
        ? [
            { type: 'text', text: fullTextPrompt },
            { type: 'image_url', image_url: { url: fileObj.dataUrl } }
          ]
        : fullTextPrompt;
      const payload = {
        model: selectedModel,
        messages: [
          { role: isReasoningModel ? 'user' : 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]
      };
      if (!isReasoningModel) {
        payload.response_format = { type: "json_object" };
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`
        },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const jsonText = data.choices?.[0]?.message?.content;
      if (!jsonText) throw new Error('OpenAI returned an empty response.');
      return cleanAndParseJSON(jsonText);
    }

    if (provider === 'anthropic') {
      const url = 'https://api.anthropic.com/v1/messages';
      const userContent = [];
      if (fileObj?.kind === 'pdf') {
        userContent.push({
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: fileObj.base64 }
        });
      } else if (fileObj?.kind === 'image') {
        userContent.push({
          type: 'image',
          source: { type: 'base64', media_type: fileObj.mimeType, data: fileObj.base64 }
        });
      }
      userContent.push({ type: 'text', text: fullTextPrompt });
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: selectedModel,
          max_tokens: 4000,
          system: systemPrompt,
          messages: [{ role: 'user', content: userContent }]
        })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const jsonText = data.content?.[0]?.text;
      if (!jsonText) throw new Error('Anthropic returned an empty response.');
      return cleanAndParseJSON(jsonText);
    }

    if (provider === 'xai') {
      const url = 'https://api.x.ai/v1/chat/completions';
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: fullTextPrompt }
          ],
          response_format: { type: "json_object" }
        })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      const jsonText = data.choices?.[0]?.message?.content;
      if (!jsonText) throw new Error('xAI returned an empty response.');
      return cleanAndParseJSON(jsonText);
    }

    throw new Error(`Unsupported AI provider: ${provider}`);
  };

  // Shared Helper for calling AI for plain text generation (tries secure ai-proxy first!)
  const generateTextWithAI = async (prompt, systemPrompt = "You are a professional assistant.") => {
    const proxyRes = await callAIProxy({
      mode: aiMode,
      explicitModel: showAdvancedModel ? settings.selectedModel : undefined,
      systemPrompt,
      prompt,
      expectJson: false
    });
    if (proxyRes?.ok && proxyRes.text) {
      return proxyRes.text.trim();
    }

    const { model: selectedModel, provider, key } = resolveAIModelAndKey(settings);
    if (!key) throw new Error("No AI API Key found. Please add your key in Settings → AI Keys.");
    
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${key}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: systemPrompt },
              { text: prompt }
            ]
          }]
        })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error?.message || `HTTP error! status: ${response.status}`);
      }
      const data = await response.json();
      return extractGeminiText(data).trim();
    }
    
    if (provider === 'openai') {
      const url = 'https://api.openai.com/v1/chat/completions';
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: prompt }
          ]
        })
      });
      if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
      const data = await response.json();
      return data.choices[0].message.content.trim();
    }

    if (provider === 'anthropic') {
      const url = 'https://api.anthropic.com/v1/messages';
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: selectedModel,
          max_tokens: 1000,
          system: systemPrompt,
          messages: [
            { role: 'user', content: prompt }
          ]
        })
      });
      if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
      const data = await response.json();
      return data.content[0].text.trim();
    }

    if (provider === 'xai') {
      const url = 'https://api.x.ai/v1/chat/completions';
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: prompt }
          ]
        })
      });
      if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
      const data = await response.json();
      return data.choices[0].message.content.trim();
    }

    throw new Error(`Unsupported model for direct text generation: ${selectedModel}`);
  };

  const [generatingSummary, setGeneratingSummary] = useState(false);
  const handleGenerateSummary = async () => {
    if (activeQuote.items.length === 0) {
      alert('Please add items to your quote first.');
      return;
    }
    setGeneratingSummary(true);
    try {
      const itemsList = activeQuote.items.map(item => `- ${item.name}: ${item.qty} ${item.unit} (${item.specs?.join(', ') || ''})`).join('\n');
      const prompt = `Generate a professional executive summary (2-4 sentences) for meaven.in. Scope of work items:\n${itemsList}\nDo not mention any prices.`;
      const systemPrompt = "You are a professional copywriter for meaven.in (premium glass and aluminium execution). Write a concise summary focusing on structural execution certainty and precise architectural alignment.";
      const summary = await generateTextWithAI(prompt, systemPrompt);
      updateQuoteField('desc', summary);
    } catch (e) {
      console.error(e);
      alert('Failed to generate summary: ' + e.message);
    } finally {
      setGeneratingSummary(false);
    }
  };

  const [generatingUpgradeIdx, setGeneratingUpgradeIdx] = useState(null);
  const handleGenerateUpgradeSummary = async (idx) => {
    const item = activeQuote.items[idx];
    const clientSpec = item.client_spec?.trim();
    const proposedSpec = (item.proposed_spec || item.our_offer)?.trim();
    if (!clientSpec || !proposedSpec) {
      alert('Please enter both Client Spec and Proposed Spec first.');
      return;
    }
    setGeneratingUpgradeIdx(idx);
    try {
      const prompt = `Briefly summarize the practical difference (1 short sentence) between these specifications for a glass/aluminium item:\nClient Specified: ${clientSpec}\nMeaven Proposed: ${proposedSpec}`;
      const systemPrompt = "You are a structural glass engineer for meaven.in. Return ONLY one short sentence (max 12 words) explaining the practical benefit of Meaven's proposed spec. Example: 'Upgraded to Saint-Gobain toughened glass for superior load resistance.'";
      const summary = await generateTextWithAI(prompt, systemPrompt);
      handleUpdateItem(idx, 'upgrade_summary', summary);
    } catch (e) {
      console.error(e);
      alert('Failed to generate upgrade summary: ' + e.message);
    } finally {
      setGeneratingUpgradeIdx(null);
    }
  };

  // AI Prompt Parsing Execution
  const handleGenerateAI = async () => {
    if (!aiPrompt.trim() && !uploadedAIFile) {
      alert('Please enter a prompt / BOQ description, pick a preset, or upload an Excel / CSV / PDF / Image file first.');
      return;
    }

    const resolved = resolveAIModelAndKey(settings);
    if (!resolved.key && !(aiProxyStatus.deployed && aiProxyStatus.available)) {
      const openSettingsPrompt = isAdmin
        ? window.confirm('No AI API Key is configured yet.\n\nPress OK to open Settings → AI Keys and add your key, or Cancel to preview with demo simulator data.')
        : (alert('AI is not set up yet. Please ask the Super Admin to add an API key in Settings → AI Keys.'), false);
      if (openSettingsPrompt) {
        setSettingsModalTab('gemini');
        setShowSettingsModal(true);
      } else if (isAdmin) {
        simulateAI(aiPrompt);
      }
      return;
    }

    setLoadingAI(true);
    try {
      const parsed = await requestParsedQuoteFromAI(aiPrompt, uploadedAIFile, resolved);
      if (parsed) {
        await handleParsedAIQuote(parsed);
        const switchMsg = resolved.autoSwitched ? ` (Auto-switched to ${resolved.model} from ${resolved.originalModel})` : '';
        alert(`AI quote generated successfully using ${resolved.model}${switchMsg}! Click "Load into Form" in the Parsed Result card.`);
      } else {
        throw new Error("Empty response received from AI model.");
      }
    } catch (err) {
      console.error(err);
      alert(`AI Quote generation failed (${resolved.model}): ${err.message}\n\nTip: Check your API key and selected model in Settings → AI Keys.`);
    } finally {
      setLoadingAI(false);
    }
  };

  const handleParsedAIQuote = async (parsed) => {
    // 1. Calculate totals for the parsed quote object to show in confirmation card
    const items = parsed.items || [];
    const grossSubtotal = items.reduce((sum, item) => sum + ((parseFloat(item.qty) || 0) * (parseFloat(item.rate) || 0)), 0);
    const totalItemDiscounts = items.reduce((sum, item) => {
      const discountPct = parseFloat(item.discount) || 0;
      if (discountPct > 0) {
        return sum + ((parseFloat(item.qty) || 0) * (parseFloat(item.rate) || 0) * (discountPct / 100));
      }
      return sum;
    }, 0);
    const subtotalAfterItemDiscounts = grossSubtotal - totalItemDiscounts;
    const quoteDiscountPct = parseFloat(parsed.quote_discount_pct) || parseFloat(parsed.quoteDiscountPct) || 0;
    const quoteDiscountAmount = subtotalAfterItemDiscounts * (quoteDiscountPct / 100);
    const adjustedSubtotal = subtotalAfterItemDiscounts - quoteDiscountAmount;
    const flatAdjustment = parseFloat(parsed.adjustment) || 0;
    const taxableAmount = adjustedSubtotal + flatAdjustment;
    const taxAmount = taxableAmount * 0.18;
    const grandTotal = taxableAmount + taxAmount;

    // Start with default settings notes and terms
    const finalNotes = [...settings.notes];
    const finalTerms = [...settings.terms];

    if (parsed.notes && Array.isArray(parsed.notes)) {
      parsed.notes.forEach(note => {
        if (typeof note !== 'string') return;
        const cleanNote = note.trim();
        if (cleanNote && !cleanNote.toLowerCase().includes('attached') && !cleanNote.toLowerCase().includes('image')) {
          if (!finalNotes.some(fn => fn.toLowerCase() === cleanNote.toLowerCase())) {
            finalNotes.push(cleanNote);
          }
        }
      });
    }

    if (parsed.terms && Array.isArray(parsed.terms)) {
      parsed.terms.forEach(term => {
        if (typeof term !== 'string') return;
        const cleanTerm = term.trim();
        if (cleanTerm && !cleanTerm.toLowerCase().includes('attached') && !cleanTerm.toLowerCase().includes('image')) {
          if (!finalTerms.some(ft => ft.toLowerCase() === cleanTerm.toLowerCase())) {
            finalTerms.push(cleanTerm);
          }
        }
      });
    }

    const computedQuote = {
      ...parsed,
      quote_number: parsed.quote_number || parsed.estimate_no || getNextSeqQuoteNumber(quotes),
      date: parsed.date ? (isNaN(new Date(parsed.date).getTime()) ? new Date().toISOString().split('T')[0] : new Date(parsed.date).toISOString().split('T')[0]) : new Date().toISOString().split('T')[0],
      validity: parsed.validity || '15 Days',
      adjustment: flatAdjustment,
      quote_discount_pct: quoteDiscountPct,
      subtotal: adjustedSubtotal,
      tax: taxAmount,
      total: grandTotal,
      format: parsed.format || 'estimate',
      status: parsed.status || 'Draft',
      items: items.map(item => ({
        ...item,
        discount: parseFloat(item.discount) || 0,
        qty: parseFloat(item.qty) || 0,
        rate: parseFloat(item.rate) || 0,
        specs: Array.isArray(item.specs) ? item.specs : (typeof item.specs === 'string' ? item.specs.split(',').map(s => s.trim()).filter(Boolean) : []),
        sizes: Array.isArray(item.sizes) ? item.sizes : (typeof item.sizes === 'string' ? [item.sizes] : []),
        client_spec: item.client_spec || '',
        proposed_spec: item.proposed_spec || item.our_offer || '',
        upgrade_summary: item.upgrade_summary || ''
      })),
      payment_schedule: (parsed.payment_schedule && parsed.payment_schedule.length > 0) ? parsed.payment_schedule : (parsed.paymentSchedule && parsed.paymentSchedule.length > 0) ? parsed.paymentSchedule : [...settings.paymentSchedule],
      timeline_steps: (parsed.timeline_steps && parsed.timeline_steps.length > 0) ? parsed.timeline_steps : (parsed.timelineSteps && parsed.timelineSteps.length > 0) ? parsed.timelineSteps : [...settings.timelineSteps],
      notes: finalNotes,
      terms: finalTerms
    };

    // Auto-generate Executive Summary & Upgrade Summaries via AI if any provider key is present
    const resolvedForSummary = resolveAIModelAndKey(settings);
    if (resolvedForSummary.key && computedQuote.items.length > 0) {
      try {
        const itemsList = computedQuote.items.map(item => `- ${item.name}: ${item.qty} ${item.unit} (${item.specs?.join(', ') || ''})`).join('\n');
        const summaryPrompt = `Generate a professional executive summary (2-4 sentences) for meaven.in. Scope of work items:\n${itemsList}\nDo not mention any prices.`;
        const summarySystemPrompt = "You are a professional copywriter for meaven.in (premium glass and aluminium execution). Write a concise summary focusing on structural execution certainty and precise architectural alignment. Return ONLY the paragraph.";
        
        const summaryPromise = generateTextWithAI(summaryPrompt, summarySystemPrompt)
          .then(res => { computedQuote.desc = res; })
          .catch(e => console.error('Failed to auto-generate summary', e));

        const upgradePromises = computedQuote.items.map((item, idx) => {
          const clientSpec = item.client_spec?.trim();
          const proposedSpec = (item.proposed_spec || item.our_offer || '')?.trim();
          if (clientSpec && proposedSpec && !item.upgrade_summary) {
            const upPrompt = `Briefly summarize the practical difference (1 short sentence) between these specifications for a glass/aluminium item:\nClient Specified: ${clientSpec}\nMeaven Proposed: ${proposedSpec}`;
            const upSystem = "You are a structural glass engineer for meaven.in. Return ONLY one short sentence (max 12 words) explaining the practical benefit of Meaven's proposed spec. Example: 'Upgraded to Saint-Gobain toughened glass for superior load resistance.'";
            return generateTextWithAI(upPrompt, upSystem)
              .then(res => { item.upgrade_summary = res; })
              .catch(e => console.error('Failed to auto-generate upgrade summary for item ' + idx, e));
          }
          return Promise.resolve();
        });

        await Promise.all([summaryPromise, ...upgradePromises]);
      } catch (e) {
        console.error('Failed auto-generating summaries during parsing', e);
      }
    }

    setParsedAIResult(computedQuote);
  };

  const handleLoadAIResult = () => {
    if (!parsedAIResult) return;
    setActiveQuote(parsedAIResult);
    setParsedAIResult(null);
    setIsDirty(true);
    setActiveTab('form');
  };

  const simulateAI = (text) => {
    let data;
    if (text.includes('Chandru') || text.includes('228') || text.includes('320')) {
      data = {
        client_name: 'Mr. Chandru',
        gstin: '—',
        quote_number: 'MEA-2026-0747',
        date: '26 June 2026',
        validity: '15 Days',
        reference: 'HSR Office Partition',
        adjustment: 0,
        format: 'proposal',
        items: [
          {
            name: 'Meaven Minimalist Fixed Partition Series',
            specs: ['Saint Gobain · 12mm', 'Toughened', 'Clear', 'Hardware: Ivory Channel'],
            desc: 'High-transparency fixed glass system designed for maximum light flow and structural rigidity.',
            hardware: 'Standard top/bottom Ivory profile channels, premium soft gaskets, and clear setting blocks.',
            qty: 228,
            unit: 'sqft',
            rate: 320,
            sizes: ['Standard Partition Panels']
          },
          {
            name: 'Meaven Precision Swing Door System',
            specs: ['12mm Toughened', 'Ozone Hardware', 'Hydraulic Soft-Close'],
            desc: 'Frameless swing system with integrated hydraulic control for seamless transition and "soft-close" safety.',
            hardware: 'Ozone Hydraulic Bottom Patch (Soft-Close) · Top Patch · Corner Lock · 300mm Back-to-Back pull handles',
            qty: 2,
            unit: 'Units',
            rate: 23000,
            sizes: ['Single door leaf']
          },
          {
            name: 'Transportation & Logistics',
            specs: ['Delivery included'],
            desc: 'Includes delivery to site, unloading, and shifting.',
            qty: 1,
            unit: 'lumpsum',
            rate: 2000,
            sizes: []
          }
        ],
        paymentSchedule: [
          { pct: 60, milestone: 'Advance — on order confirmation' },
          { pct: 30, milestone: 'Before dispatch from factory' },
          { pct: 10, milestone: 'On installation completion' }
        ]
      };
    } else if (text.includes('Prashad') || text.includes('EST-000565') || text.includes('186')) {
      data = {
        client_name: 'Mr. Prashad',
        gstin: '29AAMCM4939R2ZA',
        quote_number: 'EST-000565',
        date: '30 July 2024',
        validity: 'Subject to confirmation',
        reference: 'Prashad Villa Pergola',
        adjustment: -18025,
        format: 'estimate',
        items: [
          {
            name: 'Shower Enclosures — Sliding',
            specs: ['Saint Gobain · 8MM', 'Toughened', 'Clear', 'Hardware: Gold', 'No Profile Channels'],
            desc: 'Premium sliding glass shower partition.',
            hardware: 'A1 Kit · B3 Track · OGC-4 · Sl-HN-50 · D-Seal · H-Seal · Wall Track Holder · Silicone Clear',
            qty: 186,
            unit: 'sqft',
            rate: 750,
            sizes: ['1950 × 2100 mm', '1980 × 2100 mm', '1920 × 2100 mm', '2040 × 2100 mm']
          },
          {
            name: 'Pergola Glass',
            specs: ['Saint Gobain · SCN-145', 'Toughened + Laminated', 'Clear'],
            desc: '6MM + 1.5MM Laminated + 6MM composite build for pergola application',
            qty: 300,
            unit: 'sqft',
            rate: 690,
            sizes: []
          },
          {
            name: 'Glass Railing — 304 Gold',
            specs: ['12MM · Toughened', 'Grade 304 · Gold Finish', 'Clear', 'Installation Included'],
            desc: 'Heavy duty railing system with premium gold-plated hardware panels.',
            hardware: 'Grade 304 heavy-duty gold-finished spigots, base cover caps, and handrail connectors.',
            qty: 250,
            unit: 'sqft',
            rate: 900,
            sizes: []
          },
          {
            name: 'Transportation',
            specs: ['Lumpsum'],
            desc: 'Includes delivery to site, unloading at ground floor, and internal shifting',
            qty: 1,
            unit: 'lumpsum',
            rate: 7000,
            sizes: []
          }
        ],
        paymentSchedule: [
          { pct: 50, milestone: 'Advance — on order confirmation' },
          { pct: 45, milestone: 'Before glass is dispatched from factory' },
          { pct: 5, milestone: 'On day of work completion' }
        ]
      };
    } else {
      data = {
        client_name: 'Acme Glass Corp',
        gstin: '—',
        quote_number: getNextSeqQuoteNumber(quotes),
        date: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
        validity: '15 Days',
        reference: 'Standard glass partition setup',
        adjustment: 0,
        format: 'estimate',
        items: [
          {
            name: 'Meaven Minimalist Fixed Partition Series',
            specs: ['12mm Fixed Glass'],
            desc: 'Standard commercial fixed partition glass solution.',
            qty: 100,
            unit: 'sqft',
            rate: 450,
            sizes: []
          }
        ],
        paymentSchedule: [
          { pct: 60, milestone: 'Advance — on order confirmation' },
          { pct: 40, milestone: 'Upon delivery and completion' }
        ]
      };
    }

    handleParsedAIQuote(data);
    alert('AI simulated data calculated and staged successfully!');
  };

  // Reset to new quote template — triggers mode selection wizard
  const handleResetQuote = () => {
    if (isDirty) {
      const confirmReset = window.confirm("You have unsaved changes in your active quote. If you start a new quote, you will lose your unsaved edits. Are you sure you want to proceed?");
      if (!confirmReset) return;
    }
    setShowNewQuoteModal(true);
  };

  const handleStartManualQuote = () => {
    setActiveQuote({
      quote_number: getNextSeqQuoteNumber(quotes),
      client_name: '',
      gstin: '',
      date: new Date().toISOString().split('T')[0],
      validity: '15 Days',
      reference: '',
      status: 'Draft',
      format: 'proposal',
      items: [],
      payment_schedule: [...settings.paymentSchedule],
      timeline_steps: [...settings.timelineSteps],
      notes: [...settings.notes],
      terms: [...settings.terms],
      adjustment: 0,
      subtotal: 0,
      tax: 0,
      total: 0
    });
    setIsDirty(false);
    setShowFormAiPrompt(false);
    setShowNewQuoteModal(false);
    setActiveTab('form');
  };

  const handleStartAIQuote = () => {
    setActiveQuote({
      quote_number: getNextSeqQuoteNumber(quotes),
      client_name: '',
      gstin: '',
      date: new Date().toISOString().split('T')[0],
      validity: '15 Days',
      reference: '',
      status: 'Draft',
      format: 'proposal',
      items: [],
      payment_schedule: [...settings.paymentSchedule],
      timeline_steps: [...settings.timelineSteps],
      notes: [...settings.notes],
      terms: [...settings.terms],
      adjustment: 0,
      subtotal: 0,
      tax: 0,
      total: 0
    });
    setAiPrompt('');
    setIsDirty(false);
    setShowFormAiPrompt(true);
    setShowNewQuoteModal(false);
    setActiveTab('form');
  };

  const handleGenerateAIForForm = async () => {
    if (!aiPrompt.trim() && !uploadedAIFile) {
      alert('Please enter a prompt / BOQ description or upload a file before generating.');
      return;
    }
    setLoadingFormAI(true);
    
    const resolved = resolveAIModelAndKey(settings);
    const { model: selectedModel, autoSwitched, originalModel } = resolved;
    let parsed = null;

    try {
      if (!resolved.key && !(aiProxyStatus.deployed && aiProxyStatus.available)) {
        throw new Error("No API Key found yet. Please add a key in Settings → AI Keys (or ask the Super Admin).");
      }
      parsed = await requestParsedQuoteFromAI(aiPrompt, uploadedAIFile, resolved);

      if (parsed) {
        const computedQuote = {
          quote_number: parsed.quote_number || parsed.quoteNumber || activeQuote.quote_number || 'MEA-' + new Date().getFullYear() + '-' + String(Math.floor(1000 + Math.random() * 9000)),
          client_name: parsed.client_name || parsed.clientName || '',
          gstin: parsed.gstin || '',
          date: parsed.date ? getIsoDate(parsed.date) : new Date().toISOString().split('T')[0],
          validity: parsed.validity || '15 Days',
          reference: parsed.reference || parsed.subject || '',
          status: 'Draft',
          format: parsed.format || 'proposal',
          desc: parsed.desc || '',
          items: (parsed.items || []).map(item => ({
            name: item.name || '',
            desc: item.desc || item.description || '',
            qty: parseFloat(item.qty) || 0,
            unit: item.unit || 'sqft',
            rate: parseFloat(item.rate) || 0,
            discount: parseFloat(item.discount) || 0,
            specs: item.specs || [],
            sizes: item.sizes || [],
            client_spec: item.client_spec || '',
            proposed_spec: item.proposed_spec || item.our_offer || '',
            upgrade_summary: item.upgrade_summary || ''
          })),
          payment_schedule: (parsed.payment_schedule && parsed.payment_schedule.length > 0) ? parsed.payment_schedule : (parsed.paymentSchedule && parsed.paymentSchedule.length > 0) ? parsed.paymentSchedule : [...settings.paymentSchedule],
          timeline_steps: (parsed.timeline_steps && parsed.timeline_steps.length > 0) ? parsed.timeline_steps : (parsed.timelineSteps && parsed.timelineSteps.length > 0) ? parsed.timelineSteps : [...settings.timelineSteps],
          notes: [...settings.notes],
          terms: [...settings.terms],
          adjustment: parseFloat(parsed.adjustment) || 0
        };

        // Calculate subtotal, tax, total
        const gross = computedQuote.items.reduce((sum, i) => sum + (i.qty * i.rate * (1 - (i.discount / 100))), 0);
        computedQuote.subtotal = gross + computedQuote.adjustment;
        computedQuote.tax = computedQuote.subtotal * 0.18;
        computedQuote.total = computedQuote.subtotal + computedQuote.tax;

        // Auto-generate Executive Summary & Upgrade Summaries via AI if keys are present
        const hasAnyKey = settings.geminiApiKey?.trim() || settings.openaiApiKey?.trim() || settings.anthropicApiKey?.trim() || settings.xaiApiKey?.trim();
        if (hasAnyKey) {
          try {
            const itemsList = computedQuote.items.map(item => `- ${item.name}: ${item.qty} ${item.unit} (${item.specs?.join(', ') || ''})`).join('\n');
            const summaryPrompt = `Generate a professional executive summary (2-4 sentences) for meaven.in. Scope of work items:\n${itemsList}\nDo not mention any prices.`;
            const summarySystemPrompt = "You are a professional copywriter for meaven.in (premium glass and aluminium execution). Write a concise summary focusing on structural execution certainty and precise architectural alignment. Return ONLY the paragraph.";
            
            const summaryPromise = generateTextWithAI(summaryPrompt, summarySystemPrompt)
              .then(res => { computedQuote.desc = res; })
              .catch(e => console.error('Failed to auto-generate summary', e));

            const upgradePromises = computedQuote.items.map((item, idx) => {
              const clientSpec = item.client_spec?.trim();
              const proposedSpec = (item.proposed_spec || item.our_offer || '')?.trim();
              if (clientSpec && proposedSpec && !item.upgrade_summary) {
                const upPrompt = `Briefly summarize the practical difference (1 short sentence) between these specifications for a glass/aluminium item:\nClient Specified: ${clientSpec}\nMeaven Proposed: ${proposedSpec}`;
                const upSystem = "You are a structural glass engineer for meaven.in. Return ONLY one short sentence (max 12 words) explaining the practical benefit of Meaven's proposed spec. Example: 'Upgraded to Saint-Gobain toughened glass for superior load resistance.'";
                return generateTextWithAI(upPrompt, upSystem)
                  .then(res => { item.upgrade_summary = res; })
                  .catch(e => console.error(`Failed auto upgrade summary for item ${idx}`, e));
              }
              return Promise.resolve();
            });

            await Promise.all([summaryPromise, ...upgradePromises]);
          } catch (e) {
            console.error('Failed auto-generating summaries', e);
          }
        }

        setActiveQuote(computedQuote);
        setIsDirty(true);
        setShowFormAiPrompt(false);
        const switchMsg = autoSwitched ? ` (Auto-switched to available model ${selectedModel} from ${originalModel})` : '';
        alert(`AI Quote parsed and loaded successfully using ${selectedModel}${switchMsg}!`);
      } else {
        throw new Error("Empty response received from AI model.");
      }

    } catch (err) {
      console.error(err);
      alert(`AI Live API failed (${selectedModel}): ${err.message}. Falling back to simulation mode.`);
      
      // Simulator mode fallback
      const simulatorOutput = {
        client_name: 'Simulated Client Ltd',
        date: new Date().toISOString().split('T')[0],
        validity: '15 Days',
        quote_number: getNextSeqQuoteNumber(quotes),
        reference: 'Standard Structural Glazing Works',
        status: 'Draft',
        format: 'proposal',
        desc: 'Meaven is pleased to submit this proposal for premium glass and aluminium works. Our design ensures maximum safety and durability.',
        items: [
          {
            name: 'Meaven Minimalist Partition',
            desc: 'Frameless glass partition installation',
            qty: 120,
            unit: 'sqft',
            rate: 650,
            discount: 0,
            specs: ['10mm Toughened', 'Saint-Gobain Glass', 'Dorma Patch Fittings'],
            sizes: ['1200 × 2400 mm'],
            client_spec: '10mm Ordinary Glass',
            proposed_spec: '10mm Toughened Saint-Gobain Glass',
            upgrade_summary: 'Upgraded to Saint-Gobain toughened glass for superior structural safety.'
          }
        ],
        payment_schedule: [...settings.paymentSchedule],
        timeline_steps: [...settings.timelineSteps],
        notes: [...settings.notes],
        terms: [...settings.terms],
        adjustment: 0
      };
      
      setActiveQuote(simulatorOutput);
      setIsDirty(true);
      setShowFormAiPrompt(false);
    } finally {
      setLoadingFormAI(false);
    }
  };

  // Save current quote draft (enforces Phone OR Email and auto-saves/links client in Clients Registry)
  const handleSaveQuoteDraft = async () => {
    if (isSaving) return;
    if (!activeQuote.client_name?.trim()) {
      alert('Billed To (Company / Client Name) is required before saving.');
      return;
    }
    const hasPhone = Boolean(activeQuote.client_phone?.trim());
    const hasEmail = Boolean(activeQuote.client_email?.trim());
    if (!hasPhone && !hasEmail) {
      alert('Please enter either a Phone Number or Email Address before saving.\n\nThis prevents duplicate clients when two different customers share the same name.');
      const el = document.getElementById('quoteClientPhoneInput');
      if (el) el.focus();
      return;
    }
    setIsSaving(true);
    try {
      // Auto-save or link client in Clients Registry (matched by phone OR email)
      let quoteToSave = { ...activeQuote };
      try {
        const savedClient = await ensureClientInRegistry(quoteToSave, clients);
        if (savedClient?.id) {
          quoteToSave.client_id = savedClient.id;
        }
      } catch (clientErr) {
        console.warn('Could not auto-save client to registry:', clientErr);
      }

      const saved = await saveQuote(quoteToSave);
      if (saved) {
        setActiveQuote({
          ...saved,
          contact_person: saved.contact_person || quoteToSave.contact_person || ''
        });
        setIsDirty(false);
        if (saved._isLocalFallback) {
          const reason = saved._syncError ? `\n\nReason: ${saved._syncError}` : '';
          alert(`Warning: Quote saved to local browser cache ONLY (Failed to sync to Supabase cloud database).${reason}`);
        } else {
          alert('Quote & client saved successfully to cloud database!');
        }
      } else {
        alert('Error: Failed to save quote.');
      }
      loadData();
    } catch (e) {
      console.error('Save failed:', e);
      alert(`Save failed with error: ${e.message || e}`);
    } finally {
      setIsSaving(false);
    }
  };

  // CRUD Client helpers
  const handleSaveClientCRM = async (client) => {
    await saveClient(client);
    loadData();
  };

  const handleDeleteClientCRM = async (id) => {
    await deleteClient(id);
    loadData();
  };

  // Settings save handler
  const handleSaveSettingsConfig = async (newSettings) => {
    await saveSettings(newSettings);
    setSettings(newSettings);
    const supabase = getSupabase();
    setDbConnected(!!supabase);
    await loadData();
  };

  const handleLogoUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const updated = { ...settings, companyLogo: event.target.result };
        saveSettings(updated);
        setSettings(updated);
        alert('Company logo uploaded successfully and persisted!');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleResetLogo = () => {
    const updated = { ...settings, companyLogo: null };
    saveSettings(updated);
    setSettings(updated);
    alert('Logo reset to default SVG wordmark.');
  };

  // Build ready-to-send cover message for WhatsApp / Email
  const buildShareMessage = (q, shareUrl) => {
    const recipient = q.contact_person?.trim() || q.client_name?.trim() || 'there';
    const qNum = q.quote_number || 'Quote';
    const subjectLine = q.reference ? ` for *${q.reference}*` : '';
    const totalStr = `₹${Math.round(parseFloat(q.total) || 0).toLocaleString('en-IN')}`;
    const validityStr = q.validity ? `\nValid for: ${q.validity}` : '';
    const linkBlock = shareUrl ? `\n\nView & Download Quote:\n${shareUrl}` : '';
    return `Hi ${recipient},\n\nPlease find our quote *${qNum}*${subjectLine}.\nTotal Value (incl. GST): *${totalStr}*${validityStr}${linkBlock}\n\nLet us know if you have any questions or would like to discuss!\n\nRegards,\nMeaven Designs`;
  };

  const handleOpenShareMenu = async () => {
    if (showShareMenu) {
      setShowShareMenu(false);
      return;
    }
    const target = previewQuote || activeQuote;
    setShowShareMenu(true);
    setShareState({ loading: true, url: '', token: target.share_token || '', error: '', copied: '' });

    const isCloudSaved = target.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target.id);
    if (!isCloudSaved) {
      setShareState({
        loading: false,
        url: '',
        token: '',
        error: 'Save this quote to the cloud first to generate a trackable view link (you can still copy the message below).',
        copied: ''
      });
      return;
    }

    try {
      const res = await createQuoteShareLink(target.id);
      setShareState({
        loading: false,
        url: res.url,
        token: res.token,
        view_count: res.view_count,
        last_viewed_at: res.last_viewed_at,
        error: '',
        copied: ''
      });
      if (!previewQuote) {
        setActiveQuote(prev => ({ ...prev, share_token: res.token, view_count: res.view_count, last_viewed_at: res.last_viewed_at }));
      } else {
        setPreviewQuote(prev => ({ ...prev, share_token: res.token, view_count: res.view_count, last_viewed_at: res.last_viewed_at }));
      }
      setQuotes(prev => prev.map(q => q.id === target.id ? { ...q, share_token: res.token, view_count: res.view_count, last_viewed_at: res.last_viewed_at } : q));
    } catch (err) {
      setShareState({
        loading: false,
        url: '',
        token: '',
        error: err.message || 'Could not generate trackable link.',
        copied: ''
      });
    }
  };

  const handleCopyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setShareState(prev => ({ ...prev, copied: label }));
    setTimeout(() => setShareState(prev => ({ ...prev, copied: '' })), 2000);
  };

  const handleOpenWhatsApp = (target, shareUrl) => {
    const msg = buildShareMessage(target, shareUrl).replace(/\*/g, '');
    const waText = encodeURIComponent(msg);
    const digits = normalizePhoneDigits(target.client_phone);
    const fullPhone = digits ? (digits.length === 10 ? `91${digits}` : digits) : '';
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    const waUrl = isMobile
      ? `https://wa.me/${fullPhone}?text=${waText}`
      : (fullPhone
          ? `https://web.whatsapp.com/send?phone=${fullPhone}&text=${waText}`
          : `https://web.whatsapp.com/send?text=${waText}`);
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleOpenEmail = (target, shareUrl) => {
    const to = (target.client_email || '').trim();
    const subject = `Quote ${target.quote_number || ''}${target.reference ? ` — ${target.reference}` : ''} | Meaven Designs`;
    const body = buildShareMessage(target, shareUrl).replace(/\*/g, '');
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const handlePrint = async () => {
    const targetQuote = previewQuote || activeQuote;
    // Automatically save the draft first if we are editing and a client name is entered
    if (!previewQuote && activeQuote.client_name?.trim()) {
      const hasPhone = Boolean(activeQuote.client_phone?.trim());
      const hasEmail = Boolean(activeQuote.client_email?.trim());
      if (!hasPhone && !hasEmail) {
        alert('Please enter either a Phone Number or Email Address before saving & printing.\n\nThis prevents duplicate clients in your Clients Registry.');
        const el = document.getElementById('quoteClientPhoneInput');
        if (el) el.focus();
        return;
      }
      let quoteToSave = { ...activeQuote };
      try {
        const savedClient = await ensureClientInRegistry(quoteToSave, clients);
        if (savedClient?.id) quoteToSave.client_id = savedClient.id;
      } catch (clientErr) {
        console.warn('Could not auto-save client before print:', clientErr);
      }
      const saved = await saveQuote(quoteToSave);
      if (saved) {
        setActiveQuote({ ...saved, contact_person: saved.contact_person || quoteToSave.contact_person || '' });
        if (saved._isLocalFallback) {
          const reason = saved._syncError ? `\n\nReason: ${saved._syncError}` : '';
          alert(`Warning: Before printing, your quote saved to local browser cache ONLY (cloud sync failed).${reason}`);
        } else {
          setIsDirty(false);
        }
      }
      loadData();
    }

    // Set a clean PDF filename (e.g. "MEA-2026-0012 - Client Name")
    const originalTitle = document.title;
    const qNum = targetQuote.quote_number || targetQuote.estimate_no || 'Quote';
    const cName = (targetQuote.client_name || '').trim().replace(/[\\/:*?"<>|]/g, '');
    document.title = cName ? `${qNum} - ${cName}` : qNum;

    // Force DOM update to hide headers/sidebars before browser blocks loop
    setIsPrinting(true);
    setShowPrintTip(true);
    setTimeout(() => {
      setShowPrintTip(false);
      window.print();
      setIsPrinting(false);
      document.title = originalTitle;
    }, 2000);
  };

  // 1. Loading active Auth session
  if (dbConnected && loadingSession) {
    return (
      <div style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1B2B45 0%, #0F172A 100%)',
        fontFamily: 'Inter, sans-serif',
        color: '#FFFFFF'
      }}>
        <div style={{
          fontSize: '24px',
          fontWeight: '800',
          color: '#C9A96E',
          fontFamily: 'Plus Jakarta Sans, sans-serif',
          letterSpacing: '-0.02em',
          marginBottom: '16px'
        }}>
          meaven
        </div>
        <div style={{
          width: '24px',
          height: '24px',
          border: '3px solid rgba(255,255,255,0.1)',
          borderTopColor: '#C9A96E',
          borderRadius: '50%',
          animation: 'spin 1s linear infinite'
        }} />
        <style>{`
          @keyframes spin {
            to { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  // 2. Check if DB is connected and user is not authenticated and not in offline mode
  if (dbConnected && !session && !isOfflineMode) {
    return (
      <Login 
        onLoginSuccess={(s) => {
          setSession(s);
          loadData();
        }}
        onBypassOffline={() => {
          localStorage.setItem('meaven_offline_mode', 'true');
          setIsOfflineMode(true);
        }}
        onSettingsUpdated={loadData}
      />
    );
  }

  // 2.5 Blocked user screen (instant lockout when Super Admin unchecks "Active" in Team Directory)
  if (isBlockedUser) {
    return (
      <div style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1B2B45 0%, #0F172A 100%)',
        fontFamily: 'Inter, sans-serif',
        padding: '20px'
      }}>
        <div style={{
          maxWidth: '400px',
          background: '#FFFFFF',
          borderTop: '5px solid #DC2626',
          padding: '36px 28px',
          textAlign: 'center',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.3)'
        }}>
          <h2 style={{ fontSize: '19px', fontWeight: '700', color: '#1B2B45', margin: '0 0 10px 0' }}>
            Access Paused
          </h2>
          <p style={{ fontSize: '13px', color: '#4B5563', marginBottom: '22px', lineHeight: 1.5 }}>
            Your access to AI Quote Builder (<strong>{userEmail}</strong>) has been paused by the Super Admin.
          </p>
          <button
            type="button"
            onClick={async () => {
              await forceLogout();
              setSession(null);
              setIsOfflineMode(false);
            }}
            style={{
              background: '#1B2B45',
              color: '#FFFFFF',
              border: 'none',
              padding: '10px 22px',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: '600',
              cursor: 'pointer'
            }}
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // 3. Forced Password Reset Flow
  if (session && forcePasswordReset) {
    return (
      <div style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1B2B45 0%, #0F172A 100%)',
        fontFamily: 'Inter, sans-serif',
        padding: '20px',
        boxSizing: 'border-box'
      }}>
        <div style={{
          width: '100%',
          maxWidth: '420px',
          background: '#FFFFFF',
          borderRadius: '0px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.3)',
          borderTop: '5px solid #C9A96E',
          padding: '40px 32px',
          textAlign: 'center',
          boxSizing: 'border-box'
        }}>
          <h2 style={{ fontSize: '20px', fontWeight: '700', color: '#1B2B45', margin: '0 0 10px 0', fontFamily: 'Plus Jakarta Sans, sans-serif' }}>
            Set Permanent Password
          </h2>
          <p style={{ fontSize: '13px', color: '#666', marginBottom: '24px' }}>
            For security reasons, you must change your temporary password on your first login.
          </p>

          {resetError && (
            <div style={{ background: '#FDF2F2', border: '1px solid #FDE8E8', color: '#E02424', padding: '10px', fontSize: '12px', borderRadius: '4px', marginBottom: '20px', textAlign: 'left' }}>
              {resetError}
            </div>
          )}

          <form onSubmit={handleForcePasswordReset} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ textAlign: 'left' }}>
              <label style={{ display: 'block', fontSize: '9px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.08em', color: '#1B2B45', marginBottom: '6px' }}>
                New Password
              </label>
              <input
                type="password"
                placeholder="Minimum 6 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                style={{ width: '100%', padding: '11px 12px', boxSizing: 'border-box', border: '1px solid #E5E7EB', borderRadius: '4px', fontSize: '13px' }}
              />
            </div>

            <div style={{ textAlign: 'left' }}>
              <label style={{ display: 'block', fontSize: '9px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.08em', color: '#1B2B45', marginBottom: '6px' }}>
                Confirm New Password
              </label>
              <input
                type="password"
                placeholder="Confirm password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                style={{ width: '100%', padding: '11px 12px', boxSizing: 'border-box', border: '1px solid #E5E7EB', borderRadius: '4px', fontSize: '13px' }}
              />
            </div>

            <button
              type="submit"
              disabled={updatingPassword}
              style={{
                width: '100%',
                padding: '12px',
                background: '#1B2B45',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '4px',
                fontSize: '13px',
                fontWeight: '700',
                cursor: updatingPassword ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                marginTop: '10px'
              }}
            >
              {updatingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const handlePushToProjects = async (q) => {
    const supabase = getSupabase();
    if (!supabase) return alert('Supabase is not connected.');
    const estNo = (q.quote_number || q.estimate_no || '').trim();
    if (!estNo) return alert('Quote number is required to push to Projects.');

    const { data: existing } = await supabase
      .from('lite_projects')
      .select('id')
      .eq('estimate_no', estNo)
      .maybeSingle();
    if (existing) {
      setPushedEstimateNos((prev) => new Set([...prev, estNo]));
      return alert(`Quote ${estNo} is already in Projects Lite.`);
    }

    const itemsArr = Array.isArray(q.items) ? q.items : [];
    const grandTotal = Number(q.total || q.grand_total || 0);
    const subtotal = Number(q.subtotal || itemsArr.reduce((s, it) => s + Number(it.total || it.amount || (Number(it.qty || 0) * Number(it.rate || 0))), 0));
    const discount = Number(q.discount || 0);
    const taxable = Math.max(0, subtotal - discount);
    const gstAmount = Number(q.gst_amount || Math.max(0, grandTotal - taxable));

    const { data: createdProj, error: pErr } = await supabase
      .from('lite_projects')
      .insert({
        estimate_no: estNo,
        project_name: `${q.client_name || 'Client'} — ${estNo}`,
        client_name: q.client_name || 'Unnamed Client',
        client_contact: q.contact_person || null,
        client_email: q.client_email || null,
        scope: q.reference || q.executive_summary || null,
        subtotal,
        discount,
        taxable_value: taxable,
        gst_amount: gstAmount,
        grand_total: grandTotal || taxable + gstAmount,
        status: 'Active',
      })
      .select()
      .single();

    if (pErr || !createdProj) {
      return alert(`Failed to create project: ${pErr?.message || 'Unknown error'}`);
    }

    if (itemsArr.length > 0) {
      const itemRows = itemsArr.map((it, idx) => {
        const qty = Number(it.qty || 1);
        const rate = Number(it.rate || 0);
        const amt = Number(it.total || it.amount || qty * rate);
        return {
          project_id: createdProj.id,
          category: it.category || 'General',
          item_no: it.item_no || `Item ${String(idx + 1).padStart(2, '0')}`,
          work_item: it.name || it.description || 'Work Item',
          specifications: Array.isArray(it.specs) ? it.specs.join(', ') : (it.specs || it.our_offer || null),
          qty,
          unit: it.unit || 'nos',
          client_rate: rate,
          client_amount: amt,
          status: 'Not Started',
          pct_complete: 0,
        };
      });
      await supabase.from('lite_project_items').insert(itemRows);
    }

    const schedule = Array.isArray(q.payment_schedule) ? q.payment_schedule : [];
    if (schedule.length > 0) {
      const baseTotal = grandTotal || taxable + gstAmount;
      const msRows = schedule.map((m, idx) => {
        const pct = Number(m.pct || 0);
        return {
          project_id: createdProj.id,
          milestone_code: `M${idx + 1}`,
          milestone_type: idx === 0 ? 'Advance' : idx === schedule.length - 1 ? 'Final' : 'Progress',
          trigger_rule: m.milestone || `Milestone ${idx + 1}`,
          pct_of_po: pct,
          expected_amount: Math.round((baseTotal * pct) / 100),
          received_amount: 0,
          status: 'Pending',
        };
      });
      await supabase.from('lite_project_milestones').insert(msRows);
    }

    setPushedEstimateNos((prev) => new Set([...prev, estNo]));
    alert(`Pushed ${estNo} (${itemsArr.length} items, ${schedule.length} milestones) to Projects Lite!`);
  };

  return (
    <div className="app-container">
      
      {/* 1. FAR-LEFT VERTICAL NAVIGATION ICON BAR */}
      {!isPrinting && (
        <div className="sidebar-nav no-print" style={{ position: 'relative' }}>
        <img src="/meaven-icon.jpg" alt="Meaven" style={{ width: '32px', height: '32px', borderRadius: '8px', objectFit: 'cover', marginBottom: '6px' }} />
        {/* Tab Switchers (AI is first) */}
        <div 
          onClick={() => navigateToTab('ai')}
          className={`nav-item ${activeTab === 'ai' ? 'active' : ''}`}
          data-tooltip="AI Assistant"
          style={{ marginTop: '8px' }}
        >
          <Sparkles size={20} />
        </div>

        <div 
          onClick={() => navigateToTab('form')}
          className={`nav-item ${activeTab === 'form' ? 'active' : ''}`}
          data-tooltip="Active Form"
        >
          <FileText size={20} />
        </div>

        <div 
          onClick={() => navigateToTab('history')}
          className={`nav-item ${activeTab === 'history' ? 'active' : ''}`}
          data-tooltip="Quotes History"
        >
          <History size={20} />
        </div>

        <div 
          onClick={() => navigateToTab('clients')}
          className={`nav-item ${activeTab === 'clients' ? 'active' : ''}`}
          data-tooltip="Clients CRM"
        >
          <Users size={20} />
        </div>

        {isAdmin && (
          <div 
            onClick={() => openSettings('defaults')}
            className={`nav-item ${showSettingsModal ? 'active' : ''}`}
            data-tooltip="Settings"
          >
            <SettingsIcon size={20} />
          </div>
        )}

        {/* Bottom actions and indicators */}
        <div className="mt-auto flex flex-col items-center gap-3">
          {isOfflineMode && (
            <div 
              onClick={() => {
                if (window.confirm("Switch back to Cloud Database mode and reconnect to Supabase?")) {
                  localStorage.removeItem('meaven_offline_mode');
                  setIsOfflineMode(false);
                  loadData();
                }
              }}
              className="nav-item cursor-pointer text-amber-500 hover:text-amber-600"
              data-tooltip="Local Offline Mode (Click to Reconnect Cloud)"
              style={{ margin: 0 }}
            >
              <WifiOff size={20} />
            </div>
          )}

          {(session || isOfflineMode) && (
            <div 
              onClick={async () => {
                if (activeTab === 'form' && isDirty) {
                  const confirmLeave = window.confirm("You have unsaved changes in your active quote. If you log out, you will lose your unsaved edits. Are you sure you want to proceed?");
                  if (!confirmLeave) return;
                }
                await forceLogout();
                setSession(null);
                setIsOfflineMode(false);
              }}
              className="nav-item cursor-pointer text-zinc-400 hover:text-red-500"
              data-tooltip="Log Out / Exit"
              style={{ margin: 0 }}
            >
              <LogOut size={20} />
            </div>
          )}

          <div 
            style={{
              position: 'absolute',
              bottom: '10px',
              left: '50%',
              transform: 'translateX(-50%)',
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              pointerEvents: 'auto',
              opacity: 0.8
            }}
            title={
              isOfflineMode
                ? "Offline Mode (Local Browser Only)"
                : (dbConnected && session ? "Supabase Cloud Connected" : "Not Signed In / Local Mode")
            }
          >
            <Database size={11} style={{ color: !isOfflineMode && dbConnected && session ? '#10B981' : (isOfflineMode ? '#F59E0B' : '#9CA3AF') }} />
            <span className="text-[9px] font-bold text-zinc-500 tracking-wider">v2.0</span>
          </div>
        </div>
      </div>
      )}

      {/* 2. SIDEBAR TAB PANEL (400px wide) */}
      {!isPrinting && (
        <div className="sidebar-panel no-print">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#0b1015', padding: '10px 14px', borderRadius: '10px', marginBottom: '12px', border: '1px solid rgba(255,255,255,0.08)' }}>
          <img src="/meaven-logo.png" alt="Meaven" style={{ height: '20px', width: 'auto', objectFit: 'contain' }} />
          <span style={{ fontSize: '10px', fontFamily: 'monospace', color: '#818CF8', letterSpacing: '0.08em', textTransform: 'uppercase' }}>Quotes</span>
        </div>
        
        {/* PANEL: AI ASSISTANT */}
        {activeTab === 'ai' && (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden animate-fade-in">
            <div className="panel-header">
              <h2><span>AI</span> Assistant</h2>
              <p>Type prompts to let the AI build your specifications list.</p>
            </div>
            
            <div className="panel-body space-y-4 sub-panel-content">
              {/* Preset buttons row at top */}
              <div style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '6px',
                padding: '12px 14px',
                borderBottom: '1px solid var(--border)'
              }}>
                {['Glass Partition', 'Shower Enclosure', 'Railing', 'Pergola Glass'].map((preset) => {
                  const getPresetId = (name) => {
                    if (name.includes('Partition')) return 1;
                    if (name.includes('Shower')) return 2;
                    if (name.includes('Railing')) return 3;
                    if (name.includes('Pergola')) return 4;
                    return 1;
                  };
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleLoadPresetPrompt(getPresetId(preset))}
                      className="btn-outline"
                      style={{
                        borderRadius: '20px',
                        padding: '5px 12px',
                        fontSize: '10px',
                        fontWeight: '600',
                        height: 'auto',
                        width: 'auto'
                      }}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>



              {/* Parsed result confirmation card */}
              {parsedAIResult && (
                <div style={{
                  margin: '12px 14px',
                  border: '1px solid var(--border)',
                  background: 'var(--white)',
                  padding: '14px'
                }}>
                  {/* Header */}
                  <div style={{
                    fontSize: '9px',
                    fontWeight: '700',
                    letterSpacing: '0.12em',
                    textTransform: 'uppercase',
                    color: 'var(--steel)',
                    marginBottom: '10px',
                    textAlign: 'left'
                  }}>
                    Parsed Result
                  </div>

                  {/* Data rows */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginBottom: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ color: 'var(--muted)' }}>Client</span>
                      <span style={{ color: 'var(--navy)', fontWeight: '600' }}>{parsedAIResult.client_name || '—'}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ color: 'var(--muted)' }}>Items</span>
                      <span style={{ color: 'var(--navy)', fontWeight: '600' }}>{parsedAIResult.items?.length || 0} items</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px' }}>
                      <span style={{ color: 'var(--muted)' }}>Est. Total</span>
                      <span style={{ fontFamily: 'JetBrains Mono, monospace', color: 'var(--navy)', fontWeight: '700' }}>
                        ₹{Math.round(parsedAIResult.total).toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={handleLoadAIResult}
                      className="btn"
                      style={{ flex: 1, padding: '10px 0', justifyContent: 'center', width: 'auto' }}
                    >
                      Load into Form
                    </button>
                    <button
                      type="button"
                      onClick={() => setParsedAIResult(null)}
                      className="btn-outline"
                      style={{ flex: 1, padding: '10px 0', justifyContent: 'center', width: 'auto' }}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}

              {/* Card Container for AI Assistant Inputs */}
              <div className="bg-white border border-[var(--ui-border)] p-4 rounded-xl space-y-4 shadow-sm text-left">
                <div className="flex items-center justify-between gap-1.5 border-b border-zinc-150 pb-2 mb-1">
                  <span className="text-[10px] font-extrabold text-[var(--ui-accent, #B8933E)] uppercase tracking-wider">AI Quote Parameters</span>
                  {(() => {
                    if (aiProxyStatus.deployed && aiProxyStatus.available) {
                      return (
                        <span style={{
                          fontSize: '9px',
                          fontWeight: '700',
                          color: '#047857',
                          background: '#ECFDF5',
                          border: '1px solid #A7F3D0',
                          padding: '2px 7px',
                          borderRadius: '10px'
                        }}>
                          Cloud AI Ready
                        </span>
                      );
                    }
                    const resolved = resolveAIModelAndKey(settings);
                    if (resolved.key) {
                      return (
                        <span style={{
                          fontSize: '9px',
                          fontWeight: '700',
                          color: '#047857',
                          background: '#ECFDF5',
                          border: '1px solid #A7F3D0',
                          padding: '2px 7px',
                          borderRadius: '10px'
                        }}>
                          Key Ready
                        </span>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => openSettings('gemini')}
                        style={{
                          fontSize: '9px',
                          fontWeight: '700',
                          color: '#B45309',
                          background: '#FFFBEB',
                          border: '1px solid #FDE68A',
                          padding: '2px 7px',
                          borderRadius: '10px',
                          cursor: 'pointer'
                        }}
                      >
                        Add API Key →
                      </button>
                    );
                  })()}
                </div>

                {/* Simple Smart Mode Selector (replaces confusing 16-model dropdown!) */}
                <div className="form-group mb-0">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label className="input-label" style={{ marginBottom: 0 }}>AI Quality Mode</label>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedModel(v => !v)}
                      style={{ background: 'none', border: 'none', fontSize: '9.5px', fontWeight: 600, color: '#6B7280', cursor: 'pointer', padding: 0 }}
                    >
                      {showAdvancedModel ? 'Hide Advanced' : 'Advanced'}
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                    {[
                      { id: 'auto', label: '⚡ Auto', hint: 'Best default' },
                      { id: 'complex', label: '🧠 Smart', hint: 'Big BOQ/PDF' },
                      { id: 'fast', label: '💰 Fast', hint: 'Lowest cost' }
                    ].map((m) => {
                      const active = aiMode === m.id && !showAdvancedModel;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setAiMode(m.id);
                            setShowAdvancedModel(false);
                          }}
                          style={{
                            padding: '7px 4px',
                            borderRadius: '8px',
                            border: active ? '1.5px solid #B8933E' : '1px solid var(--border)',
                            background: active ? '#FBF6EE' : '#FFFFFF',
                            color: active ? '#12213F' : '#4B5563',
                            cursor: 'pointer',
                            textAlign: 'center'
                          }}
                        >
                          <div style={{ fontSize: '10.5px', fontWeight: active ? 700 : 600 }}>{m.label}</div>
                          <div style={{ fontSize: '8.5px', color: '#6B7280', marginTop: '1px' }}>{m.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                  {showAdvancedModel && (
                    <select
                      value={settings.selectedModel || 'gemini-2.5-flash'}
                      onChange={(e) => {
                        const updated = { ...settings, selectedModel: e.target.value };
                        saveSettings(updated);
                        setSettings(updated);
                      }}
                      className="input-field cursor-pointer"
                      style={{ padding: '6px 10px', fontSize: '11.5px', marginTop: '8px' }}
                    >
                      <optgroup label="Google Gemini">
                        <option value="gemini-2.5-flash">Gemini 2.5 Flash (Recommended)</option>
                        <option value="gemini-2.5-pro">Gemini 2.5 Pro (Complex)</option>
                      </optgroup>
                      <optgroup label="OpenAI">
                        <option value="gpt-4o-mini">GPT-4o Mini (Fast)</option>
                        <option value="gpt-4o">GPT-4o (Complex)</option>
                        <option value="o3-mini">o3-mini (Reasoning)</option>
                      </optgroup>
                      <optgroup label="Anthropic Claude">
                        <option value="claude-3-7-sonnet-20250219">Claude 3.7 Sonnet</option>
                        <option value="claude-3-5-haiku-20241022">Claude 3.5 Haiku (Fast)</option>
                      </optgroup>
                      <optgroup label="xAI Grok">
                        <option value="grok-3-mini">Grok 3 Mini (Fast)</option>
                        <option value="grok-3">Grok 3 (Complex)</option>
                      </optgroup>
                    </select>
                  )}
                </div>

                {/* File Upload (Excel / CSV / PDF / Image / Text) */}
                <div className="form-group mb-0">
                  <label className="input-label">Upload BOQ File (Optional)</label>
                  {uploadedAIFile ? (
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: '#FBF6EE',
                      border: '1px solid #E9D6A6'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                        <FileText size={15} style={{ color: '#B8933E', flexShrink: 0 }} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: '11px', fontWeight: '600', color: '#12213F', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {uploadedAIFile.name}
                          </div>
                          <div style={{ fontSize: '9.5px', color: '#6B7280' }}>
                            {uploadedAIFile.kind.toUpperCase()} · {Math.max(1, Math.round(uploadedAIFile.size / 1024))} KB
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setUploadedAIFile(null)}
                        title="Remove file"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: '#6B7280',
                          cursor: 'pointer',
                          padding: '2px',
                          display: 'flex',
                          alignItems: 'center'
                        }}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <label style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '4px',
                      padding: '12px 10px',
                      borderRadius: '8px',
                      border: '1.5px dashed #D6D3C9',
                      background: '#FAF9F6',
                      cursor: parsingAIFile ? 'wait' : 'pointer',
                      textAlign: 'center'
                    }}>
                      <Upload size={16} style={{ color: '#B8933E' }} />
                      <span style={{ fontSize: '11px', fontWeight: '600', color: '#12213F' }}>
                        {parsingAIFile ? 'Reading file...' : 'Upload Excel, CSV, PDF, or Image'}
                      </span>
                      <span style={{ fontSize: '9.5px', color: '#6B7280' }}>
                        .xlsx · .xls · .csv · .pdf · .png · .jpg (max 15 MB)
                      </span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv,.pdf,.txt,.md,.json,.png,.jpg,.jpeg,.webp,image/*,application/pdf"
                        onChange={handleAIFileUpload}
                        style={{ display: 'none' }}
                      />
                    </label>
                  )}
                </div>

                <div className="form-group mb-0">
                  <label className="input-label">Prompt Description / BOQ Text</label>
                  <textarea
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    rows="8"
                    placeholder="e.g. Estimate Mr. Prashad: Gold hardware sliding shower enclosure 186 sqft at 750/sqft... (optional if you uploaded a file above)"
                    className="input-field font-sans resize-none text-xs"
                    style={{ padding: '8px 10px', width: '100%', border: '1px solid var(--border)' }}
                  />
                </div>

                <button
                  type="button"
                  onClick={handleGenerateAI}
                  disabled={loadingAI}
                  className="btn w-full py-2 flex items-center justify-center gap-1.5"
                >
                  <Sparkles size={14} />
                  {loadingAI ? 'AI is parsing...' : 'Generate Quote'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PANEL: FORM EDITOR */}
        {activeTab === 'form' && (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden animate-fade-in text-left">
            <div className="panel-header flex justify-between items-center py-4">
              <div>
                <h2><span>Quote</span> Form</h2>
                <p>Edit quote items and values manually.</p>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  onClick={handleResetQuote}
                  className="btn-outline"
                >
                  <Plus size={13} /> New Quote
                </button>
                <button
                  onClick={handleSaveQuoteDraft}
                  disabled={isSaving}
                  className="btn"
                  style={{ width: 'auto', opacity: isSaving ? 0.7 : 1 }}
                >
                  <Save size={13} /> {isSaving ? 'Saving...' : 'Save Draft'}
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', marginTop: '4px' }}>
                <span style={{
                  fontSize: '9.5px',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: '10px',
                  background: isDirty ? '#FFFBEB' : (activeQuote._isLocalFallback ? '#FEF2F2' : '#ECFDF5'),
                  color: isDirty ? '#B45309' : (activeQuote._isLocalFallback ? '#991B1B' : '#047857'),
                  border: `1px solid ${isDirty ? '#FDE68A' : (activeQuote._isLocalFallback ? '#FECACA' : '#A7F3D0')}`
                }}>
                  {isDirty
                    ? '● Unsaved Changes'
                    : (activeQuote._isLocalFallback
                        ? '● Local Only'
                        : (activeQuote.id ? '● Saved to Cloud' : '● New Draft'))}
                </span>
              </div>
            </div>
            
            <div className="panel-body space-y-4 sub-panel-content">
              {showFormAiPrompt && (
                <div className="bg-white border border-[var(--ui-border)] p-4 rounded-xl space-y-4 shadow-sm text-left">
                  <div className="flex justify-between items-center mb-1 border-b border-zinc-150 pb-2">
                    <h3 className="text-xs font-bold text-zinc-800 uppercase tracking-wider flex items-center gap-1.5" style={{ margin: 0, fontFamily: 'Outfit, sans-serif' }}>
                      <Sparkles size={14} className="text-[var(--ui-accent, #B8933E)] animate-pulse" /> AI Quote Creator
                    </h3>
                    <button 
                      type="button"
                      onClick={() => setShowFormAiPrompt(false)}
                      className="text-[10px] text-zinc-400 hover:text-zinc-650 font-bold uppercase tracking-wider cursor-pointer"
                      style={{ background: 'none', border: 'none' }}
                    >
                      Skip / Manual
                    </button>
                  </div>
                  
                  {/* Smart Mode Selector */}
                  <div className="form-group mb-0">
                    <label className="input-label">AI Quality Mode</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                      {[
                        { id: 'auto', label: '⚡ Auto', hint: 'Best default' },
                        { id: 'complex', label: '🧠 Smart', hint: 'Big BOQ/PDF' },
                        { id: 'fast', label: '💰 Fast', hint: 'Lowest cost' }
                      ].map((m) => {
                        const active = aiMode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setAiMode(m.id);
                              setShowAdvancedModel(false);
                            }}
                            style={{
                              padding: '7px 4px',
                              borderRadius: '8px',
                              border: active ? '1.5px solid #B8933E' : '1px solid var(--border)',
                              background: active ? '#FBF6EE' : '#FFFFFF',
                              color: active ? '#12213F' : '#4B5563',
                              cursor: 'pointer',
                              textAlign: 'center'
                            }}
                          >
                            <div style={{ fontSize: '10.5px', fontWeight: active ? 700 : 600 }}>{m.label}</div>
                            <div style={{ fontSize: '8.5px', color: '#6B7280', marginTop: '1px' }}>{m.hint}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
 
                  {/* File Upload (Optional) */}
                  <div className="form-group mb-0">
                    <label className="input-label">Upload BOQ File (Optional)</label>
                    {uploadedAIFile ? (
                      <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: '#FBF6EE',
                        border: '1px solid #E9D6A6'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <FileText size={15} style={{ color: '#B8933E', flexShrink: 0 }} />
                          <span style={{ fontSize: '11px', fontWeight: '600', color: '#12213F', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {uploadedAIFile.name}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setUploadedAIFile(null)}
                          style={{ background: 'transparent', border: 'none', color: '#6B7280', cursor: 'pointer', padding: '2px', display: 'flex' }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <label style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '10px',
                        borderRadius: '8px',
                        border: '1.5px dashed #D6D3C9',
                        background: '#FAF9F6',
                        cursor: parsingAIFile ? 'wait' : 'pointer',
                        fontSize: '11px',
                        fontWeight: '600',
                        color: '#12213F'
                      }}>
                        <Upload size={14} style={{ color: '#B8933E' }} />
                        <span>{parsingAIFile ? 'Reading file...' : 'Upload Excel / CSV / PDF / Image'}</span>
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv,.pdf,.txt,.md,.json,.png,.jpg,.jpeg,.webp,image/*,application/pdf"
                          onChange={handleAIFileUpload}
                          style={{ display: 'none' }}
                        />
                      </label>
                    )}
                  </div>

                  {/* BOQ Prompt Area */}
                  <div className="form-group mb-0">
                    <label className="input-label">Describe Project / Paste BOQ Text</label>
                    <textarea
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      rows="7"
                      placeholder="Describe the items, dimensions, rates, client details, payment terms, or paste raw specifications/emails here..."
                      className="input-field font-sans resize-none text-xs"
                      style={{ padding: '8px 10px', width: '100%', border: '1px solid var(--border)' }}
                    />
                  </div>
 
                  {/* Preset helpers */}
                  <div style={{ marginTop: '12px' }}>
                    <span className="text-[9px] uppercase font-bold text-zinc-400 block tracking-wider mb-2">Example Presets</span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleLoadPresetPrompt(1)}
                        className="btn-outline"
                        style={{
                          borderRadius: '20px',
                          padding: '5px 12px',
                          fontSize: '10px',
                          fontWeight: '600',
                          height: 'auto',
                          width: 'auto'
                        }}
                      >
                        Minimalist Partition
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadPresetPrompt(2)}
                        className="btn-outline"
                        style={{
                          borderRadius: '20px',
                          padding: '5px 12px',
                          fontSize: '10px',
                          fontWeight: '600',
                          height: 'auto',
                          width: 'auto'
                        }}
                      >
                        Shower Enclosures
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadPresetPrompt(3)}
                        className="btn-outline"
                        style={{
                          borderRadius: '20px',
                          padding: '5px 12px',
                          fontSize: '10px',
                          fontWeight: '600',
                          height: 'auto',
                          width: 'auto'
                        }}
                      >
                        Frameless Doors
                      </button>
                      <button
                        type="button"
                        onClick={() => handleLoadPresetPrompt(4)}
                        className="btn-outline"
                        style={{
                          borderRadius: '20px',
                          padding: '5px 12px',
                          fontSize: '10px',
                          fontWeight: '600',
                          height: 'auto',
                          width: 'auto'
                        }}
                      >
                        Glass Pergola
                      </button>
                    </div>
                  </div>
 
                  {/* Actions */}
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowFormAiPrompt(false)}
                      className="btn-outline flex-1"
                      style={{
                        justifyContent: 'center',
                        padding: '10px 0'
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateAIForForm}
                      disabled={loadingFormAI}
                      className="btn flex-1"
                      style={{
                        width: 'auto',
                        justifyContent: 'center',
                        padding: '10px 0',
                        cursor: loadingFormAI ? 'not-allowed' : 'pointer'
                      }}
                    >
                      <Sparkles size={13} />
                      {loadingFormAI ? 'AI is processing...' : 'Generate Form'}
                    </button>
                  </div>
                </div>
              )}

              {!showFormAiPrompt && (
                <>
                  {/* Card 1: Client & Contact Billing Details */}
              <div className="bg-white border border-[var(--ui-border)] p-4 rounded-xl space-y-4 shadow-sm text-left">
                <div className="flex items-center gap-1.5 border-b border-zinc-150 pb-2 mb-1">
                  <span className="text-[10px] font-extrabold text-[var(--ui-accent, #B8933E)] uppercase tracking-wider">Client &amp; Contact Info</span>
                </div>

                {/* Client Dropdown selector */}
                <div className="form-group mb-0">
                  <label className="input-label">Select Saved Contact</label>
                  <select
                    value={activeQuote.client_id || ''}
                    onChange={(e) => handleClientSelect(e.target.value)}
                    className="input-field cursor-pointer"
                  >
                    <option value="">-- Select repeat client --</option>
                    {clients.map(c => {
                      const mainLabel = c.company ? `${c.company} — ${c.name}` : c.name;
                      const identifier = c.phone || c.email || '';
                      return (
                        <option key={c.id} value={c.id}>
                          {identifier ? `${mainLabel} (${identifier})` : mainLabel}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="form-group mb-0">
                    <label className="input-label">Billed To (Company / Client) *</label>
                    <input 
                      type="text"
                      value={activeQuote.client_name || ''}
                      onChange={(e) => updateQuoteField('client_name', e.target.value)}
                      placeholder="e.g. ABC Interiors Pvt Ltd"
                      className="input-field"
                    />
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">Contact Person (Attn.)</label>
                    <input 
                      type="text"
                      value={activeQuote.contact_person || ''}
                      onChange={(e) => updateQuoteField('contact_person', e.target.value)}
                      placeholder="e.g. Rahul (optional)"
                      className="input-field"
                    />
                  </div>
                </div>

                {/* Mandatory Contact Identifier: Phone OR Email */}
                <div style={{
                  padding: '10px',
                  borderRadius: '8px',
                  background: (activeQuote.client_phone?.trim() || activeQuote.client_email?.trim()) ? '#F8FAFC' : '#FFFBEB',
                  border: `1px solid ${(activeQuote.client_phone?.trim() || activeQuote.client_email?.trim()) ? '#E2E8F0' : '#FCD34D'}`
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '9px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: (activeQuote.client_phone?.trim() || activeQuote.client_email?.trim()) ? '#475569' : '#B45309' }}>
                      Unique Client ID (Enter Phone or Email) *
                    </span>
                    {!(activeQuote.client_phone?.trim() || activeQuote.client_email?.trim()) && (
                      <span style={{ fontSize: '9px', fontWeight: 700, color: '#B45309' }}>Required to save</span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="form-group mb-0">
                      <label className="input-label" style={{ fontSize: '8.5px' }}>Phone Number</label>
                      <input
                        id="quoteClientPhoneInput"
                        type="tel"
                        value={activeQuote.client_phone || ''}
                        onChange={(e) => updateQuoteField('client_phone', e.target.value)}
                        placeholder="+91 98765 43210"
                        className="input-field font-mono"
                        style={{ padding: '6px 8px', fontSize: '11.5px' }}
                      />
                    </div>
                    <div className="form-group mb-0">
                      <label className="input-label" style={{ fontSize: '8.5px' }}>Email Address</label>
                      <input
                        type="email"
                        value={activeQuote.client_email || ''}
                        onChange={(e) => updateQuoteField('client_email', e.target.value)}
                        placeholder="rahul@company.com"
                        className="input-field"
                        style={{ padding: '6px 8px', fontSize: '11.5px' }}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="form-group mb-0">
                    <label className="input-label">Client GSTIN</label>
                    <input 
                      type="text"
                      value={activeQuote.gstin || ''}
                      onChange={(e) => updateQuoteField('gstin', e.target.value)}
                      placeholder="29AAMCM..."
                      className="input-field font-mono uppercase"
                    />
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">Address (Optional)</label>
                    <input
                      type="text"
                      value={activeQuote.client_address || ''}
                      onChange={(e) => updateQuoteField('client_address', e.target.value)}
                      placeholder="Site / billing address"
                      className="input-field"
                    />
                  </div>
                </div>
              </div>

              {/* Card 2: Quote Details & Meta */}
              <div className="bg-white border border-[var(--ui-border)] p-4 rounded-xl space-y-4 shadow-sm text-left">
                <div className="flex items-center gap-1.5 border-b border-zinc-150 pb-2 mb-1">
                  <span className="text-[10px] font-extrabold text-[var(--ui-accent, #B8933E)] uppercase tracking-wider">Quote Details</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="form-group mb-0">
                    <label className="input-label">Estimate Number</label>
                    <input 
                      type="text"
                      value={activeQuote.quote_number}
                      onChange={(e) => updateQuoteField('quote_number', e.target.value)}
                      className="input-field font-mono"
                    />
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">Subject / Purpose of Quote</label>
                    <input 
                      type="text"
                      value={activeQuote.reference || ''}
                      onChange={(e) => updateQuoteField('reference', e.target.value)}
                      placeholder="e.g. Hardware Only, Full Execution, Phase 1"
                      className="input-field"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="form-group mb-0">
                    <label className="input-label">Date</label>
                    <input 
                      type="date"
                      value={getIsoDate(activeQuote.date)}
                      onChange={(e) => updateQuoteField('date', e.target.value)}
                      className="input-field cursor-pointer"
                    />
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">Validity</label>
                    <input 
                      type="text"
                      value={activeQuote.validity}
                      onChange={(e) => updateQuoteField('validity', e.target.value)}
                      className="input-field"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="form-group mb-0">
                    <label className="input-label">Status</label>
                    <select
                      value={activeQuote.status}
                      onChange={(e) => updateQuoteField('status', e.target.value)}
                      className="input-field cursor-pointer"
                    >
                      <option value="Draft">Draft</option>
                      <option value="Sent">Sent</option>
                      <option value="Approved">Approved</option>
                      <option value="Declined">Declined</option>
                    </select>
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">Adjustment (₹)</label>
                    <input 
                      type="number"
                      value={activeQuote.adjustment}
                      onChange={(e) => updateQuoteField('adjustment', parseFloat(e.target.value) || 0)}
                      className="input-field font-mono"
                    />
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">Discount %</label>
                    <input 
                      type="number"
                      value={activeQuote.quote_discount_pct || activeQuote.quoteDiscountPct || 0}
                      onChange={(e) => updateQuoteField('quote_discount_pct', parseFloat(e.target.value) || 0)}
                      placeholder="0"
                      className="input-field font-mono"
                    />
                  </div>
                </div>

                {/* GST Rate, GST Type & Discount % Visibility */}
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--ui-border)]">
                  <div className="form-group mb-0">
                    <label className="input-label">GST Rate (%)</label>
                    <select
                      value={activeQuote.gst_rate !== undefined && activeQuote.gst_rate !== null ? activeQuote.gst_rate : 18}
                      onChange={(e) => updateQuoteField('gst_rate', parseFloat(e.target.value))}
                      className="input-field cursor-pointer"
                    >
                      <option value={18}>18% GST</option>
                      <option value={12}>12% GST</option>
                      <option value={5}>5% GST</option>
                      <option value={0}>0% / Exempt</option>
                    </select>
                  </div>
                  <div className="form-group mb-0">
                    <label className="input-label">GST Display</label>
                    <select
                      value={activeQuote.gst_type || 'igst'}
                      onChange={(e) => updateQuoteField('gst_type', e.target.value)}
                      className="input-field cursor-pointer"
                    >
                      <option value="igst">IGST (Single Line)</option>
                      <option value="cgst_sgst">CGST + SGST (Split)</option>
                    </select>
                  </div>
                </div>

                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontSize: '11px',
                  color: '#3C4A6B',
                  fontWeight: 600,
                  cursor: 'pointer',
                  paddingTop: '2px'
                }}>
                  <input
                    type="checkbox"
                    checked={Boolean(activeQuote.show_discount_pct)}
                    onChange={(e) => updateQuoteField('show_discount_pct', e.target.checked)}
                    style={{ cursor: 'pointer', width: 'auto' }}
                  />
                  Show discount % in PDF (off = shows ₹ amount only)
                </label>
              </div>

              {/* Card 3: Executive Summary (AI) */}
              <div className="bg-white border border-[var(--ui-border)] p-4 rounded-xl space-y-2.5 shadow-sm text-left">
                <div className="flex justify-between items-center mb-1">
                  <label className="input-label mb-0" style={{ fontSize: '10px', fontWeight: '800', color: 'var(--ui-text-muted)', textTransform: 'uppercase', letterSpacing: '0.02em' }}>Executive Summary</label>
                  <button
                    type="button"
                    onClick={handleGenerateSummary}
                    disabled={generatingSummary}
                    className="btn-outline"
                    style={{
                      borderRadius: '20px',
                      padding: '4px 10.5px',
                      fontSize: '10px',
                      fontWeight: '700',
                      height: 'auto',
                      width: 'auto'
                    }}
                  >
                    {generatingSummary ? 'Generating...' : '✨ AI Generate'}
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {[
                    { mode: 'bullet', label: '• Bullet' },
                    { mode: 'number', label: '1. List' },
                    { mode: 'bold', label: 'B Bold' }
                  ].map((fmt) => (
                    <button
                      key={fmt.mode}
                      type="button"
                      onClick={() => applyTextFormat('execSummaryInput', activeQuote.desc, (v) => updateQuoteField('desc', v), fmt.mode)}
                      style={{
                        fontSize: '10px',
                        fontWeight: fmt.mode === 'bold' ? '800' : '600',
                        padding: '3px 8px',
                        borderRadius: '5px',
                        border: '1px solid var(--ui-border)',
                        background: '#FAF9F6',
                        color: '#3C4A6B',
                        cursor: 'pointer'
                      }}
                    >
                      {fmt.label}
                    </button>
                  ))}
                </div>
                <textarea
                  id="execSummaryInput"
                  rows="5"
                  value={activeQuote.desc || ''}
                  onChange={(e) => updateQuoteField('desc', e.target.value)}
                  onPaste={(e) => handleSmartPaste(e, activeQuote.desc, (v) => updateQuoteField('desc', v))}
                  placeholder="Summarize the scope of work... Paste directly from ChatGPT, Claude, Gemini, Word, or Google Docs!"
                  className="input-field font-sans"
                  style={{ padding: '8px 10px', fontSize: '11.5px', lineHeight: '1.5', minHeight: '110px', resize: 'vertical' }}
                />
                <span style={{ fontSize: '9.5px', color: 'var(--ui-text-muted)', display: 'block' }}>
                  Preserves paragraphs, line gaps, bullets (• / - / *), numbered lists &amp; **bold** in Preview and PDF.
                </span>
              </div>

              {/* Items List Section */}
              <div className="border-t border-[var(--ui-border)] pt-4 mt-2">
                <div className="flex justify-between items-center mb-3">
                  <span className="text-xs font-bold text-[var(--ui-accent)] uppercase tracking-wider">Line Items List ({activeQuote.items?.length || 0})</span>
                  <button
                    type="button"
                    onClick={() => handleAddItem()}
                    className="btn-outline"
                    style={{ padding: '6px 12px', fontSize: '11px', height: 'auto', width: 'auto' }}
                  >
                    + Add Custom Item
                  </button>
                </div>
 
                {/* Predefined select catalog shortcut */}
                <div className="bg-white border border-[var(--ui-border)] p-2.5 rounded-xl mb-3 flex gap-2 items-center shadow-sm">
                  <select
                    id="catalogSelector"
                    className="input-field cursor-pointer py-1 text-xs"
                    style={{ height: '32px', padding: '4px 8px' }}
                  >
                    {settings.predefinedProducts.map((p, idx) => (
                      <option key={idx} value={idx}>{p.name} (₹{p.rate})</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = document.getElementById('catalogSelector').value;
                      const product = settings.predefinedProducts[idx];
                      if (product) handleAddItem(product);
                    }}
                    className="btn"
                    style={{
                      height: '32px',
                      width: 'auto',
                      padding: '0 14px',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    + Add
                  </button>
                </div>

                <div className="space-y-3.5">
                  {activeQuote.items?.map((item, idx) => (
                    <div className="item-edit-row" key={idx}>
                      <div className="flex items-center justify-between border-b border-[var(--ui-border)] pb-2 mb-2">
                        <span className="font-mono text-xs font-bold text-[var(--ui-accent)]">Item {String(idx+1).padStart(2, '0')}</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleMoveItem(idx, 'up')}
                            className="p-1 hover:bg-zinc-200 text-zinc-600 rounded"
                          >
                            <ChevronUp size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveItem(idx, 'down')}
                            className="p-1 hover:bg-zinc-200 text-zinc-600 rounded"
                          >
                            <ChevronDown size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="p-1 hover:bg-zinc-200 text-rose-500 rounded"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div className="form-group mb-2">
                          <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Item Name</label>
                          <input 
                            type="text"
                            value={item.name}
                            onChange={(e) => handleUpdateItem(idx, 'name', e.target.value)}
                            className="input-field font-semibold"
                            style={{ padding: '6px 10px', fontSize: '11.5px' }}
                          />
                        </div>

                        <div className="grid grid-cols-4 gap-2 mb-2">
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Qty</label>
                            <input 
                              type="number"
                              value={item.qty}
                              onChange={(e) => handleUpdateItem(idx, 'qty', parseFloat(e.target.value) || 0)}
                              className="input-field text-center font-mono"
                              style={{ padding: '6px 8px', fontSize: '11.5px' }}
                            />
                          </div>
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Unit</label>
                            <input 
                              type="text"
                              value={item.unit}
                              onChange={(e) => handleUpdateItem(idx, 'unit', e.target.value)}
                              className="input-field text-center"
                              style={{ padding: '6px 8px', fontSize: '11.5px' }}
                            />
                          </div>
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Rate (₹)</label>
                            <input 
                              type="number"
                              value={item.rate}
                              onChange={(e) => handleUpdateItem(idx, 'rate', parseFloat(e.target.value) || 0)}
                              className="input-field text-center font-mono"
                              style={{ padding: '6px 8px', fontSize: '11.5px' }}
                            />
                          </div>
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Disc %</label>
                            <input 
                              type="number"
                              value={item.discount || 0}
                              onChange={(e) => handleUpdateItem(idx, 'discount', parseFloat(e.target.value) || 0)}
                              className="input-field text-center font-mono"
                              style={{ padding: '6px 8px', fontSize: '11.5px' }}
                              placeholder="0"
                            />
                          </div>
                        </div>

                        <div className="form-group mb-2">
                          <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Specs (comma separated)</label>
                          <input 
                            type="text"
                            value={item.specs?.join(', ')}
                            onChange={(e) => handleUpdateItemSpecs(idx, e.target.value)}
                            className="input-field"
                            style={{ padding: '6px 10px', fontSize: '11px' }}
                          />
                        </div>

                        <div className="form-group mb-2">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: 0 }}>Short Description</label>
                            <div style={{ display: 'flex', gap: '3px' }}>
                              {[
                                { mode: 'bullet', label: '•' },
                                { mode: 'number', label: '1.' },
                                { mode: 'bold', label: 'B' }
                              ].map((fmt) => (
                                <button
                                  key={fmt.mode}
                                  type="button"
                                  title={fmt.mode === 'bullet' ? 'Insert bullet' : fmt.mode === 'number' ? 'Insert numbered list' : 'Bold (**text**)'}
                                  onClick={() => applyTextFormat(`itemDescInput_${idx}`, item.desc, (v) => handleUpdateItem(idx, 'desc', v), fmt.mode)}
                                  style={{
                                    fontSize: '9.5px',
                                    fontWeight: fmt.mode === 'bold' ? '800' : '600',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid var(--ui-border)',
                                    background: '#FAF9F6',
                                    color: '#3C4A6B',
                                    cursor: 'pointer',
                                    lineHeight: '14px'
                                  }}
                                >
                                  {fmt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <textarea 
                            id={`itemDescInput_${idx}`}
                            rows="3"
                            value={item.desc}
                            onChange={(e) => handleUpdateItem(idx, 'desc', e.target.value)}
                            onPaste={(e) => handleSmartPaste(e, item.desc, (v) => handleUpdateItem(idx, 'desc', v))}
                            placeholder="Paste directly from ChatGPT, Claude, Gemini, Word, or Google Docs..."
                            className="input-field font-sans"
                            style={{ padding: '6px 10px', fontSize: '11px', lineHeight: '1.5', minHeight: '72px', resize: 'vertical' }}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2 mb-2">
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Client Spec (Comparison)</label>
                            <input 
                              type="text"
                              value={item.client_spec || ''}
                              onChange={(e) => handleUpdateItem(idx, 'client_spec', e.target.value)}
                              placeholder="e.g. Standard 10mm glass"
                              className="input-field"
                              style={{ padding: '6px 8px', fontSize: '11px' }}
                            />
                          </div>
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Our Proposed Spec (Comparison)</label>
                            <input 
                              type="text"
                              value={item.proposed_spec || item.our_offer || ''}
                              onChange={(e) => {
                                handleUpdateItem(idx, 'proposed_spec', e.target.value);
                                handleUpdateItem(idx, 'our_offer', e.target.value);
                              }}
                              placeholder="e.g. Saint-Gobain 10mm Toughened"
                              className="input-field"
                              style={{ padding: '6px 8px', fontSize: '11px' }}
                            />
                          </div>
                        </div>

                        {/* Upgrade Summary (AI Generated) */}
                        <div className="grid grid-cols-[1fr_80px] gap-2 items-end mb-2">
                          <div className="form-group mb-0">
                            <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Upgrade Summary (AI Generated)</label>
                            <input 
                              type="text"
                              value={item.upgrade_summary || ''}
                              onChange={(e) => handleUpdateItem(idx, 'upgrade_summary', e.target.value)}
                              placeholder="e.g. Upgraded to premium Saint-Gobain toughened glass for safety"
                              className="input-field"
                              style={{ padding: '6px 8px', fontSize: '11px' }}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleGenerateUpgradeSummary(idx)}
                            disabled={generatingUpgradeIdx === idx}
                            className="btn-outline py-1 text-[10px]"
                            style={{ height: '28px', padding: '0 4px', fontSize: '9px' }}
                          >
                            {generatingUpgradeIdx === idx ? 'Gen...' : '✨ AI Upgrade'}
                          </button>
                        </div>

                        <div className="form-group mb-2">
                          <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Hardware details (optional)</label>
                          <input 
                            type="text"
                            value={item.hardware || ''}
                            onChange={(e) => handleUpdateItem(idx, 'hardware', e.target.value)}
                            placeholder="e.g. A1 Kit · B3 Track · Silicone Clear"
                            className="input-field"
                            style={{ padding: '6px 10px', fontSize: '11px' }}
                          />
                        </div>

                        {/* Dimensions tag list */}
                        <div className="form-group mb-0">
                          <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Dimensions / Sizes</label>
                          {item.sizes && item.sizes.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mb-2">
                              {item.sizes.map((sz, szIdx) => (
                                <span 
                                  key={szIdx} 
                                  className="inline-flex items-center gap-1.5 bg-zinc-200 border border-zinc-300 text-zinc-800 px-2 py-0.5 rounded text-[10px] font-mono"
                                >
                                  {sz}
                                  <button 
                                    type="button" 
                                    onClick={() => handleRemoveSizeFromItem(idx, szIdx)}
                                    className="text-rose-600 hover:text-red-700 font-bold"
                                  >
                                    &times;
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}

                          {activeSizeItemIdx === idx ? (
                            <div className="grid grid-cols-[1fr_1fr_60px_40px] gap-1 items-center bg-zinc-50 p-2 rounded border border-zinc-200">
                              <input 
                                type="number" 
                                placeholder="W" 
                                value={sizeW}
                                onChange={(e) => setSizeW(e.target.value)}
                                className="input-field text-center font-mono"
                                style={{ padding: '4px 6px', fontSize: '10.5px' }}
                              />
                              <input 
                                type="number" 
                                placeholder="H" 
                                value={sizeH}
                                onChange={(e) => setSizeH(e.target.value)}
                                className="input-field text-center font-mono"
                                style={{ padding: '4px 6px', fontSize: '10.5px' }}
                              />
                              <select
                                value={sizeUnit}
                                onChange={(e) => setSizeUnit(e.target.value)}
                                className="input-field cursor-pointer"
                                style={{ padding: '4px 6px', fontSize: '10.5px' }}
                              >
                                <option value="mm">mm</option>
                                <option value="inches">inch</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleAddSizeToItem(idx)}
                                className="p-1 bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-hover)] text-white rounded flex justify-center items-center h-[26px]"
                              >
                                <CheckCircle size={12} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setSizeW('');
                                setSizeH('');
                                setActiveSizeItemIdx(idx);
                              }}
                              className="text-[10px] text-[var(--ui-accent)] hover:underline font-semibold block"
                            >
                              + Add Size Tag
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment Schedule Settings */}
              <div style={{
                borderTop: '1px solid var(--border)',
                paddingTop: '16px',
                marginTop: '16px'
              }}>
                {/* Section header row */}
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '10px'
                }}>
                  <span style={{
                    fontFamily: 'Plus Jakarta Sans, sans-serif',
                    fontSize: '11px',
                    fontWeight: '600',
                    textTransform: 'uppercase',
                    letterSpacing: '0.10em',
                    color: 'var(--navy)'
                  }}>
                    Payment Schedule
                  </span>
                  {(() => {
                    const totalPct = (activeQuote.payment_schedule || []).reduce((s, m) => s + (parseFloat(m.pct) || 0), 0);
                    const ok = Math.abs(totalPct - 100) < 0.01;
                    return (
                      <span style={{
                        fontSize: '9.5px',
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: '10px',
                        background: ok ? '#ECFDF5' : '#FFFBEB',
                        color: ok ? '#047857' : '#B45309',
                        border: `1px solid ${ok ? '#A7F3D0' : '#FDE68A'}`
                      }}>
                        Total: {Math.round(totalPct * 100) / 100}%
                      </span>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={handleAddMilestone}
                    style={{
                      fontFamily: 'Inter, sans-serif',
                      fontSize: '11px',
                      fontWeight: '500',
                      color: 'var(--steel)',
                      background: 'var(--steel-pale)',
                      border: '1px solid rgba(58,97,134,0.2)',
                      padding: '4px 10px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px'
                    }}
                  >
                    + Add
                  </button>
                </div>

                {/* Section content */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {activeQuote.payment_schedule?.map((ms, idx) => (
                    <div key={idx} style={{
                      display: 'grid',
                      gridTemplateColumns: '60px 1fr 28px',
                      gap: '6px',
                      alignItems: 'center'
                    }}>
                      <input
                        type="number"
                        placeholder="%"
                        value={ms.pct}
                        onChange={(e) => handleMilestoneChange(idx, 'pct', e.target.value)}
                        style={{
                          fontFamily: 'JetBrains Mono, monospace',
                          fontSize: '13px',
                          fontWeight: '600',
                          color: 'var(--navy)',
                          background: 'var(--steel-pale)',
                          border: '1px solid rgba(58,97,134,0.2)',
                          padding: '7px 10px',
                          textAlign: 'center'
                        }}
                      />
                      <input
                        type="text"
                        placeholder="Milestone description..."
                        value={ms.milestone}
                        onChange={(e) => handleMilestoneChange(idx, 'milestone', e.target.value)}
                        style={{
                          fontFamily: 'Inter, sans-serif',
                          fontSize: '12px',
                          color: 'var(--text)',
                          background: 'var(--white)',
                          border: '1px solid var(--border)',
                          padding: '7px 10px'
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveMilestone(idx)}
                        style={{
                          color: 'var(--red)',
                          background: 'transparent',
                          border: 'none',
                          fontSize: '16px',
                          cursor: 'pointer',
                          lineHeight: 1
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Timeline Steps (Visible only in proposal layout) */}
              {activeQuote.format === 'proposal' && (
                <div style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: '16px',
                  marginTop: '16px'
                }}>
                  {/* Section header row */}
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '10px'
                  }}>
                    <span style={{
                      fontFamily: 'Plus Jakarta Sans, sans-serif',
                      fontSize: '11px',
                      fontWeight: '600',
                      textTransform: 'uppercase',
                      letterSpacing: '0.10em',
                      color: 'var(--navy)'
                    }}>
                      Project Timeline
                    </span>
                    <button
                      type="button"
                      onClick={handleAddTimelineStep}
                      style={{
                        fontFamily: 'Inter, sans-serif',
                        fontSize: '11px',
                        fontWeight: '500',
                        color: 'var(--steel)',
                        background: 'var(--steel-pale)',
                        border: '1px solid rgba(58,97,134,0.2)',
                        padding: '4px 10px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      + Add
                    </button>
                  </div>

                  {/* Section content */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {activeQuote.timeline_steps?.map((step, idx) => (
                      <div key={idx} style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 28px',
                        gap: '6px',
                        alignItems: 'center'
                      }}>
                        <input
                          type="text"
                          placeholder="Timeline step details..."
                          value={step}
                          onChange={(e) => handleTimelineChange(idx, e.target.value)}
                          style={{
                            fontFamily: 'Inter, sans-serif',
                            fontSize: '12px',
                            color: 'var(--text)',
                            background: 'var(--white)',
                            border: '1px solid var(--border)',
                            padding: '7px 10px'
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveTimelineStep(idx)}
                          style={{
                            color: 'var(--red)',
                            background: 'transparent',
                            border: 'none',
                            fontSize: '16px',
                            cursor: 'pointer',
                            lineHeight: 1
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Care Notes */}
              <div style={{
                borderTop: '1px solid var(--border)',
                paddingTop: '16px',
                marginTop: '16px'
              }}>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '10px'
                }}>
                  <span style={{
                    fontFamily: 'Plus Jakarta Sans, sans-serif',
                    fontSize: '11px',
                    fontWeight: '600',
                    textTransform: 'uppercase',
                    letterSpacing: '0.10em',
                    color: 'var(--navy)'
                  }}>
                    Care Notes
                  </span>
                </div>
                <textarea
                  placeholder="One entry per line..."
                  value={activeQuote.notes?.join('\n')}
                  onChange={(e) => handleTextareaListChange('notes', e.target.value)}
                  style={{
                    width: '100%',
                    minHeight: '80px',
                    fontFamily: 'Inter, sans-serif',
                    fontSize: '12px',
                    color: 'var(--text)',
                    background: 'var(--white)',
                    border: '1px solid var(--border)',
                    padding: '10px 12px',
                    resize: 'vertical',
                    outline: 'none',
                    lineHeight: '1.6'
                  }}
                />
              </div>

              {/* Terms & Conditions */}
              <div style={{
                borderTop: '1px solid var(--border)',
                paddingTop: '16px',
                marginTop: '16px'
              }}>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '10px'
                }}>
                  <span style={{
                    fontFamily: 'Plus Jakarta Sans, sans-serif',
                    fontSize: '11px',
                    fontWeight: '600',
                    textTransform: 'uppercase',
                    letterSpacing: '0.10em',
                    color: 'var(--navy)'
                  }}>
                    Terms &amp; Conditions
                  </span>
                </div>
                <textarea
                  placeholder="One entry per line..."
                  value={activeQuote.terms?.join('\n')}
                  onChange={(e) => handleTextareaListChange('terms', e.target.value)}
                  style={{
                    width: '100%',
                    minHeight: '80px',
                    fontFamily: 'Inter, sans-serif',
                    fontSize: '12px',
                    color: 'var(--text)',
                    background: 'var(--white)',
                    border: '1px solid var(--border)',
                    padding: '10px 12px',
                    resize: 'vertical',
                    outline: 'none',
                    lineHeight: '1.6'
                  }}
                />
              </div>
            </>
          )}
        </div>
      </div>
    )}

        {/* PANEL: HISTORY / DASHBOARD */}
        {activeTab === 'history' && (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden animate-fade-in">
            <div className="panel-header">
              <h2><span>Quotes</span> Log</h2>
              <p>Select, duplicate, or delete historical quote records.</p>
            </div>
            
            <div className="panel-body overflow-y-auto sub-panel-content">
              <Dashboard 
                quotes={quotes}
                clients={clients}
                previewQuote={previewQuote}
                onPreviewQuote={(q) => setPreviewQuote(q)}
                onEditQuote={(q) => {
                  setActiveQuote({ ...q });
                  setIsDirty(false);
                  setPreviewQuote(null);
                  setActiveTab('form');
                }}
                onDuplicateQuote={handleDuplicateQuote}
                onDeleteQuote={handleDeleteQuote}
                onCreateNewQuote={handleResetQuote}
                onToggleStatus={handleToggleQuoteStatus}
                onPushToProjects={handlePushToProjects}
                pushedEstimateNos={pushedEstimateNos}
                onViewSettings={() => openSettings('defaults')}
                onViewClients={() => setActiveTab('clients')}
                isAdmin={isAdmin}
                canDelete={canDeleteQuotes}
              />
            </div>
          </div>
        )}

        {/* PANEL: CLIENTS CRM */}
        {activeTab === 'clients' && (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden animate-fade-in">
            <div className="panel-header">
              <h2><span>Clients</span> Registry</h2>
              <p>Select contacts to pre-fill billing headers.</p>
            </div>
            
            {/* No panel-body wrapper — Clients manages its own scroll layout */}
            <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <Clients 
                clients={clients}
                onSaveClient={handleSaveClientCRM}
                onDeleteClient={handleDeleteClientCRM}
                onBack={() => setActiveTab('form')}
                isAdmin={isAdmin}
                canDelete={canDeleteQuotes}
              />
            </div>
          </div>
        )}

      </div>
      )}

      {/* SETTINGS MODAL DIALOG (Centered pop-up over softly blurred backdrop) */}
      {showSettingsModal && isAdmin && (
        <Settings
          settings={settings}
          onSaveSettings={handleSaveSettingsConfig}
          onClose={() => setShowSettingsModal(false)}
          initialTab={settingsModalTab}
          currentUserEmail={userEmail}
          isAdmin={isAdmin}
          isSuperAdmin={isSuperAdmin}
          quotes={quotes}
          clients={clients}
          onDataRestored={loadData}
          onLogout={async () => {
            if (isDirty) {
              const confirmLeave = window.confirm("You have unsaved changes in your active quote. If you log out, you will lose your unsaved edits. Are you sure you want to proceed?");
              if (!confirmLeave) return;
            }
            setShowSettingsModal(false);
            await forceLogout();
            setSession(null);
            setIsOfflineMode(false);
          }}
        />
      )}

      {/* 3. RIGHT PREVIEW PANE (Flex fill, viewport preview canvas) */}
      <div className="preview-pane">
        
        {/* Document Format Controls Toolbar */}
        {!isPrinting && (
          <div className="preview-toolbar no-print">
            <div className="format-toggle">
              <button
                onClick={() => updateQuoteField('format', 'estimate')}
                className={`toggle-btn ${(previewQuote || activeQuote).format === 'estimate' ? 'active' : ''}`}
              >
                Premium Estimate
              </button>
              <button
                onClick={() => updateQuoteField('format', 'proposal')}
                className={`toggle-btn ${(previewQuote || activeQuote).format === 'proposal' ? 'active' : ''}`}
              >
                Project Proposal
              </button>
            </div>
          </div>
        )}

        {/* Live Preview Canvas */}
        <div className="w-full pb-28 flex justify-center">
          <DocumentPreview quote={previewQuote || activeQuote} settings={settings} clients={clients} />
        </div>

        {/* Bottom bar: Share (trackable link + WA + Email) + Print / Save PDF */}
        {!isPrinting && (
          <div className="bottom-print-bar no-print" style={{ gap: '10px' }}>
            {(() => {
              const target = previewQuote || activeQuote;
              return (
                <div style={{ position: 'relative', display: 'flex', width: '100%', maxWidth: '820px', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={handleOpenShareMenu}
                    style={{
                      background: '#FFFFFF',
                      color: '#12213F',
                      border: '1.5px solid #D6C49A',
                      padding: '14px 20px',
                      fontFamily: 'Inter, sans-serif',
                      fontSize: '12px',
                      fontWeight: '700',
                      textTransform: 'uppercase',
                      letterSpacing: '0.07em',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '7px',
                      borderRadius: '8px',
                      whiteSpace: 'nowrap',
                      boxShadow: '0 2px 8px rgba(18,33,63,0.06)'
                    }}
                  >
                    <Share2 size={14} style={{ color: '#B8933E' }} /> Share &amp; Track
                  </button>

                  {showShareMenu && (
                    <div style={{
                      position: 'absolute',
                      bottom: 'calc(100% + 12px)',
                      left: 0,
                      width: '360px',
                      maxWidth: '92vw',
                      background: '#FFFFFF',
                      border: '1px solid #EAE5D8',
                      borderRadius: '14px',
                      boxShadow: '0 16px 48px rgba(13,27,51,0.22)',
                      padding: '16px',
                      zIndex: 999,
                      textAlign: 'left',
                      fontFamily: 'Inter, sans-serif'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                        <div>
                          <div style={{ fontSize: '12px', fontWeight: 800, color: '#12213F' }}>Share Quote</div>
                          <div style={{ fontSize: '10px', color: '#6B7280' }}>{target.quote_number || 'Draft'} · {target.client_name || 'No client'}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowShareMenu(false)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6B7280', padding: '2px' }}
                        >
                          <X size={15} />
                        </button>
                      </div>

                      {shareState.loading ? (
                        <div style={{ fontSize: '11.5px', color: '#6B7280', padding: '10px 0' }}>
                          Generating trackable quote link…
                        </div>
                      ) : shareState.url ? (
                        <div style={{
                          background: '#FAF9F6',
                          border: '1px solid #EAE5D8',
                          borderRadius: '8px',
                          padding: '9px 10px',
                          marginBottom: '12px'
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                            <span style={{ fontSize: '9px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6B7280' }}>
                              Trackable Link
                            </span>
                            <span style={{
                              fontSize: '9.5px',
                              fontWeight: 700,
                              color: (shareState.view_count || 0) > 0 ? '#065F46' : '#6B7280',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px'
                            }}>
                              <Eye size={10} />
                              {(shareState.view_count || 0) > 0 ? `Viewed ${shareState.view_count}×` : 'Not opened yet'}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                            <input
                              type="text"
                              readOnly
                              value={shareState.url}
                              style={{
                                flex: 1,
                                fontSize: '10.5px',
                                fontFamily: 'JetBrains Mono, monospace',
                                padding: '5px 7px',
                                borderRadius: '6px',
                                border: '1px solid #E2DFD8',
                                background: '#FFFFFF',
                                color: '#12213F',
                                minWidth: 0
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleCopyText(shareState.url, 'link')}
                              className="btn-outline"
                              style={{ width: 'auto', padding: '5px 9px', fontSize: '10.5px' }}
                            >
                              {shareState.copied === 'link' ? 'Copied!' : 'Copy'}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => window.open(`${shareState.url}&preview=1`, '_blank', 'noopener,noreferrer')}
                            style={{
                              marginTop: '6px',
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              fontSize: '10px',
                              fontWeight: 600,
                              color: '#B8933E',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                          >
                            <ExternalLink size={10} /> Preview client view (won't count as open)
                          </button>
                        </div>
                      ) : shareState.error ? (
                        <div style={{
                          background: '#FFFBEB',
                          border: '1px solid #FDE68A',
                          color: '#92400E',
                          fontSize: '10.5px',
                          borderRadius: '8px',
                          padding: '8px 10px',
                          marginBottom: '12px',
                          lineHeight: 1.4
                        }}>
                          {shareState.error}
                        </div>
                      ) : null}

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                        <button
                          type="button"
                          onClick={() => handleCopyText(buildShareMessage(target, shareState.url), 'msg')}
                          className="btn"
                          style={{ padding: '9px 12px', fontSize: '11.5px' }}
                        >
                          <Link2 size={13} />
                          {shareState.copied === 'msg' ? 'Message Copied! Paste in Opera / Gmail' : 'Copy Message + Link'}
                        </button>

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px' }}>
                          <button
                            type="button"
                            onClick={() => handleOpenWhatsApp(target, shareState.url)}
                            className="btn-outline"
                            style={{ width: '100%', padding: '8px 10px', fontSize: '11px', color: '#047857', borderColor: '#A7F3D0', background: '#ECFDF5' }}
                          >
                            <MessageCircle size={13} /> WhatsApp
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEmail(target, shareState.url)}
                            className="btn-outline"
                            style={{ width: '100%', padding: '8px 10px', fontSize: '11px' }}
                          >
                            <Mail size={13} /> New Email
                          </button>
                        </div>

                        {target.client_phone && (
                          <button
                            type="button"
                            onClick={() => handleCopyText(target.client_phone, 'phone')}
                            style={{
                              background: 'none',
                              border: 'none',
                              color: '#4B5563',
                              fontSize: '10.5px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              padding: '4px 0'
                            }}
                          >
                            {shareState.copied === 'phone' ? 'Phone copied!' : `Copy client phone: ${target.client_phone}`}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <button
                    onClick={handlePrint}
                    className="print-btn"
                    style={{ flex: 1, maxWidth: 'none' }}
                  >
                    <Printer size={14} /> Print / Save PDF
                  </button>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* 4. NEW QUOTE WIZARD DIALOG OVERLAY */}
      {showNewQuoteModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.55)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)',
          zIndex: 99999,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: '#FFFFFF',
            borderRadius: '16px',
            border: '1px solid #E2E2DE',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.15), 0 10px 10px -5px rgba(0, 0, 0, 0.08)',
            padding: '24px',
            maxWidth: '360px',
            width: '100%',
            fontFamily: 'Inter, sans-serif',
            textAlign: 'left'
          }}>
            <h3 style={{
              fontSize: '15px',
              fontWeight: '800',
              color: '#1A1A1A',
              marginBottom: '4px',
              fontFamily: 'Outfit, sans-serif',
              textAlign: 'center',
              textTransform: 'uppercase',
              letterSpacing: '0.02em'
            }}>New Quote Setup</h3>
            <p style={{
              fontSize: '11px',
              color: '#6B7280',
              marginBottom: '20px',
              textAlign: 'center'
            }}>Select your preferred project builder method.</p>
            
            <div style={{ marginBottom: '24px' }}>
              {/* Option 1: AI Assistant */}
              <label 
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '12px',
                  border: newQuoteOption === 'ai' ? '1.5px solid var(--ui-accent, #B8933E)' : '1px solid #E2E2DE',
                  borderRadius: '12px',
                  cursor: 'pointer',
                  backgroundColor: newQuoteOption === 'ai' ? '#FBF6EE' : '#FFFFFF',
                  transition: 'all 0.2s ease',
                  marginBottom: '10px'
                }}
                onClick={() => setNewQuoteOption('ai')}
              >
                <input 
                  type="radio" 
                  name="newQuoteMode" 
                  value="ai" 
                  checked={newQuoteOption === 'ai'} 
                  onChange={() => setNewQuoteOption('ai')}
                  style={{
                    width: '15px',
                    height: '15px',
                    accentColor: 'var(--ui-accent, #B8933E)',
                    cursor: 'pointer'
                  }}
                />
                <div>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#1A1A1A', display: 'block' }}>Build with AI Assistant</span>
                  <span style={{ fontSize: '10px', color: '#6B7280', display: 'block', marginTop: '2px', lineHeight: '1.3' }}>Parse BOQ texts and emails to auto-populate form</span>
                </div>
              </label>
              
              {/* Option 2: Build Yourself */}
              <label 
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '12px',
                  border: newQuoteOption === 'manual' ? '1.5px solid var(--ui-accent, #B8933E)' : '1px solid #E2E2DE',
                  borderRadius: '12px',
                  cursor: 'pointer',
                  backgroundColor: newQuoteOption === 'manual' ? '#FBF6EE' : '#FFFFFF',
                  transition: 'all 0.2s ease'
                }}
                onClick={() => setNewQuoteOption('manual')}
              >
                <input 
                  type="radio" 
                  name="newQuoteMode" 
                  value="manual" 
                  checked={newQuoteOption === 'manual'} 
                  onChange={() => setNewQuoteOption('manual')}
                  style={{
                    width: '15px',
                    height: '15px',
                    accentColor: 'var(--ui-accent, #B8933E)',
                    cursor: 'pointer'
                  }}
                />
                <div>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#1A1A1A', display: 'block' }}>Self Build / Build Manually</span>
                  <span style={{ fontSize: '10px', color: '#6B7280', display: 'block', marginTop: '2px', lineHeight: '1.3' }}>Fill out quotes, rates, and terms manually</span>
                </div>
              </label>
            </div>
            
            <div style={{ display: 'flex', gap: '8px' }}>
              <button 
                type="button" 
                onClick={() => setShowNewQuoteModal(false)}
                className="btn-outline"
                style={{ flex: 1, padding: '10px 0', justifyContent: 'center' }}
              >
                Cancel
              </button>
              <button 
                type="button" 
                onClick={() => {
                  if (newQuoteOption === 'ai') {
                    handleStartAIQuote();
                  } else {
                    handleStartManualQuote();
                  }
                }}
                className="btn"
                style={{ flex: 1, padding: '10px 0', justifyContent: 'center' }}
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PrintTip overlay JSX */}
      {showPrintTip && (
        <div className="no-print print-tip-overlay" style={{
          position: 'fixed',
          bottom: '80px',
          left: '50%',
          transform: 'translateX(-50%)',
          background: '#1B2B45',
          color: '#fff',
          padding: '12px 20px',
          fontSize: '12px',
          fontFamily: 'Inter, sans-serif',
          zIndex: 9999,
          textAlign: 'center',
          boxShadow: '0 4px 20px rgba(0,0,0,0.2)'
        }}>
          ⚠️ In the print dialog, uncheck <strong>"Headers and footers"</strong> to remove the URL from the PDF.
        </div>
      )}

    </div>
  );
}
