import { useEffect, useState } from 'react'
import { Download, KeyRound, ShieldCheck } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import { request, type Actions } from './model'

type Account = { enabled: boolean; codes: number; issued?: string[]; key?: string; uri?: string }
const secure = (action: string, data: object = {}) =>
  request<Account>('security', { action, ...data }, 'POST')
const titles = {
  begin: 'Set up authenticator',
  enable: 'Verify authenticator',
  disable: 'Turn off two-step verification',
  codes: 'Generate recovery codes',
  save: 'Save your recovery codes',
}
type Mode = keyof typeof titles

export function Security({ school }: Actions) {
  const [info, set] = useState<Account>()
  const [mode, choose] = useState<Mode>()
  const [error, warn] = useState('')
  useEffect(() => {
    secure('status')
      .then(set)
      .catch((e) => warn(e.message))
  }, [])
  function close() {
    if (school.enrollFactor && info?.enabled) window.location.reload()
    choose(undefined)
    if (info) set({ enabled: info.enabled, codes: info.codes })
  }
  if (!info) return <section className="panel device-card">{error || 'Checking account security…'}</section>
  return (
    <div className="device-stack">
      <div className="page-head">
        <div>
          <h1>Sign-in security</h1>
          <p className="date">Manage your authenticator and recovery codes.</p>
        </div>
      </div>
      {school.demo && (
        <p className="device-note">
          This sample school uses shared accounts. Set up verification on a separate account so other visitors
          can still sign in. Never use real credentials here.
        </p>
      )}
      <section className="panel device-card">
        <div className="device-row">
          <ShieldCheck />
          <h2>Two-step verification</h2>
          <span className="device-tag">{info.enabled ? 'On' : 'Off'}</span>
        </div>
        <p>
          Use a rotating six-digit code from an authenticator app after you enter your password. Changes sign
          out your other sessions.
        </p>
        <button className="secondary" onClick={() => choose(info.enabled ? 'disable' : 'begin')}>
          {info.enabled ? 'Turn off verification' : 'Set up authenticator'}
        </button>
      </section>
      <section className="panel device-card">
        <div className="device-row">
          <KeyRound />
          <h2>Recovery codes</h2>
          <span className="device-tag">{info.codes} unused</span>
        </div>
        <p>
          Save one-time codes to reset a forgotten password or sign in if you lose your phone. Generating a
          new set invalidates the old one.
        </p>
        <button className="secondary" onClick={() => choose('codes')}>
          {info.codes ? 'Replace recovery codes' : 'Generate recovery codes'}
        </button>
      </section>
      {mode && (
        <Modal title={titles[mode]} close={close}>
          {mode === 'save' ? (
            <>
              <div className="form-body">
                <p>Each code works once. Store these privately. They will not appear here again.</p>
                <div className="device-codes">
                  {info.issued?.map((code) => (
                    <code key={code}>{code}</code>
                  ))}
                </div>
                {info.enabled && <p>Wait for a fresh authenticator code before your next sign-in.</p>}
              </div>
              <div className="modal-actions">
                <a
                  className="secondary"
                  download="Classwell-recovery.txt"
                  href={'data:text/plain;charset=utf-8,' + encodeURIComponent(info.issued!.join('\n'))}
                >
                  <Download /> Download codes
                </a>
                <button className="primary" onClick={close}>
                  Done
                </button>
              </div>
            </>
          ) : (
            <SubmitForm
              key={mode}
              close={close}
              submit={
                mode === 'begin' ? 'Continue' : mode === 'enable' ? 'Enable verification' : titles[mode]
              }
              danger={mode === 'disable'}
              onSave={async (f) => {
                const result = await secure(mode, Object.fromEntries(f))
                set(result)
                choose(result.issued ? 'save' : result.key ? 'enable' : undefined)
              }}
            >
              {mode === 'enable' ? (
                <>
                  <p>
                    Scan this QR code with your authenticator app or enter the key manually within 10 minutes.
                    This replaces any previous recovery codes.
                  </p>
                  <div className="device-pair">
                    <QRCodeSVG size={174} value={info.uri!} marginSize={3} />
                    <code>{info.key}</code>
                  </div>
                </>
              ) : (
                <>
                  {mode === 'disable' && <p>This also removes all saved recovery codes.</p>}
                  {mode === 'codes' && info.codes > 0 && (
                    <p>Any previously issued codes will stop working immediately.</p>
                  )}
                  <label>
                    Current password
                    <input required name="password" type="password" autoComplete="current-password" />
                  </label>
                </>
              )}
              {(mode === 'enable' || info.enabled) && (
                <label>
                  Verification code
                  <input
                    required
                    name="code"
                    autoComplete="one-time-code"
                    maxLength={50}
                    placeholder={mode === 'enable' ? 'Six-digit code' : 'Authenticator or recovery code'}
                  />
                </label>
              )}
            </SubmitForm>
          )}
        </Modal>
      )}
    </div>
  )
}
