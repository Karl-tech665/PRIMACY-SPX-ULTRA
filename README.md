<div align="center">

# PRIMACY SPX ULTRA

<img src="assets/banner.jpg" alt="PRIMACY SPX ULTRA" width="50%">

<p><em>Multi-session WhatsApp bot with 150+ commands, built on Baileys</em></p>

<a href="https://git.io/typing-svg">
  <img src="https://readme-typing-svg.demolab.com?font=Black+Ops+One&size=28&pause=1000&color=9b59b6&center=true&width=700&height=60&lines=PRIMACY+SPX+ULTRA;MULTI+DEVICE+WHATSAPP+BOT;SCRIPTED+BY+SUPREME+PRIME;FORK+AND+STAR+THE+REPO" alt="Typing SVG" />
</a>

<br><br>

<a href="https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA">
  <img src="https://img.shields.io/github/stars/Karl-tech665/PRIMACY-SPX-ULTRA?style=for-the-badge&color=purple">
</a>
<a href="https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/fork">
  <img src="https://img.shields.io/github/forks/Karl-tech665/PRIMACY-SPX-ULTRA?style=for-the-badge&color=blue">
</a>
<img src="https://img.shields.io/badge/Commands-150%2B-brightgreen?style=for-the-badge">

</div>

---

### 🔗 Quick Actions

| Action | Link |
|---|---|
| Fork Repository | [![Fork Repo](https://img.shields.io/badge/-FORK_REPO-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/fork) |
| Download ZIP | [![Download](https://img.shields.io/badge/-DOWNLOAD-2EA44F?style=for-the-badge&logo=files&logoColor=white)](https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA/archive/refs/heads/main.zip) |

### 🌐 Deployment Options

| Platform | Button |
|---|---|
| Render | [![Render](https://img.shields.io/badge/-RENDER-00979D?style=for-the-badge&logo=render&logoColor=white)](https://render.com/deploy?repo=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA) |
| Heroku | [![Heroku](https://img.shields.io/badge/-HEROKU-430098?style=for-the-badge&logo=heroku&logoColor=white)](https://heroku.com/deploy?template=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA) |
| Railway | [![Railway](https://img.shields.io/badge/-RAILWAY-0B0D0E?style=for-the-badge&logo=railway&logoColor=white)](https://railway.app/new/template?template=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA) |
| Koyeb (Docker) | [![Koyeb](https://img.shields.io/badge/-KOYEB-121212?style=for-the-badge&logo=koyeb&logoColor=white)](https://app.koyeb.com/deploy?type=git&repository=github.com/Karl-tech665/PRIMACY-SPX-ULTRA&branch=main) |

> ⚠️ Heroku's free tier and classic one-click deploy button have been unreliable for some apps since Heroku's pricing changes — confirm it still works before relying on it.

### 🔑 Session & Pairing

| Method | Button |
|---|---|
| Pair with phone number | [![Pair Now](https://img.shields.io/badge/-PAIR_NOW-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)](https://primacy-spx-ultra.onrender.com) |
| QR Code | [![QR Code](https://img.shields.io/badge/-QR_CODE-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)](https://primacy-spx-ultra.onrender.com) |

> Both buttons open the same pairing site — switch to the QR tab there for the QR option.

### 💬 Support & Community

| Platform | Link |
|---|---|
| WhatsApp Group | [![WhatsApp Group](https://img.shields.io/badge/-WHATSAPP_GROUP-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)](https://chat.whatsapp.com/C9hJCII8Xjj00wQsv228KN?s=cl&p=a&iam=2) |
| WhatsApp Group 2 | [![WhatsApp Group](https://img.shields.io/badge/-WHATSAPP_GROUP-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)](https://chat.whatsapp.com/Gd9Gbeq1SDELkb6YgF96co?s=cl&p=a&iam=2) |
| WhatsApp Channel | [![WhatsApp Channel](https://img.shields.io/badge/-WHATSAPP_CHANNEL-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)](https://whatsapp.com/channel/0029Vb8sraAH5JM5WTpz0X0z) |
| Telegram | [![Telegram](https://img.shields.io/badge/-TELEGRAM-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](#) |

---

## 🤖 About

**PRIMACY_SPX_ULTRA** is a premium, multi-session WhatsApp bot built for control, protection, and entertainment — with a built-in web pairing site so anyone can link their own number without scanning a QR code, fully optimized for free hosting.

### Features

- **Multi-session pairing site** — phone-code or QR, your choice
- **150+ commands across 12+ sections** — AI, fun, anime, tools, downloaders, converters, group management, admin and more
- **Working AI** — `.ai` / `.prime` use Gemini with automatic model fallback
- **Group protection** — antilink, antispam, antitag and more, each with configurable delete/warn/kick actions
- **Public, private, or group-only bot mode**
- **Session ID export** — bring a number back online after a redeploy

## 📦 Command Sections

| Section | Examples |
|---|---|
| **Basic** | `.ping` `.alive` `.botinfo` `.uptime` |
| **AI** | `.ai` `.prime` `.imagine` `.summarize` |
| **Group** | `.tagall` `.antilink` `.welcome` `.mode` |
| **Converter** | `.sticker` `.toimg` `.vv` `.tourl` |

> 💡 Type `.menu` to see every command.

## 🚀 Deploy on Render

1. Fork this repository.
2. On [Render](https://render.com), create a Web Service from it.
3. Build command: `npm install` — Start command: `npm start`.
4. Set your environment variables (below), deploy.
5. Open the pairing site, enter your number, follow the on-screen steps.

### Environment Variables

| Name | Required | Purpose |
|---|---|---|
| `OWNER_NUMBER` | Yes | Comma-separated owner number(s), digits only |
| `PREFIX` | No | Command prefix, default `.` |
| `GEMINI_API_KEY` | No | Enables Gemini AI |
| `SESSION_ID` | No | Restores a session after redeploy |

## ⚠️ Free Hosting Notes

- Sessions reset on redeploy unless restored via `SESSION_ID`.
- Free instances sleep after inactivity — use a pinger if you need it always-on.
- Never share your Session ID; it's equivalent to a password for the account.

## 💻 Run Locally

```bash
npm install
npm start
```

## Self-Contained Runtime

The complete PRIMACY SPX ULTRA runtime — command modules, configuration, utilities, web interface, databases, and assets — is included in this repository as bundled runtime parts under `runtime-source/`.

At startup, `index.js` joins those parts locally, restores the runtime, supplies its matching `package.json`, and starts the original bot. It does not download code from another repository and does not require a GitHub token or any CORE-related environment variables.

The runtime bundle is encoded for packaging, not encrypted. Anyone with access to this public repository may decode and inspect it.

## 📁 Project Structure

```
PRIMACY-SPX-ULTRA/
├── index.js            # entry point (loader)
├── package.json        # dependencies + start script
├── .env.example        # copy to .env, fill your values (never commit .env)
├── .npmrc              # legacy-peer-deps for clean installs
├── Dockerfile          # Docker hosts (Koyeb, Fly, Railway, Render)
├── Procfile            # Heroku / panel hosts
├── app.json            # Heroku deploy button + env form
├── heroku.yml          # Heroku container stack
├── fly.toml            # Fly.io (persistent volume at /data)
├── railway.json        # Railway (Dockerfile builder)
├── render.yaml         # Render blueprint (persistent disk at /data)
├── cx-platform.json    # CypherX panel hosts
├── assets/             # banner / menu images
└── runtime-source/     # bundled bot runtime (auto-extracted at startup)
```

### Deploy notes

- Start command everywhere: `node index.js` (or `npm start`). The pairing
  site listens on `PORT` from the host.
- **Sessions need persistent storage.** On Fly/Railway/Render attach a
  volume/disk and set `SESSION_DIR=/data/session` (already set in
  `fly.toml` / `render.yaml`). On Heroku and other ephemeral hosts the
  filesystem resets on restart — keep your `SESSION_ID` saved privately
  and set it as an env var so the bot restores itself.
- Set env vars in the host dashboard, never in code: `SESSION_ID`,
  `OWNER_NUMBER`, `OWNER_NAME`, `BOT_MODE`, `PREFIX`.
