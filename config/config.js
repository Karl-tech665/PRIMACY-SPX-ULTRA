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
        "bk_v1_2xvSM4zd3I4WA4tSzJzOnOd69RmUbZLbS19LL3v-FyEQvpnOw7QwDrzSlPFHXjEzAiPIsACX8CTLqCACFP4wcP_ULJBVJn4lEQOGW51Oak40vKBBV2z2ofrSDCf6STcnPuAqgKwl1aSTZqgHhDz3uVhCXnBDFTaVZFCGxqHNWkbfSuRO7uESg9u4fbfBB9ILpJvc90WbfeaB2Cn24l_HDSBI3zsV9ZkElgRYB-B6jITn-DJ9y04XiNupakXBbt7agBDxzQ09jwA0jnEk8lVob8b7l_mezG2CoWRKBqPFJFhYb2G2fZnWttSNNr6pnPyh4UwSYedoMLT4QyHRKKYGXE2L6Aw36yXNffHgg6nedLZyBrdWcEv98Tyednc6CuUoi05tQIz8k0QlCK6XsWwyZeLaiz0JEVRH-hVfVNDgGC1dqK7MUdYFNCRqTkB_sr2bC2x1qJOSZy7A9mtfRk_hwYZiGBw2ww2Gzk1Nw-pGRkPda3tJ08y9RB0OqKVnxHAG4gj6mg_wtBDUhMG1cnXw4ONL5M8gCKphLfNuo6yCtlMgS750NYnX4iS5hqhiqr9fFqs0rVWB42iBhwg",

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
