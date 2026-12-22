import React, { useEffect, useState } from 'react';
import { Printer, Loader2, AlertCircle } from 'lucide-react';
import DocumentPreview from './DocumentPreview';
import { DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY } from '../utils/db';

export default function PublicQuoteView({ token, isPreview = false }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState(null);
  const [branding, setBranding] = useState({ companyLogo: null, bankDetails: null, logoHeight: 40 });

  // Enable native page scrolling on public share links (overrides main app's body overflow: hidden)
  useEffect(() => {
    document.body.classList.add('public-quote-mode');
    document.documentElement.classList.add('public-quote-mode');
    return () => {
      document.body.classList.remove('public-quote-mode');
      document.documentElement.classList.remove('public-quote-mode');
    };
  }, []);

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
        minHeight: '100dvh',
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
        <span style={{ fontSize: '14px', fontWeight: 600 }}>Loading quote…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#F4F4F2',
        fontFamily: 'Inter, sans-serif',
        padding: '20px'
      }}>
        <div style={{
          maxWidth: '420px',
          width: '100%',
          background: '#FFFFFF',
          borderTop: '4px solid #DC2626',
          borderRadius: '10px',
          padding: '32px 24px',
          textAlign: 'center',
          boxShadow: '0 10px 30px rgba(0,0,0,0.08)'
        }}>
          <AlertCircle size={32} style={{ color: '#DC2626', margin: '0 auto 12px' }} />
          <h2 style={{ margin: '0 0 8px', fontSize: '18px', fontWeight: 700, color: '#12213F' }}>
            Quote Unavailable
          </h2>
          <p style={{ margin: 0, fontSize: '14px', color: '#4B5563', lineHeight: 1.5 }}>
            {error}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      minHeight: '100dvh',
      width: '100%',
      background: '#ECEAE4',
      fontFamily: 'Inter, sans-serif',
      paddingBottom: '48px',
      boxSizing: 'border-box'
    }}>
      {/* Sticky thumb-friendly top bar (hidden when printing PDF) */}
      <div className="no-print pq-topbar" style={{
        position: 'sticky',
        top: 0,
        zIndex: 50,
        width: '100%',
        background: '#0D1B33',
        color: '#FFFFFF',
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        boxShadow: '0 2px 14px rgba(13,27,51,0.22)',
        boxSizing: 'border-box'
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
          <strong style={{
            fontSize: '14px',
            letterSpacing: '0.03em',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            fontFamily: 'Plus Jakarta Sans, sans-serif'
          }}>
            {quote.quote_number}
          </strong>
          {isPreview ? (
            <span style={{
              fontSize: '10px',
              fontWeight: 700,
              color: '#FCD34D',
              whiteSpace: 'nowrap'
            }}>
              Preview (not counted)
            </span>
          ) : (
            <span style={{ fontSize: '10.5px', color: '#B9C2D6', whiteSpace: 'nowrap' }}>
              Meaven Designs
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '7px',
            background: '#B8933E',
            color: '#FFFFFF',
            border: 'none',
            minHeight: '42px',
            padding: '10px 18px',
            borderRadius: '10px',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
            WebkitTapHighlightColor: 'transparent'
          }}
        >
          <Printer size={16} /> Download PDF
        </button>
      </div>

      {/* Full-width readable container across phone, tablet & laptop */}
      <div className="pq-wrapper" style={{ padding: '24px 16px', width: '100%', boxSizing: 'border-box' }}>
        <div style={{ width: '100%', maxWidth: '820px', margin: '0 auto' }}>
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
