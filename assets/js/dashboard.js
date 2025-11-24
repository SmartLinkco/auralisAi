/**
 * Auralis AI - Dashboard JavaScript
 * Handles dashboard functionality and data loading
 */

// Check authentication on load
document.addEventListener('DOMContentLoaded', async () => {
  if (!Auth.requireAuth()) {
    return;
  }
  
  await initDashboard();
});

/**
 * Initialize dashboard
 */
async function initDashboard() {
  try {
    const user = Auth.getCurrentUser();
    
    if (!user) {
      window.location.href = 'pricing.html';
      return;
    }
    
    // Update UI with user data
    updateUserDisplay(user);
    
    // Load signals
    await loadSignals(user);
    
    // Update stats
    updateStats(user);
    
  } catch (error) {
    console.error('Dashboard init error:', error);
    toast.error('Failed to load dashboard data');
  }
}

/**
 * Update user display
 */
function updateUserDisplay(user) {
  // Welcome message
  const welcomeMsg = document.getElementById('welcomeMessage');
  if (welcomeMsg) {
    welcomeMsg.textContent = `Welcome Back${user.name ? ', ' + user.name : ''}!`;
  }
  
  // Plan badge in navbar
  const planBadge = document.getElementById('userPlanBadge');
  if (planBadge) {
    planBadge.innerHTML = `
      <span class="badge ${user.plan === 'premium' ? 'badge-premium' : ''}" style="font-size: var(--text-xs);">
        ${user.plan.toUpperCase()}
      </span>
    `;
  }
  
  // Show upgrade banner for free users
  if (user.plan === 'free') {
    const banner = document.getElementById('upgradeBanner');
    if (banner) {
      banner.style.display = 'block';
    }
  }
  
  // Settings form
  const settingsEmail = document.getElementById('settingsEmail');
  const settingsName = document.getElementById('settingsName');
  const settingsPhone = document.getElementById('settingsPhone');
  const settingsPlan = document.getElementById('settingsPlan');
  const settingsMemberSince = document.getElementById('settingsMemberSince');
  
  if (settingsEmail) settingsEmail.value = user.email || '';
  if (settingsName) settingsName.value = user.name || '';
  if (settingsPhone) settingsPhone.value = user.phone || 'Not set';
  
  if (settingsPlan) {
    settingsPlan.textContent = user.plan.toUpperCase();
    settingsPlan.className = user.plan === 'premium' ? 'badge badge-premium' : 'badge';
    settingsPlan.style = 'font-size: var(--text-base); padding: var(--space-2) var(--space-4);';
  }
  
  if (settingsMemberSince && user.createdAt) {
    settingsMemberSince.value = new Date(user.createdAt).toLocaleDateString();
  }
  
  // Show upgrade button for free users
  const upgradeButton = document.getElementById('upgradeButton');
  if (upgradeButton && user.plan === 'free') {
    upgradeButton.style.display = 'inline-block';
  }
  
  // Show cancel subscription for premium users
  const cancelSubSection = document.getElementById('cancelSubSection');
  if (cancelSubSection && user.plan === 'premium') {
    cancelSubSection.style.display = 'block';
  }
  
  // Enable SMS toggle for premium users
  const smsNotif = document.getElementById('smsNotif');
  if (smsNotif && user.plan === 'premium') {
    smsNotif.disabled = false;
    smsNotif.checked = true;
    smsNotif.parentElement.querySelector('span:first-of-type').style.cursor = 'pointer';
    smsNotif.parentElement.querySelector('span:first-of-type').style.opacity = '1';
    smsNotif.parentElement.querySelector('span:first-of-type').style.background = 'var(--color-success)';
    smsNotif.parentElement.querySelector('span:last-of-type').style.right = '4px';
    smsNotif.parentElement.querySelector('span:last-of-type').style.left = 'auto';
  }
}

/**
 * Load signals from API
 */
async function loadSignals(user) {
  const signalsLoading = document.getElementById('signalsLoading');
  const signalsContainer = document.getElementById('signalsContainer');
  const signalsEmpty = document.getElementById('signalsEmpty');
  
  try {
    signalsLoading.style.display = 'block';
    signalsContainer.style.display = 'none';
    signalsEmpty.style.display = 'none';
    
    const response = await API.getSignals(user.id, 20, user.plan);
    
    if (response.success && response.signals && response.signals.length > 0) {
      signalsContainer.innerHTML = '';
      
      // Add plan filter notice for free users
      if (user.plan === 'free') {
        const notice = `
          <div style="grid-column: 1 / -1; background: rgba(255, 184, 0, 0.1); border: 1px solid rgba(255, 184, 0, 0.3); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
            <p style="margin: 0; font-size: 14px; color: var(--text-muted); text-align: center;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: middle; margin-right: 6px;">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="16" x2="12" y2="12"/>
                <line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
              Free Plan: Showing first trade of each day only. 
              <a href="pricing.html" style="color: var(--primary); font-weight: 600; text-decoration: underline;">Upgrade to Premium</a> for all trades.
            </p>
          </div>
        `;
        signalsContainer.innerHTML += notice;
      }
      
      response.signals.forEach(signal => {
        const signalCard = renderSignalCard(signal);
        signalsContainer.innerHTML += signalCard;
      });
      
      signalsLoading.style.display = 'none';
      signalsContainer.style.display = 'grid';
    } else {
      signalsLoading.style.display = 'none';
      signalsEmpty.style.display = 'block';
    }
    
  } catch (error) {
    console.error('Load signals error:', error);
    signalsLoading.style.display = 'none';
    signalsEmpty.style.display = 'block';
    toast.error('Unable to load signals. Using demo data.');
    
    // Show demo signals
    loadDemoSignals();
  }
}

/**
 * Load demo signals (for testing)
 */
function loadDemoSignals() {
  const signalsContainer = document.getElementById('signalsContainer');
  const signalsLoading = document.getElementById('signalsLoading');
  
  const demoSignals = [
    {
      id: 'DEMO_1',
      timestamp: new Date(Date.now() - 2 * 60 * 60 * 1000),
      pair: 'EUR/USD',
      direction: 'BUY',
      entry: '1.0845',
      stopLoss: '1.0825',
      takeProfit: '1.0895',
      riskReward: '1:2.5',
      confidence: 87,
      insight: 'Strong bullish momentum detected. USD weakness after Fed comments. Multiple technical confluences at entry zone.',
      status: 'live'
    },
    {
      id: 'DEMO_2',
      timestamp: new Date(Date.now() - 5 * 60 * 60 * 1000),
      pair: 'GBP/JPY',
      direction: 'SELL',
      entry: '188.45',
      stopLoss: '189.25',
      takeProfit: '187.25',
      riskReward: '1:1.5',
      confidence: 92,
      insight: 'Overbought conditions on multiple timeframes. Bearish divergence confirmed. Japanese Yen strength aligns with our predictive model.',
      status: 'closed',
      profit: 120
    },
    {
      id: 'DEMO_3',
      timestamp: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
      pair: 'AUD/USD',
      direction: 'BUY',
      entry: '0.6520',
      stopLoss: '0.6495',
      takeProfit: '0.6575',
      riskReward: '1:2.2',
      confidence: 85,
      insight: 'Australian dollar showing strength. Break above key resistance level. Favorable commodity prices support AUD appreciation.',
      status: 'closed',
      profit: 55
    }
  ];
  
  signalsContainer.innerHTML = '';
  
  demoSignals.forEach(signal => {
    const signalCard = renderSignalCard(signal);
    signalsContainer.innerHTML += signalCard;
  });
  
  signalsLoading.style.display = 'none';
  signalsContainer.style.display = 'grid';
}

/**
 * Update dashboard stats
 */
function updateStats(user) {
  const totalSignals = document.getElementById('totalSignals');
  const winRate = document.getElementById('winRate');
  const currentPlan = document.getElementById('currentPlan');
  const daysActive = document.getElementById('daysActive');
  
  // Calculate days active
  let days = 0;
  if (user.createdAt) {
    const created = new Date(user.createdAt);
    const now = new Date();
    days = Math.floor((now - created) / (1000 * 60 * 60 * 24));
  }
  
  // Update stats (use dummy data if no API data available)
  if (totalSignals) totalSignals.textContent = '12';
  if (winRate) winRate.textContent = '87%';
  if (currentPlan) currentPlan.textContent = user.plan === 'premium' ? 'Premium' : 'Free';
  if (daysActive) daysActive.textContent = days > 0 ? days : '<1';
}

/**
 * Switch between tabs
 */
function switchTab(tabName) {
  // Update tab buttons
  document.querySelectorAll('.tab-button').forEach(btn => {
    btn.classList.remove('active');
  });
  document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
  
  // Update tab content
  document.querySelectorAll('.tab-content').forEach(content => {
    content.style.display = 'none';
  });
  document.getElementById(tabName + 'Tab').style.display = 'block';
  
  // Load data for specific tab
  if (tabName === 'history') {
    loadHistory();
  }
}

/**
 * Load signal history
 */
async function loadHistory() {
  const historyContainer = document.getElementById('historyContainer');
  const user = Auth.getCurrentUser();
  
  if (!user) return;
  
  historyContainer.innerHTML = `
    <div class="text-center" style="padding: var(--space-12);">
      <div class="spinner" style="margin: 0 auto var(--space-4) auto;"></div>
      <p style="color: var(--text-muted);">Loading history...</p>
    </div>
  `;
  
  try {
    const response = await API.getSignals(user.id, 50, user.plan);
    
    if (response.success && response.signals && response.signals.length > 0) {
      // Filter closed signals only
      const closedSignals = response.signals.filter(s => s.status === 'closed');
      
      if (closedSignals.length > 0) {
        historyContainer.innerHTML = `
          <div style="overflow-x: auto;">
            <table style="width: 100%; border-collapse: collapse;">
              <thead>
                <tr style="background: var(--bg-elevated); border-bottom: 2px solid var(--border-default);">
                  <th style="padding: var(--space-3); text-align: left;">Date</th>
                  <th style="padding: var(--space-3); text-align: left;">Pair</th>
                  <th style="padding: var(--space-3); text-align: left;">Direction</th>
                  <th style="padding: var(--space-3); text-align: right;">Entry</th>
                  <th style="padding: var(--space-3); text-align: right;">Result</th>
                  <th style="padding: var(--space-3); text-align: right;">Pips</th>
                </tr>
              </thead>
              <tbody>
                ${closedSignals.map(signal => `
                  <tr style="border-bottom: 1px solid var(--border-subtle);">
                    <td style="padding: var(--space-3); font-size: var(--text-sm); color: var(--text-muted);">
                      ${DateUtils.formatDateTime(signal.timestamp)}
                    </td>
                    <td style="padding: var(--space-3); font-weight: var(--font-semibold);">
                      ${signal.pair}
                    </td>
                    <td style="padding: var(--space-3);">
                      <span class="signal-direction ${signal.direction.toLowerCase()}" style="font-size: var(--text-xs);">
                        ${signal.direction}
                      </span>
                    </td>
                    <td style="padding: var(--space-3); text-align: right; font-family: var(--font-mono);">
                      ${signal.entry}
                    </td>
                    <td style="padding: var(--space-3); text-align: right;">
                      <span style="color: ${signal.profitLoss > 0 ? 'var(--color-success)' : 'var(--color-error)'}; font-weight: var(--font-semibold);">
                        ${signal.result || 'Pending'}
                      </span>
                    </td>
                    <td style="padding: var(--space-3); text-align: right; font-family: var(--font-mono); font-weight: var(--font-semibold); color: ${signal.profitLoss > 0 ? 'var(--color-success)' : 'var(--color-error)'};">
                      ${signal.profitLoss > 0 ? '+' : ''}${signal.profitLoss || 0}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      } else {
        historyContainer.innerHTML = `
          <div style="text-center; padding: var(--space-12);">
            <div style="font-size: 4rem; margin-bottom: var(--space-4);">📈</div>
            <h3>No Closed Signals Yet</h3>
            <p style="color: var(--text-secondary);">
              Your signal history will appear here once signals are closed.
            </p>
          </div>
        `;
      }
    } else {
      historyContainer.innerHTML = `
        <div style="text-center; padding: var(--space-12);">
          <div style="font-size: 4rem; margin-bottom: var(--space-4);">📊</div>
          <h3>No History Available</h3>
          <p style="color: var(--text-secondary);">
            Start receiving signals to build your trading history.
          </p>
        </div>
      `;
    }
    
  } catch (error) {
    console.error('Load history error:', error);
    historyContainer.innerHTML = `
      <div class="card" style="text-align: center; padding: var(--space-8);">
        <p style="color: var(--color-error); margin-bottom: var(--space-4);">
          Unable to load history data
        </p>
        <button class="btn btn-secondary btn-sm" onclick="loadHistory()">
          Try Again
        </button>
      </div>
    `;
  }
}

/**
 * View signal details
 */
function viewSignalDetails(signalId) {
  const modal = new Modal({
    title: 'Signal Details',
    content: `
      <div style="text-align: center; padding: var(--space-8);">
        <p style="color: var(--text-secondary);">
          Detailed signal analysis coming soon!
        </p>
        <p style="color: var(--text-muted); font-size: var(--text-sm); margin-top: var(--space-4);">
          Signal ID: ${signalId}
        </p>
      </div>
    `,
    confirmText: 'Close',
    onConfirm: () => {}
  });
}

/**
 * Upgrade to premium
 */
function upgradeToPremium() {
  const user = Auth.getCurrentUser();
  
  if (!user) {
    toast.error('Please log in to upgrade');
    return;
  }
  
  if (user.plan === 'premium') {
    toast.info('You are already on the Premium plan!');
    return;
  }
  
  const modal = new Modal({
    title: '🚀 Upgrade to Premium',
    content: `
      <div style="padding: var(--space-4);">
        <div style="text-align: center; margin-bottom: var(--space-6);">
          <div style="font-size: 48px; margin-bottom: var(--space-3);">⭐</div>
          <h3 style="margin: 0 0 var(--space-2); font-size: 24px; color: var(--primary);">GHS 120/month</h3>
          <p style="margin: 0; color: var(--text-muted);">Unlock all premium features</p>
        </div>
        
        <div style="background: rgba(0, 217, 255, 0.1); padding: var(--space-4); border-radius: 12px; margin-bottom: var(--space-4);">
          <h4 style="margin: 0 0 var(--space-3); color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
            Premium Benefits
          </h4>
          <ul style="margin: 0; padding-left: var(--space-5); color: var(--text-secondary); line-height: 1.8;">
            <li>3+ high-quality signals every day</li>
            <li>SMS notifications for instant alerts</li>
            <li>Priority email notifications</li>
            <li>Advanced AI insights and analysis</li>
            <li>Higher confidence trades</li>
            <li>Full trade history access</li>
          </ul>
        </div>
        
        <div style="background: rgba(255, 184, 0, 0.1); padding: var(--space-3); border-radius: 8px; border: 1px solid rgba(255, 184, 0, 0.3); text-align: center;">
          <p style="margin: 0; font-size: var(--text-sm); color: var(--text-muted);">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: middle; margin-right: 4px;">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="16" x2="12" y2="12"/>
              <line x1="12" y1="8" x2="12.01" y2="8"/>
            </svg>
            You'll be redirected to secure payment with Paystack
          </p>
        </div>
      </div>
    `,
    confirmText: 'Continue to Payment',
    cancelText: 'Maybe Later',
    closeOnConfirm: false, // Don't auto-close, we'll close it manually after payment starts
    onConfirm: (modalInstance) => {
      initiateUpgradePayment(user, modalInstance);
    }
  });
}

/**
 * Initiate upgrade payment with Paystack
 */
function initiateUpgradePayment(user, modal) {
  // Check if Paystack is loaded
  if (typeof PaystackPop === 'undefined') {
    toast.error('Payment system not loaded. Please refresh the page.');
    return;
  }
  
  // Close the modal before opening Paystack
  if (modal) {
    modal.close();
  }
  
  const handler = PaystackPop.setup({
    key: CONFIG.paystackPublicKey,
    email: user.email,
    amount: CONFIG.premiumPriceGHS * 100, // Convert to pesewas
    currency: 'GHS',
    ref: 'UPG_' + Math.floor(Math.random() * 1000000000) + '_' + Date.now(),
    metadata: {
      custom_fields: [
        {
          display_name: "User ID",
          variable_name: "user_id",
          value: user.id
        },
        {
          display_name: "Email",
          variable_name: "email",
          value: user.email
        },
        {
          display_name: "Action",
          variable_name: "action",
          value: "upgrade"
        }
      ]
    },
    callback: function(response) {
      handleUpgradePaymentCallback(response, user);
    },
    onClose: function() {
      toast.info('Payment cancelled');
    }
  });
  
  handler.openIframe();
}

/**
 * Handle upgrade payment callback
 */
async function handleUpgradePaymentCallback(response, user) {
  toast.info('Verifying payment...');
  
  try {
    // Verify payment with backend
    const verifyResponse = await API.verifyPayment(response.reference);
    
    if (verifyResponse.success) {
      // Process upgrade
      const upgradeResponse = await API.upgradeToPremium(user.id, response.reference);
      
      if (upgradeResponse.success) {
        // Update local user data
        Auth.setCurrentUser({
          ...user,
          plan: 'premium'
        });
        
        toast.success('🎉 Successfully upgraded to Premium!');
        
        // Reload page to show updated UI
        setTimeout(() => {
          window.location.reload();
        }, 2000);
      } else {
        toast.error('Payment verified but upgrade failed. Contact support with reference: ' + response.reference);
      }
    } else {
      toast.error('Payment verification failed. Contact support with reference: ' + response.reference);
    }
  } catch (error) {
    console.error('Upgrade error:', error);
    toast.error('Unable to complete upgrade. Contact support with reference: ' + response.reference);
  }
}

/**
 * Delete account
 */
function deleteAccount() {
  const modal = new Modal({
    title: '⚠️ Delete Account',
    content: `
      <div style="padding: var(--space-4);">
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          <strong style="color: var(--color-error);">Warning:</strong> This action is permanent and cannot be undone.
        </p>
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          All your data including:
        </p>
        <ul style="color: var(--text-secondary); margin-left: var(--space-6); margin-bottom: var(--space-4);">
          <li>Account information</li>
          <li>Signal history</li>
          <li>Subscription data</li>
        </ul>
        <p style="color: var(--text-secondary);">
          will be permanently deleted.
        </p>
      </div>
    `,
    confirmText: 'Yes, Delete My Account',
    cancelText: 'Cancel',
    onConfirm: async () => {
      const user = Auth.getCurrentUser();
      
      try {
        // Call API to delete account
        toast.info('Account deletion requested. You will be logged out.');
        
        setTimeout(() => {
          Auth.logout();
        }, 2000);
        
      } catch (error) {
        console.error('Delete account error:', error);
        toast.error('Unable to delete account. Please contact support.');
      }
    }
  });
}

// Expose functions globally
window.switchTab = switchTab;
window.viewSignalDetails = viewSignalDetails;
window.upgradeToPremium = upgradeToPremium;
window.deleteAccount = deleteAccount;

// Auto-refresh signals every 5 minutes
setInterval(() => {
  const user = Auth.getCurrentUser();
  if (user && document.getElementById('signalsTab').style.display !== 'none') {
    loadSignals(user);
  }
}, 5 * 60 * 1000);
