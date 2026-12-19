<<<<<<< HEAD
# LetsRento

LetsRento is a React/Vite rental marketplace backed by an Express API and MongoDB.

## Run locally

1. Copy `server/.env.example` to `server/.env` and set your development credentials.
2. Copy `client/.env.example` to `client/.env.local`.
3. Install dependencies and start both development servers:

   ```sh
   npm install --prefix server
   npm install --prefix client
   npm run dev
   ```

Never commit `.env` or `.env.local` files.

## Deploy to Vercel

The Vercel configuration builds the Vite client as static output and routes `/api/*` to an Express serverless function. The browser continues to call the same-origin `/api` URL.

1. Push the project to a Git provider connected to Vercel and import the repository. Use the repository root as the project root; `vercel.json` supplies the install, build, output, and routing settings.
2. Add the required production environment variables in the Vercel project settings. Keep credentials in Vercel's environment settings, never in source files:
   - `MONGO_URI`: production MongoDB connection string. Restrict database network access to the hosting provider where possible.
   - `JWT_SECRET` and `JWT_REFRESH_SECRET`: two different, long random values.
   - `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID`: the Google OAuth web client ID. Add `https://letsrento.vercel.app` to its authorized JavaScript origins.
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`: production WhatsApp OTP credentials and sender.
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: image upload credentials.
   - `CLIENT_URL`: optional; set to the deployed origin if using a custom domain. The Vercel deployment and production domain are also accepted automatically.
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`: optional email settings if password-reset email is enabled.
3. Configure the MongoDB network allowlist and Google OAuth origin before testing production authentication.
4. Deploy to production and check `https://letsrento.vercel.app/api/health`. It returns healthy only after MongoDB connects.

## Production checks

- Confirm `/api/health` returns HTTP 200.
- Verify signup/login, Google sign-in, and WhatsApp OTP using production credentials.
- Create a test property and verify Cloudinary image upload and map previews.
- Test messaging, offers, deal confirmation, accepted-order views, and notification delivery with separate renter and owner accounts.
- Confirm `.env` files are not tracked or uploaded.
=======
# letsrento
A platform Where You Find Your Home or Make a Money Using Your Own Property. 
>>>>>>> 651e34700e34923b2f5e7308e53bcab87042f064
