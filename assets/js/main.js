/**
 * Auralis AI - Main JavaScript
 * Core functionality and utilities
 */

// Configuration
if (typeof CONFIG === 'undefined') {
  var CONFIG = {
    apiUrl: '/api/proxy', // Use Vercel proxy to bypass CORS
    paystackPublicKey: 'pk_test_1e1a90a12cbd41ded7cf2ed2d87a8676e4b38995',
    premiumPriceGHS: 120,
    premiumPriceUSD: 20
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
  async call(endpoint, data = {}, method = 'POST') {
    try {
      const response = await fetch(`${CONFIG.apiUrl}?action=${endpoint}`, {
        method: method,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data)
      });
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      return await response.json();
    } catch (error) {
      console.error('API Error:', error);
      throw error;
    }
  },
  
  async subscribe(email, phone, plan, name = '') {
    return await this.call('subscribe', { email, phone, plan, name });
  },
  
  async getSignals(userId, limit = 10, plan = 'free') {
    return await this.call('getSignals', { userId, limit, plan });
  },
  
  async verifyPayment(reference) {
    return await this.call('verifyPayment', { reference });
  },
  
  async getUserData(userId) {
    return await this.call('getUserData', { userId });
  },
  
  async upgradeToPremium(userId, paymentReference) {
    return await this.call('upgradeToPremium', { userId, paymentReference });
  }
};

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
  getCurrentUser() {
    return Storage.get('user');
  },
  
  setCurrentUser(user) {
    Storage.set('user', user);
  },
  
  isAuthenticated() {
    return !!this.getCurrentUser();
  },
  
  logout() {
    Storage.remove('user');
    window.location.href = 'index.html';
  },
  
  requireAuth() {
    if (!this.isAuthenticated()) {
      window.location.href = 'pricing.html';
      return false;
    }
    return true;
  }
};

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
    // Ghana phone number format
    const re = /^(\+233|0)[2-9]\d{8}$/;
    return re.test(phone.replace(/\s/g, ''));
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

function renderSignalCard(signal) {
  const directionClass = signal.direction.toLowerCase();
  const statusBadge = signal.status === 'live' 
    ? '<span class="badge badge-live">LIVE</span>'
    : signal.status === 'closed' && signal.profit > 0
    ? `<span class="badge badge-profit">CLOSED +${signal.profit} PIPS</span>`
    : `<span class="badge badge-alert">CLOSED ${signal.profit} PIPS</span>`;
  
  return `
    <div class="signal-card ${signal.status === 'live' ? 'signal-new' : ''}">
      <div class="signal-card-header">
        <div class="signal-pair">
          <span class="signal-pair-text">${signal.pair}</span>
          <span class="signal-direction ${directionClass}">${signal.direction}</span>
        </div>
        <div class="signal-meta">
          ${statusBadge}
        </div>
      </div>
      
      <div class="signal-body">
        <div class="signal-detail">
          <span class="signal-detail-label">Entry</span>
          <span class="signal-detail-value">${signal.entry}</span>
        </div>
        <div class="signal-detail">
          <span class="signal-detail-label">Stop Loss</span>
          <span class="signal-detail-value">${signal.stopLoss}</span>
        </div>
        <div class="signal-detail">
          <span class="signal-detail-label">Take Profit</span>
          <span class="signal-detail-value">${signal.takeProfit}</span>
        </div>
        <div class="signal-detail">
          <span class="signal-detail-label">R:R Ratio</span>
          <span class="signal-detail-value">${signal.riskReward}</span>
        </div>
      </div>
      
      <div class="signal-confidence">
        <div class="signal-confidence-text">
          <span>Confidence Score</span>
          <span class="signal-confidence-value">${signal.confidence}%</span>
        </div>
        <div class="signal-confidence-bar">
          <div class="signal-confidence-fill" style="width: ${signal.confidence}%;"></div>
        </div>
      </div>
      
      <div class="signal-insight">
        <div class="signal-insight-title">🤖 AI Market Insight</div>
        <div class="signal-insight-text">${signal.insight}</div>
      </div>
      
      <div class="signal-footer">
        <span class="signal-timestamp">${DateUtils.formatRelativeTime(signal.timestamp)}</span>
        <div class="signal-actions">
          <button class="btn btn-ghost btn-sm" onclick="viewSignalDetails('${signal.id}')">Details</button>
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

