/**
 * ICS parser → structured VEVENT, suitable for the calendar serializer.
 *
 * The popup-side parser in popup/calendar-utils.js is intentionally
 * thin (just enough to render the RSVP UI for METHOD:REQUEST invites).
 * Adding events to a calendar needs the full property set:
 *   - dtstart / dtend / duration with TZID + all-day handling
 *   - organizer, attendees with parameters (CN, ROLE, RSVP, PARTSTAT, etc.)
 *   - rrule, exdate, recurrence-id
 *   - description, location, summary
 *   - status, transp, sequence, dtstamp, uid
 *   - valarm components (VALARM blocks inside VEVENT)
 *   - method (PUBLISH / REQUEST / REPLY / CANCEL)
 *
 * Output shape mirrors a subset of Proton's VcalVeventComponent so the
 * serializer can consume it without further translation.
 */
const ProtonCalendarICS = (() => {
  // RFC 5545 line unfold: a single logical line may be split across
  // physical lines by CRLF + a leading space/tab. We undo that first.
  function _unfold(text) {
    return text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  }

  // RFC 5545 escape sequences inside TEXT values.
  function _unescapeText(raw) {
    if (!raw) return raw;
    return raw
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  }

  // Split a property "NAME;PARAM=VAL;...:VALUE" into pieces.
  // Properties can contain quoted values (e.g. CN="Smith, John"), so we
  // tokenise carefully rather than splitting on raw ';' / ':'.
  function _parseProperty(line) {
    const colon = _findUnquoted(line, ':');
    if (colon < 0) return null;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);

    const semi = _findUnquoted(head, ';');
    const name = (semi < 0 ? head : head.slice(0, semi)).toUpperCase();
    const paramsRaw = semi < 0 ? '' : head.slice(semi + 1);

    const params = {};
    if (paramsRaw) {
      for (const seg of _splitUnquoted(paramsRaw, ';')) {
        const eq = seg.indexOf('=');
        if (eq < 0) continue;
        const k = seg.slice(0, eq).toUpperCase();
        const v = seg.slice(eq + 1).replace(/^"|"$/g, '');
        params[k] = v;
      }
    }
    return { name, params, value };
  }

  function _findUnquoted(s, ch) {
    let inQ = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '"') inQ = !inQ;
      else if (!inQ && s[i] === ch) return i;
    }
    return -1;
  }

  function _splitUnquoted(s, ch) {
    const out = [];
    let buf = '', inQ = false;
    for (const c of s) {
      if (c === '"') inQ = !inQ;
      if (!inQ && c === ch) { out.push(buf); buf = ''; }
      else buf += c;
    }
    if (buf) out.push(buf);
    return out;
  }

  // RFC 5545 date-time formats:
  //   20260704T142500Z   (UTC)
  //   20260704T142500    (floating / local, needs TZID param)
  //   20260704           (all-day, value type DATE)
  function _parseDateTime(value, params) {
    const isAllDay = params.VALUE === 'DATE' || /^\d{8}$/.test(value);
    const tz = params.TZID || null;
    const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z?)$/);
    if (!m) return null;
    const [, y, mo, d, h, mi, s, z] = m;
    return {
      year: +y, month: +mo, day: +d,
      hour: h ? +h : 0, minute: mi ? +mi : 0, second: s ? +s : 0,
      tzid: tz,
      isUTC: z === 'Z',
      isAllDay,
      raw: value,
    };
  }

  function _parsePerson(value, params) {
    const email = (value.match(/^mailto:(.+)$/i) || [])[1] || value;
    return {
      email: email.trim(),
      cn: params.CN || '',
      role: params.ROLE || '',
      partstat: params.PARTSTAT || 'NEEDS-ACTION',
      rsvp: params.RSVP === 'TRUE',
      pmToken: params['X-PM-TOKEN'] || '',
      raw: { value, params },
    };
  }

  // RRULE is a structured value: FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20260101
  function _parseRRule(value) {
    const out = {};
    for (const part of value.split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      out[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
    }
    return out;
  }

  // -------------------------------------------------------------
  // Top-level parser
  // -------------------------------------------------------------
  /**
   * Parse a raw ICS text into a structured VEVENT (or null if none).
   * Returns the first VEVENT found; ICS files with multiple events
   * are handled by the caller.
   */
  function parse(text) {
    if (typeof text !== 'string') return null;
    const lines = _unfold(text).split(/\r\n|\n/);

    let method = null;
    const stack = []; // tracks nested BEGIN/END blocks
    let event = null;
    let alarm = null;

    for (const rawLine of lines) {
      if (!rawLine) continue;
      const upper = rawLine.toUpperCase();

      if (upper.startsWith('BEGIN:')) {
        const block = upper.slice(6).trim();
        stack.push(block);
        if (block === 'VEVENT' && !event) event = { attendees: [], valarms: [], extra: {} };
        else if (block === 'VALARM' && event) alarm = {};
        continue;
      }
      if (upper.startsWith('END:')) {
        const block = upper.slice(4).trim();
        stack.pop();
        if (block === 'VALARM' && event && alarm) {
          event.valarms.push(alarm);
          alarm = null;
        }
        // First VEVENT wins: calendar invites typically have a single event.
        if (block === 'VEVENT' && event) break;
        continue;
      }

      const prop = _parseProperty(rawLine);
      if (!prop) continue;

      // METHOD lives at calendar level, not inside VEVENT.
      if (prop.name === 'METHOD' && !event) {
        method = prop.value.trim().toUpperCase();
        continue;
      }

      if (alarm) {
        // Inside a VALARM block.
        switch (prop.name) {
          case 'ACTION': alarm.action = prop.value; break;
          case 'TRIGGER': alarm.trigger = { value: prop.value, params: prop.params }; break;
          case 'DESCRIPTION': alarm.description = _unescapeText(prop.value); break;
          case 'SUMMARY': alarm.summary = _unescapeText(prop.value); break;
        }
        continue;
      }

      if (!event) continue;

      switch (prop.name) {
        case 'UID': event.uid = prop.value.trim(); break;
        case 'DTSTAMP': event.dtstamp = _parseDateTime(prop.value, prop.params); break;
        case 'CREATED': event.created = _parseDateTime(prop.value, prop.params); break;
        case 'LAST-MODIFIED': event.lastModified = _parseDateTime(prop.value, prop.params); break;
        case 'DTSTART': event.dtstart = _parseDateTime(prop.value, prop.params); break;
        case 'DTEND': event.dtend = _parseDateTime(prop.value, prop.params); break;
        case 'DURATION': event.duration = prop.value; break;
        case 'SUMMARY': event.summary = _unescapeText(prop.value); break;
        case 'DESCRIPTION': event.description = _unescapeText(prop.value); break;
        case 'LOCATION': event.location = _unescapeText(prop.value); break;
        case 'STATUS': event.status = prop.value.trim().toUpperCase(); break;
        case 'TRANSP': event.transp = prop.value.trim().toUpperCase(); break;
        case 'SEQUENCE': event.sequence = parseInt(prop.value, 10) || 0; break;
        case 'CLASS': event.class = prop.value.trim().toUpperCase(); break;
        case 'ORGANIZER': event.organizer = _parsePerson(prop.value, prop.params); break;
        case 'ATTENDEE': event.attendees.push(_parsePerson(prop.value, prop.params)); break;
        case 'RRULE': event.rrule = { ...prop.params, ..._parseRRule(prop.value), raw: prop.value }; break;
        case 'EXDATE':
          event.exdates = event.exdates || [];
          for (const v of prop.value.split(',')) {
            const dt = _parseDateTime(v, prop.params);
            if (dt) event.exdates.push(dt);
          }
          break;
        case 'RECURRENCE-ID': event.recurrenceId = _parseDateTime(prop.value, prop.params); break;
        case 'CATEGORIES': event.categories = prop.value.split(',').map(_unescapeText); break;
        case 'URL': event.url = prop.value; break;
        default:
          // Preserve x- props so we don't lose vendor-specific metadata
          if (prop.name.startsWith('X-')) {
            event.extra[prop.name] = { value: prop.value, params: prop.params };
          }
      }
    }

    if (!event || !event.uid || !event.dtstart) return null;
    event.method = method || 'PUBLISH';
    return event;
  }

  // Produce a canonical vcal-style serialization of a property set.
  // Used by the serializer to build the signed-clear and encrypted
  // parts: each part is a mini VCALENDAR > VEVENT containing only the
  // properties for that part-group.
  //
  // Output is folded to 75-octet lines per RFC 5545 §3.1.
  function serializeProps(propLines) {
    const out = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//LibreMail for Proton//NONSGML extension//EN',
      'BEGIN:VEVENT',
      ...propLines,
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return out.map(_fold).join('\r\n') + '\r\n';
  }

  function _fold(line) {
    if (line.length <= 75) return line;
    const chunks = [];
    let i = 0;
    while (i < line.length) {
      chunks.push(line.slice(i, i + 75));
      i += 75;
    }
    return chunks.join('\r\n ');
  }

  function escapeText(s) {
    if (s == null) return '';
    return String(s)
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  // Formats a parsed date object back to ICS form, honouring all-day vs.
  // timed and the UTC ("Z") flag. This is NOT interchangeable with the date
  // formatters in popup/calendar-utils.js (always-UTC ICS REPLY stamps) or
  // options.js (local-time export filenames): each uses a different time
  // source, format, and input type, so they are intentionally separate.
  function formatDateTime(dt) {
    if (!dt) return '';
    const pad = (n) => String(n).padStart(2, '0');
    if (dt.isAllDay) {
      return `${dt.year}${pad(dt.month)}${pad(dt.day)}`;
    }
    const base = `${dt.year}${pad(dt.month)}${pad(dt.day)}T${pad(dt.hour)}${pad(dt.minute)}${pad(dt.second)}`;
    return dt.isUTC ? `${base}Z` : base;
  }

  function dateTimeLine(name, dt) {
    if (!dt) return null;
    const params = [];
    if (dt.isAllDay) params.push('VALUE=DATE');
    if (dt.tzid && !dt.isUTC) params.push(`TZID=${dt.tzid}`);
    const paramStr = params.length ? ';' + params.join(';') : '';
    return `${name}${paramStr}:${formatDateTime(dt)}`;
  }

  return {
    parse,
    serializeProps,
    escapeText,
    formatDateTime,
    dateTimeLine,
  };
})();
