/**
 * AI Commands — powered by Dave Tech APIs
 *
 * Text commands call a Dave AI route first. If that route fails, they try two other Dave routes,
 * and finally the bot's own AI (utils/ai.js) so users still get an answer.
 *   .generate / .magicstudio ... Dave /ai/imagine, then the bot's free image AI
 *   .tts ....................... Dave /ai/tts (Groq Orpheus), then Google Translate voice
 *   .whisper ................... Dave /ai/whisper, then Groq (optional key), then Gemini
 *   .vision .................... Gemini, then a free vision AI (Dave has no vision route)
 *   .removebg / .imageedit ..... Gemini, then a free image-edit AI (Dave has no route for these)
 *   .imagehd ................... built-in upscaler (always works, no key)
 */

const axios = require('axios');
const FormData = require('form-data');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { ask, askMedia, generateImage, editImageGemini, editImagePollinations } = require('../../utils/ai');
const dave = require('../../utils/dave');

const SYSTEM = 'You are a helpful assistant replying inside WhatsApp. Keep answers clear and reasonably short. Use *bold* for emphasis, not markdown headings.';
const BUSY = 'All AI services are busy right now. Please try again in a minute.';

// ── Dave AI routes ────────────────────────────────────────────────────────────
// key = the query-string field that carries the question on that route
const ROUTES = {
  gpt:      { path: '/ai/gpt',                key: 'prompt' },
  o3:       { path: '/ai/o3',                 key: 'prompt' },
  openai:   { path: '/ai/openai',             key: 'prompt', extra: { model: 'openai' } },
  coder:    { path: '/ai/openai',             key: 'prompt', extra: { model: 'qwen-coder' } },
  llama:    { path: '/ai/llama',              key: 'prompt' },
  mixtral:  { path: '/ai/mixtral',            key: 'prompt' },
  claude:   { path: '/ai/claude',             key: 'prompt' },
  groq:     { path: '/ai/groq',               key: 'q' },
  groq120:  { path: '/ai/groq/gpt-oss-120b',  key: 'q' },
  qwen:     { path: '/ai/qwen',               key: 'q' },
  compound: { path: '/ai/compound',           key: 'q', noSystem: true }
};
const FALLBACK_ROUTES = ['gpt', 'groq', 'openai'];

const react = dave.react;
const send = (sock, msg, text) => sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });

async function askDave(routeName, prompt) {
  const r = ROUTES[routeName];
  if (!r) throw new Error(`Unknown AI route: ${routeName}`);
  const params = { [r.key]: prompt, ...(r.extra || {}) };
  if (!r.noSystem) params.system = SYSTEM;
  const data = await dave.getJson(r.path, params, 45000);
  const text = dave.toText(dave.unwrap(data));
  if (!text) throw new Error('Empty answer');
  return text;
}

/** Dave route(s) first, then other Dave routes, then the bot's own AI. */
async function answer(routes, prompt, builtinOnly = false) {
  if (!builtinOnly) {
    const chain = [...new Set([...(routes || []), ...FALLBACK_ROUTES])];
    for (const name of chain) {
      try {
        return await askDave(name, prompt);
      } catch (err) {
        console.error(`[ai] Dave route "${name}" failed:`, err.message);
      }
    }
  }
  const r = await ask(prompt, { system: SYSTEM });
  const text = dave.toText(r?.text);
  if (!text) throw new Error(BUSY);
  return text;
}

/** Run backups one after another and return the first one that works. */
async function firstWorking(label, steps) {
  for (const [name, fn] of steps) {
    try {
      const result = await fn();
      if (result) return result;
      throw new Error('empty result');
    } catch (err) {
      if (err.message !== 'NO_KEY') console.error(`[${label}] ${name} failed:`, err.response?.data?.error?.message || err.message);
    }
  }
  throw new Error(BUSY);
}

/**
 * Build a text command from a short definition.
 *   routes   Dave routes to try first (names from ROUTES)
 *   builtin  true = use only the bot's own AI
 *   build    (input) => prompt text sent to the AI (default: the user's text)
 *   clean    final text clean-up
 */
function chat(def) {
  return {
    name: def.name,
    aliases: def.aliases,
    category: 'ai',
    description: def.description,
    usage: def.usage || `.${def.name} <question>`,
    async execute(sock, msg, args, extra) {
      const input = args.join(' ').trim();
      if (!input) return extra.reply(def.help || `❌ ${def.ask || 'Please provide a question'}\n\nExample: ${def.example}`);
      await react(sock, msg, def.react || def.emoji);
      try {
        const prompt = def.build ? def.build(input) : input;
        let text = await answer(def.routes, prompt, def.builtin);
        if (def.clean) text = def.clean(text);
        await send(sock, msg, `${def.emoji} *${def.title}*\n\n${text}`);
        await react(sock, msg, '✅');
      } catch (err) {
        console.error(`[${def.name}]`, err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ ${def.label || def.title} error: ${err.message}`);
      }
    }
  };
}

// ── Picture / audio helpers ───────────────────────────────────────────────────

async function uploadToUguu(buffer, filename = 'image.jpg', contentType = 'image/jpeg') {
  const form = new FormData();
  form.append('files[]', buffer, { filename, contentType });
  const { data } = await axios.post('https://uguu.se/upload', form, { headers: form.getHeaders(), timeout: 30000 });
  const entry = Array.isArray(data) ? data[0] : Array.isArray(data?.files) ? data.files[0] : null;
  if (!entry?.url) throw new Error('Failed to upload file');
  return entry.url;
}

async function downloadUrl(url) {
  const resp = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
    maxContentLength: 20 * 1024 * 1024,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PRIMACY_SPX/2.1)' }
  });
  return {
    buffer: Buffer.from(resp.data),
    contentType: String(resp.headers?.['content-type'] || '').split(';')[0].trim()
  };
}

function sniffImageMime(buf) {
  if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf.length > 11 && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return 'image/jpeg';
}

function sniffAudioMime(buf) {
  const head = buf.toString('ascii', 0, 4);
  if (head === 'RIFF') return 'audio/wav';
  if (head === 'OggS') return 'audio/ogg';
  return 'audio/mpeg';
}

async function downloadQuoted(sock, msg, ctx, quotedMsg) {
  const target = { key: { remoteJid: msg.key.remoteJid, id: ctx.stanzaId, participant: ctx.participant }, message: quotedMsg };
  return downloadMediaMessage(target, 'buffer', {}, { logger: undefined, reuploadRequest: sock.updateMediaMessage });
}

/** The picture the user means: an http link in args[0], or the image/sticker they replied to. */
async function loadImage(sock, msg, args) {
  if (args[0] && /^https?:\/\//i.test(args[0])) {
    const { buffer } = await downloadUrl(args[0]);
    return { buffer, mimeType: sniffImageMime(buffer), getUrl: async () => args[0], remainingArgs: args.slice(1) };
  }
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  const quotedMsg = ctx?.quotedMessage;
  if (!(quotedMsg?.imageMessage || quotedMsg?.stickerMessage)) return null;
  const buffer = await downloadQuoted(sock, msg, ctx, quotedMsg);
  if (!buffer || !buffer.length) throw new Error('Could not download image from the replied message');
  let uploaded = null;
  return {
    buffer,
    mimeType: sniffImageMime(buffer),
    getUrl: async () => uploaded || (uploaded = await uploadToUguu(buffer)),
    remainingArgs: args
  };
}

/** Same, for a voice note / audio file. */
async function loadAudio(sock, msg, args) {
  if (args[0] && /^https?:\/\//i.test(args[0])) {
    const { buffer, contentType } = await downloadUrl(args[0]);
    return { buffer, mimeType: contentType.startsWith('audio/') ? contentType : 'audio/mpeg', sourceUrl: args[0] };
  }
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  const quotedMsg = ctx?.quotedMessage;
  const audioMsg = quotedMsg?.audioMessage;
  if (!audioMsg) return null;
  const buffer = await downloadQuoted(sock, msg, ctx, quotedMsg);
  if (!buffer || !buffer.length) throw new Error('Could not download audio from the replied message');
  return { buffer, mimeType: String(audioMsg.mimetype || 'audio/ogg').split(';')[0].trim() };
}

const audioExt = mime => mime.includes('mpeg') ? 'mp3' : mime.includes('mp4') ? 'm4a' : mime.includes('wav') ? 'wav' : 'ogg';

/** Ask a Dave endpoint for a file. Returns { url } or { buffer }. */
async function daveBinary(endpoint, params, timeout = 90000) {
  const resp = await axios.get(dave.buildUrl(endpoint, params), { responseType: 'arraybuffer', timeout });
  const raw = Buffer.from(resp.data);
  if (raw.length < 4000 && (raw[0] === 0x7B || raw[0] === 0x5B)) {
    let json = null;
    try { json = JSON.parse(raw.toString('utf8')); } catch (_) {}
    if (json) {
      if (json.status === false || json.success === false) throw new Error(json.error || json.message || 'Dave API returned an error');
      const url = dave.findUrl(dave.unwrap(json), ['image_url', 'audio_url', 'url', 'image', 'audio', 'result'], true);
      if (url) return { url };
      throw new Error('No file returned by the service');
    }
  }
  if (raw.length < 100) throw new Error('Response too small to be a valid file');
  return { buffer: raw };
}

const sendImage = (sock, extra, msg, img, caption) => sock.sendMessage(extra.from, {
  image: img.url ? { url: img.url } : img.buffer,
  caption
}, { quoted: msg });

// ── Backups ───────────────────────────────────────────────────────────────────

async function visionFree(buffer, mimeType, question) {
  const { data } = await axios.post('https://text.pollinations.ai/openai', {
    model: 'openai',
    max_tokens: 800,
    messages: [{ role: 'user', content: [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: `data:${mimeType};base64,${buffer.toString('base64')}` } }] }]
  }, { timeout: 60000 });
  return String(data?.choices?.[0]?.message?.content || '').trim();
}

async function groqTranscribe(buffer, mimeType) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('NO_KEY');
  const form = new FormData();
  form.append('file', buffer, { filename: `audio.${audioExt(mimeType)}`, contentType: mimeType });
  form.append('model', 'whisper-large-v3');
  form.append('response_format', 'json');
  const { data } = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
    headers: { ...form.getHeaders(), Authorization: `Bearer ${key}` },
    timeout: 60000
  });
  return String(data?.text || '').trim();
}

const LANG_CODES = new Set(['af', 'sq', 'am', 'ar', 'hy', 'az', 'eu', 'be', 'bn', 'bs', 'bg', 'ca', 'zh', 'hr', 'cs', 'da', 'nl', 'en', 'eo', 'et', 'fi', 'fr', 'gl', 'ka', 'de', 'el', 'gu', 'ha', 'hi', 'hu', 'is', 'ig', 'id', 'it', 'ja', 'kn', 'kk', 'km', 'rw', 'ko', 'ku', 'ky', 'lo', 'la', 'lv', 'lt', 'mk', 'mg', 'ms', 'ml', 'mt', 'mi', 'mr', 'mn', 'my', 'ne', 'no', 'ny', 'ps', 'fa', 'pl', 'pt', 'pa', 'ro', 'ru', 'sn', 'sd', 'si', 'sk', 'sl', 'so', 'es', 'su', 'sw', 'sv', 'tl', 'tg', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'cy', 'xh', 'yo', 'zu']);
const VOICES = ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'];

function splitForTts(text, max = 180) {
  const words = text.split(/\s+/).filter(Boolean);
  const parts = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > max) {
      if (line) parts.push(line);
      line = w.slice(0, max);
    } else {
      line = (line + ' ' + w).trim();
    }
  }
  if (line) parts.push(line);
  return parts;
}

async function googleTts(text, lang = 'en') {
  const buffers = [];
  for (const chunk of splitForTts(text).slice(0, 4)) {
    const resp = await axios.get(`https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunk)}&tl=${lang}&client=tw-ob`, {
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://translate.google.com/'
      }
    });
    const buf = Buffer.from(resp.data);
    if (buf.length < 100) throw new Error('Empty audio returned from the voice service');
    buffers.push(buf);
  }
  return Buffer.concat(buffers);
}

async function localEnhance(buffer) {
  const sharp = require('sharp');
  const meta = await sharp(buffer, { failOn: 'none' }).metadata();
  const longest = Math.max(meta.width || 1, meta.height || 1);
  const scale = Math.max(1, Math.min(2, 4096 / longest));
  const width = Math.round((meta.width || 1) * scale);
  return sharp(buffer, { failOn: 'none' }).rotate().resize({ width, kernel: 'lanczos3' }).modulate({ saturation: 1.08 }).sharpen({ sigma: 1.1 }).jpeg({ quality: 95 }).toBuffer();
}

// ── Image generation (shared by .generate and .magicstudio) ──────────────────

async function makeImage(prompt, label) {
  try {
    return await daveBinary('/ai/imagine', { q: prompt }, 90000);
  } catch (e) {
    console.error(`[${label}] Dave image failed, using built-in image AI:`, e.message);
    return { buffer: await generateImage(prompt) };
  }
}

function imageCommand({ name, aliases, description, usage, emoji, title, example, askText }) {
  return {
    name,
    aliases,
    category: 'ai',
    description,
    usage,
    async execute(sock, msg, args, extra) {
      const prompt = args.join(' ').trim();
      if (!prompt) return extra.reply(`❌ ${askText}\n\nExample: ${example}`);
      await react(sock, msg, emoji);
      try {
        const img = await makeImage(prompt, name);
        await sendImage(sock, extra, msg, img, `${emoji} *${title}*\n\n_Prompt:_ ${prompt}`);
        await react(sock, msg, '✅');
      } catch (err) {
        console.error(`[${name}]`, err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ Image generation failed: ${err.message}`);
      }
    }
  };
}

// ── Commands ──────────────────────────────────────────────────────────────────

module.exports = [
  // ═══ CHAT AI ═══════════════════════════════════════════════════════════════
  chat({ name: 'ai', aliases: ['keithai', 'supremeai'], description: 'Ask the AI a question', routes: ['gpt'], emoji: '⚡', title: 'AI', example: '.ai How does the internet work?' }),
  chat({ name: 'chatgpt', aliases: ['gpt', 'gpt2', 'gptai'], description: 'Ask GPT AI a question', routes: ['gpt'], emoji: '🤖', title: 'ChatGPT', example: '.chatgpt What is JavaScript?' }),
  chat({ name: 'gpt4o', aliases: ['gpt4', 'chatgpt4', 'gpt4nano', 'gpt41nano'], description: 'Ask GPT a question', routes: ['openai'], emoji: '🤖', title: 'GPT', example: '.gpt4o How does a black hole form?' }),
  chat({ name: 'claude', aliases: ['claudeai'], description: 'Ask Claude AI a question', routes: ['claude'], emoji: '🧠', title: 'Claude AI', example: '.claude Explain recursion' }),
  chat({ name: 'gemini', aliases: ['geminai'], description: 'Ask Google Gemini a question', builtin: true, emoji: '♊', title: 'Google Gemini', label: 'Gemini', example: '.gemini Explain quantum physics' }),
  chat({ name: 'mistral', aliases: ['mistralai'], description: 'Ask Mistral AI a question', routes: ['mixtral'], emoji: '🔍', title: 'Mistral AI', example: '.mistral What is machine learning?' }),
  chat({ name: 'copilot', aliases: ['microsoftai'], description: 'Ask the AI assistant a question', routes: ['gpt'], emoji: '🪟', title: 'AI Assistant', label: 'Assistant', example: '.copilot How are you?' }),
  chat({ name: 'metaai', aliases: ['meta', 'metalai'], description: 'Ask the AI assistant a question', routes: ['llama'], emoji: '💭', title: 'AI Assistant', example: '.metaai Hello, how are you?' }),
  chat({ name: 'aiLlama', aliases: ['llamaai', 'ilama', 'llama3'], description: 'Ask an open-source AI model a question', usage: '.llama <question>', routes: ['llama'], emoji: '🦙', title: 'Open Model AI', example: '.llama What is deep learning?' }),
  chat({ name: 'blackbox', aliases: ['bb', 'blackboxai'], description: 'Ask the coding AI a question', routes: ['coder'], emoji: '📦', title: 'Code AI', example: '.blackbox Explain recursion' }),
  chat({ name: 'bard', aliases: ['googlebard'], description: 'Ask the AI assistant a question', builtin: true, emoji: '✨', title: 'AI Assistant', label: 'Assistant', example: '.bard Explain black holes' }),
  chat({ name: 'perplexity', aliases: ['perplexai'], description: 'Ask the AI assistant a question', routes: ['compound'], emoji: '🔎', title: 'AI Assistant', example: '.perplexity What is quantum computing?' }),
  chat({ name: 'venice', aliases: ['vai', 'veniceai'], description: 'Ask the AI assistant a question', routes: ['mixtral'], emoji: '🌊', title: 'AI Assistant', example: '.venice What is life?' }),
  chat({ name: 'o3', aliases: ['o3ai', 'openai03'], description: 'Ask the reasoning AI a question', routes: ['o3'], emoji: '🔵', title: 'Reasoning AI', example: '.o3 What is consciousness?' }),
  chat({ name: 'grok', aliases: ['grokai', 'xai'], description: 'Ask the AI assistant a question', routes: ['groq120'], emoji: '🚀', title: 'AI Assistant', example: '.grok Explain dark matter' }),
  chat({
    name: 'deepseek',
    aliases: ['deepseekr1', 'think'],
    description: 'Ask the reasoning AI a question',
    routes: ['o3', 'groq120'],
    emoji: '🧠',
    title: 'Reasoning AI',
    example: '.deepseek Analyze the trolley problem',
    clean: text => text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  }),
  chat({ name: 'deepseekv3', aliases: ['dsv3'], description: 'Ask the AI assistant a question', routes: ['groq'], emoji: '💙', title: 'AI Assistant', example: '.deepseekv3 Write a poem about rain' }),
  chat({ name: 'qwen', aliases: ['qwenai', 'qwena'], description: 'Ask Qwen AI a question', routes: ['qwen'], emoji: '🟣', title: 'Qwen AI', example: '.qwen What is Alibaba?' }),
  chat({ name: 'wormgpt', aliases: ['wgpt', 'darkgpt'], description: 'Ask the AI a question', builtin: true, react: '😈', emoji: '🤖', title: 'AI', example: '.wormgpt hi' }),

  // ═══ SEARCH / WEB AI ═══════════════════════════════════════════════════════
  chat({
    name: 'searchai',
    aliases: ['compound', 'websearch', 'ainews', 'news'],
    description: 'AI-powered answers to search-style questions',
    usage: '.searchai <query>',
    routes: ['compound'],
    emoji: '🌐',
    title: 'AI Web Search',
    label: 'Search AI',
    ask: 'Please provide a search query',
    example: '.searchai latest AI news'
  }),

  // ═══ SUMMARIZE / RESEARCH ══════════════════════════════════════════════════
  chat({
    name: 'summarize',
    aliases: ['summary'],
    description: 'Summarize text using AI',
    usage: '.summarize <text>',
    routes: ['gpt'],
    emoji: '📝',
    title: 'Summary',
    label: 'Summarize',
    ask: 'Please provide text to summarize',
    example: '.summarize Paste your long text here',
    build: input => `Summarize the following text concisely:\n\n${input}`
  }),
  chat({
    name: 'scite',
    aliases: ['research', 'science'],
    description: 'AI-powered academic/research question answering',
    usage: '.scite <research question>',
    routes: ['gpt'],
    emoji: '🔬',
    title: 'Research AI',
    ask: 'Please provide a research question',
    example: '.scite Effects of caffeine on sleep',
    build: input => `Answer this academic/research question in detail: ${input}`
  }),

  // ═══ CODE AI ═══════════════════════════════════════════════════════════════
  chat({
    name: 'codegen',
    aliases: ['code', 'generatecode'],
    description: 'Generate code in any language using AI',
    usage: '.codegen <description>',
    routes: ['coder'],
    emoji: '💻',
    title: 'Code Generator',
    ask: 'Please describe the code to generate',
    example: '.codegen REST API in Node.js',
    build: input => `Write clean, working code for the following request, then explain it briefly:\n\n${input}`
  }),
  chat({
    name: 'codedescribe',
    aliases: ['whatscode', 'explaincode'],
    description: 'Explain what a piece of code does',
    usage: '.codedescribe <code>',
    routes: ['coder'],
    emoji: '🔍',
    title: 'Code Explained',
    label: 'Code Describe',
    ask: 'Please provide code to explain',
    example: ".codedescribe console.log('hello')",
    build: input => `Explain clearly what this code does:\n\n${input}`
  }),

  // ═══ CREATIVE AI ═══════════════════════════════════════════════════════════
  chat({
    name: 'lyricsgen',
    aliases: ['genlyrics', 'ailyrics'],
    description: 'Generate song lyrics. Format: .lyricsgen topic | genre | mood | structure | language',
    usage: '.lyricsgen heartbreak | blues | sad | verse_chorus_bridge | en',
    routes: ['gpt'],
    emoji: '🎵',
    title: 'Generated Lyrics',
    label: 'Lyrics Generator',
    help: `🎵 *Lyrics Generator*\n\nFormat: _.lyricsgen topic | genre | mood | structure | language_\n\nExample: _.lyricsgen heartbreak | blues | sad | verse_chorus_bridge | en_\n\n*Defaults:* genre=pop, mood=happy, structure=verse_chorus, language=en`,
    build: input => {
      const [topic = input, genre = 'pop', mood = 'happy', structure = 'verse_chorus', language = 'en'] = input.split('|').map(s => s.trim());
      return `Write original song lyrics about "${topic}". Genre: ${genre}. Mood: ${mood}. Structure: ${structure.replace(/_/g, ' ')}. Language code: ${language}.`;
    }
  }),
  chat({
    name: 'speechwriter',
    aliases: ['writespeech', 'speech'],
    description: 'Write a speech on any topic. Format: .speechwriter topic | length | type | tone',
    usage: '.speechwriter how to pass exams | short | dedication | serious',
    routes: ['gpt'],
    emoji: '🎤',
    title: 'Speech',
    label: 'Speech Writer',
    help: `🎤 *Speech Writer*\n\nFormat: _.speechwriter topic | length | type | tone_\n\nExample: _.speechwriter climate change | medium | persuasive | serious_\n\n*Lengths:* short, medium, long\n*Types:* dedication, persuasive, informative, motivational\n*Tones:* serious, casual, formal, inspirational`,
    build: input => {
      const [topic = input, length = 'short', type = 'informative', tone = 'formal'] = input.split('|').map(s => s.trim());
      return `Write a ${length} ${type} speech about "${topic}" in a ${tone} tone.`;
    }
  }),
  chat({
    name: 'dreamanalyzer',
    aliases: ['dream', 'analyzedream'],
    description: 'Interpret and analyze your dreams using AI',
    usage: '.dreamanalyzer <describe your dream>',
    routes: ['gpt'],
    emoji: '🌙',
    title: 'Dream Analysis',
    label: 'Dream Analyzer',
    ask: 'Please describe your dream',
    example: '.dreamanalyzer I dreamt about flying over the ocean',
    build: input => `Interpret and analyze this dream in a thoughtful, friendly way:\n\n${input}`
  }),

  // ═══ VISION AI ═════════════════════════════════════════════════════════════
  {
    name: 'vision',
    aliases: ['see', 'aiview', 'describe'],
    category: 'ai',
    description: 'Analyze an image using AI vision. Reply to an image or provide a URL.',
    usage: '.vision <question> (reply to image) | .vision <url> <question>',
    async execute(sock, msg, args, extra) {
      await react(sock, msg, '👁️');
      try {
        const image = await loadImage(sock, msg, args);
        if (!image) {
          return extra.reply(`👁️ *AI Vision*\n\nReply to an image and ask a question:\n_Reply to image + .vision What is in this image?_\n\nOr provide a URL:\n_.vision https://example.com/img.jpg What is this?_`);
        }
        const q = image.remainingArgs.join(' ').trim() || "What's in this image?";
        const text = await firstWorking('vision', [
          ['Gemini', async () => (await askMedia(q, { data: image.buffer.toString('base64'), mimeType: image.mimeType }, { system: SYSTEM, maxTokens: 1500 })).text],
          ['free vision AI', () => visionFree(image.buffer, image.mimeType, q)]
        ]);
        await send(sock, msg, `👁️ *AI Vision*\n\n${text}`);
        await react(sock, msg, '✅');
      } catch (err) {
        console.error('[vision]', err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ Vision AI error: ${err.message}`);
      }
    }
  },

  // ═══ SPEECH / AUDIO AI ═════════════════════════════════════════════════════
  {
    name: 'aitts',
    aliases: ['texttospeech', 'aispeech'],
    category: 'ai',
    description: 'Convert text to speech using AI voices',
    usage: '.aitts <text> | .aitts <voice> <text> | .aitts <lang> <text>',
    async execute(sock, msg, args, extra) {
      let lang = 'en';
      let voice = 'autumn';
      let words = args;
      if (args.length > 1 && VOICES.includes(args[0].toLowerCase())) {
        voice = args[0].toLowerCase();
        words = args.slice(1);
      } else if (args.length > 1 && LANG_CODES.has(args[0].toLowerCase())) {
        lang = args[0].toLowerCase();
        words = args.slice(1);
      }
      const text = words.join(' ').trim();
      if (!text) {
        return extra.reply(`❌ Please provide text\n\nExample: .aitts Hello, how are you today?\nChoose a voice: .aitts diana Hello there\n*Voices:* ${VOICES.join(', ')}\nOther language: .aitts sw Habari yako`);
      }
      await react(sock, msg, '🔊');
      try {
        let sent = false;
        if (lang === 'en' && text.length <= 200) {
          try {
            const out = await daveBinary('/ai/tts', { text, voice }, 60000);
            const audio = out.url ? { url: out.url } : out.buffer;
            const mimetype = out.buffer ? sniffAudioMime(out.buffer) : 'audio/mpeg';
            await sock.sendMessage(extra.from, { audio, mimetype, ptt: false }, { quoted: msg });
            sent = true;
          } catch (e) {
            console.error('[aitts] Dave TTS failed, using Google voice:', e.message);
          }
        }
        if (!sent) {
          const audio = await googleTts(text, lang);
          await sock.sendMessage(extra.from, { audio, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
        }
        await react(sock, msg, '✅');
      } catch (err) {
        console.error('[aitts]', err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ TTS error: ${err.message}`);
      }
    }
  },
  {
    name: 'whisper',
    aliases: ['speech2text', 'aistranscribe', 'transcribe'],
    category: 'ai',
    description: 'Transcribe audio using AI. Reply to a voice note/audio or provide a URL.',
    usage: '.whisper (reply to audio) | .whisper <audio url>',
    async execute(sock, msg, args, extra) {
      await react(sock, msg, '🎙️');
      try {
        const audio = await loadAudio(sock, msg, args);
        if (!audio) {
          return extra.reply(`🎙️ *AI Transcribe*\n\nReply to a voice note or audio file:\n_Reply to audio + .whisper_\n\nOr provide a URL:\n_.whisper https://example.com/audio.mp3_`);
        }
        const text = await firstWorking('whisper', [
          ['Dave API', async () => {
            const form = new FormData();
            form.append('audio', audio.buffer, { filename: `audio.${audioExt(audio.mimeType)}`, contentType: audio.mimeType });
            const { data } = await axios.post(dave.buildUrl('/ai/whisper', { model: 'whisper-large-v3-turbo' }), form, {
              headers: form.getHeaders(),
              timeout: 90000,
              maxBodyLength: Infinity
            });
            if (data?.status === false || data?.success === false) throw new Error(data.error || 'Transcription failed');
            return dave.toText(dave.unwrap(data));
          }],
          ['Groq', () => groqTranscribe(audio.buffer, audio.mimeType)],
          ['Gemini', async () => (await askMedia('Transcribe this audio word for word. Reply with only the transcription, in the language spoken.', { data: audio.buffer.toString('base64'), mimeType: audio.mimeType }, { maxTokens: 4000, temperature: 0.1 })).text]
        ]);
        await send(sock, msg, `🎙️ *Transcription*\n\n${text}`);
        await react(sock, msg, '✅');
      } catch (err) {
        console.error('[whisper]', err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ Transcribe error: ${err.message}`);
      }
    }
  },

  // ═══ IMAGE GENERATION ══════════════════════════════════════════════════════
  imageCommand({
    name: 'magicstudio',
    aliases: ['magic', 'magicai'],
    description: 'Generate an AI image from a prompt',
    usage: '.magicstudio <prompt>',
    emoji: '✨',
    title: 'AI Image Studio',
    askText: 'Please provide a prompt',
    example: '.magicstudio a futuristic city at sunset'
  }),
  imageCommand({
    name: 'generate',
    aliases: ['genimage', 'aiimage', 'dalle', 'flux', 'fluxai'],
    description: 'Generate an AI image from a prompt',
    usage: '.generate <prompt>',
    emoji: '🎨',
    title: 'AI Image',
    askText: 'Please provide a prompt',
    example: '.generate sunset over mountains'
  }),

  // ═══ IMAGE PROCESSING ══════════════════════════════════════════════════════
  {
    name: 'removebg',
    aliases: ['rembg', 'removebackground', 'bgremove'],
    category: 'ai',
    description: 'Remove the background from an image. Reply to image or provide URL.',
    usage: '.removebg (reply to image) | .removebg <url>',
    async execute(sock, msg, args, extra) {
      await react(sock, msg, '✂️');
      try {
        const image = await loadImage(sock, msg, args);
        if (!image) return extra.reply('❌ Reply to an image or provide an image URL\n\nExample: .removebg https://example.com/image.jpg');
        const instruction = 'Remove the background from this image. Keep the main subject exactly as it is, with clean edges, and place it on a plain pure white background.';
        const img = await firstWorking('removebg', [
          ['Gemini', async () => ({ buffer: await editImageGemini(image.buffer, image.mimeType, instruction) })],
          ['free image AI', async () => ({ buffer: await editImagePollinations(await image.getUrl(), instruction) })]
        ]);
        await sendImage(sock, extra, msg, img, '✂️ *Background Removed*\n_(plain white background)_');
        await react(sock, msg, '✅');
      } catch (err) {
        console.error('[removebg]', err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ Remove BG error: ${err.message}`);
      }
    }
  },
  {
    name: 'imagehd',
    aliases: ['enhanceimage', 'hd', 'aiupscale'],
    category: 'ai',
    description: 'Enhance an image to HD quality. Reply to image or provide URL.',
    usage: '.imagehd (reply to image) | .imagehd <url>',
    async execute(sock, msg, args, extra) {
      await react(sock, msg, '🔆');
      try {
        const image = await loadImage(sock, msg, args);
        if (!image) return extra.reply('❌ Reply to an image or provide an image URL\n\nExample: .imagehd https://example.com/image.jpg');
        const buffer = await localEnhance(image.buffer);
        await sendImage(sock, extra, msg, { buffer }, '🔆 *Image Enhanced*\n_Upscaled 2x and sharpened_');
        await react(sock, msg, '✅');
      } catch (err) {
        console.error('[imagehd]', err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ Image HD error: ${err.message}`);
      }
    }
  },
  {
    name: 'imageedit',
    aliases: ['editimage', 'aiedit', 'editimg'],
    category: 'ai',
    description: 'Edit an image with an AI instruction. Reply to image or provide URL.',
    usage: '.imageedit <instruction> (reply to image) | .imageedit <url> <instruction>',
    async execute(sock, msg, args, extra) {
      await react(sock, msg, '🖌️');
      try {
        const image = await loadImage(sock, msg, args);
        const instruction = image ? image.remainingArgs.join(' ').trim() : '';
        if (!image || !instruction) {
          return extra.reply(`🖌️ *AI Image Editor*\n\nReply to an image and add an instruction:\n_Reply to image + .imageedit make it black and white_\n\nOr with a URL:\n_.imageedit https://example.com/img.jpg make him smile_`);
        }
        const img = await firstWorking('imageedit', [
          ['Gemini', async () => ({ buffer: await editImageGemini(image.buffer, image.mimeType, instruction) })],
          ['free image AI', async () => ({ buffer: await editImagePollinations(await image.getUrl(), instruction) })]
        ]);
        await sendImage(sock, extra, msg, img, `🖌️ *AI Edited Image*\n\n_Instruction:_ ${instruction}`);
        await react(sock, msg, '✅');
      } catch (err) {
        console.error('[imageedit]', err.message);
        await react(sock, msg, '❌');
        extra.reply(`❌ Image Edit error: ${err.message}`);
      }
    }
  }
];
