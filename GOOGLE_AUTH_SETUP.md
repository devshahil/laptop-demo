# Google Authentication Setup Guide

This guide provides step-by-step instructions on how to obtain your official Google Client ID and Client Secret to enable real Google SSO on the ReBoot platform.

## 1. Create a Project in Google Cloud
1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Sign in with your Google account.
3. In the top-left dropdown (next to the Google Cloud logo), click **New Project**.
4. Name your project (e.g., "ReBoot E-Commerce") and click **Create**.

## 2. Configure the OAuth Consent Screen
1. In the left-hand menu, navigate to **APIs & Services > OAuth consent screen**.
2. Select **External** (since anyone with a Google account can log in) and click **Create**.
3. Fill in the required fields:
   - **App name:** ReBoot
   - **User support email:** Your email
   - **Developer contact info:** Your email
4. Click **Save and Continue** through the "Scopes" and "Test users" screens (you can leave them as default for now).
5. On the Summary page, click **Back to Dashboard**.
6. *(Important)* Under the consent screen dashboard, click **PUBLISH APP** to push it to production so any user can log in without being added to a test list.

## 3. Generate Your Credentials
1. In the left-hand menu, click **Credentials**.
2. Click the **+ CREATE CREDENTIALS** button at the top, and select **OAuth client ID**.
3. For the **Application type**, choose **Web application**.
4. Name it something like "ReBoot Web Client".
5. Under **Authorized JavaScript origins**, click **+ ADD URI** and add:
   - `http://localhost:3000` *(for your local development)*
   - `https://your-domain.com` *(for your production Dokploy VPS)*
6. Under **Authorized redirect URIs**, click **+ ADD URI** and add:
   - `http://localhost:3000`
   - `https://your-domain.com`
7. Click **Create**.

## 4. Save Your Keys
A popup will appear with your Client ID and Client Secret. 
- Paste the **Client ID** into your `.env` file under `VITE_GOOGLE_CLIENT_ID`.
- Paste the **Client Secret** into your `.env` file under `GOOGLE_CLIENT_SECRET`.

```env
# Example .env Configuration
DATABASE_URL="file:./dev.db"

# Google Authentication
VITE_GOOGLE_CLIENT_ID="your_google_client_id_here.apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="your_google_client_secret_here"
```

Once you have these keys in place, the application is ready to transition from the mocked simulation to fully verifying authentic Google credentials!
