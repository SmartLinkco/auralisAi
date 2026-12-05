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
  let user = Auth.getCurrentUser();

  // Refresh the account from the server so the plan shown is the real one
  // (e.g. after an upgrade elsewhere or an expired Premium period).
  try {
    const response = await API.getUserData();
    if (response.success && response.user) {
      user = Auth.fromServer(response.user);
      Auth.setCurrentUser(user);
    } else if (response.code === 'AUTH_REQUIRED') {
      return; // API.call is already redirecting to login
    }
  } catch (error) {
    console.error('User refresh error:', error);
  }

  updateUserDisplay(user);
  const signals = await loadSignals(user);
  updateStats(user, signals);
}

/**
 * Update user display
 */
function updateUserDisplay(user) {
  const plan = user.plan === 'premium' ? 'premium' : 'free';

  // Welcome message
  const welcomeMsg = document.getElementById('welcomeMessage');
  if (welcomeMsg) {
    welcomeMsg.textContent = `Welcome Back${user.name ? ', ' + user.name : ''}!`;
  }

  // Plan badge in navbar
  const planBadge = document.getElementById('userPlanBadge');
  if (planBadge) {
    planBadge.innerHTML = `
      <span class="badge ${plan === 'premium' ? 'badge-premium' : ''}" style="font-size: var(--text-xs);">
        ${plan.toUpperCase()}
      </span>
    `;
  }

  // Show upgrade banner for free users
  const banner = document.getElementById('upgradeBanner');
  if (banner) {
    banner.style.display = plan === 'free' ? 'block' : 'none';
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
    settingsPlan.textContent = plan.toUpperCase();
    settingsPlan.className = plan === 'premium' ? 'badge badge-premium' : 'badge';
    settingsPlan.style = 'font-size: var(--text-base); padding: var(--space-2) var(--space-4);';
  }

  if (settingsMemberSince && user.createdAt) {
    settingsMemberSince.value = new Date(user.createdAt).toLocaleDateString();
  }

  // Show upgrade button for free users
  const upgradeButton = document.getElementById('upgradeButton');
  if (upgradeButton) {
    upgradeButton.style.display = plan === 'free' ? 'inline-block' : 'none';
  }

  // Premium users: cancel option, or the end date if already cancelled
  const cancelSubSection = document.getElementById('cancelSubSection');
  if (cancelSubSection && plan === 'premium') {
    cancelSubSection.style.display = 'block';
    const sub = user.subscription;
    if (sub && sub.status === 'cancelled') {
      const until = sub.expiresAt ? new Date(sub.expiresAt).toLocaleDateString() : 'the end of your billing period';
      cancelSubSection.innerHTML = `
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          Your Premium subscription is cancelled. You keep Premium access until ${escapeHTML(until)}.
        </p>
      `;
    }
  }

  // Enable SMS toggle for premium users
  const smsNotif = document.getElementById('smsNotif');
  if (smsNotif && plan === 'premium') {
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
 * Load signals from API. Returns the signals shown (empty array on failure).
 */
async function loadSignals(user) {
  const signalsLoading = document.getElementById('signalsLoading');
  const signalsContainer = document.getElementById('signalsContainer');
  const signalsEmpty = document.getElementById('signalsEmpty');

  signalsLoading.style.display = 'block';
  signalsContainer.style.display = 'none';
  signalsEmpty.style.display = 'none';

  try {
    const response = await API.getSignals(20);

    if (response.success && response.signals && response.signals.length > 0) {
      let html = '';

      // The server reports which plan it applied.
      if (response.plan === 'free') {
        html += `
          <div style="grid-column: 1 / -1; background: rgba(255, 184, 0, 0.1); border: 1px solid rgba(255, 184, 0, 0.3); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
            <p style="margin: 0; font-size: 14px; color: var(--text-muted); text-align: center;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: middle; margin-right: 6px;">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="16" x2="12" y2="12"/>
                <line x1="12" y1="8" x2="12.01" y2="8"/>
              </svg>
              Free Plan: Showing first trade of each day only.
              <a href="#" onclick="upgradeToPremium(); return false;" style="color: var(--primary); font-weight: 600; text-decoration: underline;">Upgrade to Premium</a> for all trades.
            </p>
          </div>
        `;
      }

      html += response.signals.map(renderSignalCard).join('');
      signalsContainer.innerHTML = html;

      signalsLoading.style.display = 'none';
      signalsContainer.style.display = 'grid';
      return response.signals;
    }

    signalsLoading.style.display = 'none';
    signalsEmpty.style.display = 'block';
    if (!response.success && response.code !== 'AUTH_REQUIRED') {
      toast.error(response.message || 'Unable to load signals.');
    }
    return [];

  } catch (error) {
    console.error('Load signals error:', error);
    signalsLoading.style.display = 'none';
    signalsEmpty.style.display = 'block';
    toast.error('Unable to load signals. Please check your connection.');
    return [];
  }
}

/**
 * Update dashboard stats from real data only.
 */
function updateStats(user, signals) {
  const totalSignals = document.getElementById('totalSignals');
  const avgConfidence = document.getElementById('winRate'); // card is labelled "Average Confidence"
  const currentPlan = document.getElementById('currentPlan');
  const daysActive = document.getElementById('daysActive');

  let days = 0;
  if (user.createdAt) {
    days = Math.floor((Date.now() - new Date(user.createdAt)) / (1000 * 60 * 60 * 24));
  }

  const tradeSignals = (signals || []).filter(s => s.type !== 'tip');
  const confidences = tradeSignals
    .map(s => Number(s.confidence))
    .filter(n => !isNaN(n) && n > 0);
  const avg = confidences.length
    ? Math.round(confidences.reduce((a, b) => a + b, 0) / confidences.length)
    : null;

  if (totalSignals) totalSignals.textContent = tradeSignals.length;
  if (avgConfidence) avgConfidence.textContent = avg === null ? '—' : avg + '%';
  if (currentPlan) currentPlan.textContent = user.plan === 'premium' ? 'Premium' : 'Free';
  if (daysActive) daysActive.textContent = days > 0 ? days : '<1';
}

/**
 * Switch between tabs
 */
function switchTab(tabName) {
  document.querySelectorAll('.tab-button').forEach(btn => {
    btn.classList.remove('active');
  });
  document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');

  document.querySelectorAll('.tab-content').forEach(content => {
    content.style.display = 'none';
  });
  document.getElementById(tabName + 'Tab').style.display = 'block';

  if (tabName === 'history') {
    loadHistory();
  }
}

/**
 * Load signal history
 */
async function loadHistory() {
  const historyContainer = document.getElementById('historyContainer');

  historyContainer.innerHTML = `
    <div class="text-center" style="padding: var(--space-12);">
      <div class="spinner" style="margin: 0 auto var(--space-4) auto;"></div>
      <p style="color: var(--text-muted);">Loading history...</p>
    </div>
  `;

  try {
    const response = await API.getSignals(50);
    const closedSignals = (response.success && response.signals || []).filter(s => s.status === 'closed');

    if (!response.success || !response.signals || response.signals.length === 0) {
      historyContainer.innerHTML = `
        <div style="text-align: center; padding: var(--space-12);">
          <div style="font-size: 4rem; margin-bottom: var(--space-4);">📊</div>
          <h3>No History Available</h3>
          <p style="color: var(--text-secondary);">
            Start receiving signals to build your trading history.
          </p>
        </div>
      `;
      return;
    }

    if (closedSignals.length === 0) {
      historyContainer.innerHTML = `
        <div style="text-align: center; padding: var(--space-12);">
          <div style="font-size: 4rem; margin-bottom: var(--space-4);">📈</div>
          <h3>No Closed Signals Yet</h3>
          <p style="color: var(--text-secondary);">
            Your signal history will appear here once signals are closed.
          </p>
        </div>
      `;
      return;
    }

    const rows = closedSignals.map(signal => {
      const pl = Number(signal.profitLoss) || 0;
      const color = pl > 0 ? 'var(--color-success)' : 'var(--color-error)';
      const direction = String(signal.direction || '').toUpperCase();
      return `
        <tr style="border-bottom: 1px solid var(--border-subtle);">
          <td style="padding: var(--space-3); font-size: var(--text-sm); color: var(--text-muted);">
            ${escapeHTML(DateUtils.formatDateTime(signal.timestamp))}
          </td>
          <td style="padding: var(--space-3); font-weight: var(--font-semibold);">
            ${escapeHTML(signal.pair)}
          </td>
          <td style="padding: var(--space-3);">
            <span class="signal-direction ${direction === 'SELL' ? 'sell' : 'buy'}" style="font-size: var(--text-xs);">
              ${escapeHTML(direction)}
            </span>
          </td>
          <td style="padding: var(--space-3); text-align: right; font-family: var(--font-mono);">
            ${escapeHTML(signal.entry)}
          </td>
          <td style="padding: var(--space-3); text-align: right;">
            <span style="color: ${color}; font-weight: var(--font-semibold);">
              ${escapeHTML(signal.result || 'Pending')}
            </span>
          </td>
          <td style="padding: var(--space-3); text-align: right; font-family: var(--font-mono); font-weight: var(--font-semibold); color: ${color};">
            ${pl > 0 ? '+' : ''}${pl}
          </td>
        </tr>
      `;
    }).join('');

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
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;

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
  new Modal({
    title: 'Signal Details',
    content: `
      <div style="text-align: center; padding: var(--space-8);">
        <p style="color: var(--text-secondary);">
          Detailed signal analysis coming soon!
        </p>
        <p style="color: var(--text-muted); font-size: var(--text-sm); margin-top: var(--space-4);">
          Signal ID: ${escapeHTML(signalId)}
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

  new Modal({
    title: '🚀 Upgrade to Premium',
    content: `
      <div style="padding: var(--space-4);">
        <div style="text-align: center; margin-bottom: var(--space-6);">
          <div style="font-size: 48px; margin-bottom: var(--space-3);">⭐</div>
          <h3 style="margin: 0 0 var(--space-2); font-size: 24px; color: var(--primary);">GHS ${CONFIG.premiumPriceGHS}/month</h3>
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
            <li>Full trade history access</li>
          </ul>
        </div>

        <div style="background: rgba(255, 184, 0, 0.1); padding: var(--space-3); border-radius: 8px; border: 1px solid rgba(255, 184, 0, 0.3); text-align: center;">
          <p style="margin: 0; font-size: var(--text-sm); color: var(--text-muted);">
            You'll be redirected to secure payment with Paystack. Pay with ${escapeHTML(user.email)}.
          </p>
        </div>
      </div>
    `,
    confirmText: 'Continue to Payment',
    cancelText: 'Maybe Later',
    closeOnConfirm: false, // closed manually once Paystack opens
    onConfirm: (modalInstance) => {
      initiateUpgradePayment(user, modalInstance);
    }
  });
}

/**
 * Initiate upgrade payment with Paystack
 */
function initiateUpgradePayment(user, modal) {
  if (typeof PaystackPop === 'undefined') {
    toast.error('Payment system not loaded. Please refresh the page.');
    return;
  }

  if (modal) {
    modal.close();
  }

  const handler = PaystackPop.setup({
    key: CONFIG.paystackPublicKey,
    email: user.email, // the backend requires the payer email to match the account
    amount: CONFIG.premiumPriceGHS * 100, // pesewas
    currency: 'GHS',
    ref: 'UPG_' + Date.now() + '_' + Math.floor(Math.random() * 1000000000),
    metadata: {
      custom_fields: [
        { display_name: 'User ID', variable_name: 'user_id', value: user.id },
        { display_name: 'Action', variable_name: 'action', value: 'upgrade' }
      ]
    },
    callback: function(response) {
      handleUpgradePaymentCallback(response);
    },
    onClose: function() {
      toast.info('Payment cancelled');
    }
  });

  handler.openIframe();
}

/**
 * Handle upgrade payment callback: the backend verifies the payment and upgrades.
 */
async function handleUpgradePaymentCallback(response) {
  toast.info('Verifying payment...');

  try {
    const upgradeResponse = await API.upgradeToPremium(response.reference);

    if (upgradeResponse.success) {
      Auth.setCurrentUser(Auth.fromServer(upgradeResponse.user));
      toast.success('🎉 Successfully upgraded to Premium!');
      setTimeout(() => window.location.reload(), 2000);
    } else {
      toast.error((upgradeResponse.message || 'Upgrade failed.') +
        ' Contact support with reference: ' + response.reference);
    }
  } catch (error) {
    console.error('Upgrade error:', error);
    toast.error('Unable to complete upgrade. Contact support with reference: ' + response.reference);
  }
}

/**
 * Cancel Premium (access continues until the paid period ends)
 */
function cancelSubscription() {
  const user = Auth.getCurrentUser();

  if (!user || user.plan !== 'premium') {
    toast.info('You are on the free plan');
    return;
  }

  new Modal({
    title: 'Cancel Premium Subscription',
    content: `
      <div style="padding: var(--space-4);">
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          Are you sure you want to cancel your Premium subscription?
        </p>

        <div style="padding: var(--space-4); background: var(--bg-elevated); border-radius: var(--radius-md); border: 1px solid var(--color-warning);">
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            • You'll continue to receive premium signals until the end of your billing period<br/>
            • After that, you'll be moved to the Free plan<br/>
            • You can resubscribe at any time
          </p>
        </div>
      </div>
    `,
    confirmText: 'Yes, Cancel Subscription',
    cancelText: 'Keep Premium',
    onConfirm: async () => {
      try {
        const response = await API.cancelSubscription();

        if (response.success) {
          toast.success('Subscription cancelled. You keep Premium until ' + (response.expiryDate || 'the end of your billing period') + '.');
          user.subscription = { ...(user.subscription || {}), status: 'cancelled' };
          Auth.setCurrentUser(user);
          updateUserDisplay(user);
        } else if (response.code !== 'AUTH_REQUIRED') {
          toast.error(response.message || 'Unable to cancel subscription. Please contact support.');
        }
      } catch (error) {
        console.error('Cancel subscription error:', error);
        toast.error('Unable to cancel subscription. Please try again.');
      }
    }
  });
}

/**
 * Delete account
 */
function deleteAccount() {
  new Modal({
    title: '⚠️ Delete Account',
    content: `
      <div style="padding: var(--space-4);">
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          <strong style="color: var(--color-error);">Warning:</strong> This action is permanent and cannot be undone.
        </p>
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          Your name, email, phone number and subscription will be permanently removed, and you will be logged out everywhere.
        </p>
        <p style="color: var(--text-muted); font-size: var(--text-sm);">
          Payment records are kept for accounting purposes.
        </p>
      </div>
    `,
    confirmText: 'Yes, Delete My Account',
    cancelText: 'Cancel',
    onConfirm: async () => {
      try {
        const response = await API.deleteAccount();

        if (response.success) {
          toast.success('Your account has been deleted.');
          Auth.clear();
          setTimeout(() => {
            window.location.href = 'index.html';
          }, 1500);
        } else if (response.code !== 'AUTH_REQUIRED') {
          toast.error(response.message || 'Unable to delete account. Please contact support.');
        }
      } catch (error) {
        console.error('Delete account error:', error);
        toast.error('Unable to delete account. Please contact support.');
      }
    }
  });
}

// Expose functions globally
window.switchTab = switchTab;
window.loadHistory = loadHistory;
window.viewSignalDetails = viewSignalDetails;
window.upgradeToPremium = upgradeToPremium;
window.cancelSubscription = cancelSubscription;
window.deleteAccount = deleteAccount;

// Auto-refresh signals every 5 minutes
setInterval(async () => {
  const user = Auth.getCurrentUser();
  if (user && Auth.isAuthenticated() && document.getElementById('signalsTab').style.display !== 'none') {
    const signals = await loadSignals(user);
    updateStats(user, signals);
  }
}, 5 * 60 * 1000);
