import { randomUUID } from 'node:crypto'
import { services, schoolPath, siteId } from './school-scope.mjs'
import { RequestError } from './validation.mjs'

export const stripeVersion = '2025-06-30.basil'

export function stripeConfig(db) {
  const code = siteId(db)
  // Only a server-configured origin may receive checkout returns.
  const key = services(db).STRIPE_SECRET_KEY || ''
  const demo = db.prepare('SELECT mode FROM school').get()?.mode === 'demo'
  if (!key.startsWith(demo ? 'sk_test_' : 'sk_live_')) return null
  try {
    const url = new URL(
      process.env.SCHOOL_URL || 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || ''),
    )
    if (url.protocol === 'https:' && !url.username && !url.password)
      return {
        key,
        origin: url.origin,
        demo,
        landing: url.origin + schoolPath(code),
        query: code ? '&' : '?',
      }
  } catch {
    // A missing or invalid school URL leaves transfers available.
  }
  return null
}

async function stripe(config, path, body) {
  const headers = {
    'Stripe-Version': stripeVersion,
    Authorization: 'Bearer ' + config.key,
  }
  if (body) headers['Idempotency-Key'] = randomUUID()
  try {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions' + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    })
    if (response.ok) return await response.json()
    if (response.status === 400) {
      const code = (await response.json())?.error?.code
      if (code === 'amount_too_small')
        throw new RequestError(
          'This amount is below the card minimum. Choose a larger amount or another payment method.',
        )
      if (code === 'amount_too_large')
        throw new RequestError('This amount exceeds the card limit. Choose a smaller amount.')
    }
  } catch (error) {
    if (error instanceof RequestError) throw error
    // Provider responses and configuration details do not belong in user errors.
  }
  throw new RequestError(
    'Stripe could not complete the request. Check the payment status before retrying.',
    502,
  )
}

function checkIntent(data, config, intent) {
  if (
    data?.mode !== 'payment' ||
    data.livemode !== !config.demo ||
    data.client_reference_id !== intent.returnToken ||
    data.amount_total !== intent.amountMinor ||
    data.currency !== intent.currency.toLowerCase() ||
    !/^cs_(?:test|live)_[a-zA-Z0-9]+$/.test(data.id) ||
    !data.id.startsWith(config.demo ? 'cs_test_' : 'cs_live_') ||
    (intent.checkoutId && data.id !== intent.checkoutId)
  )
    throw new RequestError('Stripe details did not match the expected payment.', 409)
}

export async function checkout(db, intent, purpose = false) {
  const config = stripeConfig(db)
  if (!config) throw new RequestError('Stripe Checkout is unavailable.', 409)
  if (intent.amountMinor > 99999999) throw new RequestError('Choose a card amount up to 999,999.99.')
  const admission = purpose === 'admission'
  const wallet = purpose === true
  const lines = intent.allocations || [intent]
  const items = {}
  for (const [index, line] of lines.entries()) {
    const prefix = 'line_items[' + index + ']'
    items[prefix + '[quantity]'] = '1'
    items[prefix + '[price_data][currency]'] = intent.currency.toLowerCase()
    items[prefix + '[price_data][unit_amount]'] = String(line.amountMinor)
    items[prefix + '[price_data][product_data][name]'] = admission
      ? 'Application fee'
      : wallet
        ? 'Student wallet credit'
        : 'School fee ' + line.feeId
  }
  const data = await stripe(
    config,
    '',
    new URLSearchParams({
      mode: 'payment',
      client_reference_id: intent.returnToken,
      'payment_method_types[0]': 'card',
      ...items,
      success_url: admission
        ? config.landing + '#apply'
        : config.landing +
          config.query +
          (wallet ? 'walletPayment=' : 'payment=') +
          intent.returnToken +
          '#online',
      cancel_url: config.landing + (admission ? '#apply' : '#online'),
    }),
  )
  checkIntent(data, config, intent)
  if (
    data.status !== 'open' ||
    typeof data.url !== 'string' ||
    !data.url.startsWith('https://checkout.stripe.com/')
  ) {
    throw new RequestError('Invalid Stripe checkout link.', 502)
  }
  return { checkoutId: data.id, checkoutUrl: data.url }
}

export async function checkoutResult(db, row, action) {
  if (!['verify', 'expire'].includes(action)) throw new RequestError('Verify this payment with Stripe.')
  const config = stripeConfig(db)
  if (!config) throw new RequestError('Stripe Checkout is unavailable.', 409)
  const path = '/' + encodeURIComponent(row.checkoutId)
  let data = await stripe(config, path)
  checkIntent(data, config, row)
  if (data.status === 'open' && action === 'expire') {
    data = await stripe(config, path + '/expire', new URLSearchParams())
    checkIntent(data, config, row)
  }
  if (data.status === 'expired' && data.payment_status === 'unpaid')
    return { status: 'Expired', reference: '' }
  else if (
    data.status === 'complete' &&
    data.payment_status === 'paid' &&
    /^pi_[a-zA-Z0-9]+$/.test(data.payment_intent)
  ) {
    return { status: 'Approved', reference: data.payment_intent }
  } else throw new RequestError('Payment is unconfirmed. Complete checkout or check again later.', 409)
}
