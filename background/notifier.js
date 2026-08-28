/**
 * Desktop notification dispatch for new Proton Mail messages.
 * Supports configurable click actions and notification sounds.
 */

const ProtonNotifier = (() => {
  const _notifiedIds = new Set();
  const MAX_TRACKED_IDS = 200;

  // Map notification ID → { messageId, accountId } for click actions
  const _notificationData = new Map();

  function _trimTrackedIds() {
    if (_notifiedIds.size > MAX_TRACKED_IDS) {
      const excess = _notifiedIds.size - MAX_TRACKED_IDS;
      const iter = _notifiedIds.values();
      for (let i = 0; i < excess; i++) {
        _notifiedIds.delete(iter.next().value);
      }
    }
  }

  // Uses the shared getSettings() from constants.js

  /**
   * Play a notification sound. Delegated to ProtonAudioBridge so a Chrome
   * MV3 service worker (which has no AudioContext) can route to an
   * offscreen document; on Firefox's event page it plays directly.
   */
  function playSound(soundName, volume) {
    return ProtonAudioBridge.playSound(soundName, volume);
  }

  /**
   * Show notifications for new messages.
   * @param {Array} messages - Message metadata objects from the API.
   * @param {string} [accountEmail] - Account email (shown when multiple accounts).
   * @param {string} [accountId] - Account ID (for click actions).
   */
  async function notifyNewMessages(messages, accountEmail, accountId) {
    if (ProtonDND.isActive()) return;

    const s = await getSettings();
    if (s.notificationsEnabled === false) return;
    if (!messages || messages.length === 0) return;

    // Check per-account notification setting
    if (accountId) {
      const account = ProtonAccounts.getAccount(accountId);
      if (account && account.notificationsEnabled === false) return;
    }

    const arrived = messages.filter(m => !_notifiedIds.has(m.ID));
    if (arrived.length === 0) return;

    // Mark everything that arrived as seen, including mail a quiet-mail rule
    // silences, so it can't resurface as "new" on a later poll.
    for (const m of arrived) {
      _notifiedIds.add(m.ID);
    }
    _trimTrackedIds();

    // Quiet-mail rules (poller._applyNotificationRules) decided per message.
    const newMessages = arrived.filter(m => !(m._notifRule && m._notifRule.silence));
    const soundAllowed = arrived.some(m => !(m._notifRule && m._notifRule.mute));

    // A rule can mute sound
    // it independently of the popup notification, so this is deliberately
    // keyed off everything that arrived, not just what we display.
    if (s.notificationSoundEnabled && soundAllowed) {
      playSound(s.notificationSound || 'chime', s.notificationVolume || 50);
    }

    if (newMessages.length === 0) return;

    const multiAccount = ProtonAccounts.getAccounts().length > 1;

    const showPreview = s.notificationPreviewText !== false;

    if (newMessages.length === 1) {
      const msg = newMessages[0];
      const sender = (msg.Sender && msg.Sender.Name) ||
                     (msg.Sender && msg.Sender.Address) || ProtonI18n.t('unknown');
      const subject = msg.Subject || ProtonI18n.t('noSubject');
      const title = multiAccount && accountEmail
        ? `${sender} (${accountEmail})`
        : sender;

      let message = subject;
      if (showPreview && msg._snippet) {
        message = subject + '\n' + msg._snippet;
      }

      const notifId = `proton-conv-${msg.ConversationID || msg.ID}`;
      _notificationData.set(notifId, {
        messageId: msg.ID,
        accountId: accountId || msg._accountId,
      });

      await browser.notifications.create(notifId, {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title,
        message,
      });
    } else {
      const title = multiAccount && accountEmail
        ? `Proton Mail: ${accountEmail}`
        : 'Proton Mail';

      let message = ProtonI18n.t('newMessages', newMessages.length);
      if (showPreview) {
        const subjects = newMessages.slice(0, 3).map(m => m.Subject || ProtonI18n.t('noSubject'));
        message = subjects.join(', ');
        if (newMessages.length > 3) message += ' ' + ProtonI18n.t('andNMore', newMessages.length - 3);
      }

      const notifId = 'proton-multi-' + Date.now();
      await browser.notifications.create(notifId, {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title,
        message,
      });
    }
  }

  async function handleClick(notificationId) {
    browser.notifications.clear(notificationId);

    const s = await getSettings();
    const action = s.notificationClickAction || 'openMessage';
    const msgData = _notificationData.get(notificationId);
    _notificationData.delete(notificationId);

    switch (action) {
      case 'openInbox':
        browser.tabs.create({ url: ProtonAccounts.getMailUrl() });
        break;

      case 'openMessage':
        if (notificationId.startsWith('proton-conv-')) {
          const convId = notificationId.replace('proton-conv-', '');
          browser.tabs.create({ url: ProtonAccounts.getMailUrl(convId) });
        } else {
          browser.tabs.create({ url: ProtonAccounts.getMailUrl() });
        }
        break;

      case 'markRead':
        if (msgData) {
          try {
            await ProtonAccounts.markAsRead(msgData.accountId, [msgData.messageId]);
            ProtonPoller.poll();
          } catch (e) {
            console.warn('[ProtonNotifier] Mark read failed:', e.message);
          }
        }
        break;

      case 'archive':
        if (msgData) {
          try {
            await ProtonAccounts.archiveMessages(msgData.accountId, [msgData.messageId]);
            ProtonPoller.poll();
          } catch (e) {
            console.warn('[ProtonNotifier] Archive failed:', e.message);
          }
        }
        break;

      case 'none':
        break;
    }
  }

  // Track which accounts we've already alerted about, so a permanent auth
  // failure produces one notification, not one per poll cycle / SW lifetime.
  const _authErrorNotified = new Set();

  /**
   * One-time desktop notification when an account permanently loses its
   * session ('reauth': invalid refresh token) or access ('disabled':
   * account deleted/disabled server-side). Clicking opens nothing special:
   * the popup shows the matching "Sign in" banner.
   */
  async function notifyAuthError(accountEmail, reason) {
    if (_authErrorNotified.has(accountEmail)) return;
    _authErrorNotified.add(accountEmail);

    const s = await getSettings();
    if (s.notificationsEnabled === false) return;

    const body = reason === 'disabled'
      ? ProtonI18n.t('notifAccountDisabled')
      : ProtonI18n.t('notifSignInAgain');
    await browser.notifications.create(`proton-autherror-${accountEmail}`, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: accountEmail,
      message: body,
    });
  }

  function seedNotifiedIds(messages) {
    for (const m of messages) {
      _notifiedIds.add(m.ID);
    }
    _trimTrackedIds();
  }

  function init() {
    browser.notifications.onClicked.addListener(handleClick);
  }

  return {
    init,
    notifyNewMessages,
    notifyAuthError,
    seedNotifiedIds,
    playSound,
  };
})();
