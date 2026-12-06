/**
 * Auralis AI - Main JavaScript
 * Core functionality and utilities
 */

// Configuration
if (typeof CONFIG === 'undefined') {
  var CONFIG = {
    apiUrl: '/api/v2',
    // Must match PLANS in src/billing/plans.ts (owner decision 2026-12-06)
    premiumPriceGHS: 299,
    premiumAnnualGHS: 2870.4 // 299 * 12 * 0.8
  };
}

// ============================================
// NAVBAR MOBILE TOGGLE
// ============================================

document.addEventListener('DOMContentLoaded', () => {
  const navbarToggle = document.getElementById('navbarToggle');
  const navbarMenu = document.getElementById('navbarMenu');
  
  if (navbarToggle && navbarMenu) {
    navbarToggle.addEventListener('click', () => {
      navbarMenu.classList.toggle('active');
    });
    
    // Close menu when clicking outside
    document.addEventListener('click', (e) => {
      if (!navbarToggle.contains(e.target) && !navbarMenu.contains(e.target)) {
        navbarMenu.classList.remove('active');
      }
    });
    
    // Close menu when clicking on a link
    const navbarLinks = navbarMenu.querySelectorAll('a');
    navbarLinks.forEach(link => {
      link.addEventListener('click', () => {
        navbarMenu.classList.remove('active');
      });
    });
  }
});

// ============================================
// SMOOTH SCROLLING
// ============================================

document.querySelectorAll('a[href^="#"]').forEach(anchor => {
  anchor.addEventListener('click', function (e) {
    const href = this.getAttribute('href');
    if (href === '#') return;
    
    e.preventDefault();
    const target = document.querySelector(href);
    if (target) {
      target.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    }
  });
});

// ============================================
// TOAST NOTIFICATIONS
// ============================================

class Toast {
  constructor() {
    this.container = this.createContainer();
  }
  
  createContainer() {
    let container = document.querySelector('.toast-container');
    if (!container) {
      container = document.createElement('div');
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    return container;
  }
  
  show(message, type = 'info', duration = 5000) {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icons = {
      success: '✓',
      error: '✕',
      warning: '⚠',
      info: 'i'
    };
    
    toast.innerHTML = `
      <div class="toast-icon">${icons[type] || icons.info}</div>
      <div class="toast-content">
        <div class="toast-message">${message}</div>
      </div>
      <button class="toast-close" aria-label="Close">×</button>
    `;
    
    this.container.appendChild(toast);
    
    // Close button
    const closeBtn = toast.querySelector('.toast-close');
    closeBtn.addEventListener('click', () => this.remove(toast));
    
    // Auto remove
    if (duration > 0) {
      setTimeout(() => this.remove(toast), duration);
    }
    
    return toast;
  }
  
  remove(toast) {
    toast.style.animation = 'fade-out 0.3s ease-out';
    setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 300);
  }
  
  success(message, duration) {
    return this.show(message, 'success', duration);
  }
  
  error(message, duration) {
    return this.show(message, 'error', duration);
  }
  
  warning(message, duration) {
    return this.show(message, 'warning', duration);
  }
  
  info(message, duration) {
    return this.show(message, 'info', duration);
  }
}

// Global toast instance
window.toast = new Toast();

// ============================================
// MODAL UTILITIES
// ============================================

class Modal {
  constructor(options = {}) {
    this.title = options.title || '';
    this.content = options.content || '';
    this.onConfirm = options.onConfirm || (() => {});
    this.onCancel = options.onCancel || (() => {});
    this.confirmText = options.confirmText || 'Confirm';
    this.cancelText = options.cancelText || 'Cancel';
    this.closeOnConfirm = options.closeOnConfirm !== false; // Default true, but can be disabled
    
    this.create();
  }
  
  create() {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';
    this.backdrop.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3 class="modal-title">${this.title}</h3>
          <button class="modal-close" aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          ${this.content}
        </div>
        <div class="modal-footer">
          <button class="btn btn-ghost" data-action="cancel">${this.cancelText}</button>
          <button class="btn btn-primary" data-action="confirm">${this.confirmText}</button>
        </div>
      </div>
    `;
    
    document.body.appendChild(this.backdrop);
    
    // Event listeners
    this.backdrop.querySelector('.modal-close').addEventListener('click', () => this.close());
    this.backdrop.querySelector('[data-action="cancel"]').addEventListener('click', () => {
      this.onCancel();
      this.close();
    });
    this.backdrop.querySelector('[data-action="confirm"]').addEventListener('click', () => {
      this.onConfirm(this); // Pass modal instance to callback
      if (this.closeOnConfirm) {
        this.close();
      }
    });
    
    // Click outside to close
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) {
        this.close();
      }
    });
    
    // ESC key to close
    this.escHandler = (e) => {
      if (e.key === 'Escape') {
        this.close();
      }
    };
    document.addEventListener('keydown', this.escHandler);
  }
  
  close() {
    document.removeEventListener('keydown', this.escHandler);
    this.backdrop.style.animation = 'fade-out 0.2s ease-out';
    setTimeout(() => {
      if (this.backdrop.parentNode) {
        this.backdrop.parentNode.removeChild(this.backdrop);
      }
    }, 200);
  }
}

// ============================================
// API UTILITIES
// ============================================

const API = {
  /**
   * Calls the Auralis API (v2). The login lives in an HttpOnly cookie the browser sends itself;
   * page scripts never see it. Answers keep the shape pages expect: { success, message, ... }.
   */
  async call(path, { method = 'GET', body } = {}) {
    let response;
    try {
      response = await fetch(`${CONFIG.apiUrl}${path}`, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (error) {
      console.error('API Error:', error);
      throw error;
    }
    const data = await response.json().catch(() => ({}));

    // Not logged in (or the session expired): clear it and send the user to log in.
    if (response.status === 401 && data.error === 'auth_required') {
      Auth.clear();
      if (!/login\.html$/.test(window.location.pathname)) {
        window.location.href = 'login.html';
      }
      return { ...data, success: false, code: 'AUTH_REQUIRED', message: API.messageFor(data) };
    }
    return { ...data, success: response.ok && data.ok !== false, message: data.message || (response.ok ? '' : API.messageFor(data)) };
  },

  messageFor(data) {
    const messages = {
      rate_limited: `Too many attempts. Please wait ${data.retryAfter ? Math.ceil(data.retryAfter / 60) + ' minute(s)' : 'a little'} and try again.`,
      invalid_email: 'Please enter a valid email address.',
      invalid_input: 'Please check the details you entered.',
      invalid_code: data.attemptsLeft !== undefined ? `That code is not right. ${data.attemptsLeft} attempt(s) left.` : 'That code is not right, or it has expired. Request a new one.',
      code_expired: 'That code has expired. Request a new one.',
      code_locked: 'Too many wrong attempts. Request a new code.',
      email_failed: 'We could not send the email. Please try again in a minute.',
      invalid_phone: 'Please enter a valid mobile number, e.g. 024 123 4567.',
      already_subscribed: 'You already have an active Premium subscription.',
      billing_unavailable: 'Payments are temporarily unavailable. Please try again later.',
      payment_provider_error: 'The payment provider is not responding. Please try again shortly.',
      no_active_subscription: 'You have no active subscription to cancel.',
      cancel_unavailable: 'Please contact support to cancel your subscription.',
      internal_error: 'Something went wrong on our side. Please try again.' + (data.requestId ? ` (ref ${data.requestId})` : '')
    };
    return messages[data.error] || 'Something went wrong. Please try again.';
  },

  requestOTP(email) {
    return this.call('/auth/request-code', { method: 'POST', body: { email } });
  },

  /** Logs in; on success the answer carries the full account from /me. */
  async verifyOTP(email, code) {
    const r = await this.call('/auth/verify-code', { method: 'POST', body: { email, code } });
    if (!r.success) return r;
    const me = await this.getUserData();
    return me.success ? { ...me, success: true } : me;
  },

  /** Creates a Free account and emails a login code (Premium is bought after logging in). */
  signup(email, name, phone) {
    return this.call('/auth/signup', { method: 'POST', body: { email, name, ...(phone ? { phone } : {}) } });
  },

  // The server decides which signals the user's plan allows.
  async getSignals(limit = 20) {
    const r = await this.call(`/signals?limit=${encodeURIComponent(limit)}`);
    const results = { tp_hit: 'TP hit', sl_hit: 'SL hit', expired: 'Expired', cancelled: 'Cancelled' };
    if (r.success && Array.isArray(r.signals)) {
      r.signals = r.signals.map(s => ({ ...s, profitLoss: s.pips, result: results[s.result] || s.result }));
    }
    return r;
  },

  getUserData() {
    return this.call('/me');
  },

  updatePreferences(prefs) {
    return this.call('/me/preferences', { method: 'PATCH', body: prefs });
  },

  /** Starts a Paystack checkout; on success the caller sends the browser to authorizationUrl. */
  /** method: 'card' (renews automatically) or 'mobile_money' (one payment, no renewal) */
  checkout(billing, method = 'card') {
    return this.call('/billing/checkout', { method: 'POST', body: { billing, method } });
  },

  cancelSubscription() {
    return this.call('/billing/cancel', { method: 'POST' });
  },

  deleteAccount() {
    return this.call('/me/delete', { method: 'POST' });
  },

  logout() {
    return this.call('/auth/logout', { method: 'POST' });
  },

  enterpriseInquiry(form) {
    return this.call('/enterprise/inquiry', { method: 'POST', body: form });
  }
};

/** GHS amount for display: 299 -> "299", 2870.4 -> "2,870.40". */
function formatGHS(amount) {
  const whole = Number.isInteger(amount);
  return Number(amount).toLocaleString('en-GH', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
}

/**
 * Payment choice shown before checkout. Paystack can only re-charge cards, so card renews
 * automatically and mobile money is one payment for the period.
 */
function paymentMethodChoice(name, billing) {
  const period = billing === 'annual' ? '365 days' : '30 days';
  const row = (value, title, hint, checked) => `
    <label style="display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3) var(--space-4); border: 1px solid var(--border-subtle); border-radius: 12px; margin-bottom: var(--space-2); cursor: pointer;">
      <input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''} style="margin-top: 4px;">
      <span><strong style="color: var(--text-primary);">${title}</strong><br>
      <span style="font-size: var(--text-sm); color: var(--text-secondary);">${hint}</span></span>
    </label>`;
  return `
    <div style="margin-top: var(--space-4);">
      <div class="form-label" style="margin-bottom: var(--space-2);">Pay with</div>
      ${row('mobile_money', 'Mobile money', `One payment for ${period}. Doesn't renew; pay again to extend.`, true)}
      ${row('card', 'Card', 'Renews automatically. Cancel anytime in your dashboard.', false)}
    </div>`;
}

/**
 * Sends a logged-in user to Paystack for Premium ('monthly' | 'annual'). Paystack returns them to
 * the dashboard, which waits for the payment to be confirmed by Paystack's webhook.
 */
async function startCheckout(billing, method = 'card') {
  const r = await API.checkout(billing === 'annual' ? 'annual' : 'monthly', method === 'mobile_money' ? 'mobile_money' : 'card');
  if (r.success && r.authorizationUrl) {
    window.location.href = r.authorizationUrl;
    return true;
  }
  if (r.code !== 'AUTH_REQUIRED') toast.error(r.message);
  if (r.error === 'already_subscribed') setTimeout(() => (window.location.href = 'dashboard.html'), 1500);
  return false;
}

// ============================================
// LOCAL STORAGE UTILITIES
// ============================================

const Storage = {
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.error('Storage error:', error);
    }
  },
  
  get(key) {
    try {
      const item = localStorage.getItem(key);
      return item ? JSON.parse(item) : null;
    } catch (error) {
      console.error('Storage error:', error);
      return null;
    }
  },
  
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      console.error('Storage error:', error);
    }
  },
  
  clear() {
    try {
      localStorage.clear();
    } catch (error) {
      console.error('Storage error:', error);
    }
  }
};

// ============================================
// AUTHENTICATION UTILITIES
// ============================================

const Auth = {
  /** Last known account, for showing the page quickly; the server is always the authority. */
  getCurrentUser() {
    return Storage.get('user');
  },

  /** Maps GET /me ({ user, plan, subscription }) to the shape pages use. */
  fromServer(me) {
    const u = me.user || {};
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      phone: u.phone || '',
      signalEmails: u.signalEmails !== false,
      signalSms: u.signalSms !== false,
      createdAt: u.createdAt || null,
      plan: me.plan || 'free',
      subscription: me.subscription || null
    };
  },

  setCurrentUser(user) {
    Storage.set('user', user);
  },

  /** A hint only: the HttpOnly cookie can't be read here, so the server confirms on each call. */
  isAuthenticated() {
    return !!this.getCurrentUser();
  },

  clear() {
    Storage.remove('user');
    Storage.remove('sessionToken'); // left over from the old site
  },

  async logout() {
    try {
      await API.logout();
    } catch (e) {
      // Best effort: the local copy is cleared regardless.
    }
    this.clear();
    window.location.href = 'index.html';
  },

  requireAuth() {
    if (!this.isAuthenticated()) {
      this.clear();
      window.location.href = 'login.html';
      return false;
    }
    return true;
  }
};

/** Escape untrusted text (user input, AI output) before inserting it with innerHTML. */
function escapeHTML(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ============================================
// DATE/TIME UTILITIES
// ============================================

const DateUtils = {
  formatRelativeTime(timestamp) {
    const now = new Date();
    const date = new Date(timestamp);
    const seconds = Math.floor((now - date) / 1000);
    
    if (seconds < 60) return `${seconds} seconds ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} hours ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;
    
    return date.toLocaleDateString();
  },
  
  formatDateTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
};

// ============================================
// FORM VALIDATION
// ============================================

const Validation = {
  email(email) {
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return re.test(email);
  },
  
  phone(phone) {
    // Ghana mobile numbers (02x / 05x); landlines (03x) can't receive SMS. Same rule as the server.
    const re = /^(\+233|0)[25]\d{8}$/;
    return re.test(String(phone).replace(/[\s()-]/g, ''));
  },
  
  required(value) {
    return value !== null && value !== undefined && value.toString().trim() !== '';
  }
};

// ============================================
// LOADING STATE
// ============================================

function showLoading(element) {
  if (!element) return;
  
  const originalContent = element.innerHTML;
  element.dataset.originalContent = originalContent;
  element.disabled = true;
  element.innerHTML = `
    <span class="spinner" style="width: 20px; height: 20px; border-width: 2px; margin: 0;"></span>
    <span>Loading...</span>
  `;
}

function hideLoading(element) {
  if (!element) return;
  
  element.disabled = false;
  if (element.dataset.originalContent) {
    element.innerHTML = element.dataset.originalContent;
  }
}

// ============================================
// SIGNAL CARD RENDERER
// ============================================

function renderTipCard(tip) {
  // Tips are stored as "Title: insight text"
  const text = String(tip.insight || '');
  const sep = text.indexOf(': ');
  const title = sep > 0 ? text.slice(0, sep) : 'Trading Tip';
  const body = sep > 0 ? text.slice(sep + 2) : text;

  return `
    <div class="signal-card">
      <div class="signal-card-header">
        <div class="signal-pair">
          <span class="signal-pair-text">${escapeHTML(title)}</span>
        </div>
        <div class="signal-meta">
          <span class="badge">TRADING TIP</span>
        </div>
      </div>
      <div class="signal-insight">
        <div class="signal-insight-title">📚 Education</div>
        <div class="signal-insight-text">${escapeHTML(body)}</div>
      </div>
      <div class="signal-footer">
        <span class="signal-timestamp">${escapeHTML(DateUtils.formatRelativeTime(tip.timestamp))}</span>
      </div>
    </div>
  `;
}

function renderSignalCard(signal) {
  if (signal.type === 'tip' || signal.direction === 'TIP') {
    return renderTipCard(signal);
  }

  const direction = String(signal.direction || '').toUpperCase();
  const directionClass = direction === 'SELL' ? 'sell' : 'buy';
  // Backend field is profitLoss; demo data used profit.
  const rawPips = signal.profitLoss ?? signal.profit;
  const pips = Number(rawPips);
  const hasPips = rawPips !== '' && rawPips != null && !isNaN(pips);
  const confidence = Math.max(0, Math.min(100, Number(signal.confidence) || 0));

  let statusBadge;
  if (signal.status === 'live') {
    statusBadge = '<span class="badge badge-live">LIVE</span>';
  } else if (signal.status === 'closed' && hasPips) {
    statusBadge = pips > 0
      ? `<span class="badge badge-profit">CLOSED +${pips} PIPS</span>`
      : `<span class="badge badge-alert">CLOSED ${pips} PIPS</span>`;
  } else {
    statusBadge = `<span class="badge">${escapeHTML(String(signal.status || 'pending').toUpperCase())}</span>`;
  }

  return `
    <div class="signal-card ${signal.status === 'live' ? 'signal-new' : ''}">
      <div class="signal-card-header">
        <div class="signal-pair">
          <span class="signal-pair-text">${escapeHTML(signal.pair)}</span>
          <span class="signal-direction ${directionClass}">${escapeHTML(direction)}</span>
        </div>
        <div class="signal-meta">
          ${statusBadge}
        </div>
      </div>
      
      <div class="signal-body">
        <div class="signal-detail">
          <span class="signal-detail-label">Entry</span>
          <span class="signal-detail-value">${escapeHTML(signal.entry)}</span>
        </div>
        <div class="signal-detail">
          <span class="signal-detail-label">Stop Loss</span>
          <span class="signal-detail-value">${escapeHTML(signal.stopLoss)}</span>
        </div>
        <div class="signal-detail">
          <span class="signal-detail-label">Take Profit</span>
          <span class="signal-detail-value">${escapeHTML(signal.takeProfit)}</span>
        </div>
        <div class="signal-detail">
          <span class="signal-detail-label">R:R Ratio</span>
          <span class="signal-detail-value">${escapeHTML(signal.riskReward)}</span>
        </div>
      </div>
      
      <div class="signal-confidence">
        <div class="signal-confidence-text">
          <span>Confidence Score</span>
          <span class="signal-confidence-value">${confidence}%</span>
        </div>
        <div class="signal-confidence-bar">
          <div class="signal-confidence-fill" style="width: ${confidence}%;"></div>
        </div>
      </div>
      
      <div class="signal-insight">
        <div class="signal-insight-title">🤖 AI Market Insight</div>
        <div class="signal-insight-text">${escapeHTML(signal.insight)}</div>
      </div>
      
      <div class="signal-footer">
        <span class="signal-timestamp">${DateUtils.formatRelativeTime(signal.timestamp)}</span>
        <div class="signal-actions">
          <button class="btn btn-ghost btn-sm" data-signal-id="${escapeHTML(signal.id)}" onclick="viewSignalDetails(this.dataset.signalId)">Details</button>
        </div>
      </div>
    </div>
  `;
}

// ============================================
// GLOBAL FUNCTIONS
// ============================================

window.showLoading = showLoading;
window.hideLoading = hideLoading;
window.renderSignalCard = renderSignalCard;
window.escapeHTML = escapeHTML;

// Add fade-out animation
const style = document.createElement('style');
style.textContent = `
  @keyframes fade-out {
    from {
      opacity: 1;
      transform: translateY(0);
    }
    to {
      opacity: 0;
      transform: translateY(-10px);
    }
  }
`;
document.head.appendChild(style);

// ============================================
// TOAST NOTIFICATIONS
// ============================================

function showToast(message, type = 'info') {
  // Remove existing toast if any
  const existingToast = document.querySelector('.toast-notification');
  if (existingToast) {
    existingToast.remove();
  }

  // Create toast element
  const toast = document.createElement('div');
  toast.className = `toast-notification toast-${type}`;
  toast.innerHTML = `
    <div class="toast-content">
      <span class="toast-icon">${type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ'}</span>
      <span class="toast-message">${message}</span>
    </div>
  `;

  // Add styles
  const style = document.createElement('style');
  style.textContent = `
    .toast-notification {
      position: fixed;
      top: 24px;
      right: 24px;
      min-width: 300px;
      max-width: 500px;
      padding: 16px 20px;
      background: var(--bg-elevated);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
      z-index: 10000;
      animation: slideIn 0.3s ease-out;
    }
    
    @keyframes slideIn {
      from {
        transform: translateX(400px);
        opacity: 0;
      }
      to {
        transform: translateX(0);
        opacity: 1;
      }
    }
    
    .toast-content {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    
    .toast-icon {
      font-size: 20px;
      font-weight: bold;
    }
    
    .toast-message {
      flex: 1;
      font-size: 14px;
      color: var(--text-primary);
    }
    
    .toast-success {
      border-left: 4px solid var(--success);
    }
    
    .toast-success .toast-icon {
      color: var(--success);
    }
    
    .toast-error {
      border-left: 4px solid var(--error);
    }
    
    .toast-error .toast-icon {
      color: var(--error);
    }
    
    .toast-info {
      border-left: 4px solid var(--primary);
    }
    
    .toast-info .toast-icon {
      color: var(--primary);
    }
  `;
  
  if (!document.querySelector('style[data-toast-styles]')) {
    style.setAttribute('data-toast-styles', 'true');
    document.head.appendChild(style);
  }

  // Add to page
  document.body.appendChild(toast);

  // Auto remove after 5 seconds
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s ease-out reverse';
    setTimeout(() => toast.remove(), 300);
  }, 5000);
}

// ============================================
// CONSOLE BRANDING
// ============================================

console.log('%c🚀 Auralis AI', 'font-size: 24px; font-weight: bold; color: #FFB800;');
console.log('%cAI-Powered Forex Signals', 'font-size: 14px; color: #00D9FF;');
console.log('%cBuilt with 💛 in Ghana', 'font-size: 12px; color: #778DA9;');

