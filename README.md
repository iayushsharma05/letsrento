# LetsRento

LetsRento is a React/Vite rental marketplace backed by an Express API and MongoDB.

## Run locally

1. Copy `server/.env.example` to `server/.env` and configure MongoDB, JWT secrets, the [chat encryption key](#chat-encryption), and OpenWA. The backend explicitly selects the `letsrento` database, regardless of the database path in `MONGO_URI`. For donations, add your Cashfree sandbox App ID and Secret Key, keep `CASHFREE_ENV=sandbox`, and set `CLIENT_URL` to the frontend origin.
2. Copy `client/.env.example` to `client/.env.local`.
3. Install dependencies and start the API and frontend together:

   ```sh
   npm install --prefix server
   npm install --prefix client
   npm install
   npm run dev
   ```

The root `dev` script uses `concurrently` for the API and Vite app. Start the OpenWA-OTP gateway separately with `npm start --prefix OpenWA-OTP`; set `OPENWA_BASE_URL` to its backend URL, not the Vite URL. Never commit `.env` or `.env.local` files.

During local development, the client sends `/api` requests through the Vite proxy to `http://localhost:5000` by default. Override this with `VITE_DEV_API_TARGET` only when the backend runs elsewhere.

New PG listings use one total-room count and rent rates for Single, Double, Triple, and Four-sharing. Rooms start unassigned; booking confirmation atomically assigns a room and bed, while cancellations can return an empty room to the unassigned pool. Owners can manage online/offline occupants and block or reopen rooms and beds from **My Listings → Manage Rooms**.

## Email verification

Manual signup collects personal details, verifies an Indian `+91` mobile number through WhatsApp, then asks the user to create a password. Email is used for account communication and password login; signup does not send an email OTP or mark the email as verified. Password reset also uses WhatsApp OTP.

The login identifier automatically switches to WhatsApp OTP for valid Indian mobile numbers in `9876543210`, `919876543210`, or `+919876543210` format; otherwise it uses email/username and password. There is no separate WhatsApp sign-in button. Login OTP is sent only for accounts with a previously verified number. Existing Google accounts without a verified number must verify before accessing protected features; new Google accounts are created only after mobile verification. Accounts are never merged based only on email.

Verified numbers can be replaced from **Profile → Account Security** after reauthentication and verification of the new number. The old number remains active until success, when other sessions are revoked and a security notification is created. Normal profile updates cannot change mobile numbers. Profile security also supports changing/creating a password and signing out all devices. Refresh sessions rotate and expire after an absolute 30 days; the API uses double-submit CSRF protection.

The API routes are mounted under `/api/auth`:

- `POST /api/auth/signup` and `POST /api/auth/complete-registration`
- `POST /api/auth/login` and `POST /api/auth/google`
- `POST /api/auth/forgot-password`
- `POST /api/auth/verify-reset-otp`
- `POST /api/auth/reset-password`
- `POST /api/auth/send-whatsapp-otp`
- `POST /api/auth/verify-whatsapp-otp`
- `POST /api/auth/resend-whatsapp-otp`
- `POST /api/auth/onboarding/phone-verification` (restricted token for a signed-in, unverified account)
- `POST /api/auth/change-phone` (authenticated and reauthenticated number replacement)
- `POST /api/auth/change-password` (authenticated)
- `POST /api/auth/logout-all` (revoke every refresh session)

Set `OPENWA_BASE_URL`, `OPENWA_APP_SLUG`, and `OPENWA_API_KEY` on the backend only. Configure the OpenWA app for six-digit codes and a 300-second expiry. LetsRento enforces five incorrect attempts, a 60-second resend cooldown, and separate IP/phone rate limits. WhatsApp authentication requires the existing `OTP_HMAC_SECRET`. Keep provider credentials out of frontend variables and logs.

At startup, the API removes legacy phone indexes and creates a unique partial index for verified numbers. It does not migrate or mark any existing phone numbers as verified; profile-only numbers remain unverified.

The URI in `server/.env.example` is pathless; database selection is centralized in `server/config/database.js`. Production and development always select `letsrento`; tests select `letsrento_test` (optionally using `MONGO_TEST_URI` for a separate test server). `MONGO_URI` is preferred, while `MONGODB_URI` is supported as a legacy fallback; if both differ, startup fails. Startup logs show the selected database and User model database without logging credentials. This changes routing only: it does not copy or delete records in `test` or `letsrento`. Brevo settings are not required for signup or password recovery; retain them only for other features that use email.

## Deploy

The frontend is built and hosted by Vercel. `vercel.json` proxies `/api/*` to `https://letsrento-backend.onrender.com/api/*` and routes other paths to the Vite SPA, including direct page loads.

1. Import the repository root in Vercel; its configuration defines install, build, output, and rewrites. Set `VITE_GOOGLE_CLIENT_ID` if Google login is enabled. Never add OpenWA credentials to frontend variables.
2. Deploy the backend to Render using `render.yaml`. Set `MONGO_URI`, `MESSAGE_ENCRYPTION_KEY`, distinct long random `JWT_SECRET` and `JWT_REFRESH_SECRET` values, `GOOGLE_CLIENT_ID`, `OTP_HMAC_SECRET`, the three OpenWA values, and the existing Cloudinary, VAPID, and Cashfree settings as needed. `MONGO_URI` may contain any database path; the backend selects `letsrento` explicitly. `OPENWA_BASE_URL` must be the reachable HTTPS URL of the hosted gateway, not `localhost`.
3. Set `CLIENT_URL` to the exact comma-separated frontend origins, including `https://letsrento.vercel.app` and `http://localhost:5173` for local development.
4. For donations, use Cashfree sandbox credentials and set `CASHFREE_ENV=sandbox`. Set `DONATION_RETURN_ORIGIN=https://letsrento.vercel.app` on the backend, including when testing on a phone. Use the public HTTPS frontend connected to the same backend as checkout. If unset, the first eligible HTTPS origin in `CLIENT_URL` is used. Configure Cashfree's payment-success webhook to `https://letsrento-backend.onrender.com/api/payments/webhook`; the API verifies its signature against the raw request body and checks the order with Cashfree before updating donation status. Restart the backend after changing environment variables.
5. Configure the Google OAuth client with the frontend origins and verify MongoDB network access from Render.
6. After deployment, check `https://letsrento-backend.onrender.com/api/health` and the Render startup logs for `Connected database: letsrento` and `User model database: letsrento`. The URI is a Render secret and cannot be verified from this repository; confirm these logs before relying on production data.
7. After authentication-route changes, deploy Render before Vercel. Smoke-test `POST /api/auth/send-whatsapp-otp` with an empty JSON body and expect a validation response (not `404 API route not found`) before redeploying the frontend.

MongoDB transactions are used to keep online PG bed allocation/cancellation synchronized with deal status. Use a replica set (including a single-node replica set) or MongoDB Atlas; a standalone MongoDB server does not support these booking operations.

## Chat encryption

Use HTTPS in production. Chat links keep temporary property and participant context in React Router state instead of the address bar; opening `/messages/chat` without context returns to the inbox. Cashfree returns land on `/payments`, where the order parameter is removed from the address bar before server-side verification. The backend encrypts new chat bodies before saving them to MongoDB. It decrypts messages and inbox previews for signed-in participants on any device. The server holds the key, so this design does not provide end-to-end encryption. Listing and participant IDs, timestamps and receipts remain available for queries. Push alerts contain a generic message.

`render.yaml` provisions a stable, randomly generated 256-bit `MESSAGE_ENCRYPTION_KEY` for Render. The backend accepts Render's base64 encoding or a 64-character hexadecimal key. For other deployments, generate a secret once with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` in a private terminal and set it in the backend environment. Every backend using the same database needs the same value. Keep a secure backup separate from MongoDB. Never put this key in Git, a Vite variable, or client code. Replacing or losing the key makes previous encrypted messages unreadable; restore the original key if encrypted messages already exist before generating a replacement.

The API uses HKDF-SHA-256 to derive a key for each message and AES-256-GCM to protect its text and authenticate the listing and participants. Chat supports up to four JPEG, PNG, or WebP images per message (3 MB each); image bytes are encrypted before storage and returned only to authenticated conversation participants. Missing or malformed keys disable sending. After deployment, check `/api/health` for `messageEncryptionConfigured: true` and confirm that an existing encrypted chat opens.

### Encrypt older messages

Existing plaintext chats stay readable until migrated. Once all API instances are updated, back up the database and key, check that `server/.env` targets the intended database, then run these commands from the repository root.

1. Preview the count with `node server/scripts/encryptMessages.js`. This also checks that existing encrypted messages can be decrypted.
2. Run `node server/scripts/encryptMessages.js --apply` to replace legacy text with verified encrypted bodies. The operation preserves timestamps and receipts and can resume after interruption.
3. Preview again to confirm that zero plaintext messages remain. Keep older backups protected because they may still contain plaintext.

## Live messages and device alerts

The Express backend publishes authenticated updates on `/api/notifications/events`. Allow streaming through the frontend proxy. Open chats and the inbox also refresh periodically if the stream is unavailable. Instant updates use the current server process. For multiple API instances, use a shared event broker.

One check means the server saved a message. Two gray checks mean a signed-in device acknowledged the message through app sync or Web Push. Two blue checks mean the message was visible in the recipient's active chat. Clearing notifications does not send a seen receipt. If a closed app cannot authenticate the background receipt, delivery is confirmed the next time the recipient syncs.

With `NODE_ENV=development`, the local server creates a Web Push key pair in the ignored file `server/.env.push.local` when both VAPID settings are empty. Keep this file across restarts. If you supply your own keys in `server/.env`, set both together.

On Render, set a matching `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in the backend environment. Keep the pair stable across deploys. If the installation has no keys, generate them once from the server directory with `npx web-push generate-vapid-keys`. Keep the private key out of version control and the frontend. The client obtains only the public key from the authenticated API. Set `VAPID_SUBJECT` to a monitored mailto address.

Deploy the API before the frontend. Check `/api/health` on both the backend and frontend origins for `pushConfigured: true`. A missing field indicates an older build. A false value means the backend needs its VAPID key pair. The authenticated app loads `GET /api/notifications/push-key` before registering the device with `POST /api/notifications/push-subscriptions`. If the older API only supports registration, the client can use a matching `VITE_VAPID_PUBLIC_KEY` at build time until the backend is updated. This fallback applies only when the key route returns 404.

Use HTTPS and open **Notifications → Enable on this device** in the installed app or Chrome. Grant permission and use **Test device alert** to check local notification settings. To check delivery, send a message from a separate test account while the receiving app is in the background. Tapping the alert should open that chat. Android controls sound for Chrome and the installed app.

Run the offline tests from the repository root with `node --test server/test/*.test.js client/test/*.test.js`.

## Production checks

- Test a new manual signup with the WhatsApp gateway, including incorrect/expired codes, cooldowns, duplicate details, and replay. Automated tests mock OTP delivery.
- Test mobile login with verified, unverified, and unknown numbers; Google/password verification gates; phone replacement; duplicate numbers; gateway downtime; logout-all; CSRF rejection; and 30-day absolute refresh expiry using test accounts.
- Test existing password and Google sign-in, Tenant/Owner role selection, refresh rotation/reuse, and profile changes.
- Verify provider quota/errors are reported as failures, not successful signup.
- Test property image uploads, messaging, deals, payments, and notifications with separate accounts.

Do not use production OTP bypasses or claim provider delivery was tested without sending a real authorized message.

## AI location intelligence

The location feature uses MongoDB GeoJSON coordinates and a `2dsphere` index. Tenant preferences are private and owned by the authenticated tenant. Owners can set property location sharing to `exact`, `approximate`, or `hidden`; public property APIs sanitize approximate and hidden locations.

Set `GOOGLE_MAPS_SERVER_API_KEY` in `server/.env` and enable Places API and (when route calculations are enabled) Routes API for that server key. Restrict it to server IP addresses or the backend host. Set `GOOGLE_MAPS_BROWSER_API_KEY` for a future browser Maps SDK integration and restrict it to the frontend HTTP referrers; never reuse the server key in Vite variables or React code.

Optional `AI_API_URL` and `AI_API_KEY` settings can enable provider text summarization, but the backend always calculates distances, scores, costs and availability deterministically. AI output must not be sent to database queries or treated as factual place data. Google place data is returned live and unavailable values remain unknown rather than invented.
