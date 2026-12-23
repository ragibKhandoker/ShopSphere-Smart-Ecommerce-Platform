import type { ModerationAction, ModerationCategory, ModerationField, ModerationRule, ModerationRuleRequest, ModerationRuleUpdate, ModerationSeverity } from '@shopsphere/shared';
import { Loader2, Lock, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { moderationApi } from '../../api/moderationApi.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { ACTION_LABELS, CATEGORY_LABELS, SEVERITY_LABELS } from './moderationUi.tsx';

// Create or edit a moderation rule. Built-in rules keep their detection; protected ones need a reason to be weakened.

const FIELDS: ModerationField[] = ['title', 'brand', 'category', 'description', 'highlights', 'tags', 'sku'];
const lines = (text: string) => [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];
const slugs = (text: string) => [...new Set(text.split(/[,\n]/).map((l) => l.trim().toLowerCase()).filter(Boolean))];

/** What the exceptions list means for a built-in analyzer. */
const exceptionLabel = (rule: ModerationRule | null) =>
  rule?.analyzer === 'external_links' ? 'Trusted domains (one per line)' : 'Exceptions: phrases that cancel a match nearby (one per line)';

export default function RuleForm({ rule, onCancel, onSaved }: { rule: ModerationRule | null; onCancel: () => void; onSaved: (rule: ModerationRule) => void }) {
  const builtin = rule?.detectionType === 'builtin';
  const [name, setName] = useState(rule?.name ?? '');
  const [ruleId, setRuleId] = useState('');
  const [category, setCategory] = useState<ModerationCategory>(rule?.category ?? 'banned');
  const [severity, setSeverity] = useState<ModerationSeverity>(rule?.severity ?? 'high');
  const [detectionType, setDetectionType] = useState<'keywords' | 'pattern'>(rule?.detectionType === 'pattern' ? 'pattern' : 'keywords');
  const [description, setDescription] = useState(rule?.description ?? '');
  const [keywords, setKeywords] = useState((rule?.keywords ?? []).join('\n'));
  const [patterns, setPatterns] = useState((rule?.patterns ?? []).join('\n'));
  const [exceptions, setExceptions] = useState((rule?.exceptions ?? []).join('\n'));
  const [contextCategories, setContextCategories] = useState((rule?.contextCategories ?? []).join(', '));
  const [productTypes, setProductTypes] = useState((rule?.productTypes ?? []).join(', '));
  const [fields, setFields] = useState<ModerationField[]>(rule?.fields?.length ? rule.fields : ['title', 'description', 'highlights', 'tags']);
  const [threshold, setThreshold] = useState(String(rule?.threshold ?? 0.6));
  const [action, setAction] = useState<ModerationAction>(rule?.action ?? 'review');
  const [policyReference, setPolicyReference] = useState(rule?.policyReference ?? '');
  const [sellerMessage, setSellerMessage] = useState(rule?.sellerMessage ?? '');
  const [restricted, setRestricted] = useState(Boolean(rule?.requirements));
  const [sellerVerification, setSellerVerification] = useState(rule?.requirements?.sellerVerification ?? true);
  const [documentation, setDocumentation] = useState((rule?.requirements?.documentation ?? []).join('\n'));
  const [adminApproval, setAdminApproval] = useState(rule?.requirements?.adminApproval ?? true);
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [changeReason, setChangeReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const usesKeywords = !builtin ? detectionType === 'keywords' : ['promotional_phrases', 'link_shortener', 'phishing_links', 'payment_links', 'contact_info'].includes(rule?.analyzer ?? '');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setFieldErrors({});
    const t = Number(threshold);
    const common = {
      name: name.trim(),
      category,
      severity,
      description: description.trim(),
      ...(usesKeywords && { keywords: lines(keywords) }),
      ...(!builtin && detectionType === 'pattern' && { patterns: lines(patterns) }),
      exceptions: lines(exceptions),
      contextCategories: slugs(contextCategories),
      productTypes: slugs(productTypes),
      ...(!builtin && { fields }),
      threshold: Number.isFinite(t) ? t : 0.6,
      action,
      enabled,
      policyReference: policyReference.trim(),
      sellerMessage: sellerMessage.trim(),
      requirements: restricted ? { sellerVerification, documentation: lines(documentation), adminApproval } : null,
    };
    try {
      const res = rule
        ? await moderationApi.updateRule(rule.id, { ...common, ...(changeReason.trim() && { changeReason: changeReason.trim() }) } as ModerationRuleUpdate)
        : await moderationApi.createRule({ ...common, detectionType, ...(ruleId.trim() && { ruleId: ruleId.trim().toUpperCase() }) } as ModerationRuleRequest);
      onSaved(res.rule);
    } catch (err) {
      const { message, fields: errs } = readApiError(err);
      setError(message);
      setFieldErrors((errs ?? {}) as Record<string, string>);
    } finally {
      setBusy(false);
    }
  };

  const err = (key: string) => fieldErrors[key] && <span className="mod-field__error">{fieldErrors[key]}</span>;

  return (
    <form className="mod-form" onSubmit={submit} noValidate>
      <header className="mod-form__head">
        <h3>
          {rule ? `Edit ${rule.ruleId}` : 'New moderation rule'} {rule?.protected && <Lock size={15} aria-label="Protected rule" />}
        </h3>
        <button type="button" className="mod-icon-btn" onClick={onCancel} aria-label="Close">
          <X size={16} />
        </button>
      </header>
      {builtin && <p className="mod-note">A built-in rule ({rule?.analyzer?.replace(/_/g, ' ')}): its detection is fixed; you can tune how it decides, and turn it off.</p>}

      <div className="mod-form__grid">
        <label className="mod-field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
          {err('name')}
        </label>
        {!rule && (
          <label className="mod-field">
            <span>Rule id (optional)</span>
            <input value={ruleId} onChange={(e) => setRuleId(e.target.value)} placeholder="CUSTOM-001 if empty" maxLength={40} />
            {err('ruleId')}
          </label>
        )}
        <label className="mod-field">
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value as ModerationCategory)}>
            {Object.entries(CATEGORY_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="mod-field">
          <span>Severity</span>
          <select value={severity} onChange={(e) => setSeverity(e.target.value as ModerationSeverity)}>
            {Object.entries(SEVERITY_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="mod-field">
          <span>Action when it matches</span>
          <select value={action} onChange={(e) => setAction(e.target.value as ModerationAction)}>
            {Object.entries(ACTION_LABELS).map(([v, l]) => (
              <option key={v} value={v} disabled={v === 'reject' && severity !== 'critical'}>
                {l}
                {v === 'reject' && severity !== 'critical' ? ' (critical rules only)' : ''}
              </option>
            ))}
          </select>
          {err('action')}
        </label>
        <label className="mod-field">
          <span>Threshold (0-1)</span>
          <input type="number" min={0} max={1} step={0.05} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          <small>{builtin && ['duplicate_listing', 'price_anomaly', 'inflated_discount'].includes(rule?.analyzer ?? '') ? 'This analyzer’s own limit (see the description).' : 'Below this confidence the action is softened one step.'}</small>
        </label>
        {!rule && (
          <fieldset className="mod-fieldset mod-field--wide">
            <legend>Detection</legend>
            <label className="mod-check">
              <input type="radio" name="detection" checked={detectionType === 'keywords'} onChange={() => setDetectionType('keywords')} /> Keywords
            </label>
            <label className="mod-check">
              <input type="radio" name="detection" checked={detectionType === 'pattern'} onChange={() => setDetectionType('pattern')} /> Patterns (regular expressions)
            </label>
          </fieldset>
        )}
        <label className="mod-field mod-field--wide">
          <span>Description (for admins)</span>
          <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </label>
        {usesKeywords && (
          <label className="mod-field mod-field--wide">
            <span>Keywords and phrases (one per line)</span>
            <textarea rows={6} value={keywords} onChange={(e) => setKeywords(e.target.value)} spellCheck={false} />
            <small>Whole words; end with * to match the start of a word (counterfeit*). Bangla keywords also match inflected forms. Spelling tricks (c0caine, f.u.c.k) are undone first.</small>
            {err('keywords')}
          </label>
        )}
        {!builtin && detectionType === 'pattern' && (
          <label className="mod-field mod-field--wide">
            <span>Patterns (one regular expression per line)</span>
            <textarea rows={5} value={patterns} onChange={(e) => setPatterns(e.target.value)} spellCheck={false} />
            <small>Case-insensitive. No nested repetition like (a+)+ or back-references.</small>
            {err('patterns')}
          </label>
        )}
        <label className="mod-field mod-field--wide">
          <span>{exceptionLabel(rule)}</span>
          <textarea rows={3} value={exceptions} onChange={(e) => setExceptions(e.target.value)} spellCheck={false} />
        </label>
        <label className="mod-field">
          <span>Discussion categories (slugs)</span>
          <input value={contextCategories} onChange={(e) => setContextCategories(e.target.value)} placeholder="books, toys" />
          <small>In these, a match goes to review instead of rejection.</small>
        </label>
        <label className="mod-field">
          <span>Only in categories (slugs)</span>
          <input value={productTypes} onChange={(e) => setProductTypes(e.target.value)} placeholder="Empty: every category" />
        </label>
        {!builtin && (
          <fieldset className="mod-fieldset mod-field--wide">
            <legend>Read these fields</legend>
            <div className="mod-checks">
              {FIELDS.map((f) => (
                <label key={f} className="mod-check">
                  <input type="checkbox" checked={fields.includes(f)} onChange={() => setFields((list) => (list.includes(f) ? list.filter((x) => x !== f) : [...list, f]))} /> {f}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className="mod-field">
          <span>Policy reference</span>
          <input value={policyReference} onChange={(e) => setPolicyReference(e.target.value)} maxLength={200} placeholder="Prohibited items policy §5.1" />
        </label>
        <label className="mod-field mod-field--wide">
          <span>Message to the seller</span>
          <textarea rows={2} value={sellerMessage} onChange={(e) => setSellerMessage(e.target.value)} maxLength={500} />
          <small>Shown to the seller when this rule matches. Never include the keywords themselves.</small>
        </label>
        <fieldset className="mod-fieldset mod-field--wide">
          <legend>
            <label className="mod-check">
              <input type="checkbox" checked={restricted} onChange={(e) => setRestricted(e.target.checked)} /> Restricted item: allowed with verification
            </label>
          </legend>
          {restricted && (
            <div className="mod-form__grid">
              <label className="mod-check">
                <input type="checkbox" checked={sellerVerification} onChange={(e) => setSellerVerification(e.target.checked)} /> Seller verification required
              </label>
              <label className="mod-check">
                <input type="checkbox" checked={adminApproval} onChange={(e) => setAdminApproval(e.target.checked)} /> Admin approval required
              </label>
              <label className="mod-field mod-field--wide">
                <span>Documents required (one per line)</span>
                <textarea rows={2} value={documentation} onChange={(e) => setDocumentation(e.target.value)} />
              </label>
            </div>
          )}
        </fieldset>
        <label className="mod-check mod-field--wide">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Rule is on
        </label>
        {rule?.protected && (
          <label className="mod-field mod-field--wide">
            <span>Reason for the change</span>
            <input value={changeReason} onChange={(e) => setChangeReason(e.target.value)} maxLength={500} placeholder="Required to turn off or soften this policy rule" />
            {err('changeReason')}
          </label>
        )}
      </div>

      {error && (
        <p className="mod-error" role="alert">
          {error}
        </p>
      )}
      <footer className="mod-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy || name.trim().length < 3}>
          {busy && <Loader2 size={15} className="spin" aria-hidden="true" />} {rule ? 'Save rule' : 'Create rule'}
        </button>
      </footer>
    </form>
  );
}
