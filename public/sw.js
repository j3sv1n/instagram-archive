self.addEventListener("install", (event) =>
  event.waitUntil(
    caches.open("shell-1").then((c) => c.addAll(["/192.png", "/offline.html"])),
  ),
);
self.addEventListener("fetch", (event) => {
  if (
    event.request.mode === "navigate" &&
    !new URL(event.request.url).pathname.startsWith("/api/")
  )
    event.respondWith(
      fetch(event.request).catch(() => caches.match("/offline.html")),
    );
});
