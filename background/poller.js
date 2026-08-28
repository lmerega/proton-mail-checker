/**
 * Polling mechanism for checking new Proton Mail messages.
 *
 * Iterates all accounts, uses Proton's event system for efficient
 * change detection, falling back to direct message count polling.
 */

const ProtonPoller = (() => {
  const ALARM_NAME = 'proton-mail-check';
  const DEFAULT_INTERVAL_MINUTES = 1;
  const BACKOFF_MULTIPLIERS = [1, 1, 2, 3, 5, 8, 13];
  const SNIPPET_MAX_CHARS = 500; // plain-text preview snippet truncation length

  let _isPolling = false;
  let _lastCheckTime = null;
  let _errorCount = 0;

  /** Update the toolbar badge based on current unread count and DND state. */
  function _updateBadge(unreadCount) {
    // Any account in a permanent auth-error state (expired session / disabled)
    // surfaces as a "!" on the badge so the user notices something is wrong
    // without opening the popup. An account issue takes precedence over the
    // muted DND style.
    const hasIssue = ProtonAccounts.getAccounts().some(a => a.authError);
    if (ProtonDND.isActive() && !hasIssue) {
      ProtonBadge.setDND(unreadCount);
    } else {
      ProtonBadge.setUnreadCount(unreadCount, hasIssue);
    }
  }

  /** Recompute + repaint the toolbar badge immediately, without waiting for the
   *  next poll cycle. Called when an account enters/leaves an auth-error state so
   *  the "!" appears (and clears) instantly. Uses the same unread total the poll
   *  uses (sum of per-account unreadCount). */
  function refreshBadgeNow() {
    const unread = ProtonAccounts.getAccounts()
      .reduce((sum, a) => sum + (a.unreadCount || 0), 0);
    _updateBadge(unread);
  }

  /** Ensure keys are unlocked for an account, recovering if needed.
   *  Returns true if keys are available, false otherwise. */
  async function _ensureKeys(accountId, email) {
    const account = ProtonAccounts.getAccount(accountId);
    if (!account) return false;
    if (account.keysUnlocked) return true;
    const recovered = await ProtonAccounts.ensureKeysUnlocked(accountId);
    if (!recovered) {
      debugLog('[ProtonPoller] Skipping', email, '- keys not unlocked');
      return false;
    }
    debugLog('[ProtonPoller] Keys recovered for', email);
    return true;
  }

  /** Get the configured poll interval in minutes. */
  async function _getPollInterval() {
    const s = await getSettings();
    return s.pollIntervalMinutes || DEFAULT_INTERVAL_MINUTES;
  }

  /**
   * Accounts whose data should be refreshed on this poll tick.
   * Free tier only polls the first account to save API calls; second+ accounts
   * remain visible in the popup as locked placeholders.
   */
  function _effectiveAccountsForPolling() {
    const accounts = ProtonAccounts.getAccounts();
    return accounts;
  }

  /** Get the configured max emails per account. */
  async function _getMaxEmails() {
    const s = await getSettings();
    return s.maxEmailsPerAccount || 20;
  }

  /**
   * Strip HTML and extract a plain-text snippet from a decrypted message body.
   *
   * Pipeline: MSO conditionals → style/script tags → block-level tags to \n →
   *           remaining tags → HTML entities → invisible/spacing entities →
   *           whitespace collapse → truncate to 500 chars.
   *
   * Handles marketing email obfuscation (Amazon-style invisible entities,
   * MSO conditional comments with PixelsPerInch, etc.).
   *
   * @param {string} html - Decrypted HTML message body.
   * @returns {string} Plain-text snippet, max 500 characters.
   */
  function _extractSnippet(html) {
    return _htmlToText(html, SNIPPET_MAX_CHARS);
  }

  /** Shared HTML → plain text pipeline (see _extractSnippet for the rationale
   *  behind each step). `maxChars` caps the result: 500 for a notification
   *  preview, much larger when a quiet-mail rule matches against the body. */
  function _htmlToText(html, maxChars) {
    if (!html) return '';
    let text = html;
    // Strip MSO conditional comments (contain things like PixelsPerInch)
    text = text.replace(/<!--\[if[^>]*>[\s\S]*?<!\[endif\]-->/gi, '');
    text = text.replace(/<!\[if[^>]*>[\s\S]*?<!\[endif\]>/gi, '');
    text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
    text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
    text = text.replace(/<br\s*\/?>/gi, '\n');
    text = text.replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
    text = text.replace(/<[^>]+>/g, '');
    // Common entities
    text = text.replace(/&nbsp;/gi, ' ');
    text = text.replace(/&amp;/gi, '&');
    text = text.replace(/&lt;/gi, '<');
    text = text.replace(/&gt;/gi, '>');
    text = text.replace(/&quot;/gi, '"');
    text = text.replace(/&apos;/gi, "'");
    text = text.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
    text = text.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    // Invisible/spacing entities (used by marketing emails like Amazon)
    text = text.replace(/&(zwnj|zwj|lrm|rlm|thinsp|hairsp);/gi, '');
    text = text.replace(/&shy;/gi, '');
    text = text.replace(/&(ensp|emsp|emsp13|emsp14);/gi, ' ');
    // Catch-all for any remaining named entities
    text = text.replace(/&[a-zA-Z]{2,10};/g, '');
    // Clean up whitespace
    text = text.replace(/[ \t]+/g, ' ');
    text = text.replace(/\n\s*\n/g, '\n');
    return text.trim().substring(0, maxChars || SNIPPET_MAX_CHARS);
  }

  // --- Quiet-mail rules ---
  //
  // Decisions are cached on the message as `_notifRule`: the `_` prefix keeps
  // it out of the persisted cache (accounts.js strips underscore fields), which
  // matters more for the body text below: decrypted bodies must never reach
  // disk, so they live only in this module-scoped map.
  const _bodyTextCache = new Map();
  const BODY_CACHE_MAX = 200;
  /** Most bodies fetched+decrypted in a single rule evaluation. */
  const BODY_FETCH_MAX = 25;
  /** Matching messages returned to the options page's rule test. */
  const TEST_MAX_RESULTS = 8;

  function _cacheBodyText(id, text) {
    if (_bodyTextCache.size >= BODY_CACHE_MAX) {
      // Cheapest bounded eviction: drop the oldest insertion.
      const oldest = _bodyTextCache.keys().next();
      if (!oldest.done) _bodyTextCache.delete(oldest.value);
    }
    _bodyTextCache.set(id, text);
  }

  /** The fields a rule matches against, from a message-list entry. */
  function _ruleView(msg) {
    const recipients = []
      .concat(msg.ToList || [], msg.CCList || [], msg.BCCList || [])
      .map(r => (r && r.Address) || '')
      .filter(Boolean);
    return {
      from: (msg.Sender && msg.Sender.Address) || '',
      // What the message list shows as the sender, matched separately from
      // the address, which is often unrelated for newsletters.
      fromName: (msg.Sender && msg.Sender.Name) || '',
      to: recipients,
      subject: msg.Subject || '',
      body: _bodyTextCache.get(msg.ID) || '',
    };
  }

  /**
   * Fetch + decrypt the bodies a body rule needs, into the memory-only cache.
   * Shared by rule evaluation and the options page's Test button, so both pay
   * the cost once. Failures cache an empty string rather than retrying forever.
   */
  async function _ensureBodies(accountId, messages) {
    const account = ProtonAccounts.getAccount(accountId);
    if (!account || !account.keysUnlocked) return;
    const todo = messages.filter(m => !_bodyTextCache.has(m.ID)).slice(0, BODY_FETCH_MAX);
    await Promise.all(todo.map(async (msg) => {
      try {
        const full = await ProtonAccounts.getMessage(accountId, msg.ID);
        const decrypted = full && full.Body
          ? await ProtonAccounts.decryptBody(accountId, full.Body) : '';
        _cacheBodyText(msg.ID, _htmlToText(decrypted, ProtonNotificationRules.MAX_BODY_CHARS));
      } catch (e) {
        debugLog('[ProtonPoller] Rule body fetch failed for', msg.ID, ':', e.message);
        _cacheBodyText(msg.ID, '');
      }
    }));
  }

  /**
   * Try one rule (as currently being edited, saved or not) against the messages
   * already loaded, so the options page can show what a pattern would catch
   * without waiting for new mail. Read-only: no decisions are cached, nothing
   * is hidden, the badge is untouched.
   *
   * @returns {Promise<{total:number,count:number,matched:Array,error?:string}>}
   */
  async function testQuietRule(rule) {
    const norm = ProtonNotificationRules.normalize(rule);
    const check = ProtonNotificationRules.validate(norm);
    if (!check.ok) return { error: 'INVALID', total: 0, count: 0, matched: [] };

    const probe = { ...norm, enabled: true };
    const needsBody = ProtonNotificationRules.needsBody([probe]);
    // Per-condition tallies: the fields of a rule are ANDed, so when the rule
    // as a whole matches nothing the useful answer is WHICH condition is the
    // blocker. A leftover From is the usual culprit.
    const conditions = ProtonNotificationRules.CONDITIONS.filter(f => norm[f]);
    const fields = {};
    for (const f of conditions) fields[f] = 0;

    let total = 0;
    let count = 0;
    const matched = [];

    for (const acc of _effectiveAccountsForPolling()) {
      const account = ProtonAccounts.getAccount(acc.id);
      if (!account || !account.messages || account.messages.length === 0) continue;
      total += account.messages.length;
      if (needsBody) await _ensureBodies(acc.id, account.messages);
      for (const msg of account.messages) {
        const view = _ruleView(msg);
        if (conditions.length > 1) {
          for (const f of conditions) {
            if (ProtonNotificationRules.matches({ enabled: true, [f]: norm[f] }, view)) fields[f]++;
          }
        }
        // enabled:true. Testing a rule you have switched off is still useful.
        if (!ProtonNotificationRules.matches(probe, view)) continue;
        count++;
        if (matched.length < TEST_MAX_RESULTS) {
          matched.push({
            subject: msg.Subject || '',
            from: (msg.Sender && msg.Sender.Address) || '',
            accountEmail: acc.email,
            time: msg.Time || 0,
          });
        }
      }
    }
    return { total, count, matched, fields: conditions.length > 1 ? fields : null };
  }

  /**
   * Evaluate the quiet-mail rules over `messages`, caching each decision on the
   * message. Bodies are fetched and decrypted ONLY when an enabled rule
   * actually tests the body: that is the expensive path (one message fetch +
   * OpenPGP decrypt each), so users without a body rule never pay for it.
   */
  async function _applyNotificationRules(accountId, messages) {
    if (!messages || messages.length === 0) return;

    const s = await getSettings();
    const rules = ProtonNotificationRules.activeRules(s.notificationRules || []);
    if (rules.length === 0) {
      for (const m of messages) delete m._notifRule;
      return;
    }

    if (ProtonNotificationRules.needsBody(rules)) await _ensureBodies(accountId, messages);

    for (const msg of messages) {
      const v = ProtonNotificationRules.evaluate(rules, _ruleView(msg));
      msg._notifRule = v.matched.length
        ? {
          silence: v.silenceNotification, exclude: v.excludeFromCount,
          mute: v.muteSound, hide: v.hideFromInbox,
        }
        : undefined;
      if (!msg._notifRule) delete msg._notifRule;
    }
  }

  /** Unread messages the user asked to keep out of the badge count. Only the
   *  fetched window (maxEmailsPerAccount) can be inspected, so a matching
   *  message older than that window still counts (documented in the options UI). */
  function _suppressedUnread(account) {
    if (!account || !account.messages) return 0;
    return account.messages.filter(
      m => m.Unread === 1 && m._notifRule && m._notifRule.exclude).length;
  }

  /** Fetch and cache _snippet for messages that don't have one yet. */
  async function _fetchSnippets(accountId, messages) {
    if (!messages || messages.length === 0) return;
    const s = await getSettings();
    if (!parseInt(s.previewLines, 10)) return;

    const account = ProtonAccounts.getAccount(accountId);
    if (!account || !account.keysUnlocked) return;

    await Promise.all(messages.map(async (msg) => {
      if (msg._snippet !== undefined) return;
      try {
        const fullMsg = await ProtonAccounts.getMessage(accountId, msg.ID);
        if (fullMsg && fullMsg.Body) {
          const decrypted = await ProtonAccounts.decryptBody(accountId, fullMsg.Body);
          msg._snippet = _extractSnippet(decrypted);
        } else {
          msg._snippet = '';
        }
      } catch (e) {
        debugLog('[ProtonPoller] Snippet fetch failed for', msg.ID, ':', e.message);
        msg._snippet = '';
      }
    }));
  }

  /** Get aggregated state for the popup. */
  function getState() {
    const accounts = ProtonAccounts.getAccounts();
    let totalUnread = 0;
    let allMessages = [];

    for (const acc of accounts) {
      const full = ProtonAccounts.getAccount(acc.id);
      if (!full) continue;

      // Quiet-mail rules can keep matching mail out of the badge. The server
      // gives us a total, so the exclusion is a subtraction over the messages
      // we actually hold (never below zero).
      totalUnread += Math.max(0, (full.unreadCount || 0) - _suppressedUnread(full));

      // A quiet-mail rule can keep matching mail out of the list entirely.
      // Filtered here rather than in the popup so every consumer of the state
      // (list, navigation, preview reconcile) agrees on what exists.
      const msgs = (full.messages || [])
        .filter(m => !(m._notifRule && m._notifRule.hide))
        .map(m => ({
          ...m,
          _accountId: acc.id,
          _accountEmail: acc.email,
        }));
      allMessages = allMessages.concat(msgs);
    }

    // Sort combined messages by time (newest first)
    allMessages.sort((a, b) => (b.Time || 0) - (a.Time || 0));

    return {
      isLoggedIn: ProtonAccounts.hasAccounts(),
      accounts,
      unreadCount: totalUnread,
      messages: allMessages,
      lastCheckTime: _lastCheckTime,
      badgeState: ProtonBadge.getState(),
      isPolling: _isPolling, // so the popup can spin refresh if a poll is already running at open
    };
  }

  // --- Per-account polling ---
  //
  // Each account is polled independently. On first load, we fetch unread counts
  // and message lists via direct API calls (_pollAccountViaCounts), then capture
  // the latest event ID. Subsequent polls use the event stream
  // (_pollAccountViaEvents) which returns only changes since the last event,
  // making polling far more efficient. If the event stream signals a full
  // refresh is needed (Refresh flag), we fall back to count-based polling.
  //
  // Error handling uses Fibonacci backoff: [1, 1, 2, 3, 5, 8, 13] × base interval.

  async function _pollAccount(accountId) {
    const account = ProtonAccounts.getAccount(accountId);
    if (!account) return;

    // Permanent auth failure (invalid refresh token, account disabled):
    // every request can only fail until the user signs in again, so skip.
    // The popup shows the per-account "Sign in" banner meanwhile.
    if (account.authError) {
      debugLog('[ProtonPoller] Skipping', account.email, '- auth error:', account.authError);
      return;
    }

    // Server asked us to back off (429/503 Retry-After). Honor it.
    if (account.nextPollNotBefore && Date.now() < account.nextPollNotBefore) {
      debugLog('[ProtonPoller] Skipping', account.email, '- rate limited for another',
        Math.round((account.nextPollNotBefore - Date.now()) / 1000), 's');
      return;
    }

    if (!(await _ensureKeys(accountId, account.email))) return;

    try {
      if (account.lastEventId) {
        await _pollAccountViaEvents(accountId);
      } else {
        await _pollAccountViaCounts(accountId);
      }
      account.nextPollNotBefore = null;
    } catch (err) {
      debugLog('[ProtonPoller] Poll error for', account.email, ':', err.message);
      if (err.retryAfterSec) {
        account.nextPollNotBefore = Date.now() + err.retryAfterSec * 1000;
        debugLog('[ProtonPoller] Server rate limit, deferring', account.email,
          'for', err.retryAfterSec, 's');
      }
    }
  }

  /**
   * Poll an account using Proton's event stream (GET /core/v5/events/{eventId}).
   *
   * Returns only changes since the last event ID, making this far more efficient
   * than fetching full message counts/lists. Falls back to _pollAccountViaCounts
   * if the event stream signals a full refresh (Refresh flag) or on error.
   * Recursively fetches remaining events if More=1.
   */
  async function _pollAccountViaEvents(accountId) {
    const account = ProtonAccounts.getAccount(accountId);
    if (!account || !account.lastEventId) {
      return _pollAccountViaCounts(accountId);
    }

    let eventData;
    try {
      eventData = await ProtonAccounts.getEvents(accountId, account.lastEventId);
    } catch (err) {
      // Rate limits and permanent auth failures must NOT trigger the counts
      // fallback: that would fire more requests at a server that just told
      // us to stop. Let _pollAccount handle the deferral.
      if (err.retryAfterSec || err.permanentAuth) throw err;
      debugLog('[ProtonPoller] Event poll failed for', account.email, ':', err.message);
      return _pollAccountViaCounts(accountId);
    }

    if (eventData.Refresh) {
      account.lastEventId = null;
      return _pollAccountViaCounts(accountId);
    }

    if (eventData.EventID) {
      account.lastEventId = eventData.EventID;
    }

    // Extract unread count based on monitored folders. Use ConversationCounts
    // for accounts in conversation mode (ViewMode 0) so the badge matches
    // what Proton's own UI shows; fall back to MessageCounts otherwise.
    let unreadCount = account.unreadCount;
    const eventCounts = (account.viewMode === 0 && eventData.ConversationCounts)
      ? eventData.ConversationCounts
      : eventData.MessageCounts;
    if (eventCounts) {
      const monitoredIds = ProtonAccounts.getMonitoredLabelIds(accountId);
      if (monitoredIds === null) {
        // "all" mode: use All Mail
        const allMail = eventCounts.find(c => c.LabelID === ProtonLabels.ALL_MAIL);
        if (allMail) unreadCount = allMail.Unread;
      } else {
        let total = 0;
        for (const id of monitoredIds) {
          const c = eventCounts.find(cnt => cnt.LabelID === id);
          if (c) total += c.Unread;
        }
        unreadCount = total;
      }
    }

    // Detect new messages matching monitored folders
    const monitoredIds = ProtonAccounts.getMonitoredLabelIds(accountId);
    const newMessages = [];
    if (eventData.Messages) {
      for (const event of eventData.Messages) {
        if (event.Action === 1 && event.Message) {
          const msg = event.Message;
          if (msg.LabelIDs && msg.Unread === 1) {
            // null = all folders match; otherwise check intersection
            if (monitoredIds === null || msg.LabelIDs.some(id => monitoredIds.includes(id))) {
              newMessages.push(msg);
            }
          }
        }
      }
    }

    // Fetch remaining events if more are available
    if (eventData.More === 1) {
      try { await _pollAccountViaEvents(accountId); } catch (e) { console.warn('[ProtonPoller] Recursive event poll failed:', e.message); }
    }

    if (newMessages.length > 0) {
      await _fetchSnippets(accountId, newMessages);
      await _applyNotificationRules(accountId, newMessages);
      await ProtonNotifier.notifyNewMessages(newMessages, account.email, accountId);
    }

    if (unreadCount !== account.unreadCount || newMessages.length > 0) {
      account.unreadCount = unreadCount;
      try {
        const maxEmails = await _getMaxEmails();
        account.messages = await ProtonAccounts.getMonitoredMessages(accountId, maxEmails, { unreadOnly: true });
        ProtonTombstones.apply(account);
      } catch (e) { console.warn('[ProtonPoller] Message refresh after event failed:', e.message); }
    }

    // Fetch snippets for any messages missing them (covers setting just enabled)
    await _fetchSnippets(accountId, account.messages);
    // Re-evaluate over the whole window so the badge exclusion also covers
    // messages that arrived before a rule was added.
    await _applyNotificationRules(accountId, account.messages);

    account.lastCheckTime = Date.now();
  }

  /**
   * Poll an account using direct message count + list API calls.
   *
   * Fallback strategy when no event ID is available (first load) or when
   * the event stream signals a full refresh. Also captures the latest event ID
   * so subsequent polls can use the more efficient event-based approach.
   */
  async function _pollAccountViaCounts(accountId) {
    const account = ProtonAccounts.getAccount(accountId);
    if (!account) return;

    const unreadCount = await ProtonAccounts.getMonitoredUnreadCount(accountId);

    if (account.unreadCount >= 0 && unreadCount > account.unreadCount) {
      const newUnread = await ProtonAccounts.getMonitoredMessages(accountId, 5, { unreadOnly: true });
      await _fetchSnippets(accountId, newUnread);
      await _applyNotificationRules(accountId, newUnread);
      await ProtonNotifier.notifyNewMessages(newUnread, account.email, accountId);
    }

    account.unreadCount = unreadCount;

    try {
      const maxEmails = await _getMaxEmails();
      account.messages = await ProtonAccounts.getMonitoredMessages(accountId, maxEmails, { unreadOnly: true });
      ProtonTombstones.apply(account);
    } catch (e) { console.warn('[ProtonPoller] Message fetch failed:', e.message); }

    // Fetch snippets for any messages missing them (covers setting just enabled)
    await _fetchSnippets(accountId, account.messages);
    await _applyNotificationRules(accountId, account.messages);

    if (!account.lastEventId) {
      try {
        account.lastEventId = await ProtonAccounts.getLatestEventId(accountId);
      } catch (e) { console.warn('[ProtonPoller] Event ID fetch failed:', e.message); }
    }

    account.lastCheckTime = Date.now();
  }

  // --- Main poll ---

  /** Tell an open popup that fresh state is available (no-op when closed).
   *  The popup re-fetches GET_STATE and re-renders. This is what turns a
   *  stale snapshot served right after a service-worker cold start into
   *  live data without the user clicking refresh. */
  function _broadcastStateUpdate() {
    try {
      browser.runtime.sendMessage({ type: 'STATE_UPDATED' }).catch(() => {});
    } catch (_) { /* no listeners / messaging unavailable */ }
  }

  /** Tell an open popup whether a poll is currently running, so it can spin the
   *  refresh button during a background poll exactly as it does for a manual one.
   *  Best-effort: a no-op when the popup is closed. */
  function _broadcastPolling(active) {
    try {
      browser.runtime.sendMessage({ type: 'POLL_STATUS', polling: !!active }).catch(() => {});
    } catch (_) { /* no listeners / messaging unavailable */ }
  }

  /**
   * Poll immediately if the newest successful check is older than the poll
   * interval. Called when the popup opens: after a service-worker cold start
   * GET_STATE can only serve the restored snapshot, which may be many minutes
   * old. Without this the stale view would persist until the next alarm.
   */
  async function pollIfStale() {
    try {
      if (_isPolling) return;
      if (!ProtonAccounts.hasAccounts()) return;
      const intervalMs = (await _getPollInterval()) * 60 * 1000;
      const accounts = ProtonAccounts.getAccounts();
      const newest = Math.max(_lastCheckTime || 0,
        ...accounts.map(a => a.lastCheckTime || 0));
      if (Date.now() - newest > intervalMs) {
        debugLog('[ProtonPoller] State stale on popup open, polling now');
        await poll();
      }
    } catch (e) {
      debugLog('[ProtonPoller] pollIfStale failed:', e.message);
    }
  }

  async function poll() {
    if (_isPolling) return;
    if (!ProtonAccounts.hasAccounts()) {
      ProtonBadge.setLoggedOut();
      return;
    }

    _isPolling = true;
    _broadcastPolling(true);
    try {
      const accounts = _effectiveAccountsForPolling();
      await Promise.all(accounts.map(acc => _pollAccount(acc.id)));

      _lastCheckTime = Date.now();
      // Persist the fresh per-account state so the next BG wake-up
      // (Firefox event page idle, Chrome SW shutdown) restores instantly.
      ProtonAccounts.saveSnapshot();
      const state = getState();
      _updateBadge(state.unreadCount);
      _broadcastStateUpdate();

      // Success: reset backoff and restore normal interval
      if (_errorCount > 0) {
        _errorCount = 0;
        await restart();
        debugLog('[ProtonPoller] Backoff reset, normal interval restored');
      }
    } catch (err) {
      console.error('[ProtonPoller] Poll error:', err.message);
      ProtonBadge.setError('connection error');

      // Apply Fibonacci backoff
      _errorCount = Math.min(_errorCount + 1, BACKOFF_MULTIPLIERS.length - 1);
      const multiplier = BACKOFF_MULTIPLIERS[_errorCount];
      const baseInterval = await _getPollInterval();
      const backoffInterval = baseInterval * multiplier;
      stop();
      browser.alarms.create(ALARM_NAME, { delayInMinutes: backoffInterval });
      debugLog('[ProtonPoller] Backoff: next poll in', backoffInterval, 'min (error #' + (_errorCount) + ')');
    } finally {
      _isPolling = false;
      _broadcastPolling(false);
    }
  }

  /** Initial load for all accounts. */
  async function initialLoad() {
    if (!ProtonAccounts.hasAccounts()) {
      ProtonBadge.setLoggedOut();
      return;
    }
    // Share the poll lock so an init-driven initial load and an alarm-driven poll()
    // on the same wake can't both fetch (double network + list flicker).
    if (_isPolling) return;
    _isPolling = true;
    _broadcastPolling(true);
    try {
      await _doInitialLoad();
    } finally {
      _isPolling = false;
      _broadcastPolling(false);
    }
  }

  async function _doInitialLoad() {
    debugLog('[ProtonPoller] Starting initial load...');
    const accounts = _effectiveAccountsForPolling();
    const maxEmails = await _getMaxEmails();

    await Promise.all(accounts.map(async (acc) => {
      try {
        const account = ProtonAccounts.getAccount(acc.id);

        if (!(await _ensureKeys(acc.id, acc.email))) return;

        account.unreadCount = await ProtonAccounts.getMonitoredUnreadCount(acc.id);
        account.messages = await ProtonAccounts.getMonitoredMessages(acc.id, maxEmails, { unreadOnly: true });
        ProtonTombstones.apply(account);
        await _fetchSnippets(acc.id, account.messages);
        // Without this the badge and list ignore quiet-mail rules until the
        // first poll after a cold start: hidden mail would reappear and
        // excluded mail would count again after every browser restart.
        await _applyNotificationRules(acc.id, account.messages);
        ProtonNotifier.seedNotifiedIds(account.messages);

        try {
          account.lastEventId = await ProtonAccounts.getLatestEventId(acc.id);
        } catch (e) { console.warn('[ProtonPoller] Event ID fetch failed:', e.message); }

        account.lastCheckTime = Date.now();
        debugLog('[ProtonPoller] Loaded', acc.email, '- unread:', account.unreadCount);
      } catch (err) {
        console.error('[ProtonPoller] Initial load failed:', err.message);
      }
    }));

    _lastCheckTime = Date.now();
    ProtonAccounts.saveSnapshot();
    const state = getState();
    _updateBadge(state.unreadCount);
    _broadcastStateUpdate();
    debugLog('[ProtonPoller] Initial load complete, total unread:', state.unreadCount);
  }

  async function start() {
    const interval = await _getPollInterval();
    browser.alarms.create(ALARM_NAME, {
      delayInMinutes: interval,
      periodInMinutes: interval,
    });
    debugLog('[ProtonPoller] Polling started, interval:', interval, 'min');
  }

  function stop() {
    browser.alarms.clear(ALARM_NAME);
  }

  /**
   * Re-evaluate the quiet-mail rules over the messages already loaded, then
   * refresh the badge and the popup. Called when settings change so editing a
   * rule takes effect at once instead of at the next scheduled poll (which can
   * be 15 minutes away). No message-list request is made: only bodies a new
   * body rule needs, and those are cached after the first time.
   *
   * Coalesced: the options page saves on every edit, and overlapping runs
   * would fetch the same bodies twice. A request arriving mid-run schedules
   * exactly one more pass, so the last edit always wins.
   */
  let _reapplyInFlight = null;
  let _reapplyAgain = false;
  function reapplyQuietRules() {
    if (_reapplyInFlight) { _reapplyAgain = true; return _reapplyInFlight; }
    _reapplyInFlight = (async () => {
      do {
        _reapplyAgain = false;
        for (const acc of _effectiveAccountsForPolling()) {
          const account = ProtonAccounts.getAccount(acc.id);
          if (!account || !account.messages) continue;
          try {
            await _applyNotificationRules(acc.id, account.messages);
          } catch (e) {
            debugLog('[ProtonPoller] Rule re-apply failed for', acc.email, ':', e.message);
          }
        }
        const state = getState();
        _updateBadge(state.unreadCount);
        _broadcastStateUpdate();
      } while (_reapplyAgain);
    })().finally(() => { _reapplyInFlight = null; });
    return _reapplyInFlight;
  }

  async function restart() {
    stop();
    await start();
  }

  function handleAlarm(alarm) {
    if (alarm.name === ALARM_NAME) {
      poll();
    }
  }

  return {
    poll, pollIfStale, start, stop, restart, initialLoad, handleAlarm, getState,
    refreshBadgeNow, reapplyQuietRules, testQuietRule,
  };
})();
