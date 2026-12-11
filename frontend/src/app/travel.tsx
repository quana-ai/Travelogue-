'use client';

/*
 * Travel features: plan a travel, active-travel scanning, travel dashboard with
 * submission, status tracker, travel history, and the support/menu panels.
 * Kept separate from page.tsx so existing bill features stay untouched.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';

export type TravelStatus = 'PENDING' | 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED';

export type Travel = {
  id: string;
  name: string;
  origin: string;
  destination: string;
  places: string[];
  type: 'BUSINESS' | 'PERSONAL';
  startAt: string;
  endAt: string;
  isActive: boolean;
  status: TravelStatus;
  statusHistory: { status: TravelStatus; at: string }[];
  submittedAt: string | null;
  billCount: number;
  personalTotal: number;
  businessTotal: number;
  total: number;
};

export type MenuPanel = 'team' | 'how' | 'protect' | 'bug';

export const STATUS_STEPS: { id: TravelStatus; label: string }[] = [
  { id: 'PENDING', label: 'Pending' },
  { id: 'SUBMITTED', label: 'Submitted to Finance' },
  { id: 'UNDER_REVIEW', label: 'Under Review' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'REJECTED', label: 'Rejected' },
];

export const statusLabel = (s: string) => STATUS_STEPS.find(x => x.id === s)?.label || s;

/** Support team. Put each member's photo in frontend/public/team/ and set `photo` (e.g. '/team/st.jpg'). */
export const SUPPORT_CONTACTS: { name: string; role: string; initials: string; photo?: string }[] = [
  { name: 'Subhashnee Thakur', role: 'Support', initials: 'ST', photo: '/team/subhashnee.png' },
  { name: 'Prasoon Mishra', role: 'Support', initials: 'PM' },
];

/* ---------- helpers ---------- */
export const inr = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n || 0);

const dDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const dDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const dShort = (d: string) => {
  const x = new Date(d);
  return isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const dRange = (a: string, b: string) => {
  const s = new Date(a);
  const e = new Date(b);
  const sameYear = s.getFullYear() === e.getFullYear();
  const sOpt: Intl.DateTimeFormatOptions = sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' };
  return `${s.toLocaleDateString('en-IN', sOpt)} – ${e.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
};

const amountOf = (v: string) => {
  const n = Number(String(v || '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Request failed');

const SEEN_KEY = 'travelogue_travel_status_seen';

/* ---------- small pieces ---------- */
export function StatusPill({ status }: { status: string }) {
  return <span className={`tv-pill st-${status.toLowerCase()}`}>{statusLabel(status)}</span>;
}

/** Vertical tracker: Pending → Submitted → Under review → Approved / Rejected. */
export function StatusTracker({ travel }: { travel: Travel }) {
  const order: TravelStatus[] = ['PENDING', 'SUBMITTED', 'UNDER_REVIEW'];
  const reached = (s: TravelStatus) => {
    if (s === 'APPROVED' || s === 'REJECTED') return travel.status === s;
    const cur = travel.status === 'APPROVED' || travel.status === 'REJECTED' ? 3 : order.indexOf(travel.status);
    return order.indexOf(s) <= cur;
  };
  const when = (s: TravelStatus) => [...travel.statusHistory].reverse().find(h => h.status === s)?.at;
  return (
    <ol className="tv-track" aria-label="Expense status">
      {STATUS_STEPS.map(step => {
        const done = reached(step.id);
        const current = travel.status === step.id;
        const at = when(step.id);
        return (
          <li key={step.id} className={`${done ? 'done' : ''}${current ? ' cur' : ''} st-${step.id.toLowerCase()}`}>
            <i aria-hidden="true" />
            <span className="g">
              <b>{step.label}</b>
              <span className="sm mut">
                {current ? (at ? `Current · ${dDateTime(at)}` : 'Current') : at ? dDateTime(at) : step.id === 'APPROVED' || step.id === 'REJECTED' ? 'Decided by Finance' : 'Not yet'}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- icons (simple line icons, inherit text colour) ---------- */
const ICONS: Record<string, React.ReactNode> = {
  scan: <><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2" /><path d="M8 9h8M8 12h8M8 15h5" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  support: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /><path d="M4.9 4.9l4.3 4.3M14.8 14.8l4.3 4.3M14.8 9.2l4.3-4.3M4.9 19.1l4.3-4.3" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" /></>,
  route: <><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /><path d="M12 19h4.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H12" /></>,
  shield: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
  bug: <><rect x="7" y="7" width="10" height="13" rx="5" /><path d="M9 7a3 3 0 0 1 6 0M3 13h4M17 13h4M4 8l3 2M20 8l-3 2M4 19l3-2M20 19l-3-2M12 11v8" /></>,
  chevron: <path d="M6 9l6 6 6-6" />,
  trash: <><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></>,
  camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="M8 12l3 3 5-6" /></>,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  send: <><path d="M21 3L10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  clip: <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  badge: <><path d="M12 2l2.4 1.8 3-.2.9 2.9 2.5 1.7-1 2.8 1 2.8-2.5 1.7-.9 2.9-3-.2L12 22l-2.4-1.8-3 .2-.9-2.9-2.5-1.7 1-2.8-1-2.8 2.5-1.7.9-2.9 3 .2z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
  tick: <path d="M5 12.5l4.5 4.5L19 7.5" strokeWidth="3.2" />,
  info: <><circle cx="12" cy="12" r="9.5" /><path d="M12 11v6" strokeWidth="2.4" /><circle cx="12" cy="7.4" r="1.3" fill="currentColor" stroke="none" /></>,
  pencil: <><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
};

export function Icon({ name, size = 20 }: { name: keyof typeof ICONS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  );
}

/** Person pulling a trolley suitcase; legs, arm and bag move like a walking GIF. */
export function TravellerIcon({ size = 26, still = false }: { size?: number; still?: boolean }) {
  return (
    <svg className={`tv-walker${still ? ' still' : ''}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <g className="w-ground" strokeWidth="1.2" opacity=".45"><path d="M1 31.2h4M9 31.2h4M17 31.2h4M25 31.2h4M33 31.2h4" /></g>
      <g className="w-bag">
        <rect x="2.6" y="17" width="8.4" height="9.6" rx="1.8" fill="currentColor" stroke="none" />
        <path d="M10.6 18.2L14.2 14.4" strokeWidth="1.5" />
        <circle cx="5" cy="28.4" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="8.8" cy="28.4" r="1.5" fill="currentColor" stroke="none" />
      </g>
      <g className="w-body">
        <circle cx="19.4" cy="4.8" r="2.6" fill="currentColor" stroke="none" />
        <g className="w-leg a"><path d="M17.6 17.2L19.6 23.2L21.4 29" strokeWidth="2.8" /></g>
        <g className="w-leg b"><path d="M17.6 17.2L15.6 23L13.8 28.6" strokeWidth="2.8" /></g>
        <path d="M18.9 9.4L17.6 17.2" strokeWidth="3.6" />
        <path d="M18.6 10.6L16.2 13.4L14.4 14.4" strokeWidth="2.2" />
        <g className="w-arm"><path d="M19 10.8L21.4 14L23.4 16" strokeWidth="2.2" /></g>
      </g>
    </svg>
  );
}

/* ---------- scan button ---------- */
/** Large floating "Scan bill" button with a gentle animation, the same with or without an active travel. */
export function ScanButton({ active, onScan, inline = false, label = 'Scan bill' }: { active: Travel | null; onScan: () => void; inline?: boolean; label?: string }) {
  return (
    <button type="button" className={`tv-fab-lg${inline ? ' tv-fab-inline' : ''}`} onClick={onScan}
      aria-label={active ? `${label} into ${active.name}` : label} title={active ? `Scan bill · adds to ${active.name}` : 'Scan bill'}>
      <span className="ring" aria-hidden="true" />
      <span className="ic"><Icon name="scan" size={24} /><span className="beam" aria-hidden="true" /></span>
      <span>{label}</span>
    </button>
  );
}

/* ---------- home card ---------- */
export function TravelHomeCard({ active, onCreate, onOpen }: { active: Travel | null; onCreate: () => void; onOpen: (id: string) => void }) {
  if (active) {
    return (
      <button type="button" className="tv-active" onClick={() => onOpen(active.id)}>
        <span className="tv-r">
          <span className="tv-pill live">● Active {active.type === 'PERSONAL' ? 'personal' : 'business'} travel</span>
          <span className="sm">Until {dDateTime(active.endAt)}</span>
        </span>
        <b className="nm">{active.name}</b>
        <span className="sm">{active.origin} → {active.destination}</span>
        <span className="tv-r stats">
          <span>{active.billCount} bill{active.billCount === 1 ? '' : 's'}</span>
          <span className="amt">{inr(active.total)}</span>
        </span>
        <span className="sm hint">New scans are added to this travel automatically ›</span>
      </button>
    );
  }
  return (
    <div className="tv-plan">
      <span className="tv-plan-ic" aria-hidden="true"><TravellerIcon size={26} /></span>
      <b className="tv-plan-t">Plan your trip</b>
      <button type="button" className="tv-cta" onClick={onCreate}>Keep Your Travel Sorted</button>
    </div>
  );
}

/* ---------- confirmation popup ---------- */
export function ConfirmDialog({ title, message, confirmLabel = 'Delete', onConfirm, onCancel }: {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="tv-modal-back tv-center" onClick={e => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className="tv-modal tv-confirm-dlg" role="alertdialog" aria-modal="true" aria-labelledby="tv-cd-t" aria-describedby="tv-cd-m">
        <span className="tv-cd-ic" aria-hidden="true"><Icon name="trash" size={22} /></span>
        <h3 id="tv-cd-t">{title}</h3>
        <p id="tv-cd-m" className="sm mut">{message}</p>
        <div className="tv-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="btn tv-danger" disabled={busy}
            onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
            {busy ? 'Please wait…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- creation flow ---------- */
const toDateInput = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Date field that opens the calendar when clicked anywhere, not only on the small icon. */
function DateField({ id, label, value, min, onChange }: { id: string; label: string; value: string; min?: string; onChange: (v: string) => void }) {
  return (
    <div className="tv-date">
      <label htmlFor={id}>{label}</label>
      <div className="tv-date-box">
        <Icon name="calendar" size={18} />
        <input id={id} type="date" value={value} min={min} onChange={e => onChange(e.target.value)}
          onClick={e => { try { (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.(); } catch { /* not supported */ } }} />
      </div>
    </div>
  );
}

export function TravelForm({ onClose, onCreated }: { onClose: () => void; onCreated: (t: Travel) => void }) {
  const today = new Date();
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [type, setType] = useState<'BUSINESS' | 'PERSONAL'>('BUSINESS');
  const [from, setFrom] = useState(toDateInput(today));
  const [to, setTo] = useState(toDateInput(new Date(today.getTime() + 3 * 864e5)));
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setMsg('');
    if (!origin.trim() || !destination.trim()) return setMsg('Enter where you start from and your destination.');
    if (!from || !to) return setMsg('Choose the From and To dates.');
    if (to < from) return setMsg('The To date must be on or after the From date.');
    // From = start of that day, To = end of that day, in the user's local time.
    const startAt = new Date(`${from}T00:00:00`);
    const endAt = new Date(`${to}T23:59:59`);
    setSaving(true);
    try {
      const t = await api.createTravel({
        name: name.trim() || undefined,
        origin: origin.trim(),
        destination: destination.trim(),
        places: [],
        type,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
      });
      onCreated(t);
    } catch (err) {
      setMsg(errText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="tv-modal-back" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tv-modal" role="dialog" aria-modal="true" aria-labelledby="tv-form-title">
        <div className="tv-modal-head">
          <h3 id="tv-form-title">Plan your travel</h3>
          <button type="button" className="x" onClick={onClose} aria-label="Close"></button>
        </div>
        <label htmlFor="tv-name">Travel name</label>
        <input id="tv-name" type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Mumbai client visit" maxLength={80} />

        <section className="tv-step">
          <h4><span className="n">1</span>Where?</h4>
          <div className="tv-two">
            <div>
              <label htmlFor="tv-from">Starting location</label>
              <input id="tv-from" type="text" value={origin} onChange={e => setOrigin(e.target.value)} placeholder="Bengaluru" maxLength={80} />
            </div>
            <div>
              <label htmlFor="tv-to">Destination</label>
              <input id="tv-to" type="text" value={destination} onChange={e => setDestination(e.target.value)} placeholder="Mumbai" maxLength={80} />
            </div>
          </div>
        </section>

        <section className="tv-step">
          <h4><span className="n">2</span>Travel type</h4>
          <label htmlFor="tv-type" className="sr-only">Travel type</label>
          <select id="tv-type" value={type} onChange={e => setType(e.target.value as 'BUSINESS' | 'PERSONAL')}>
            <option value="BUSINESS">Business travel</option>
            <option value="PERSONAL">Personal travel</option>
          </select>
        </section>

        <section className="tv-step">
          <h4><span className="n">3</span>When?</h4>
          <div className="tv-two">
            <DateField id="tv-start" label="From" value={from} onChange={v => { setFrom(v); if (to < v) setTo(v); }} />
            <DateField id="tv-end" label="To" value={to} min={from} onChange={setTo} />
          </div>
        </section>

        {msg && <div className="msg err">{msg}</div>}
        <div className="tv-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn p" onClick={submit} disabled={saving}>{saving ? 'Creating…' : 'Start travel'}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- all trips page ---------- */
export const PERSONAL_NOTE = 'Your personal expenses will not be visible to Finance.';

export function InfoTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="tv-tip">
      <button type="button" className="tv-tip-btn" aria-label="More information" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name="info" size={18} />
      </button>
      {open && <span className="tv-tip-pop" role="note">{text}</span>}
    </span>
  );
}

export type TripBill = { id: string; m: string; date: string; added: string; total: string | number; cur: string; travelId: string; pers: boolean };

export function TravelsList({ travels, bills = [], onOpen, onOpenBill, onCreate, onChanged }: { travels: Travel[]; bills?: TripBill[]; onOpen: (id: string) => void; onOpenBill?: (id: string) => void; onCreate: () => void; onChanged: () => void }) {
  const [toDelete, setToDelete] = useState<Travel | null>(null);
  const [err, setErr] = useState('');
  const years = useMemo(() => [...new Set(travels.map(t => new Date(t.startAt).getFullYear()))].sort((a, b) => b - a), [travels]);
  const [year, setYear] = useState<number | 'all'>('all');
  const shown = year === 'all' ? travels : travels.filter(t => new Date(t.startAt).getFullYear() === year);
  return (
    <>
      <div className="dash-head tv-trips-head">
        <h2>All Trips <InfoTip text={PERSONAL_NOTE} /></h2>
        {years.length > 0 && (
          <select aria-label="Year" className="tv-year-sel" value={String(year)} onChange={e => setYear(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
            <option value="all">All years</option>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        )}
      </div>
      {err && <div className="msg err">{err}</div>}
      {!shown.length ? (
        <div className="card empty"><p className="mut sm">{travels.length ? 'No trips in this year.' : 'No trips yet. Create one and your scanned bills will be grouped automatically.'}</p></div>
      ) : (
        <div className="tv-list">
          {shown.map(t => (
            <div key={t.id} className={`tv-card tv-trip${t.isActive ? ' live' : ''}`}>
              <button type="button" className="tv-card-main" onClick={() => onOpen(t.id)}>
                <span className="g">
                  <span className="sm mut">{dRange(t.startAt, t.endAt)}</span>
                  <b>{t.name}</b>
                  <b className="tv-trip-total">{inr(t.total)}</b>
                  <span className="sm tv-split">
                    <span>Personal <b>{inr(t.personalTotal)}</b></span>
                    {t.type !== 'PERSONAL' && <span>Business <b>{inr(t.businessTotal)}</b></span>}
                  </span>
                </span>
                <span className="r">
                  {t.isActive ? <span className="tv-pill live">Active</span> : t.type === 'PERSONAL' ? <span className="tv-pill">Personal</span> : <StatusPill status={t.status} />}
                </span>
              </button>
              {(() => {
                const list = bills.filter(b => b.travelId === t.id);
                return (
                  <ul className="tv-trip-bills" aria-label={`Bills in ${t.name}`}>
                    {!list.length && <li className="sm mut">No bills in this trip yet.</li>}
                    {list.map(b => (
                      <li key={b.id}>
                        <button type="button" onClick={() => onOpenBill?.(b.id)}>
                          <span className="sm mut">{dShort(b.date || String(b.added).slice(0, 10))}</span>
                          <b className="tv-tb-m">{b.m}</b>
                          <b>{b.cur} {Number(String(b.total).replace(/,/g, '') || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
                        </button>
                      </li>
                    ))}
                  </ul>
                );
              })()}
              <button type="button" className="tv-card-del" onClick={() => setToDelete(t)} aria-label={`Delete trip ${t.name}`} title="Delete trip">
                <Icon name="trash" size={18} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="tv-create-row">
        <button type="button" className="tv-create" onClick={onCreate}><span aria-hidden="true">+</span> Create trip</button>
      </div>
      {toDelete && (
        <ConfirmDialog
          title="Are you sure you want to delete this?"
          message={`"${toDelete.name}" will be removed. Its bills are kept but will no longer belong to a trip.`}
          onCancel={() => setToDelete(null)}
          onConfirm={async () => {
            try {
              await api.deleteTravel(toDelete.id);
              setToDelete(null);
              setErr('');
              onChanged();
            } catch (e) {
              setErr(errText(e));
              setToDelete(null);
            }
          }}
        />
      )}
    </>
  );
}

/* ---------- travel dashboard ---------- */
export function TravelDashboard({ travelId, onChanged, onOpenBill, onScan, onDeleted }: {
  travelId: string;
  onChanged: () => void;
  onDeleted: () => void;
  onOpenBill: (id: string) => void;
  onScan: () => void;
}) {
  const [data, setData] = useState<(Travel & { bills: any[] }) | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'business' | 'personal'>('business');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [askDelete, setAskDelete] = useState(false);
  const [askEnd, setAskEnd] = useState(false);

  const load = async () => {
    try {
      setData(await api.getTravel(travelId));
      setErr('');
    } catch (e) {
      setErr(errText(e));
    }
  };

  useEffect(() => { void load(); }, [travelId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="msg err">{err}</div>;
  if (!data) return <div className="spin" />;

  const personalTrip = data.type === 'PERSONAL';
  // A personal trip has only personal bills: none of them ever reach Finance.
  const bills = personalTrip ? data.bills : data.bills.filter(b => (tab === 'personal' ? b.isPersonal : !b.isPersonal));
  const canSubmit = !personalTrip && (data.status === 'PENDING' || data.status === 'REJECTED');
  const businessCount = data.bills.filter(b => !b.isPersonal && b.status !== 'INVALID_DOCUMENT').length;

  const submit = async () => {
    setBusy(true);
    try {
      await api.submitTravel(travelId);
      setConfirm(false);
      setNote('Business expenses submitted to Finance.');
      await load();
      onChanged();
    } catch (e) {
      setNote(errText(e));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  const endNow = async () => {
    try {
      await api.endTravel(travelId);
      await load();
      onChanged();
    } catch (e) {
      setNote(errText(e));
    }
  };

  return (
    <>
      <div className="tv-head">
        <div>
          <h2>{data.name}</h2>
          <p className="sm mut">{data.origin} → {data.destination} · {dRange(data.startAt, data.endAt)} · {data.type === 'PERSONAL' ? 'Personal travel' : 'Business travel'}</p>
          {data.places.length > 0 && (
            <div className="tv-chips">{data.places.map((p, i) => <span key={p} className={`tv-chip c${i % 5}`}>{p}</span>)}</div>
          )}
        </div>
        <div className="tv-head-r">
          {data.isActive ? <span className="tv-pill live">● Active</span> : personalTrip ? <span className="tv-pill">Personal</span> : <StatusPill status={data.status} />}
          {data.isActive && <button type="button" className="btn lnk" onClick={() => setAskEnd(true)}>End trip</button>}
          <button type="button" className="tv-del-text" onClick={() => setAskDelete(true)}><Icon name="trash" size={16} /> Delete trip</button>
        </div>
      </div>

      <div className="tv-sum">
        <div className="tv-stat personal"><span>Personal expenses <InfoTip text={PERSONAL_NOTE} /></span><b>{inr(data.personalTotal)}</b></div>
        {!personalTrip && <div className="tv-stat business"><span>Finance expenses (business)</span><b>{inr(data.businessTotal)}</b></div>}
        <div className="tv-stat total"><span>Total travel expenses</span><b>{inr(data.total)}</b></div>
      </div>

      <div className="tv-grid">
        <div>
          {!personalTrip && <div className="seg tv-seg" role="group" aria-label="Expense view">
            <button type="button" className={tab === 'business' ? 'on' : ''} onClick={() => setTab('business')}>Business view ({data.bills.filter(b => !b.isPersonal).length})</button>
            <button type="button" className={tab === 'personal' ? 'on' : ''} onClick={() => setTab('personal')}>Personal view ({data.bills.filter(b => b.isPersonal).length})</button>
          </div>}
          {personalTrip && <p className="sm mut">{PERSONAL_NOTE}</p>}
          {!bills.length ? (
            <div className="card empty"><p className="mut sm">No {personalTrip ? 'personal' : tab} bills in this trip yet.{data.isActive ? ' Scan a bill and it lands here.' : ''}</p></div>
          ) : (
            <div className="tv-list">
              {bills.map(b => (
                <button key={b.id} type="button" className="tv-row" onClick={() => onOpenBill(b.id)}>
                  <span className="g"><b>{b.merchant}</b><span className="sm mut">{b.date ? dDate(b.date) : 'No date'}{b.category ? ' · ' + b.category : ''}</span></span>
                  <span className="amt">{inr(amountOf(b.total))}</span>
                </button>
              ))}
            </div>
          )}
          {!personalTrip && tab === 'business' && (
            <div className="tv-submit">
              {canSubmit ? (
                <button type="button" className="btn p" onClick={() => setConfirm(true)} disabled={!businessCount}>
                  {data.status === 'REJECTED' ? 'Resubmit to Finance' : 'Submit to Finance'}
                </button>
              ) : (
                <p className="sm mut">Submitted to Finance{data.submittedAt ? ` on ${dDateTime(data.submittedAt)}` : ''}.</p>
              )}
              {canSubmit && !businessCount && <p className="sm mut">Add a business bill to submit.</p>}
            </div>
          )}
          {note && <div className="msg info">{note}</div>}
        </div>
        {!personalTrip && (
          <aside className="card tv-track-card">
            <h3>Expense status</h3>
            <StatusTracker travel={data} />
          </aside>
        )}
      </div>

      {askEnd && (
        <ConfirmDialog
          title="Are you sure you want to end this trip?"
          message="New scans will no longer be added to it."
          confirmLabel="End trip"
          onCancel={() => setAskEnd(false)}
          onConfirm={async () => { setAskEnd(false); await endNow(); }}
        />
      )}

      {askDelete && (
        <ConfirmDialog
          title="Are you sure you want to delete this?"
          message={`"${data.name}" will be removed. Its bills are kept but will no longer belong to a trip.`}
          onCancel={() => setAskDelete(false)}
          onConfirm={async () => {
            try {
              await api.deleteTravel(travelId);
              setAskDelete(false);
              onDeleted();
            } catch (e) {
              setNote(errText(e));
              setAskDelete(false);
            }
          }}
        />
      )}

      {confirm && (
        <div className="tv-modal-back" onClick={e => { if (e.target === e.currentTarget) setConfirm(false); }}>
          <div className="tv-modal sm-modal" role="dialog" aria-modal="true" aria-labelledby="tv-confirm-title">
            <div className="tv-modal-head">
              <h3 id="tv-confirm-title">Submit to Finance?</h3>
              <button type="button" className="x" onClick={() => setConfirm(false)} aria-label="Close"></button>
            </div>
            <p className="sm mut">{data.name} · {dRange(data.startAt, data.endAt)}</p>
            <div className="tv-confirm">
              <div className="personal"><span>Personal expenses</span><b>{inr(data.personalTotal)}</b><em>Not submitted</em></div>
              <div className="business"><span>Business expenses</span><b>{inr(data.businessTotal)}</b><em>{businessCount} bill{businessCount === 1 ? '' : 's'} will be submitted</em></div>
              <div className="total"><span>Total travel expenses</span><b>{inr(data.total)}</b></div>
            </div>
            <p className="sm mut">Only business expenses go to Finance. You can track the status here after submitting.</p>
            <div className="tv-actions">
              <button type="button" className="btn" onClick={() => setConfirm(false)}>Cancel</button>
              <button type="button" className="btn p" onClick={submit} disabled={busy}>{busy ? 'Submitting…' : 'Confirm and submit'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------- history ---------- */
export function TravelHistory({ travels, bills, onOpen }: { travels: Travel[]; bills: any[]; onOpen: (id: string) => void }) {
  const [mode, setMode] = useState<'year' | 'date'>('year');
  const years = useMemo(() => {
    const map = new Map<number, Map<number, Travel[]>>();
    for (const t of travels) {
      const d = new Date(t.startAt);
      const y = d.getFullYear();
      if (!map.has(y)) map.set(y, new Map());
      const months = map.get(y)!;
      if (!months.has(d.getMonth())) months.set(d.getMonth(), []);
      months.get(d.getMonth())!.push(t);
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]).map(([y, m]) => ({
      year: y,
      months: [...m.entries()].sort((a, b) => b[0] - a[0]),
    }));
  }, [travels]);
  const [sel, setSel] = useState<string>('');
  const selected = travels.find(t => t.id === sel) || travels[0];

  const itinerary = useMemo(() => {
    if (!selected) return [];
    const days: { key: string; date: Date; bills: any[] }[] = [];
    const start = new Date(selected.startAt);
    const end = new Date(selected.endAt);
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    let guard = 0;
    while (cur <= end && guard++ < 120) {
      const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
      days.push({ key, date: new Date(cur), bills: [] });
      cur.setDate(cur.getDate() + 1);
    }
    const tb = bills.filter(b => b.travelId === selected.id);
    for (const b of tb) {
      const key = String(b.date || b.added || '').slice(0, 10);
      const day = days.find(d => d.key === key);
      if (day) day.bills.push(b);
      else if (days.length) (key < days[0].key ? days[0] : days[days.length - 1]).bills.push(b);
    }
    return days;
  }, [selected, bills]);

  const monthName = (m: number) => new Date(2000, m, 1).toLocaleDateString('en-IN', { month: 'long' });

  return (
    <>
      <div className="dash-head">
        <h2>Travel history</h2>
        <div className="seg tv-seg small" role="group" aria-label="History view">
          <button type="button" className={mode === 'year' ? 'on' : ''} onClick={() => setMode('year')}>Year-wise</button>
          <button type="button" className={mode === 'date' ? 'on' : ''} onClick={() => setMode('date')}>Date-wise</button>
        </div>
      </div>
      {!travels.length ? (
        <div className="card empty"><p className="mut sm">Your travels will appear here by year, month and day.</p></div>
      ) : mode === 'year' ? (
        years.map(({ year, months }) => {
          const yTotal = months.flatMap(([, ts]) => ts).reduce((s, t) => s + t.total, 0);
          const yCount = months.reduce((s, [, ts]) => s + ts.length, 0);
          return (
            <section key={year} className="tv-year">
              <div className="tv-year-head"><h3>{year}</h3><span className="sm mut">{yCount} travel{yCount === 1 ? '' : 's'} · {inr(yTotal)}</span></div>
              {months.map(([m, ts], i) => (
                <div key={m} className={`tv-month${i === 0 ? ' first' : ''}`}>
                  <div className="tv-r"><b>{monthName(m)} {year}</b><span className="sm mut">{inr(ts.reduce((s, t) => s + t.total, 0))}</span></div>
                  {ts.map(t => (
                    <button key={t.id} type="button" className="tv-hrow" onClick={() => onOpen(t.id)}>
                      <span className="g">
                        <b>{t.name}</b>
                        <span className="sm mut">{[t.destination, ...t.places].join(', ')} · {dRange(t.startAt, t.endAt)}</span>
                        <span className="sm mut">Personal {inr(t.personalTotal)} · Business {inr(t.businessTotal)}</span>
                      </span>
                      <span className="r"><span className="amt">{inr(t.total)}</span>{t.isActive ? <span className="tv-pill live">Active</span> : <StatusPill status={t.status} />}</span>
                    </button>
                  ))}
                </div>
              ))}
            </section>
          );
        })
      ) : (
        <>
          <label htmlFor="tv-hsel">Travel</label>
          <select id="tv-hsel" value={selected?.id || ''} onChange={e => setSel(e.target.value)}>
            {travels.map(t => <option key={t.id} value={t.id}>{t.name} ({dRange(t.startAt, t.endAt)})</option>)}
          </select>
          {selected && (
            <div className="tv-days">
              {itinerary.map((d, i) => {
                const total = d.bills.reduce((s, b) => s + amountOf(b.total), 0);
                const where = i === 0 ? `${selected.origin} → ${selected.destination}` : i === itinerary.length - 1 && itinerary.length > 1 ? `${selected.destination} → ${selected.origin}` : selected.places[(i - 1) % Math.max(selected.places.length, 1)] || selected.destination;
                return (
                  <div key={d.key} className="tv-day">
                    <div className="tv-day-dot" aria-hidden="true">{i + 1}</div>
                    <div className="card">
                      <div className="tv-r"><b>{d.date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</b><span className="amt">{inr(total)}</span></div>
                      <p className="sm mut">Day {i + 1} · {where}</p>
                      {d.bills.length ? d.bills.map(b => (
                        <div key={b.id} className="tv-r tv-dline"><span>{b.m}<span className="sm mut"> · {b.pers ? 'Personal' : 'Business'}</span></span><span>{inr(amountOf(b.total))}</span></div>
                      )) : <p className="sm mut">No expenses</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
}

/* ---------- status notifications ---------- */
/** Pop-up shown when a travel's expense status changed since the user last saw it. */
export function StatusNotice({ travels }: { travels: Travel[] }) {
  const [changed, setChanged] = useState<Travel[]>([]);
  useEffect(() => {
    if (!travels.length) return;
    let seen: Record<string, string> = {};
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch { /* ignore */ }
    const fresh = travels.filter(t => t.status !== 'PENDING' && seen[t.id] && seen[t.id] !== t.status);
    const firstTime = travels.filter(t => t.status !== 'PENDING' && !seen[t.id]);
    const next: Record<string, string> = { ...seen };
    travels.forEach(t => { next[t.id] = t.status; });
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    const show = [...fresh, ...firstTime];
    if (show.length) setChanged(show);
  }, [travels]);

  useEffect(() => {
    if (!changed.length) return;
    const t = setTimeout(() => setChanged([]), 9000);
    return () => clearTimeout(t);
  }, [changed]);

  if (!changed.length) return null;
  return (
    <div className="tv-notice" role="status">
      <span className="bell" aria-hidden="true">🔔</span>
      <div className="g">
        {changed.slice(0, 3).map(t => (
          <span key={t.id}><b>{statusLabel(t.status)}</b> <span className="sm mut">· {t.name}</span></span>
        ))}
      </div>
      <button type="button" className="x" onClick={() => setChanged([])} aria-label="Dismiss"></button>
    </div>
  );
}

/* ---------- hamburger menu panels ---------- */
export const MENU_TITLES: Record<MenuPanel, string> = {
  team: 'Support',
  how: 'How it works',
  protect: 'How We Protect Your Data',
  bug: 'Report a bug',
};

export const SUPPORT_ITEMS: { id: MenuPanel; icon: string; label: string }[] = [
  { id: 'team', icon: 'users', label: 'Support' },
  { id: 'protect', icon: 'shield', label: 'How We Protect Your Data' },
];

export function MenuPanelBody({ panel, onReportBug, onStart }: { panel: MenuPanel; onReportBug?: () => void; onStart?: () => void }) {
  if (panel === 'team') {
    return (
      <div className="tv-menu-body">
        <p className="sm mut">Need help? Our support team is here for you.</p>
        <div className="tv-team">
          {SUPPORT_CONTACTS.map(c => (
            <div key={c.name} className="tv-member">
              {c.photo ? <img className="tv-photo" src={c.photo} alt="" /> : <i className="tv-photo" aria-hidden="true">{c.initials}</i>}
              <b>{c.name}</b>
              <span className="sm mut">{c.role}</span>
            </div>
          ))}
        </div>
        {onReportBug && (
          <button type="button" className="btn p tv-wide" onClick={onReportBug}><Icon name="bug" size={18} /> Report a Bug</button>
        )}
      </div>
    );
  }
  if (panel === 'how') {
    const steps: [string, string, string][] = [
      ['traveller', 'Create a Trip', 'Say where and when you are going.'],
      ['camera', 'Upload Your Bills', 'Take a photo or upload from your gallery.'],
      ['check', 'Review & Submit', 'Check the details, then submit business bills.'],
      ['badge', 'Finance Settled', 'Finance reviews and settles your claim.'],
      ['folder', 'Keep Your Travel Sorted', 'Every bill stays under the right trip.'],
    ];
    return (
      <div className="tv-menu-body">
        <ol className="tv-how-grid">
          {steps.map(([ic, label, line], i) => (
            <li key={label} className={`c${i % 5}`}>
              <span className="n">{i + 1}</span>
              <span className="ic">{ic === 'traveller' ? <TravellerIcon size={30} /> : <Icon name={ic} size={28} />}</span>
              <b>{label}</b>
              <span className="sm">{line}</span>
            </li>
          ))}
        </ol>
        {onStart && <button type="button" className="tv-cta" onClick={onStart}>Keep Your Travel Sorted</button>}
      </div>
    );
  }
  if (panel === 'protect') return <ProtectPanel />;
  return <ReportForm kind="bug" />;
}

/* Only measures that exist in the code: AES-256-GCM field and file encryption (crypto.service.ts),
   S3 server-side encryption (storage.service.ts), owner/share access checks, one-time-code login. */
const PROTECT: Record<'data' | 'docs', string[]> = {
  data: [
    'Your bill details are encrypted with AES-256.',
    'Only you, and anyone you share a bill with, can see it.',
  ],
  docs: [
    'Every bill photo or PDF is encrypted with AES-256 before it is stored.',
    'It opens only inside Travelogue, for you and anyone you share it with.',
  ],
};

function ProtectPanel() {
  const [tab, setTab] = useState<'data' | 'docs'>('data');
  return (
    <div className="tv-menu-body">
      <p className="tv-protect-lead"><b>We cannot read your data.</b></p>
      <div className="seg" role="tablist" aria-label="What we protect">
        <button type="button" role="tab" aria-selected={tab === 'data'} className={tab === 'data' ? 'on' : ''} onClick={() => setTab('data')}>Data</button>
        <button type="button" role="tab" aria-selected={tab === 'docs'} className={tab === 'docs' ? 'on' : ''} onClick={() => setTab('docs')}>Documents</button>
      </div>
      <ul className="tv-info-list" role="tabpanel">
        {PROTECT[tab].map(t => (
          <li key={t}><span className="tv-info-ic"><Icon name="shield" size={20} /></span><span>{t}</span></li>
        ))}
      </ul>
    </div>
  );
}

const BUG_TYPES = [
  'Bill scan or upload not working',
  'Wrong amount or details read from a bill',
  'Travel totals look wrong',
  'Could not submit to finance',
  'Sign-in or code problem',
  'App is slow or freezes',
  'Something looks broken on screen',
];

function ReportForm(_: { kind: 'bug' }) {
  const [type, setType] = useState('');
  const [message, setMessage] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [msg, setMsg] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [ownOpen, setOwnOpen] = useState(false);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (f: File | null) => {
    setMsg('');
    if (preview) URL.revokeObjectURL(preview);
    if (fileRef.current) fileRef.current.value = '';
    if (!f) { setImage(null); setPreview(''); return; }
    if (!f.type.startsWith('image/')) return setMsg('Choose an image file.');
    if (f.size > 5 * 1024 * 1024) return setMsg('The image must be 5 MB or smaller.');
    setImage(f);
    setPreview(URL.createObjectURL(f));
  };

  const send = async () => {
    if (!type && !message.trim()) return setMsg('Choose a problem or write your own.');
    const fd = new FormData();
    if (type) fd.append('type', type);
    if (message.trim()) fd.append('message', message.trim());
    if (image) fd.append('image', image);
    setSending(true);
    try {
      await api.reportBug(fd);
      setSent(true);
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="tv-menu-body tv-sent">
        <span aria-hidden="true">✓</span>
        <b>Thanks, your report was sent</b>
        <p className="sm mut">The support team will look into it.</p>
        <button type="button" className="btn" onClick={() => { setSent(false); setType(''); setMessage(''); setOwnOpen(false); pick(null); }}>Report another</button>
      </div>
    );
  }

  return (
    <div className="tv-menu-body">
      <label htmlFor="rp-type">What went wrong?</label>
      <select id="rp-type" value={type} onChange={e => { setType(e.target.value); setMsg(''); }}>
        <option value="">Choose a problem</option>
        {BUG_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
      </select>
      <button type="button" className={`tv-own-btn${ownOpen ? ' on' : ''}`} aria-expanded={ownOpen} aria-controls="rp-msg" onClick={() => setOwnOpen(o => !o)}>
        <span className="tv-own-ic"><Icon name="pencil" size={18} /></span>
        <span>Write your own</span>
      </button>
      {ownOpen && (
        <textarea id="rp-msg" rows={4} value={message} autoFocus aria-label="Write your own"
          onChange={e => { setMessage(e.target.value); setMsg(''); }} placeholder="Tell us what happened, in your own words" maxLength={4000} />
      )}
      {preview && (
        <div className="tv-chip">
          <img src={preview} alt="Attached screenshot" />
          <span className="sm">{image?.name}</span>
          <button type="button" aria-label="Remove image" onClick={() => pick(null)}><Icon name="x" size={16} /></button>
        </div>
      )}
      <input ref={fileRef} id="rp-img" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={e => pick(e.target.files?.[0] || null)} />
      {msg && <div className="msg err">{msg}</div>}
      <div className="tv-send-row">
        <button type="button" className="tv-pin" onClick={() => fileRef.current?.click()} aria-label="Attach a screenshot" title="Attach a screenshot">
          <Icon name="clip" size={20} />
        </button>
        <button type="button" className="btn p" onClick={send} disabled={sending}>{sending ? 'Sending…' : 'Send bug report'}</button>
      </div>
    </div>
  );
}
