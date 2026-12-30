<div align="center">

# ⚜️ PRIMACY SPX ULTRA ⚜️

**Premium multi-session WhatsApp bot — v2.1.2**

<img src="https://raw.githubusercontent.com/Karl-tech665/PRIMACY-SPX-ULTRA/45f014fa3475d4f4a7924f69038e9402a5784292/assets/logo.svg" alt="PRIMACY SPX ULTRA" width="720"/>

[![Stars](https://img.shields.io/github/stars/Karl-tech665/PRIMACY-SPX-ULTRA?style=for-the-badge&color=gold)](https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/stargazers)
[![Forks](https://img.shields.io/github/forks/Karl-tech665/PRIMACY-SPX-ULTRA?style=for-the-badge&color=gold)](https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/forks)
[![Version](https://img.shields.io/badge/version-2.1.2-gold?style=for-the-badge)](https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D18-green?style=for-the-badge&logo=node.js)](https://nodejs.org)

**1,288 command names · 546 handlers · multi-session · session-owner settings**

</div>

---

## 📥 Download

[![Download ZIP](https://img.shields.io/badge/⬇%20DOWNLOAD-ZIP-gold?style=for-the-badge)](https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/archive/refs/heads/main.zip)

## 🚀 Deploy

[![Deploy to Heroku](https://www.herokucdn.com/deploy/button.svg)](https://heroku.com/deploy?template=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)
[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/new/template?template=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)
[![Deploy on Fly.io](https://img.shields.io/badge/Deploy-Fly.io-8B5CF6?style=for-the-badge&logo=flydotio)](https://fly.io/launch?repo=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)


## 🖥️ Panel (Pterodactyl / Botkeep)

Small license-loader zip — no CORE repo, token or GitHub access needed. The encrypted runtime is fetched from the PRIMACY license server at startup and runs in memory; no source files are extracted.

```
1. Download the PRIMACY-SPX-ULTRA zip
2. Panel → Files → Upload zip
3. Extract at root (index.js + package.json at top level, no wrapping folder)
4. Startup file: index.js
5. First run: npm install && node index.js
   After that: node index.js
6. Set SESSION_ID in panel variables (never share it)
7. Start → open your deployment /pair page if no session yet
8. Console should show: [LICENSE] runtime loaded in memory. bundle=<id> fix=67 files=<n>
```

## 🔐 Session pair

Deploy first, then open **your own deployed bot's pairing page** (the
`/pair` route on your deployment URL) and pair with a code or QR.
Set the session ID it gives you as `SESSION_ID` in your host's
environment settings, then restart.

> ⚠️ Keep your session ID private — anyone with it can use your
> WhatsApp. Never commit it to GitHub or paste it in chat.

## ✨ Features

- ⚜️ Professional PRIMACY card replies, whole-bot `setfont` per session
- 👥 Multi-session — each session owner controls only their own bot
- 🎧 Music/video downloaders, YouTube search, AI, fun & utility
- 🛡️ Anti-view-once (`antivv on/private/public`), anti-group-status,
  antidelete, anticall, auto-approve join requests
- 📞 Real group voice call (`.gccall`), group wallpaper, group status
- 👋 Welcome/goodbye with image, connected card to your own DM
- 🔄 `.update` self-update + `.restart` with success message
- 🎨 Prefix per session (dot, custom, or none), menu follows it
- 🌐 `.lang en|sw|pt|es|fr|ar` per session (English default)
- 🖼️ Premium generated cards + welcome/goodbye banners
- 🎬 MovieBox search/trailer with poster cards

## ▶️ Run locally

```
npm install
npm start
```

## ⚙️ Environment variables

Set these in your host's settings page (`.env` here is a template
with placeholders only — never commit real values):

| Variable | Meaning |
|---|---|
| `SESSION_ID` | Your paired session ID (required) |
| `OWNER_NUMBER` | Optional extra owner number, digits with country code |
| `OWNER_NAME` | Owner display name (default `PRIME`) |
| `BOT_MODE` | `PUBLIC` or `PRIVATE` |
| `PREFIX` | Command prefix (default `.`) |
| `PORT` | Web/pairing port (host usually sets it) |
| `SESSION_DIR` | Session storage folder |

## 🔄 Update & restart

- `.update check` — see installed vs latest
- `.update` — install latest, then restart automatically
- `.restart` — restart; success message + connected card on return

> Host must restart the process on exit and keep the session folder
> on persistent disk, or pairing/settings can be lost.

---

<div align="center">

**⚜️ PRIMACY v2.1.2 · Built by Karl ⚜️**

</div>
