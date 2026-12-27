# Caseleaf AI — Beginner Setup & Deployment Guide

This guide explains in plain language how to run Caseleaf AI, connect your Supabase database and Gemini AI key, deploy to Vercel, and troubleshoot common issues.

---

## Important Note About Project Runtime

Caseleaf AI is configured as a unified **React + TypeScript + Tailwind + Express** project (`package.json` at the root, `server.ts` serving all `/api/*` routes) so that the live preview works seamlessly right out of the box.

It works in **two modes**:
1. **Local Sandbox Mode (Zero Setup):** Works immediately if Supabase keys are not set yet. Accounts, cases, uploads, and research history are stored locally in `data/caseleaf-store.json` (excluded from Git).
2. **Supabase Live Mode:** Automatically activates once you add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`. Uses Supabase Auth (email registration, confirmation, password reset), private Storage (`caseleaf-private` bucket), and PostgreSQL with `pgvector`.

---

## Step 1: Set Up Supabase (Free Tier)

1. Go to [supabase.com](https://supabase.com) and create a new project.
2. Wait about 2 minutes for the database to start.
3. Open **SQL Editor** in the left sidebar → click **New query**.
4. Copy the entire contents of `SETUP.sql` from this project, paste it in, and click **Run**.
   - This creates all tables, the `pgvector` extension, search indexes, row-level security policies, and the private `caseleaf-private` file bucket.
5. Go to **Authentication → URL Configuration**:
   - Set **Site URL** to your Vercel deployment URL (e.g., `https://your-app.vercel.app`) or `http://localhost:3000` for local testing.
   - Add `<your-url>/**` to **Redirect URLs** so email confirmation and password reset links return cleanly to Caseleaf AI.
6. Go to **Project Settings → API** and copy:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - Publishable / anon public key → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - Secret / service_role key → `SUPABASE_SECRET_KEY` (keep strictly server-side!)

---

## Step 2: Get Your Gemini API Key

1. Visit [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and create a key.
2. Copy it as `GEMINI_API_KEY` (server-side only — never paste it into browser code or Git).

---

## Step 3: Exact Environment Variables (Vercel & Local `.env`)

Add **exactly these four variables** in this order in Vercel (**Project Settings → Environment Variables**) or your local `.env` file:

| # | Variable Name | Visibility |
|---|---------------|------------|
| 1 | `NEXT_PUBLIC_SUPABASE_URL` | Public |
| 2 | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public |
| 3 | `SUPABASE_SECRET_KEY` | Server-only (Secret) |
| 4 | `GEMINI_API_KEY` | Server-only (Secret) |

---

## Step 4: Background Jobs & Quotas

- Document ingestion runs in bounded, persistent batches with automatic retries (`queued` → `processing` → `ready` or `failed`).
- A source only becomes **Ready** (and searchable in chat) after text extraction, cleaning, legal chunking, and indexing finish.
- **Free Tier Tips:**
  - Keep uploaded files under 25 MB each.
  - Gemini Vision OCR only runs on pages flagged as unclear/scanned to conserve API quota.
  - If your Gemini free tier hits a rate limit (HTTP `429`), wait a minute or retry from **Knowledge Base → Reprocess** or **Settings → Test Connection**. You can always use **Local Evidence Search** while Gemini is unavailable.

---

## Step 5: Deploying to Vercel

1. Push your code to GitHub (make sure `.env` and `data/` are NOT committed — `.gitignore` already excludes them).
2. In Vercel, click **Add New → Project** and import your repository.
3. Add the four environment variables listed in Step 3.
4. Click **Deploy**. Note: On Vercel serverless deployments, use **Supabase Live Mode** (do not rely on the local `data/` folder, which is ephemeral on serverless hosts).

---

## Step 6: Testing Checklist (Before Sharing)

- [ ] **Account Isolation:** Register User A and User B; confirm User B cannot see User A's cases, sources, search results, history, citations, or exports.
- [ ] **Sample Case Loaded:** Open **Cases → Load Sample Case** (*Arvind Textiles v. Kaveri Logistics Pvt. Ltd.*) and verify contradictory evidence and unsigned addendum warnings appear.
- [ ] **Upload & Scan Handling:** Upload a PDF with noisy watermarks or a blank signature block; verify watermarks are suppressed from answers and Caseleaf never guesses a missing price or assumes a document is signed.
- [ ] **Citations & PDF Viewer:** Click citation `[1]` in an answer; verify the right-hand Source Viewer opens the exact page and quote (or explains clearly if exact scanned coordinates are unavailable).
- [ ] **Follow-ups & Languages:** Ask a follow-up question in English, Hindi, and Hinglish.
- [ ] **API Failure / Unavailable Mode:** When Gemini is unreachable, confirm Caseleaf shows a clear error banner and offers **Local Evidence Search** separately instead of guessing answers.
- [ ] **Immediate Deletion:** Delete a source and confirm it disappears immediately from selected sources, retrieval, and citations.
- [ ] **Exports:** Export an analysis report to both **PDF** and **DOCX** with full verified references.

---

## Troubleshooting

- **"Gemini is unavailable" / HTTP 400 or 403:** Check `GEMINI_API_KEY` in Settings → Secrets (or Vercel Environment Variables) and re-run **Settings → Test Connection**.
- **"Rate limit exceeded" (HTTP 429):** Free-tier quota reached. Wait 60 seconds or select a lighter model like `gemini-3.5-flash-lite` in **Settings**.
- **Supabase email confirmation links not working:** Check **Supabase → Authentication → URL Configuration** and make sure Site URL matches your live URL.
- **PDF upload shows "OCR Review Needed":** The PDF has scanned pages with little selectable text. If Gemini is connected, click **Reprocess** to run Vision OCR on those pages; otherwise verify or edit the extracted text directly in the right-hand Source Viewer.
- **Website import blocked:** Caseleaf blocks private network addresses (`localhost`, `127.0.0.1`, internal IPs) and non-HTTP(S) links for safety. Only public permitted web pages can be imported.
