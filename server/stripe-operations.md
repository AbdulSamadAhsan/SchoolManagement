# Stripe payment operations

Use the school's own Stripe credentials. The server accepts sandbox credentials for sample schools and live credentials for live schools. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and the HTTPS `SCHOOL_URL` on the server. A school selected by code uses its own service configuration. Never share credentials across schools.

## Event delivery

Configure the school's Stripe webhook for the existing `/api/stripehook` route. Use the endpoint signing secret from the same Stripe environment. The handler verifies signed raw bytes, checks the mode and fetches current Stripe records before applying updates. Subscribe to these events.

- `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`
- `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`
- `refund.created`, `refund.updated`, `refund.failed`
- `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`
- `payout.paid`, `payout.failed`, `payout.canceled`, `payout.updated`, `payout.reconciliation_completed`

A full administrator can open **Online payments → Stripe reports → Stripe event subscriptions** to verify the configured endpoint and add missing events. This preserves other subscriptions and requires endpoint management access.

Enable the daily scheduler with the existing `CRON_SECRET` configuration before offering live installments. A reconciliation run processes up to 15 jobs. Check Recent activity after runs, particularly if a backlog remains. Reconcile now can collect authorized installments and issue queued refunds.

## Family payments

A linked parent can select 2 to 30 fees for one checkout, including partial amounts for different children. Each fee is reserved until the checkout expires or the full total is confirmed. Each successful allocation has its own receipt, remaining balance and refund limit. Closing an unpaid session releases all its fees.

Retry consent is optional for new Stripe installment plans. Qualifying temporary card declines can be retried after two days, then after five more days. The scheduler uses UTC dates and the same payment intent. Hard declines, authentication requirements and exhausted retries pause collection. Cancel the paused plan and authorize a new one to change the card. Older plans retain their original terms.

## Refunds and disputes

A full administrator can return all or part of a wallet deposit to the original card. Both the remaining deposit and the wallet's spendable balance cap the refund. Pending refunds reserve credit immediately. A confirmed failure restores the credit. Use Check refund after a connection failure.

Use Stripe reports to review disputes or retrieve one by its Stripe ID. Submit evidence directly to Stripe before the displayed deadline. A dispute blocks new refunds while unresolved. After a confirmed loss, Record chargeback requires a review note and explicit confirmation. Assign the exact lost amount across the affected receipts. A wallet loss requires sufficient unspent credit. Resolve shortfalls and pending refunds before posting. An application payment loss is recorded for review and leaves enrollment unchanged. Recording a chargeback never sends another refund.

## Statements and bank deposits

Download statement exports all online fee payments and wallet deposits visible to the current user across academic sessions. The financial reports below require a full administrator.

- Refresh fees retrieves the latest 100 Stripe balance transactions. Load older pages to include more history. Reports include only rows linked to verified school payment intents. Currency totals are separate. A combined checkout incurs one provider charge.
- Automatic payouts arrive through webhooks or a manual lookup by Stripe payout ID. Reconcile a paid payout only when every row is attributable and the sum of net transactions equals the payout. A bank statement reference may be matched once. Matching records the deposit without duplicating fee income.
- Review manual payouts, mixed accounts, unmatched adjustments and batches over 2,000 transactions in Stripe. No bank credentials or automatic bank feed are required. Download fee and payout CSV files for further reconciliation.
