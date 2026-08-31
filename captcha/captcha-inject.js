/**
 * Content script injected into account.proton.me at document_start.
 *
 * If the URL hash contains #ext-captcha=TOKEN, this script:
 * 1. Stops the original page from loading (React app)
 * 2. Replaces the page with a minimal CAPTCHA container
 * 3. Iframes verify.proton.me/?methods=captcha&token=TOKEN (parent is account.proton.me)
 * 4. Captures the CAPTCHA solution and sends it to the background script
 * 5. Completes TOTP in the same tab, or reuses it for the WebAuthn ceremony
 */
(function () {
  const match = location.hash.match(/#ext-captcha=([^&]+)(?:&methods=(.+))?$/);
  if (!match) return; // Not a captcha request, let the page load normally

  const token = decodeURIComponent(match[1]);
  const methods = match[2] ? decodeURIComponent(match[2]) : 'captcha';

  // Wait for <body> to appear, then take over the page
  const observer = new MutationObserver(() => {
    if (!document.body) return;
    observer.disconnect();

    // Stop loading the original page's resources
    window.stop();

    // Replace page content
    document.title = 'Human Verification: LibreMail for Proton';

    const style = document.createElement('style');
    style.textContent = `
      * { margin: 0; padding: 0; box-sizing: border-box; }
      body { display: flex; justify-content: center; align-items: flex-start;
             min-height: 100vh; padding: 40px 20px; background: #1B1340; color: #fff;
             font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
      .container { max-width: 560px; width: 100%; display: flex; flex-direction: column;
                   align-items: center; gap: 12px; text-align: center; }
      h1 { font-size: 18px; font-weight: 600; }
      .desc { font-size: 14px; color: #B4B0CC; }
      .frame-wrap { width: 100%; border-radius: 8px; overflow: hidden; background: #fff; }
      iframe { width: 100%; height: 720px; border: none; display: block; }
      #status { font-size: 13px; min-height: 20px; }
      .success { color: #28A745; }
      .error { color: #DC3545; }
      .auth-step { width: 100%; max-width: 420px; padding: 28px; border-radius: 12px;
                   background: #252047; display: flex; flex-direction: column; gap: 12px; }
      .auth-step label { font-size: 14px; color: #d9d5ec; text-align: left; }
      .auth-step input { width: 100%; padding: 13px 14px; border: 1px solid #625a86;
                         border-radius: 8px; color: #fff; background: #17122f;
                         font-size: 18px; letter-spacing: .18em; text-align: center; }
      .auth-step button { width: 100%; padding: 12px 16px; border: 0; border-radius: 8px;
                          color: #fff; background: #6d4aff; font-size: 14px;
                          font-weight: 600; cursor: pointer; }
      .auth-step button.secondary { background: #40395f; }
      .auth-step button:disabled { opacity: .6; cursor: wait; }
    `;
    document.head.replaceChildren(style);

    const container = document.createElement('div');
    container.className = 'container';
    const h1 = document.createElement('h1');
    h1.textContent = 'Human Verification';
    const desc = document.createElement('p');
    desc.className = 'desc';
    desc.textContent = 'Complete the CAPTCHA below to sign in.';
    const frameWrap = document.createElement('div');
    frameWrap.className = 'frame-wrap';
    const iframe = document.createElement('iframe');
    iframe.id = 'captcha-iframe';
    iframe.src = 'https://verify.proton.me/?methods=' + encodeURIComponent(methods) + '&token=' + encodeURIComponent(token);
    frameWrap.appendChild(iframe);
    const statusP = document.createElement('p');
    statusP.id = 'status';
    container.appendChild(h1);
    container.appendChild(desc);
    container.appendChild(frameWrap);
    container.appendChild(statusP);
    document.body.replaceChildren(container);

    const closeAndReopen = (delay = 1200) => {
      setTimeout(
        () => browser.runtime.sendMessage({ type: 'CLOSE_THIS_TAB', reopenPopup: true }),
        delay
      );
    };

    const continueWithSecurityKey = async () => {
      try {
        await browser.runtime.sendMessage({ type: 'SET_2FA_METHOD', method: 'fido2' });
      } catch (_) { /* navigation still lets the FIDO page report the error */ }
      // Change the query as well as the fragment: a fragment-only navigation
      // would not reload the document, so the document_start FIDO2 content
      // script would never get a chance to activate.
      location.replace('https://account.proton.me/login?libremail=fido2#ext-fido2');
    };

    const showTwoFactorStep = (result) => {
      if (result.twoFactorType === 'fido2') {
        continueWithSecurityKey();
        return;
      }

      iframe.remove();
      frameWrap.replaceChildren();
      frameWrap.className = 'auth-step';
      desc.textContent = 'Enter the 6-digit code from your authenticator app.';
      statusP.textContent = '';
      statusP.className = '';

      const label = document.createElement('label');
      label.htmlFor = 'twofa-code';
      label.textContent = 'Authentication code';
      const code = document.createElement('input');
      code.id = 'twofa-code';
      code.type = 'text';
      code.inputMode = 'numeric';
      code.autocomplete = 'one-time-code';
      code.maxLength = 6;
      code.pattern = '[0-9]*';
      code.placeholder = '000000';
      const verify = document.createElement('button');
      verify.type = 'button';
      verify.textContent = 'Verify';

      const submit = async () => {
        const value = code.value.trim();
        if (!/^\d{6}$/.test(value)) {
          statusP.textContent = 'Enter a valid 6-digit code.';
          statusP.className = 'error';
          code.focus();
          return;
        }
        verify.disabled = true;
        code.disabled = true;
        statusP.textContent = 'Verifying…';
        statusP.className = '';
        try {
          await browser.runtime.sendMessage({ type: 'SET_2FA_METHOD', method: 'totp' });
          const authResult = await browser.runtime.sendMessage({ type: 'SUBMIT_2FA', code: value });
          if (authResult && authResult.success) {
            statusP.textContent = 'Login successful! Returning to LibreMail…';
            statusP.className = 'success';
            closeAndReopen();
            return;
          }
          if (authResult && authResult.needsMailboxPassword) {
            statusP.textContent = 'Continue in the extension to enter your mailbox password.';
            statusP.className = 'success';
            closeAndReopen();
            return;
          }
          throw new Error((authResult && authResult.error) || 'Authentication failed');
        } catch (err) {
          statusP.textContent = err.message || 'Authentication failed';
          statusP.className = 'error';
          code.value = '';
          code.disabled = false;
          verify.disabled = false;
          code.focus();
        }
      };

      verify.addEventListener('click', submit);
      code.addEventListener('keydown', event => {
        if (event.key === 'Enter') submit();
      });
      frameWrap.appendChild(label);
      frameWrap.appendChild(code);
      frameWrap.appendChild(verify);

      if (result.twoFactorType === 'both') {
        const securityKey = document.createElement('button');
        securityKey.type = 'button';
        securityKey.className = 'secondary';
        securityKey.textContent = 'Use security key instead';
        securityKey.addEventListener('click', continueWithSecurityKey);
        frameWrap.appendChild(securityKey);
      }
      code.focus();
    };

    // Listen for the CAPTCHA solution from the verify.proton.me iframe.
    //
    // Proton's verify app broadcasts via JSON.stringify() + postMessage on
    // window.parent. The current message format is:
    //   { type: 'HUMAN_VERIFICATION_SUCCESS', payload: { token, type: 'captcha' } }
    // sent as a STRING. We also accept the older { type: 'pm_captcha', token }
    // shape that earlier Proton verify versions used (hCaptcha-era).
    window.addEventListener('message', async (event) => {
      if (event.origin !== 'https://verify.proton.me') return;

      let data = event.data;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch (_) { return; }
      }
      if (!data) return;

      let solutionToken = null;
      if (data.type === 'HUMAN_VERIFICATION_SUCCESS') {
        solutionToken = data.payload && data.payload.token;
      } else if (data.type === 'pm_captcha') {
        solutionToken = data.token; // legacy
      }
      if (!solutionToken) return;

      const status = document.getElementById('status');
      status.textContent = 'Verification complete, signing in...';
      status.className = 'success';

      const iframe = document.getElementById('captcha-iframe');
      if (iframe) {
        iframe.style.opacity = '0.5';
        iframe.style.pointerEvents = 'none';
      }

      try {
        const result = await browser.runtime.sendMessage({
          type: 'CAPTCHA_SOLVED',
          captchaToken: solutionToken,
        });

        if (result && result.success) {
          status.textContent = 'Login successful! Returning to extension...';
          status.className = 'success';
          closeAndReopen();
        } else if (result && result.needs2FA) {
          showTwoFactorStep(result);
        } else if (result && result.needsMailboxPassword) {
          status.textContent = 'Continue in the extension popup...';
          status.className = 'success';
          closeAndReopen();
        } else if (result && result.error) {
          status.textContent = 'Login failed: ' + result.error;
          status.className = 'error';
          if (iframe) {
            iframe.style.opacity = '1';
            iframe.style.pointerEvents = 'auto';
          }
        }
      } catch (err) {
        status.textContent = 'Error: ' + err.message;
        status.className = 'error';
      }
    });
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });

  // In case body already exists (shouldn't at document_start, but just in case)
  if (document.body) {
    observer.disconnect();
    // Re-trigger by dispatching
    const fakeEvent = new Event('DOMContentLoaded');
    document.dispatchEvent(fakeEvent);
  }
})();
