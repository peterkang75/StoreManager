// Crew — notifications only. No caching: pages always come from the network, exactly as without this file.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// A push always shows something (Safari and Chrome both require it); sound and vibration are the phone's own defaults.
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Crew", { body: d.body || "", icon: "/icon-192.png", badge: "/icon-192.png", data: { link: d.link || "/m/portal" } }));
});

// Tap: the place the notice points to — in the open Crew window if there is one, else a new one. Only ever a page of this app.
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const link = e.notification.data && e.notification.data.link;
  const url = new URL(typeof link === "string" && link.startsWith("/") && !link.startsWith("//") ? link : "/m/portal", self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    const w = ws[0];
    return w ? w.navigate(url).then(c => (c || w).focus()).catch(() => self.clients.openWindow(url)) : self.clients.openWindow(url);
  }));
});
