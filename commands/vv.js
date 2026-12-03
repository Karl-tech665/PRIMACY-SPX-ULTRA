"use strict";

const config = require("../config/config");
const { isOwner } = require("../utils/auth");
const { getMediaTarget, download } = require("../utils/media");

/*
 * .vv  - reply to a view-once photo, video or voice note to save it.
 *
 *   .vv        sends the revealed media privately to YOUR chat (default)
 *   .vv here   sends it in the chat where you used the command
 *
 * Owner only, because it reveals media the sender expected to disappear.
 */

const say = (sock, from, msg, text) =>
    sock.sendMessage(from, { text }, { quoted: msg });

module.exports = [
    {
        name: "vv",
        aliases: ["viewonce", "reveal", "readviewonce"],

        async execute(sock, from, args, msg, extra = {}) {
            const sender =
                extra.sender ||
                msg.key.participant ||
                msg.key.remoteJid;

            if (!isOwner(sender, extra)) {
                return say(sock, from, msg, "❌ Owner only.");
            }

            const target = getMediaTarget(msg);

            if (
                !target ||
                !["image", "video", "audio"].includes(target.kind)
            ) {
                return say(
                    sock,
                    from,
                    msg,
                    `❌ Reply to a view-once photo, video or voice note with *${config.PREFIX}vv*`
                );
            }

            const here = (args[0] || "").toLowerCase() === "here";

            const destination = here
                ? from
                : `${extra.sessionOwner || sock.user.id.split(":")[0].split("@")[0]}@s.whatsapp.net`;

            try {
                const buffer = await download(sock, target);

                if (!buffer || !buffer.length) {
                    throw new Error("empty download");
                }

                const originalCaption = target.node?.caption
                    ? `\n\n${target.node.caption}`
                    : "";

                const caption = `👁️ *View-once revealed*${originalCaption}`;

                if (target.kind === "image") {
                    await sock.sendMessage(destination, { image: buffer, caption });
                } else if (target.kind === "video") {
                    await sock.sendMessage(destination, { video: buffer, caption });
                } else {
                    await sock.sendMessage(destination, {
                        audio: buffer,
                        mimetype: target.node?.mimetype || "audio/mp4",
                        ptt: Boolean(target.node?.ptt)
                    });
                }

                if (!here) {
                    await say(sock, from, msg, "✅ Saved. I sent it to your private chat.");
                }
            } catch (error) {
                console.log("vv failed:", error.message);

                await say(
                    sock,
                    from,
                    msg,
                    "❌ I could not open that media. It may have expired, or WhatsApp no longer has the file."
                );
            }
        }
    }
];
