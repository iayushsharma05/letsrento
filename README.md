# LetsRento

LetsRento is a React/Vite rental marketplace backed by an Express API and MongoDB.

## Run locally

1. Copy `server/.env.example` to `server/.env` and configure MongoDB, JWT secrets, and a verified Brevo sender. For donations, add your Cashfree sandbox App ID and Secret Key, keep `CASHFREE_ENV=sandbox`, and set `CLIENT_URL` to the frontend origin.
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
2. Deploy the backend to Render using `render.yaml`. Set `MONGO_URI`, distinct long random `JWT_SECRET` and `JWT_REFRESH_SECRET` values, `GOOGLE_CLIENT_ID`, the four Brevo values above, and the existing Cloudinary, VAPID, and Cashfree settings as needed.
3. Set `CLIENT_URL` to the exact comma-separated frontend origins, including `https://letsrento.vercel.app` and `http://localhost:5173` for local development.
4. For donations, use Cashfree sandbox credentials and set `CASHFREE_ENV=sandbox`; restart the backend after changing environment variables.
5. Configure the Google OAuth client with the frontend origins and verify MongoDB network access from Render.
6. After deployment, check `https://letsrento-backend.onrender.com/api/health`.

## Production checks

- Test a new manual signup with a real authorized Brevo email, then test invalid/expired codes, resend cooldown, duplicate registration, and password reset.
- Test existing password and Google sign-in, tenant/owner role selection, logout, and refresh after login.
- Verify provider quota/errors are reported as failures, not successful signup.
- Test property image uploads, messaging, deals, payments, and notifications with separate accounts.

Do not use production OTP bypasses or claim email delivery was tested without sending a real authorized message.
