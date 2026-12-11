# Cuenta global

**One notebook for every account you open online, encrypted on your device, synced under your Stellar wallet.**

Cuenta global is a Chrome extension and a web panel ([agentpey.com/cuenta](https://agentpey.com/cuenta/)):

- **Sign-up forms fill themselves.** On a registration page the extension adds a "Llenar con Cuenta global" button that
  fills your name and email (optionally a per-site Gmail alias like `you+netflix@gmail.com`, so you know who leaked it).
  **Passwords are never read or stored**: your password manager (we use Bitwarden) creates and keeps them.
- **Every account is written down.** When you sign up or log in, the extension notes the site, the email used, the
  creation date and the last login. You add whether it charges you, how much and on which card (last 4 digits only).
- **Encrypted before it leaves the device.** The notebook is sealed with a master phrase (PBKDF2-SHA256, 600,000
  iterations → AES-256-GCM). The phrase and the key never leave your device.
- **Synced under your Stellar wallet.** Sign in by signing a message (SEP-53) with your wallet. The server stores only
  the ciphertext, filed under your address; it cannot read it. Two copies edited at once are merged on the client.
- **Your wallet, signed by you.** The panel shows your balances and payments on Stellar testnet and prepares payments
  (to a `G…` address or a federated name like `vicente*agentpey.com`) that your own wallet signs. No key is ever held
  by the server.

## What runs where

| Part | Where | Code |
|---|---|---|
| Chrome extension (Manifest V3) | your browser | [`extension/`](extension/) |
| Web panel | `agentpey.com/cuenta/` | source [`app/cuenta-global.html`](app/cuenta-global.html), built into [`web/cuenta/`](web/cuenta/) |
| Sync and wallet API | `agentpey.com/api/cuenta/*` | [`apps/web/src/cuenta-sync.ts`](https://github.com/vicentewolde/AgentPey/blob/main/apps/web/src/cuenta-sync.ts), [`cuenta-wallet.ts`](https://github.com/vicentewolde/AgentPey/blob/main/apps/web/src/cuenta-wallet.ts) in AgentPey |

## Install the extension (developer mode)

1. Clone this repo.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extension/` folder.
3. Click the Cuenta global icon, create your master phrase (store it in your password manager: it cannot be recovered).
4. Optional: **Vincular con mi wallet** to sync with `agentpey.com/cuenta`.

## Build the panel

```bash
python3 app/build-web.py
```

It writes `web/cuenta/` from `app/cuenta-global.html`, without any external font or script: the page loads nothing from
another host except `/wallet-kit.js` from its own origin.

## Stellar pieces used

- **SEP-53** signed messages to sign in with a wallet (Freighter/Varial, xBull, LOBSTR) through Stellar Wallets Kit.
- **SEP-2** federation to pay names like `vicente*agentpey.com`.
- **Horizon (testnet)** to read balances and payments and to submit the payments your wallet signed.

## Security

What is stored where, what we can and cannot see, and how to report a problem: [SECURITY.md](SECURITY.md).

## License

Apache 2.0. Part of [AgentPey](https://github.com/vicentewolde/AgentPey).
