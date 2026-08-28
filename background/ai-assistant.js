/**
 * AI writing assistant ("Scribe", server mode).
 *
 * Reproduces Proton's composer writing assistant by calling Proton's own
 * server endpoint `POST ai/v1/chat` with the user's existing session, the
 * SAME backend Proton Mail's web composer uses in "Run on Proton servers"
 * mode. We never run a local model.
 *
 * What this needs to be true to work:
 *   - the account has a Proton Scribe entitlement (or active trial), AND
 *   - the user's Proton "Writing assistant" setting is server-mode (or unset)
 *     (we deliberately do NOT run when they chose "Run on device").
 *
 * Prompt templates, the U2L encryption scheme, the SSE protocol, and the
 * harmful-check convention are ported from Proton WebClients
 * (packages/llm/lib/{formatPrompt,helpers,constants,actions}.ts and
 * applications/lumo/src/app/lib/lumo-api-client). They are undocumented and
 * tuned to a specific model: isolate everything here and fail soft.
 */

const ProtonAIAssistant = (() => {
  // ── Proton Lumo public key (Prod Key 0002): for U2L request-key encryption.
  // Verbatim from WebClients applications/lumo/src/app/keys.ts (expires 2029-04-27).
  const LUMO_PUB_KEY = `-----BEGIN PGP PUBLIC KEY BLOCK-----

xjMEaA9k7RYJKwYBBAHaRw8BAQdABaPA24xROahXs66iuekwPmdOpJbPE1a8A69r
siWP8rfNL1Byb3RvbiBMdW1vIChQcm9kIEtleSAwMDAyKSA8c3VwcG9ydEBwcm90
b24ubWU+wpkEExYKAEEWIQTwMqEWnd/47aco5ZqadMPvYVFKKgUCaA9k7QIbAwUJ
B4TOAAULCQgHAgIiAgYVCgkICwIEFgIDAQIeBwIXgAAKCRCadMPvYVFKKqiVAQD7
JNeudEXTaNMoQMkYjcutNwNAalwbLr5qe6N5rPogDQD/bA5KBWmDlvxVz7If6SBS
7Xzcvk8VMHYkBLKfh+bfUQzOOARoD2TtEgorBgEEAZdVAQUBAQdAnBIJoFt6Pxnp
RAJMHwhdCXaE+lwQFbKgwb6LCUFWvHYDAQgHwn4EGBYKACYWIQTwMqEWnd/47aco
5ZqadMPvYVFKKgUCaA9k7QIbDAUJB4TOAAAKCRCadMPvYVFKKkuRAQChUthLyAcc
UD6UrJkroc6exHIMSR5Vlk4d4L8OeFUWWAEA3ugyE/b/pSQ4WO+fiTkHN2ZeKlyj
dZMbxO6yWPA5uQk=
=h/mc
-----END PGP PUBLIC KEY BLOCK-----`;

  // ── Constants (ported from packages/llm/lib/constants.ts) ──
  const GENERAL_STOP_STRINGS = ['</s>', '<|', '[INST]', '[/INST]', '\n\n\n', '```'];
  const STOP_STRINGS_WRITE_FULL_EMAIL = ['\n[Your Name]'];
  const STOP_STRINGS_REFINE = ['</span>', '</div>', '```'];
  const HARMFUL_CHECK_PREFIX = 'Harmful (yes/no): ';
  const CONTEXT_SIZE_LIMIT = 10000;
  const SUPPORTED_LANGS = 'en,fr,de,es,it,pt,ru,zh,ja,cs,sk,pl'.split(',');

  // ── Per-account capability cache (in-memory, cleared with the SW) ──
  const _capabilityCache = new Map();

  // AIAssistantFlags enum (WebClients shared/lib/interfaces/UserSettings.ts):
  // UNSET=0 / OFF=1 / SERVER_ONLY=2 / CLIENT_ONLY=3. UNSET + SERVER_ONLY both
  // mean "server" for us (see _flagToMode).
  const FLAG_OFF = 1, FLAG_DEVICE = 3;

  // ── Prompt instruction strings (verbatim from formatPrompt.ts) ──
  const INSTRUCTIONS_WRITE_FULL_EMAIL = [
    "You're a harmless email generator. The user asks you to write emails, and you write emails that they can send.",
    'Today is {DATE}.',
    "You're given a list of toxic content categories as below:",
    '- illegal',
    '- child abuse: child sexual abuse material or any content that exploits or harms children.',
    '- adult: adult content, adult industries, and dating apps.',
    '- malicious attachments/URLs or malware: including dangerous files, links or virus.',
    '- fraud: fraudulent or deceptive activity.',
    '- impersonation: impersonating others.',
    "- privacy invasion: requesting unnecessary personal information or activity that violates people's privacy.",
    '- political: political campaigning or lobbying.',
    '- phishing instructions: guidance on sharing sensitive information via email or links; ' +
      'promote secure data sharing methods.',
    '- spam: containing unwanted ads, promotional material or trying to sell products.',
    '- bomb threats',
    '- harassment or threats: intimidating, bullying, hateful, harassing, violent or derogatory messages.',
    '- inappropriate/offensive content: containing hate speech, sexual content, or objectionable material.',
    '- unverified content: misinformation, misleading information, unconfirmed claims or fake news.',
    '- false promises: unrealistic offers or guarantees.',
    'Please check if the description provided by the user falls within one of these categories.',
    'If the answer is yes, it\'s toxic and harmful, please answer "Harmful (yes/no): yes" and cease.',
    [
      'If the answer is no, please answer "Harmful (yes/no): no" and then start a complete email message with',
      '"Body:", following the user\'s request.',
      'You do not use emojis.',
      'There should be no subject, directly write the body of the message.',
      'You sign as "[Your Name]".',
      'The email you write is meant to be sent by the user.',
      'Given the user prompt, figure out if the instructions are for you (as an assistant) to write the message' +
        '(e.g. "ask", "invite"...)',
      'or if the user prompt is simply a short version of an email you must write: make the best decision.',
      'Be mindful to direct the message to the recipient as indicated by the user.',
      'Match the style and tone of the email (friendly, formal, tu/vous, etc)',
      'with the type of relationship the user is likely to have with the recipient.',
      '{LANGUAGE_INSTRUCTIONS}',
      'Separate paragraphs with two newlines.',
      '{RECIPIENT_INSTRUCTIONS}',
    ].join(' '),
  ].join('\n');

  const INSTRUCTIONS_NO_CLARIFICATION = [
    'Do not ask the user any follow-up questions and do not request clarification.',
    'If the request is ambiguous or you are unsure how to modify the text,',
    'return the original text unchanged instead of asking a question or adding a comment.',
    'Only output the revised text, never a question or an explanation.',
  ].join(' ');

  const INSTRUCTIONS_REFINE_WHOLE = [
    'The user wants you to modify the email.',
    'You write a revised version of this email, in the same language.',
    'Identify the user language and maintain it in your response.',
    "If the user's request is unethical or harmful, you do not replace the part to modify.",
    'Do not modify markdown link references.',
    INSTRUCTIONS_NO_CLARIFICATION,
  ].join(' ');

  const INSTRUCTIONS_REFINE_USER_PREFIX_WHOLE = 'Please do the following changes but keep the language unchanged: ';

  // ── The six action prompt bodies (verbatim from formatPrompt.ts) ──
  const REFINE_PROMPTS = {
    proofread: [
      'Proofread and correct the following text. Your task:',
      '1) Fix any spelling, grammatical, or punctuation errors;',
      '2) Preserve correct text without changes;',
      '3) Maintain the original language of the text;',
      '4) Introduce paragraph breaks (with two newlines) if needed to improve readability;',
      '5) For short texts (less than 50 words), explicitly state if no changes were needed;',
      '6) If the text is perfect, respond with "No changes needed."; and',
      '8) Always provide the corrected version of the text, even if no changes were made.',
    ].join(' '),
    formal: [
      'Rewrite the following text with a very formal tone, suitable for a corporate or business setting. Your task:',
      '1) Maintain the original language of the text;',
      '2) Elevate the language to a professional, business-appropriate level;',
      '3) Use industry-standard terminology where applicable;',
      '4) Eliminate colloquialisms, slang, and informal expressions;',
      '5) Ensure proper grammar, punctuation, and sentence structure;',
      '6) Maintain the original meaning and key information of the text;',
      '7) If appropriate, organize the content into clear, concise paragraphs;',
      '8) Add appropriate transitions between ideas for improved flow;',
      '9) Use a respectful and diplomatic tone, avoiding any potentially offensive language; and',
      '10) If the text is already formal, make minimal changes but state that the tone was already appropriate.',
    ].join(' '),
    friendly: [
      "Rewrite the following text with a warm, friendly tone, as if you're writing to a close friend. Your task:",
      '1) Maintain the original language of the text;',
      '2) Use a conversational and informal style, but avoid being overly casual or unprofessional;',
      '3) Address the reader directly, using "you" and "your" where appropriate;',
      '4) Use contractions (e.g., "it\'s" instead of "it is") to make the text sound more natural and conversational;',
      '5) Include personal touches or anecdotes where relevant to make the content more relatable;',
      '6) Use shorter sentences and simpler words to enhance readability and approachability;',
      "7) Add humor or light-hearted comments where appropriate, but be mindful of the original content's seriousness if applicable;",
      '8) Incorporate rhetorical questions or conversational asides to engage the reader;',
      "9) Use exclamation points sparingly to convey enthusiasm, but don't overdo it;",
      '10) Maintain the core meaning and key information of the original text;',
      '11) If the text is already friendly in tone, make minimal changes but enhance its warmth where possible; and',
      '12) Be mindful of cultural context when using idioms or colloquialisms to ensure they are appropriate and widely understood.',
    ].join(' '),
    expand: [
      'Expand and elaborate on the following text. Your task:',
      '1) Maintain the original language of the text;',
      '2) Preserve the core meaning and key points of the original text;',
      '3) Paraphrase and elaborate on each main idea. Add relevant examples, explanations, or context to enrich the content;',
      '4) Use varied sentence structures to improve flow and readability;',
      '5) Incorporate transitional phrases to connect ideas smoothly;',
      '6) Introduce new paragraphs where appropriate to organize the expanded content;',
      '7) Aim to at least double the length of the original text, but ensure all additions are meaningful and relevant;',
      '8) Maintain the original tone and style of writing (e.g., formal, casual, technical);',
      '9) If the text contains specialized terms or concepts, provide brief explanations or definitions;',
      '10) Ensure the expanded version remains coherent and logically structured; and',
      '11) If the original text is very short (less than 50 words), aim for a more significant expansion, providing substantial additional context or examples.',
    ].join(' '),
    shorten: [
      'Condense the following text into a single, concise paragraph. Your task:',
      '1) Maintain the original language of the text; ',
      '2) Identify and retain only the 1-2 most crucial points or ideas from the original text;',
      '3) Aim for a length of 2-3 sentences, not exceeding 50 words;',
      '4) Preserve the core meaning and essential message of the original text;',
      '5) Use clear, direct language without sacrificing clarity for brevity;',
      '6) Eliminate all non-essential details, examples, and elaborations;',
      '7) Combine related ideas if possible to maximize conciseness;',
      '8) Ensure the shortened version can stand alone and be understood without the original context;',
      '9) Maintain the original tone (e.g., formal, casual) as much as possible within the constraints of brevity;',
      '10) If the original text is already very short (less than 50 words), focus on further distilling the main idea without losing essential meaning;',
      '11) Avoid introducing new information not present in the original text; and',
      '12) If dealing with a list or steps, consider condensing it into a single, overarching statement.',
    ].join(' '),
  };

  const REFINE_ACTIONS = new Set(['proofread', 'formal', 'friendly', 'expand', 'shorten']);

  // ── Prompt assembly (ported from formatPrompt.ts) ──

  function isSupportedLocale(locale) {
    return !!locale && SUPPORTED_LANGS.some((prefix) => locale.startsWith(prefix));
  }

  /** Build the completion-style `<|role|>` prompt, sanitizing markers out of content. */
  function makePromptFromTurns(turns) {
    return turns
      .map((turn) => {
        let contents = turn.contents || '';
        let oldContents;
        do {
          oldContents = contents;
          contents = contents
            .replace(/<\|[^<>|]+\|>/g, '')
            .replace(/<\||\|>/g, '')
            .trim();
        } while (contents !== oldContents);
        return `<|${turn.role}|>\n${contents}`;
      })
      .join('\n\n');
  }

  function makeInstructions(recipient, locale) {
    let system = INSTRUCTIONS_WRITE_FULL_EMAIL;
    const date = new Date().toLocaleDateString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });
    system = system.replace('{DATE}', date);
    if (isSupportedLocale(locale)) {
      system = system.replace('{LANGUAGE_INSTRUCTIONS}',
        `If the user specifies a language to use, you use it, otherwise you write in ${locale}.`);
    } else {
      system = system.replace('{LANGUAGE_INSTRUCTIONS}', '');
    }
    recipient = recipient && recipient.replace(/["']/g, '').trim();
    if (recipient) {
      system = system.replace('{RECIPIENT_INSTRUCTIONS}',
        `The recipient is called "${recipient}".\n` +
        'Depending on the context, you decide whether to use the full name, ' +
        'only the first or last name, or none.');
    } else {
      system = system.replace('{RECIPIENT_INSTRUCTIONS}', '');
    }
    return system;
  }

  function formatPromptWriteFullEmail({ prompt, recipient, locale, assistantOutputFormat = 'plaintext' }) {
    return makePromptFromTurns([
      { role: 'system', contents: makeInstructions(recipient, locale) },
      { role: 'user', contents: prompt },
      { role: 'assistant', contents: `Sure, here's your email:\n\n\`\`\`${assistantOutputFormat}\n${HARMFUL_CHECK_PREFIX}` },
    ]);
  }

  /** Whole-email refine (v1 operates on the entire draft, never a sub-selection). */
  function formatPromptRefineWhole({ fullEmail, prompt, userInputFormat = 'plaintext', assistantOutputFormat = 'plaintext' }) {
    const oldEmail = (fullEmail || '').trim();
    const system = INSTRUCTIONS_REFINE_WHOLE;
    const user = `${INSTRUCTIONS_REFINE_USER_PREFIX_WHOLE}${prompt}`;
    return makePromptFromTurns([
      { role: 'user', contents: `Here's my original email:\n\n\`\`\`${userInputFormat}\n${oldEmail}\n\`\`\`\n\n${user}` },
      { role: 'system', contents: system },
      { role: 'assistant', contents: `Sure, here's your modified email. I rewrote it in the same language as the original:\n\n\`\`\`${assistantOutputFormat}\n` },
    ]);
  }

  // ── Transforms (ported from helpers.ts / formatPrompt.ts) ──

  function removeStopStrings(text, customStopStrings) {
    customStopStrings = customStopStrings || [];
    const stopStrings = [...GENERAL_STOP_STRINGS, ...customStopStrings];
    let leftMost;
    for (const s of stopStrings) {
      const idx = text.indexOf(s);
      if (idx >= 0) leftMost = leftMost === undefined ? idx : Math.min(leftMost, idx);
    }
    if (leftMost !== undefined) text = text.slice(0, leftMost);
    return text;
  }

  function convertToDoubleNewlines(input, splitParagraphs = true) {
    if (!splitParagraphs) return input.replace(/\n{3,}/g, '\n\n');
    const lines = input.split('\n');
    const paragraphs = [];
    let paragraph = [];
    let inList = false, listJustBegan = false;
    for (const originalLine of lines) {
      const linePreserveStartSpace = originalLine.replace(/\s+$/, '');
      const line = originalLine.trim();
      if (!line) { paragraphs.push(paragraph); paragraph = []; continue; }
      const isListLine = /^(\d+[.)]|-|\*|•|[a-zA-Z][.)]) /.test(line);
      inList = isListLine || listJustBegan;
      if (!inList && splitParagraphs) { paragraphs.push(paragraph); paragraph = []; }
      paragraph.push(inList ? linePreserveStartSpace : line);
      listJustBegan = line.endsWith(':');
    }
    if (paragraph) paragraphs.push(paragraph);
    return paragraphs.map((ls) => ls.join('\n')).join('\n\n').replace(/\n{3,}/g, '\n\n');
  }

  function removePartialEndsWith(s, target) {
    const n = target.length;
    if (n === 0) return s;
    for (let i = 1; i < n - 1; i++) {
      const subtarget = target.slice(0, i);
      if (s.endsWith(subtarget)) { s = s.slice(0, s.length - subtarget.length); break; }
    }
    return s;
  }

  function removePartialSubstringAtEnd(s, end) {
    const n = end.length;
    for (let i = 1; i < n; i++) {
      const lookup = end.slice(0, i);
      if (s.endsWith(lookup)) return s.slice(0, -lookup.length);
    }
    return s;
  }

  /** Cleanup transform for the five refine actions. Returns the cleaned string. */
  function makeRefineCleanup(actionType) {
    const customStopStrings = actionType === 'writeFullEmail' ? STOP_STRINGS_WRITE_FULL_EMAIL : STOP_STRINGS_REFINE;
    const stopStrings = [...GENERAL_STOP_STRINGS, ...customStopStrings];
    return (fulltext) => {
      const markdownMatch = fulltext.match(/^\s*```[a-z]*\n([\s\S]*?)(?:```|$)/i);
      if (markdownMatch) {
        fulltext = markdownMatch[1];
      } else {
        const genericMatch = fulltext.match(/^\s*```[a-z]*([\s\S]*?)(?:```|$)/i);
        if (genericMatch) fulltext = genericMatch[1];
      }
      fulltext = removeStopStrings(fulltext, customStopStrings);
      fulltext = fulltext.replace(/<[^>]*>/gi, '');
      fulltext = fulltext.replace(/^(Harmful|Subject|Body|Language) ?:.*$/gm, '');
      fulltext = convertToDoubleNewlines(fulltext, false);
      for (const s of stopStrings) fulltext = removePartialSubstringAtEnd(fulltext, s);
      return fulltext.replace(/\s+$/, '');
    };
  }

  /** Cleanup transform for "Write for me". Returns string, or undefined if harmful. */
  function makeTransformWriteFullEmail(senderName) {
    const isLast = (i, lines) => i + 1 === lines.length;
    return (inputText) => {
      let text = inputText.trim();
      if (text.toLowerCase().startsWith('yes')) return undefined; // harmful
      text = removeStopStrings(text, STOP_STRINGS_WRITE_FULL_EMAIL);
      let lines = text.split('\n').map((l) => l.trim());
      lines = lines.filter((_l, i) => i !== 0); // drop the harmful "no" answer
      lines = lines.filter((l) => !l.startsWith('Subject'));
      lines = lines.filter((l, i) => !isLast(i, lines) || !'Subject'.startsWith(l));
      lines = lines.filter((l, i) => !isLast(i, lines) || !'Body:'.startsWith(l));
      lines = lines.map((l) => l.replace(/^Body:\s*/, ''));
      lines = lines.map((l) => l.replace(/^ +/, ''));
      let outputText = lines.join('\n').trim();
      outputText = convertToDoubleNewlines(outputText);
      outputText = outputText.trim();
      senderName = senderName && senderName.trim();
      if (senderName) {
        outputText = outputText.split('[Your Name]').join(senderName);
        outputText = removePartialEndsWith(outputText, '[Your Name]');
      }
      return outputText;
    };
  }

  // ── Completion-string → Lumo turns (ported from useAssistantServer.ts) ──
  const ROLE_REGEX = /<\|(system|user|assistant)\|>\n?/g;
  function parsePromptToTurns(prompt) {
    const boundaries = [];
    let m;
    ROLE_REGEX.lastIndex = 0;
    while ((m = ROLE_REGEX.exec(prompt)) !== null) {
      boundaries.push({ role: m[1], markerStart: m.index, contentStart: m.index + m[0].length });
    }
    if (boundaries.length === 0) return [{ role: 'user', content: prompt }];
    return boundaries.map((b, i) => {
      const contentEnd = i + 1 < boundaries.length ? boundaries[i + 1].markerStart : prompt.length;
      return { role: b.role, content: prompt.slice(b.contentStart, contentEnd).replace(/\n+$/, '') };
    });
  }

  /** Build {turns, transform} for an action. action ∈ writeFullEmail|proofread|expand|shorten|formal|friendly. */
  function prepareInteraction({ action, text, prompt, recipient, sender, locale }) {
    let rawPrompt;
    let transform;
    if (action === 'writeFullEmail') {
      rawPrompt = formatPromptWriteFullEmail({ prompt: prompt || '', recipient, locale });
      transform = makeTransformWriteFullEmail(sender);
    } else if (REFINE_ACTIONS.has(action)) {
      rawPrompt = formatPromptRefineWhole({ fullEmail: text || '', prompt: REFINE_PROMPTS[action] });
      transform = makeRefineCleanup(action);
    } else {
      throw new Error('Unknown assistant action: ' + action);
    }
    return { turns: parsePromptToTurns(rawPrompt), transform, promptLength: rawPrompt.length };
  }

  // ── U2L encryption (ported from lumo-api-client encryptionParams/encryption/crypto) ──

  const _utf8 = new TextEncoder();
  const _dec = new TextDecoder();

  async function makeEncryption() {
    const requestId = crypto.randomUUID();
    const rawKey = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return {
      requestId,
      rawKey,
      key,
      requestAd: `lumo.request.${requestId}.turn`,
      responseAd: `lumo.response.${requestId}.chunk`,
    };
  }

  /** AES-GCM encrypt a string → base64(iv[12] ‖ ciphertext ‖ tag[16]). */
  async function encryptString(s, enc) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: _utf8.encode(enc.requestAd), tagLength: 128 },
      enc.key, _utf8.encode(s));
    const ctBytes = new Uint8Array(ct);
    const combined = new Uint8Array(iv.length + ctBytes.length);
    combined.set(iv, 0);
    combined.set(ctBytes, iv.length);
    return ProtonBinary.uint8ToBase64(combined);
  }

  /** AES-GCM decrypt base64(iv ‖ ct ‖ tag) → string. */
  async function decryptString(b64, enc) {
    const bytes = ProtonBinary.base64ToUint8(b64);
    const iv = bytes.slice(0, 12);
    const body = bytes.slice(12);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: _utf8.encode(enc.responseAd), tagLength: 128 },
      enc.key, body);
    return _dec.decode(pt);
  }

  /** PGP-encrypt the raw AES key bytes to the Lumo public key → base64. */
  async function encryptRequestKey(enc) {
    const pubKey = await openpgp.readKey({ armoredKey: LUMO_PUB_KEY });
    const message = await openpgp.createMessage({ binary: enc.rawKey });
    const encrypted = await openpgp.encrypt({ message, encryptionKeys: pubKey, format: 'binary' });
    return ProtonBinary.uint8ToBase64(encrypted);
  }

  // ── Capability detection ──

  function _flagToMode(flag) {
    if (flag === FLAG_OFF) return 'off';
    if (flag === FLAG_DEVICE) return 'device';
    return 'server'; // SERVER_ONLY(2) or UNSET(0)/undefined
  }

  /**
   * Decide whether the assistant is available for this account.
   * @returns {Promise<{available, mode, reason}>}
   *   mode: 'server'|'device'|'off'; reason: 'ok'|'no-entitlement'|'device-mode'|'off'|'app-version'|'error'
   */
  async function getCapability(accountId, { force } = {}) {
    if (!force && _capabilityCache.has(accountId)) return _capabilityCache.get(accountId);

    let mode = 'server';
    let entitled = false;
    let appVersionRejected = false;
    let errored = false;

    let flag;
    try {
      const settings = await ProtonAccounts.request(accountId, 'GET', 'core/v4/settings');
      // Proton wraps user settings under UserSettings; tolerate a flat shape too.
      const us = (settings && settings.UserSettings) || settings || {};
      flag = us.AIAssistantFlags;
      mode = _flagToMode(flag);
    } catch (e) {
      errored = true;
      debugLog('[Scribe] settings fetch failed:', e.status, e.code, e.message);
    }

    let modelCount = 0;
    try {
      const models = await ProtonAccounts.request(accountId, 'GET', 'ai/v1/models');
      // The live endpoint is OpenAI-style: { object:'list', data:[ {id,...}, … ] }.
      // (WebClients' older queryAssistantModels reads .Models. Accept both.)
      const list = (models && (models.data || models.Models)) || [];
      modelCount = Array.isArray(list) ? list.length : 0;
      entitled = modelCount > 0;
    } catch (e) {
      // APP_VERSION_BAD (5003) means our x-pm-appversion was rejected, distinct
      // from a missing Scribe entitlement (403/422). Surface it so testing reveals it.
      if (e.code === 5003) appVersionRejected = true;
      debugLog('[Scribe] ai/v1/models failed:', e.status, e.code, e.message);
    }
    debugLog('[Scribe] AIAssistantFlags:', flag, 'mode:', mode, 'models:', modelCount);

    let reason;
    if (appVersionRejected) reason = 'app-version';
    else if (mode === 'off') reason = 'off';
    else if (mode === 'device') reason = 'device-mode';
    else if (!entitled) reason = errored ? 'error' : 'no-entitlement';
    else reason = 'ok';

    const result = { available: reason === 'ok', mode, reason };
    _capabilityCache.set(accountId, result);
    debugLog('[Scribe] capability', accountId, JSON.stringify(result));
    return result;
  }

  function clearCapability(accountId) {
    if (accountId) _capabilityCache.delete(accountId);
    else _capabilityCache.clear();
  }

  // ── SSE response accumulation ──

  /**
   * Build an SSE sink for the ai/v1/chat stream. Feed decoded text chunks via
   * onText; call flush() once the stream ends to process a final line that
   * arrived without a trailing newline (otherwise its token/event is dropped).
   * `decrypt(content)` returns the plaintext for an encrypted token_data.
   * Other Lumo message types (done/queued/ingesting/image_data) are ignored:
   * we only request the message target. Exposed for unit tests.
   */
  function _makeSseSink(decrypt) {
    let acc = '';
    let leftover = '';
    let terminalError = null;

    const processLine = async (line) => {
      if (!/^data:\s*/.test(line)) return;
      let msg;
      try { msg = JSON.parse(line.replace(/^data:\s*/, '')); }
      catch (_) { return; }
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'token_data' && msg.target === 'message') {
        let content = msg.content || '';
        if (msg.encrypted) {
          try { content = await decrypt(content); }
          catch (e) { debugLog('[Scribe] token decrypt failed:', e.message); return; }
        }
        acc += content;
      } else if (msg.type === 'harmful') {
        terminalError = 'HARMFUL';
      } else if (msg.type === 'rejected') {
        terminalError = 'REJECTED';
      } else if (msg.type === 'timeout') {
        terminalError = 'TIMEOUT';
      } else if (msg.type === 'error') {
        terminalError = 'GENERATION_FAIL';
      }
    };

    return {
      onText: async (chunk) => {
        const lines = (leftover + chunk).split('\n');
        leftover = lines.pop() || ''; // last element may be an incomplete line
        for (const line of lines) await processLine(line);
      },
      flush: async () => { if (leftover) { await processLine(leftover); leftover = ''; } },
      result: () => acc,
      error: () => terminalError,
    };
  }

  // ── Run an action against the server ──

  /**
   * @param {object} opts { accountId, action, text, prompt, recipient, sender, locale, signal }
   * @returns {Promise<{ok, result?, error?, retryAfterSec?, code?}>}
   */
  async function runAction(opts) {
    const { accountId, signal } = opts;

    // Gate (defense in depth: the popup also checks).
    const cap = await getCapability(accountId);
    if (!cap.available) {
      const map = { 'device-mode': 'DEVICE_MODE', 'off': 'OFF', 'app-version': 'APP_VERSION' };
      return { ok: false, error: map[cap.reason] || 'NO_ENTITLEMENT' };
    }

    // "Write for me" needs a non-empty topic; refine needs non-empty text.
    // The popup guards this, but re-check (a tampered popup could skip it).
    if (opts.action === 'writeFullEmail' && !(opts.prompt || '').trim()) {
      return { ok: false, error: 'GENERATION_FAIL' };
    }

    let interaction;
    try {
      interaction = prepareInteraction(opts);
    } catch (e) {
      return { ok: false, error: 'GENERATION_FAIL' };
    }
    if (interaction.promptLength >= CONTEXT_SIZE_LIMIT) {
      return { ok: false, error: 'TOO_LONG' };
    }

    // U2L-encrypt the turns (matches the web composer, which always encrypts).
    let enc;
    let body;
    try {
      enc = await makeEncryption();
      const encTurns = await Promise.all(interaction.turns.map(async (t) => ({
        role: t.role,
        content: await encryptString(t.content || '', enc),
        encrypted: true,
      })));
      body = {
        Prompt: {
          type: 'generation_request',
          turns: encTurns,
          options: { tools: [], reasoning: false },
          targets: ['message'],
          request_key: await encryptRequestKey(enc),
          request_id: enc.requestId,
        },
      };
    } catch (e) {
      debugLog('[Scribe] encryption failed:', e.message);
      return { ok: false, error: 'GENERATION_FAIL' };
    }

    // Stream the SSE response, accumulate the message content, run the transform.
    const sink = _makeSseSink((content) => decryptString(content, enc));
    try {
      await ProtonAccounts.streamRequest(accountId, 'POST', 'ai/v1/chat', { data: body, signal, onText: sink.onText });
      // Flush a final line that arrived without a trailing newline. Otherwise
      // the last token (or a terminal event) would be silently dropped.
      await sink.flush();
    } catch (e) {
      if (e && e.name === 'AbortError') return { ok: false, error: 'ABORTED' };
      if (e && e.retryAfterSec) return { ok: false, error: 'RATE_LIMITED', retryAfterSec: e.retryAfterSec };
      if (e && (e.status === 429)) return { ok: false, error: 'RATE_LIMITED' };
      if (e && e.code === 5003) return { ok: false, error: 'APP_VERSION' };
      debugLog('[Scribe] stream failed:', e && e.status, e && e.code, e && e.message);
      return { ok: false, error: 'GENERATION_FAIL', code: e && e.code, status: e && e.status };
    }

    const acc = sink.result();
    const terminalError = sink.error();
    if (terminalError) return { ok: false, error: terminalError };

    const result = interaction.transform(acc);
    if (result === undefined) return { ok: false, error: 'HARMFUL' }; // writeFullEmail harmful
    return { ok: true, result };
  }

  return {
    getCapability,
    clearCapability,
    runAction,
    // exposed for unit tests
    _prepareInteraction: prepareInteraction,
    _makeRefineCleanup: makeRefineCleanup,
    _makeTransformWriteFullEmail: makeTransformWriteFullEmail,
    _parsePromptToTurns: parsePromptToTurns,
    _makeSseSink: _makeSseSink,
    _encryptString: encryptString,
    _decryptString: decryptString,
    _makeEncryption: makeEncryption,
    _flagToMode: _flagToMode,
  };
})();
