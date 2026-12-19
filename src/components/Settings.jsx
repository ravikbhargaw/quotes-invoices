import React, { useState, useEffect } from 'react';
import { 
  Save, Database, Sparkles, FileText, ClipboardList, Trash2, Plus, 
  RotateCcw, AlertCircle, CheckCircle, WifiOff, LogOut, RefreshCw
} from 'lucide-react';
import {
  testSupabaseConnection,
  restoreAllLocalDataBackup,
  exportLocalDataBackup,
  DEFAULT_SUPABASE_URL,
  DEFAULT_SUPABASE_ANON_KEY
} from '../utils/db';

export default function Settings({ settings, onSaveSettings, currentUserEmail, isAdmin, onLogout, onDataRestored }) {
  const [activeTab, setActiveTab] = useState('defaults'); // 'defaults', 'gemini', 'products', 'supabase', 'team'
  const [localSettings, setLocalSettings] = useState({ ...settings });
  const isUserAdmin = isAdmin || currentUserEmail?.toLowerCase() === 'ravi.bhargaw@meaven.in';

  // Team Management states
  const [teamUsers, setTeamUsers] = useState(() => {
    try {
      const saved = localStorage.getItem('meaven_team_users');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState('user');
  const [creatingUser, setCreatingUser] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [teamError, setTeamError] = useState('');
  const [teamSuccess, setTeamSuccess] = useState('');

  useEffect(() => {
    setLocalSettings({ ...settings });
  }, [settings]);

  // Connection states
  const [testingConnection, setTestingConnection] = useState(false);
  const [connStatus, setConnStatus] = useState(null);
  const [syncStatus, setSyncStatus] = useState(null);

  useEffect(() => {
    if (activeTab === 'team') {
      fetchTeamUsers();
    }
  }, [activeTab]);

  const fetchTeamUsers = async () => {
    const url = localSettings.supabaseUrl?.trim();
    const serviceKey = localSettings.serviceRoleKey?.trim();

    if (!url || !serviceKey) {
      try {
        const saved = localStorage.getItem('meaven_team_users');
        if (saved) setTeamUsers(JSON.parse(saved));
      } catch (e) {}
      setLoadingUsers(false);
      return;
    }

    setLoadingUsers(true);
    setTeamError('');
    try {
      const { createClient } = await import('@supabase/supabase-js');
      const adminClient = createClient(url, serviceKey, {
        auth: { persistSession: false }
      });
      const { data: { users }, error } = await adminClient.auth.admin.listUsers();
      if (error) throw error;
      const userList = users || [];
      setTeamUsers(userList);
      localStorage.setItem('meaven_team_users', JSON.stringify(userList));
    } catch (e) {
      console.error(e);
      try {
        const saved = localStorage.getItem('meaven_team_users');
        if (saved) setTeamUsers(JSON.parse(saved));
      } catch (err) {}
    } finally {
      setLoadingUsers(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    if (!newUserEmail.trim() || !newUserPassword.trim()) {
      setTeamError('Please fill in both email and password.');
      return;
    }

    const url = localSettings.supabaseUrl?.trim() || DEFAULT_SUPABASE_URL;
    const serviceKey = localSettings.serviceRoleKey?.trim();
    const anonKey = localSettings.supabaseAnonKey?.trim() || DEFAULT_SUPABASE_ANON_KEY;

    setCreatingUser(true);
    setTeamError('');
    setTeamSuccess('');
    try {
      const { createClient } = await import('@supabase/supabase-js');
      let createdId = 'usr_' + Date.now();
      
      if (serviceKey) {
        // Preferred Method: Admin API using Service Role Key
        const adminClient = createClient(url, serviceKey, {
          auth: { persistSession: false }
        });
        const { data, error } = await adminClient.auth.admin.createUser({
          email: newUserEmail.trim(),
          password: newUserPassword.trim(),
          email_confirm: true,
          user_metadata: {
            role: newUserRole,
            force_password_reset: true
          }
        });
        if (error) throw error;
        if (data?.user?.id) createdId = data.user.id;
      } else {
        // Automatic Fallback: Use standard signup with public Anon key
        const tempClient = createClient(url, anonKey, {
          auth: { persistSession: false }
        });
        const { data, error } = await tempClient.auth.signUp({
          email: newUserEmail.trim(),
          password: newUserPassword.trim(),
          options: {
            data: {
              role: newUserRole,
              force_password_reset: true
            }
          }
        });
        if (error) throw error;
        if (data?.user?.id) createdId = data.user.id;
      }

      const newAccountObj = {
        id: createdId,
        email: newUserEmail.trim(),
        user_metadata: {
          role: newUserRole,
          force_password_reset: true
        },
        created_at: new Date().toISOString()
      };

      setTeamUsers(prev => {
        const filtered = prev.filter(u => u.email?.toLowerCase() !== newUserEmail.trim().toLowerCase());
        const updated = [...filtered, newAccountObj];
        try {
          localStorage.setItem('meaven_team_users', JSON.stringify(updated));
        } catch (err) {}
        return updated;
      });

      setTeamSuccess(`Account for ${newUserEmail.trim()} created successfully! The user can now log in.`);
      setNewUserEmail('');
      setNewUserPassword('');
      if (serviceKey) {
        fetchTeamUsers();
      }
    } catch (e) {
      console.error(e);
      setTeamError(e.message || 'Failed to create user account.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleDeleteUser = async (userId, userEmail) => {
    if (!confirm(`Are you sure you want to delete ${userEmail}'s access?`)) return;

    const url = localSettings.supabaseUrl?.trim();
    const serviceKey = localSettings.serviceRoleKey?.trim();

    setTeamError('');
    setTeamSuccess('');
    try {
      if (url && serviceKey) {
        const { createClient } = await import('@supabase/supabase-js');
        const adminClient = createClient(url, serviceKey, {
          auth: { persistSession: false }
        });
        const { error } = await adminClient.auth.admin.deleteUser(userId);
        if (error) throw error;
      }
      setTeamUsers(prev => {
        const updated = prev.filter(u => u.id !== userId && u.email?.toLowerCase() !== userEmail.toLowerCase());
        try {
          localStorage.setItem('meaven_team_users', JSON.stringify(updated));
        } catch (e) {}
        return updated;
      });
      setTeamSuccess(`Account deleted successfully.`);
      if (url && serviceKey) {
        fetchTeamUsers();
      }
    } catch (e) {
      console.error(e);
      setTeamError(e.message || 'Failed to delete user account.');
    }
  };

  const handleSave = (newSettings = localSettings) => {
    onSaveSettings(newSettings);
    alert('Settings saved successfully!');
  };

  const handleTestConnection = async () => {
    const url = localSettings.supabaseUrl?.trim();
    const key = localSettings.supabaseAnonKey?.trim();

    if (!url || !key) {
      setConnStatus({ success: false, message: 'Please enter both Supabase URL and Anon Key' });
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
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const updated = { ...localSettings, companyLogo: event.target.result };
        setLocalSettings(updated);
        handleSave(updated);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleResetLogo = () => {
    const updated = { ...localSettings, companyLogo: null };
    setLocalSettings(updated);
    handleSave(updated);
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
    const updated = {
      ...localSettings,
      predefinedProducts: [...localSettings.predefinedProducts, newProduct]
    };
    setLocalSettings(updated);
  };

  const handleProductChange = (index, field, val) => {
    const list = [...localSettings.predefinedProducts];
    list[index][field] = val;
    setLocalSettings({ ...localSettings, predefinedProducts: list });
  };

  const handleDeleteProduct = (index) => {
    const list = localSettings.predefinedProducts.filter((_, i) => i !== index);
    setLocalSettings({ ...localSettings, predefinedProducts: list });
  };

  const handleInputChange = (field, val) => {
    setLocalSettings(prev => ({ ...prev, [field]: val }));
  };

  const handleBankChange = (field, val) => {
    setLocalSettings(prev => ({
      ...prev,
      bankDetails: {
        ...prev.bankDetails,
        [field]: val
      }
    }));
  };

  const handleTextareaListChange = (field, textVal) => {
    const list = textVal.split('\n').filter(t => t.trim() !== '');
    setLocalSettings(prev => ({ ...prev, [field]: list }));
  };

  return (
    <div className="space-y-4 animate-fade-in no-print text-left">
      
      {/* Horizontal Premium tab controls */}
      <div style={{
        padding: '14px 16px',
        borderBottom: '1px solid #E5E7EB',
        backgroundColor: '#FFFFFF',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap'
        }}>
          {/* Navigation Pill Tabs */}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', flex: 1 }}>
            {[
              { key: 'defaults', label: 'Company & Defaults' },
              { key: 'gemini', label: 'AI Keys' },
              { key: 'products', label: 'Catalog' },
              { key: 'supabase', label: 'Supabase DB' },
              ...(isUserAdmin ? [{ key: 'team', label: 'Team Directory' }] : [])
            ].map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  style={{
                    padding: '6px 14px',
                    fontSize: '11.5px',
                    fontWeight: active ? '700' : '600',
                    color: active ? '#FFFFFF' : '#374151',
                    backgroundColor: active ? '#1B2B45' : '#F3F4F6',
                    border: active ? '1px solid #1B2B45' : '1px solid #E5E7EB',
                    borderRadius: '20px',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                const payload = exportLocalDataBackup();
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `meaven-quotes-backup-${new Date().toISOString().split('T')[0]}.json`;
                a.click();
                URL.revokeObjectURL(url);
                alert(`Backup downloaded!\n- ${payload.quotes.length} quote(s)\n- ${payload.clients.length} client(s)`);
              }}
              style={{
                fontSize: '11px',
                fontWeight: '600',
                padding: '6px 12px',
                color: '#1B2B45',
                backgroundColor: '#FFFFFF',
                border: '1px solid #CBD5E1',
                borderRadius: '6px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px'
              }}
              title="Download a JSON backup file of all local quotes and clients"
            >
              <Save size={13} /> Download Backup
            </button>

            <button
              type="button"
              onClick={() => {
                const res = restoreAllLocalDataBackup();
                if (onDataRestored) onDataRestored();
                alert(`Data Recovery Completed!\n- Recovered ${res.quotesCount} quote(s)\n- Recovered ${res.clientsCount} client(s)`);
              }}
              style={{
                fontSize: '11px',
                fontWeight: '600',
                padding: '6px 12px',
                color: '#1B2B45',
                backgroundColor: '#FFFFFF',
                border: '1px solid #CBD5E1',
                borderRadius: '6px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px'
              }}
              title="Restore any quotes or clients backed up in browser local storage"
            >
              <RefreshCw size={13} /> Restore Data Backup
            </button>

            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                style={{
                  fontSize: '11px',
                  fontWeight: '700',
                  padding: '6px 14px',
                  backgroundColor: '#DC2626',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                <LogOut size={13} /> Log Out
              </button>
            )}
          </div>
        </div>
      </div>

      <div 
        className="bg-white border border-[var(--ui-border)] rounded-xl space-y-4 shadow-sm"
        style={{ 
          padding: '16px 14px', 
          overflowY: 'auto',
          maxHeight: 'calc(100vh - 220px)'
        }}
      >
        
        {/* TAB 1: CLOUD DATABASE */}
        {activeTab === 'supabase' && (
          <div className="space-y-3.5">
            <div>
              <h3 className="text-xs font-bold text-zinc-800 uppercase tracking-wide">Supabase Configuration</h3>
              <p className="text-[10px] text-[var(--ui-text-muted)] mt-0.5">Sync details between local storage and cloud database.</p>
            </div>

            <div className="form-group">
              <label className="input-label">Supabase URL</label>
              <input 
                type="text" 
                value={localSettings.supabaseUrl || ''} 
                onChange={(e) => handleInputChange('supabaseUrl', e.target.value)}
                placeholder="https://your-project.supabase.co"
                className="input-field font-mono text-xs"
              />
            </div>

            <div className="form-group">
              <label className="input-label">Anon Public Key</label>
              <input 
                type="password" 
                value={localSettings.supabaseAnonKey || ''} 
                onChange={(e) => handleInputChange('supabaseAnonKey', e.target.value)}
                placeholder="eyJhbGciOi..."
                className="input-field font-mono text-xs"
              />
            </div>

            {isUserAdmin && (
               <div className="form-group">
                 <label className="input-label">Service Role Key (Secret Admin Key)</label>
                 <input 
                   type="password" 
                   value={localSettings.serviceRoleKey || ''} 
                   onChange={(e) => handleInputChange('serviceRoleKey', e.target.value)}
                   placeholder="Paste Supabase service_role key here..."
                   className="input-field font-mono text-xs"
                 />
                 <span style={{ fontSize: '9px', color: 'var(--ui-text-muted)', display: 'block', marginTop: '4px' }}>
                   Used to manage team directory accounts. Never shared with other users.
                 </span>
               </div>
             )}

            {/* Test Connection Result */}
            {connStatus && (
              <div className={`p-2.5 rounded border text-[10.5px] flex items-start gap-1.5 ${
                connStatus.success ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-rose-50 border-rose-100 text-rose-700'
              }`}>
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>{connStatus.message}</span>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testingConnection}
                className="btn-outline flex-1 py-2 text-xs"
              >
                {testingConnection ? 'Testing...' : 'Test Connection'}
              </button>
              
              <button
                type="button"
                onClick={() => handleSave()}
                className="btn flex-1 py-2 text-xs"
              >
                Save DB Keys
              </button>
            </div>


          </div>
        )}

        {/* TAB 2: AI KEYS */}
        {activeTab === 'gemini' && (
          <div className="space-y-3.5">
            <div>
              <h3 className="text-xs font-bold text-zinc-800 uppercase tracking-wide">AI Engine Keys</h3>
              <p className="text-[10px] text-[var(--ui-text-muted)] mt-0.5">Configure API keys for different AI models. Click the link to get a key.</p>
            </div>

            <div className="form-group" style={{ marginTop: '20px', borderTop: '1px solid var(--ui-border)', paddingTop: '20px' }}>
              <div className="flex justify-between items-center mb-1.5">
                <label className="input-label mb-0">Gemini API Key</label>
                <a 
                  href="https://aistudio.google.com/app/apikey" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  style={{ fontSize: '9px', fontWeight: '700', color: 'var(--ui-accent)', textDecoration: 'none', letterSpacing: '0.04em' }}
                  onMouseOver={(e) => e.target.style.textDecoration = 'underline'}
                  onMouseOut={(e) => e.target.style.textDecoration = 'none'}
                >
                  Get Key → Google AI Studio
                </a>
              </div>
              <input 
                type="password" 
                value={localSettings.geminiApiKey || ''} 
                onChange={(e) => handleInputChange('geminiApiKey', e.target.value)}
                placeholder="AIzaSy..."
                className="input-field font-mono text-xs"
              />
            </div>

            <div className="form-group">
              <div className="flex justify-between items-center mb-1.5">
                <label className="input-label mb-0">OpenAI API Key</label>
                <a 
                  href="https://platform.openai.com/api-keys" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  style={{ fontSize: '9px', fontWeight: '700', color: 'var(--ui-accent)', textDecoration: 'none', letterSpacing: '0.04em' }}
                  onMouseOver={(e) => e.target.style.textDecoration = 'underline'}
                  onMouseOut={(e) => e.target.style.textDecoration = 'none'}
                >
                  Get Key → OpenAI Platform
                </a>
              </div>
              <input 
                type="password" 
                value={localSettings.openaiApiKey || ''} 
                onChange={(e) => handleInputChange('openaiApiKey', e.target.value)}
                placeholder="sk-proj-..."
                className="input-field font-mono text-xs"
              />
            </div>

            <div className="form-group">
              <div className="flex justify-between items-center mb-1.5">
                <label className="input-label mb-0">Anthropic API Key</label>
                <a 
                  href="https://console.anthropic.com/settings/keys" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  style={{ fontSize: '9px', fontWeight: '700', color: 'var(--ui-accent)', textDecoration: 'none', letterSpacing: '0.04em' }}
                  onMouseOver={(e) => e.target.style.textDecoration = 'underline'}
                  onMouseOut={(e) => e.target.style.textDecoration = 'none'}
                >
                  Get Key → Anthropic Console
                </a>
              </div>
              <input 
                type="password" 
                value={localSettings.anthropicApiKey || ''} 
                onChange={(e) => handleInputChange('anthropicApiKey', e.target.value)}
                placeholder="sk-ant-..."
                className="input-field font-mono text-xs"
              />
            </div>

            <div className="form-group">
              <div className="flex justify-between items-center mb-1.5">
                <label className="input-label mb-0">xAI API Key (Grok)</label>
                <a 
                  href="https://console.x.ai" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  style={{ fontSize: '9px', fontWeight: '700', color: 'var(--ui-accent)', textDecoration: 'none', letterSpacing: '0.04em' }}
                  onMouseOver={(e) => e.target.style.textDecoration = 'underline'}
                  onMouseOut={(e) => e.target.style.textDecoration = 'none'}
                >
                  Get Key → xAI Console
                </a>
              </div>
              <input 
                type="password" 
                value={localSettings.xaiApiKey || ''} 
                onChange={(e) => handleInputChange('xaiApiKey', e.target.value)}
                placeholder="xai-..."
                className="input-field font-mono text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => handleSave()}
              className="btn py-2.5 text-xs font-semibold w-full"
            >
              Save API Keys
            </button>
          </div>
        )}

        {/* TAB 3: PREDEFINED CATALOG */}
        {activeTab === 'products' && (
          <div className="space-y-3.5">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-xs font-bold text-zinc-800 uppercase tracking-wide">Rates Catalog</h3>
                <p className="text-[10px] text-[var(--ui-text-muted)] mt-0.5">Speed up line item inputs.</p>
              </div>
              <button
                type="button"
                onClick={handleAddProduct}
                className="text-[10px] font-bold text-[var(--ui-accent)] hover:underline"
              >
                + Add New
              </button>
            </div>

            <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
              {localSettings.predefinedProducts?.map((product, idx) => (
                <div key={idx} className="p-2.5 bg-zinc-50 border border-[var(--ui-border)] rounded-lg space-y-1.5 relative text-left">
                  <button
                    type="button"
                    onClick={() => handleDeleteProduct(idx)}
                    className="absolute top-2 right-2 p-1 text-rose-500 hover:bg-rose-100 rounded"
                  >
                    <Trash2 size={12} />
                  </button>

                  <div className="form-group mb-1">
                    <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Product Name</label>
                    <input 
                      type="text" 
                      value={product.name}
                      onChange={(e) => handleProductChange(idx, 'name', e.target.value)}
                      className="input-field"
                      style={{ padding: '4px 8px', fontSize: '11px' }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="form-group mb-0">
                      <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Rate (₹)</label>
                      <input 
                        type="number" 
                        value={product.rate}
                        onChange={(e) => handleProductChange(idx, 'rate', parseFloat(e.target.value) || 0)}
                        className="input-field text-center font-mono"
                        style={{ padding: '4px 6px', fontSize: '11px' }}
                      />
                    </div>
                    <div className="form-group mb-0">
                      <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Unit</label>
                      <input 
                        type="text" 
                        value={product.unit}
                        onChange={(e) => handleProductChange(idx, 'unit', e.target.value)}
                        className="input-field text-center"
                        style={{ padding: '4px 6px', fontSize: '11px' }}
                      />
                    </div>
                  </div>

                  <div className="form-group mb-0">
                    <label className="input-label" style={{ fontSize: '8px', marginBottom: '3px' }}>Specs (comma separated)</label>
                    <input 
                      type="text" 
                      value={product.specs}
                      onChange={(e) => handleProductChange(idx, 'specs', e.target.value)}
                      className="input-field"
                      style={{ padding: '4px 8px', fontSize: '11px' }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => handleSave()}
              className="btn py-2.5 text-xs font-semibold"
            >
              Save Catalog Changes
            </button>
          </div>
        )}

        {/* TAB 4: DEFAULT DOCUMENT DATA */}
        {activeTab === 'defaults' && (
          <div className="space-y-4 text-left">
            {/* Logo Settings */}
            <div style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '8px',
              padding: '14px 16px',
              marginBottom: '14px'
            }}>
              <label style={{ display: 'block', fontSize: '10px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#475569', marginBottom: '10px' }}>
                Company Logo
              </label>
              
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <img 
                    src={localSettings.companyLogo || "/quotes_logo.png"} 
                    alt="Company Logo" 
                    style={{ height: '36px', maxHeight: '48px', objectFit: 'contain' }} 
                  />
                  <span style={{ fontSize: '11px', color: '#64748B', fontWeight: '500' }}>
                    {localSettings.companyLogo ? 'Custom Uploaded Logo' : 'Default Meaven Logo'}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {localSettings.companyLogo && (
                    <button 
                      type="button" 
                      onClick={handleResetLogo}
                      style={{
                        padding: '6px 10px',
                        fontSize: '11px',
                        fontWeight: '600',
                        color: '#DC2626',
                        background: '#FFFFFF',
                        border: '1px solid #FECACA',
                        borderRadius: '4px',
                        cursor: 'pointer'
                      }}
                    >
                      Reset to Default
                    </button>
                  )}
                  <label style={{
                    padding: '6px 12px',
                    fontSize: '11px',
                    fontWeight: '600',
                    color: '#1B2B45',
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}>
                    Upload New Logo
                    <input type="file" accept="image/*" onChange={handleLogoUpload} style={{ display: 'none' }} />
                  </label>
                </div>
              </div>
            </div>

            {/* Logo Size Slider */}
            <div style={{ marginTop: '12px', marginBottom: '12px' }}>
              <label style={{ fontSize: '11.5px', color: 'var(--muted)', display: 'flex', justifyContent: 'space-between', fontWeight: '600' }}>
                <span>Logo Size</span>
                <span style={{ fontFamily: 'JetBrains Mono, monospace' }}>{localSettings.logoHeight || 40}px</span>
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
                  handleSave(updated);
                }}
                style={{ width: '100%', marginTop: '6px', accentColor: 'var(--navy)', cursor: 'pointer' }}
              />
            </div>



            {/* Bank details */}
            <div className="pt-2 border-t border-[var(--ui-border)] space-y-2">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-700">Bank Details &amp; GSTIN</span>
              
              <div className="grid grid-cols-2 gap-2">
                <div className="form-group mb-0">
                  <label className="input-label">Account Name</label>
                  <input 
                    type="text" 
                    value={localSettings.bankDetails.name}
                    onChange={(e) => handleBankChange('name', e.target.value)}
                    className="input-field text-xs"
                  />
                </div>
                <div className="form-group mb-0">
                  <label className="input-label">Account Number</label>
                  <input 
                    type="text" 
                    value={localSettings.bankDetails.accountNo}
                    onChange={(e) => handleBankChange('accountNo', e.target.value)}
                    className="input-field font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="form-group mb-0">
                  <label className="input-label">IFSC Code</label>
                  <input 
                    type="text" 
                    value={localSettings.bankDetails.ifsc}
                    onChange={(e) => handleBankChange('ifsc', e.target.value)}
                    className="input-field font-mono uppercase text-xs"
                  />
                </div>
                <div className="form-group mb-0">
                  <label className="input-label">Bank Name</label>
                  <input 
                    type="text" 
                    value={localSettings.bankDetails.bankName}
                    onChange={(e) => handleBankChange('bankName', e.target.value)}
                    className="input-field text-xs"
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="input-label">Company GSTIN</label>
                <input 
                  type="text" 
                  value={localSettings.bankDetails.gstin}
                  onChange={(e) => handleBankChange('gstin', e.target.value)}
                  className="input-field font-mono uppercase text-xs"
                />
              </div>

              <div className="form-group">
                <label className="input-label">Office Address</label>
                <textarea 
                  rows="2"
                  value={localSettings.bankDetails.address}
                  onChange={(e) => handleBankChange('address', e.target.value)}
                  className="input-field font-sans resize-none text-xs"
                />
              </div>
            </div>

            {/* Note defaults */}
            <div className="pt-2 border-t border-[var(--ui-border)] space-y-2">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-700">Default Document Notes</span>
              
              <div className="form-group">
                <label className="input-label">Default Notes List (Line separated)</label>
                <textarea 
                  rows="4"
                  value={localSettings.notes?.join('\n')}
                  onChange={(e) => handleTextareaListChange('notes', e.target.value)}
                  className="input-field font-sans resize-none text-xs h-20"
                />
              </div>

              <div className="form-group">
                <label className="input-label">Default Terms List (Line separated)</label>
                <textarea 
                  rows="4"
                  value={localSettings.terms?.join('\n')}
                  onChange={(e) => handleTextareaListChange('terms', e.target.value)}
                  className="input-field font-sans resize-none text-xs h-20"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleSave()}
              className="btn py-2.5 text-xs font-semibold w-full"
            >
              Save Defaults
            </button>
          </div>
        )}

        {activeTab === 'team' && isUserAdmin && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-zinc-900 text-white p-3.5 rounded-xl shadow-sm">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-100 flex items-center gap-2">
                  Team Directory Management
                </h3>
                <p className="text-[10px] text-zinc-400 mt-0.5">Manage portal credentials and access privileges for your team.</p>
              </div>
              <div className="text-right pl-3 border-l border-zinc-700">
                <span className="text-[8.5px] uppercase tracking-wider text-amber-400 font-bold block">Total Accounts</span>
                <span className="text-base font-black font-outfit text-white">{teamUsers.length} Users</span>
              </div>
            </div>

            {!localSettings.serviceRoleKey?.trim() && (
              <div className="p-2.5 rounded-lg bg-indigo-50/70 border border-indigo-100 text-indigo-900 text-xs space-y-1">
                <div className="font-semibold flex items-center gap-1.5 text-indigo-700">
                  <Sparkles size={14} className="shrink-0" />
                  Instant Team Account Creation Active
                </div>
                <p className="text-[10.5px] text-zinc-600 leading-relaxed">
                  Enter an email &amp; password below to create a team user account immediately. No manual setup required!
                </p>
              </div>
            )}

            {teamError && (
              <div className="p-2.5 rounded bg-rose-50 border border-rose-100 text-rose-700 text-xs">
                {teamError}
              </div>
            )}

            {teamSuccess && (
              <div className="p-2.5 rounded bg-emerald-50 border border-emerald-100 text-emerald-700 text-xs">
                {teamSuccess}
              </div>
            )}

            {/* Create User Form */}
            <form onSubmit={handleCreateUser} className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg space-y-3">
              <h4 className="text-[10.5px] font-bold text-zinc-700 uppercase">Create New Team Account</h4>
              <div className="grid grid-cols-2 gap-2">
                <div className="form-group">
                  <label className="input-label text-[10px]">Email Address (Login ID)</label>
                  <input 
                    type="email" 
                    value={newUserEmail} 
                    onChange={(e) => setNewUserEmail(e.target.value)} 
                    placeholder="name@meaven.in" 
                    required 
                    className="input-field text-xs py-1.5 font-mono"
                  />
                </div>
                <div className="form-group">
                  <label className="input-label text-[10px]">Temporary Password</label>
                  <input 
                    type="text" 
                    value={newUserPassword} 
                    onChange={(e) => setNewUserPassword(e.target.value)} 
                    placeholder="Min 6 characters" 
                    required 
                    className="input-field text-xs py-1.5"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-zinc-600 font-semibold cursor-pointer">
                    <input 
                      type="radio" 
                      name="role" 
                      value="user" 
                      checked={newUserRole === 'user'} 
                      onChange={() => setNewUserRole('user')} 
                      className="cursor-pointer"
                    />
                    Standard User
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-zinc-600 font-semibold cursor-pointer">
                    <input 
                      type="radio" 
                      name="role" 
                      value="admin" 
                      checked={newUserRole === 'admin'} 
                      onChange={() => setNewUserRole('admin')} 
                      className="cursor-pointer"
                    />
                    Admin
                  </label>
                </div>
                <button 
                  type="submit" 
                  disabled={creatingUser} 
                  className="btn text-xs px-4 py-1.5"
                >
                  {creatingUser ? 'Registering...' : 'Create Account'}
                </button>
              </div>
            </form>

            {/* Users List with Login IDs */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-[10.5px] font-bold text-zinc-700 uppercase">
                  Active Team Accounts ({teamUsers.length})
                </h4>
                {loadingUsers && <span className="text-[10px] text-zinc-400">Loading...</span>}
              </div>

              {loadingUsers ? (
                <p className="text-xs text-zinc-400">Loading directory list...</p>
              ) : teamUsers.length === 0 ? (
                <div className="p-3 border border-zinc-200 border-dashed rounded-lg text-center text-xs text-zinc-400">
                  No active team accounts listed. Create your first team user using the form above!
                </div>
              ) : (
                <div className="border border-zinc-200 divide-y divide-zinc-200 rounded-lg overflow-hidden bg-white shadow-sm">
                  {teamUsers.map((tu, idx) => (
                    <div key={tu.id || idx} className="p-3 flex items-center justify-between text-xs hover:bg-zinc-50 transition-colors">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold text-zinc-400">Login ID:</span>
                          <strong className="text-zinc-900 font-mono text-xs">{tu.email}</strong>
                          <span className={`text-[8.5px] px-1.5 py-0.2 rounded font-extrabold uppercase ${
                            tu.user_metadata?.role === 'admin' || tu.email?.toLowerCase() === 'ravi.bhargaw@meaven.in'
                              ? 'bg-amber-50 border border-amber-200 text-amber-900' 
                              : 'bg-zinc-100 border border-zinc-200 text-zinc-600'
                          }`}>
                            {tu.email?.toLowerCase() === 'ravi.bhargaw@meaven.in' ? 'Super Admin' : (tu.user_metadata?.role || 'user')}
                          </span>
                        </div>
                        {tu.user_metadata?.force_password_reset && (
                          <div className="flex items-center gap-1 text-[9px] text-amber-700 font-medium">
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                            Pending Password Reset on first login
                          </div>
                        )}
                      </div>
                      {tu.email?.toLowerCase() !== 'ravi.bhargaw@meaven.in' && (
                        <button 
                          onClick={() => handleDeleteUser(tu.id, tu.email)}
                          className="p-1 hover:bg-rose-50 text-rose-500 rounded border border-transparent hover:border-rose-200 transition-colors"
                          title="Revoke Access"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

      </div>

    </div>
  );
}
