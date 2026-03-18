/* CekDiskon — Content Script */

/* ─── Section A: Platform Selector Configs ───────────────────────────────── */

var SHOPEE_SELECTORS = {
  productContainer: '.product-detail, [data-sqe="page"]',
  currentPrice: '.pqTWkA, [class*="price"]',
  originalPrice: '.G27FPf, [class*="original-price"]',
  discountBadge: '.percent, [class*="discount"]',
  variantSelector: '.product-variation, [class*="variant"]',
  selectedVariant: '.product-variation--selected, [class*="variant"][class*="active"]',
  productTitle: '._2rQP1z, [class*="title"]',
  productImage: '.ZPN9uB img, [class*="product-image"] img',
  addToCartArea: '.shopee-button-solid, [class*="add-to-cart"]',
};

var TOKOPEDIA_SELECTORS = {
  productContainer: '[data-testid="pdpContainer"], .product-detail',
  currentPrice: '[data-testid="lblPDPDetailProductPrice"], .price',
  originalPrice: '[data-testid="lblPDPDetailOriginalPrice"], .original-price',
  discountBadge: '[data-testid="lblPDPDetailDiscountPercentage"], .discount-percentage',
  variantSelector: '[data-testid="pdpVariantSelector"], .variant-container',
  selectedVariant: '[data-testid="btnVariantSelected"], .variant-selected',
  productTitle: '[data-testid="lblPDPDetailProductName"], h1',
  productImage: '[data-testid="PDPImageMain"] img, .product-image img',
  addToCartArea: '[data-testid="btnPDPAddToCart"], .add-to-cart',
};

/* ─── Section B: Utility Functions ──────────────────────────────────────── */

function detectPlatform() {
  var host = window.location.hostname;
  if (host.includes('shopee.co.id')) return 'shopee';
  if (host.includes('tokopedia.com')) return 'tokopedia';
  return null;
}

function getSelectors() {
  var platform = detectPlatform();
  if (platform === 'shopee') return SHOPEE_SELECTORS;
  if (platform === 'tokopedia') return TOKOPEDIA_SELECTORS;
  return null;
}

function isProductPage() {
  var url = window.location.href;
  var platform = detectPlatform();
  if (platform === 'shopee') {
    return /shopee\.co\.id\/.*-i\.\d+\.\d+/.test(url);
  }
  if (platform === 'tokopedia') {
    var path = window.location.pathname;
    var segments = path.split('/').filter(Boolean);
    var excludedPaths = ['cart', 'login', 'register', 'search', 'discovery', 'toplists', 'p', 'promo', 'about', 'help', 'settings', 'order-list', 'wishlist', 'review', 'notification'];
    return segments.length >= 2 && !excludedPaths.includes(segments[0]);
  }
  return false;
}

function extractProductId() {
  var platform = detectPlatform();
  if (platform === 'shopee') {
    var match = window.location.href.match(/-i\.(\d+\.\d+)/);
    return match ? match[1] : null;
  }
  if (platform === 'tokopedia') {
    // Try __NEXT_DATA__ first for stable numeric ID
    try {
      var nextDataEl = document.getElementById('__NEXT_DATA__');
      if (nextDataEl) {
        var data = JSON.parse(nextDataEl.textContent);
        var productId = (data.props && data.props.pageProps && data.props.pageProps.productDetail && data.props.pageProps.productDetail.id) ||
                       (data.props && data.props.pageProps && data.props.pageProps.basicData && data.props.pageProps.basicData.id);
        if (productId) return String(productId);
      }
    } catch (e) { /* fallback to URL */ }
    // Fallback: store/slug from URL
    var path = window.location.pathname;
    var segments = path.split('/').filter(Boolean);
    if (segments.length >= 2) return segments[0] + '/' + segments[1];
    return null;
  }
  return null;
}

function parseRupiahPrice(text) {
  var match = text.match(/Rp\s?([\d.,]+)/);
  if (!match) return null;
  var numStr = match[1].replace(/[.,]/g, '');
  var price = parseInt(numStr, 10);
  if (isNaN(price) || price < 100 || price > 100000000000) return null;
  return price;
}

function formatRupiah(price) {
  return 'Rp ' + price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function normalizeVariantKey(text) {
  if (!text || text.trim() === '') return 'default';
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function getSelectedVariant() {
  var selectors = getSelectors();
  if (!selectors) return 'default';
  var selected = document.querySelector(selectors.selectedVariant);
  if (selected) return selected.textContent.trim();
  var variantArea = document.querySelector(selectors.variantSelector);
  if (!variantArea) return 'default';
  return 'default';
}

/* ─── Section C: Price Scraping ──────────────────────────────────────────── */

function scrapePriceData() {
  var selectors = getSelectors();
  if (!selectors) return null;

  // Current price (required) — try multiple strategies
  var currentPrice = null;
  var priceEl = null;

  // Strategy 1: Use platform selectors
  priceEl = document.querySelector(selectors.currentPrice);
  if (priceEl) {
    currentPrice = parseRupiahPrice(priceEl.textContent);
  }

  // Strategy 2: Scan product container with regex
  if (!currentPrice) {
    var container = document.querySelector(selectors.productContainer);
    if (container) {
      var matches = container.textContent.match(/Rp\s?[\d.,]+/g);
      if (matches) {
        for (var i = 0; i < matches.length; i++) {
          var parsed = parseRupiahPrice(matches[i]);
          if (parsed) { currentPrice = parsed; break; }
        }
      }
    }
  }

  // Strategy 3: Scan entire page with regex (last resort — Tokopedia/Shopee DOM changes frequently)
  if (!currentPrice) {
    var bodyMatches = document.body.textContent.match(/Rp\s?[\d.,]+/g);
    if (bodyMatches) {
      for (var j = 0; j < bodyMatches.length; j++) {
        var bodyParsed = parseRupiahPrice(bodyMatches[j]);
        if (bodyParsed) { currentPrice = bodyParsed; break; }
      }
    }
  }

  if (!currentPrice) return null;

  // Original/crossed-out price (optional)
  var origPrice = null;
  var origEl = document.querySelector(selectors.originalPrice);
  if (origEl) origPrice = parseRupiahPrice(origEl.textContent);

  // Product title — try selectors, then page title
  var productTitle = '';
  var titleEl = document.querySelector(selectors.productTitle);
  if (titleEl) productTitle = titleEl.textContent.trim();
  if (!productTitle) {
    // Try common heading patterns
    var h1 = document.querySelector('h1');
    if (h1) productTitle = h1.textContent.trim();
  }
  if (!productTitle) productTitle = document.title.split(' - ')[0].split(' | ')[0] || 'Unknown Product';

  // Product image — try selectors, then first large image on page
  var productImage = '';
  var imageEl = document.querySelector(selectors.productImage);
  if (imageEl) productImage = imageEl.src || imageEl.getAttribute('data-src') || '';
  if (!productImage) {
    // Try to find the main product image by looking for large images
    var allImages = document.querySelectorAll('img[src*="images.tokopedia"], img[src*="cf.shopee"]');
    if (allImages.length > 0) {
      productImage = allImages[0].src || '';
    }
  }

  // Selected variant
  var selectedVariant = getSelectedVariant();

  return {
    price: currentPrice,
    originalPrice: origPrice,
    title: productTitle,
    image: productImage,
    variant: normalizeVariantKey(selectedVariant),
    hasDiscount: origPrice !== null && origPrice > currentPrice,
  };
}

/* ─── Section D: State Variables ────────────────────────────────────────── */

var currentUrl = '';
var currentPlatform = null;
var variantObserver = null;
var urlPollInterval = null;
var initTimeout = null;
var isEnabled = true;
var hasSeenFirstRun = false;
var priceHistory = {};
var lastVisitData = {};

/* ─── Section E: SPA Navigation ─────────────────────────────────────────── */

function startUrlPolling() {
  if (urlPollInterval) return;
  currentUrl = window.location.href;
  urlPollInterval = setInterval(function() {
    if (window.location.href !== currentUrl) {
      currentUrl = window.location.href;
      onUrlChange();
    }
  }, 500);
  window.addEventListener('popstate', onUrlChange);
}

function stopUrlPolling() {
  if (urlPollInterval) {
    clearInterval(urlPollInterval);
    urlPollInterval = null;
  }
  window.removeEventListener('popstate', onUrlChange);
}

function onUrlChange() {
  currentUrl = window.location.href;
  teardownProductPage();
  initTimeout = setTimeout(function() {
    initTimeout = null;
    if (isProductPage()) {
      initProductPage();
    }
  }, 1000);
}

/* ─── Section F: Teardown ───────────────────────────────────────────────── */

function teardownProductPage() {
  if (initTimeout) {
    clearTimeout(initTimeout);
    initTimeout = null;
  }
  document.querySelectorAll('.cd-badge, .cd-chart-container, .cd-watch-btn, .cd-price-change, .cd-first-run-tooltip, .cd-tracking-msg').forEach(function(el) {
    el.remove();
  });
  if (variantObserver) {
    variantObserver.disconnect();
    variantObserver = null;
  }
}

/* ─── Section G: initProductPage ────────────────────────────────────────── */

function initProductPage() {
  var platform = detectPlatform();
  var productId = extractProductId();

  // 1. Scrape price data — if null, warn and send degradation badge
  var priceData = scrapePriceData();

  if (!priceData) {
    console.warn('[CekDiskon] Could not scrape price data on', window.location.href);
    chrome.runtime.sendMessage({ type: 'SET_BADGE', text: '!', color: '#E53935' }, function() {
      if (chrome.runtime.lastError) { /* suppress */ }
    });
    return;
  }

  // 2. Build storage key: platform + ':' + productId + ':' + variant
  var variant = priceData.variant;
  var storageKey = platform + ':' + productId + ':' + variant;

  // 3. Send PRICE_RECORDED message to background
  chrome.runtime.sendMessage({
    type: 'PRICE_RECORDED',
    platform: platform,
    productId: productId,
    variant: variant,
    price: priceData.price,
    originalPrice: priceData.originalPrice,
    title: priceData.title,
    image: priceData.image,
    url: window.location.href,
  }, function(response) {
    if (chrome.runtime.lastError) { /* suppress */ }
  });

  // 4. Load fresh price history from chrome.storage.local for this key
  chrome.storage.local.get({ prices: {}, lastVisit: {} }, function(state) {
    if (chrome.runtime.lastError) { /* suppress */ }
    var keyHistory = (state.prices && state.prices[storageKey]) || [];
    priceHistory[storageKey] = keyHistory;
    lastVisitData[storageKey] = (state.lastVisit && state.lastVisit[storageKey]) || null;

    // ── Task 5: inject discount analysis badge ────────────────────────────
    var result = analyzeDiscount(priceData, keyHistory);
    injectDiscountBadge(result);

    // ── Task 5: inject price chart ────────────────────────────────────────
    injectPriceChart(keyHistory, priceData.variant);

    // ── Task 6: inject watch button ───────────────────────────────────────
    injectWatchButton(priceData, platform, productId, priceData.variant);

    // ── Task 6: inject price change indicator ─────────────────────────────
    injectPriceChangeIndicator(priceData.price, storageKey);

    // 6. Show first-run tooltip if user hasn't seen it yet
    if (!hasSeenFirstRun) {
      showFirstRunTooltip();
    }

    // 7. Observe variant changes
    observeVariantChanges();
  });
}

/* ─── Section H: Variant Change Observer ────────────────────────────────── */

function observeVariantChanges() {
  var selectors = getSelectors();
  if (!selectors) return;
  var variantArea = document.querySelector(selectors.variantSelector);
  if (!variantArea) return;

  var debounceTimer = null;
  variantObserver = new MutationObserver(function(mutations, observer) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function() {
      // Only act if this observer is still the active one
      if (variantObserver !== observer) return;
      teardownProductPage();
      initProductPage();
    }, 300);
  });
  variantObserver.observe(variantArea, { childList: true, subtree: true, attributes: true });
}

/* ─── Section K: First-Run Tooltip ──────────────────────────────────────── */

function showFirstRunTooltip() {
  if (hasSeenFirstRun) return;
  var tooltip = document.createElement('div');
  tooltip.className = 'cd-first-run-tooltip';
  tooltip.setAttribute('role', 'alert');
  var message = document.createElement('p');
  message.textContent = 'CekDiskon aktif! Kami akan melacak harga produk ini dan memperingatkan Anda tentang diskon palsu. Klik ikon ekstensi untuk melihat daftar pantau.';
  message.style.margin = '0';
  tooltip.appendChild(message);
  var dismissBtn = document.createElement('button');
  dismissBtn.textContent = 'Mengerti';
  dismissBtn.addEventListener('click', function() { tooltip.remove(); });
  tooltip.appendChild(dismissBtn);
  document.body.appendChild(tooltip);
  chrome.storage.local.set({ hasSeenFirstRun: true });
  hasSeenFirstRun = true;
}

/* ─── Section I: Message Handler ────────────────────────────────────────── */

function handleMessage(message, sender, sendResponse) {
  if (message.type === 'GET_PAGE_STATUS') {
    if (!isProductPage()) {
      sendResponse({ status: 'not_on_product' });
      return true;
    }
    var priceData = scrapePriceData();
    sendResponse({
      status: 'on_product',
      hasData: priceData !== null,
      platform: detectPlatform(),
    });
    return true;
  }
  if (message.type === 'TOGGLE_EXTENSION') {
    isEnabled = message.enabled;
    if (!isEnabled) {
      teardownProductPage();
    } else if (isProductPage()) {
      initProductPage();
    }
    sendResponse({ success: true });
    return true;
  }
  return true;
}

/* ─── Section L: Discount Analysis ─────────────────────────────────────── */

function analyzeDiscount(priceData, history) {
  // No discount displayed — don't show badge
  if (!priceData.hasDiscount) return null;

  // Insufficient data (<7 unique dates)
  var uniqueDates = {};
  history.forEach(function(e) { uniqueDates[e.date] = true; });
  if (Object.keys(uniqueDates).length < 7) return 'neutral';

  // Calculate average and lowest tracked price
  var sum = 0;
  var lowest = Infinity;
  history.forEach(function(e) { sum += e.price; if (e.price < lowest) lowest = e.price; });
  var avg = sum / history.length;

  // Fake: current "sale" price >= average
  if (priceData.price >= avg) return 'fake';

  // Fake: original price was never the actual selling price (if 14+ days of data)
  if (history.length >= 14) {
    var originalEverSold = history.some(function(e) {
      return Math.abs(e.price - priceData.originalPrice) / priceData.originalPrice < 0.05;
    });
    if (!originalEverSold) return 'fake';
  }

  // Real: price below lowest tracked or below 90% of average
  if (priceData.price < lowest || priceData.price < avg * 0.9) return 'real';

  return 'neutral';
}

/* ─── Section M: UI Insertion Helpers ───────────────────────────────────── */

// Find a DOM element near the price to use as an anchor for injecting UI
function findPriceAnchor() {
  var selectors = getSelectors();
  // Try selector first
  var el = document.querySelector(selectors.currentPrice);
  if (el) return el;
  // Fallback: find any element containing "Rp" text that looks like a price
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
  while (walker.nextNode()) {
    var text = walker.currentNode.textContent;
    if (/Rp\s?[\d.,]{4,}/.test(text)) {
      var parent = walker.currentNode.parentElement;
      if (parent && parent.offsetHeight > 0 && parent.offsetHeight < 100) {
        return parent;
      }
    }
  }
  return null;
}

// Find a place to insert the watch button
function findInsertionPoint() {
  var selectors = getSelectors();
  var addToCart = document.querySelector(selectors.addToCartArea);
  if (addToCart) return { target: addToCart.parentElement, ref: addToCart.nextSibling };
  var container = document.querySelector(selectors.productContainer);
  if (container) return { target: container, ref: null };
  // Fallback: insert after the price anchor
  var anchor = findPriceAnchor();
  if (anchor && anchor.parentElement) return { target: anchor.parentElement, ref: null };
  return null;
}

/* ─── Badge Injection ──────────────────────────────────────────────────── */

function injectDiscountBadge(result) {
  if (!result) return;
  var priceEl = findPriceAnchor();
  if (!priceEl) return;

  var badge = document.createElement('span');
  badge.className = 'cd-badge';

  if (result === 'real') {
    badge.classList.add('cd-badge--real');
    badge.textContent = 'Diskon Asli \u2713';
    badge.setAttribute('aria-label', 'Diskon Asli');
  } else if (result === 'fake') {
    badge.classList.add('cd-badge--fake');
    badge.textContent = 'Diskon Palsu \u2717';
    badge.setAttribute('aria-label', 'Diskon Palsu');
  } else {
    badge.classList.add('cd-badge--neutral');
    badge.textContent = 'Belum Cukup Data';
    badge.setAttribute('aria-label', 'Belum Cukup Data');
  }

  priceEl.parentElement.insertBefore(badge, priceEl.nextSibling);

  // Notify background about fake discount for badge + stats
  if (result === 'fake') {
    chrome.runtime.sendMessage({
      type: 'FAKE_DISCOUNT_DETECTED',
      productId: extractProductId(),
      platform: detectPlatform(),
    }, function() { if (chrome.runtime.lastError) { /* suppress */ } });
  }
}

/* ─── Section N: Price Change Indicator ─────────────────────────────────── */

function injectPriceChangeIndicator(currentPrice, storageKey) {
  var lastVisit = lastVisitData[storageKey];
  if (!lastVisit) return;
  var diff = currentPrice - lastVisit.price;
  if (diff === 0) return;

  var priceEl = findPriceAnchor();
  if (!priceEl) return;

  var indicator = document.createElement('span');
  indicator.className = 'cd-price-change';
  if (diff < 0) {
    indicator.classList.add('cd-price-change--down');
    indicator.textContent = '\u2193 ' + formatRupiah(Math.abs(diff)) + ' dari kunjungan terakhir';
  } else {
    indicator.classList.add('cd-price-change--up');
    indicator.textContent = '\u2191 ' + formatRupiah(diff) + ' dari kunjungan terakhir';
  }
  priceEl.parentElement.appendChild(indicator);
}

/* ─── Section O: Watch Button ────────────────────────────────────────────── */

function injectWatchButton(priceData, platform, productId, variant) {
  var insertion = findInsertionPoint();
  if (!insertion) return;

  var btn = document.createElement('button');
  btn.className = 'cd-watch-btn';
  var fullProductId = platform + ':' + productId;

  chrome.storage.local.get({ watchlist: [] }, function(state) {
    var isWatched = state.watchlist.some(function(item) {
      return item.productId === fullProductId && item.variant === variant;
    });

    if (isWatched) {
      btn.classList.add('cd-watch-btn--active');
      btn.textContent = 'Dipantau \u2713';
    } else {
      btn.textContent = '\uD83D\uDC41 Pantau Harga';
    }

    btn.addEventListener('click', function() {
      if (btn.classList.contains('cd-watch-btn--active')) {
        chrome.runtime.sendMessage({
          type: 'WATCHLIST_REMOVE',
          productId: fullProductId,
          variant: variant,
        }, function() {
          if (chrome.runtime.lastError) return;
          btn.classList.remove('cd-watch-btn--active');
          btn.textContent = '\uD83D\uDC41 Pantau Harga';
        });
      } else {
        chrome.runtime.sendMessage({
          type: 'WATCHLIST_ADD',
          productId: fullProductId,
          platform: platform,
          name: priceData.title,
          image: priceData.image,
          url: window.location.href,
          addedPrice: priceData.price,
          variant: variant,
        }, function(response) {
          if (chrome.runtime.lastError) return;
          if (response && response.success) {
            btn.classList.add('cd-watch-btn--active');
            btn.textContent = 'Dipantau \u2713';
          } else if (response && response.error === 'limit') {
            btn.textContent = 'Maks 50 produk';
            setTimeout(function() { btn.textContent = '\uD83D\uDC41 Pantau Harga'; }, 2000);
          }
        });
      }
    });

    if (insertion.ref) {
      insertion.target.insertBefore(btn, insertion.ref);
    } else {
      insertion.target.appendChild(btn);
    }
  });
}

/* ─── Section P: Price History Chart ────────────────────────────────────── */

function injectPriceChart(history, currentVariant) {
  if (!history || history.length < 2) {
    var msg = document.createElement('div');
    msg.className = 'cd-tracking-msg';
    msg.textContent = 'Mulai melacak harga...';
    var anchor = findPriceAnchor();
    if (anchor && anchor.parentElement) {
      anchor.parentElement.appendChild(msg);
    }
    return;
  }

  var container = document.createElement('div');
  container.className = 'cd-chart-container';

  var toggle = document.createElement('button');
  toggle.className = 'cd-chart-toggle';
  toggle.textContent = 'Lihat Riwayat Harga \u25BC';
  container.appendChild(toggle);

  var chartWrapper = document.createElement('div');
  chartWrapper.style.display = 'none';
  container.appendChild(chartWrapper);

  var canvas = document.createElement('canvas');
  canvas.className = 'cd-chart-canvas';
  canvas.width = 480;
  canvas.height = 150;
  chartWrapper.appendChild(canvas);

  var prices = history.map(function(e) { return e.price; });
  var minPrice = Math.min.apply(null, prices);
  var maxPrice = Math.max.apply(null, prices);

  var labels = document.createElement('div');
  labels.className = 'cd-chart-labels';
  var lowSpan = document.createElement('span');
  lowSpan.textContent = 'Harga terendah: ' + formatRupiah(minPrice);
  labels.appendChild(lowSpan);
  var highSpan = document.createElement('span');
  highSpan.textContent = 'Harga tertinggi: ' + formatRupiah(maxPrice);
  labels.appendChild(highSpan);
  labels.setAttribute('aria-label', 'Riwayat harga: terendah ' + formatRupiah(minPrice) + ', tertinggi ' + formatRupiah(maxPrice));
  chartWrapper.appendChild(labels);

  toggle.addEventListener('click', function() {
    var isHidden = chartWrapper.style.display === 'none';
    chartWrapper.style.display = isHidden ? 'block' : 'none';
    toggle.textContent = isHidden ? 'Sembunyikan Riwayat Harga \u25B2' : 'Lihat Riwayat Harga \u25BC';
    if (isHidden) drawChart(canvas, history);
  });

  var chartAnchor = findPriceAnchor();
  if (chartAnchor && chartAnchor.parentElement) {
    chartAnchor.parentElement.appendChild(container);
  }
}

function drawChart(canvas, history) {
  var ctx = canvas.getContext('2d');
  var width = canvas.width;
  var height = canvas.height;
  var padding = { top: 15, right: 15, bottom: 25, left: 65 };

  ctx.clearRect(0, 0, width, height);

  var prices = history.map(function(e) { return e.price; });
  var minPrice = Math.min.apply(null, prices);
  var maxPrice = Math.max.apply(null, prices);
  var priceRange = maxPrice - minPrice || 1;

  var chartWidth = width - padding.left - padding.right;
  var chartHeight = height - padding.top - padding.bottom;

  // Axes
  ctx.strokeStyle = '#E0E0E0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padding.left, padding.top);
  ctx.lineTo(padding.left, height - padding.bottom);
  ctx.lineTo(width - padding.right, height - padding.bottom);
  ctx.stroke();

  // Y-axis labels
  ctx.fillStyle = '#757575';
  ctx.font = '10px -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(formatRupiah(maxPrice), padding.left - 5, padding.top + 10);
  ctx.fillText(formatRupiah(minPrice), padding.left - 5, height - padding.bottom - 2);

  // X-axis labels
  ctx.textAlign = 'center';
  ctx.fillText(history[0].date.slice(5), padding.left + 10, height - 5);
  ctx.fillText(history[history.length - 1].date.slice(5), width - padding.right - 10, height - 5);

  // Price line
  ctx.strokeStyle = '#E74C3C';
  ctx.lineWidth = 2;
  ctx.beginPath();
  var divisor = history.length > 1 ? history.length - 1 : 1;
  history.forEach(function(entry, i) {
    var x = padding.left + (i / divisor) * chartWidth;
    var y = padding.top + chartHeight - ((entry.price - minPrice) / priceRange) * chartHeight;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Current price dot (last point)
  var lastEntry = history[history.length - 1];
  var lastX = padding.left + chartWidth;
  var lastY = padding.top + chartHeight - ((lastEntry.price - minPrice) / priceRange) * chartHeight;
  ctx.beginPath();
  ctx.arc(lastX, lastY, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#E74C3C';
  ctx.fill();
}

/* ─── Section J: Main Init ───────────────────────────────────────────────── */

function init() {
  currentPlatform = detectPlatform();

  if (!currentPlatform) return;

  chrome.runtime.onMessage.addListener(handleMessage);

  chrome.storage.local.get({
    settings: { enabled: true },
    hasSeenFirstRun: false,
    prices: {},
    lastVisit: {},
    usageCount: 0,
  }, function(state) {
    isEnabled = state.settings.enabled;
    hasSeenFirstRun = state.hasSeenFirstRun;
    priceHistory = state.prices;
    lastVisitData = state.lastVisit;

    if (!isEnabled) return;

    chrome.storage.local.set({ usageCount: (state.usageCount || 0) + 1 });

    startUrlPolling();

    if (isProductPage()) {
      initTimeout = setTimeout(function() {
        initTimeout = null;

        initProductPage();
      }, 1500);
    }
  });

  chrome.storage.onChanged.addListener(function(changes) {
    if (changes.settings && changes.settings.newValue) {
      isEnabled = changes.settings.newValue.enabled;
      if (!isEnabled) {
        teardownProductPage();
        stopUrlPolling();
      } else {
        startUrlPolling();
        if (isProductPage()) initProductPage();
      }
    }
  });
}

init();
