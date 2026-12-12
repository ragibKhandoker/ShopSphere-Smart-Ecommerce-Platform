# Profile setup

The account overview (`/account`) shows how complete the profile is and opens a form for each missing part.
The profile page (`/account/profile`) shows the same progress bar.

## What counts

| Field | Weight | Counts when |
| --- | --- | --- |
| `fullName` | 20 | The saved name passes the profile form's rules |
| `email` | 15 | The address is **verified** |
| `profilePicture` | 10 | There is a photo (uploaded, or from Google sign-in) |
| `phoneNumber` | 15 | A valid Bangladeshi mobile number |
| `dateOfBirth` | 10 | A real date, age 13 to 120 |
| `shippingAddress` | 30 | The **default** saved address passes the address form's rules |

Fields and weights are in one place, `PROFILE_FIELDS` in `backend/src/services/profileCompletion.ts`. The server
calculates the percentage from the saved data on every request and nothing is stored, so it can't go out of date.
The frontend only shows the result. A new field also needs a label in
`frontend/src/components/account/ProfileFieldStatus.tsx`.

Nothing here is required to shop: date of birth is optional, only sent to its owner, and gender isn't asked for.

## API

Every route needs `Authorization: Bearer <access token>` and acts on that user only.

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET | `/api/users/profile` | `{ user, hasPassword }` |
| PUT | `/api/users/profile` | `name`, `email`, `phone`, `dateOfBirth` (`YYYY-MM-DD`, `''` removes it, left out = unchanged) |
| GET | `/api/users/profile/completion` | `completionPercentage`, `completedFields`, `incompleteFields`, `isComplete`, `fields` (with weights) |
| PATCH | `/api/users/profile/avatar` | The image itself as the body: JPEG, PNG or WebP, at most 300 KB. Same as `PUT /profile/photo` |
| DELETE | `/api/users/profile/photo` | Removes the photo |
| POST | `/api/users/profile/email/send-code` | Emails a code to the account's address |
| POST | `/api/users/profile/email/verify` | Body `{ code }` |

Addresses use `/api/users/addresses`.

## Photos

The browser crops a photo to 400×400 and shows a preview before it is uploaded. The server checks the file's first
bytes, not its name or type. Photos are kept in the `profilephotos` collection, and the user only has the link.

## Email verification

Changing the email makes it unverified until the code sent to the new address is entered. The limits are the sign-up
ones (`OTP_*` in `backend/.env`): 5 minutes, 5 tries per code, 60 seconds between codes, 5 codes an hour per account.
A code only works for the address it was sent to.
