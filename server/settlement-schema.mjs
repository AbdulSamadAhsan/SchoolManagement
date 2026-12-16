// Payment credentials stay with Stripe. Store only opaque provider identifiers,
// the amount and terms explicitly agreed by the parent, and settlement history.
export const settlementSchema = `
  CREATE TABLE IF NOT EXISTS checkout_allocations (
    requestId TEXT PRIMARY KEY REFERENCES online_requests(id),
    checkoutRequest TEXT NOT NULL REFERENCES online_requests(id)
  );
  CREATE INDEX IF NOT EXISTS checkout_lines ON checkout_allocations(checkoutRequest);
  CREATE TABLE IF NOT EXISTS stripe_cursor(id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS stripe_payouts(
    id TEXT PRIMARY KEY,status TEXT NOT NULL,amountMinor INTEGER NOT NULL,currency TEXT NOT NULL,arrival TEXT NOT NULL,
    linkedMinor INTEGER NOT NULL,complete INTEGER NOT NULL,updated TEXT NOT NULL,bankReference TEXT COLLATE NOCASE UNIQUE,
    bankDate TEXT, matchedBy TEXT, matchedAt TEXT
  );
  CREATE TABLE IF NOT EXISTS stripe_balance(
    id TEXT PRIMARY KEY,paymentIntent TEXT NOT NULL,kind TEXT NOT NULL,created TEXT NOT NULL,currency TEXT NOT NULL,
    grossMinor INTEGER NOT NULL,feeMinor INTEGER NOT NULL,netMinor INTEGER NOT NULL,payoutId TEXT REFERENCES stripe_payouts(id),
    CHECK(grossMinor-feeMinor=netMinor)
  );
  CREATE INDEX IF NOT EXISTS stripe_payout_lines ON stripe_balance(payoutId);
  CREATE TABLE IF NOT EXISTS stripe_disputes (
    id TEXT PRIMARY KEY, paymentIntent TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL,
    amountMinor INTEGER NOT NULL, currency TEXT NOT NULL, due TEXT, updated TEXT NOT NULL,
    posted TEXT, reviewedBy TEXT, note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS disputed_intents ON stripe_disputes(paymentIntent);
  CREATE TABLE IF NOT EXISTS installment_settings (
    id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN(0,1))
  );
  CREATE TABLE IF NOT EXISTS installment_plans (
    id TEXT PRIMARY KEY, feeId TEXT NOT NULL REFERENCES fees(id), payerId TEXT NOT NULL,
    currency TEXT NOT NULL, totalMinor INTEGER NOT NULL CHECK(totalMinor>0),
    cycles INTEGER NOT NULL CHECK(cycles BETWEEN 2 AND 12), completed INTEGER NOT NULL DEFAULT 0,
    starts TEXT NOT NULL, due TEXT NOT NULL, created TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN('Setup','Active','Paused','Cancelled','Completed')),
    simulated INTEGER NOT NULL CHECK(simulated IN (0,1)), note TEXT NOT NULL DEFAULT '',
    customer TEXT, method TEXT, checkoutId TEXT UNIQUE, setupUrl TEXT, intent TEXT UNIQUE
  );
  CREATE UNIQUE INDEX IF NOT EXISTS installment_lock ON installment_plans(feeId)
    WHERE status IN('Setup','Active','Paused');
  -- Only newly authorized plans may retry. Never extend older mandates.
  CREATE TABLE IF NOT EXISTS installment_retries (
    planId TEXT PRIMARY KEY REFERENCES installment_plans(id), failures INTEGER NOT NULL DEFAULT 0,
    failedCharge TEXT, nextAttempt TEXT
  );
  CREATE TABLE IF NOT EXISTS installments (
    requestId TEXT PRIMARY KEY REFERENCES online_requests(id),
    planId TEXT NOT NULL REFERENCES installment_plans(id), cycle INTEGER NOT NULL,
    UNIQUE(planId,cycle)
  );
  CREATE TABLE IF NOT EXISTS online_refunds (
    requestId TEXT PRIMARY KEY REFERENCES online_requests(id),
    status TEXT NOT NULL CHECK(status IN ('Pending','Refunded','Failed')),
    remoteId TEXT UNIQUE, reason TEXT NOT NULL, created TEXT NOT NULL,
    actorId TEXT NOT NULL, updated TEXT NOT NULL
  );
  -- online_refunds retains the pending or final decision for one checkout.
  -- Each partial refund has its own provider key and creates a fresh receipt
  -- for the remaining payment. Prior issued receipts remain unchanged.
  CREATE TABLE IF NOT EXISTS partial_refunds (
    paymentId TEXT PRIMARY KEY REFERENCES payments(id),
    requestId TEXT NOT NULL REFERENCES online_requests(id),
    refundKey TEXT NOT NULL UNIQUE,
    amountMinor INTEGER NOT NULL CHECK(amountMinor>0),
    actorId TEXT NOT NULL, reason TEXT NOT NULL, created TEXT NOT NULL,
    replacementId TEXT UNIQUE REFERENCES payments(id), remoteId TEXT UNIQUE, completed TEXT
  );
  CREATE INDEX IF NOT EXISTS partials_by_request ON partial_refunds(requestId);
  CREATE TABLE IF NOT EXISTS reconciliation_log (
    id INTEGER PRIMARY KEY, created TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settlement_events (
    id TEXT PRIMARY KEY, created TEXT NOT NULL
  );
`

export const reservation = `SELECT feeId FROM installment_plans WHERE status IN ('Setup','Active','Paused')
    UNION ALL SELECT feeId FROM online_requests o JOIN online_refunds r ON r.requestId=o.id WHERE r.status='Pending'`
