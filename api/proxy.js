/**
 * Vercel Edge Function - CORS Proxy for Google Apps Script
 * This bypasses CORS issues by proxying requests through your own domain
 */

export const config = {
  runtime: 'edge',
};

// Your Google Apps Script Web App URL
const GAS_URL = 'https://script.google.com/macros/s/AKfycbwlD6XO6a6ZAmFOpHCa2k45u0JyYZ245GhXszqD-eqHX-Z9JbZvGFwBu-kU0p28FXrg7g/exec';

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
    let body = {};
    if (req.method === 'POST') {
      const text = await req.text();
      if (text) {
        try {
          body = JSON.parse(text);
        } catch (e) {
          // If body is not JSON, treat as empty object
          body = {};
        }
      }
    }

    // Forward request to Google Apps Script with timeout
    const gasUrl = `${GAS_URL}?action=${action}`;
    
    // Create abort controller for timeout
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000); // 25 second timeout
    
    try {
      const gasResponse = await fetch(gasUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      
      clearTimeout(timeout);
      
      const responseText = await gasResponse.text();
      
      // Check if response is HTML (error page)
      if (responseText.trim().startsWith('<!DOCTYPE') || responseText.trim().startsWith('<html')) {
        console.error('GAS returned HTML instead of JSON:', responseText.substring(0, 200));
        return new Response(JSON.stringify({
          success: false,
          message: 'Google Apps Script authorization error. Please ensure the script is deployed with "Anyone" access and the latest version is published.'
        }), {
          status: 500,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }
      
      // Validate JSON response
      try {
        JSON.parse(responseText);
      } catch (e) {
        console.error('Invalid JSON from GAS:', responseText);
        return new Response(JSON.stringify({
          success: false,
          message: 'Invalid response from backend. Response: ' + responseText.substring(0, 100)
        }), {
          status: 500,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }
      
      // Return valid JSON response with CORS headers
      return new Response(responseText, {
        status: gasResponse.status,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    } catch (fetchError) {
      clearTimeout(timeout);
      
      // Check if it was a timeout
      if (fetchError.name === 'AbortError') {
        return new Response(JSON.stringify({
          success: false,
          message: 'Request timeout. The backend took too long to respond. Please check your Google Apps Script deployment.'
        }), {
          status: 504,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }
      
      throw fetchError; // Re-throw other errors to be caught by outer catch
    }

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
