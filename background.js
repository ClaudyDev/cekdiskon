/* CekDiskon — Background Service Worker */
/* Service worker loaded */

/* ─── onInstalled ─────────────────────────────────────────────────────────── */

chrome.runtime.onInstalled.addListener(function(details) {
  if (details.reason === 'install') {
    chrome.storage.local.set({
      settings: { enabled: true, installDate: new Date().toISOString().split('T')[0] },
      stats: { fakeDiscountsDetected: 0, productsTracked: 0 },
      watchlist: [],
      prices: {},
      lastVisit: {},
      hasSeenFirstRun: false,
      hasRated: false,
      usageCount: 0,
      rateDismissCount: 0,
    });
  }
});

/* ─── Utility ─────────────────────────────────────────────────────────────── */

function normalizeVariantKey(text) {
  if (!text || text.trim() === '') return 'default';
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/* ─── PRICE_RECORDED ──────────────────────────────────────────────────────── */

function handlePriceRecorded(message, sender, sendResponse) {
  var key = message.platform + ':' + message.productId + ':' + normalizeVariantKey(message.variant);
  var today = new Date().toISOString().split('T')[0];

  chrome.storage.local.get(
    { prices: {}, lastVisit: {}, stats: { fakeDiscountsDetected: 0, productsTracked: 0 } },
    function(state) {
      var prices = state.prices;
      var lastVisit = state.lastVisit;
      var stats = state.stats;

      // Validate price
      if (!message.price || message.price < 100 || message.price > 100000000000) {
        console.warn('[CekDiskon] Invalid price, skipping:', message.price);
        sendResponse({ success: false });
        return;
      }

      // Initialize array for this key if needed
      if (!prices[key]) {
        prices[key] = [];
        stats.productsTracked++;
      }

      // Deduplicate by date (keep latest price of the day)
      var todayIndex = -1;
      for (var i = 0; i < prices[key].length; i++) {
        if (prices[key][i].date === today) { todayIndex = i; break; }
      }
      var entry = { date: today, price: message.price, originalPrice: message.originalPrice || null };
      if (todayIndex >= 0) {
        prices[key][todayIndex] = entry;
      } else {
        prices[key].push(entry);
      }

      // Prune entries older than 90 days
      var cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 90);
      var cutoffStr = cutoff.toISOString().split('T')[0];
      prices[key] = prices[key].filter(function(e) { return e.date >= cutoffStr; });

      // Enforce max 200 unique keys (FIFO: evict key with oldest lastVisit)
      var keys = Object.keys(prices);
      if (keys.length > 200) {
        var oldestKey = null;
        var oldestDate = '9999-12-31';
        keys.forEach(function(k) {
          var lv = lastVisit[k];
          var date = lv ? lv.date : '0000-01-01';
          if (date < oldestDate) { oldestDate = date; oldestKey = k; }
        });
        if (oldestKey && oldestKey !== key) {
          delete prices[oldestKey];
          delete lastVisit[oldestKey];
        }
      }

      // Update lastVisit
      lastVisit[key] = { date: today, price: message.price };

      chrome.storage.local.set({ prices: prices, lastVisit: lastVisit, stats: stats }, function() {
        if (chrome.runtime.lastError) {
          console.warn('[CekDiskon] Storage write failed:', chrome.runtime.lastError.message);
        }
        sendResponse({ success: true });
      });
    }
  );
  return true; // CRITICAL: keep message channel open for async response
}

/* ─── FAKE_DISCOUNT_DETECTED ─────────────────────────────────────────────── */

function handleFakeDiscountDetected(message, sender, sendResponse) {
  chrome.storage.local.get({ stats: { fakeDiscountsDetected: 0, productsTracked: 0 } }, function(state) {
    var stats = state.stats;
    stats.fakeDiscountsDetected++;

    chrome.storage.local.set({ stats: stats }, function() {
      if (chrome.runtime.lastError) {
        console.warn('[CekDiskon] Storage write failed:', chrome.runtime.lastError.message);
      }
    });

    // Set red badge on the sender tab
    if (sender.tab && sender.tab.id) {
      var tabId = sender.tab.id;
      var badgeText = message.count ? String(message.count) : '!';
      chrome.action.setBadgeText({ text: badgeText, tabId: tabId });
      chrome.action.setBadgeBackgroundColor({ color: '#E53935', tabId: tabId });
    }

    sendResponse({ success: true });
  });
  return true;
}

/* ─── SET_BADGE ───────────────────────────────────────────────────────────── */

function handleSetBadge(message, sender, sendResponse) {
  var tabId = sender.tab ? sender.tab.id : undefined;
  if (!tabId) {
    sendResponse({ success: false });
    return;
  }

  // "!" (degradation) takes precedence over numeric count
  var text = message.text;
  if (text === '!') {
    chrome.action.setBadgeText({ text: '!', tabId: tabId });
    chrome.action.setBadgeBackgroundColor({ color: message.color || '#E53935', tabId: tabId });
  } else {
    chrome.action.setBadgeText({ text: text || '', tabId: tabId });
    chrome.action.setBadgeBackgroundColor({ color: message.color || '#E53935', tabId: tabId });
  }

  sendResponse({ success: true });
}

/* ─── WATCHLIST_ADD ───────────────────────────────────────────────────────── */

function handleWatchlistAdd(message, sender, sendResponse) {
  chrome.storage.local.get({ watchlist: [] }, function(state) {
    var watchlist = state.watchlist;

    // Enforce max 50 items
    if (watchlist.length >= 50) {
      sendResponse({ success: false, error: 'limit' });
      return;
    }

    // Prevent duplicate entries (same productId + variant)
    var normalizedVariant = normalizeVariantKey(message.variant);
    var alreadyExists = watchlist.some(function(existing) {
      return existing.productId === message.productId && existing.variant === normalizedVariant;
    });
    if (alreadyExists) {
      sendResponse({ success: true }); // Silently succeed — item is already watched
      return;
    }

    var item = {
      productId: message.productId,
      platform: message.platform,
      name: message.name || '',
      image: message.image || '',
      url: message.url || '',
      addedAt: new Date().toISOString().split('T')[0],
      addedPrice: message.addedPrice || 0,
      variant: normalizeVariantKey(message.variant),
    };

    watchlist.push(item);

    chrome.storage.local.set({ watchlist: watchlist }, function() {
      if (chrome.runtime.lastError) {
        console.warn('[CekDiskon] Storage write failed:', chrome.runtime.lastError.message);
        sendResponse({ success: false, error: 'storage' });
        return;
      }
      sendResponse({ success: true });
    });
  });
  return true;
}

/* ─── WATCHLIST_REMOVE ────────────────────────────────────────────────────── */

function handleWatchlistRemove(message, sender, sendResponse) {
  chrome.storage.local.get({ watchlist: [] }, function(state) {
    var watchlist = state.watchlist.filter(function(item) {
      return !(item.productId === message.productId && item.variant === normalizeVariantKey(message.variant));
    });

    chrome.storage.local.set({ watchlist: watchlist }, function() {
      if (chrome.runtime.lastError) {
        console.warn('[CekDiskon] Storage write failed:', chrome.runtime.lastError.message);
        sendResponse({ success: false, error: 'storage' });
        return;
      }
      sendResponse({ success: true });
    });
  });
  return true;
}

/* ─── Tab update: clear badge on non-Shopee/Tokopedia navigation ──────────── */

chrome.tabs.onUpdated.addListener(function(tabId, changeInfo, tab) {
  if (changeInfo.status === 'loading' && tab.url &&
      !tab.url.includes('shopee.co.id') && !tab.url.includes('tokopedia.com')) {
    chrome.action.setBadgeText({ text: '', tabId: tabId });
  }
});

/* ─── Message router ──────────────────────────────────────────────────────── */

chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
  if (message.type === 'PRICE_RECORDED') return handlePriceRecorded(message, sender, sendResponse);
  if (message.type === 'FAKE_DISCOUNT_DETECTED') return handleFakeDiscountDetected(message, sender, sendResponse);
  if (message.type === 'SET_BADGE') return handleSetBadge(message, sender, sendResponse);
  if (message.type === 'WATCHLIST_ADD') return handleWatchlistAdd(message, sender, sendResponse);
  if (message.type === 'WATCHLIST_REMOVE') return handleWatchlistRemove(message, sender, sendResponse);
  if (message.type === 'GET_WATCHLIST') {
    chrome.storage.local.get({ watchlist: [] }, function(state) {
      sendResponse({ watchlist: state.watchlist });
    });
    return true;
  }
});
