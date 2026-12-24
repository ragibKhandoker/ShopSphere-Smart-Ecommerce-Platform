import type { ContactRequest, InquiryCategory } from '@shopsphere/shared';
import { AlertCircle, CheckCircle2, Copy, Loader2, Send } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { contactApi } from '../../api/contactApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { INQUIRY_CATEGORIES } from '../../utils/legal.ts';
import FormField from '../auth/FormField.jsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MESSAGE_MAX = 4000;

type Form = Omit<ContactRequest, 'category' | 'website'> & { category: InquiryCategory | ''; website: string };
type Errors = Partial<Record<keyof Form, string>>;

const EMPTY: Form = { name: '', email: '', subject: '', category: '', message: '', website: '' };

// Same rules as the server's, checked here first for instant feedback.
const validate = (f: Form) => {
  const errors: Errors = {};
  if (f.name.trim().length < 2) errors.name = 'Please enter your full name';
  if (!EMAIL_RE.test(f.email.trim())) errors.email = 'Please enter a valid email address';
  if (!f.category) errors.category = 'Choose what your message is about';
  if (f.subject.trim().length < 3) errors.subject = 'Write a subject of at least 3 characters';
  if (f.message.trim().length < 10) errors.message = 'Write at least 10 characters';
  return errors;
};

/** The contact form (docs/LEGAL_PAGES.md). Open to everyone; a signed-in visitor's name and email are filled in. */
export default function ContactForm() {
  const { user } = useAuth();
  const { notify } = useShop();
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ message: string; reference: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  // The session is restored after the page opens: never over what was typed.
  useEffect(() => {
    if (user) setForm((f) => ({ ...f, name: f.name || user.name, email: f.email || user.email }));
  }, [user]);

  useEffect(() => {
    if (sent) doneRef.current?.focus();
  }, [sent]);

  const update = (field: keyof Form) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
    setFormError('');
  };

  const focusFirstError = () => requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return focusFirstError();
    setSending(true);
    setFormError('');
    try {
      const { message, reference } = await contactApi.send({ ...form, category: form.category as InquiryCategory });
      setSent({ message, reference });
      setForm({ ...EMPTY, name: form.name, email: form.email });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields as Errors);
      setFormError(message);
      if (Object.keys(fields).length) focusFirstError();
    } finally {
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="contact-done" ref={doneRef} tabIndex={-1} role="status">
        <CheckCircle2 size={44} aria-hidden="true" />
        <h2>Message sent</h2>
        <p>{sent.message}</p>
        <p className="contact-done__ref">
          Reference number
          <strong>{sent.reference}</strong>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() =>
              navigator.clipboard
                ?.writeText(sent.reference)
                .then(() => notify('Reference number copied', { variant: 'success' }))
                .catch(() => notify('Couldn’t copy it. Please write it down.', { variant: 'warning' }))
            }
          >
            <Copy size={14} aria-hidden="true" /> Copy
          </button>
        </p>
        <p className="contact-done__hint">Please keep it in case you write to us about this again.</p>
        <button type="button" className="btn btn--ghost" onClick={() => setSent(null)}>
          Send another message
        </button>
      </div>
    );
  }

  return (
    <form className="contact-form" ref={formRef} onSubmit={submit} noValidate>
      <h2>Send us a message</h2>
      {formError && (
        <div className="form-alert" role="alert">
          <AlertCircle size={18} aria-hidden="true" /> <span>{formError}</span>
        </div>
      )}
      <div className="contact-form__row">
        <FormField label="Full name" name="name" autoComplete="name" maxLength={60} required value={form.name} onChange={update('name')} error={errors.name} disabled={sending} />
        <FormField label="Email address" type="email" name="email" autoComplete="email" maxLength={254} required value={form.email} onChange={update('email')} error={errors.email} disabled={sending} />
      </div>
      <div className={`field ${errors.category ? 'field--error' : ''}`}>
        <div className="field__label-row">
          <label htmlFor="contact-category">What is it about?</label>
        </div>
        <div className="field__control">
          <select id="contact-category" value={form.category} onChange={update('category')} aria-invalid={Boolean(errors.category)} aria-describedby={errors.category ? 'contact-category-error' : undefined} required disabled={sending}>
            <option value="" disabled>
              Choose a category
            </option>
            {INQUIRY_CATEGORIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {errors.category && (
          <p className="field__error" id="contact-category-error" role="alert">
            {errors.category}
          </p>
        )}
      </div>
      <FormField label="Subject" name="subject" maxLength={150} required value={form.subject} onChange={update('subject')} error={errors.subject} disabled={sending} />
      <div className={`field ${errors.message ? 'field--error' : ''}`}>
        <div className="field__label-row">
          <label htmlFor="contact-message">Message</label>
          <span className="contact-form__count">
            {form.message.length.toLocaleString('en-US')} / {MESSAGE_MAX.toLocaleString('en-US')}
          </span>
        </div>
        <div className="field__control">
          <textarea id="contact-message" rows={7} maxLength={MESSAGE_MAX} required value={form.message} onChange={update('message')} aria-invalid={Boolean(errors.message)} aria-describedby={errors.message ? 'contact-message-error' : 'contact-message-hint'} disabled={sending} />
        </div>
        {errors.message ? (
          <p className="field__error" id="contact-message-error" role="alert">
            {errors.message}
          </p>
        ) : (
          <p className="field__hint" id="contact-message-hint">
            For an order, include its number. Never send passwords or verification codes.
          </p>
        )}
      </div>
      {/* Not for people: bots fill in every field they find. */}
      <div className="contact-form__trap" aria-hidden="true">
        <label>
          Leave this empty
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={update('website')} />
        </label>
      </div>
      <button type="submit" className="btn btn--primary contact-form__submit" disabled={sending}>
        {sending ? <Loader2 size={18} className="spin" aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}
        {sending ? 'Sending…' : 'Send message'}
      </button>
    </form>
  );
}
