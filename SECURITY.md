# Security

## What Cuenta global stores, and where

| Data | Where | Who can read it |
|---|---|---|
| Your accounts (site, email used, dates, card label and last 4 digits, notes) | your browser, encrypted; and, if you sync, on agentpey.com, encrypted | only someone with your master phrase |
| Your master phrase | nowhere. It is typed and turned into a key | nobody |
| The key derived from it | the browser's session memory (`chrome.storage.session`), gone when Chrome closes. With "No bloquear al cerrar Chrome" turned on, also in the extension's local storage on that device | the extension on that device |
| Passwords | **never** in Cuenta global: they stay in your password manager | — |
| Full card numbers, seeds, private keys, 2FA codes | **never**: the forms refuse a 12+ digit number in notes | — |
| Your wallet's private key | **never**: your wallet signs | — |
| Sync session | a random token (30 days); the server keeps only its SHA-256 | — |

## What the server (agentpey.com) can see

- Your Stellar address, the encrypted notebook (its size and when it changed), and your public balances and payments,
  which are public on Stellar anyway.
- It **cannot** decrypt the notebook: it never receives the phrase or the key. Someone who steals the server's database
  gets ciphertext only.

## What the extension does on web pages

- It looks for sign-up and login forms. It **never reads the value of a password field**, only whether one exists.
- It fills only name, last name and email, and only when you click its button.
- When you submit a sign-up or log in, it notes the site and the email used. Nothing else is sent anywhere.
- On `agentpey.com/cuenta/` it only accepts the sync session the panel hands it, and reports its own status (version,
  locked or not, last sync), never the notebook's contents.

## Cryptography

PBKDF2-SHA256 with 600,000 iterations and a random 16-byte salt → AES-256-GCM with a random 12-byte IV per save
(WebCrypto). Document format: `{v, kdf, salt, iv, ct, at}`.

## Known limits

- **If you forget the master phrase, the notebook cannot be recovered.** That is the price of nobody else being able to
  open it. Keep the phrase in your password manager and download an encrypted backup now and then.
- "No bloquear al cerrar Chrome" is convenient and weaker: anyone using your computer with your session open can see the
  notebook.
- The wallet part runs on Stellar **testnet**.

## Reporting a problem

Open a private security advisory on this repository (Security → Report a vulnerability), or write to the maintainer on
X: [@vicentewolde](https://x.com/vicentewolde). Please do not open a public issue for a vulnerability.
