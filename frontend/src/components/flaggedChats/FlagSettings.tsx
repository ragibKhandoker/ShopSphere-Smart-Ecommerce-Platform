import type { ChatFlagSettings, ChatFlagSettingsResponse, ChatFlagSeverity } from '@shopsphere/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { CATEGORY_LABELS, SEVERITY_LABELS, SOURCE_LABELS } from '../../utils/flaggedChats.ts';
import { Busy, LoadError, Skeleton } from './flagUi.tsx';

type NumberField = 'flagScore' | 'mediumScore' | 'highScore' | 'criticalScore' | 'repeatedAbuse' | 'retentionDays';
const SCORES: [NumberField, string][] = [
  ['flagScore', 'Flag from'],
  ['mediumScore', 'Medium from'],
  ['highScore', 'High from'],
  ['criticalScore', 'Critical from'],
];
const SEVERITIES: ChatFlagSeverity[] = ['low', 'medium', 'high', 'critical'];
const AI = {
  off: 'Off. Only the rules below decide. It is switched on with CHAT_FLAG_AI on the server.',
  borderline: 'On for messages the rules find a little suspicious.',
  all: 'On for every message the rules don’t flag.',
};

/** Thresholds, rules, deadlines and retention. For super admins. */
export default function FlagSettings() {
  const { notify } = useShop();
  const [data, setData] = useState<ChatFlagSettingsResponse | null>(null);
  const [form, setForm] = useState<ChatFlagSettings | null>(null);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    flaggedChatApi
      .settings(controller.signal)
      .then((r) => {
        setData(r);
        setForm(r.settings);
      })
      .catch((err) => !controller.signal.aborted && setError(readApiError(err).message));
    return () => controller.abort();
  }, [attempt]);

  if (error) return <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!data || !form) return <Skeleton />;

  const number = (key: NumberField, label: string, min: number, max: number, hint?: string) => (
    <label className="hlp-field" key={key}>
      <span>{label}</span>
      <input type="number" required min={min} max={max} value={form[key] || ''} aria-invalid={Boolean(fields[key])} onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} />
      {fields[key] ? <small className="hlp-field__error">{fields[key]}</small> : hint && <small>{hint}</small>}
    </label>
  );
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFields({});
    try {
      const res = await flaggedChatApi.saveSettings(form);
      setData(res);
      setForm(res.settings);
      notify('Settings saved', { variant: 'success' });
    } catch (err) {
      const problem = readApiError(err);
      setFields(problem.fields as Record<string, string | undefined>);
      notify(problem.message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string, on: boolean) => setForm({ ...form, disabledRules: on ? form.disabledRules.filter((r) => r !== id) : [...form.disabledRules, id] });

  return (
    <form className="pa fc-settings" onSubmit={save}>
      <label className="fc-switch">
        <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
        <span>
          <strong>Check conversations with the shopping assistant</strong>
          <small>Without it nothing new is flagged. Existing flags stay.</small>
        </span>
      </label>

      <fieldset>
        <legend>Scores</legend>
        <p>Every rule gives a message a score up to 100. Higher numbers here mean fewer flags.</p>
        <div className="fc-fields">{SCORES.map(([key, label]) => number(key, label, 1, 100))}</div>
      </fieldset>

      <fieldset>
        <legend>Deadlines and retention</legend>
        <p>Whoever is responsible is told when a review is late.</p>
        <div className="fc-fields">
          {SEVERITIES.map((s) => (
            <label className="hlp-field" key={s}>
              <span>{SEVERITY_LABELS[s]}, hours</span>
              <input type="number" required min={1} max={2160} value={form.dueHours[s] || ''} onChange={(e) => setForm({ ...form, dueHours: { ...form.dueHours, [s]: Number(e.target.value) } })} />
            </label>
          ))}
          {number('retentionDays', 'Keep closed flags, days', 7, 3650, 'Then they are deleted with their notes')}
          {number('repeatedAbuse', 'Rude messages before a flag', 2, 20, 'In one conversation')}
        </div>
      </fieldset>

      <fieldset>
        <legend>Rules</legend>
        <p>AI check: {AI[data.aiCheck]}</p>
        <ul className="fc-rules">
          {data.rules.map((r) => (
            <li key={r.id}>
              <label className="fc-switch">
                <input type="checkbox" checked={!form.disabledRules.includes(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} />
                <span>
                  <strong>{r.reason}</strong>
                  <small>
                    {CATEGORY_LABELS[r.category]} · {SOURCE_LABELS[r.source]} · {r.id}
                  </small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="fc-actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          <Busy when={busy} /> Save settings
        </button>
      </div>
    </form>
  );
}
