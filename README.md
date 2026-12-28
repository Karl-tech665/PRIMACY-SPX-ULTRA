# ⚜️ PRIMACY SPX ULTRA ⚜️

**Premium multi-session WhatsApp bot** — v2.1.2, powered by PRIME.

![PRIMACY SPX ULTRA](https://raw.githubusercontent.com/Karl-tech665/PRIMACY-SPX-ULTRA-CORE/main/assets/menu.jpg)

## Deploy

[![Deploy to Heroku](https://www.herokucdn.com/deploy/button.svg)](https://heroku.com/deploy?template=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)
[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/new/template?template=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Karl-tech665/PRIMACY-SPX-ULTRA)

## Session pair

Get your session ID on the pairing site, then set it as `SESSION_ID`
in your host's environment settings:

**https://spxhostingx.bot-keep.xyz**

> ⚠️ Keep your session ID private — anyone with it can use your
> WhatsApp. Never commit it to GitHub or paste it in chat.

## Structure (11 files)

This repo is intentionally just 11 root files: `.env`, `.npmrc`,
`Procfile`, `README.md`, `app.json`, `cx-platform.json`, `fly.toml`,
`heroku.yml`, `index.js`, `package.json`, `railway.json`.
The full bot runtime is embedded in `index.js` and extracted to
`.spx-runtime/` at startup. Source lives in PRIMACY-SPX-ULTRA-CORE.

`.env` here is a template with placeholders only — put real values
(`SESSION_ID`, `OWNER_NUMBER`, ...) in your host's settings page.

## Run

```
npm install
npm start
```

> ⚜️ Powered by PRIME ⚜️
