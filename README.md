# LetsRento

LetsRento is a React/Vite rental marketplace backed by an Express API and MongoDB.

## Run locally

1. Copy `server/.env.example` to `server/.env` and configure MongoDB, JWT secrets, the [chat encryption key](#chat-encryption), and a verified Brevo sender. For donations, add your Cashfree sandbox App ID and Secret Key, keep `CASHFREE_ENV=sandbox`, and set `CLIENT_URL` to the frontend origin.
2. Copy `client/.env.example` to `client/.env.local`.
3. Install dependencies and start the API and frontend in separate terminals:

   ```sh
   npm install --prefix server
   npm install --prefix client
   npm start --prefix server
   npm run dev --prefix client
   ```

Never commit `.env` or `.env.local` files.

## Email verification

Manual registrations are created only after the user verifies a 6-digit code sent through the Brevo REST API. Codes expire in five minutes, can be resent after 60 seconds, and are limited to five attempts. Password reset uses a separate OTP flow. Existing accounts continue to use their existing password or Google login; profile phone numbers are not treated as verified.

The API routes are mounted under `/api/auth`:

- `POST /api/auth/send-email-otp`
- `POST /api/auth/verify-email-otp`
- `POST /api/auth/resend-email-otp`
- `POST /api/auth/forgot-password`
- `POST /api/auth/verify-reset-otp`
- `POST /api/auth/reset-password`

Set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`, and a strong random `OTP_HMAC_SECRET` on the backend. In Brevo, verify the sender address (and configure domain authentication where available). Do not expose these values to the frontend. The OTP challenge and password-reset flows use MongoDB transactions, so use a replica set such as MongoDB Atlas.

## Deploy

The frontend is built and hosted by Vercel. `vercel.json` proxies `/api/*` to `https://letsrento-backend.onrender.com/api/*` and routes other paths to the Vite SPA, including direct page loads.

1. Import the repository root in Vercel; its configuration defines install, build, output, and rewrites. Set `VITE_GOOGLE_CLIENT_ID` if Google login is enabled.
2. Deploy the backend to Render using `render.yaml`. Set `MONGO_URI`, `MESSAGE_ENCRYPTION_KEY`, distinct long random `JWT_SECRET` and `JWT_REFRESH_SECRET` values, `GOOGLE_CLIENT_ID`, the four Brevo values above, and the existing Cloudinary, VAPID, and Cashfree settings as needed.
3. Set `CLIENT_URL` to the exact comma-separated frontend origins, including `https://letsrento.vercel.app` and `http://localhost:5173` for local development.
4. For donations, use Cashfree sandbox credentials and set `CASHFREE_ENV=sandbox`. Set `DONATION_RETURN_ORIGIN=https://letsrento.vercel.app` on the backend, including when testing on a phone. Use the public HTTPS frontend connected to the same backend as checkout. If unset, the first eligible HTTPS origin in `CLIENT_URL` is used. Restart the backend after changing environment variables.
5. Configure the Google OAuth client with the frontend origins and verify MongoDB network access from Render.
6. After deployment, check `https://letsrento-backend.onrender.com/api/health`.

## Chat encryption

Use HTTPS in production. The backend encrypts new chat bodies before saving them to MongoDB. It decrypts messages and inbox previews for signed-in participants on any device. The server holds the key, so this design does not provide end-to-end encryption. Listing and participant IDs, timestamps and receipts remain available for queries. Push alerts contain a generic message.

For a new database, generate a secret once with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` in a private terminal. Store the 64 hex characters as `MESSAGE_ENCRYPTION_KEY` in the backend environment. Every backend using the same database needs the same value. On Render, set it under **Environment** before deploying. Keep a secure backup separate from MongoDB. Never put this key in Git, a Vite variable, or client code. Replacing or losing the key makes previous encrypted messages unreadable.

The API uses HKDF-SHA-256 to derive a key for each message and AES-256-GCM to protect its text and authenticate the listing and participants. Missing or malformed keys disable sending. After deployment, check `/api/health` for `messageEncryptionConfigured: true` and confirm that an existing encrypted chat opens.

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

- Test a new manual signup with a real authorized Brevo email, then test invalid/expired codes, resend cooldown, duplicate registration, and password reset.
- Test existing password and Google sign-in, tenant/owner role selection, logout, and refresh after login.
- Verify provider quota/errors are reported as failures, not successful signup.
- Test property image uploads, messaging, deals, payments, and notifications with separate accounts.

Do not use production OTP bypasses or claim email delivery was tested without sending a real authorized message.
