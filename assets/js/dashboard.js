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
      user = Auth.fromServer(response);
      Auth.setCurrentUser(user);
    } else if (response.code === 'AUTH_REQUIRED') {
      return; // API.call is already redirecting to login
    }
  } catch (error) {
    console.error('User refresh error:', error);
  }

  updateUserDisplay(user);
  initPreferences(user);
  const signals = await loadSignals(user);
  updateStats(user, signals);

  if (new URLSearchParams(window.location.search).get('payment') === 'processing' && user.plan !== 'premium') {
    waitForPremium();
  }
}

/**
 * Back from Paystack: Premium starts when Paystack's webhook confirms the payment, usually
 * within seconds. Check for up to two minutes.
 */
async function waitForPremium() {
  history.replaceState(null, '', 'dashboard.html');
  toast.info('Payment received. Confirming with Paystack...');
  for (let i = 0; i < 24; i++) {
    await new Promise(r => setTimeout(r, 5000));
    const me = await API.getUserData().catch(() => null);
    if (me && me.success && me.plan === 'premium') {
      toast.success('🎉 Welcome to Premium!');
      Auth.setCurrentUser(Auth.fromServer(me));
      setTimeout(() => window.location.reload(), 1500);
      return;
    }
  }
  toast.warning('Your payment is still being confirmed. Refresh in a few minutes, or contact support@thetradinghouracademy.live if Premium does not appear.');
}

/** Phone, email and SMS settings (PATCH /me/preferences). */
function initPreferences(user) {
  const phone = document.getElementById('settingsPhone');
  const savePhone = document.getElementById('savePhoneBtn');
  const emailNotif = document.getElementById('emailNotif');
  const smsNotif = document.getElementById('smsNotif');
  const smsHint = document.getElementById('smsHint');
  const premium = user.plan === 'premium';

  if (phone) phone.value = user.phone || '';
  if (emailNotif) emailNotif.checked = user.signalEmails;
  if (smsNotif) {
    smsNotif.checked = premium && user.signalSms;
    smsNotif.disabled = !premium;
  }
  if (smsHint) {
    smsHint.textContent = !premium
      ? 'SMS signals are part of Premium.'
      : user.phone ? `Texts go to ${user.phone}.` : 'Add your mobile number above to receive SMS.';
  }

  const save = async (prefs, done) => {
    const r = await API.updatePreferences(prefs);
    if (r.success) {
      const next = { ...Auth.getCurrentUser(), ...r.preferences };
      Auth.setCurrentUser(next);
      initPreferences(next);
      if (done) toast.success(done);
    } else if (r.code !== 'AUTH_REQUIRED') {
      toast.error(r.message);
      initPreferences(Auth.getCurrentUser());
    }
  };

  if (savePhone && !savePhone.dataset.bound) {
    savePhone.dataset.bound = '1';
    savePhone.addEventListener('click', () => {
      const value = phone.value.trim();
      if (value && !Validation.phone(value)) return toast.error('Please enter a valid mobile number, e.g. 024 123 4567');
      save({ phone: value || null }, value ? 'Mobile number saved' : 'Mobile number removed');
    });
  }
  if (emailNotif && !emailNotif.dataset.bound) {
    emailNotif.dataset.bound = '1';
    emailNotif.addEventListener('change', () => save({ signalEmails: emailNotif.checked }, emailNotif.checked ? 'Signal emails on' : 'Signal emails off'));
  }
  if (smsNotif && !smsNotif.dataset.bound) {
    smsNotif.dataset.bound = '1';
    smsNotif.addEventListener('change', () => save({ signalSms: smsNotif.checked }, smsNotif.checked ? 'SMS signals on' : 'SMS signals off'));
  }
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
    const canExtend = plan === 'premium' && user.subscription && !user.subscription.renews;
    upgradeButton.style.display = plan === 'free' || canExtend ? 'inline-block' : 'none';
    upgradeButton.textContent = canExtend ? 'Extend Premium' : 'Upgrade to Premium';
  }

  // Premium users: cancel option, or the end date if already cancelled
  const cancelSubSection = document.getElementById('cancelSubSection');
  if (cancelSubSection && plan === 'premium') {
    cancelSubSection.style.display = 'block';
    const sub = user.subscription;
    if (sub && sub.status === 'active' && !sub.renews) {
      const until = sub.expiresAt ? new Date(sub.expiresAt).toLocaleDateString() : 'the end of your period';
      cancelSubSection.innerHTML = `
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          Your Premium runs until ${escapeHTML(until)} and won't renew automatically.
          <a href="#" onclick="upgradeToPremium(); return false;" style="color: var(--primary); font-weight: 600;">Extend Premium</a>
        </p>
      `;
    } else if (sub && sub.status === 'cancelled') {
      const until = sub.expiresAt ? new Date(sub.expiresAt).toLocaleDateString() : 'the end of your billing period';
      cancelSubSection.innerHTML = `
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          Your Premium subscription is cancelled. You keep Premium access until ${escapeHTML(until)}.
        </p>
      `;
    }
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
 * Upgrade to Premium: pick monthly or annual, then pay on Paystack's page.
 */
function upgradeToPremium() {
  const user = Auth.getCurrentUser();
  if (!user) {
    toast.error('Please log in to upgrade');
    return;
  }
  const sub = user.subscription;
  if (user.plan === 'premium' && sub && sub.renews) {
    toast.info('Your Premium renews automatically. Nothing to do!');
    return;
  }
  const extending = user.plan === 'premium'; // a mobile money period: pay again to add time

  new Modal({
    title: extending ? 'Extend Premium' : '🚀 Upgrade to Premium',
    content: `
      <div style="padding: var(--space-2);">
        <label style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-3) var(--space-4); border: 1px solid var(--border-subtle); border-radius: 12px; margin-bottom: var(--space-3); cursor: pointer;">
          <span><input type="radio" name="upgradeBilling" value="monthly" checked> Monthly</span>
          <strong>GHS ${formatGHS(CONFIG.premiumPriceGHS)}/month</strong>
        </label>
        <label style="display: flex; justify-content: space-between; align-items: center; padding: var(--space-3) var(--space-4); border: 1px solid var(--border-subtle); border-radius: 12px; margin-bottom: var(--space-4); cursor: pointer;">
          <span><input type="radio" name="upgradeBilling" value="annual"> Annual <span class="badge badge-premium" style="font-size: var(--text-xs);">SAVE 20%</span></span>
          <strong>GHS ${formatGHS(CONFIG.premiumAnnualGHS)}/year</strong>
        </label>
        ${extending ? `<p style="color: var(--text-secondary);">The new period is added to the Premium time you have left.</p>` : `
        <ul style="margin: 0 0 var(--space-4); padding-left: var(--space-5); color: var(--text-secondary); line-height: 1.8;">
          <li>Every signal and tip, as soon as it's found</li>
          <li>SMS alerts for trade signals</li>
          <li>Full signal history</li>
        </ul>`}
        ${paymentMethodChoice('upgradeMethod', 'monthly')}
        <p style="margin: var(--space-3) 0 0; font-size: var(--text-sm); color: var(--text-muted); text-align: center;">
          Secure payment on Paystack.
        </p>
      </div>
    `,
    confirmText: 'Continue to Payment',
    cancelText: 'Maybe Later',
    closeOnConfirm: false,
    onConfirm: () => {
      const choice = document.querySelector('input[name="upgradeBilling"]:checked');
      const method = document.querySelector('input[name="upgradeMethod"]:checked');
      startCheckout(choice ? choice.value : 'monthly', method ? method.value : 'mobile_money');
    }
  });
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
          toast.success('Subscription cancelled. You keep Premium until ' + (response.accessUntil ? new Date(response.accessUntil).toLocaleDateString() : 'the end of your billing period') + '.');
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
