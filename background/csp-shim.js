/**
 * CAPTCHA-flow CSP override shim.
 *
 * Proton's hCaptcha is loaded as a cross-origin iframe of verify.proton.me
 * inside an account.proton.me page. Both pages set Content-Security-Policy
 * and X-Frame-Options that block this framing. The login flow temporarily
 * relaxes those headers ONLY while a login is pending so the iframe can
 * render.
 *
 * Implemented via declarativeNetRequest dynamic rules. Works on both
 * Firefox MV3 (modifyHeaders supported from 128, we require 142+) and
 * Chrome MV3. We don't use webRequest.onHeadersReceived blocking mode
 * because Firefox MV3 restricts webRequestBlocking to enterprise /
 * AMO-approved cases: even about:debugging installs can't rely on it.
 *
 * Trade-off: DNR's modifyHeaders action can only set/append/remove the
 * entire header, so we remove CSP and X-Frame-Options outright on the
 * affected hosts during login. Security impact is limited to the brief
 * login window and only on Proton's own pages.
 */

const ProtonCSPShim = (() => {
  // Stable rule IDs so we can clean up dynamic rules left over from a
  // previous login (e.g. service worker died mid-flow).
  const RULE_ID_ACCOUNT = 1001;
  const RULE_ID_VERIFY = 1002;
  // verify-api.proton.me hosts the actual CAPTCHA challenge document, which
  // is loaded in a nested iframe inside verify.proton.me. Its CSP sets
  // `frame-ancestors https://verify.proton.me`, but Chrome checks the WHOLE
  // ancestor chain, so account.proton.me being the top frame blocks the
  // load. Strip CSP on verify-api.proton.me too.
  const RULE_ID_VERIFY_API = 1003;
  const ALL_RULE_IDS = [RULE_ID_ACCOUNT, RULE_ID_VERIFY, RULE_ID_VERIFY_API];

  // Feature-detect declarativeNetRequest. Both Firefox MV3 and Chrome
  // MV3 expose it once the permission is granted.
  const _supportsDNR = typeof browser !== 'undefined' &&
    browser.declarativeNetRequest &&
    typeof browser.declarativeNetRequest.updateDynamicRules === 'function';

  function _buildRules() {
    const headerStrip = [
      { header: 'content-security-policy', operation: 'remove' },
      { header: 'x-frame-options', operation: 'remove' },
    ];
    return [
      {
        id: RULE_ID_ACCOUNT,
        priority: 1,
        action: { type: 'modifyHeaders', responseHeaders: headerStrip },
        condition: {
          urlFilter: '||account.proton.me/',
          resourceTypes: ['main_frame', 'sub_frame'],
        },
      },
      {
        id: RULE_ID_VERIFY,
        priority: 1,
        action: { type: 'modifyHeaders', responseHeaders: headerStrip },
        condition: {
          urlFilter: '||verify.proton.me/',
          resourceTypes: ['main_frame', 'sub_frame'],
        },
      },
      {
        id: RULE_ID_VERIFY_API,
        priority: 1,
        action: { type: 'modifyHeaders', responseHeaders: headerStrip },
        condition: {
          urlFilter: '||verify-api.proton.me/',
          resourceTypes: ['main_frame', 'sub_frame'],
        },
      },
    ];
  }

  /** Install dynamic DNR rules to relax CSP on the CAPTCHA hosts. */
  async function enableLoginCSPOverride() {
    if (!_supportsDNR) return;
    try {
      await browser.declarativeNetRequest.updateDynamicRules({
        addRules: _buildRules(),
        removeRuleIds: ALL_RULE_IDS,
      });
      debugLog('[ProtonCSPShim] DNR override enabled');
    } catch (e) {
      console.warn('[ProtonCSPShim] enable failed:', e.message);
    }
  }

  /** Remove the dynamic DNR rules. Safe to call when no rules are active. */
  async function disableLoginCSPOverride() {
    if (!_supportsDNR) return;
    try {
      await browser.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: ALL_RULE_IDS,
      });
      debugLog('[ProtonCSPShim] DNR override disabled');
    } catch (e) {
      console.warn('[ProtonCSPShim] disable failed:', e.message);
    }
  }

  /** Clear any stale rules left over from a prior session.
   *  Called once at SW startup to handle the case where a previous
   *  service-worker instance crashed mid-login. */
  async function clearStaleRules() {
    if (!_supportsDNR) return;
    try {
      await browser.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: ALL_RULE_IDS,
      });
    } catch (e) { /* nothing to clear */ }
  }

  return {
    enableLoginCSPOverride,
    disableLoginCSPOverride,
    clearStaleRules,
    isSupported: () => _supportsDNR,
  };
})();
