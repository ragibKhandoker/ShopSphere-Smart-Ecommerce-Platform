# Copied-photo detection

Every product photo is fingerprinted with **image hashes**. When a seller's listing uses a photo
that is the same as, or looks like, a photo of another listing, the listing is sent to an administrator.
The match is a lead, not an accusation: brands share official photos with every reseller, so a person
decides. Admins review matches at **`/admin/listing-moderation` → Copied photos**. Sellers can check a
photo link from the product form (**Check photo**) before they save.

- [How it works](#how-it-works)
- [Files](#files)
- [The hashes: SHA-256, pHash, dHash](#the-hashes-sha-256-phash-dhash)
- [Hamming distance](#hamming-distance)
- [Similarity scoring](#similarity-scoring)
- [Cropped photos](#cropped-photos)
- [Data model and indexes](#data-model-and-indexes)
- [Upload integration](#upload-integration)
- [Moderation integration](#moderation-integration)
- [Admin guide](#admin-guide)
- [Seller experience](#seller-experience)
- [API](#api)
- [Maintenance](#maintenance)
- [Security](#security)
- [Environment variables](#environment-variables)
- [Tests and measured accuracy](#tests-and-measured-accuracy)
- [Performance](#performance)
- [Limitations](#limitations)

## How it works

1. A product is saved (by a seller or an admin). Each photo gets an `ImageHash` record. Uploaded
   files are hashed straight away from their **original bytes**. Photo links are hashed by the
   background worker.
2. For a seller's listing, the moderation worker compares each photo with every other product's photos
   ([Moderation integration](#moderation-integration)). Each match is saved as a `CopiedImageMatch`.
3. Two built-in moderation rules act on the matches:
   - `IMG-COPIED`: another seller's or the store's photo. The listing is sent for review.
   - `IMG-OWN-DUP`: the seller's own identical photo. The listing is flagged.
4. An admin opens the match, sees both photos side by side, and decides. Their decision is recorded
   in the audit trail.

Admin products are hashed too, so they can be matched against, but they are not moderated.

## Files

| File | What it does |
| --- | --- |
| `backend/src/config/imageHashing.ts` | Settings from the environment, with limits |
| `backend/src/services/imageHashing/image-hashing.service.ts` | Decoding and normalising with Sharp; SHA-256, pHash, dHash and crop hashes; Hamming distance; `comparePhotos` |
| `backend/src/services/imageHashing/imageSource.ts` | Loads photo bytes (local disk or a safe download); `setPhotoLoader` for tests |
| `backend/src/services/imageHashing/copied-photo-detection.service.ts` | Indexing, the hashing queue, candidate search, listing checks, the seller check, admin decisions, statistics, reprocessing |
| `backend/src/models/ImageHash.ts` | One record per product photo |
| `backend/src/models/CopiedImageMatch.ts` | One record per pair of matching photos, and its review status |
| `backend/src/models/ImageWhitelist.ts` | Photos never reported again (e.g. a brand's official photo) |
| `backend/src/models/ImageHashMaintenance.ts` | The state of a reprocessing run |
| `backend/src/controllers/copiedPhotoController.ts` | The endpoints |
| `backend/src/validators/copiedPhotoValidator.ts` | Zod schemas (strict: unknown fields, client hashes included, are refused) |
| `backend/src/routes/adminModerationRoutes.ts` and `productRoutes.js` | Routes |
| `backend/src/services/listingModeration/engine.ts` and `worker.ts` | The `copied_photo` / `own_photo_duplicate` analyzers, and the photo check in the moderation job |
| `backend/src/services/listingModeration/defaultRules.ts` | `IMG-COPIED`, `IMG-OWN-DUP` |
| `shared/src/copiedPhoto.ts` | API types |
| `frontend/src/components/moderation/CopiedPhotos.tsx` | Admin: the matches list and the side-by-side review |
| `frontend/src/components/moderation/HashMaintenance.tsx` | Admin: Photo index (statistics, reprocessing) |
| `frontend/src/components/seller/PhotoDuplicateCheck.tsx` | Seller: the **Check photo** button |
| `backend/test/copiedPhoto.test.ts` | Tests |

## The hashes: SHA-256, pHash, dHash

**SHA-256** is computed over the photo file's exact bytes. Two photos have the same SHA-256 only if they
are the same file. Changing one byte (re-saving, resizing, stripping metadata) gives a different SHA-256.
It finds exact copies with certainty and nothing else.

**Perceptual hashes** describe what a photo looks like rather than its bytes. Re-saved, resized,
recompressed or slightly brightened copies get the same or a nearly identical hash. Before hashing, every
photo is normalised once with Sharp:

1. **Decoding.** The format is detected from the bytes (JPEG, PNG or WebP), never from the file name.
   Width and height are read from the header first, so oversized pictures (decompression bombs) are
   refused before any pixel is decoded. Sharp also gets `limitInputPixels`, `failOn: 'error'` and a
   time limit.
2. **Orientation.** The photo is turned upright using its EXIF orientation.
3. **Colour.** Transparency is flattened onto white, the photo is converted to sRGB, then to greyscale.
4. **Resizing.** The photo is resized to a 256 × 256 grid. Every hash is computed from that grid.

The original bytes are never modified. Sharp works on a copy, and storage keeps the file as it came.

- **pHash (perceptual hash).** The picture is shrunk to 32 × 32 and transformed with a 2-D DCT
  (discrete cosine transform). The 8 × 8 lowest frequencies, which hold the picture's overall
  structure, are kept. Each of the 64 bits is 1 when its coefficient is above the median (the DC term
  is left out of the median). pHash survives compression, resizing, small colour changes and light
  watermarks well.
- **dHash (difference hash).** The picture is shrunk to 9 × 8. Each bit says whether a pixel is
  brighter than its right-hand neighbour, which gives 64 bits of horizontal gradients. It is fast, and
  it fails differently from pHash, so the two confirm each other.
- **Crop hashes.** These are the pHashes of 10 regions of the photo
  ([Cropped photos](#cropped-photos)).

Hashes are stored as hexadecimal text (16 characters for 64 bits).

A picture with too little detail (a plain colour, a near-empty photo, standard deviation under 5
grey levels) gets `lowDetail: true`. Its perceptual hashes would match every other plain picture, so it
is compared by SHA-256 only.

## Hamming distance

The distance between two hashes is the number of bits that differ. It is computed exactly with BigInt
(`a XOR b`, then a bit count) and runs from 0 to 64 for 64-bit hashes:

| Distance | Meaning (defaults) |
| --- | --- |
| 0 with the same SHA-256 | Exact copy (same file) |
| 0–5 | Very similar: the same photo, re-saved or resized |
| 6–10 | Possibly similar: edited, cropped a little, or just alike |
| over 10 | Not reported |

Unrelated product photos in the calibration set were at least 14 bits apart, with a median of 30
([Tests and measured accuracy](#tests-and-measured-accuracy)).

## Similarity scoring

`comparePhotos(a, b)` never decides on one hash alone (except SHA-256, which is certain):

| Case | Result | Score (0–100) |
| --- | --- | --- |
| Same SHA-256 | **exact**, method `sha256` | 100 |
| pHash ≤ `IMAGE_PHASH_MAX_DISTANCE` **and** dHash ≤ `IMAGE_DHASH_MAX_DISTANCE` | **high** if pHash ≤ `IMAGE_HASH_HIGH_DISTANCE` (5), otherwise **potential** | `100 × (1 − (0.6·p + 0.4·d) / 64)`, at most 99.9 |
| Only one of them is within its limit, but very close (≤ `IMAGE_HASH_SINGLE_SIGNAL_DISTANCE`, 3) | **potential** | `90 × (1 − min / 64)` |
| A crop region is within `IMAGE_HASH_CROP_MAX_DISTANCE` (6) | **potential**, or **high** if ≤ 3 | `95 × (1 − crop / 64)` |
| Anything else | no match | — |

`matchedBy` lists every hash that agreed. The moderation rule turns the result into a confidence:

- exact: 1;
- high: 0.9–0.99;
- potential: at most 0.85.

The photo rules have a confidence threshold of 0.9, so a **potential** match is softened one step: for
another seller's photo, the listing is *flagged* instead of sent to review.

## Cropped photos

A copier often crops a photo to hide a watermark or a border. Besides the whole picture, 10 regions are
hashed:

- the centre at 90 % and at 80 %;
- the four corners at 85 %;
- the left, right, top and bottom 85 %.

A new photo is compared with these regions of the existing photo, and the existing photo with the new
photo's regions, so a crop is found in both directions. A crop match is at most "very similar" and
never reported as exact. Crops other than these regions (a small detail, or a heavy one-sided crop) may
be missed: the feature does not claim to find every crop.

## Data model and indexes

**`ImageHash`**: one record per product photo.

- **Product and photo:**
  - product, seller (null for store products);
  - imageId, imageUrl, storageProvider, storagePublicId.
- **State:** status (`pending` | `ok` | `failed`).
- **Hashes:** sha256, perceptualHash, differenceHash, cropHashes[], and `buckets[]` (not returned by default).
- **Versioning:** hashVersion, hashSize.
- **Image:** imageWidth, imageHeight, imageFormat, imageBytes, lowDetail.
- **Where the bytes came from:** source (`original_upload` | `stored_copy` | `remote`).
- **Queue:** attempts, retryAt, lockedUntil, lockToken, error.
- **Timestamps:** hashedAt, createdAt, updatedAt.

**`ImageHash` indexes:**

- `{ product, imageUrl }` unique;
- `{ sha256 }`, partial on status `ok`: exact lookups;
- `{ buckets, hashVersion }`, a multikey index partial on status `ok`: perceptual candidates;
- `{ status, retryAt }`: the queue;
- `{ hashVersion, status }`: outdated hashes;
- `{ seller }`.

**`CopiedImageMatch`**: one record per pair of photos.

- **The two sides:**
  - the listing: product, seller, imageHash, imageUrl, sha256;
  - the existing photo: matchedProduct, matchedSeller, matchedImageHash, matchedImageUrl, matchedSha256.
- **The comparison:**
  - level, method, matchedBy[], relation (`own` | `other_seller` | `store`), similarityScore;
  - phashDistance, dhashDistance, cropDistance.
- **The review:**
  - status (`open` | `authorized` | `false_positive` | `flagged` | `confirmed`);
  - note, reviewedBy, reviewedAt.
- **When:** rev (the listing revision), detectedAt.

**`CopiedImageMatch` indexes:** `{ imageHash, matchedImageHash }` unique, and lookups by status, product and date.

**`ImageWhitelist`:**

- sha256 (unique), perceptualHash, differenceHash, hashVersion;
- imageUrl, product, note, addedBy.

**`ImageHashMaintenance`:** a single record holding the reprocessing state.

## Upload integration

The order in `productController` is:

1. **Admin uploads (multipart).** Files are checked (type sniffed from bytes, size, dimensions), then
   stored. Cloudinary resizes to WebP 1600 px; the local disk keeps them as they are.
2. **The product is saved.**
3. **`indexProductPhotos(product, originals)`.** `originals` maps each stored URL to the **uploaded bytes**,
   so the hashes come from the original file, not the resized copy. Those records are `ok` straight away,
   with `source: 'original_upload'`.
4. **Seller photo links, and anything that could not be hashed yet.** These get `pending` records, and the
   worker downloads and hashes them.
5. **Edits.** Hashes of photos the product no longer shows are removed. Unchanged photos are not hashed
   again.
6. **Deletion.** Removes the product's hashes and its undecided matches. Decided matches stay as history.

Hashing never blocks or fails a save: any error is logged, and the photo is retried by the worker.

## Moderation integration

A seller's new or edited listing that shows photos gets a moderation job
([LISTING_MODERATION.md](LISTING_MODERATION.md)). While the job runs, the listing has status
`checking` and is not visible. In the worker:

1. `checkListingPhotos` hashes any pending photo of the listing, then searches candidates for each photo
   ([Performance](#performance)) and compares them.
2. Pairs an admin has already cleared (`authorized`, `false_positive`), and whitelisted photos, are left
   out. Stale undecided matches are removed.
3. The matches become hits of `IMG-COPIED` / `IMG-OWN-DUP` (source `image_hash`), next to the text rules
   and the optional AI provider.
4. The usual decision applies:

| Situation | Outcome |
| --- | --- |
| No match | **APPROVED** (if nothing else holds it) |
| Exact or very similar photo of another seller or the store | **PENDING_REVIEW** |
| Possibly similar photo of another seller | **FLAGGED** |
| The seller's own identical photo | **FLAGGED** |
| Admin confirms copying | **REJECTED** (by the admin, never automatically) |

The cases are kept apart:

- **Manufacturer image:** authorized or whitelisted by an admin.
- **Own duplicate:** relation `own`.
- **Another seller's photo:** relation `other_seller`.
- **Confirmed misuse:** status `confirmed`.

Hit reasons are worded neutrally ("appears similar"), never "stolen".

## Admin guide

Open **Store admin → Listing moderation**. The page has two tabs for this feature.

**Copied photos**

- **The list.** Filter by status:
  - Not reviewed, Flagged, Copy confirmed, Approved as shared, False positive, or All, with counts.
  - You can also filter by similarity and by whose photo it matched.
  - Each row shows both thumbnails, the listing, the matched product and seller, the similarity
    (level, score, method), the pHash/dHash distances, the status and the detection time.
- **Review.** Shows both photos side by side (click to open full size), with:
  - the product links and seller names;
  - the score;
  - each distance and the methods that agreed;
  - the other matches of the same listing;
  - a warning when the listing has other moderation findings.
- **Actions** (each asks for a note and is audited):

| Action | Effect |
| --- | --- |
| **Approve** | A legitimate shared photo, such as the manufacturer's, or the seller is authorized. The match becomes *Approved as shared*. The listing can be approved at the same time ("Also approve the listing"); this happens only if nothing else holds it. |
| **False positive** | The photos are not the same picture. The listing can be approved in the same way. The pair is never reported again. |
| **Flag** | Suspicious, kept for follow-up. The listing stays where it is. |
| **Whitelist photo** | This exact file (SHA-256) is never reported again for any listing. Open matches with the same file are cleared. Use it for brands' stock photos. |
| **Reject listing** | Confirms unauthorized reuse. The listing is rejected and the seller is told your reason. Do not name the other seller. |

**Open listing review** goes to the full moderation review of the listing.

**Photo index**

- **Counts:** total photos, hashed, waiting, failed, older version, too plain to compare, whitelisted,
  and matches to review.
- **Progress:** a progress bar, plus the latest failures.
- **Reprocessing buttons:** *Hash missing photos*, *Update old versions*, *Retry failed* and
  *Re-hash everything* (which asks for confirmation). The page refreshes itself while a run is in
  progress.

## Seller experience

- **Check photo.** On the product form, under the image link, **Check photo** sends the link to the
  server. The server downloads it, hashes it and answers with one message:
  - *No similar photo was found among existing products.*
  - *An identical image already exists in your product listings.* (with links to the seller's own
    listings)
  - *We found an image that appears similar to an existing product image. A listing using it will be
    sent for review.*
- **After saving.** A listing held for a photo shows, on its edit page and in My products:
  - for another seller's photo: *We found an image that appears similar to an existing product image.
    Your listing has been sent for review.*
  - for the seller's own photo: *An identical image already exists in your product listings.* Replace
    or remove the duplicate photo, then save to have the listing checked again.
- **What sellers never see.** Another seller's name, id, listing or photo link. Admin notes on photo
  matches stay out of the seller's history.
- **What sellers can do.** Replace or remove the photo and save again: the listing is checked again.

## API

All hashes are computed on the server. The request schemas are strict, so a client-sent hash is refused
with 400. Admin routes need an admin, and seller routes need an approved seller.

| Method & path | Who | What |
| --- | --- | --- |
| `POST /api/v1/products/images/check-duplicates` | approved sellers, admins | Body `{ imageUrl, productId? }` (or, for admins, one multipart file in `images`). Returns `{ duplicateDetected, detectionType: NONE \| EXACT_MATCH \| PERCEPTUAL_MATCH \| CROP_MATCH, similarityLevel: NONE \| EXACT \| HIGH \| POTENTIAL, message, matches[], lowDetail }`. Each match has `relation, level, similarityScore, hammingDistance, dHashDistance, matchedBy`. `productId`/`productTitle` are included only for the seller's own listings; `sellerId`/`imageUrl` only for admins. `productId` leaves out the listing being edited. Rate limit: `IMAGE_HASH_CHECK_RATE_LIMIT`. |
| `GET /api/v1/admin/moderation/copied-images` | admin | `?status=open\|flagged\|confirmed\|authorized\|false_positive\|all&level=&relation=&productId=&page=&limit=` (20 per page, at most 100). Returns `matches` plus `counts`. |
| `GET /api/v1/admin/moderation/copied-images/:id` | admin | `{ match, others, otherFindings }` |
| `POST /api/v1/admin/moderation/copied-images/:id/approve` | admin | `{ reason?, approveListing? }` |
| `POST /api/v1/admin/moderation/copied-images/:id/false-positive` | admin | `{ reason?, approveListing? }` |
| `POST /api/v1/admin/moderation/copied-images/:id/flag` | admin | `{ reason? }` |
| `POST /api/v1/admin/moderation/copied-images/:id/whitelist` | admin | `{ reason?, approveListing? }` |
| `POST /api/v1/admin/moderation/copied-images/:id/reject` | admin | `{ reason }` (at least 5 characters; the seller reads it) |
| `GET /api/v1/admin/moderation/image-hash-stats` | admin | `{ stats }`: totals, hashed, outdated, pending, failed, missing, low detail, whitelisted, open matches, run state, recent failures |
| `POST /api/v1/admin/moderation/reprocess-image-hashes` | admin | `{ scope: missing \| outdated \| failed \| all }` returns `{ queued, removed, message }`. 409 `HASH_REPROCESS_RUNNING` if a run is in progress. |

Admin writes use the moderation write rate limit.

**Error codes:**

| Code | When |
| --- | --- |
| `PHOTO_UNREADABLE` | 422, or 413 when too large: the photo cannot be read or downloaded |
| `PHOTO_MATCH_NOT_FOUND` | 404 |
| `IMAGE_HASHING_DISABLED` | 503 |
| `HASH_REPROCESS_RUNNING` | 409 |
| `VALIDATION_ERROR` | 400 |

The full route list is in [API_ENDPOINTS.md](API_ENDPOINTS.md).

## Maintenance

- **The background queue** runs inside the listing moderation worker; there is no Redis. A pending
  record is claimed with a lock, hashed, and either marked `ok` or retried later with a backoff. After
  `IMAGE_HASH_MAX_ATTEMPTS` tries it is marked `failed`, with a short, safe error message.
- **A failed photo is never held against a seller.** It is simply not compared.
- **Versions.** Every record stores `hashVersion`. After changing the algorithm or `IMAGE_HASH_SIZE`,
  raise `IMAGE_HASH_ALGORITHM_VERSION`. Old records are then counted as "older version" and left out of
  perceptual searches, but not out of SHA-256 searches. Run **Update old versions** to re-hash them.
- **Reprocessing** (*missing*, *outdated*, *failed*, *all*) does three things:
  - removes records of photos that no longer exist;
  - queues the chosen records;
  - creates records for product photos that have none, such as products from before this feature.
  Only one run can happen at a time.

## Security

- **Hashes come from the server.** They are computed from the photo itself; the API never accepts a
  client hash or a client moderation status.
- **File checks before decoding.**
  - The format is sniffed from the bytes; only JPEG, PNG and WebP are accepted.
  - The size limit is checked before decoding, and the dimension limit from the header.
  - Sharp runs with `limitInputPixels`, a decode timeout, and its cache off.
- **Safe photo downloads.**
  - Only http(s) links are accepted, and links with credentials are refused.
  - The address is resolved and checked by the DNS lookup itself. Private, loopback, link-local,
    reserved and multicast IPv4 and IPv6 addresses are refused, so server-side request forgery is
    blocked, including through DNS rebinding.
  - At most 3 redirects are followed, and each one is checked again.
  - The response size is limited while it streams, and there is a timeout.
- **Sellers learn nothing about other sellers.**
  - They see a neutral message with no seller id, title or photo.
  - Admin-only actions and notes are hidden from the seller's moderation history.
- **Access and auditing.**
  - Every admin action is written to the moderation audit log (actions `photo_*`, linked to the match)
    and to the general audit log (`listing.photo_reviewed`, `image_hashes.reprocessed`).
  - The endpoints have role checks and rate limits.
- **No leaks in errors.** Stack traces and provider errors are never returned.

## Environment variables

All of them are optional; the defaults are shown. They are also listed in `backend/.env.example`.

| Variable | Default | What it does |
| --- | --- | --- |
| `IMAGE_HASHING_ENABLED` | `true` | `false` turns hashing and comparing off |
| `IMAGE_HASH_ALGORITHM_VERSION` | `1` | Stored with each hash; raise it to mark old hashes outdated |
| `IMAGE_HASH_SIZE` | `8` | 8 (64-bit hashes) or 16 (256-bit) |
| `IMAGE_PHASH_MAX_DISTANCE` | `10` | Largest pHash distance that counts |
| `IMAGE_DHASH_MAX_DISTANCE` | `10` | Largest dHash distance that counts |
| `IMAGE_HASH_HIGH_DISTANCE` | `5` | pHash distance up to which a match is "very similar" |
| `IMAGE_HASH_SINGLE_SIGNAL_DISTANCE` | `3` | How close a single hash must be when the other disagrees |
| `IMAGE_HASH_CROP_MAX_DISTANCE` | `6` | Largest crop-region distance that counts |
| `IMAGE_HASH_MAX_FILE_SIZE` | `10485760` | Bytes |
| `IMAGE_HASH_MAX_DIMENSION` | `10000` | Pixels per side |
| `IMAGE_HASH_PROCESSING_TIMEOUT_MS` | `10000` | Decode time limit |
| `IMAGE_HASH_FETCH_TIMEOUT_MS` | `10000` | Download time limit |
| `IMAGE_HASH_MAX_CANDIDATES` | `500` | Candidates read from the index per photo |
| `IMAGE_HASH_MAX_MATCHES` | `5` | Matches kept per photo |
| `IMAGE_HASH_MAX_ATTEMPTS` | `3` | Tries per photo before it is marked `failed` |
| `IMAGE_HASH_WORKER_BATCH` | `10` | Photos per worker round |
| `IMAGE_HASH_LOCK_MS` | `60000` | Lock per photo being hashed |
| `IMAGE_HASH_CHECK_RATE_LIMIT` | `60` | "Check photo" requests per IP per 15 minutes |

## Tests and measured accuracy

`backend/test/copiedPhoto.test.ts` (`npm test`) has 22 groups, more than 20 cases. They use a real
image dataset generated with Sharp:

- **The dataset:** an original, resized, JPEG q25, brighter, cropped, WebP, PNG and EXIF-rotated
  copies, three unrelated photos, a plain picture, an oversized picture, a corrupt file and a
  non-image.
- **The engine:**
  - Hamming distance;
  - exact matches and every variant;
  - no false positives among unrelated photos;
  - refusal of corrupt, non-image, too-large and oversized files;
  - low-detail handling;
  - original bytes left unchanged;
  - SSRF address checks.
- **End to end against the API:**
  - a copied photo from another seller goes to review with the neutral message and no leaked details;
  - a resized copy is found;
  - an own duplicate is flagged;
  - an unrelated photo is approved;
  - admin multi-photo uploads are hashed from the originals;
  - deletion cleans up;
  - the seller and admin views of check-duplicates, and refusals for customers and anonymous users;
  - admin list and detail, and role checks;
  - false positive, flag, reject and whitelist;
  - stats and version reprocessing;
  - failed downloads.

**Calibration (development measurement).** The thresholds were chosen by measuring on two sets:

- **Variants.** 10 originals × 10 variants: resized to 40 %, JPEG quality 25, +15 % brightness, more
  contrast, WebP, crops of 5 % and 10 % on each side, a 15 % crop from one side, EXIF rotation, and a
  text watermark.
  - **93 of 100** were detected.
  - Every miss came from one transparent icon whose variants were saved on black. This is an artifact
    of the test: in normal use, transparency is flattened on white for every copy.
- **Unrelated photos.** **0 false positives in 45 pairs.** The nearest unrelated pHash distance was 14,
  and the median was 30.
- **A hard set.** 40 similar-looking minimalist pictures (780 pairs).
  - With a single-signal limit of 5, 23 pairs were reported (as *potential*).
  - At 3, the default, only 10 pairs (1.3 %) were reported, at the cost of one variant (92 of 100
    detected).

Matches below "exact" therefore need a person, which is why nothing is rejected automatically.

## Performance

- **Exact lookups** use the `sha256` index.
- **Perceptual candidates.** Each 64-bit hash is cut into 8 segments of 8 bits, stored in `buckets[]`
  (`p` for pHash and crop hashes, `d` for dHash) under one multikey index. A search fetches only records
  that share at least one segment: an `$in` on the index, sorted by how many segments they share, at
  most `IMAGE_HASH_MAX_CANDIDATES`. The exact distances are then computed on those candidates only.
  There is never a full collection scan.
- **Recall guarantee.** By the pigeonhole principle, two hashes within 7 bits always share a segment.
  Matches at 8–10 bits are found when they happen to share one, which is usual for similar photos but
  not guaranteed.
- **Cost of hashing.** Each photo is decoded once. All hashes come from one 256 × 256 greyscale grid,
  using summed-area tables, which takes a few milliseconds after decoding. Uploads are hashed in the
  request; links are hashed in the background worker. Unchanged photos are never re-hashed or
  re-downloaded.
- **Reads.** List endpoints are paginated, and statistics use indexed counts.

## Limitations

- **Crops.** Coverage is limited to the 10 regions; small details or heavy one-sided crops can be missed.
- **Candidate recall** is guaranteed only up to 7 differing bits per hash.
- **Backfill on Cloudinary.** For products from before this feature, the backfill hashes the stored,
  resized copy (`source: stored_copy`), not the original upload. Perceptual hashes cope with this, but
  their SHA-256 differs from the original file's.
- **Photo links** must be downloadable by the server. Links that block servers, or need a login, end up
  `failed` and are not compared.
- **Transparency** is flattened on white. The same object on a transparent background and on black will
  not match.
- **Low-detail pictures** (plain colours, almost-empty pictures) are compared by SHA-256 only.
- **Unrelated but alike photos.** Look-alike photos, such as the same product on a white background
  shot by two sellers, can match as "possibly similar". This is why matches go to a person.
- **Edits that change the picture.** Mirrored, heavily rotated, collaged or recoloured copies are not
  detected.
