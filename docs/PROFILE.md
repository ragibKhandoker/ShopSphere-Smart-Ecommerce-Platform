# Profile setup

The account overview (`/account`) shows how complete the profile is and opens a form for each missing part.
The profile page (`/account/profile`) shows the same progress bar.

## What counts

| Field | Weight | Required | Counts when |
| --- | --- | --- | --- |
| `fullName` | 15 | yes | The saved name passes the profile form's rules |
| `email` | 20 | yes | The address is **verified** |
| `phoneNumber` | 15 | yes | A valid Bangladeshi mobile number |
| `shippingAddress` | 25 | yes | The **default** saved address passes the address form's rules |
| `profilePicture` | 10 | no | There is a photo (uploaded, or from Google sign-in) |
| `notificationPreferences` | 15 | no | They saved [notification settings](NOTIFICATION_PREFERENCES.md) of their own |

**100% means everything required is done**, with or without the optional ones. Until then it is the share of the
weights that are done, rounded down, so it never shows 100 while something required is missing. Each field also has
`gain`: how many points doing it now would add (an optional field adds nothing once the profile is complete).

Fields and weights are in one place, `PROFILE_FIELDS` in `backend/src/services/profileCompletion.ts`; the rule itself
is `services/setupProgress.ts`, shared with the store checklist of new sellers ([ONBOARDING.md](ONBOARDING.md)). The
server calculates the percentage from the saved data on every request and nothing is stored, so it can't go out of
date. The frontend only shows the result. A new field also needs a label in
`frontend/src/components/account/ProfileFieldStatus.tsx`.

The date of birth can still be saved on the profile page, but it doesn't count: nobody needs it to shop. Gender isn't
asked for.

For new customers the card is the welcome card of the onboarding, with the site tour ([ONBOARDING.md](ONBOARDING.md)).

## API

Every route needs `Authorization: Bearer <access token>` and acts on that user only.

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/v1/users/profile` | `{ user, hasPassword }` |
| PUT | `/api/v1/users/profile` | `name`, `email`, `phone`, `dateOfBirth` (`YYYY-MM-DD`, `''` removes it, left out = unchanged) |
| GET | `/api/v1/users/profile/completion` | `completionPercentage`, `completedFields`, `incompleteFields`, `isComplete`, `fields` (with `weight`, `required`, `gain`) |
| PATCH | `/api/v1/users/profile/avatar` | The image itself as the body: JPEG, PNG or WebP, at most 300 KB. Same as `PUT /profile/photo` |
| DELETE | `/api/v1/users/profile/photo` | Removes the photo |
| POST | `/api/v1/users/profile/email/send-code` | Emails a code to the account's address |
| POST | `/api/v1/users/profile/email/verify` | Body `{ code }` |

Addresses use `/api/v1/users/addresses`.

## Photos

The browser crops a photo to 400×400 and shows a preview before it is uploaded. The server checks the file's first
bytes, not its name or type. Photos are kept in the `profilephotos` collection, and the user only has the link.

## Email verification

Changing the email makes it unverified until the code sent to the new address is entered. The limits are the sign-up
ones (`OTP_*` in `backend/.env`): 5 minutes, 5 tries per code, 60 seconds between codes, 5 codes an hour per account.
A code only works for the address it was sent to.
