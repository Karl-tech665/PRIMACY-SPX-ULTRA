"use strict";

const fs = require("fs");
const { execFile } = require("child_process");
const ffmpegPath = require("ffmpeg-static");
const webp = require("node-webpmux");
const crypto = require("crypto");
const { getMediaTarget, download } = require("../utils/media");
const { createTempFilePath, deleteTempFile } = require("../utils/tempManager");

const MAX_INPUT = 50 * 1024 * 1024;
const MAX_OUTPUT = 1024 * 1024;

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile(ffmpegPath, args, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 }, (error, _out, stderr) => {
            if (error) return reject(new Error((stderr || error.message).split("\n").slice(-4).join(" ").trim()));
            resolve();
        });
    });
}

function makeExif(packName, publisher) {
    const json = Buffer.from(JSON.stringify({
        "sticker-pack-id": crypto.randomBytes(16).toString("hex"),
        "sticker-pack-name": packName,
        "sticker-pack-publisher": publisher,
        emojis: ["⭕"]
    }), "utf8");
    const header = Buffer.from([0x49,0x49,0x2A,0x00,0x08,0x00,0x00,0x00,0x01,0x00,0x41,0x57,0x07,0x00,0x00,0x00,0x00,0x00,0x16,0x00,0x00,0x00]);
    const exif = Buffer.concat([header, json]);
    exif.writeUIntLE(json.length, 14, 4);
    return exif;
}

module.exports = {
    name: "circlesticker",
    aliases: ["cs", "circsticker", "rsticker"],
    category: "media",
    description: "Convert an image or video into a circular WhatsApp sticker.",
    async execute(sock, from, args, msg) {
        const target = getMediaTarget(msg);
        if (!target || !["image", "video", "sticker"].includes(target.kind)) {
            return sock.sendMessage(from, { text: "🔵 Reply to an image, video or GIF with .circlesticker, or send an image with the command as its caption." }, { quoted: msg });
        }

        const inputPath = createTempFilePath("circle-input", "bin");
        const outputPath = createTempFilePath("circle-output", "webp");
        try {
            const buffer = await download(sock, target);
            if (!buffer?.length) throw new Error("I couldn't download that media.");
            if (buffer.length > MAX_INPUT) throw new Error("The input is larger than 50 MB.");

            fs.writeFileSync(inputPath, buffer);
            const animated = target.kind === "video" || /gif/i.test(target.node?.mimetype || "");
            const filter = "crop=min(iw\\,ih):min(iw\\,ih),scale=512:512,format=rgba,geq=r='r(X\\,Y)':g='g(X\\,Y)':b='b(X\\,Y)':a='if(lte(pow(X-256\\,2)+pow(Y-256\\,2)\\,pow(256\\,2))\\,alpha(X\\,Y)\\,0)'";
            const ffmpegArgs = animated
                ? ["-y","-i",inputPath,"-t","3","-vf",filter+",fps=10","-an","-c:v","libwebp","-loop","0","-vsync","0","-pix_fmt","yuva420p","-quality","45","-compression_level","6",outputPath]
                : ["-y","-i",inputPath,"-frames:v","1","-vf",filter,"-c:v","libwebp","-pix_fmt","yuva420p","-quality","78","-compression_level","6",outputPath];
            await runFfmpeg(ffmpegArgs);

            if (!fs.existsSync(outputPath)) throw new Error("Sticker conversion did not produce a file.");
            let result = fs.readFileSync(outputPath);
            if (!result.length) throw new Error("The converted sticker is empty.");
            if (result.length > MAX_OUTPUT && animated) {
                await runFfmpeg(["-y","-i",inputPath,"-t","2","-vf",filter+",fps=6,scale=384:384","-an","-c:v","libwebp","-loop","0","-vsync","0","-pix_fmt","yuva420p","-quality","30",outputPath]);
                result = fs.readFileSync(outputPath);
            }
            const image = new webp.Image();
            await image.load(result);
            const input = args.join(" ").split("|").map(s => s.trim());
            image.exif = makeExif(input[0] || "PRIMACY SPX ULTRA", input[1] || "PRIME");
            result = await image.save(null);
            await sock.sendMessage(from, { sticker: result }, { quoted: msg });
            await sock.sendMessage(from, { react: { text: "✅", key: msg.key } });
        } catch (error) {
            console.error("[circlesticker]", error);
            await sock.sendMessage(from, { text: "❌ Circle sticker failed: " + error.message }, { quoted: msg });
        } finally {
            deleteTempFile(inputPath);
            deleteTempFile(outputPath);
        }
    }
};
