import { useEffect, useState } from 'react'
import { Smartphone, Globe, Download } from 'lucide-react'
import { accessible, type Actions } from './model'
type InstallPrompt = Event & { prompt: () => Promise<void> }
let offer: InstallPrompt | undefined
export function registerApp() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offer = e as InstallPrompt
    window.dispatchEvent(new Event('cwinstall'))
  })
  window.addEventListener('appinstalled', () => {
    offer = undefined
    window.dispatchEvent(new Event('cwinstall'))
  })
  if ('serviceWorker' in navigator && import.meta.env.PROD && window.isSecureContext)
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
}
export function Mobile({ school, navigate }: Actions) {
  const [prompt, update] = useState(offer)
  const [installed, set] = useState(window.matchMedia('(display-mode: standalone)').matches)
  useEffect(() => {
    function sync() {
      update(offer)
    }
    function finish() {
      set(true)
    }
    window.addEventListener('cwinstall', sync)
    window.addEventListener('appinstalled', finish)
    return () => {
      window.removeEventListener('cwinstall', sync)
      window.removeEventListener('appinstalled', finish)
    }
  }, [])
  return (
    <div className="device-stack">
      <div className="page-head">
        <div>
          <h1>Mobile app</h1>
          <p className="date">Install Classwell on your phone or computer.</p>
        </div>
      </div>
      <section className="panel device-card">
        <div className="device-row">
          <Smartphone />
          <h2>Classwell on your device</h2>
          {installed && <span className="device-tag">Installed</span>}
        </div>
        <p>
          Open your school portal from the home screen. Use the same email and password. Sign out on shared
          devices.
        </p>
        {prompt && !installed && (
          <button
            className="primary"
            onClick={async () => {
              await prompt.prompt()
              offer = undefined
              update(undefined)
            }}
          >
            <Download /> Install Classwell
          </button>
        )}
        {!installed && (
          <>
            <div className="device-entry">
              <h3>iPhone and iPad</h3>
              <p>Open this site in Safari. Tap Share, choose Add to Home Screen, then tap Add.</p>
            </div>
            <div className="device-entry">
              <h3>Android and desktop</h3>
              <p>
                In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen. On
                desktop you can also use the install icon in the address bar.
              </p>
            </div>
          </>
        )}
      </section>
      <section className="panel device-card">
        <div className="device-row">
          <Globe />
          <h2>Access and alerts</h2>
        </div>
        <p>
          Sign-in and school records need an internet connection.{' '}
          {school.user.role === 'student' &&
            'Save study materials in your offline library to read them without a connection.'}
          {accessible(school.user, 'dispatch') &&
            'Manage alerts in Notification center. Push alerts require a supported device and an enabled school provider.'}
        </p>
        <div className="device-row">
          {school.user.role === 'student' && (
            <button className="secondary" onClick={() => navigate('offline')}>
              Offline library
            </button>
          )}
          {accessible(school.user, 'dispatch') && (
            <button className="secondary" onClick={() => navigate('dispatch')}>
              Notification center
            </button>
          )}
        </div>
      </section>
    </div>
  )
}
