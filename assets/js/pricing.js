/**
 * Auralis AI - Pricing Page JavaScript
 *
 * Free: create the account, then log in with the emailed code.
 * Premium: same, then Paystack checkout (mobile money: one payment; card: renews). Premium is granted by the server only when Paystack's
 * signed webhook confirms the payment; this page never decides it.
 */

// Current billing period chosen with the toggle: 'monthly' | 'annual'
let selectedBilling = 'monthly';

function billingAmountGHS() {
  return selectedBilling === 'annual' ? CONFIG.premiumAnnualGHS : CONFIG.premiumPriceGHS;
}

function billingLabel() {
  return selectedBilling === 'annual' ? 'Premium Annual' : 'Premium Monthly';
}

document.addEventListener('DOMContentLoaded', () => {
  const billingToggle = document.getElementById('billingToggle');
  const premiumPrice = document.getElementById('premiumPrice');

  const showPrice = () => {
    if (!premiumPrice) return;
    premiumPrice.textContent = formatGHS(billingAmountGHS());
    premiumPrice.closest('.pricing-price').querySelector('.pricing-period').textContent =
      selectedBilling === 'annual' ? '/year' : '/month';
  };
  showPrice();

  if (billingToggle) {
    billingToggle.addEventListener('change', (e) => {
      selectedBilling = e.target.checked ? 'annual' : 'monthly';
      showPrice();
    });
  }

  // login.html links here with ?signup=free
  if (new URLSearchParams(window.location.search).get('signup') === 'free') handleFreePlan();
});

/** Account form shared by both plans. */
function accountFields(prefix, { phoneLabel, phoneRequired }) {
  return `
    <div class="form-group">
      <label class="form-label" for="${prefix}Email">Email Address *</label>
      <input type="email" id="${prefix}Email" class="form-input" placeholder="your@email.com" autocomplete="email" required />
      <small style="color: var(--text-muted); font-size: var(--text-xs);">
        Already have an account? Use the same email and we'll send you a login code.
      </small>
    </div>
    <div class="form-group">
      <label class="form-label" for="${prefix}Name">Full Name *</label>
      <input type="text" id="${prefix}Name" class="form-input" placeholder="Your name" autocomplete="name" required />
    </div>
    <div class="form-group">
      <label class="form-label" for="${prefix}Phone">${phoneLabel}${phoneRequired ? ' *' : ''}</label>
      <input type="tel" id="${prefix}Phone" class="form-input" placeholder="024 123 4567" autocomplete="tel" ${phoneRequired ? 'required' : ''} />
    </div>
    <p style="font-size: var(--text-xs); color: var(--text-muted); margin-top: var(--space-3);">
      By continuing you agree to our <a href="terms.html" target="_blank">Terms</a> and
      <a href="privacy.html" target="_blank">Privacy Policy</a>, and accept the
      <a href="risk-disclaimer.html" target="_blank">Risk Disclaimer</a>.
    </p>`;
}

/** Validates the form, creates the account (or emails a code to an existing one), goes to login. */
async function signupAndContinue(prefix, { phoneRequired, next }) {
  const email = document.getElementById(prefix + 'Email').value.trim();
  const name = document.getElementById(prefix + 'Name').value.trim();
  const phone = document.getElementById(prefix + 'Phone').value.trim();

  if (!Validation.email(email)) return toast.error('Please enter a valid email address'), false;
  if (!Validation.required(name)) return toast.error('Please enter your name'), false;
  if ((phoneRequired || phone) && !Validation.phone(phone)) {
    return toast.error('Please enter a valid mobile number, e.g. 024 123 4567'), false;
  }

  try {
    const r = await API.signup(email, name, phone);
    if (!r.success) return toast.error(r.message), false;
    const q = new URLSearchParams({ email, sent: '1', ...(next ? { next } : {}) });
    window.location.href = `login.html?${q}`;
    return true;
  } catch (error) {
    console.error('Signup error:', error);
    toast.error('Unable to reach Auralis AI. Please check your connection and try again.');
    return false;
  }
}

// ============================================
// FREE PLAN
// ============================================

function handleFreePlan() {
  if (Auth.isAuthenticated()) {
    window.location.href = 'dashboard.html';
    return;
  }

  new Modal({
    title: 'Start Your Free Plan',
    content: `
      <form id="freePlanForm" onsubmit="return false">
        ${accountFields('free', { phoneLabel: 'Phone Number (optional)', phoneRequired: false })}
        <div style="padding: var(--space-4); background: var(--bg-elevated); border-radius: var(--radius-md); margin-top: var(--space-4);">
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            ✓ First signal of each day by email<br/>
            ✓ Trading tips<br/>
            ✓ No card required
          </p>
        </div>
      </form>
    `,
    confirmText: 'Start Free',
    closeOnConfirm: false,
    onConfirm: () => signupAndContinue('free', { phoneRequired: false })
  });
}

// ============================================
// PREMIUM PLAN (Paystack)
// ============================================

function handlePremiumPlan() {
  const amount = formatGHS(billingAmountGHS());
  const summary = `
    <div style="padding: var(--space-4); background: rgba(255, 184, 0, 0.1); border-radius: var(--radius-md); margin-top: var(--space-4); border: 1px solid rgba(255, 184, 0, 0.3);">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
        <span style="font-weight: var(--font-semibold); color: var(--text-primary);">${billingLabel()}</span>
        <span style="font-size: var(--text-xl); font-weight: var(--font-bold); color: var(--color-gold);">GHS ${amount}</span>
      </div>
      <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
        ✓ Every signal and tip, as soon as it's found<br/>
        ✓ Email + SMS delivery<br/>
        ✓ Full signal history
      </p>
    </div>
    ${paymentMethodChoice('payMethod', selectedBilling)}
    <p style="font-size: var(--text-xs); color: var(--text-muted); margin-top: var(--space-3); text-align: center;">
      Secure payment via Paystack
    </p>`;
  const chosenMethod = () => document.querySelector('input[name="payMethod"]:checked')?.value || 'mobile_money';

  // Logged in: straight to payment.
  if (Auth.isAuthenticated()) {
    new Modal({
      title: 'Subscribe to Premium',
      content: summary,
      confirmText: 'Pay with Paystack',
      closeOnConfirm: false,
      onConfirm: () => startCheckout(selectedBilling, chosenMethod())
    });
    return;
  }

  new Modal({
    title: 'Subscribe to Premium',
    content: `
      <form id="premiumPlanForm" onsubmit="return false">
        ${accountFields('premium', { phoneLabel: 'Mobile Number (for SMS signals)', phoneRequired: true })}
        ${summary}
      </form>
    `,
    confirmText: 'Continue',
    closeOnConfirm: false,
    onConfirm: () => signupAndContinue('premium', { phoneRequired: true, next: `premium-${selectedBilling}-${chosenMethod()}` })
  });
}

window.handleFreePlan = handleFreePlan;
window.handlePremiumPlan = handlePremiumPlan;
