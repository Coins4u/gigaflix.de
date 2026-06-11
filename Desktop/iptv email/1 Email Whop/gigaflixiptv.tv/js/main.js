// Merged main.js from pricing-links.js and plex-main.js

/**
 * Part 1: Pricing Links Configuration
 */
// Global pricing configuration used by pricing-links.js
window.GIGA_PRICING_DEFAULT = {
  // Use list to map by DOM order across all pricing buttons on each homepage
  list: [
    'https://apollogt.vip/api/pay-a?tier=1',
    'https://apollogt.vip/api/pay-a?tier=3',
    'https://apollogt.vip/api/pay-a?tier=5',
    'https://apollogt.vip/api/pay-a?tier=7',

    'https://apollogt.vip/api/pay-a?tier=2',
    'https://apollogt.vip/api/pay-a?tier=4',
    'https://apollogt.vip/api/pay-a?tier=6',
    'https://apollogt.vip/api/pay-a?tier=8',

  ]
};

(function () {
  function updatePricingLinks(config) {
    if (!config || typeof config !== 'object') return;

    // Accept either direct mapping or namespaced under plans
    var plans = config.plans || config;
    // Also accept an ordered list to map by DOM order
    var list = Array.isArray(config.list) ? config.list : null;

    var selectors = [
      '.pricing__card__cta a.button',
      '.pricing__card__cta a',
      '.pricing a.button',
      '.pricing-card .btn',
      'a[data-plan]'
    ];

    var allButtons = [];
    selectors.forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el) {
        if (allButtons.indexOf(el) === -1) { allButtons.push(el); }
      });
    });

    allButtons.forEach(function (anchor, index) {
      // If a list is provided, map by index first
      if (list && list[index]) {
        anchor.setAttribute('href', list[index]);
        anchor.setAttribute('rel', 'noreferrer');
        return;
      }

      var key = (anchor.getAttribute('data-plan') || '').toLowerCase().trim();
      if (!key) {
        // Try to infer from nearby price text or position order
        var card = anchor.closest('.pricing__card');
        if (card) {
          var priceEl = card.querySelector('.pricing__card__price__discounted, .pricing__card__price');
          var text = priceEl ? priceEl.textContent : '';
          if (/\b1\s*(m|month|mo)/i.test(text)) key = '1m';
          else if (/\b3\s*(m|month|mo)/i.test(text)) key = '3m';
          else if (/\b6\s*(m|month|mo)/i.test(text)) key = '6m';
          else if (/\b1\s*(y|year)/i.test(text)) key = '12m';
        }
        if (!key) {
          // Fallback to DOM order within pricing section (left to right)
          var cards = Array.prototype.slice.call((anchor.closest('.pricing') || document).querySelectorAll('.pricing__card__cta a'));
          var idx = cards.indexOf(anchor);
          if (idx === 0) key = '1m';
          else if (idx === 1) key = '3m';
          else if (idx === 2) key = '6m';
          else if (idx === 3) key = '12m';
          // For more than four buttons, allow index-based mapping via numeric keys
          else key = String(idx);
        }
      }

      var url = null;
      if (plans) {
        url = plans[key] || plans[key.replace('months', 'm')] || plans[key.replace('month', 'm')] || null;
        // If key is numeric index, allow mapping like plans['4'] or plans[4]
        if (url == null && /^\d+$/.test(key)) {
          url = plans[key] || plans[parseInt(key, 10)] || null;
        }
      }
      if (url) {
        anchor.setAttribute('href', url);
        anchor.setAttribute('rel', 'noopener noreferrer');
        anchor.setAttribute('referrerpolicy', 'no-referrer');

      }
    });
  }

  // Expose a global to configure per locale/page
  window.GIGA_PRICING = window.GIGA_PRICING || {};
  window.GIGA_PRICING.updateLinks = updatePricingLinks;

  // Auto-apply if a global default is present
  if (window.GIGA_PRICING_DEFAULT && typeof window.GIGA_PRICING_DEFAULT === 'object') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { updatePricingLinks(window.GIGA_PRICING_DEFAULT); });
    } else {
      updatePricingLinks(window.GIGA_PRICING_DEFAULT);
    }
  }
})();

/**
 * Part 2: Main UI Interaction (Mobile Menu, Toggle, Smooth Scroll)
 */
document.addEventListener('DOMContentLoaded', function () {

  /**
   * Lead-capture modal for "Order Now"/"Buy Now"
   */
  const orderModal = document.getElementById('orderModal');
  const orderModalBackdrop = document.getElementById('orderModalBackdrop');
  const orderModalClose = document.getElementById('orderModalClose');
  const orderForm = document.getElementById('orderForm');
  const orderFormTier = document.getElementById('orderFormTier');
  const orderFormHint = document.getElementById('orderFormHint');
  const orderFormError = document.getElementById('orderFormError');
  const orderFormSuccess = document.getElementById('orderFormSuccess');
  const orderFormSubmit = document.getElementById('orderFormSubmit');

  const state = {
    tierName: null,
    price: null,
    serverType: null,
    sellAppLink: null,
    packageDetails: []
  };

  function escapeText(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function openOrderModal(nextState) {
    if (!orderModal || !orderModalBackdrop) return;
    Object.assign(state, nextState);

    if (orderFormTier) {
      const tierText = [state.serverType, state.tierName].filter(Boolean).join(' - ');
      orderFormTier.textContent = tierText || 'Selected Package';
    }
    if (orderFormHint) {
      const details = [];
      if (state.price) details.push(`Price: ${state.price}`);
      if (state.packageDetails && state.packageDetails.length) {
        details.push(`Includes: ${state.packageDetails.slice(0, 4).join(' • ')}`);
      }
      orderFormHint.textContent = details.join(' — ');
    }

    if (orderFormError) orderFormError.textContent = '';
    if (orderFormSuccess) orderFormSuccess.innerHTML = '';
    if (orderForm) orderForm.reset();
    if (orderFormSubmit) orderFormSubmit.disabled = false;

    orderModalBackdrop.classList.add('active');
    orderModal.classList.add('active');
    document.body.classList.add('modal-open');
    const firstField = orderForm?.querySelector('input, select, button');
    if (firstField) firstField.focus();
  }

  function closeOrderModal() {
    if (!orderModal || !orderModalBackdrop) return;
    orderModalBackdrop.classList.remove('active');
    orderModal.classList.remove('active');
    document.body.classList.remove('modal-open');
  }

  function isOrderButton(el) {
    // These buttons are translated across languages (Commander / Bestel Nu / etc).
    // We treat any .pricing-card .btn anchor as an order trigger.
    return !!el && (el.matches?.('.pricing-card .btn') || !!el.closest?.('.pricing-card'));
  }

  function getOrderContextFromButton(anchor) {
    const card = anchor.closest('.pricing-card');
    const tierName = card?.querySelector('.plan-name')?.textContent?.trim() || 'IPTV Package';
    const price = card?.querySelector('.plan-price')?.textContent?.trim() || '';
    const packageDetails = Array.from(card?.querySelectorAll('.pricing-features li') || [])
      .map(li => li.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const sellAppLink = (anchor.getAttribute('href') || '').trim();
    const serverType = anchor.closest('#premium-plans') ? 'Premium Server' : 'Standard Server';

    return { tierName, price, packageDetails, sellAppLink, serverType };
  }

  // Intercept pricing button clicks across all languages
  document.querySelectorAll('.pricing-card .btn').forEach(btn => {
    if (!isOrderButton(btn)) return;
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      openOrderModal(getOrderContextFromButton(btn));
    });
  });

  if (orderModalBackdrop) {
    orderModalBackdrop.addEventListener('click', (e) => {
      if (e.target === orderModalBackdrop) closeOrderModal();
    });
  }
  if (orderModalClose) orderModalClose.addEventListener('click', closeOrderModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && orderModal?.classList.contains('active')) closeOrderModal();
  });

  if (orderForm) {
    orderForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (orderFormError) orderFormError.textContent = '';
      if (orderFormSuccess) orderFormSuccess.innerHTML = '';
      const originalSubmitLabel = orderFormSubmit ? orderFormSubmit.textContent : '';
      if (orderFormSubmit) {
        orderFormSubmit.disabled = true;
        orderFormSubmit.classList.add('is-loading');
        orderFormSubmit.textContent = 'Sending...';
      }
      if (orderFormSuccess) {
        orderFormSuccess.innerHTML = `
          <div class="order-success order-loading">
            Sending your secure checkout link… please wait.
          </div>
        `;
      }

      const formData = new FormData(orderForm);
      const fullName = String(formData.get('fullName') || '').trim();
      const email = String(formData.get('email') || '').trim();
      const country = String(formData.get('country') || '').trim();

      try {
        const orderPayload = {
          fullName,
          email,
          country,
          tierName: [state.serverType, state.tierName].filter(Boolean).join(' - '),
          price: state.price,
          packageDetails: state.packageDetails,
          sellAppLink: state.sellAppLink
        };

        // Production: /send-order.php (web root) or /public/send-order.php (if the host exposes /public).
        // Local static preview: fallback to Node route.
        const endpoints = [
          '/send-order.php',
          '/public/send-order.php',
          '/api/send-orderlink',
        ];

        let lastError = null;
        for (const endpoint of endpoints) {
          try {
            const res = await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(orderPayload)
            });

            const payload = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error(payload?.error || 'Could not submit your order. Please try again.');
            }

            lastError = null;
            break;
          } catch (err) {
            lastError = err;
          }
        }

        if (lastError) throw lastError;

        if (orderFormSuccess) {
          orderFormSuccess.innerHTML = `
            <div class="order-success">
              Thank you, <strong>${escapeText(fullName)}</strong>. We have sent a secure payment link to your email
              <strong>${escapeText(email)}</strong>. Please check your inbox (and spam folder) to finalize your purchase.
            </div>
          `;
        }
      } catch (err) {
        if (orderFormError) orderFormError.textContent = err?.message || 'Something went wrong. Please try again.';
        if (orderFormSuccess) orderFormSuccess.innerHTML = '';
      } finally {
        if (orderFormSubmit) {
          orderFormSubmit.disabled = false;
          orderFormSubmit.classList.remove('is-loading');
          orderFormSubmit.textContent = originalSubmitLabel || 'submit order';
        }
      }
    });
  }

  // Mobile Menu Information
  const mobileToggle = document.querySelector('.mobile-toggle');
  const navLinks = document.querySelector('.nav-links');

  if (mobileToggle && navLinks) {
    mobileToggle.addEventListener('click', () => {
      navLinks.classList.toggle('active');
      const icon = mobileToggle.querySelector('i');
      if (!icon) return;
      if (navLinks.classList.contains('active')) {
        icon.classList.remove('fa-bars');
        icon.classList.add('fa-times');
      } else {
        icon.classList.remove('fa-times');
        icon.classList.add('fa-bars');
      }
    });
  }

  // Close mobile menu when link is clicked
  if (navLinks) {
    document.querySelectorAll('.nav-link').forEach(link => {
      link.addEventListener('click', () => {
        navLinks.classList.remove('active');
        const icon = mobileToggle?.querySelector('i');
        if (icon) {
          icon.classList.remove('fa-times');
          icon.classList.add('fa-bars');
        }
      });
    });
  }

  // Pricing Toggle Logic
  const toggleSwitch = document.querySelector('.toggle-switch');
  const standardLabel = document.querySelector('.toggle-label[data-plan="standard"]');
  const premiumLabel = document.querySelector('.toggle-label[data-plan="premium"]');
  const standardContainer = document.querySelector('#standard-plans');
  const premiumContainer = document.querySelector('#premium-plans');

  if (toggleSwitch && standardLabel && premiumLabel && standardContainer && premiumContainer) {

    function switchPlan(plan) {
      if (plan === 'premium') {
        toggleSwitch.classList.add('premium');
        standardLabel.classList.remove('active');
        premiumLabel.classList.add('active');

        standardContainer.classList.remove('active');
        premiumContainer.classList.add('active');
      } else {
        toggleSwitch.classList.remove('premium');
        premiumLabel.classList.remove('active');
        standardLabel.classList.add('active');

        premiumContainer.classList.remove('active');
        standardContainer.classList.add('active');
      }
    }

    toggleSwitch.addEventListener('click', () => {
      const isPremium = toggleSwitch.classList.contains('premium');
      switchPlan(isPremium ? 'standard' : 'premium');
    });

    standardLabel.addEventListener('click', () => switchPlan('standard'));
    premiumLabel.addEventListener('click', () => switchPlan('premium'));
  }

  // Smooth Scroll for Anchors
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
      const href = this.getAttribute('href');
      if (href && href.startsWith('#') && href.length > 1) {
        e.preventDefault();
        const target = document.querySelector(href);
        if (target) {
          target.scrollIntoView({
            behavior: 'smooth'
          });
        }
      }
    });
  });

});

function initSwipers() {
  if (typeof window.Swiper === 'undefined') return;

  if (document.querySelector('.nassr-swiper')) {
    new window.Swiper('.nassr-swiper', {
      slidesPerView: 4.2,
      spaceBetween: 20,
      loop: true,
      pagination: {
        el: '.swiper-pagination',
        clickable: true,
      },
      navigation: {
        nextEl: '.swiper-button-next',
        prevEl: '.swiper-button-prev',
      },
      breakpoints: {
        320: {
          slidesPerView: 1.6,
          spaceBetween: 15
        },
        468: {
          slidesPerView: 2.4,
          spaceBetween: 15
        },
        768: {
          slidesPerView: 3.4,
          spaceBetween: 15
        },
        1024: {
          slidesPerView: 4.4,
          spaceBetween: 20
        }
      }
    });
  }

  // Pricing section
  if (document.querySelector('.pricing-swiper')) {
    new window.Swiper('.pricing-swiper', {
      slidesPerView: 4,
      spaceBetween: 20,
      loop: false,
      autoplay: false,
      breakpoints: {
        320: {
          slidesPerView: 1.5,
          spaceBetween: 15
        },
        700: {
          slidesPerView: 2.5,
          spaceBetween: 15
        },
        900: {
          slidesPerView: 3.3,
          spaceBetween: 15
        },
        1076: {
          slidesPerView: 4,
          spaceBetween: 20
        }
      }
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSwipers);
} else {
  initSwipers();
}