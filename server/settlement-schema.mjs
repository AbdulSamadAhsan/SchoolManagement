// Payment credentials stay with Stripe. Store only opaque provider identifiers,
// the amount and terms explicitly agreed by the parent, and settlement history.
export const settlementSchema = `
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
  CREATE TABLE IF NOT EXISTS reconciliation_log (
    id INTEGER PRIMARY KEY, created TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settlement_events (
    id TEXT PRIMARY KEY, created TEXT NOT NULL
  );
`

export const reservation = `SELECT feeId FROM installment_plans WHERE status IN ('Setup','Active','Paused')
    UNION ALL SELECT feeId FROM online_requests o JOIN online_refunds r ON r.requestId=o.id WHERE r.status='Pending'`
