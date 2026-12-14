import { securityAlertEmail, welcomeEmail } from './accountEmails.ts';
import { cancellationEmail } from './cancellationEmails.ts';
import { newOrderEmail, orderConfirmationEmail, orderShippedEmail, orderStatusEmail, packageUpdateEmail, paymentConfirmationEmail } from './orderEmails.ts';

// Every email the queue can send, by the name stored with the job. Each takes plain data and returns
// { subject, html, text }. Renaming one leaves jobs that are still waiting without a template.
export const EMAIL_TEMPLATES = {
  welcome: welcomeEmail,
  securityAlert: securityAlertEmail,
  orderConfirmation: orderConfirmationEmail,
  newOrder: newOrderEmail,
  paymentConfirmation: paymentConfirmationEmail,
  orderShipped: orderShippedEmail,
  orderStatus: orderStatusEmail,
  packageUpdate: packageUpdateEmail,
  cancellation: cancellationEmail,
};

export type EmailTemplate = keyof typeof EMAIL_TEMPLATES;
export type EmailData<T extends EmailTemplate> = Parameters<(typeof EMAIL_TEMPLATES)[T]>[0];

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export const renderEmail = <T extends EmailTemplate>(template: T, data: EmailData<T>) =>
  (EMAIL_TEMPLATES[template] as (d: EmailData<T>) => RenderedEmail)(data);
