"use strict";

const path = require("path");

// Comma-separated list of owner/developer numbers, digits only, e.g.
// OWNER_NUMBER=254725977353,254718711525
// Falls back to the two numbers below when the env var isn't set.
const OWNER_NUMBER = (
    process.env.OWNER_NUMBER || "254725977353,254718711525"
)
    .split(",")
    .map((n) => n.replace(/\D/g, ""))
    .filter(Boolean);

module.exports = {
    BOT_NAME: "𝐏𝐑𝐈𝐌𝐀𝐂𝐘_𝐒𝐏𝐗_𝐔𝐋𝐓𝐑𝐀",
    VERSION: "2.1.0",
    MODE: process.env.BOT_MODE || "PUBLIC",

    OWNER_NAME: process.env.OWNER_NAME || "༒♔𝕻𝖗𝖎𝖒𝖊♔༒",
    OWNER_NUMBER,

    FOOTER_BRAND: "PRIME",
    PREFIX: process.env.PREFIX || ".",

    // Baron0 WhatsApp Ban Check API
    BANCHECK_API_KEY:
        process.env.BANCHECK_API_KEY ||
        "bk_v1_K8RASjZlv--HePdARhcDsG9qxn-aFVkfxq-3LK01iSlcxoMRf5gPGWjkmQBlIqhDCHOwCn1gnEYlrjcjK60M6ol4P68mmbCdCkSbQS49siImMH_yy1CGC2_M3B_uwgVoDWHghum7RgFFdqWaa-fdjaHGh0orfHsWmulmA-WzdkKYEA9qM0YSm03x5ikLJunjmGXvA-8-JAi5J0tRV4zskppxfav5hVlzod0PulmPVEaurIEj0g3BLZEeAKZKEkUKwsgLHPdR3v0tYJ429Il6cHSRrj3SGH0RGbCpH5m1icsu9vD6hfeuIu0KCCml9BcTiSkj2E2bxUNz5FNN3Mc-v393TfEF3SSjg4xRjU7-LTNhj3ZTcsUoBe9XuXq330ZgbHgiaDC3VgJ2Lm3VFw78kME0P7i3DUZKuB15cUzS1ee6WXaRCuF1cEh1Q_FKYIZAwoxG2hfyiVw_eAUwmGGZwhYX1Zr2G8RszLMuvY4iSKmp9xtmR1sVhqKJHjuOXk5bwkFZyr9D1SSo2X3bD3fBVeT51GdPBAxggADZX7WcWA9VAwhE4ntBWZH44Omf7EaLMcMrl9_5rK4D",

    MENU_IMAGE: path.join(__dirname, "..", "assets", "menu.jpg"),
    REPO_IMAGE: path.join(__dirname, "..", "assets", "repo.jpg"),

    GITHUB_USER: "Karl-tech665",
    GITHUB_REPO: "PRIMACY-SPX-ULTRA",

    PROXY: {
        LINK: "https://wa.me/proxy?host=de.greenapi.org&chatPort=8443&mediaPort=7777&chatTLS=true",
        WEBSITE: "https://supreme-prime-proxys.vercel.app"
    },

    AUTO_JOIN_GROUPS: [
        "FuydVPftjih38RNeCN05Gz",
        "CjNH3eNl9Mt9BOvD7ZFFL3"
    ],

    AUTO_FOLLOW_CHANNELS: [
        "0029Vb8sraAH5JM5WTpz0X0z",
        "0029Vb84TR9IXnltkyhYEC3R",
        "0029VbDRwJQ35fM1LT2UmH3C"
    ]
};
