const icon = '../../../icons/icon-128.png';
const scene = new URLSearchParams(location.search).get('scene') || 'inbox';
const artwork = document.getElementById('artwork');

const head = `
  <div class="pop-head">
    <img class="logo" src="${icon}" alt="">
    <div class="brand"><strong>LibreMail</strong><small>PROTON INBOX COMPANION</small></div>
    <span class="top-action">Check now</span><span class="top-action">Menu ···</span>
  </div>`;
const strip = `<div class="account-strip"><span class="pill">PW</span><span class="pill blue">WS</span><span class="checked">Checked just now</span></div>`;
const account = (email, count, blue = false) => `<div class="account-head ${blue ? 'blue' : ''}"><strong>${email}</strong><span class="count">${count}</span><span class="mini-action">Write</span><span class="mini-action">Actions</span></div>`;
const message = (initial, sender, subject, time, color = '') => `<div class="message"><span class="avatar ${color}">${initial}</span><div><strong>${sender}</strong><p>${subject}</p></div><span class="time">${time}</span></div>`;

function popupInbox(multi = false) {
  return `<section class="popup">${head}${strip}${account('personal@example.test', 4)}<div class="messages">
    ${message('A','Alex Morgan','Project notes and next steps','09:42')}
    ${message('N','Northwind Studio','Your design review is ready','08:18','purple')}
    ${message('C','City Library','Reserved book available','Yesterday','green')}
  </div>${multi ? `${account('work@example.test', 2, true)}<div class="messages">${message('T','Team Updates','Weekly progress summary','Yesterday','orange')}${message('S','Support Desk','Ticket resolved: #1842','Mon','green')}</div>` : ''}<div class="bottom-action">Open Proton Mail</div></section>`;
}

const scenes = {
  inbox: `<div class="shot">${popupInbox(false)}<div class="copy"><div class="eyebrow">LibreMail for Proton</div><h1>Your inbox.<br>One click away.</h1><p>Check unread mail and handle everyday messages from a focused dark popup.</p><div class="points"><span>Free & open source</span><span>No ads</span><span>Chrome MV3</span></div></div></div>`,
  accounts: `<div class="shot">${popupInbox(true)}<div class="copy"><div class="eyebrow">Multiple accounts</div><h1>One place for every mailbox.</h1><p>Keep personal and work accounts separate while seeing what needs attention.</p><div class="points"><span>Per-account inboxes</span><span>Unread badges</span><span>Direct Proton access</span></div></div></div>`,
  preview: `<div class="shot"><section class="popup">${head}<div class="preview"><div class="from"><span class="avatar purple">N</span><div class="from-meta"><strong>Northwind Studio</strong><small>studio@example.test · 09:42</small></div></div><h2 class="preview-title">Your design review is ready</h2><div class="mail-body">Hello,<br><br>The latest review is ready. We collected the open points and attached the updated brief.<div class="mail-card"><strong>Review summary</strong><br>4 comments resolved · 2 items awaiting feedback</div>Best regards,<br>Northwind Studio</div><div class="reply">Write a quick reply…</div></div></section><div class="copy"><div class="eyebrow">Read and reply</div><h1>Stay in context.</h1><p>Preview messages, inspect attachments and send a quick reply without losing your place.</p><div class="points"><span>HTML or text</span><span>Attachments</span><span>Quick reply</span></div></div></div>`,
  compose: `<div class="shot"><section class="popup">${head}<div class="composer"><div class="compose-top"><strong>New message</strong><span class="send">Send</span></div><div class="field"><span>From</span><b>personal@example.test</b></div><div class="field"><span>To</span><b>alex@example.test</b></div><div class="field"><span>Subject</span><b>Project notes</b></div><div class="editor">Hi Alex,<br><br>Here are the notes from today's review. I have attached the updated document.<br><br>Talk soon!</div><span class="attach">📎 project-notes.pdf · 248 KB</span></div></section><div class="copy"><div class="eyebrow">Compose and send</div><h1>More than a notification badge.</h1><p>Write, reply and work with attachments directly in LibreMail.</p><div class="points"><span>Rich text</span><span>Attachments</span><span>Recipient suggestions</span></div></div></div>`,
  settings: `<div class="shot settings-shot"><section class="settings-window"><div class="settings-hero"><img src="${icon}" alt=""><div><h2>Mail workspace</h2><p>Choose how LibreMail checks, presents and handles your inbox.</p></div></div><div class="tabs"><span class="active">Inbox</span><span>Alerts</span><span>Automation</span><span>Storage</span></div><div class="settings-body"><div class="setting"><label>Mailbox check rhythm</label><div class="control">Every 2 minutes</div></div><div class="setting"><label>Messages kept ready in each mailbox</label><div class="control">20 messages</div></div><div class="setting"><label>Reading view</label><div class="control">HTML with formatting</div></div><div class="setting"><label>Interface language</label><div class="control">English</div></div><div class="setting"><label>Time format</label><div class="control"><span class="toggle"></span>24-hour clock</div></div><div class="setting"><label>Remote content</label><div class="control">Load only when requested</div></div><div class="setting"><label>New message editor</label><div class="control">LibreMail popup</div></div><div class="setting"><label>Quick reply editor</label><div class="control">HTML rich text</div></div></div></section></div>`,
  promo: `<div class="promo"><img src="${icon}" alt=""><div><h1>LibreMail</h1><p>Proton inbox companion for Chrome</p><span class="tag">FREE · OPEN SOURCE · NO ADS</span></div></div>`,
  marquee: `<div class="promo marquee"><img src="${icon}" alt=""><div><h1>LibreMail for Proton</h1><p>Your Proton inbox, one click away.</p><span class="tag">FREE · OPEN SOURCE · CHROME MV3</span></div></div>`,
};

artwork.innerHTML = scenes[scene] || scenes.inbox;
