# Hopepitome Lead Research — Google Sheets Integration Setup Guide

## 1. Overview
This guide explains how to configure, secure, and deploy the automatic **Hopepitome Market Intelligence → SaleSphere CRM** Google Sheets synchronization.

- **Spreadsheet ID**: `1ZFIdhTkrjjzBjabnxoeG1eSUA_4RDMSrFIbIcKGYyRk`
- **Worksheet Tab**: `Leads`
- **Source Range**: `A:AD` (30 columns, mapped by header name)
- **Sync Modes**:
  1. **Scheduled Polling** (default every 15 minutes, driven by Cloud Scheduler `jobsMinute` → `hopepitome.poll`)
  2. **Pipeline Webhook Callback** (`POST /api/v1/hooks/hopepitome-sync`, authenticated with `LEAD_SYNC_SECRET`)
  3. **Manual Trigger** via **Settings → Integrations → Hopepitome Lead Research** (`Sync Now` / `Initial Import`)

---

## 2. Google Cloud & Spreadsheet Sharing Permissions

1. **Create or select a Google Service Account** in Google Cloud Console:
   - Enable the **Google Sheets API** (`sheets.googleapis.com`) and **Google Drive API** (`drive.googleapis.com`).
   - Create a Service Account key (JSON format).
   - Never commit the JSON key to Git.
2. **Share the Google Spreadsheet** (`Leads` workbook):
   - Open `https://docs.google.com/spreadsheets/d/1ZFIdhTkrjjzBjabnxoeG1eSUA_4RDMSrFIbIcKGYyRk/edit`.
   - Click **Share** and add the Service Account email (`...@...iam.gserviceaccount.com`) with **Viewer** (read-only) access.
3. **Alternatively (OAuth2)**:
   - Connect a Google account that has read access to the spreadsheet via **Settings → Google & Sheets**.

---

## 3. Environment Variables & Deployment Secrets

Configure these in your `.env` (local) or Google Secret Manager / Firebase Functions config (production):

```env
GOOGLE_SHEETS_SPREADSHEET_ID=1ZFIdhTkrjjzBjabnxoeG1eSUA_4RDMSrFIbIcKGYyRk
GOOGLE_SHEETS_WORKSHEET_NAME=Leads
GOOGLE_SHEETS_RANGE=A:AD
GOOGLE_SHEETS_SYNC_ENABLED=true
GOOGLE_SHEETS_SYNC_INTERVAL_MINUTES=15

# JSON string or base64-encoded JSON of the Service Account key
GOOGLE_SERVICE_ACCOUNT_CREDENTIALS=

# Strong random secret (>= 32 chars) for POST /api/v1/hooks/hopepitome-sync
LEAD_SYNC_SECRET=
```

---

## 4. Triggering Sync from External Lead-Generation Pipelines

When the Hopepitome Market Intelligence pipeline finishes updating the `Leads` tab, call:

```bash
curl -X POST https://<your-crm-domain>/api/v1/hooks/hopepitome-sync \
  -H "Authorization: Bearer $LEAD_SYNC_SECRET" \
  -H "Content-Type: application/json"
```

Or using HMAC-SHA256 replay-protected headers:
- `X-Sync-Timestamp`: Unix epoch milliseconds (`ts`)
- `X-Sync-Signature`: `HMAC-SHA256(LEAD_SYNC_SECRET, "hopepitome." + ts)` in hex (valid for 5 minutes).

---

## 5. Data Ownership & Duplicate Protection

- **Spreadsheet-owned**: Company details, contacts, website/social URLs, qualification scores, research evidence, social audit notes, recommended next action, and last verified date.
- **CRM-owned (never overwritten by sync)**: Sales pipeline stage, assigned sales executive, sales notes, calls/meetings/WhatsApp/email history, follow-up dates, quotations, deal value, and conversion status.
- **Duplicate matching priority**:
  1. Exact `External Lead ID` (`Lead ID`)
  2. Normalized `Company` + `Country` + `Website Domain`
  3. Normalized `Email`
  4. Normalized `Phone`
  - Potential duplicates with different Lead IDs are flagged for manual review rather than auto-merged or duplicated.
