let unreadCount = 0;
let listeners = [];

export function getUnreadCount() {
  return unreadCount;
}

export function setUnreadCount(n) {
  unreadCount = Math.max(0, n);
  listeners.forEach(fn => { try { fn(unreadCount); } catch {} });
}

export function incrementUnread() {
  unreadCount++;
  listeners.forEach(fn => { try { fn(unreadCount); } catch {} });
}

export function resetUnread() {
  unreadCount = 0;
  listeners.forEach(fn => { try { fn(unreadCount); } catch {} });
}

export function onUnreadChange(fn) {
  listeners.push(fn);
  return () => { listeners = listeners.filter(f => f !== fn); };
}

export function cleanup() {
  listeners = [];
}
