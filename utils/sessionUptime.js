'use strict';

/**
 * Per-user (per-session) uptime.
 *
 * One Node process hosts every user's bot, so process.uptime() is the same
 * for everybody. This module remembers when EACH user's WhatsApp session
 * first connected and reports uptime from that moment instead.
 *
 * - Start time is stored per phone number, so it survives the short
 *   reconnects that replace a user's socket object.
 * - It is cleared when that user logs out (their own session ends).
 * - A redeploy/restart of the host resets everyone, which is expected.
 */

const starts = new Map();          // phone -> epoch ms of first "open"
const tracked = new WeakSet();     // sockets we already hooked
const attachedAt = new WeakMap();  // sock -> epoch ms (fallback only)

const LOGGED_OUT = 401;

const digits = value => String(value || '').split('@')[0].split(':')[0].replace(/\D/g, '');

function phoneOf(target) {
  if (!target) return '';
  if (typeof target === 'string') return digits(target);
  return digits(target.user?.id);
}

function track(sock) {
  if (!sock?.ev || tracked.has(sock)) return;
  tracked.add(sock);
  attachedAt.set(sock, Date.now());

  sock.ev.on('connection.update', update => {
    try {
      const { connection, lastDisconnect } = update || {};
      if (connection === 'open') {
        const phone = phoneOf(sock);
        if (phone && !starts.has(phone)) starts.set(phone, Date.now());
      } else if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        if (code === LOGGED_OUT) {
          const phone = phoneOf(sock);
          if (phone) starts.delete(phone);
        }
      }
    } catch (_) {}
  });
}

/** target = sock or phone number string */
function getStartTime(target) {
  const phone = phoneOf(target);
  if (phone && starts.has(phone)) return starts.get(phone);
  if (target && typeof target === 'object' && attachedAt.has(target)) return attachedAt.get(target);
  return Date.now();
}

function getUptimeMs(target) {
  return Math.max(0, Date.now() - getStartTime(target));
}

/** Short style: 1d 2h 3m 4s */
function formatShort(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  parts.push(`${sec}s`);
  return parts.join(' ');
}

/** Long style: 1 day, 2 hours, 3 minutes, 4 seconds */
function formatLong(ms) {
  const seconds = Math.floor(ms / 1000);
  if (seconds <= 0) return '0 seconds';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const parts = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
  if (minutes > 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs} ${secs === 1 ? 'second' : 'seconds'}`);
  return parts.join(', ');
}

module.exports = { track, getStartTime, getUptimeMs, formatShort, formatLong };
