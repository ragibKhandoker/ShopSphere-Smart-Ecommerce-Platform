// What the user just did in this tab is confirmed by the page itself ("Your profile details have been saved"). The
// server also makes a notification of it, for the bell, the other tabs and the other devices, and it arrives here
// live: without this, the same thing would pop up twice. NotificationContext asks isOwnNotice() before it shows one.

/** The live notification can be a little later than the answer. */
const LATER_MS = 5_000;

/** Notification title -> until when this tab stays quiet about it. */
const quiet = new Map<string, number>();

/** Runs a call whose success the page announces itself. `titles`: as in backend/src/views/notifications. */
export const ownAction = async <T,>(titles: string[], work: () => Promise<T>): Promise<T> => {
  // From the start: the notification often comes before the answer.
  for (const title of titles) quiet.set(title, Infinity);
  try {
    const result = await work();
    for (const title of titles) quiet.set(title, Date.now() + LATER_MS);
    return result;
  } catch (err) {
    for (const title of titles) quiet.delete(title);
    throw err;
  }
};

/**
 * A sign-in from this tab, which the page greets itself: no second message here about the "new device" it was made
 * on. The account's other tabs and devices still announce it, and it stays under the bell (and in the email).
 */
export const ownSignIn = <T,>(work: () => Promise<T>) => ownAction(['New device signed in'], work);

export const isOwnNotice = ({ title }: { title: string }) => (quiet.get(title) ?? 0) > Date.now();
