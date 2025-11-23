/**
 * Vercel Edge Function - CORS Proxy for Google Apps Script
 * This bypasses CORS issues by proxying requests through your own domain
 */

export const config = {
  runtime: 'edge',
};

// Your Google Apps Script Web App URL
const GAS_URL = 'https://script.google.com/macros/s/AKfycbyM6ZcWzMGg8Af63gd6-3FrolHanq_mrannO94wqQ4VWYaZ1tSY12Cuwmly7t2WZMj_hg/exec';

export default async function handler(req) {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  try {
    // Get action from URL query
    const url = new URL(req.url);
    const action = url.searchParams.get('action');
    
    if (!action) {
      return new Response(JSON.stringify({
        success: false,
        message: 'Action parameter is required'
      }), {
        status: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    // Parse request body for POST requests
    let body = null;
    if (req.method === 'POST') {
      const text = await req.text();
      try {
        body = JSON.parse(text);
      } catch (e) {
        return new Response(JSON.stringify({
          success: false,
          message: 'Invalid JSON in request body'
        }), {
          status: 400,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }
    }

    // Forward request to Google Apps Script
    const gasUrl = `${GAS_URL}?action=${action}`;
    const gasResponse = await fetch(gasUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : null,
    });

    const data = await gasResponse.text();
    
    // Return response with CORS headers
    return new Response(data, {
      status: gasResponse.status,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });

  } catch (error) {
    console.error('Proxy error:', error);
    
    return new Response(JSON.stringify({
      success: false,
      message: 'Proxy error: ' + error.message
    }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }
}
