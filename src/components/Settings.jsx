import React, { useState, useEffect } from 'react';
import {
  Save, Database, Sparkles, Building2, Package, Trash2, Plus,
  AlertCircle, CheckCircle2, LogOut, RefreshCw, Upload, Shield, X, KeyRound
} from 'lucide-react';
import {
  testSupabaseConnection,
  restoreAllLocalDataBackup,
  exportLocalDataBackup,
  importLocalDataBackup,
  getTeamRoles,
  saveTeamRole,
  deleteTeamRole,
  SUPER_ADMIN_EMAIL,
  DEFAULT_SUPABASE_URL,
  DEFAULT_SUPABASE_ANON_KEY
} from '../utils/db';

export default function Settings({
  settings,
  onSaveSettings,
  currentUserEmail,
  isAdmin,
  isSuperAdmin,
  quotes = [],
  clients = [],
  onLogout,
  onDataRestored,
  onClose,
  initialTab = 'defaults'
}) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [localSettings, setLocalSettings] = useState({ ...settings });
  const isUserSuperAdmin = Boolean(isSuperAdmin || currentUserEmail?.toLowerCase() === SUPER_ADMIN_EMAIL);

  // Team Management states (backed by ai_team_roles — zero service_role key required!)
  const [teamUsers, setTeamUsers] = useState([]);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState('staff');
  const [creatingUser, setCreatingUser] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [teamError, setTeamError] = useState('');
  const [teamSuccess, setTeamSuccess] = useState('');

  // Connection states
  const [testingConnection, setTestingConnection] = useState(false);
  const [connStatus, setConnStatus] = useState(null);
  const [saveToast, setSaveToast] = useState('');

  useEffect(() => {
    setLocalSettings({ ...settings });
  }, [settings]);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  // Close modal on Escape key
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (activeTab === 'team') {
      fetchTeamUsers();
    }
  }, [activeTab]);

  const showToast = (msg) => {
    setSaveToast(msg);
    setTimeout(() => setSaveToast(''), 2600);
  };

  const fetchTeamUsers = async () => {
    setLoadingUsers(true);
    setTeamError('');
    try {
      const roles = await getTeamRoles();
      setTeamUsers(roles);
    } catch (e) {
      setTeamError(e.message || 'Could not load team directory.');
    } finally {
      setLoadingUsers(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    const cleanEmail = newUserEmail.trim().toLowerCase();
    if (!cleanEmail || !newUserPassword.trim()) {
      setTeamError('Please fill in both email and password.');
      return;
    }

    const url = localSettings.supabaseUrl?.trim() || DEFAULT_SUPABASE_URL;
    const anonKey = localSettings.supabaseAnonKey?.trim() || DEFAULT_SUPABASE_ANON_KEY;

    setCreatingUser(true);
    setTeamError('');
    setTeamSuccess('');
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const tempClient = createClient(url, anonKey, {
        auth: { persistSession: false }
      });
      const { error } = await tempClient.auth.signUp({
        email: cleanEmail,
        password: newUserPassword.trim(),
        options: {
          data: {
            role: newUserRole,
            force_password_reset: true
          }
        }
      });
      if (error) throw error;

      const savedRole = await saveTeamRole({
        email: cleanEmail,
        role: newUserRole,
        is_active: true,
        can_delete: newUserRole === 'admin',
        can_edit_settings: newUserRole === 'admin'
      });

      setTeamSuccess(
        savedRole._localOnly
          ? `Account created for ${cleanEmail}! (Role saved locally — run the one-time SQL snippet to enforce globally.)`
          : `Account for ${cleanEmail} created & permissions saved! They can sign in now.`
      );
      setNewUserEmail('');
      setNewUserPassword('');
      await fetchTeamUsers();
    } catch (e) {
      console.error(e);
      setTeamError(e.message || 'Failed to create user account.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleUpdateRoleField = async (userRow, patch) => {
    setTeamError('');
    setTeamSuccess('');
    try {
      const updated = { ...userRow, ...patch };
      const res = await saveTeamRole(updated);
      setTeamUsers(prev => prev.map(u => u.email?.toLowerCase() === updated.email?.toLowerCase() ? { ...u, ...updated } : u));
      setTeamSuccess(
        res._localOnly
          ? 'Permission updated locally.'
          : `Updated access for ${updated.email}.`
      );
    } catch (e) {
      setTeamError(e.message || 'Failed to update role.');
    }
  };

  const handleDeleteUser = async (userEmail) => {
    if (!confirm(`Remove ${userEmail} from the team directory? (You can also just uncheck "Active" to pause their access.)`)) return;
    setTeamError('');
    setTeamSuccess('');
    try {
      await deleteTeamRole(userEmail);
      setTeamUsers(prev => prev.filter(u => u.email?.toLowerCase() !== userEmail.toLowerCase()));
      setTeamSuccess(`${userEmail} removed from team directory.`);
    } catch (e) {
      setTeamError(e.message || 'Failed to remove user.');
    }
  };

  const handleImportBackup = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = importLocalDataBackup(json);
      if (onDataRestored) await onDataRestored();
      alert(`Backup imported!\n- Added ${res.addedQuotes} new quote(s) (file had ${res.totalQuotes})\n- Added ${res.addedClients} new client(s) (file had ${res.totalClients})\n\nUnsynced items will automatically sync to Supabase if you are signed in.`);
    } catch (err) {
      console.error(err);
      alert('Failed to import backup: ' + (err.message || err));
    }
  };

  const handleSave = (newSettings = localSettings, message = 'Settings saved successfully!') => {
    onSaveSettings(newSettings);
    showToast(message);
  };

  const handleTestConnection = async () => {
    const url = localSettings.supabaseUrl?.trim();
    const key = localSettings.supabaseAnonKey?.trim();
    if (!url || !key) {
      setConnStatus({ success: false, message: 'Please enter both Supabase URL and Publishable/Anon Key.' });
      return;
    }
    setTestingConnection(true);
    setConnStatus(null);
    const result = await testSupabaseConnection(url, key);
    setTestingConnection(false);
    setConnStatus(result);
  };

  // Logo Upload handlers
  const handleLogoUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const updated = { ...localSettings, companyLogo: event.target.result };
      setLocalSettings(updated);
      handleSave(updated, 'Company logo updated!');
    };
    reader.readAsDataURL(file);
  };

  const handleResetLogo = () => {
    const updated = { ...localSettings, companyLogo: null };
    setLocalSettings(updated);
    handleSave(updated, 'Logo reset to default.');
  };

  // Predefined Products helpers
  const handleAddProduct = () => {
    const newProduct = {
      name: 'New Glass Series',
      specs: 'Saint Gobain, 10mm, Clear',
      desc: 'Standard specifications glass product.',
      rate: 500,
      unit: 'sqft'
    };
    setLocalSettings(prev => ({
      ...prev,
      predefinedProducts: [...(prev.predefinedProducts || []), newProduct]
    }));
  };

  const handleProductChange = (index, field, val) => {
    const list = [...(localSettings.predefinedProducts || [])];
    list[index] = { ...list[index], [field]: val };
    setLocalSettings({ ...localSettings, predefinedProducts: list });
  };

  const handleDeleteProduct = (index) => {
    const list = (localSettings.predefinedProducts || []).filter((_, i) => i !== index);
    setLocalSettings({ ...localSettings, predefinedProducts: list });
  };

  const handleInputChange = (field, val) => {
    setLocalSettings(prev => ({ ...prev, [field]: val }));
  };

  const handleBankChange = (field, val) => {
    setLocalSettings(prev => ({
      ...prev,
      bankDetails: {
        ...(prev.bankDetails || {}),
        [field]: val
      }
    }));
  };

  const handleTextareaListChange = (field, textVal) => {
    const list = textVal.split('\n').filter(t => t.trim() !== '');
    setLocalSettings(prev => ({ ...prev, [field]: list }));
  };

  const hasAnyAIKey = Boolean(
    localSettings.geminiApiKey?.trim() ||
    localSettings.openaiApiKey?.trim() ||
    localSettings.anthropicApiKey?.trim() ||
    localSettings.xaiApiKey?.trim()
  );

  const navItems = [
    { key: 'defaults', label: 'Company & Defaults', desc: 'Logo, bank details, notes', icon: Building2 },
    { key: 'gemini', label: 'AI Keys', desc: 'Gemini, OpenAI, Claude, Grok', icon: Sparkles, status: hasAnyAIKey ? 'ok' : 'warn' },
    { key: 'products', label: 'Product Catalog', desc: `${(localSettings.predefinedProducts || []).length} saved items`, icon: Package },
    { key: 'supabase', label: 'Database & Backup', desc: 'Cloud sync & JSON backup', icon: Database },
    ...(isUserSuperAdmin ? [{ key: 'team', label: 'Team Directory', desc: 'Roles & access control', icon: Shield }] : [])
  ];

  const showStickySave = ['defaults', 'gemini', 'products', 'supabase'].includes(activeTab);

  return (
    <div
      className="no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(13, 27, 51, 0.52)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        boxSizing: 'border-box',
        fontFamily: 'Inter, sans-serif'
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        style={{
          width: '100%',
          maxWidth: '940px',
          height: 'min(86vh, 720px)',
          background: '#FAF9F6',
          borderRadius: '16px',
          boxShadow: '0 24px 80px rgba(13, 27, 51, 0.38)',
          border: '1px solid #E6E3DA',
          overflow: 'hidden',
          display: 'grid',
          gridTemplateColumns: '240px 1fr',
          textAlign: 'left'
        }}
      >
        {/* LEFT NAVIGATION COLUMN */}
        <div style={{
          background: '#0D1B33',
          color: '#FFFFFF',
          display: 'flex',
          flexDirection: 'column',
          padding: '22px 14px 16px',
          minHeight: 0
        }}>
          {/* Header Brand */}
          <div style={{ padding: '0 10px 18px', borderBottom: '1px solid rgba(255,255,255,0.08)', marginBottom: '14px' }}>
            <div style={{
              fontFamily: 'Plus Jakarta Sans, sans-serif',
              fontSize: '16px',
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.01em'
            }}>
              Settings
            </div>
            <div style={{ fontSize: '10.5px', color: '#8D9BBB', marginTop: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {currentUserEmail || 'Local Workspace'}
            </div>
            {isUserSuperAdmin && (
              <span style={{
                display: 'inline-block',
                marginTop: '8px',
                fontSize: '9px',
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: '#E9D6A6',
                background: 'rgba(189,140,46,0.2)',
                border: '1px solid rgba(233,214,166,0.35)',
                padding: '2px 8px',
                borderRadius: '100px'
              }}>
                Super Admin
              </span>
            )}
          </div>

          {/* Menu Items */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, overflowY: 'auto' }}>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: active ? '1px solid rgba(233,214,166,0.35)' : '1px solid transparent',
                    background: active ? 'linear-gradient(135deg, rgba(185,138,46,0.25) 0%, rgba(185,138,46,0.12) 100%)' : 'transparent',
                    color: active ? '#FFFFFF' : '#B9C2D6',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <Icon size={16} style={{ color: active ? '#E9D6A6' : '#8D9BBB', flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '12px', fontWeight: active ? 700 : 500, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                      {item.status && (
                        <span
                          title={item.status === 'ok' ? 'API key configured' : 'No API key saved'}
                          style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: item.status === 'ok' ? '#10B981' : '#F59E0B',
                            flexShrink: 0
                          }}
                        />
                      )}
                    </div>
                    <div style={{ fontSize: '9.5px', color: active ? '#D7DDEB' : '#6F7FA0', marginTop: '1px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Logout pinned at bottom */}
          {onLogout && (
            <div style={{ paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.08)', marginTop: '10px' }}>
              <button
                type="button"
                onClick={onLogout}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '7px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  border: '1px solid rgba(248,113,113,0.35)',
                  background: 'rgba(220,38,38,0.14)',
                  color: '#FCA5A5',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <LogOut size={14} /> Log Out
              </button>
            </div>
          )}
        </div>

        {/* RIGHT CONTENT COLUMN */}
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, background: '#FAF9F6' }}>
          {/* Top Bar */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '18px 26px',
            background: '#FFFFFF',
            borderBottom: '1px solid #EAE5D8',
            flexShrink: 0
          }}>
            <div>
              <h2 style={{
                margin: 0,
                fontFamily: 'Plus Jakarta Sans, sans-serif',
                fontSize: '17px',
                fontWeight: 800,
                color: '#12213F'
              }}>
                {navItems.find(n => n.key === activeTab)?.label || 'Settings'}
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '11.5px', color: '#6B7280' }}>
                {navItems.find(n => n.key === activeTab)?.desc}
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              {saveToast && (
                <span style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#065F46',
                  background: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  padding: '4px 10px',
                  borderRadius: '100px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}>
                  <CheckCircle2 size={13} /> {saveToast}
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                title="Close Settings (Esc)"
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '8px',
                  border: '1px solid #E2DFD8',
                  background: '#FAF9F6',
                  color: '#374151',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '22px 26px', minHeight: 0 }}>

            {/* TAB: COMPANY & DEFAULTS */}
            {activeTab === 'defaults' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                {/* Logo Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px' }}>
                    Company Logo &amp; Size
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '18px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <div style={{
                        background: '#0D1B33',
                        padding: '10px 14px',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minWidth: '120px',
                        minHeight: '54px'
                      }}>
                        <img
                          src={localSettings.companyLogo || "/quotes_logo.png"}
                          alt="Company Logo"
                          style={{ height: `${Math.min(localSettings.logoHeight || 40, 52)}px`, objectFit: 'contain', display: 'block' }}
                        />
                      </div>
                      <div>
                        <div style={{ fontSize: '12px', fontWeight: 600, color: '#12213F' }}>
                          {localSettings.companyLogo ? 'Custom Uploaded Logo' : 'Default Meaven Logo'}
                        </div>
                        <div style={{ fontSize: '10.5px', color: '#6B7280', marginTop: '2px' }}>
                          Transparent padding is auto-trimmed on quotes &amp; PDFs.
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      {localSettings.companyLogo && (
                        <button
                          type="button"
                          onClick={handleResetLogo}
                          style={{
                            padding: '7px 12px',
                            fontSize: '11px',
                            fontWeight: 600,
                            color: '#DC2626',
                            background: '#FEF2F2',
                            border: '1px solid #FECACA',
                            borderRadius: '7px',
                            cursor: 'pointer'
                          }}
                        >
                          Reset Default
                        </button>
                      )}
                      <label style={{
                        padding: '7px 14px',
                        fontSize: '11px',
                        fontWeight: 600,
                        color: '#FFFFFF',
                        background: '#1B2B45',
                        borderRadius: '7px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}>
                        <Upload size={13} /> Upload Logo
                        <input type="file" accept="image/*" onChange={handleLogoUpload} style={{ display: 'none' }} />
                      </label>
                    </div>
                  </div>

                  <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #F3F0E8' }}>
                    <label style={{ fontSize: '11px', color: '#4B5563', display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                      <span>Logo Height in PDF Header</span>
                      <span style={{ fontFamily: 'JetBrains Mono, monospace', color: '#12213F' }}>{localSettings.logoHeight || 40}px</span>
                    </label>
                    <input
                      type="range"
                      min={24}
                      max={80}
                      step={2}
                      value={localSettings.logoHeight || 40}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        const updated = { ...localSettings, logoHeight: val };
                        setLocalSettings(updated);
                        handleSave(updated, `Logo size set to ${val}px`);
                      }}
                      style={{ width: '100%', marginTop: '6px', accentColor: '#B8933E', cursor: 'pointer' }}
                    />
                  </div>
                </div>

                {/* Bank Details Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px' }}>
                    Bank Details &amp; GSTIN
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Account / Beneficiary Name</label>
                      <input type="text" value={localSettings.bankDetails?.name || ''} onChange={(e) => handleBankChange('name', e.target.value)} className="input-field" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Account Number</label>
                      <input type="text" value={localSettings.bankDetails?.accountNo || ''} onChange={(e) => handleBankChange('accountNo', e.target.value)} className="input-field font-mono" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">IFSC Code</label>
                      <input type="text" value={localSettings.bankDetails?.ifsc || ''} onChange={(e) => handleBankChange('ifsc', e.target.value)} className="input-field font-mono uppercase" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Bank &amp; Branch</label>
                      <input type="text" value={localSettings.bankDetails?.bankName || ''} onChange={(e) => handleBankChange('bankName', e.target.value)} className="input-field" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Company GSTIN</label>
                      <input type="text" value={localSettings.bankDetails?.gstin || ''} onChange={(e) => handleBankChange('gstin', e.target.value)} className="input-field font-mono uppercase" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Office Address</label>
                      <input type="text" value={localSettings.bankDetails?.address || ''} onChange={(e) => handleBankChange('address', e.target.value)} className="input-field" />
                    </div>
                  </div>
                </div>

                {/* Default Notes & Terms Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px' }}>
                    Default Quote Notes &amp; Terms (one per line)
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Default Care Notes</label>
                      <textarea
                        rows={5}
                        value={(localSettings.notes || []).join('\n')}
                        onChange={(e) => handleTextareaListChange('notes', e.target.value)}
                        className="input-field"
                        style={{ minHeight: '110px', resize: 'vertical', lineHeight: 1.5 }}
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Default Terms &amp; Conditions</label>
                      <textarea
                        rows={5}
                        value={(localSettings.terms || []).join('\n')}
                        onChange={(e) => handleTextareaListChange('terms', e.target.value)}
                        className="input-field"
                        style={{ minHeight: '110px', resize: 'vertical', lineHeight: 1.5 }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: AI KEYS */}
            {activeTab === 'gemini' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px' }}>
                  <div style={{ fontSize: '11px', color: '#4B5563', marginBottom: '16px', lineHeight: 1.5 }}>
                    Add at least one AI provider key to power BOQ parsing, Excel/PDF uploads, and Executive Summary generation. Keys are saved securely to <strong>ai_settings</strong> (Super Admin only).
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                    {[
                      { label: 'Google Gemini API Key', field: 'geminiApiKey', placeholder: 'AIzaSy...', href: 'https://aistudio.google.com/app/apikey', linkText: 'Google AI Studio →' },
                      { label: 'OpenAI API Key', field: 'openaiApiKey', placeholder: 'sk-proj-...', href: 'https://platform.openai.com/api-keys', linkText: 'OpenAI Platform →' },
                      { label: 'Anthropic Claude Key', field: 'anthropicApiKey', placeholder: 'sk-ant-...', href: 'https://console.anthropic.com/settings/keys', linkText: 'Anthropic Console →' },
                      { label: 'xAI Grok API Key', field: 'xaiApiKey', placeholder: 'xai-...', href: 'https://console.x.ai', linkText: 'xAI Console →' }
                    ].map((prov) => {
                      const hasVal = Boolean((localSettings[prov.field] || '').trim());
                      return (
                        <div key={prov.field} style={{ background: '#FAF9F6', border: '1px solid #EAE5D8', borderRadius: '10px', padding: '14px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#12213F', display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <KeyRound size={12} style={{ color: hasVal ? '#10B981' : '#9CA3AF' }} />
                              {prov.label}
                            </span>
                            <span style={{
                              fontSize: '9px',
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: '10px',
                              background: hasVal ? '#ECFDF5' : '#F3F4F6',
                              color: hasVal ? '#047857' : '#6B7280'
                            }}>
                              {hasVal ? 'Saved' : 'Empty'}
                            </span>
                          </div>
                          <input
                            type="password"
                            value={localSettings[prov.field] || ''}
                            onChange={(e) => handleInputChange(prov.field, e.target.value)}
                            placeholder={prov.placeholder}
                            className="input-field font-mono"
                          />
                          <a
                            href={prov.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ display: 'inline-block', marginTop: '6px', fontSize: '10px', fontWeight: 600, color: '#B8933E', textDecoration: 'none' }}
                          >
                            Get key at {prov.linkText}
                          </a>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB: PRODUCT CATALOG */}
            {activeTab === 'products' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: '11.5px', color: '#4B5563' }}>
                    Saved glass systems &amp; rates appear in the quick-add dropdown on every quote.
                  </div>
                  <button
                    type="button"
                    onClick={handleAddProduct}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '7px 14px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: '#FFFFFF',
                      background: '#1B2B45',
                      border: 'none',
                      borderRadius: '8px',
                      cursor: 'pointer'
                    }}
                  >
                    <Plus size={14} /> Add Product
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {(localSettings.predefinedProducts || []).map((product, idx) => (
                    <div key={idx} style={{
                      background: '#FFFFFF',
                      border: '1px solid #EAE5D8',
                      borderRadius: '10px',
                      padding: '14px 16px',
                      display: 'grid',
                      gridTemplateColumns: '2fr 100px 90px 2fr auto',
                      gap: '10px',
                      alignItems: 'end'
                    }}>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="input-label">Product Name</label>
                        <input
                          type="text"
                          value={product.name}
                          onChange={(e) => handleProductChange(idx, 'name', e.target.value)}
                          className="input-field"
                        />
                      </div>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="input-label">Rate (₹)</label>
                        <input
                          type="number"
                          value={product.rate}
                          onChange={(e) => handleProductChange(idx, 'rate', parseFloat(e.target.value) || 0)}
                          className="input-field font-mono text-center"
                        />
                      </div>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="input-label">Unit</label>
                        <input
                          type="text"
                          value={product.unit}
                          onChange={(e) => handleProductChange(idx, 'unit', e.target.value)}
                          className="input-field text-center"
                        />
                      </div>
                      <div className="form-group" style={{ marginBottom: 0 }}>
                        <label className="input-label">Specs (comma separated)</label>
                        <input
                          type="text"
                          value={product.specs}
                          onChange={(e) => handleProductChange(idx, 'specs', e.target.value)}
                          className="input-field"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteProduct(idx)}
                        title="Delete product"
                        style={{
                          padding: '8px',
                          borderRadius: '7px',
                          border: '1px solid #FECACA',
                          background: '#FEF2F2',
                          color: '#DC2626',
                          cursor: 'pointer',
                          marginBottom: '1px'
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB: DATABASE & BACKUP */}
            {activeTab === 'supabase' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Backup & Restore Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '6px' }}>
                    Backups &amp; Recovery
                  </div>
                  <p style={{ fontSize: '11px', color: '#6B7280', margin: '0 0 14px' }}>
                    Download a complete `.json` copy of your quotes &amp; clients, restore from a file, or recover browser-cached records.
                  </p>
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        const payload = exportLocalDataBackup(quotes, clients);
                        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `meaven-quotes-backup-${new Date().toISOString().split('T')[0]}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                        showToast(`Exported ${payload.quotes.length} quote(s), ${payload.clients.length} client(s)`);
                      }}
                      className="btn-outline"
                      style={{ width: 'auto', padding: '8px 14px', fontSize: '11.5px' }}
                    >
                      <Save size={14} /> Download Backup (.json)
                    </button>

                    <label
                      className="btn-outline"
                      style={{ width: 'auto', padding: '8px 14px', fontSize: '11.5px', cursor: 'pointer' }}
                    >
                      <Upload size={14} /> Import Backup (.json)
                      <input type="file" accept=".json,application/json" onChange={handleImportBackup} style={{ display: 'none' }} />
                    </label>

                    <button
                      type="button"
                      onClick={() => {
                        const res = restoreAllLocalDataBackup();
                        if (onDataRestored) onDataRestored();
                        alert(`Data Recovery Completed!\n- Recovered ${res.quotesCount} quote(s)\n- Recovered ${res.clientsCount} client(s)`);
                      }}
                      className="btn-outline"
                      style={{ width: 'auto', padding: '8px 14px', fontSize: '11.5px' }}
                    >
                      <RefreshCw size={14} /> Restore Browser Cache
                    </button>
                  </div>
                </div>

                {/* Supabase Connection Card */}
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Supabase Cloud Connection
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="input-label">Supabase Project URL</label>
                    <input
                      type="text"
                      value={localSettings.supabaseUrl || ''}
                      onChange={(e) => handleInputChange('supabaseUrl', e.target.value)}
                      placeholder="https://your-project.supabase.co"
                      className="input-field font-mono"
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="input-label">Publishable / Anon Public Key</label>
                    <input
                      type="password"
                      value={localSettings.supabaseAnonKey || ''}
                      onChange={(e) => handleInputChange('supabaseAnonKey', e.target.value)}
                      placeholder="sb_publishable_..."
                      className="input-field font-mono"
                    />
                  </div>

                  <div style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    background: '#ECFDF5',
                    border: '1px solid #A7F3D0',
                    fontSize: '11px',
                    color: '#065F46',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '8px'
                  }}>
                    <Shield size={15} style={{ flexShrink: 0, marginTop: '1px' }} />
                    <span>
                      <strong>Protected Mode Active:</strong> The master <code>service_role</code> key is completely removed from this app for safety. Team access is managed in <strong>Team Directory</strong>.
                    </span>
                  </div>

                  {connStatus && (
                    <div style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      fontSize: '11px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      background: connStatus.success ? '#ECFDF5' : '#FEF2F2',
                      border: `1px solid ${connStatus.success ? '#A7F3D0' : '#FECACA'}`,
                      color: connStatus.success ? '#065F46' : '#991B1B'
                    }}>
                      {connStatus.success ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                      <span>{connStatus.message}</span>
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      onClick={handleTestConnection}
                      disabled={testingConnection}
                      className="btn-outline"
                      style={{ width: 'auto', padding: '8px 16px', fontSize: '11.5px' }}
                    >
                      {testingConnection ? 'Testing...' : 'Test Connection'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: TEAM DIRECTORY (Super Admin only) */}
            {activeTab === 'team' && isUserSuperAdmin && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {teamError && (
                  <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '11.5px' }}>
                    {teamError}
                  </div>
                )}
                {teamSuccess && (
                  <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '11.5px' }}>
                    {teamSuccess}
                  </div>
                )}

                {/* Add Member Card */}
                <form onSubmit={handleCreateUser} style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Add New Team Member
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Email Address (Login ID)</label>
                      <input type="email" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} placeholder="name@meaven.in" required className="input-field font-mono" />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="input-label">Temporary Password</label>
                      <input type="text" value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} placeholder="Min 6 characters" required className="input-field" />
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px', fontSize: '11.5px', color: '#374151', fontWeight: 600 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input type="radio" name="role" value="staff" checked={newUserRole === 'staff'} onChange={() => setNewUserRole('staff')} />
                        Staff (No Delete)
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input type="radio" name="role" value="admin" checked={newUserRole === 'admin'} onChange={() => setNewUserRole('admin')} />
                        Admin
                      </label>
                    </div>
                    <button type="submit" disabled={creatingUser} className="btn" style={{ width: 'auto', padding: '8px 18px' }}>
                      {creatingUser ? 'Adding...' : 'Create Account'}
                    </button>
                  </div>
                </form>

                {/* Team Permissions List */}
                <div style={{ background: '#FFFFFF', border: '1px solid #EAE5D8', borderRadius: '12px', overflow: 'hidden' }}>
                  <div style={{ padding: '14px 20px', borderBottom: '1px solid #EAE5D8', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '11px', fontWeight: 800, color: '#12213F', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      Team Permissions ({teamUsers.length})
                    </span>
                    {loadingUsers && <span style={{ fontSize: '11px', color: '#6B7280' }}>Refreshing...</span>}
                  </div>
                  {teamUsers.map((tu, idx) => {
                    const isSuper = tu.email?.toLowerCase() === SUPER_ADMIN_EMAIL;
                    const isActive = isSuper ? true : (tu.is_active !== false);
                    return (
                      <div
                        key={tu.email || idx}
                        style={{
                          padding: '14px 20px',
                          borderBottom: idx === teamUsers.length - 1 ? 'none' : '1px solid #F3F0E8',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '16px',
                          flexWrap: 'wrap'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <strong style={{ fontSize: '12px', fontFamily: 'JetBrains Mono, monospace', color: '#12213F' }}>
                            {tu.email}
                          </strong>
                          <span style={{
                            fontSize: '9px',
                            padding: '2px 8px',
                            borderRadius: '100px',
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            background: isSuper ? '#FEF3C7' : (isActive ? '#ECFDF5' : '#FEE2E2'),
                            color: isSuper ? '#92400E' : (isActive ? '#065F46' : '#991B1B'),
                            border: `1px solid ${isSuper ? '#FDE68A' : (isActive ? '#A7F3D0' : '#FECACA')}`
                          }}>
                            {isSuper ? 'Super Admin' : (isActive ? (tu.role || 'staff') : 'Blocked')}
                          </span>
                        </div>

                        {!isSuper && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '11px', color: '#374151', flexWrap: 'wrap' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', fontWeight: 600 }}>
                              <input type="checkbox" checked={isActive} onChange={(e) => handleUpdateRoleField(tu, { is_active: e.target.checked })} />
                              Active
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                              <input type="checkbox" checked={Boolean(tu.can_delete)} onChange={(e) => handleUpdateRoleField(tu, { can_delete: e.target.checked })} />
                              Can Delete
                            </label>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                              <input type="checkbox" checked={Boolean(tu.can_edit_settings)} onChange={(e) => handleUpdateRoleField(tu, { can_edit_settings: e.target.checked })} />
                              Can Edit Settings
                            </label>
                            <select
                              value={tu.role || 'staff'}
                              onChange={(e) => handleUpdateRoleField(tu, { role: e.target.value })}
                              style={{ fontSize: '11px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #D1D5DB', background: '#FFFFFF' }}
                            >
                              <option value="staff">Staff</option>
                              <option value="admin">Admin</option>
                            </select>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: '#4B5563' }} title="0 = unlimited AI calls per day">
                              <span>AI/day</span>
                              <input
                                type="number"
                                min={0}
                                value={tu.daily_ai_limit ?? 0}
                                onChange={(e) => handleUpdateRoleField(tu, { daily_ai_limit: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                                style={{ width: '50px', fontSize: '11px', padding: '3px 5px', borderRadius: '5px', border: '1px solid #D1D5DB', textAlign: 'center', fontFamily: 'JetBrains Mono, monospace' }}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(tu.email)}
                              title="Remove from team directory"
                              style={{ padding: '6px', borderRadius: '6px', border: '1px solid #FECACA', background: '#FEF2F2', color: '#DC2626', cursor: 'pointer' }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Sticky Footer Save Bar */}
          {showStickySave && (
            <div style={{
              padding: '14px 26px',
              background: '#FFFFFF',
              borderTop: '1px solid #EAE5D8',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexShrink: 0
            }}>
              <span style={{ fontSize: '11px', color: '#6B7280' }}>
                Changes save to both your browser and Supabase cloud.
              </span>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-outline"
                  style={{ width: 'auto', padding: '8px 18px', fontSize: '12px' }}
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => handleSave()}
                  className="btn"
                  style={{ width: 'auto', padding: '8px 22px', fontSize: '12px' }}
                >
                  <Save size={14} /> Save Changes
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
