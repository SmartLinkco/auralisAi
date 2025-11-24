/**
 * Auralis AI - Pricing Page JavaScript
 * Handles subscription plans and Paystack payment integration
 */

// Billing toggle functionality
document.addEventListener('DOMContentLoaded', () => {
  const billingToggle = document.getElementById('billingToggle');
  const premiumPrice = document.getElementById('premiumPrice');
  
  if (billingToggle && premiumPrice) {
    billingToggle.addEventListener('change', (e) => {
      if (e.target.checked) {
        // Annual billing (20% discount)
        const annualPrice = Math.floor(CONFIG.premiumPriceGHS * 12 * 0.8);
        premiumPrice.textContent = annualPrice;
        premiumPrice.closest('.pricing-price').querySelector('.pricing-period').textContent = '/year';
      } else {
        // Monthly billing
        premiumPrice.textContent = CONFIG.premiumPriceGHS;
        premiumPrice.closest('.pricing-price').querySelector('.pricing-period').textContent = '/month';
      }
    });
  }
});

// ============================================
// FREE PLAN SIGNUP
// ============================================

function handleFreePlan() {
  const modal = new Modal({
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
      const form = document.getElementById('freePlanForm');
      const email = document.getElementById('freeEmail').value;
      const name = document.getElementById('freeName').value;
      
      // Validation
      if (!Validation.email(email)) {
        toast.error('Please enter a valid email address');
        return;
      }
      
      if (!Validation.required(name)) {
        toast.error('Please enter your name');
        return;
      }
      
      try {
        // Call API to create free account
        const response = await API.subscribe(email, null, 'free', name);
        
        if (response.success) {
          // Store user data
          Auth.setCurrentUser({
            id: response.userId,
            email: email,
            name: name,
            plan: 'free',
            createdAt: new Date().toISOString()
          });
          
          toast.success('Welcome to Auralis AI! Redirecting to your dashboard...');
          
          setTimeout(() => {
            window.location.href = 'dashboard.html';
          }, 2000);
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
  const modal = new Modal({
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
            <span style="font-weight: var(--font-semibold); color: var(--text-primary);">Premium Monthly</span>
            <span style="font-size: var(--text-xl); font-weight: var(--font-bold); color: var(--color-gold);">GHS ${CONFIG.premiumPriceGHS}</span>
          </div>
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            ✓ 3+ signals daily<br/>
            ✓ Email + SMS delivery<br/>
            ✓ Advanced AI insights<br/>
            ✓ Real-time notifications
          </p>
        </div>
        
        <p style="font-size: var(--text-xs); color: var(--text-muted); margin-top: var(--space-4); text-align: center;">
          Secure payment via Paystack • Cancel anytime
        </p>
      </form>
    `,
    confirmText: 'Pay with Paystack',
    onConfirm: () => {
      processPremiumPayment();
    }
  });
}

async function processPremiumPayment() {
  const email = document.getElementById('premiumEmail').value;
  const name = document.getElementById('premiumName').value;
  const phone = document.getElementById('premiumPhone').value;
  
  // Validation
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
  
  // Initialize Paystack payment
  const handler = PaystackPop.setup({
    key: CONFIG.paystackPublicKey,
    email: email,
    amount: CONFIG.premiumPriceGHS * 100, // Amount in pesewas
    currency: 'GHS',
    ref: 'AURALIS_' + Math.floor((Math.random() * 1000000000) + 1), // Generate unique reference
    metadata: {
      custom_fields: [
        {
          display_name: "Name",
          variable_name: "name",
          value: name
        },
        {
          display_name: "Phone",
          variable_name: "phone",
          value: phone
        },
        {
          display_name: "Plan",
          variable_name: "plan",
          value: "premium"
        }
      ]
    },
    callback: function(response) {
      // Payment successful
      toast.success('Payment successful! Setting up your premium account...');
      
      // Handle async operations
      (async () => {
        try {
          // Verify payment on backend
          const verifyResponse = await API.verifyPayment(response.reference);
        
          if (verifyResponse.success) {
            // Create premium account
            const subscribeResponse = await API.subscribe(email, phone, 'premium', name);
          
          if (subscribeResponse.success) {
            // Store user data
            Auth.setCurrentUser({
              id: subscribeResponse.userId,
              email: email,
              name: name,
              phone: phone,
              plan: 'premium',
              paymentReference: response.reference,
              createdAt: new Date().toISOString()
            });
            
            toast.success('Welcome to Premium! Redirecting to your dashboard...');
            
            setTimeout(() => {
              window.location.href = 'dashboard.html';
            }, 2000);
          } else {
            toast.error('Payment verified but account creation failed. Contact support.');
          }
        } else {
          toast.error('Payment verification failed. Contact support with reference: ' + response.reference);
        }
        } catch (error) {
          console.error('Payment verification error:', error);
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

// ============================================
// UPGRADE FROM FREE TO PREMIUM
// ============================================

function upgradeToPremium() {
  const user = Auth.getCurrentUser();
  
  if (!user) {
    toast.error('Please sign up first');
    return;
  }
  
  const modal = new Modal({
    title: 'Upgrade to Premium',
    content: `
      <div style="text-align: center; padding: var(--space-4);">
        <div style="margin-bottom: var(--space-6);">
          <div style="font-size: var(--text-4xl); font-weight: var(--font-extrabold); color: var(--color-gold);">
            GHS ${CONFIG.premiumPriceGHS}
          </div>
          <div style="color: var(--text-muted);">per month</div>
        </div>
        
        <div class="form-group" style="text-align: left;">
          <label class="form-label" for="upgradePhone">Phone Number (for SMS) *</label>
          <input 
            type="tel" 
            id="upgradePhone" 
            class="form-input" 
            placeholder="+233 24 123 4567"
            required
          />
        </div>
        
        <div style="padding: var(--space-4); background: var(--bg-elevated); border-radius: var(--radius-md); margin-top: var(--space-4); text-align: left;">
          <h4 style="margin-bottom: var(--space-3); font-size: var(--text-base);">What you'll get:</h4>
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            ✓ Upgrade from 1 to 3+ signals daily<br/>
            ✓ SMS notifications for instant alerts<br/>
            ✓ Advanced AI market insights<br/>
            ✓ Priority customer support<br/>
            ✓ Full analytics dashboard
          </p>
        </div>
      </div>
    `,
    confirmText: 'Upgrade Now',
    onConfirm: async () => {
      const phone = document.getElementById('upgradePhone').value;
      
      if (!Validation.phone(phone)) {
        toast.error('Please enter a valid Ghana phone number');
        return;
      }
      
      // Initialize Paystack for upgrade
      const handler = PaystackPop.setup({
        key: CONFIG.paystackPublicKey,
        email: user.email,
        amount: CONFIG.premiumPriceGHS * 100,
        currency: 'GHS',
        ref: 'AURALIS_UPGRADE_' + Math.floor((Math.random() * 1000000000) + 1),
        metadata: {
          custom_fields: [
            {
              display_name: "User ID",
              variable_name: "user_id",
              value: user.id
            },
            {
              display_name: "Phone",
              variable_name: "phone",
              value: phone
            },
            {
              display_name: "Action",
              variable_name: "action",
              value: "upgrade"
            }
          ]
        },
        callback: async function(response) {
          toast.success('Payment successful! Upgrading your account...');
          
          try {
            const upgradeResponse = await API.call('upgradeToPremium', {
              userId: user.id,
              phone: phone,
              paymentReference: response.reference
            });
            
            if (upgradeResponse.success) {
              // Update user data
              user.plan = 'premium';
              user.phone = phone;
              Auth.setCurrentUser(user);
              
              toast.success('Successfully upgraded to Premium!');
              
              setTimeout(() => {
                window.location.reload();
              }, 2000);
            } else {
              toast.error('Upgrade failed. Contact support with reference: ' + response.reference);
            }
          } catch (error) {
            console.error('Upgrade error:', error);
            toast.error('Unable to complete upgrade. Contact support.');
          }
        },
        onClose: function() {
          toast.warning('Upgrade cancelled');
        }
      });
      
      handler.openIframe();
    }
  });
}

// ============================================
// CANCEL SUBSCRIPTION
// ============================================

async function cancelSubscription() {
  const user = Auth.getCurrentUser();
  
  if (!user || user.plan === 'free') {
    toast.info('You are on the free plan');
    return;
  }
  
  const modal = new Modal({
    title: 'Cancel Premium Subscription',
    content: `
      <div style="padding: var(--space-4);">
        <p style="color: var(--text-secondary); margin-bottom: var(--space-4);">
          Are you sure you want to cancel your Premium subscription?
        </p>
        
        <div style="padding: var(--space-4); background: var(--bg-elevated); border-radius: var(--radius-md); border-left: 3px solid var(--color-warning);">
          <p style="font-size: var(--text-sm); color: var(--text-secondary); margin: 0;">
            • You'll continue to receive premium signals until the end of your billing period<br/>
            • After cancellation, you'll be moved to the Free plan<br/>
            • You can resubscribe at any time
          </p>
        </div>
      </div>
    `,
    confirmText: 'Yes, Cancel Subscription',
    cancelText: 'Keep Premium',
    onConfirm: async () => {
      try {
        const response = await API.call('cancelSubscription', {
          userId: user.id
        });
        
        if (response.success) {
          toast.success('Subscription cancelled. You can continue using Premium until ' + response.expiryDate);
          
          // Update user data
          user.subscriptionStatus = 'cancelled';
          user.expiryDate = response.expiryDate;
          Auth.setCurrentUser(user);
        } else {
          toast.error('Unable to cancel subscription. Please contact support.');
        }
      } catch (error) {
        console.error('Cancel subscription error:', error);
        toast.error('Unable to cancel subscription. Please try again.');
      }
    }
  });
}

// Expose functions globally
window.handleFreePlan = handleFreePlan;
window.handlePremiumPlan = handlePremiumPlan;
window.upgradeToPremium = upgradeToPremium;
window.cancelSubscription = cancelSubscription;
