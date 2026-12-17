'use strict';

const starts = new Map();          // phone -> epoch ms of first "open"
const tracked = new WeakSet();
const attachedAt = new WeakMap();

const LOGGED_OUT = 401;

const digits = v => String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '');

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
        if (lastDisconnect?.error?.output?.statusCode === LOGGED_OUT) {
          const phone = phoneOf(sock);
          if (phone) starts.delete(phone);
        }
      }
    } catch (_) {}
  });
}

function getStartTime(target) {
  const phone = phoneOf(target);
  if (phone && starts.has(phone)) return starts.get(phone);
  if (target && typeof target === 'object' && attachedAt.has(target)) return attachedAt.get(target);
  return Date.now();
}

function getUptimeMs(target) {
  return Math.max(0, Date.now() - getStartTime(target));
}

module.exports = { track, getStartTime, getUptimeMs };
