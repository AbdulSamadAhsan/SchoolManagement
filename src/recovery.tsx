import { useState } from 'react'
import { createPortal } from 'react-dom'
import { SubmitForm } from './forms'
import { Modal } from './ui'
import { request } from './model'

export function RecoveryDialog({ email, demo, close }: { email: string; demo: boolean; close: () => void }) {
  const [address, update] = useState(email)
  const [done, reset] = useState<{ enabled: boolean }>()
  const [msg, say] = useState('')
  const [busy, sending] = useState(false)
  async function send() {
    sending(true)
    try {
      await request('recovery', { action: 'send', email: address }, 'POST')
      say('If this email is registered, check your inbox for a code. It expires in 15 minutes.')
    } catch (e) {
      say((e as Error).message)
    } finally {
      sending(false)
    }
  }
  return createPortal(
    <Modal title="Reset password" close={close}>
      {done ? (
        <div className="form-body">
          <p role="status">
            Password changed. Sign in again with your new password.{' '}
            {done.enabled && 'Two-step verification is still on.'}
          </p>
          <button className="primary" onClick={close}>
            Back to sign in
          </button>
        </div>
      ) : (
        <SubmitForm
          submit="Reset password"
          close={close}
          onSave={async (f) => {
            const data = Object.fromEntries(f)
            if (data.password !== data.confirm) throw new Error('Passwords do not match.')
            reset(
              await request<{ enabled: boolean }>(
                'recovery',
                { action: 'reset', email: address, code: data.code, password: data.password },
                'POST',
              ),
            )
          }}
        >
          <p>
            Enter a saved one-time recovery code from Sign-in security.{' '}
            {demo
              ? 'Email recovery is off for this sample school. Contact your school if you have no codes.'
              : 'If your school has enabled email recovery, you can request a code below.'}
          </p>
          <label>
            Email address
            <input
              type="email"
              required
              value={address}
              onChange={(e) => {
                update(e.target.value)
                say('')
              }}
              autoComplete="username"
              maxLength={254}
            />
          </label>
          {!demo && (
            <button type="button" className="secondary" onClick={send} disabled={!address || busy}>
              Email a code
            </button>
          )}
          {msg && <p role="status">{msg}</p>}
          <label>
            Recovery code
            <input required name="code" autoComplete="one-time-code" maxLength={50} />
          </label>
          <label>
            New password
            <input
              required
              name="password"
              type="password"
              maxLength={128}
              autoComplete="new-password"
              placeholder="Follow school policy"
            />
          </label>
          <label>
            Confirm password
            <input required name="confirm" type="password" maxLength={128} autoComplete="new-password" />
          </label>
        </SubmitForm>
      )}
    </Modal>,
    document.body,
  )
}
