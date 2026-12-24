import type { InquiryCategory, InquiryListResponse, InquiryStatus } from '@shopsphere/shared';
import { AlertCircle, Inbox, Search, SearchX } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { adminContactApi } from '../../api/contactApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import InquiryPanel from '../../components/legal/InquiryPanel.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { INQUIRY_CATEGORIES, INQUIRY_CATEGORY_LABELS, INQUIRY_STATUSES, INQUIRY_STATUS_LABELS } from '../../utils/legal.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

type Status = InquiryStatus | 'all' | 'open';

// /admin/contact-inquiries (docs/LEGAL_PAGES.md): what people wrote through the contact form. ?inquiry=<id> opens one.
export default function AdminContactInquiriesPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') ?? '';
  const status: Status = rawStatus === 'all' || rawStatus in INQUIRY_STATUS_LABELS ? (rawStatus as Status) : 'open';
  const rawCategory = params.get('category') ?? '';
  const category = rawCategory in INQUIRY_CATEGORY_LABELS ? (rawCategory as InquiryCategory) : 'all';
  const search = params.get('search') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const openId = params.get('inquiry');

  const [text, setText] = useState(search);
  const [data, setData] = useState<InquiryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Contact inquiries | ShopSphere Admin';
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await adminContactApi.list({ status, category, search: search || undefined, page, limit: 20 }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [status, category, search, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const setParam = (key: string, value: string | undefined) => {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    if (key !== 'inquiry') p.delete('page');
    setParams(p);
  };

  const hrefFor = (n: number) => {
    const p = new URLSearchParams(params);
    p.delete('inquiry');
    if (n > 1) p.set('page', String(n));
    else p.delete('page');
    return `/admin/contact-inquiries?${p}`;
  };

  const counts = data?.counts;
  const open = counts ? counts.new + counts.in_progress + counts.waiting_for_response : 0;
  const tabs: [Status, string, number | undefined][] = [
    ['open', 'Open', counts && open],
    ...INQUIRY_STATUSES.map(([value, label]): [Status, string, number | undefined] => [value, label, counts?.[value]]),
    ['all', 'All', undefined],
  ];

  return (
    <AccountPanel title="Contact inquiries" description="Messages from the contact form. Reply by email; notes stay between admins.">
      <div className="hlp-admin-bar">
        <div className="hlp-tabs lgl-scroll-tabs" role="tablist" aria-label="Status">
          {tabs.map(([value, label, n]) => (
            <button key={value} type="button" role="tab" aria-selected={status === value} className={status === value ? 'is-active' : ''} onClick={() => setParam('status', value === 'open' ? undefined : value)}>
              {label}
              {Boolean(n) && <span className="lgl-count">{n}</span>}
            </button>
          ))}
        </div>
        <select aria-label="Category" value={category} onChange={(e) => setParam('category', e.target.value === 'all' ? undefined : e.target.value)}>
          <option value="all">All categories</option>
          {INQUIRY_CATEGORIES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <form
          className="hlp-admin-search"
          role="search"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            setParam('search', text.trim() || undefined);
          }}
        >
          <Search size={16} aria-hidden="true" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Reference, name, email or subject" aria-label="Search inquiries" maxLength={80} />
        </form>
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="hlp-admin-skeleton" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} />
          ))}
        </div>
      ) : data.inquiries.length === 0 ? (
        search || category !== 'all' || status !== 'open' ? (
          <EmptyState icon={<SearchX size={26} />} title="No inquiries match">
            Try another filter or other words.
          </EmptyState>
        ) : (
          <EmptyState icon={<Inbox size={26} />} title="No open inquiries">
            New messages from the contact form appear here, and you get a notification.
          </EmptyState>
        )
      ) : (
        <div className={`hlp-admin-table${loading ? ' is-loading' : ''}`}>
          <table>
            <thead>
              <tr>
                <th scope="col">Subject</th>
                <th scope="col">From</th>
                <th scope="col">Category</th>
                <th scope="col">Status</th>
                <th scope="col">Received</th>
              </tr>
            </thead>
            <tbody>
              {data.inquiries.map((i) => (
                <tr key={i.id}>
                  <td data-label="Subject">
                    <button type="button" className="hlp-admin-title lgl-open" onClick={() => setParam('inquiry', i.id)}>
                      {i.subject}
                    </button>
                    <span className="hlp-admin-slug">{i.reference}</span>
                  </td>
                  <td data-label="From">
                    <span>{i.name}</span>
                    <span className="hlp-admin-by">{i.email}</span>
                  </td>
                  <td data-label="Category">{INQUIRY_CATEGORY_LABELS[i.category]}</td>
                  <td data-label="Status">
                    <span className={`lgl-status lgl-status--${i.status}`}>{INQUIRY_STATUS_LABELS[i.status]}</span>
                  </td>
                  <td data-label="Received">{formatDateTime(i.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && <Pagination page={page} pages={data.pages} hrefFor={hrefFor} />}
      {openId && <InquiryPanel key={openId} id={openId} onClose={() => setParam('inquiry', undefined)} onChanged={load} />}
    </AccountPanel>
  );
}
