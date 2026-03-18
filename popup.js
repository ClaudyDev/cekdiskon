/* CekDiskon — Popup Script */

document.addEventListener('DOMContentLoaded', function() {
  var fakeCountEl = document.getElementById('fake-count');
  var trackedCountEl = document.getElementById('tracked-count');
  var watchlistContainer = document.getElementById('watchlist-container');
  var emptyState = document.getElementById('empty-state');
  var masterToggle = document.getElementById('master-toggle');
  var ratePrompt = document.getElementById('rate-prompt');
  var rateLink = document.getElementById('rate-link');
  var rateDismiss = document.getElementById('rate-dismiss');
  var warningBanner = document.getElementById('warning-banner');

  // --- Active tab communication ---
  function sendToActiveTab(message, callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      if (tabs[0] && tabs[0].url &&
          (tabs[0].url.includes('shopee.co.id') || tabs[0].url.includes('tokopedia.com'))) {
        chrome.tabs.sendMessage(tabs[0].id, message, function(response) {
          if (chrome.runtime.lastError) {
            // Content script not ready or tab issue
            return;
          }
          if (response && !response.hasData && response.status === 'on_product') {
            warningBanner.hidden = false;
          }
          if (callback) callback(response);
        });
      }
    });
  }

  // --- Load stats ---
  chrome.storage.local.get({
    stats: { fakeDiscountsDetected: 0, productsTracked: 0 },
    settings: { enabled: true },
  }, function(state) {
    fakeCountEl.textContent = String(state.stats.fakeDiscountsDetected);
    trackedCountEl.textContent = String(state.stats.productsTracked);
    updateToggleUI(state.settings.enabled);
  });

  // --- Load and render watchlist ---
  function loadWatchlist() {
    chrome.runtime.sendMessage({ type: 'GET_WATCHLIST' }, function(response) {
      if (chrome.runtime.lastError || !response) return;
      renderWatchlist(response.watchlist || []);
    });
  }

  function renderWatchlist(watchlist) {
    watchlistContainer.innerHTML = '';
    if (watchlist.length === 0) {
      emptyState.hidden = false;
      return;
    }
    emptyState.hidden = true;

    // Need prices to calculate change from addedPrice
    chrome.storage.local.get({ prices: {} }, function(state) {
      watchlist.forEach(function(item) {
        var row = document.createElement('div');
        row.className = 'watchlist-item';
        row.setAttribute('tabindex', '0');
        row.setAttribute('role', 'button');
        row.setAttribute('aria-label', item.name + ', ' + (item.addedPrice ? formatRupiah(item.addedPrice) : ''));

        // Thumbnail
        var img = document.createElement('img');
        img.className = 'watchlist-thumb';
        img.src = item.image || '';
        img.alt = '';
        img.width = 40;
        img.height = 40;
        img.onerror = function() { this.style.display = 'none'; };
        row.appendChild(img);

        // Info area
        var info = document.createElement('div');
        info.className = 'watchlist-info';

        var name = document.createElement('div');
        name.className = 'watchlist-name';
        name.textContent = item.name || 'Produk';
        info.appendChild(name);

        // Current price from history
        var priceKey = item.productId + ':' + (item.variant || 'default');
        var history = state.prices[priceKey] || [];
        var currentPrice = history.length > 0 ? history[history.length - 1].price : item.addedPrice;

        var priceRow = document.createElement('div');
        priceRow.className = 'watchlist-price-row';

        var priceEl = document.createElement('span');
        priceEl.className = 'watchlist-price';
        priceEl.textContent = formatRupiah(currentPrice);
        priceRow.appendChild(priceEl);

        // Price change from addedPrice
        if (item.addedPrice && currentPrice !== item.addedPrice) {
          var change = document.createElement('span');
          var diff = currentPrice - item.addedPrice;
          if (diff < 0) {
            change.className = 'watchlist-change watchlist-change--down';
            change.textContent = '\u2193' + formatRupiah(Math.abs(diff));
          } else {
            change.className = 'watchlist-change watchlist-change--up';
            change.textContent = '\u2191' + formatRupiah(diff);
          }
          priceRow.appendChild(change);
        } else {
          var noChange = document.createElement('span');
          noChange.className = 'watchlist-change';
          noChange.textContent = '\u2014';
          priceRow.appendChild(noChange);
        }

        info.appendChild(priceRow);

        // Platform badge
        var badge = document.createElement('span');
        badge.className = 'platform-badge';
        if (item.platform === 'shopee') {
          badge.classList.add('platform-badge--shopee');
          badge.textContent = 'Shopee';
        } else {
          badge.classList.add('platform-badge--tokopedia');
          badge.textContent = 'Tokopedia';
        }
        info.appendChild(badge);

        row.appendChild(info);

        // Hapus button
        var removeBtn = document.createElement('button');
        removeBtn.className = 'watchlist-remove';
        removeBtn.textContent = 'Hapus';
        removeBtn.addEventListener('click', function(e) {
          e.stopPropagation(); // Don't trigger row click
          chrome.runtime.sendMessage({
            type: 'WATCHLIST_REMOVE',
            productId: item.productId,
            variant: item.variant || 'default',
          }, function() {
            if (chrome.runtime.lastError) return;
            loadWatchlist(); // Refresh
          });
        });
        removeBtn.addEventListener('keydown', function(e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            removeBtn.click();
          }
        });
        row.appendChild(removeBtn);

        // Row click opens product page
        row.addEventListener('click', function() {
          if (item.url) chrome.tabs.create({ url: item.url });
        });
        row.addEventListener('keydown', function(e) {
          if (e.key === 'Enter') {
            if (item.url) chrome.tabs.create({ url: item.url });
          }
        });

        watchlistContainer.appendChild(row);
      });
    });
  }

  function formatRupiah(price) {
    return 'Rp ' + price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  // --- Master toggle ---
  masterToggle.addEventListener('click', function() {
    chrome.storage.local.get({ settings: { enabled: true } }, function(state) {
      var newEnabled = !state.settings.enabled;
      var newSettings = { enabled: newEnabled, installDate: state.settings.installDate || '' };
      chrome.storage.local.set({ settings: newSettings });
      updateToggleUI(newEnabled);
    });
  });

  function updateToggleUI(enabled) {
    if (enabled) {
      masterToggle.textContent = 'Nonaktifkan CekDiskon';
      masterToggle.setAttribute('aria-label', 'Nonaktifkan CekDiskon');
      masterToggle.classList.remove('toggle-off');
    } else {
      masterToggle.textContent = 'Aktifkan CekDiskon';
      masterToggle.setAttribute('aria-label', 'Aktifkan CekDiskon');
      masterToggle.classList.add('toggle-off');
    }
  }

  // --- Rate prompt ---
  function checkRatePrompt() {
    chrome.storage.local.get({
      usageCount: 0,
      hasRated: false,
      rateDismissCount: 0,
    }, function(state) {
      if (state.usageCount >= 10 && !state.hasRated && state.rateDismissCount < 3) {
        ratePrompt.hidden = false;
        rateLink.href = 'https://chromewebstore.google.com/detail/' + chrome.runtime.id;
      }
    });
  }

  rateLink.addEventListener('click', function() {
    chrome.storage.local.set({ hasRated: true });
    ratePrompt.hidden = true;
  });

  rateDismiss.addEventListener('click', function() {
    chrome.storage.local.get({ rateDismissCount: 0 }, function(state) {
      chrome.storage.local.set({ rateDismissCount: state.rateDismissCount + 1 });
    });
    ratePrompt.hidden = true;
  });

  // --- Init ---
  loadWatchlist();
  checkRatePrompt();
  sendToActiveTab({ type: 'GET_PAGE_STATUS' });
});
