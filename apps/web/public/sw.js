// Shows the family's rings when the app is closed (see lib/ring.ts). It keeps no
// copy of the app, so a new version is never held back by an old one.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  const m = e.data?.json() ?? {};
  e.waitUntil(
    self.registration.showNotification(m.title ?? "Carepot", {
      body: m.body,
      icon: "/icons/app-192.png",
      badge: "/icons/badge.png",
      // The answer takes the place of the question, without a second ring.
      tag: m.about,
      silent: m.quiet === true,
      renotify: m.quiet !== true && !!m.about,
      requireInteraction: m.urgent === true,
      vibrate: m.quiet ? undefined : m.urgent ? [400, 150, 400, 150, 800] : [200, 100, 200],
      data: { path: m.path ?? "/" },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.path ?? "/", self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
      const open = tabs.find((t) => t.url === url);
      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});
