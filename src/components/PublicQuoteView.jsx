import React, { useEffect, useState } from 'react';
import { Printer, Loader2, AlertCircle } from 'lucide-react';
import DocumentPreview from './DocumentPreview';
import { DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY } from '../utils/db';

export default function PublicQuoteView({ token, isPreview = false }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState(null);
  const [branding, setBranding] = useState({ companyLogo: null, bankDetails: null, logoHeight: 40 });

  useEffect(() => {
    let active = true;
    const loadSharedQuote = async () => {
      setLoading(true);
      setError('');
      try {
        const resp = await fetch(`${DEFAULT_SUPABASE_URL}/functions/v1/quote-view`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: DEFAULT_SUPABASE_ANON_KEY
          },
          body: JSON.stringify({ action: 'view', token, preview: isPreview })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data?.ok || !data?.quote) {
          throw new Error(data?.error || 'Could not load this quote. The link may be invalid or expired.');
        }
        if (active) {
          setQuote(data.quote);
          if (data.branding) setBranding(data.branding);
          const cName = (data.quote.client_name || '').trim();
          const qNum = data.quote.quote_number || 'Quote';
          document.title = cName ? `${qNum} - ${cName}` : qNum;
        }
      } catch (err) {
        if (active) setError(err.message || 'Unable to load quote.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadSharedQuote();
    return () => { active = false; };
  }, [token, isPreview]);

  if (loading) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F4F4F2',
        fontFamily: 'Inter, sans-serif',
        color: '#12213F',
        gap: '12px'
      }}>
        <Loader2 size={28} className="animate-spin" style={{ color: '#B8933E' }} />
        <span style={{ fontSize: '13px', fontWeight: 600 }}>Loading quote…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F4F4F2',
        fontFamily: 'Inter, sans-serif',
        padding: '20px'
      }}>
        <div style={{
          maxWidth: '420px',
          background: '#FFFFFF',
          borderTop: '4px solid #DC2626',
          borderRadius: '10px',
          padding: '32px 28px',
          textAlign: 'center',
          boxShadow: '0 10px 30px rgba(0,0,0,0.08)'
        }}>
          <AlertCircle size={32} style={{ color: '#DC2626', margin: '0 auto 12px' }} />
          <h2 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 700, color: '#12213F' }}>
            Quote Unavailable
          </h2>
          <p style={{ margin: 0, fontSize: '13px', color: '#4B5563', lineHeight: 1.5 }}>
            {error}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#ECEAE4', fontFamily: 'Inter, sans-serif', paddingBottom: '48px' }}>
      {/* Clean top bar for client (hidden when printing PDF) */}
      <div className="no-print" style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        background: '#0D1B33',
        color: '#FFFFFF',
        padding: '12px 20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        boxShadow: '0 2px 12px rgba(13,27,51,0.18)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <strong style={{ fontSize: '13px', letterSpacing: '0.03em', whiteSpace: 'nowrap' }}>
            {quote.quote_number}
          </strong>
          {isPreview && (
            <span style={{
              fontSize: '9.5px',
              fontWeight: 700,
              textTransform: 'uppercase',
              padding: '2px 8px',
              borderRadius: '100px',
              background: 'rgba(245,158,11,0.2)',
              color: '#FCD34D',
              border: '1px solid rgba(252,211,77,0.4)'
            }}>
              Preview Mode (view not counted)
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            background: '#B8933E',
            color: '#FFFFFF',
            border: 'none',
            padding: '8px 16px',
            borderRadius: '8px',
            fontSize: '12px',
            fontWeight: 700,
            cursor: 'pointer',
            whiteSpace: 'nowrap'
          }}
        >
          <Printer size={14} /> Download / Print PDF
        </button>
      </div>

      {/* Responsive wrapper so mobile WhatsApp browsers can scroll/view comfortably */}
      <div style={{ padding: '24px 14px', overflowX: 'auto' }}>
        <div style={{ maxWidth: '820px', margin: '0 auto', minWidth: '320px' }}>
          <DocumentPreview
            quote={quote}
            settings={{
              companyLogo: branding.companyLogo,
              bankDetails: branding.bankDetails || {},
              logoHeight: branding.logoHeight || 40
            }}
          />
        </div>
      </div>
    </div>
  );
}
