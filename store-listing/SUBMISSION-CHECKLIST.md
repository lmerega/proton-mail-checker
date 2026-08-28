# First publication checklist

## Package

- [ ] Upload `artifacts/libremail-for-proton-0.3.2-chrome.zip`.
- [ ] Confirm `manifest.json` is at the ZIP root.
- [ ] Confirm the dashboard reads version `0.3.2`.
- [ ] Confirm no private test data, source maps, certificates or development
      artifacts are present.

## Store listing

- [ ] Name: LibreMail for Proton.
- [ ] Category: Productivity.
- [ ] English primary listing and Italian localized listing.
- [ ] Upload `icons/icon-128.png` as the store icon if requested separately.
- [ ] Upload five screenshots from `assets/screenshots/` in numerical order.
- [ ] Upload `assets/promo/small-promo-440x280.png`.
- [ ] Optionally upload `assets/promo/marquee-1400x560.png`.
- [ ] Official URL: public GitHub repository until the landing page is online.
- [ ] Support URL: GitHub Issues.

## Privacy practices

- [ ] Paste the single-purpose statement from `PRIVACY-DISCLOSURES.md`.
- [ ] Declare all listed data categories, including locally processed data.
- [ ] Paste each permission justification from `PERMISSIONS.md`.
- [ ] Certify limited use and no sale/advertising/creditworthiness use.
- [ ] Declare no remotely hosted executable code.
- [ ] Add the public privacy-policy URL and verify it works while signed out.

## Before clicking “Submit for review”

- [ ] Install the exact ZIP in a clean Chrome profile.
- [ ] Test sign-in, CAPTCHA/security key if available, mail checks,
      notifications, message preview, compose/reply, attachments and logout.
- [ ] Verify every screenshot still matches the submitted build.
- [ ] Confirm the repository is public and CI is green.
- [ ] Confirm issue reporting and security-reporting instructions work.

Submitting the item in the Chrome Web Store dashboard is intentionally a manual
step because it binds the package and disclosures to the developer account.
