# Fixing CORS Issues with Google Apps Script

## The Problem
Google Apps Script doesn't natively support CORS preflight (OPTIONS) requests, which causes browsers to block requests from your frontend.

## Solution: Redeploy with Correct Settings

### Step 1: Open Your Google Apps Script Project
1. Go to https://script.google.com
2. Open your Auralis AI project

### Step 2: Deploy as Web App
1. Click **Deploy** → **New deployment**
2. Click the gear icon ⚙️ next to "Select type"
3. Choose **Web app**
4. Configure settings:
   - **Description**: "Auralis AI API v2 - CORS enabled"
   - **Execute as**: **Me** (your-email@gmail.com)
   - **Who has access**: **Anyone** ⚠️ This is critical!
5. Click **Deploy**
6. **Authorize** the app when prompted
7. Copy the new **Web app URL**

### Step 3: Update Frontend Configuration
Update the `apiUrl` in `/assets/js/main.js`:

```javascript
const CONFIG = {
  apiUrl: 'YOUR_NEW_WEB_APP_URL_HERE', // Paste the URL from step 2
  paystackPublicKey: 'pk_test_1e1a90a12cbd41ded7cf2ed2d87a8676e4b38995',
  premiumPriceGHS: 120,
  premiumPriceUSD: 20
};
```

### Step 4: Test the Deployment
Open browser console and run:
```javascript
fetch('YOUR_WEB_APP_URL?action=test')
  .then(r => r.json())
  .then(d => console.log('API Response:', d))
  .catch(e => console.error('Error:', e));
```

You should see:
```json
{
  "success": true,
  "message": "Auralis AI API is running",
  "timestamp": "2025-11-23T..."
}
```

---

## Alternative Solution: Use a Proxy

If CORS issues persist, you can use a serverless proxy:

### Option A: Vercel Edge Function (Recommended)

Create `/api/proxy.js` in your Vercel project:

```javascript
export default async function handler(req, res) {
  // Enable CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  
  const GAS_URL = 'YOUR_GOOGLE_APPS_SCRIPT_URL';
  
  try {
    const response = await fetch(GAS_URL + '?' + new URLSearchParams(req.query), {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
      body: req.method === 'POST' ? JSON.stringify(req.body) : undefined
    });
    
    const data = await response.json();
    res.status(200).json(data);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}
```

Then update `main.js`:
```javascript
const CONFIG = {
  apiUrl: '/api/proxy', // Use relative URL to your own domain
  // ...
};
```

### Option B: Use CORS Anywhere (Quick Fix for Testing)

⚠️ **Only for testing, NOT production:**

```javascript
const CONFIG = {
  apiUrl: 'https://cors-anywhere.herokuapp.com/' + 'YOUR_GAS_URL',
  // ...
};
```

---

## Verification Checklist

- [ ] Google Apps Script deployed with "Anyone" access
- [ ] Used **latest** deployment (not test deployment)
- [ ] Copied correct Web App URL (should end with `/exec`)
- [ ] Updated `apiUrl` in main.js
- [ ] Redeployed frontend to Vercel
- [ ] Tested API with browser console fetch
- [ ] Tested signup form

---

## Current Deployment URL

Your current GAS URL:
```
https://script.google.com/macros/s/AKfycbxjL1TAlsCMiRQHJD17A8rIZxTiiuACUaGP6N3ehs6DT5d8xa4i-1XJ1W3Ta9YvHfhNXQ/exec
```

**Action Required**: 
1. Redeploy this script with the CORS fixes
2. Make sure "Who has access" is set to **Anyone**
3. Update to latest version with the OPTIONS handling code

---

## Common Issues

### "No 'Access-Control-Allow-Origin' header"
- **Cause**: Old deployment without CORS headers
- **Fix**: Create NEW deployment (not update existing)

### "Response to preflight request doesn't pass"
- **Cause**: GAS doesn't handle OPTIONS
- **Fix**: Deploy with "Anyone" access, or use proxy

### "Authorization required"
- **Cause**: Deployed with "Only myself" access
- **Fix**: Change to "Anyone" in deployment settings

---

Last Updated: 23 November 2025
