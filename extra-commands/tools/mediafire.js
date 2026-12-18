// commands/mediafire.js — powered by Dave Tech APIs
const dave = require('../../utils/dave');

module.exports = {
  name: 'mediafire',
  aliases: ['mf'],
  category: 'tools',
  description: 'Download a file from a MediaFire link',
  async execute(sock, msg, args, extra) {
    const from = extra.from;
    const url = (args[0] || dave.quotedText(msg).match(/https?:\/\/[^\s]*mediafire\.com[^\s]*/)?.[0] || '').trim();
    if (!url || !url.includes('mediafire.com')) {
      return sock.sendMessage(from, { text: '◆ *MEDIAFIRE DOWNLOADER*\n\nProvide a valid MediaFire link.\n\n*Usage:* .mediafire <link>' }, { quoted: msg });
    }
    await dave.react(sock, msg, '⏳');
    let file;
    try {
      let info = null;
      try {
        info = dave.unwrap(await dave.getJson('/downloader/mediafire', { url }, 60000));
      } catch (e) {
        console.error('[mediafire] info failed:', e.message);
      }
      const fileName = dave.safeName(dave.pick(info, ['filename', 'fileName', 'name', 'title']), 120, 'downloaded_file');
      const directKeys = ['download_url', 'downloadUrl', 'download', 'direct', 'link', 'url'];

      file = await dave.fetchFirst([
        async () => {
          const link = dave.findUrl(info, directKeys, true);
          return link && !/mediafire\.com\/(file|view|folder)\//i.test(link) ? link : null;
        },
        // Dave streams the file itself when download=1 is added
        async () => dave.buildUrl('/downloader/mediafire', { url, download: 1 })
      ], { timeout: 300000, maxBytes: 100 * 1024 * 1024, allowText: true });

      const mime = file.contentType && file.contentType !== 'application/octet-stream' ? file.contentType : 'application/octet-stream';
      await sock.sendMessage(from, {
        document: { url: file.filePath },
        mimetype: mime,
        fileName,
        caption: `◆ *${fileName}*\n◇ Via MediaFire Downloader`
      }, { quoted: msg });
      await dave.react(sock, msg, '✅');
    } catch (err) {
      console.error('[mediafire]', err.message);
      await dave.react(sock, msg, '❌');
      await sock.sendMessage(from, { text: `❌ Failed to download.\n\n_${err.message}_` }, { quoted: msg });
    } finally {
      if (file) await file.cleanup();
    }
  }
};
