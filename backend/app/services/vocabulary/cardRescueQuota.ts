import type { DataSource } from 'typeorm';
import { FREE_WEEKLY_CARD_RESCUES as LIMIT } from '@brigadasos/nadeshiko-shared/smartSearchAccess';

const DAY = 86_400_000;
const REFUND_WINDOW = 5 * 60_000;

export type RescueOperation = { action: 'reserve' | 'release' | 'confirm'; id: string };
type Claims = Record<string, number>;

export function rescueWeek(now: Date) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return {
    week: start.toISOString().slice(0, 10),
    resetAtUtc: new Date(start.getTime() + 7 * DAY).toISOString(),
  };
}

// AnkiConnect runs locally. Debit before writing and allow a short rollback on failure.
// A lost confirmation still counts. A confirmed rescue cannot be refunded by undo.
export function applyOperation(claims: Claims, { action, id }: RescueOperation, now: number) {
  const expires = claims[id];
  if (action === 'reserve') {
    if (expires !== undefined) return expires > now;
    if (Object.keys(claims).length >= LIMIT) return false;
    claims[id] = now + REFUND_WINDOW;
  } else if (action === 'release' && expires !== undefined && expires > now) {
    delete claims[id];
  } else if (action === 'confirm' && expires !== undefined) {
    claims[id] = 0;
  }
  return true;
}

export async function cardRescueQuota(
  db: DataSource,
  userId: number,
  unlimited: boolean,
  operation?: RescueOperation,
  now = new Date(),
) {
  const { week, resetAtUtc } = rescueWeek(now);
  const status = (used: number, allowed = true) => ({
    unlimited,
    allowed,
    limit: LIMIT,
    remaining: unlimited ? null : LIMIT - used,
    resetAtUtc,
  });
  if (unlimited && (!operation || operation.action === 'reserve')) return status(0);
  if (!operation) {
    const [row] = await db.query('SELECT claims FROM "CardRescueQuota" WHERE user_id = $1 AND week_start = $2', [
      userId,
      week,
    ]);
    return status(Object.keys(row?.claims ?? {}).length);
  }

  return db.transaction(async (manager) => {
    // Lock one row per account, including the first concurrent reservations from different devices.
    await manager.query('INSERT INTO "CardRescueQuota" (user_id, week_start) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      userId,
      week,
    ]);
    const [row] = await manager.query(
      'SELECT week_start = $2 AS current_week, week_start > $2 AS newer, claims FROM "CardRescueQuota" WHERE user_id = $1 FOR UPDATE',
      [userId, week],
    );
    // An old request unblocked after rollover must never erase the new week's claims.
    if (row.newer) return status(0, false);
    const claims: Claims = row.current_week ? row.claims : {};
    const allowed = applyOperation(claims, operation, now.getTime());
    if (allowed) {
      await manager.query('UPDATE "CardRescueQuota" SET week_start = $2, claims = $3 WHERE user_id = $1', [
        userId,
        week,
        JSON.stringify(claims),
      ]);
    }
    return status(Object.keys(claims).length, allowed);
  });
}
