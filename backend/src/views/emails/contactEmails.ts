import { BRAND, button, escapeHtml, heading, layout, paragraph, signOff, textFooter, textLink } from './layout.ts';

// "We've received your message" (docs/LEGAL_PAGES.md). It repeats nothing that was typed into the form: anyone can enter
// somebody else's address, and this must not carry a stranger's words to them.
export const contactReceivedEmail = ({ reference, category }: { reference: string; category: string }) => {
  const lines = [`We’ve received your message (${category}) and will look into it.`, 'Please mention the reference if you write to us about it again.'];
  const ignore = 'If you didn’t write to us, somebody entered your address by mistake. You can ignore this email.';
  return {
    subject: `We’ve received your message (${reference})`,
    html: layout({
      preheader: `Your reference is ${reference}`,
      hasCode: false,
      reason: `this address was entered in the ${BRAND} contact form`,
      body: [heading('Thank you for your message'), paragraph('Hello,'), ...lines.map((l) => paragraph(escapeHtml(l))), paragraph(`<strong>Reference:</strong> ${escapeHtml(reference)}`), button('Visit the Help Center', '/help'), paragraph(escapeHtml(ignore)), signOff].join('\n'),
    }),
    text: ['Hello,', '', ...lines, '', `Reference: ${reference}`, '', ...textLink('Visit the Help Center', '/help'), ignore, '', ...textFooter()].join('\n'),
  };
};
