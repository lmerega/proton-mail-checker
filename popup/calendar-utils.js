/**
 * Calendar invite detection, rendering, and RSVP for the popup.
 *
 * Handles ICS parsing (RFC 5545), calendar invite UI rendering,
 * and RSVP button interactions (Accept/Tentative/Decline).
 *
 * Extracted from popup.js to reduce that file's size.
 * Dependencies are injected via function parameters to avoid
 * coupling to popup.js internals.
 */

const PopupCalendar = (() => {

  /**
   * Parse an ICS (iCalendar) text into a structured event object.
   *
   * @param {string} text - Raw ICS text (RFC 5545).
   * @returns {object|null} Parsed event or null if invalid/incomplete.
   */
  function parseICS(text) {
    // Unfold lines (RFC 5545: continuation lines start with space/tab)
    const unfolded = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
    const lines = unfolded.split(/\r\n|\n/);

    let method = null, inEvent = false;
    let uid = '', summary = '', location = '';
    let dtstartRaw = '', dtendRaw = '', dtstampRaw = '';
    let sequence = '', recurrenceIdRaw = '';
    let organizerName = '', organizerEmail = '';
    const attendees = [];

    for (const line of lines) {
      // Split each content line into its property NAME and value. RFC 5545
      // lets ANY property carry parameters between the name and the ':',
      // e.g. "SUMMARY;LANGUAGE=en-US:Title" (Microsoft/Outlook does this for
      // SUMMARY / LOCATION / DESCRIPTION). Match on the name, not "NAME:",
      // otherwise a parameterised SUMMARY is missed, the event fails the
      // required-field check below, and the invite silently falls back to a
      // plain attachment instead of rendering the RSVP card.
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const prop = line.slice(0, colonIdx).split(';')[0].trim().toUpperCase();
      const value = line.slice(colonIdx + 1);

      if (prop === 'METHOD') method = value.trim();
      if (prop === 'BEGIN' && value.trim().toUpperCase() === 'VEVENT') inEvent = true;
      if (prop === 'END' && value.trim().toUpperCase() === 'VEVENT') inEvent = false;
      if (!inEvent) continue;

      if (prop === 'UID') uid = value.trim();
      else if (prop === 'SUMMARY') summary = value.trim();
      else if (prop === 'LOCATION') location = value.trim();
      else if (prop === 'DTSTART') dtstartRaw = line;
      else if (prop === 'DTEND') dtendRaw = line;
      else if (prop === 'DTSTAMP') dtstampRaw = line;
      // SEQUENCE + RECURRENCE-ID must be echoed in REPLY messages so the
      // organizer matches the RSVP to the right revision / right instance
      // of a recurring event (WebClients keeps both in propertiesToKeep).
      else if (prop === 'SEQUENCE') sequence = value.trim();
      else if (prop === 'RECURRENCE-ID') recurrenceIdRaw = line;
      else if (prop === 'ORGANIZER') {
        const cnMatch = line.match(/CN=([^;:]+)/i);
        organizerName = cnMatch ? cnMatch[1].replace(/^"|"$/g, '') : '';
        const mailMatch = line.match(/mailto:([^\s;>]+)/i);
        organizerEmail = mailMatch ? mailMatch[1] : '';
      } else if (prop === 'ATTENDEE') {
        const cn = (line.match(/CN=([^;:]+)/i) || [])[1] || '';
        const ps = (line.match(/PARTSTAT=([^;:]+)/i) || [])[1] || 'NEEDS-ACTION';
        const tok = (line.match(/X-PM-TOKEN=([^;:]+)/i) || [])[1] || '';
        const mail = (line.match(/mailto:([^\s;>]+)/i) || [])[1] || '';
        attendees.push({ name: cn.replace(/^"|"$/g, ''), email: mail, partstat: ps, pmToken: tok });
      }
    }

    const m = method ? method.toUpperCase() : '';
    if (!m || !uid || !summary) return null;

    function parseICSDate(raw) {
      if (!raw) return { date: null, tz: null, rawProp: raw };
      const tzMatch = raw.match(/TZID=([^;:]+)/i);
      const tz = tzMatch ? tzMatch[1] : null;
      const valMatch = raw.match(/:(\d{8}T?\d{0,6}Z?)$/);
      if (!valMatch) return { date: null, tz, rawProp: raw };
      const v = valMatch[1];
      const y = +v.slice(0, 4), mo = +v.slice(4, 6) - 1, d = +v.slice(6, 8);
      const allDay = v.length === 8;
      const h = allDay ? 0 : +v.slice(9, 11), mn = allDay ? 0 : +v.slice(11, 13), s = allDay ? 0 : +v.slice(13, 15);
      const isUTC = v.endsWith('Z');
      const date = isUTC ? new Date(Date.UTC(y, mo, d, h, mn, s)) : new Date(y, mo, d, h, mn, s);
      return { date, tz, allDay, rawProp: raw };
    }

    const start = parseICSDate(dtstartRaw);
    const end = parseICSDate(dtendRaw);

    return {
      method, uid, summary, location,
      dtstart: start.date, dtend: end.date,
      timezone: start.tz, allDay: start.allDay,
      dtstartRaw, dtendRaw, dtstampRaw,
      sequence, recurrenceIdRaw,
      organizer: { name: organizerName || organizerEmail, email: organizerEmail },
      attendees,
    };
  }

  /**
   * Normalise an email for owner-matching: lowercase + strip sub-addressing
   * (the "+tag" before the @). A Proton plus-alias such as
   * mail+vcarb@olausson.de is delivered to, and owned by, the base address
   * mail@olausson.de, so an invite addressed to the alias must still resolve to
   * the account's own address for the RSVP own-status highlight + reply.
   */
  function _baseEmail(email) {
    const s = String(email || '').toLowerCase().trim();
    const at = s.indexOf('@');
    if (at <= 0) return s;
    return s.slice(0, at).split('+')[0] + s.slice(at);
  }

  /**
   * Encode an ICS parameter value (RFC 5545 + RFC 6868).
   * Quotes the value when it contains : ; or , and caret-encodes characters
   * that may never appear in parameter values (DQUOTE, ^, newlines) instead
   * of silently stripping them: 'O"Brien' survives as O^'Brien rather than
   * becoming OBrien.
   */
  function _icsParamValue(v) {
    const s = String(v || '')
      .replace(/\^/g, '^^')
      .replace(/\r?\n/g, '^n')
      .replace(/"/g, "^'");
    return /[;:,]/.test(s) ? '"' + s + '"' : s;
  }

  /**
   * Build an ICS REPLY message for an RSVP response.
   *
   * @param {object} event - Parsed event from parseICS().
   * @param {string} attendeeEmail - Responding attendee's email.
   * @param {string} partstat - ACCEPTED, TENTATIVE, or DECLINED.
   * @returns {string} ICS REPLY text.
   */
  function buildRsvpICS(event, attendeeEmail, partstat) {
    // A REPLY must echo the original event's DTSTART so the organizer can
    // match it to their copy. Fabricating "now" produces replies that strict
    // servers (Exchange) reject or mis-match. Upstream rejects invites without
    // a usable start time (UNEXPECTED_FLOATING_TIME in icsSurgery); we refuse
    // to build the reply and let the caller surface rsvpFailed.
    if (!event.dtstartRaw) return null;

    const now = new Date();
    const stamp = now.getUTCFullYear().toString() +
      String(now.getUTCMonth() + 1).padStart(2, '0') +
      String(now.getUTCDate()).padStart(2, '0') + 'T' +
      String(now.getUTCHours()).padStart(2, '0') +
      String(now.getUTCMinutes()).padStart(2, '0') +
      String(now.getUTCSeconds()).padStart(2, '0') + 'Z';

    const lines = [
      'BEGIN:VCALENDAR',
      'PRODID:-//LibreMail for Proton//EN',
      'VERSION:2.0',
      'METHOD:REPLY',
      'BEGIN:VEVENT',
      'UID:' + event.uid,
      'DTSTAMP:' + stamp,
      // Echo SEQUENCE (default 0 per RFC 5545) so Google/Outlook organizers
      // match the reply to the right revision of the event.
      'SEQUENCE:' + (event.sequence || '0'),
      event.dtstartRaw,
    ];
    if (event.dtendRaw) lines.push(event.dtendRaw);
    // A reply to ONE instance of a recurring event must carry RECURRENCE-ID,
    // otherwise the organizer applies the RSVP to the whole series.
    if (event.recurrenceIdRaw) lines.push(event.recurrenceIdRaw);
    lines.push(
      'SUMMARY:' + event.summary,
      'ORGANIZER;CN=' + _icsParamValue(event.organizer.name) + ':mailto:' + event.organizer.email,
      'ATTENDEE;PARTSTAT=' + partstat + ':mailto:' + attendeeEmail,
      'END:VEVENT',
      'END:VCALENDAR',
    );
    return lines.join('\r\n');
  }

  // Proton attendee Status codes -> display. 0=pending 1=tentative 2=declined 3=accepted.
  const STATUS_ICONS = { 3: '✅', 1: '❓', 2: '❌', 0: '⏳' };
  const STATUS_LABELS = { 3: 'Accepted', 1: 'Tentative', 2: 'Declined', 0: 'Pending' };
  // ICS PARTSTAT -> Proton Status code, used to seed the badge before the live fetch.
  const PARTSTAT_TO_STATUS = { 'ACCEPTED': 3, 'TENTATIVE': 1, 'DECLINED': 2, 'NEEDS-ACTION': 0 };

  /** Is this rendered row the SPECIFIC attendee we resolved as "us"? Match on
   *  EXACT email identity: the resolved own-attendee is itself one of the rendered
   *  rows, so its email equals that row's email. We deliberately do NOT match by
   *  +alias base class here: that would also stamp a second owned-alias
   *  co-attendee row (e.g. an invite listing both mail@ and mail+vcarb@) with our
   *  status. The +alias↔base reconciliation stays in the server matcher below. */
  function _isSelfRow(ae, selfEmail) {
    if (!ae || !selfEmail) return false;
    return (ae.email || '').toLowerCase() === String(selfEmail).toLowerCase();
  }

  /** Paint a row's status badge and remember the status on the entry. */
  function _paintRow(ae, status) {
    if (STATUS_ICONS[status] === undefined) return;
    ae.badge.textContent = ' ' + STATUS_ICONS[status];
    ae.badge.title = STATUS_LABELS[status];
    ae._status = status;
  }

  /** Recompute the "(n yes, n pending, ...)" summary from the rows' statuses. */
  function _recountAttendees(attEntries, attText, event) {
    if (!attText) return;
    let accepted = 0, tentative = 0, declined = 0, pending = 0, known = 0;
    for (const ae of attEntries) {
      const s = ae._status;
      if (s === undefined) continue;
      known++;
      if (s === 3) accepted++;
      else if (s === 1) tentative++;
      else if (s === 2) declined++;
      else pending++;
    }
    if (!known) return;
    const parts = [];
    if (accepted) parts.push(accepted + ' yes');
    if (tentative) parts.push(tentative + ' maybe');
    if (declined) parts.push(declined + ' no');
    if (pending) parts.push(pending + ' pending');
    if (parts.length) {
      attText.textContent = event.attendees.length + ' ' + ProtonI18n.t('attendees')
        + ' (' + parts.join(', ') + ')';
    }
  }

  /**
   * Refresh attendee status badges from the calendar API.
   *
   * @param {object} event - Parsed event.
   * @param {string} accountId
   * @param {Array} attEntries - Attendee DOM entries with { badge, token, email, _status }.
   * @param {HTMLElement} attText - Attendee count text element.
   * @param {HTMLElement} buttonsEl - Buttons container (disabled if event not found).
   * @param {HTMLElement} statusEl - Status text element.
   * @param {object} [selfChoice] - { email, status }: the status the user JUST chose;
   *   prevents our own row being downgraded to "pending" by a read-after-write
   *   stale calendar response right after the RSVP PUT.
   */
  function refreshCalendarBadges(event, accountId, attEntries, attText, buttonsEl, statusEl, selfChoice) {
    browser.runtime.sendMessage({
      type: 'GET_CALENDAR_ATTENDEES', accountId, eventUID: event.uid,
      recurrenceId: event.recurrenceIdRaw || '',
    }).then(result => {
      if (result && result.notFound) {
        if (statusEl) {
          statusEl.textContent = ProtonI18n.t('eventNotInCalendar');
          statusEl.style.color = '#ffaa00';
        }
        if (buttonsEl) {
          buttonsEl.querySelectorAll('.calendar-invite-btn').forEach(b => { b.disabled = true; });
        }
        return;
      }

      if (!result || !result.attendees) return;
      for (let idx = 0; idx < attEntries.length; idx++) {
        const ae = attEntries[idx];
        const aeEmail = (ae.email || '').toLowerCase();
        // Match by token (internal invites) → decrypted email → +alias base
        // email. NO positional fallback: the ICS attendee list and Proton's
        // attendee list aren't in the same order, so index-alignment mislabeled
        // statuses (e.g. attributing a room's "accepted" to the wrong person).
        // If none match, leave the badge at its original ICS PARTSTAT.
        const match = (ae.token && result.attendees.find(ra => ra.Token === ae.token))
          || (aeEmail && result.attendees.find(ra => (ra.Email || '').toLowerCase() === aeEmail))
          || (aeEmail && result.attendees.find(ra => _baseEmail(ra.Email || '') === _baseEmail(aeEmail)))
          || null;
        let status = match ? match.Status : ae._status;
        // Never downgrade our own freshly-chosen status: a GET issued moments
        // after the PUT can still report 0/pending (read-after-write lag).
        if (selfChoice && _isSelfRow(ae, selfChoice.email) && (status === 0 || status === undefined)) {
          status = selfChoice.status;
        }
        if (status !== undefined) _paintRow(ae, status);
      }
      _recountAttendees(attEntries, attText, event);
    }).catch(() => {});
  }

  /**
   * Render a calendar invite into the given container element.
   *
   * @param {object} event - Parsed event from parseICS().
   * @param {string} accountId
   * @param {string} rawIcs - Raw ICS text (unused currently, kept for future use).
   * @param {object} ctx - Context from popup.js:
   * @param {HTMLElement} ctx.containerEl - Calendar invite DOM container.
   * @param {Function} ctx.getSelectedMsg - Returns the currently selected message.
   * @param {Function} ctx.showToast - Show a toast notification.
   */
  function renderCalendarInvite(event, accountId, rawIcs, ctx) {
    const { containerEl: hostEl, getSelectedMsg, showToast } = ctx;
    hostEl.classList.remove('hidden');

    // Each event lives in its own sub-card so a single message with
    // multiple .ics attachments (multi-leg flight, group booking,
    // etc.) renders one block per event. The caller `detectCalendarInvite`
    // is responsible for clearing the outer container before the first
    // render. We only append here.
    const containerEl = document.createElement('div');
    containerEl.className = 'calendar-invite-card';
    if (hostEl.childElementCount > 0) {
      // Visual gap between stacked event cards in a multi-event message.
      containerEl.style.marginTop = '8px';
    }
    hostEl.appendChild(containerEl);

    // Header
    const header = document.createElement('div');
    header.className = 'calendar-invite-header';
    const icon = document.createElement('span');
    icon.className = 'calendar-invite-icon';
    icon.textContent = '\uD83D\uDCC5';
    const title = document.createElement('span');
    title.className = 'calendar-invite-title';
    title.textContent = event.summary;
    header.append(icon, title);

    // Details
    const details = document.createElement('div');
    details.className = 'calendar-invite-details';

    // Date/time
    if (event.dtstart) {
      const dateOpts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
      const timeOpts = { hour: '2-digit', minute: '2-digit' };
      // A zoned DTSTART (TZID=…) is parsed as a local wall-clock Date, so show
      // it as written: the time the organizer specified (matches Proton's
      // widget). We deliberately do NOT pass event.timezone to Intl here: it's
      // often a Windows zone name ("W. Europe Standard Time") that throws
      // "invalid time zone", and even a valid IANA name would double-convert a
      // wall-clock Date. UTC times (…Z) have no event.timezone and still render
      // in the viewer's local zone.
      let dateStr = event.dtstart.toLocaleDateString(undefined, dateOpts);
      if (!event.allDay) {
        dateStr += ', ' + event.dtstart.toLocaleTimeString(undefined, timeOpts);
        if (event.dtend) dateStr += ' - ' + event.dtend.toLocaleTimeString(undefined, timeOpts);
      }
      const dateRow = document.createElement('div');
      dateRow.className = 'calendar-invite-detail';
      dateRow.innerHTML = '<span class="calendar-invite-detail-icon">\uD83D\uDD52</span>';
      const dateText = document.createElement('span');
      dateText.textContent = dateStr;
      dateRow.appendChild(dateText);
      details.appendChild(dateRow);
    }

    // Organizer
    if (event.organizer.email) {
      const orgRow = document.createElement('div');
      orgRow.className = 'calendar-invite-detail';
      orgRow.innerHTML = '<span class="calendar-invite-detail-icon">\uD83D\uDC64</span>';
      const orgText = document.createElement('span');
      orgText.textContent = event.organizer.name || event.organizer.email;
      orgRow.appendChild(orgText);
      details.appendChild(orgRow);
    }

    // Attendees
    let attText = null;
    const attEntries = [];
    if (event.attendees.length > 0) {
      const attRow = document.createElement('div');
      attRow.className = 'calendar-invite-detail';
      attRow.innerHTML = '<span class="calendar-invite-detail-icon">\uD83D\uDC65</span>';
      attText = document.createElement('span');
      attText.className = 'calendar-invite-attendees-toggle';
      attText.textContent = event.attendees.length + ' ' + ProtonI18n.t('attendees');
      attText.title = event.attendees.map(a => a.name ? a.name + ' <' + a.email + '>' : a.email).join('\n');
      attRow.appendChild(attText);

      const attList = document.createElement('div');
      attList.className = 'calendar-invite-attendee-list hidden';
      for (const a of event.attendees) {
        const entry = document.createElement('div');
        entry.className = 'calendar-invite-attendee';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = a.name ? a.name + ' <' + a.email + '>' : a.email;
        entry.appendChild(nameSpan);
        const badge = document.createElement('span');
        badge.className = 'calendar-invite-attendee-status';
        entry.appendChild(badge);
        const ae = { entry, badge, token: a.pmToken, email: a.email };
        // Seed the badge from the ICS PARTSTAT; the live calendar fetch overrides it.
        _paintRow(ae, PARTSTAT_TO_STATUS[(a.partstat || '').toUpperCase()] ?? 0);
        attEntries.push(ae);
        attList.appendChild(entry);
      }
      attText.addEventListener('click', () => attList.classList.toggle('hidden'));
      attRow.appendChild(attList);
      details.appendChild(attRow);
    }

    // Location
    if (event.location) {
      const locRow = document.createElement('div');
      locRow.className = 'calendar-invite-detail';
      locRow.innerHTML = '<span class="calendar-invite-detail-icon">\uD83D\uDCCD</span>';
      const locText = document.createElement('span');
      locText.textContent = event.location;
      locRow.appendChild(locText);
      details.appendChild(locRow);
    }

    const methodUpper = event.method.toUpperCase();

    // CANCEL: show red notice, no buttons
    if (methodUpper === 'CANCEL') {
      const notice = document.createElement('div');
      notice.className = 'calendar-invite-status';
      notice.style.color = '#c92a2a';
      notice.style.fontWeight = '600';
      notice.style.fontSize = '13px';
      notice.textContent = '\u274C ' + ProtonI18n.t('eventCancelled');
      containerEl.append(header, details, notice);
      return;
    }

    // Non-REQUEST methods: show inline method label + a single
    // action row (Open in Mail + calendar action) at the bottom.
    if (methodUpper !== 'REQUEST') {
      const methodLabels = {
        PUBLISH: ProtonI18n.t('eventPublished'),
        REPLY: ProtonI18n.t('eventReply'),
        COUNTER: ProtonI18n.t('eventCounter'),
        DECLINECOUNTER: ProtonI18n.t('eventDeclineCounter'),
        ADD: ProtonI18n.t('eventUpdated'),
        REFRESH: ProtonI18n.t('eventRefreshRequested'),
      };

      // Remove ICS-only attendee row (REPLY only has the responder, incomplete)
      // We'll replace it with the full list from Calendar API below
      if (attText) {
        const icsAttRow = attText.closest('.calendar-invite-detail');
        if (icsAttRow) icsAttRow.remove();
      }

      // Inline the method label into the first detail row (next to the
      // date) instead of giving it its own line.
      const firstDetail = details.querySelector('.calendar-invite-detail span:not(.calendar-invite-detail-icon)');
      if (firstDetail) {
        const tag = document.createElement('span');
        tag.className = 'calendar-invite-method-inline';
        tag.textContent = methodLabels[methodUpper] || methodUpper;
        firstDetail.parentNode.appendChild(tag);
      } else {
        const desc = document.createElement('div');
        desc.className = 'calendar-invite-status';
        desc.textContent = methodLabels[methodUpper] || methodUpper;
        details.appendChild(desc);
      }

      // PUBLISH/ADD/REFRESH are one-way notifications of an event
      // (flight confirmations, hotel bookings, etc.). We offer the
      // user a primary "Add to / Open in Proton Calendar" action.
      // For REPLY / COUNTER / DECLINECOUNTER, only Open-in-Mail is
      // useful, and it stays full-width.
      const importableMethods = new Set(['PUBLISH', 'ADD', 'REFRESH']);
      const isImportable = importableMethods.has(methodUpper) && typeof PopupCalendarAdd !== 'undefined';

      const actions = document.createElement('div');
      actions.className = 'calendar-invite-actions';
      actions.style.marginTop = '4px';

      const openBtn = document.createElement('button');
      openBtn.className = 'calendar-invite-btn';
      openBtn.type = 'button';
      if (isImportable) {
        // Demote Open-in-Mail to a secondary icon button when the
        // primary action is the calendar one.
        openBtn.classList.add('calendar-open-mail-btn');
        openBtn.title = ProtonI18n.t('openInProtonMail');
        openBtn.setAttribute('aria-label', ProtonI18n.t('openInProtonMail'));
        openBtn.textContent = '✉'; // ✉
      } else {
        openBtn.textContent = ProtonI18n.t('openInProtonMail');
      }
      openBtn.addEventListener('click', () => {
        const sel = getSelectedMsg();
        browser.runtime.sendMessage({
          type: 'RESOLVE_MAIL_URL',
          conversationId: sel.ConversationID,
          messageId: sel.ID,
          accountId: sel._accountId,
        }).then(result => {
          const url = result && (result.url || result.loginUrl);
          if (url) { browser.tabs.create({ url }); window.close(); }
        });
      });

      containerEl.append(header, details, actions);

      // Render the calendar action (Add or Open) BEFORE Open-in-Mail
      // so the primary action sits on the left. PopupCalendarAdd
      // appends its button(s) into the shared actions row, then we
      // append the demoted Open-in-Mail button to the right.
      if (isImportable) {
        PopupCalendarAdd.render(event, rawIcs, accountId, actions, ctx).catch(e => {
          console.warn('[CalendarAdd] render failed:', e.message);
        });
      }
      actions.appendChild(openBtn);

      // Fetch all attendees from Calendar API and show with live statuses
      if (event.uid) {
        browser.runtime.sendMessage({
          type: 'GET_CALENDAR_ATTENDEES', accountId, eventUID: event.uid,
        }).then(result => {
          if (!result || result.notFound || !result.attendees || result.attendees.length === 0) return;

          const statusIcons = { 3: '\u2705', 1: '\u2753', 2: '\u274C', 0: '\u23F3' };
          const statusLabels = { 3: 'Accepted', 1: 'Tentative', 2: 'Declined', 0: 'Pending' };
          let accepted = 0, tentative = 0, declined = 0, pending = 0;

          const attRow = document.createElement('div');
          attRow.className = 'calendar-invite-detail';
          attRow.innerHTML = '<span class="calendar-invite-detail-icon">\uD83D\uDC65</span>';

          const liveAttText = document.createElement('span');
          liveAttText.className = 'calendar-invite-attendees-toggle';
          attRow.appendChild(liveAttText);

          const attList = document.createElement('div');
          attList.className = 'calendar-invite-attendee-list hidden';

          for (const att of result.attendees) {
            // Get email from decrypted calendar data, fall back to ICS match
            const icsMatch = event.attendees.find(a => a.pmToken && a.pmToken === att.Token);
            const email = att.Email || (icsMatch ? icsMatch.email : '');
            const name = icsMatch ? icsMatch.name : '';
            const label = name ? name + ' <' + email + '>' : email || ProtonI18n.t('attendees');

            const entry = document.createElement('div');
            entry.className = 'calendar-invite-attendee';
            const nameSpan = document.createElement('span');
            nameSpan.textContent = label;
            entry.appendChild(nameSpan);
            const badge = document.createElement('span');
            badge.className = 'calendar-invite-attendee-status';
            if (statusIcons[att.Status] !== undefined) {
              badge.textContent = ' ' + statusIcons[att.Status];
              badge.title = statusLabels[att.Status];
            }
            entry.appendChild(badge);
            attList.appendChild(entry);

            if (att.Status === 3) accepted++;
            else if (att.Status === 1) tentative++;
            else if (att.Status === 2) declined++;
            else pending++;
          }

          const parts = [];
          if (accepted) parts.push(accepted + ' yes');
          if (tentative) parts.push(tentative + ' maybe');
          if (declined) parts.push(declined + ' no');
          if (pending) parts.push(pending + ' pending');
          liveAttText.textContent = result.attendees.length + ' ' + ProtonI18n.t('attendees')
            + (parts.length ? ' (' + parts.join(', ') + ')' : '');

          liveAttText.addEventListener('click', () => attList.classList.toggle('hidden'));
          attRow.appendChild(attList);

          // Add attendee row to the details section
          details.appendChild(attRow);
        }).catch(() => {});
      }

      return;
    }

    // REQUEST: show RSVP buttons
    const buttons = document.createElement('div');
    buttons.className = 'calendar-invite-buttons';

    // Resolve which attendee is "us" once: match the event attendees against
    // THIS account's own sendable addresses (NOT the message recipient list,
    // which also contains co-recipients like external attendees: matching
    // that could pick the wrong identity and send the RSVP from an address the
    // account doesn't own → "Invalid sender"). Shared by the RSVP buttons and
    // the live-status pre-select below.
    const myAttPromise = (async () => {
      let ownedEmails = [];
      try {
        const addrs = await browser.runtime.sendMessage({ type: 'GET_ADDRESSES', accountId });
        ownedEmails = (addrs || []).map(a => (a.Email || '').toLowerCase());
      } catch (e) { /* fall back to the account's primary email below */ }
      const acctEmail = ((getSelectedMsg() && getSelectedMsg()._accountEmail) || '').toLowerCase();
      const owned = acctEmail ? ownedEmails.concat([acctEmail]) : ownedEmails;
      // Prefer an exact match; fall back to sub-address (+tag) matching so an
      // invite addressed to a plus-alias (mail+vcarb@olausson.de) still resolves
      // to the account that owns the base address (mail@olausson.de). Without
      // this, no attendee matches "us" → the own-status button never lights up.
      const att = event.attendees.find(a => owned.includes(a.email.toLowerCase()))
        || event.attendees.find(a => owned.some(o => _baseEmail(o) === _baseEmail(a.email)))
        || null;
      if (!att) return null;
      // The RSVP must be SENT from a real owned address: a +alias isn't
      // sendable ("Invalid sender"). Use an exact owned address, else the owned
      // one sharing the attendee's base local-part, else the attendee email.
      const lower = att.email.toLowerCase();
      const sendFrom = owned.includes(lower)
        ? lower
        : (owned.find(o => _baseEmail(o) === _baseEmail(lower)) || lower);
      return { att, sendFrom };
    })();

    const btnData = [
      { label: ProtonI18n.t('accept'), partstat: 'ACCEPTED', cls: 'accepted', apiStatus: 3 },
      { label: ProtonI18n.t('tentative'), partstat: 'TENTATIVE', cls: 'tentative', apiStatus: 1 },
      { label: ProtonI18n.t('decline'), partstat: 'DECLINED', cls: 'declined', apiStatus: 2 },
    ];

    const statusEl = document.createElement('div');
    statusEl.className = 'calendar-invite-status';

    const allBtns = [];
    for (const bd of btnData) {
      const btn = document.createElement('button');
      btn.className = 'calendar-invite-btn';
      btn.textContent = bd.label;
      allBtns.push({ btn, bd });

      btn.addEventListener('click', async () => {
        buttons.querySelectorAll('.calendar-invite-btn').forEach(b => {
          b.disabled = true;
          b.classList.remove('accepted', 'tentative', 'declined');
        });
        btn.classList.add(bd.cls);
        statusEl.textContent = ProtonI18n.t('rsvpSending');

        const resolved = await myAttPromise;
        if (!resolved) {
          // None of this account's addresses is an attendee: can't RSVP as it.
          statusEl.textContent = ProtonI18n.t('rsvpFailed');
          buttons.querySelectorAll('.calendar-invite-btn').forEach(b => b.disabled = false);
          return;
        }
        const myAtt = resolved.att;
        // The reply's ATTENDEE echoes the invited address (the +alias) so the
        // organizer matches it; the message is SENT from a real owned address.
        const attendeeEmail = myAtt.email;
        const senderAddress = resolved.sendFrom;
        const icsReply = buildRsvpICS(event, attendeeEmail, bd.partstat);
        if (!icsReply) {
          // Invite had no usable DTSTART: a fabricated reply would be
          // rejected/mismatched by the organizer's server.
          statusEl.textContent = ProtonI18n.t('rsvpFailed');
          buttons.querySelectorAll('.calendar-invite-btn').forEach(b => b.disabled = false);
          return;
        }
        const actionKey = bd.partstat === 'ACCEPTED' ? 'hasAccepted'
          : bd.partstat === 'TENTATIVE' ? 'hasTentativelyAccepted' : 'hasDeclined';
        const htmlBody = '<div>' + ProtonI18n.t(actionKey, attendeeEmail, event.summary) + '</div>';
        const subjectKey = bd.partstat === 'ACCEPTED' ? 'acceptedSubject'
          : bd.partstat === 'TENTATIVE' ? 'tentativeSubject' : 'declinedSubject';
        const subject = ProtonI18n.t(subjectKey, event.summary);

        try {
          const result = await browser.runtime.sendMessage({
            type: 'CALENDAR_RSVP',
            accountId,
            organizerEmail: event.organizer.email,
            subject,
            htmlBody,
            icsData: icsReply,
            senderAddress,
            attendeeEmail,
            eventUID: event.uid,
            recurrenceId: event.recurrenceIdRaw || '',
            attendeeToken: myAtt.pmToken || '',
            partstat: bd.partstat,
          });
          if (result && result.error) throw new Error(result.error);
          const confirmKey = bd.partstat === 'ACCEPTED' ? 'rsvpAccepted'
            : bd.partstat === 'TENTATIVE' ? 'rsvpTentative' : 'rsvpDeclined';
          statusEl.textContent = ProtonI18n.t(confirmKey);
          // Optimistically reflect OUR choice in the attendee list right away so
          // the user doesn't have to close + reopen the email to see it. We know
          // which row is ours (the resolved attendee's email); the server
          // reconcile below refreshes everyone else and won't downgrade our row.
          for (const ae of attEntries) {
            if (_isSelfRow(ae, myAtt.email)) _paintRow(ae, bd.apiStatus);
          }
          _recountAttendees(attEntries, attText, event);
          refreshCalendarBadges(event, accountId, attEntries, attText, buttons, statusEl,
            { email: myAtt.email, status: bd.apiStatus });
        } catch (e) {
          statusEl.textContent = ProtonI18n.t('rsvpFailed');
          buttons.querySelectorAll('.calendar-invite-btn').forEach(b => b.disabled = false);
          showToast(ProtonI18n.t('rsvpFailed') + ': ' + e.message);
        }
      });
      buttons.appendChild(btn);
    }

    containerEl.append(header, details, buttons, statusEl);

    // Fetch live attendee statuses from calendar API (async, non-blocking)
    if (event.uid && event.attendees.length > 0) {
      refreshCalendarBadges(event, accountId, attEntries, attText, buttons, statusEl);
    }

    // Pre-select button based on live calendar API status
    if (event.uid) {
      browser.runtime.sendMessage({
        type: 'GET_CALENDAR_ATTENDEES', accountId, eventUID: event.uid,
        recurrenceId: event.recurrenceIdRaw || '',
      }).then(async result => {
        if (!result || !result.attendees) return;
        const resolved = await myAttPromise;
        const myAtt = resolved && resolved.att;
        const myToken = myAtt ? myAtt.pmToken : '';
        const myEmail = ((myAtt && myAtt.email) || '').toLowerCase();
        // Identify OUR attendee: by X-PM-TOKEN (internal invites) or by our
        // decrypted email (external invites carry no token). No blind
        // "attendees[0]" fallback: that highlighted whichever attendee was
        // listed first (often a co-invitee), so an external-invite RSVP never
        // lit up the right button. Email match falls back to the base address
        // so a plus-alias invite matches the calendar's base-address attendee.
        let myCalAtt = myToken ? result.attendees.find(a => a.Token === myToken) : null;
        if (!myCalAtt && myEmail) {
          myCalAtt = result.attendees.find(a => (a.Email || '').toLowerCase() === myEmail)
            || result.attendees.find(a => _baseEmail(a.Email) === _baseEmail(myEmail));
        }
        if (myCalAtt && myCalAtt.Status !== 0) {
          const statusToPartstat = { 3: 'ACCEPTED', 1: 'TENTATIVE', 2: 'DECLINED' };
          const ps = statusToPartstat[myCalAtt.Status];
          if (ps) {
            for (const { btn, bd } of allBtns) {
              if (bd.partstat === ps) btn.classList.add(bd.cls);
            }
            const confirmKey = ps === 'ACCEPTED' ? 'rsvpAccepted'
              : ps === 'TENTATIVE' ? 'rsvpTentative' : 'rsvpDeclined';
            statusEl.textContent = ProtonI18n.t(confirmKey);
          }
        }
      }).catch(() => {});
    }
  }

  /**
   * Detect and render a calendar invite from a message's attachments.
   *
   * @param {object} fullMsg - Full message object with Attachments array.
   * @param {string} accountId
   * @param {object} ctx - Context: { containerEl, getSelectedMsg, showToast }
   */
  async function detectCalendarInvite(fullMsg, accountId, ctx) {
    const { containerEl } = ctx;
    containerEl.textContent = '';
    containerEl.classList.add('hidden');

    const atts = fullMsg.Attachments || [];
    // Some emails (multi-leg flight confirmations, group bookings,
    // etc.) carry one .ics per event. Render an invite block for each.
    const icsAtts = atts.filter(a =>
      a.MIMEType === 'text/calendar' ||
      (a.Name && a.Name.toLowerCase().endsWith('.ics'))
    );
    if (!icsAtts.length) return;

    // Fetch + parse all .ics attachments in parallel.
    const parsed = await Promise.all(icsAtts.map(async (att) => {
      try {
        const result = await browser.runtime.sendMessage({
          type: 'GET_ATTACHMENT', attachmentId: att.ID, accountId,
          keyPackets: att.KeyPackets || null,
        });
        if (!result || result.error || !result.data) return null;
        const bytes = ProtonBinary.base64ToUint8(result.data);
        const icsText = new TextDecoder('utf-8').decode(bytes);
        const event = parseICS(icsText);
        if (!event) return null;
        return { event, icsText };
      } catch (e) {
        console.warn('[Calendar] Failed to fetch invite attachment:', e.message);
        return null;
      }
    }));

    // Render each valid event into the same container. renderCalendarInvite
    // appends (it doesn't replace), so multiple blocks stack naturally.
    // Dedupe by event UID (+ method): some providers (notably Google Calendar)
    // attach the SAME event twice (the inline text/calendar part AND an
    // explicit invite.ics), which would otherwise render two identical cards.
    // Genuinely distinct events (e.g. multi-leg flight itineraries) keep
    // distinct UIDs, so they each still render.
    const seenEvents = new Set();
    for (const item of parsed) {
      if (!item) continue;
      const key = (item.event.uid || '') + '|' + (item.event.method || '');
      if (seenEvents.has(key)) continue;
      seenEvents.add(key);
      try {
        renderCalendarInvite(item.event, accountId, item.icsText, ctx);
      } catch (e) {
        console.warn('[Calendar] Failed to render invite:', e.message);
      }
    }
  }

  return {
    parseICS,
    buildRsvpICS,
    detectCalendarInvite,
    renderCalendarInvite,
    refreshCalendarBadges,
    _baseEmail,
  };
})();
