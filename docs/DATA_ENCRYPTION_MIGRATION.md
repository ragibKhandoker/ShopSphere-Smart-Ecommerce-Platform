# Personal data encryption and the migration of existing data

ShopSphere stores phone numbers, dates of birth and street addresses **encrypted** in MongoDB (AES-256-GCM).
The application, the API and the frontend keep working with plain text: values are encrypted just before they are
written and decrypted as they are read. Data stored before this feature existed is encrypted by a one-off,
repeatable migration script.

| What | Where |
| --- | --- |
| Key configuration and the list of encrypted fields | `backend/src/config/dataEncryption.ts` |
| Encryption service (AES-256-GCM, lookup hashes) | `backend/src/services/dataEncryption.ts` |
| Model plugin (encrypt on write, decrypt on read) | `backend/src/models/plugins/encryptedFields.ts` |
| Migration logic | `backend/src/services/encryptionMigration.ts` |
| Migration command | `backend/src/scripts/encryptExistingData.ts` |
| Startup checks | `backend/server.js`, `backend/src/services/dataEncryptionStatus.ts` |
| Run history | MongoDB collection `encryptionmigrationruns` (model `EncryptionMigrationRun`) |
| Tests | `backend/test/dataEncryption.test.ts` |

---

## 1. Encrypted fields

| Collection | Field | Why |
| --- | --- | --- |
| `users` | `phone` | Personal contact detail |
| `users` | `dateOfBirth` | Personal identification |
| `users` | `addresses[].phone` | Contact detail on each saved delivery address |
| `users` | `addresses[].street` | Home or office address line |
| `orders` | `shippingAddress.phone` | Copy of the delivery phone |
| `orders` | `shippingAddress.street` | Copy of the delivery address line |
| `pendingregistrations` | `phone` | Phone entered at sign-up, kept until the email code is verified (30 minutes at most) |
| `flaggedchats` | `evidence[].text` | Messages of [flagged assistant chats](FLAGGED_CHATS.md) kept for the review |
| `flaggedchatnotes` | `text` | What reviewers wrote about them |

`users.phoneLookup` is a new field next to the encrypted phone: a keyed hash (HMAC-SHA-256) of its last 10 digits.
Admins use it to find an account by its full phone number. It can't be turned back into the number. The field is
never loaded unless asked for (`select: false`) and never appears in API responses.

### Fields that stay readable, and why

| Field | Reason |
| --- | --- |
| `users.email` | Sign-in looks it up, it has a unique index, admins search any part of it, and emails are sent to it. Encrypting it would break sign-in and registration. |
| `users.name`, `addresses[].fullName`, `shippingAddress.fullName` | Admins and sellers search any part of a name, and names appear on shops, reviews and chats. The account's name is readable anyway, so encrypting the copy on an address would add nothing. |
| `city`, `state`, `country`, `postalCode` | Seller analytics group orders by city, district and division. On their own these don't identify a person. |
| `users.password` | Already a one-way **bcrypt** hash (12 rounds). Reversible encryption would make it weaker, so it is not encrypted. |
| `seller.contactPhone`, `seller.contactEmail`, `seller.location` | Published on the shop's public page on purpose. |
| Products, categories, order statuses, amounts | Not personal data. |

**Payment data.** ShopSphere stores no card numbers, CVVs, PINs or other card authentication data (payment is cash
on delivery or manual). None of it may ever be added to the database.

**Copies outside these collections.** Order emails waiting in the queue (`emailjobs.data`) hold a copy of the
delivery address until they are sent and cleaned up. A personal data download (`dataexports`) holds the user's own
data in plain text until it expires. Backups made before the migration hold plain text too (see section 6).

---

## 2. How a value is encrypted

Every value is encrypted separately, and the result is stored as one string in the same field:

```
enc:v1:<key id>:<iv>:<tag>:<ciphertext>
```

| Part | Meaning |
| --- | --- |
| `enc:v1` | The format and its version. Anything without it is plain text: a value is never *guessed* to be encrypted. |
| key id | 8 hex characters derived (HKDF) from the key that encrypted the value. Used to find the right key after a rotation. It can't be turned back into the key. |
| iv | 12 bytes from a cryptographically secure random generator, **new for every value** (base64url). |
| tag | The 16-byte AES-GCM authentication tag (base64url). Any change to the value, IV or tag is detected on decryption. |
| ciphertext | AES-256-GCM of the UTF-8 text (base64url). |

- **Algorithm:** AES-256-GCM (authenticated encryption) from Node's built-in `crypto` module. There are no third-party crypto libraries.
- **Keys:** the AES key and the lookup (HMAC) key are both derived from `DATA_ENCRYPTION_KEY` with HKDF-SHA-256
  using different labels, so the same secret is never used by two algorithms.
- **No deterministic encryption:** the same phone number encrypts differently every time. Exact-match search goes
  through the separate lookup hash instead.
- Empty strings stay empty: an empty value reveals nothing, and `''` keeps meaning "not given".
- `Removed` in `orders.shippingAddress.phone` (the marker written when an account is deleted) stays readable,
  because the deletion job searches for it.

### How the application reads and writes encrypted fields

The plugin `models/plugins/encryptedFields.ts` is attached to `User`, `Order` and `PendingRegistration`.

| Operation | What happens |
| --- | --- |
| Loading documents (`find`, `findById`, `findOne`, `populate`) | Decrypted as they are loaded, so the document holds plain text. |
| `.lean()` queries, `findOneAndUpdate` and similar | Results are decrypted after the query. |
| `aggregate()` | Any value in the encrypted format is decrypted, wherever the pipeline put it. |
| `save()` / `create()` | Changed fields are encrypted just before the write, after validation, and the plain text is put back right after it. `isModified()`, validators and the rest of the request see plain values. |
| `updateOne`, `updateMany`, `findOneAndUpdate`, `replaceOne`, `findOneAndReplace`, `bulkWrite` updates | `$set`, `$setOnInsert`, `$push`, `$addToSet` and replacement values are encrypted before the query runs. The phone lookup hash is updated in the same write. |
| Plain text stored before the migration | Returned as it is, so the application works before, during and after the migration. |

API responses are built from these plain values and are unchanged. Only the user (and admins, where they could
already see these fields) receive them. An encrypted value never reaches a response: if one can't be decrypted,
the request fails with the usual generic `500` message instead of returning the encrypted text.

**Limits for developers:**

- A query can't match an encrypted field by its value: `User.find({ phone: '017…' })` finds nothing. Use the lookup
  hash (`phoneLookup: lookupHash(phoneLookupKey(input))`) for exact matches.
- `distinct()` on an encrypted field returns encrypted values.
- `insertMany()` and `bulkWrite` `insertOne` throw `EncryptedInsertError` on these three models, because they would
  validate the already encrypted text. Use `Model.create()`.
- Update validators (`runValidators: true`) see the encrypted text. To have `maxlength` checks, change these fields
  through a document and `save()`.
- Writes through the raw driver (`Model.collection.*`) bypass the plugin. They must not write plain personal values,
  except `''` and the `Removed` marker.
- A new encrypted field is added in one place, `ENCRYPTED_FIELDS` in `config/dataEncryption.ts`. Then run the
  migration to encrypt existing values.

### Search

| Search | Before | Now |
| --- | --- | --- |
| Admin users list by phone | Any part of the number | **The whole number**, written any way (`01712-345678`, `+880 1712 345678`, `01712345678` all match). |
| Admin users list by name, email or ID | Any part | Unchanged |
| Seller orders by customer name or order number | Any part | Unchanged (names aren't encrypted) |
| Seller analytics by city or district | Grouped | Unchanged |

A partial phone number can't be searched without storing something that reveals part of the number. Searching by
the whole number is the safe compromise.

---

## 3. Configuration

| Variable | Required | Meaning |
| --- | --- | --- |
| `DATA_ENCRYPTION_KEY` | **Yes** | 32 random bytes as base64 (44 characters) or hex (64 characters). The API server and the email worker don't start without it, or with a key that is too short, malformed or an obvious placeholder. |
| `DATA_ENCRYPTION_PREVIOUS_KEYS` | No | Only during a key rotation: the old key or keys, comma-separated, so older values can still be read. |

### Generating a key

```bash
cd backend
npm run migration:encrypt -- --generate-key
```

This prints a line such as `DATA_ENCRYPTION_KEY=…` (32 bytes from `crypto.randomBytes`, base64). It doesn't need a
database. Other ways to generate one:

```bash
openssl rand -base64 32
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### Handling the key

- Put it in `backend/.env` for local development (`.env` is gitignored), and in your host's secret settings for
  production. On Render, enter `DATA_ENCRYPTION_KEY` by hand in the dashboard; `render.yaml` declares it with
  `sync: false`.
- **Use the same key on every server that uses the same database**, including the API, the email worker and any
  script.
- **Keep a copy outside the server**, for example in a password manager or a secrets vault. Data encrypted with a
  lost key can never be read again: there is no back door.
- Never commit it, paste it into tickets or chat, or log it. The application never prints it: logs and reports show
  only the key id.
- Use a different key for each environment (development, staging, production) when they use different databases.

### Startup checks

When the API server starts, it:

1. Refuses to start when `DATA_ENCRYPTION_KEY` is missing or invalid, and says why. The message names the variable,
   never its value.
2. Encrypts and decrypts a test value.
3. Decrypts one stored encrypted value per field. If that value was made with a key that isn't configured, the
   server refuses to start: running with a different key would write new data that the rest of the data can't be
   read with.
4. Warns when plain-text personal data is still stored, which means the migration hasn't run yet.
5. Prints `Encryption: AES-256-GCM for personal data (key id xxxxxxxx)`. Check that every server shows the same
   key id.

---

## 4. Running the migration

### Step 1: Back up the database

The migration changes data in place. It is repeatable and never deletes anything, but the only ways back to the
plain values are the key or a backup made **before** the migration.

With the MongoDB Database Tools (`mongodump`):

```bash
mongodump --uri "<MONGODB_URI>" --archive=shopsphere-before-encryption.gz --gzip
```

Or with ShopSphere's own backups (`docs/DATABASE_MAINTENANCE.md`):

```bash
cd backend
npm run db:maintenance -- backup create --name "Before data encryption"
```

Store the backup somewhere safe, and delete it once the migration is verified: it holds the personal data in plain
text.

### Step 2: Set the key and deploy

Set `DATA_ENCRYPTION_KEY` on every server and deploy the new code. From now on, new and changed data is encrypted.
Older data is still readable and is listed by the startup warning.

### Step 3: Dry run

```bash
cd backend
npm run migration:encrypt:dry-run
```

The dry run connects, reads every document of the encrypted collections in batches, and prints:

- how many documents it inspected and how many need encryption,
- which fields would be encrypted, and how many values each,
- how many documents are already encrypted or have nothing to encrypt,
- damaged values, if any.

It writes **nothing**: no data, no indexes, no collections, not even a run record. The report is also saved to
`backend/migration-reports/` (gitignored).

### Step 4: Migrate

```bash
cd backend
npm run migration:encrypt
```

It shows the backup warning and asks you to type `ENCRYPT`. For scripts and CI, use
`npm run migration:encrypt -- --yes`. With `NODE_ENV=production` it also needs `--production`.

| Option | Meaning |
| --- | --- |
| `--dry-run` | Count only, as in step 3. |
| `--yes` | Don't ask for confirmation. |
| `--production` | Required for a real run when `NODE_ENV=production`. |
| `--batch-size <1-1000>` | Documents per batch (default 200). |
| `--collections users,orders,pendingregistrations` | Only these collections. |
| `--rotate` | Also re-encrypt values made with an older key (section 7). |
| `--no-report-file` | Don't save the JSON report. |
| `--generate-key` | Print a new key and exit. |

The site can stay online while the migration runs. Values are encrypted one document at a time, each in a single
atomic update, and the application reads both forms.

**Exit codes:** `0` done · `1` couldn't start, or stopped by an error · `2` finished, but some documents failed or
changed meanwhile (run it again) · `130` interrupted.

### What makes the migration safe

- **Batches:** documents are read by `_id`, a batch at a time, with only the fields it needs. The database is never
  loaded into memory. Updates are sent as one `bulkWrite` per batch.
- **Idempotent:** a value is encrypted only when it is plain text. Values in the encrypted format are decrypted to
  check them and left alone. Running it a second time changes nothing, and running it after a crash or Ctrl+C
  continues where it stopped.
- **No wrong overwrites:** each update names the exact value it replaces (`{ _id, 'addresses.2.phone': <value
  read> }`). If the application changed that field meanwhile, or the address list changed shape, nothing is written
  and the document is reported as *changed meanwhile*. The next run picks it up.
- **Never an invalid value:** each new encrypted value is decrypted again before it is written. After the write,
  the batch is read back and compared with what was meant to be written.
- **Damaged values are left alone:** a value that starts with `enc:` but doesn't decrypt (damaged, tampered with,
  or made with an unknown key) is reported, and its whole document is left untouched for recovery.
- **Only the listed fields:** other fields and relationships are neither read nor written, and nothing is deleted.
- **One run at a time:** a second run is refused while one is running. A run whose process died stops blocking
  others after 10 minutes without a heartbeat.
- **Ctrl+C** stops after the current batch, and the run is recorded as interrupted. A second Ctrl+C stops at once.
  That is safe too, because every document update is atomic.

---

## 5. The migration report

Printed at the end, saved as JSON in `backend/migration-reports/`, and, for real runs, stored with the run in
`encryptionmigrationruns`.

| Field | Meaning |
| --- | --- |
| `mode` | `dry-run` or `migrate` (`rotate: true` with `--rotate`). |
| `status` | `completed` · `completed_with_errors` (some documents failed or changed meanwhile) · `interrupted` · `failed` (stopped by an error, for example a lost connection). |
| `keyId` | Id of the key used. It is not the key. |
| `startedAt`, `finishedAt`, `durationMs` | Start, completion and total duration. |
| `inspected` | Documents read. |
| `requiringEncryption` | Documents with at least one plain-text value. |
| `encrypted` | Documents written **and verified** (encryption, rotation or a lookup hash). Always 0 in a dry run. |
| `alreadyEncrypted` | Documents whose personal values were all encrypted already. |
| `skipped` | Documents with no personal value to encrypt (empty or missing fields). |
| `failed` | Documents with a damaged value or a failed write, left as they were. |
| `conflicts` | Documents changed by the application during the run, left for the next run. |
| `fieldsEncrypted` | Values encrypted (in a dry run: values that would be), with a breakdown per field in `fields`. |
| `fieldsRotated` | Values re-encrypted with the current key (`--rotate`). |
| `lookupsUpdated` | Phone lookup hashes written or removed. |
| `errors` | Up to 100 per collection: `{ id, path, code }` (document id, field, error code). |

The report never contains values, decrypted text, keys or authentication tags.

**Error codes:** `TAMPERED` (failed its integrity check), `UNKNOWN_KEY` (made with a key that isn't configured),
`MALFORMED` (starts with `enc:` but isn't a valid encrypted value), `UNEXPECTED_TYPE` (not text, for example an
object where a phone belongs), `ENCRYPT_FAILED`, `WRITE_ERROR_<code>`, `CHANGED_DURING_MIGRATION`.

---

## 6. Recovery and troubleshooting

| Problem | What to do |
| --- | --- |
| Server: `DATA_ENCRYPTION_KEY is not set` / `must be 32 random bytes` | Set a valid key (section 3). If data is already encrypted, it must be **the same key** as before. |
| Server: `encrypted with a key that isn't configured (key id …)` | This server has a different key from the one that encrypted the data. Set the original key. If you rotated keys, put the old key in `DATA_ENCRYPTION_PREVIOUS_KEYS`. |
| Migration exits with `2` | Some documents failed or changed meanwhile. Run it again: finished documents are skipped. For lasting failures, see the `errors` in the report. |
| `TAMPERED` / `MALFORMED` for a document | The stored value was damaged or edited by hand. Restore that document's field from a backup, or have the user enter it again. The migration never touches it. |
| `UNKNOWN_KEY` in the report | Values were encrypted with another key. Add that key to `DATA_ENCRYPTION_PREVIOUS_KEYS`. |
| Couldn't connect | Check `MONGODB_URI`, and Atlas > Network Access for this machine's IP. Nothing was changed. |
| `Another encryption migration is running` | Wait for it to finish. If its process died, the lock expires after 10 minutes. |
| An old backup was restored | Backups made before the migration hold plain text. Run the migration again after the restore. |

### Going back

- **With the key:** the data can always be decrypted. There is no "decrypt everything" command on purpose, because
  it would undo the protection. If you really need one, write a script that reads the documents through the models
  (which decrypt) and writes the values back with the raw driver.
- **With a backup made before the migration:** restore it with `mongorestore` and redeploy the previous code:

  ```bash
  mongorestore --uri "<MONGODB_URI>" --archive=shopsphere-before-encryption.gz --gzip --drop
  ```

  `--drop` replaces the collections with the backup's version, so anything written since the backup is lost. To
  restore only some collections, add `--nsInclude "<db>.users"`, and so on. A backup made with ShopSphere's own tool
  is restored with `npm run db:maintenance -- restore <backupId> --yes --confirm <backupId>`.
- **Without the key and without a backup:** the encrypted values can't be recovered by anybody. Keep the key safe.

### Audit trail

Every real run is stored in `encryptionmigrationruns`: status, mode, key id, collections, batch size, the machine
user and host that ran it, start, heartbeat, completion, duration and the full report. Each stored value also names
its key id, so you can always tell which key encrypted it.

---

## 7. Key rotation

Rotate the key when it may have leaked, when someone who knew it leaves, or on a regular schedule (for example
yearly).

1. Back up the database (section 4).
2. Generate a new key: `npm run migration:encrypt -- --generate-key`.
3. On every server, set `DATA_ENCRYPTION_KEY=<new key>` and `DATA_ENCRYPTION_PREVIOUS_KEYS=<old key>`, then
   restart. New values use the new key, and old values stay readable.
4. Re-encrypt everything with the new key:

   ```bash
   npm run migration:encrypt -- --rotate --yes
   ```

   This also rewrites the phone lookup hashes, which depend on the key. Until it has run, admin phone search finds
   only numbers saved after step 3.
5. Run the dry run with `--rotate` (`npm run migration:encrypt:dry-run -- --rotate`): it should report 0 fields to
   rotate.
6. Remove `DATA_ENCRYPTION_PREVIOUS_KEYS` and restart. Skip this step if you use
   [flagged chats](FLAGGED_CHATS.md): records of its access log stay signed with the key of their time, and can only
   be checked while that key is configured.
7. Keep the old key in your vault for as long as you keep backups encrypted with it, then destroy it.

If a key leaked **together with** a copy of the database, rotating protects new and future copies only. Data in
the leaked copy is readable with the leaked key.

---

## 8. Tests

`backend/test/dataEncryption.test.ts` covers:

- encryption and decryption, unique IVs, strict format detection;
- invalid, missing, short and placeholder keys, and values from an unknown key;
- tampered ciphertext, tags and IVs, and error messages that never contain values or keys;
- documents, `.lean()`, `aggregate()`, `toJSON()`, `save()` change tracking, updates and `bulkWrite` through the
  plugin, and plain text from before the migration;
- the migration: dry run (data unchanged byte for byte, no run record), real run, a second run (no double
  encryption), damaged values (reported and untouched while the rest is migrated), interruption and resume, key
  rotation, and the one-run-at-a-time lock;
- the API: sign-in, profile and addresses return plain text, store encrypted values, and never leak an encrypted
  value or the lookup hash.

`backend/test/adminUsers.test.ts` checks the admin phone search by the whole number. The other test files exercise
registration, checkout, orders, account closure and data downloads with encryption on, since every test process
gets a random key (`test/useProjectTemp.ts`).

```bash
cd backend
npm test
```
