import React, { useState, useMemo } from 'react';
import { Plus, Search, Copy, Edit3, Trash2, Eye, FolderUp, Check } from 'lucide-react';

/* ─── Main Dashboard ──────────────────────────────────────────────────────── */
export default function Dashboard({ 
  quotes, 
  previewQuote,
  onPreviewQuote,
  onEditQuote, 
  onDuplicateQuote, 
  onDeleteQuote, 
  onCreateNewQuote,
  onToggleStatus,
  onPushToProjects,
  pushedEstimateNos,
  isAdmin,
  canDelete
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [formatFilter, setFormatFilter] = useState('All');
  const [dateFilter, setDateFilter] = useState('All');
  const allowDelete = canDelete !== undefined ? canDelete : isAdmin;

  const stats = useMemo(() => {
    const total = quotes.length;
    const finalised = quotes.filter(q => q.status === 'Finalised' || q.status === 'Approved');
    const finalisedRevenue = finalised.reduce((sum, q) => sum + (parseFloat(q.total) || 0), 0);
    const totalPipeline = quotes
      .filter(q => q.status !== 'Declined')
      .reduce((sum, q) => sum + (parseFloat(q.total) || 0), 0);
    return { total, finalised: finalised.length, finalisedRevenue, totalPipeline };
  }, [quotes]);

  const filteredQuotes = useMemo(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();
    const last30Days = now.getTime() - 30 * 24 * 60 * 60 * 1000;

    const filtered = quotes.filter(q => {
      const matchesSearch =
        q.quote_number?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        q.client_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (q.contact_person && q.contact_person.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (q.client_phone && q.client_phone.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (q.client_email && q.client_email.toLowerCase().includes(searchTerm.toLowerCase())) ||
        (q.reference && q.reference.toLowerCase().includes(searchTerm.toLowerCase()));
      const matchesStatus = statusFilter === 'All' || q.status === statusFilter;
      const matchesFormat = formatFilter === 'All' || (q.format || 'proposal') === formatFilter;

      let matchesDate = true;
      if (dateFilter !== 'All') {
        const ts = new Date(q.date || q.created_at || 0).getTime();
        if (!isNaN(ts)) {
          if (dateFilter === 'month') matchesDate = ts >= startOfMonth;
          else if (dateFilter === '30d') matchesDate = ts >= last30Days;
          else if (dateFilter === 'year') matchesDate = ts >= startOfYear;
        } else {
          matchesDate = false;
        }
      }

      return matchesSearch && matchesStatus && matchesFormat && matchesDate;
    });

    return filtered.sort((a, b) => {
      const getVal = (val) => {
        if (!val) return 0;
        const parsed = new Date(val).getTime();
        return isNaN(parsed) ? 0 : parsed;
      };
      const timeA = getVal(a.updated_at) || getVal(a.created_at) || getVal(a.date);
      const timeB = getVal(b.updated_at) || getVal(b.created_at) || getVal(b.date);
      return timeB - timeA;
    });
  }, [quotes, searchTerm, statusFilter, formatFilter, dateFilter]);

  const formatDate = (dateStr) => {
    if (!dateStr) return 'No Date';
    const parsed = new Date(dateStr);
    if (isNaN(parsed.getTime())) return dateStr;
    const day = String(parsed.getDate()).padStart(2, '0');
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${day} ${months[parsed.getMonth()]} ${parsed.getFullYear()}`;
  };

  return (
    <div className="space-y-4 animate-fade-in no-print">

      {/* Quick Summary Row */}
      <div className="grid grid-cols-3 gap-2 bg-white border border-[var(--ui-border)] p-3.5 rounded-xl text-xs shadow-sm">
        <div>
          <span className="text-[8.5px] text-[var(--ui-text-muted)] uppercase block font-bold tracking-wider">Finalised</span>
          <strong className="text-sm font-outfit text-[var(--ui-accent,#B8933E)]">
            {stats.finalised} / {stats.total}
          </strong>
        </div>
        <div className="text-center">
          <span className="text-[8.5px] text-[var(--ui-text-muted)] uppercase block font-bold tracking-wider">Pipeline</span>
          <strong className="text-sm font-mono text-zinc-700">
            ₹{Math.round(stats.totalPipeline).toLocaleString('en-IN')}
          </strong>
        </div>
        <div className="text-right">
          <span className="text-[8.5px] text-[var(--ui-text-muted)] uppercase block font-bold tracking-wider">Secured</span>
          <strong className="text-sm font-mono text-emerald-700">
            ₹{Math.round(stats.finalisedRevenue).toLocaleString('en-IN')}
          </strong>
        </div>
      </div>

      {/* Filters + New Quote */}
      <div className="bg-white border border-[var(--ui-border)] p-4 rounded-xl space-y-2.5 shadow-sm">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 text-[var(--ui-text-muted)]" size={14} />
          <input
            type="text"
            placeholder="Search quote #, client, subject..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="input-field pl-8 text-xs w-full"
            style={{ padding: '6px 8px 6px 28px' }}
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="input-field cursor-pointer text-[11px] w-full"
            style={{ padding: '5px 6px' }}
          >
            <option value="All">All Status</option>
            <option value="Draft">Draft</option>
            <option value="Finalised">Finalised</option>
            <option value="Sent">Sent</option>
            <option value="Approved">Approved</option>
            <option value="Declined">Declined</option>
          </select>
          <select
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value)}
            className="input-field cursor-pointer text-[11px] w-full"
            style={{ padding: '5px 6px' }}
          >
            <option value="All">All Types</option>
            <option value="proposal">Proposal</option>
            <option value="estimate">Estimate</option>
          </select>
          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="input-field cursor-pointer text-[11px] w-full"
            style={{ padding: '5px 6px' }}
          >
            <option value="All">All Time</option>
            <option value="month">This Month</option>
            <option value="30d">Last 30 Days</option>
            <option value="year">This Year</option>
          </select>
        </div>
        <button onClick={onCreateNewQuote} className="btn text-xs py-1.5 w-full mt-1">
          <Plus size={14} /> New Quote
        </button>
      </div>

      {/* Quotes list */}
      {filteredQuotes.length === 0 ? (
        <div className="border border-[var(--ui-border)] border-dashed rounded-lg p-6 text-center text-xs mt-4">
          <h4 className="font-semibold text-zinc-700">No Quotes Found</h4>
          <p className="text-[10px] text-[var(--ui-text-muted)] mt-1">
            Create a new quote or adjust filters to view items.
          </p>
        </div>
      ) : (
        <div className="history-list mt-4">
          {filteredQuotes.map((q) => (
            <QuoteCard
              key={q.id}
              q={q}
              formatDate={formatDate}
              previewQuote={previewQuote}
              onPreview={() => onPreviewQuote && onPreviewQuote(q)}
              onEdit={() => onEditQuote(q)}
              onDuplicate={() => onDuplicateQuote(q)}
              onDelete={() => onDeleteQuote(q.id)}
              onToggleStatus={(quote, newStatus) => onToggleStatus && onToggleStatus(quote, newStatus)}
              onPushToProjects={() => onPushToProjects && onPushToProjects(q)}
              isPushed={pushedEstimateNos?.has(q.quote_number || q.estimate_no)}
              isAdmin={allowDelete}
            />
          ))}
        </div>
      )}

    </div>
  );
}

/* ─── Isolated Quote Card — 100% inline styles, zero CSS conflict ─────────── */
function QuoteCard({ q, formatDate, previewQuote, onPreview, onEdit, onDuplicate, onDelete, onToggleStatus, onPushToProjects, isPushed, isAdmin }) {
  const [loadHover, setLoadHover]  = useState(false);
  const [dupHover,  setDupHover]   = useState(false);
  const [delHover,  setDelHover]   = useState(false);
  const [cardHover, setCardHover]  = useState(false);

  const isSelected = previewQuote && previewQuote.id === q.id;

  /* Shared base for all three action buttons */
  const btnBase = {
    display:        'flex',
    alignItems:     'center',
    justifyContent: 'center',
    gap:            '6px',
    margin:          0,
    padding:        '7px 0',
    border:         'none',
    outline:        'none',
    cursor:         'pointer',
    fontFamily:     'Inter, sans-serif',
    fontWeight:      600,
    fontSize:       '11.5px',
    lineHeight:      1,
    transition:     'background 0.15s ease, color 0.15s ease',
    userSelect:     'none',
  };

  return (
    <div
      onClick={onPreview}
      onMouseEnter={() => setCardHover(true)}
      onMouseLeave={() => setCardHover(false)}
      style={{
        background:   'linear-gradient(180deg, #FFFFFF 0%, #FFFDF9 100%)',
        border:       isSelected 
                        ? '1px solid #B98A2E' 
                        : (cardHover ? '1px solid #D2C7B1' : '1px solid #EAE5D8'),
        borderRadius: '16px',
        padding:      '16px 18px 14px',
        position:     'relative',
        overflow:     'hidden',
        cursor:       'pointer',
        transform:    cardHover ? 'translateY(-2px)' : 'none',
        boxShadow:    isSelected
                        ? '0 0 0 3px rgba(185,138,46,0.2), 0 8px 24px rgba(185,138,46,0.15)'
                        : (cardHover 
                            ? '0 8px 20px rgba(18,33,63,0.08), 0 20px 40px -10px rgba(18,33,63,0.18)' 
                            : '0 1px 1px rgba(18,33,63,0.03), 0 4px 10px rgba(18,33,63,0.04), 0 16px 32px -14px rgba(18,33,63,0.14)'),
        transition:   'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >

      {/* ── Top accent bar ─────────────────────────────────────────────────── */}
      <div style={{
        position:   'absolute',
        top: 0, left: 0, right: 0,
        height:     '3px',
        background: isSelected
                      ? 'linear-gradient(90deg, #B98A2E 0%, #E9D6A6 50%, #B98A2E 100%)'
                      : 'linear-gradient(90deg, #0D1B33 0%, #B98A2E 55%, #E9D6A6 100%)',
        transition: 'background 0.25s ease',
      }} />

      {/* ── Row 1: Quote ID + Status pill ──────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '11px' }}>
        
        <span style={{
          fontFamily:        'Plus Jakarta Sans, sans-serif',
          fontWeight:         700,
          fontSize:          '13.5px',
          color:             '#12213F',
          letterSpacing:     '0.6px',
          fontVariantNumeric:'tabular-nums',
        }}>
          {q.quote_number}
        </span>

        {/* Dropdown status pill */}
        <div
          style={{
            display:      'flex',
            alignItems:   'center',
            gap:          '4px',
            border:       '1px solid #E4D2A0',
            borderRadius: '100px',
            padding:      '2px 4px 2px 7px',
            background:   'transparent',
          }}
        >
          {/* Glowing dot */}
          <div style={{
            width:       '5px',
            height:      '5px',
            borderRadius:'50%',
            background:  '#B98A2E',
            boxShadow:   '0 0 0 3px rgba(185,138,46,0.15)',
            flexShrink:   0,
          }} />
          <select
            value={q.status}
            onClick={(e) => e.stopPropagation()} // Prevent card preview click when opening dropdown
            onChange={(e) => {
              e.stopPropagation();
              onToggleStatus && onToggleStatus(q, e.target.value);
            }}
            style={{
              fontSize:      '9.5px',
              fontWeight:     700,
              letterSpacing: '0.8px',
              textTransform: 'uppercase',
              color:         '#8A6417',
              background:   'transparent',
              border:       'none',
              padding:      '0 12px 0 0', // Padding to separate text and custom arrow
              margin:       0,
              cursor:       'pointer',
              outline:      'none',
              appearance:   'none',
              backgroundImage: `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8' viewBox='0 0 24 24' fill='none' stroke='%238A6417' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'></polyline></svg>")`,
              backgroundRepeat: 'no-repeat',
              backgroundPosition: 'right center',
              lineHeight:     1,
              fontFamily:     'inherit',
            }}
          >
            <option value="Draft" style={{ color: '#12213F', textTransform: 'uppercase', fontSize: '10.5px' }}>Draft</option>
            <option value="Sent" style={{ color: '#12213F', textTransform: 'uppercase', fontSize: '10.5px' }}>Sent</option>
            <option value="Finalised" style={{ color: '#12213F', textTransform: 'uppercase', fontSize: '10.5px' }}>Finalised</option>
          </select>
        </div>
      </div>

      {/* ── Row 2: Customer name (left, truncating) + Date (right, no-wrap) ── */}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '10px', marginBottom: '8px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{
            fontFamily:    'Plus Jakarta Sans, sans-serif',
            fontWeight:     700,
            fontSize:      '15.5px',
            color:         '#12213F',
            letterSpacing: '-0.1px',
            whiteSpace:    'nowrap',
            overflow:      'hidden',
            textOverflow:  'ellipsis',
            minWidth:       0,       /* allows flex truncation */
          }}>
            {q.client_name || 'Unnamed Client'}
          </div>
          {q.contact_person && (
            <div style={{ fontSize: '10.5px', color: '#8A6417', fontWeight: 600, marginTop: '1px' }}>
              Attn: {q.contact_person}
            </div>
          )}
          {(q.share_token || (Number(q.view_count) || 0) > 0) && (
            <div style={{ marginTop: '4px' }}>
              {(Number(q.view_count) || 0) > 0 ? (
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '9.5px',
                  fontWeight: 700,
                  color: '#065F46',
                  background: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  padding: '2px 7px',
                  borderRadius: '100px'
                }}>
                  <Eye size={10} />
                  Viewed {q.view_count}×{q.last_viewed_at ? ` · ${new Date(q.last_viewed_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}
                </span>
              ) : (
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '9.5px',
                  fontWeight: 600,
                  color: '#6B7280',
                  background: '#F3F4F6',
                  border: '1px solid #E5E7EB',
                  padding: '2px 7px',
                  borderRadius: '100px'
                }}>
                  Link shared · Not opened yet
                </span>
              )}
            </div>
          )}
        </div>
        <div style={{ fontSize: '11px', whiteSpace: 'nowrap', flexShrink: 0 }}>
          <span style={{ color: '#767F9C', fontWeight: 400 }}>Created </span>
          <span style={{ color: '#12213F', fontWeight: 600 }}>{formatDate(q.date)}</span>
        </div>
      </div>

      {/* ── Row 2.5: Subject / Purpose Badge if present ───────────────────── */}
      {q.reference && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '4px 9px',
          background: 'rgba(185, 138, 46, 0.08)',
          border: '1px solid rgba(185, 138, 46, 0.22)',
          borderRadius: '6px',
          marginBottom: '12px',
          fontSize: '11px',
          color: '#8A6417',
          fontWeight: 600,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis'
        }}>
          <span style={{ fontSize: '9px', textTransform: 'uppercase', letterSpacing: '0.5px', color: '#B98A2E', fontWeight: 800 }}>Subject:</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', color: '#12213F', fontWeight: 600 }}>{q.reference}</span>
        </div>
      )}

      {/* ── Fade-edge divider ───────────────────────────────────────────────── */}
      <div style={{
        height:     '1px',
        background: 'linear-gradient(90deg, transparent, #EAE5D8 15%, #EAE5D8 85%, transparent)',
        margin:     '0 0 12px 0',
      }} />

      {/* ── Row 3: Values ──────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: '12px' }}>

        {/* Left: Value Ex. GST (muted, secondary) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          <span style={{
            fontSize:      '9px',
            fontWeight:     600,
            letterSpacing: '0.8px',
            textTransform: 'uppercase',
            color:         '#767F9C',
            marginBottom:  '2px',
          }}>
            Value Ex. GST
          </span>
          <span style={{
            fontFamily:        'Plus Jakarta Sans, sans-serif',
            fontWeight:         700,
            fontSize:          '14px',
            color:             '#A6ACC0',
            fontVariantNumeric:'tabular-nums',
          }}>
            ₹{Math.round(parseFloat(q.subtotal) || 0).toLocaleString('en-IN')}
          </span>
        </div>

        {/* Right: Grand Inc. GST (hero number) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
          <span style={{
            fontSize:      '9px',
            fontWeight:     600,
            letterSpacing: '0.8px',
            textTransform: 'uppercase',
            color:         '#8A6417',
            marginBottom:  '2px',
          }}>
            Grand Inc. GST
          </span>
          <span style={{
            fontFamily:        'Plus Jakarta Sans, sans-serif',
            fontWeight:         800,
            fontSize:          '19px',
            color:             '#0D1B33',
            letterSpacing:     '-0.2px',
            fontVariantNumeric:'tabular-nums',
            lineHeight:         1.1,
          }}>
            ₹{Math.round(parseFloat(q.total) || 0).toLocaleString('en-IN')}
          </span>
          {/* Gold gradient underline accent below the hero number */}
          <div style={{
            height:       '2px',
            marginTop:    '3px',
            width:        '100%',
            background:   'linear-gradient(90deg, transparent, #B98A2E 60%, #B98A2E)',
            borderRadius: '2px',
          }} />
        </div>
      </div>

      {/* ── Row 4: Action bar ──────────────────────────────────────────────── */}
      {/* 
        One pill-shaped container. Load & Duplicate: flex:1 equal width.
        Delete: fixed 40px icon-only. Each separated by a 1px #EAE5D8 divider border.
        Hover states driven by React state (not CSS) so global stylesheet cannot override.
      */}
      <div style={{
        display:      'flex',
        alignItems:   'stretch',
        border:       '1px solid #EAE5D8',
        borderRadius: '10px',
        overflow:     'hidden',
      }}>

        {/* Load */}
        <button
          onClick={(e) => { e.stopPropagation(); onEdit(e); }}
          onMouseEnter={() => setLoadHover(true)}
          onMouseLeave={() => setLoadHover(false)}
          title="Load & Edit Quote"
          style={{
            ...btnBase,
            flex:        1,
            borderRight: '1px solid #EAE5D8',
            background:  loadHover ? '#FBF6EA' : 'transparent',
            color:       loadHover ? '#8A6417' : '#12213F',
          }}
        >
          <Edit3 size={13} strokeWidth={2} stroke="currentColor" />
          Load
        </button>

        {/* Duplicate */}
        <button
          onClick={(e) => { e.stopPropagation(); onDuplicate(e); }}
          onMouseEnter={() => setDupHover(true)}
          onMouseLeave={() => setDupHover(false)}
          title="Duplicate Quote"
          style={{
            ...btnBase,
            flex:        1,
            borderRight: isAdmin ? '1px solid #EAE5D8' : 'none',
            background:  dupHover ? '#FBF6EA' : 'transparent',
            color:       dupHover ? '#8A6417' : '#12213F',
          }}
        >
          <Copy size={13} strokeWidth={2} stroke="currentColor" />
          Duplicate
        </button>

        {/* Push to Projects (only when Finalised / Approved) */}
        {(q.status === 'Finalised' || q.status === 'Approved') && (
          <button
            disabled={isPushed}
            onClick={(e) => { e.stopPropagation(); if (!isPushed) onPushToProjects(); }}
            title={isPushed ? 'Already in Projects Lite' : 'Push Quote, Items & Milestones to Projects Lite'}
            style={{
              ...btnBase,
              flex: 1,
              borderRight: isAdmin ? '1px solid #EAE5D8' : 'none',
              background: isPushed ? '#ECFDF5' : '#F0FDFA',
              color: isPushed ? '#059669' : '#0F766E',
              cursor: isPushed ? 'default' : 'pointer',
              opacity: isPushed ? 0.85 : 1,
            }}
          >
            {isPushed ? <Check size={13} strokeWidth={2.5} /> : <FolderUp size={13} strokeWidth={2} />}
            {isPushed ? 'In Projects' : 'To Projects'}
          </button>
        )}

        {/* Delete — fixed 40px, icon only (Admin Only) */}
        {isAdmin && (
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(e); }}
            onMouseEnter={() => setDelHover(true)}
            onMouseLeave={() => setDelHover(false)}
            title="Delete Quote"
            style={{
              ...btnBase,
              flex:       'none',
              width:      '40px',
              padding:    '7px 0',
              background: delHover ? '#FBF1EE' : 'transparent',
              color:      delHover ? '#B4483A' : '#9C8A78',
            }}
          >
            <Trash2 size={13} strokeWidth={2} stroke="currentColor" />
          </button>
        )}

      </div>
    </div>
  );
}
