# FitVerse AI - Standalone Gemini API Proxy

This is a standalone Express server that proxies requests from your static Firebase Hosting frontend to the **Gemini API** (`@google/genai`).

It allows you to keep your application hosted on the **Firebase Hosting Spark (Free) plan** while running the backend proxy for free on platforms like **Render.com** or **Fly.io**.

---

## 🚀 Features

- **Gemini 3.5 Flash Integration**: Uses `@google/genai` with `GEMINI_API_KEY`.
- **CORS Configured**: Ready for cross-origin requests from your Firebase Hosting app.
- **SSE Chat Streaming**: Real-time streaming responses for the AI Assistant.
- **Graceful Fallbacks**: If `GEMINI_API_KEY` is omitted or a call times out (9.5s limit), it automatically returns structured simulation data so the app never hangs.
- **Zero Local DB Dependencies**: Pure stateless API proxy.

---

## 🛠️ Deploying to Render.com (Free Tier)

1. **Create a Web Service on Render**:
   - Connect your GitHub repository.
   - Set **Root Directory** to `gemini-proxy`.
   - Set **Environment** to `Node`.
   - Set **Build Command** to `npm install`.
   - Set **Start Command** to `npm start`.

2. **Set Environment Variables in Render**:
   - `GEMINI_API_KEY`: Your Gemini API Key from Google AI Studio.
   - `ALLOWED_ORIGIN`: Your Firebase Hosting domain (e.g. `https://your-app.web.app`) or `*`.

3. **Get your Proxy URL**:
   - Render will give you a public service URL (e.g., `https://fitverse-proxy.onrender.com`).

---

## 🚀 Connecting to Your Frontend

When building or deploying your React frontend on **Firebase Hosting**:

Set your build environment variable or `.env` file in the main app directory:

```env
VITE_API_BASE_URL=https://fitverse-proxy.onrender.com
```

Then run `npm run build` and `firebase deploy`.
Your static Firebase app will automatically route all `/api/*` calls directly to your free Render proxy!
