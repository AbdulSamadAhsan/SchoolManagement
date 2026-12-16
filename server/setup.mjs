import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { accountFields } from './validation.mjs'

// Local installations create a private, one-time credential sheet. Only the
// salted hashes are used for database initialization, never the sheet itself.
export function localBootstrap() {
  const file = '.data/bootstrap.json'
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  mkdirSync('.data', { recursive: true, mode: 0o700 })
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const logins = [
    'Classwell | Greenfield Academy',
    '',
    'Role         Email address                    Password',
    '',
  ]
  const hashes = {}
  const used = new Set()
  for (const role of ['admin', 'teacher', 'student', 'parent', 'transporter']) {
    const email = role + '@classwell.example'
    let password
    do {
      password = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
    } while (used.has(password) || !/[A-Z]/.test(password) || !/[a-z]/.test(password))
    used.add(password)
    hashes[role] = accountFields({ name: role, email, password }).password
    logins.push(role.padEnd(13) + email.padEnd(33) + password)
  }
  logins.push(
    '',
    'Passwords are case-sensitive. Share only the relevant account with each person.',
    'Change your password in Account settings after signing in. This file only lists initial passwords.',
    '',
  )
  writeFileSync('.data/Classwell-logins.txt', logins.join('\n'), { flag: 'wx', mode: 0o600 })
  writeFileSync(file, JSON.stringify(hashes), { flag: 'wx', mode: 0o600 })
  console.log('Initial sign-in details saved to .data/Classwell-logins.txt. Keep this file private.')
  return hashes
}
