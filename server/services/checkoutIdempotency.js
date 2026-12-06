import { createHash } from "node:crypto";

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function checkoutRequestHash(body) {
  return createHash("sha256").update(JSON.stringify({
    items: body.items,
    source: body.source,
    payment: body.payment,
    rewards: body.rewards ?? null,
  })).digest("hex");
}

export async function beginIdempotentCheckout(client, requestKey, requestHash) {
  const inserted = await client.query(
    `INSERT INTO pos_checkout_request (request_key, request_hash)
     VALUES ($1, $2)
     ON CONFLICT (request_key) DO NOTHING
     RETURNING request_key`,
    [requestKey, requestHash]
  );
  if (inserted.rowCount) return null;

  const prior = await client.query(
    `SELECT request_hash, response_status, response_body
     FROM pos_checkout_request
     WHERE request_key = $1`,
    [requestKey]
  );
  const previous = prior.rows[0];
  if (!previous || previous.request_hash !== requestHash) {
    const error = new Error("This checkout key was already used for a different order");
    error.status = 409;
    error.code = "idempotency_conflict";
    throw error;
  }
  if (!previous.response_body || !previous.response_status) {
    const error = new Error("This checkout is still being processed; retry shortly");
    error.status = 409;
    error.code = "checkout_in_progress";
    throw error;
  }
  return { status: Number(previous.response_status), body: previous.response_body };
}

export async function saveIdempotentCheckout(client, requestKey, status, body) {
  if (!requestKey) return;
  const saved = await client.query(
    `UPDATE pos_checkout_request
     SET response_status = $2, response_body = $3::jsonb
     WHERE request_key = $1`,
    [requestKey, status, JSON.stringify(body)]
  );
  if (!saved.rowCount) throw new Error("Checkout idempotency record could not be saved");
}
