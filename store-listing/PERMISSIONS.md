# Chrome permission justifications

LibreMail requests only the permissions needed for its disclosed purpose: check
and manage the user's Proton Mail account.

| Permission | Dashboard justification |
| --- | --- |
| `alarms` | Schedules periodic mailbox checks, token maintenance and user-requested snooze/focus timers while Chrome is running. |
| `notifications` | Shows optional desktop notifications for newly arrived Proton Mail messages and account errors. |
| `storage` | Stores extension settings, account/session material, encrypted drafts and optional local caches using Chrome-managed storage. Optional Chrome Sync is limited to preferences and account display settings. |
| `scripting` | Runs narrowly scoped helper code in Proton pages when required for Proton authentication, CAPTCHA, security-key and account-routing flows. It is not used on unrelated websites. |
| `declarativeNetRequestWithHostAccess` | Applies temporary, Proton-only request/header rules required for authentication and security-key/CAPTCHA compatibility under Manifest V3. Rules are restricted to the declared Proton host access. |
| `offscreen` | Creates a short-lived offscreen document solely to play a user-enabled notification sound because Manifest V3 service workers cannot use Web Audio directly. |
| Host access: `*://*.proton.me/*` | Connects directly to official Proton services for sign-in, mailbox operations, contacts, calendar/Drive-related mail features, CAPTCHA and security-key authentication. No other host access is requested. |

## Remote code declaration

**No, LibreMail does not use remotely hosted executable code.** JavaScript,
WebAssembly and other executable resources are included in the submitted ZIP.
Network responses from Proton are treated as data, not executable code.

## Content scripts

Content scripts are limited to `*.proton.me` and support Proton CAPTCHA and
FIDO2/security-key authentication. LibreMail does not inject scripts into the
user's general browsing activity.
