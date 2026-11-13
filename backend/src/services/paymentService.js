/**
 * Payment gateway abstraction. Today: a mock that always succeeds and records a transaction.
 * To go live, implement `createOrder`/`verify` against Razorpay / PayU and keep the same return shape.
 */
import { db } from '../db/index.js';
import { txnId } from '../lib/ids.js';
import { badRequest, conflict } from '../lib/errors.js';

const METHODS = { gpay: 'Google Pay', phonepe: 'PhonePe', paytm: 'Paytm', upi: 'Other UPI ID', card: 'Debit / credit card' };

export async function charge({ customerId, amount, purpose, method }) {
  if (!METHODS[method]) throw badRequest('Unsupported payment method.');
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) throw badRequest('Invalid amount.');
  const row = await db.one(
    `INSERT INTO payments (txn, customer_id, amount, purpose, method) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [txnId(), customerId, amount, purpose, METHODS[method]],
  );
  return { txn: row.txn, amount: row.amount, method: row.method, status: row.status };
}

/** Marks a successful, unused payment as consumed by `refId`. Throws if it can't be used. */
export async function consume(tx, { txn, customerId, amount, purpose, refId }) {
  const p = await tx.one('SELECT * FROM payments WHERE txn = $1 FOR UPDATE', [txn]);
  if (!p || p.customer_id !== customerId || p.status !== 'success') throw badRequest('Payment not found. Please pay again.');
  if (p.purpose !== purpose || p.amount !== amount) throw badRequest('Payment amount does not match.');
  if (p.ref_id) throw conflict('This payment has already been used.');
  await tx.query('UPDATE payments SET ref_id = $1 WHERE id = $2', [refId, p.id]);
  return p;
}

export async function refund(tx, txn) {
  if (!txn) return;
  await tx.query(`UPDATE payments SET status = 'refunded' WHERE txn = $1 AND status = 'success'`, [txn]);
}
