(function () {
  'use strict';

  if (window.QCErrorHandler) return;

  const MAX_RECORDS = 30;
  const recent = new Map();
  let toastTimer = null;
  let toastNode = null;

  function safeStore(record) {
    try {
      const key = 'qc_error_log_v1';
      const old = JSON.parse(localStorage.getItem(key) || '[]');
      old.push(record);
      localStorage.setItem(key, JSON.stringify(old.slice(-MAX_RECORDS)));
    } catch (_) {}
  }

  function showNotice(message) {
    try {
      if (typeof window.showToast === 'function') {
        window.showToast(message);
        return;
      }
    } catch (_) {}

    try {
      if (!toastNode) {
        toastNode = document.createElement('div');
        toastNode.id = 'qc-global-error-notice';
        toastNode.setAttribute('role', 'status');
        toastNode.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;max-width:calc(100vw - 32px);padding:12px 16px;border:1px solid rgba(255,255,255,.16);border-radius:12px;background:#172033;color:#fff;font:13px/1.45 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.28);text-align:center;display:none';
        document.addEventListener('DOMContentLoaded', function () {
          if (document.body && !toastNode.isConnected) document.body.appendChild(toastNode);
        }, { once: true });
        if (document.body) document.body.appendChild(toastNode);
      }
      toastNode.textContent = message;
      toastNode.style.display = 'block';
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        if (toastNode) toastNode.style.display = 'none';
      }, 4200);
    } catch (_) {}
  }

  function report(kind, value, options) {
    const opts = options || {};
    const message = String(value && (value.message || value.reason || value) || 'Unknown error').slice(0, 500);
    if (/AbortError|The user aborted a request/i.test(message)) return;

    const key = kind + ':' + message;
    const now = Date.now();
    const last = recent.get(key) || 0;
    if (now - last < 12000) return;
    recent.set(key, now);

    const record = {
      kind: kind,
      message: message,
      page: location.pathname,
      time: new Date(now).toISOString()
    };
    safeStore(record);
    try { console.warn('[Quantum Core recovery]', record); } catch (_) {}

    if (!opts.silent) {
      showNotice(opts.notice || 'A temporary issue occurred. Your session is still available. Please retry that action.');
    }
  }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (nativeFetch) {
    window.fetch = async function (input, init) {
      const method = String((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const safeMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
      const maxAttempts = safeMethod ? 3 : 1;
      let lastError;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const response = await nativeFetch(input, init);
          const retryableStatus = response.status === 502 || response.status === 503 || response.status === 504;
          if (safeMethod && retryableStatus && attempt < maxAttempts - 1) {
            try { if (response.body) await response.body.cancel(); } catch (_) {}
            await wait(350 * (attempt + 1));
            continue;
          }
          if (!response.ok && response.status >= 500) {
            report('http', method + ' ' + (typeof input === 'string' ? input : input.url) + ' returned ' + response.status, { silent: true });
          }
          return response;
        } catch (error) {
          lastError = error;
          if (!safeMethod || attempt >= maxAttempts - 1 || error.name === 'AbortError') throw error;
          await wait(350 * (attempt + 1));
        }
      }
      throw lastError || new Error('Network request failed');
    };
  }

  window.addEventListener('error', function (event) {
    const target = event && event.target;
    if (target && target !== window) {
      const tag = String(target.tagName || '').toLowerCase();
      const source = target.src || target.href || '';
      report('resource', tag + ' failed to load: ' + source, {
        notice: 'A page resource could not load. The rest of Quantum Core can remain available.'
      });
      return;
    }
    report('javascript', event && (event.error || event.message) || 'Unknown JavaScript error');
  }, true);

  window.addEventListener('unhandledrejection', function (event) {
    const reason = event && event.reason;
    report('promise', reason || 'Unhandled asynchronous error');
  });

  window.addEventListener('offline', function () {
    showNotice('You are offline. Quantum Core will reconnect when your internet returns.');
  });

  window.addEventListener('online', function () {
    showNotice('Connection restored. You can continue using Quantum Core.');
  });

  window.QCErrorHandler = {
    report: report,
    getRecentErrors: function () {
      try { return JSON.parse(localStorage.getItem('qc_error_log_v1') || '[]'); }
      catch (_) { return []; }
    },
    clearRecentErrors: function () {
      try { localStorage.removeItem('qc_error_log_v1'); } catch (_) {}
    }
  };

  if (navigator.onLine === false) {
    setTimeout(function () {
      showNotice('You are offline. Some features will resume when your internet returns.');
    }, 800);
  }
})();