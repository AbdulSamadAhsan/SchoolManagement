// Push text is deliberately generic. Sensitive details are read after sign-in.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data.json()
  } catch {}
  event.waitUntil(
    self.registration.showNotification(
      typeof data?.subject === 'string' ? data.subject.slice(0, 88) : 'Classwell update',
      {
        body: 'Sign in to view this update in Notification center.',
        icon: '/classwell.svg',
        data:
          typeof data?.school === 'string' && /^[a-z][a-z0-9-]{2,31}$/.test(data.school) ? data.school : '',
        tag: typeof data?.tag === 'string' ? 'classwell-' + data.tag : undefined,
      },
    ),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // A fresh page checks the current session and avoids replacing unsaved work.
  event.waitUntil(
    self.clients.openWindow(
      (event.notification.data ? '/?school=' + encodeURIComponent(event.notification.data) : '/') +
        '#dispatch',
    ),
  )
})
