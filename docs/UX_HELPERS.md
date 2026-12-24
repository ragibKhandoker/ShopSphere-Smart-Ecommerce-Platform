# Toasts, error screens and back to top

Three helpers every page of the shop has. No packages were added for them.

## Toasts

`frontend/src/utils/toast.ts` keeps the messages, `components/toast/ToastViewport.tsx` (in `Layout.jsx`) draws them. It
is a plain module, so there is no provider: components, hooks and code outside React all import the same `toast`.

```ts
import { toast } from '../utils/toast.ts';

toast.success('Address saved');
toast.error(readApiError(err).message, { title: 'Couldn’t save it' });
toast.warning('Only on this device for now');
toast.info('Your order is being processed');

const id = toast.loading('Uploading…');
toast.success('Uploaded', { id });        // the same toast changes
toast.dismiss(id);                        // without an id: all of them

const file = await toast.promise(download(), {
  loading: 'Preparing the file…',
  success: (f) => `${f.fileName} is in your downloads.`,
  error: (err) => readApiError(err).message,
});                                       // returns the result, and still throws when the work fails
```

| Option | |
|---|---|
| `id` | a toast with this id is changed instead of adding one |
| `title` | a bold first line |
| `duration` | ms, or `Infinity`. Default: success 3.5 s, info 4.5 s, warning 6 s, error 7 s, longer for long texts, at most 12 s; loading stays |
| `action` | `{ label, onClick }`: one button |
| `quiet` | the page already announces the same thing (a form's alert), so screen readers aren't told twice |

`useShop().notify(message, { title, variant, ... })` is the older way in and does the same; `variant` is `success`
(default), `error`, `warning` or `info`. Both are fine. Use `error` whenever something failed.

- At most 4 show at once: the oldest goes first, running work stays. The same message again restarts its time.
- Time stands still while the pointer or the focus is on a toast, and while another tab is open.
- Errors are `role="alert"`, the rest `role="status"`. The type is an icon and a word, not only a colour.
- They sit under the header, beside the open cart, and above open dialogs. While a modal dialog is open the browser
  makes everything outside it unclickable, toasts too: they still close by themselves.

A form keeps its errors next to its fields. A toast is for what is over (saved, removed), or for an error that can be off
the screen.

## Error screens

The boundaries, what they catch and what is reported are in [MONITORING.md](MONITORING.md#error-screens-and-references).
In short: the app, each page, each section of the account area, and optional parts such as the cart drawer or the footer.

**Try again** draws the part again. After two tries that didn't help, the button becomes **Reload the page**.
**Go to the homepage** goes through the router when only a page broke, and loads the app afresh when the app itself did.

`monitoring/errorLogger.ts` is where every boundary logs: `logError(error, { area })`.

- Development: the error, its stack, the component stack and a reference in the console. The reference is on the screen.
- Production: one console line without stack or personal data, and a report to Sentry when it is configured. The screen
  shows a reference only when there is a report to find.
- Another service: `setErrorReporter((error, context) => id)`.

## Back to top

`components/common/BackToTop.tsx` shows after about 400 px of scrolling. An `IntersectionObserver` watches for that, so
nothing runs while scrolling. It scrolls smoothly, or jumps for visitors who prefer reduced motion. From the keyboard,
the focus moves to the top of the page as well.

It isn't on the sign-in pages, at checkout or in the messages (`NO_TO_TOP` in `Layout.jsx`), and hides under the cookie
banner, the app banners and the open assistant.
