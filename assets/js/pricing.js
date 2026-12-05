/**
 * Auralis AI - Pricing Page JavaScript
 * Handles subscription plans and Paystack payment integration.
 *
 * Premium is only granted by the backend after it verifies the Paystack
 * reference (status, amount, currency and payer email).
 */

// Current billing period chosen with the toggle: 'monthly' | 'annual'
let selectedBilling = 'monthly';

function billingAmountGHS() {
  return selectedBilling === 'annual' ? CONFIG.premiumAnnualGHS : CONFIG.premiumPriceGHS;
}

function billingLabel() {
  return selectedBilling === 'annual' ? 'Premium Annual' : 'Premium Monthly';
}

// Billing toggle functionality
document.addEventListener('DOMContentLoaded', () => {
  const billingToggle = document.getElementById('billingToggle');
  const premiumPrice = document.getElementById('premiumPrice');

  if (billingToggle && premiumPrice) {
    billingToggle.addEventListener('change', (e) => {
      selectedBilling = e.target.checked ? 'annual' : 'monthly';
      premiumPrice.textContent = billingAmountGHS();
      premiumPrice.closest('.pricing-price').querySelector('.pricing-period').textContent =
        selectedBilling === 'annual' ? '/year' : '/month';
    });
  }
});

function goToDashboard(message) {
  toast.success(message);
  setTimeout(() => {
    window.location.href = 'dashboard.html';
  }, 2000);
}

// ============================================
// FREE PLAN SIGNUP
// ============================================

function handleFreePlan() {
  if (Auth.isAuthenticated()) {
    window.location.href = 'dashboard.html';
    return;
  }

  new Modal({
    title: 'Start Your Free Plan',
    content: `
      <form id="freePlanForm">
        <div class="form-group">
          <label class="form-label" for="freeEmail">Email Address *</label>
          <input
            type="email"
            id="freeEmail"
            class="form-input"
            placeholder="your@email.com"
            required
          />
          <span class="form-error" id="freeEmailError"></span>
        </div>

        <div class="form-group">
          <label class="form-label" for="freeName">Full Name *</label>
          <input
            type="text"
            id="freeName"
            class="form-input"
            placeholder="John Doe"
            required
          />
        </div>

        <div style="padding: var(--space-4); background: var(--bg-elevated); border-radius: var(--radius-md); margin-top: var(--space-4);">
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            ✓ 1 signal per day<br/>
            ✓ Email delivery<br/>
            ✓ Basic AI insights<br/>
            ✓ No credit card required
          </p>
        </div>
      </form>
    `,
    confirmText: 'Start Free',
    onConfirm: async () => {
      const email = document.getElementById('freeEmail').value.trim();
      const name = document.getElementById('freeName').value.trim();

      if (!Validation.email(email)) {
        toast.error('Please enter a valid email address');
        return;
      }

      if (!Validation.required(name)) {
        toast.error('Please enter your name');
        return;
      }

      try {
        const response = await API.subscribe(email, null, 'free', name);

        if (response.success) {
          Auth.setSession(response.sessionToken, response.user);
          goToDashboard('Welcome to Auralis AI! Redirecting to your dashboard...');
        } else {
          toast.error(response.message || 'Something went wrong. Please try again.');
        }
      } catch (error) {
        console.error('Free signup error:', error);
        toast.error('Unable to create account. Please check your connection and try again.');
      }
    }
  });
}

// ============================================
// PREMIUM PLAN SIGNUP WITH PAYSTACK
// ============================================

function handlePremiumPlan() {
  const amount = billingAmountGHS();

  new Modal({
    title: 'Subscribe to Premium',
    content: `
      <form id="premiumPlanForm">
        <div class="form-group">
          <label class="form-label" for="premiumEmail">Email Address *</label>
          <input
            type="email"
            id="premiumEmail"
            class="form-input"
            placeholder="your@email.com"
            required
          />
          <small style="color: var(--text-muted); font-size: var(--text-xs);">
            Already have a free account? Use the same email to upgrade it.
          </small>
        </div>

        <div class="form-group">
          <label class="form-label" for="premiumName">Full Name *</label>
          <input
            type="text"
            id="premiumName"
            class="form-input"
            placeholder="John Doe"
            required
          />
        </div>

        <div class="form-group">
          <label class="form-label" for="premiumPhone">Phone Number (for SMS) *</label>
          <input
            type="tel"
            id="premiumPhone"
            class="form-input"
            placeholder="+233 24 123 4567"
            required
          />
          <small style="color: var(--text-muted); font-size: var(--text-xs);">
            Ghana format: +233 or 0
          </small>
        </div>

        <div style="padding: var(--space-4); background: rgba(255, 184, 0, 0.1); border-radius: var(--radius-md); margin-top: var(--space-4); border: 1px solid rgba(255, 184, 0, 0.3);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
            <span style="font-weight: var(--font-semibold); color: var(--text-primary);">${billingLabel()}</span>
            <span style="font-size: var(--text-xl); font-weight: var(--font-bold); color: var(--color-gold);">GHS ${amount}</span>
          </div>
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            ✓ 3+ signals daily<br/>
            ✓ Email + SMS delivery<br/>
            ✓ Advanced AI insights<br/>
            ✓ Real-time notifications
          </p>
        </div>

        <p style="font-size: var(--text-xs); color: var(--text-muted); margin-top: var(--space-4); text-align: center;">
          Secure payment via Paystack • One-off payment, no automatic renewal
        </p>
      </form>
    `,
    confirmText: 'Pay with Paystack',
    onConfirm: () => {
      processPremiumPayment(amount);
    }
  });
}

function processPremiumPayment(amountGHS) {
  const email = document.getElementById('premiumEmail').value.trim();
  const name = document.getElementById('premiumName').value.trim();
  const phone = document.getElementById('premiumPhone').value.trim();

  if (!Validation.email(email)) {
    toast.error('Please enter a valid email address');
    return;
  }

  if (!Validation.required(name)) {
    toast.error('Please enter your name');
    return;
  }

  if (!Validation.phone(phone)) {
    toast.error('Please enter a valid Ghana phone number');
    return;
  }

  if (typeof PaystackPop === 'undefined') {
    toast.error('Payment system not loaded. Please refresh the page.');
    return;
  }

  const handler = PaystackPop.setup({
    key: CONFIG.paystackPublicKey,
    email: email,
    amount: amountGHS * 100, // pesewas
    currency: 'GHS',
    ref: 'AURALIS_' + Date.now() + '_' + Math.floor(Math.random() * 1000000000),
    metadata: {
      custom_fields: [
        { display_name: 'Name', variable_name: 'name', value: name },
        { display_name: 'Phone', variable_name: 'phone', value: phone },
        { display_name: 'Plan', variable_name: 'plan', value: 'premium_' + selectedBilling }
      ]
    },
    callback: function(response) {
      toast.info('Payment received. Verifying and setting up your account...');

      (async () => {
        try {
          // The backend verifies the reference with Paystack before granting Premium.
          const subscribeResponse = await API.subscribe(email, phone, 'premium', name, response.reference);

          if (subscribeResponse.success) {
            Auth.setSession(subscribeResponse.sessionToken, subscribeResponse.user);
            goToDashboard('Welcome to Premium! Redirecting to your dashboard...');
          } else {
            toast.error((subscribeResponse.message || 'Account setup failed.') +
              ' Contact support with reference: ' + response.reference);
          }
        } catch (error) {
          console.error('Premium signup error:', error);
          toast.error('Unable to verify payment. Contact support with reference: ' + response.reference);
        }
      })();
    },
    onClose: function() {
      toast.warning('Payment cancelled');
    }
  });

  handler.openIframe();
}

// Expose functions globally
window.handleFreePlan = handleFreePlan;
window.handlePremiumPlan = handlePremiumPlan;
