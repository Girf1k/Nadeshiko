import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { ApiKeyKind, AuthType, User, UserRoleType } from '@app/models';
import { resolveOptionalSessionUserId } from '@app/middleware/authentication';
import { bindAdminTierPreviewUser } from '@app/services/admin/tierPreview';
import { canUseCustomTheme } from '@app/services/themes/customTheme';

/**
 * Who is asking for a grammar combination, as far as its gate cares. Combining two or more grammar points, or ruling
 * one out, is for patrons (the same membership check as custom themes); a signed-in account may also try one
 * combination a day for free.
 *
 * - `viaWeb`: the request came from the site -- a browser session, or the site's own SERVICE key for public corpus
 *   routes. A limited combination is then narrowed rather than refused, so a shared link still shows results. Only
 *   a reader's own API key is refused instead, so an API filter never silently widens.
 * - Behind the SERVICE key the key's owner is not the reader: the reader is the session cookie the site forwards, or
 *   nobody -- never the account the key belongs to.
 */
export interface GrammarAccess {
  patron: boolean;
  userId: number | null;
  viaWeb: boolean;
}

export async function resolveGrammarAccess(req: Request): Promise<GrammarAccess> {
  const viaServiceKey = req.auth?.type === AuthType.API_KEY && req.auth.apiKey?.kind === ApiKeyKind.SERVICE;
  if (viaServiceKey) {
    const userId = await resolveOptionalSessionUserId(req);
    if (!userId) return { patron: false, userId: null, viaWeb: true };
    const user = await User.findOne({ where: { id: userId }, select: { id: true, role: true } });
    if (user?.role === UserRoleType.ADMIN) bindAdminTierPreviewUser(user.id);
    return { patron: user ? await canUseCustomTheme(user) : false, userId: user?.id ?? null, viaWeb: true };
  }
  const viaWeb = req.auth?.type !== AuthType.API_KEY;
  const user = req.user;
  if (!user) return { patron: false, userId: null, viaWeb };
  return { patron: await canUseCustomTheme(user), userId: user.id, viaWeb };
}

/** A combination's identity for the trial: the same points, in any order, are the same combination. */
export function grammarComboKey(grammar: readonly string[], grammarExclude: readonly string[]): string {
  return `${[...grammar].sort().join(',')}|${[...grammarExclude].sort().join(',')}`;
}

/**
 * Public home-page demo grammar filters that stay searchable without signing in or spending today's trial,
 * so visitors clicking the examples on the landing page see real filtered results.
 */
const PUBLIC_GRAMMAR_DEMOS: ReadonlyArray<{
  grammar: readonly string[];
  grammarWords: Readonly<Record<string, string>>;
}> = [
  { grammar: ['te-iru'], grammarWords: { 'te-iru': '食べる' } },
  { grammar: ['nagara', 'tai'], grammarWords: {} },
];

export function isPublicGrammarDemo(
  grammar: readonly string[],
  grammarExclude: readonly string[],
  grammarWords: Readonly<Record<string, string>> = {},
): boolean {
  if (grammarExclude.length > 0) return false;
  const sorted = [...grammar].sort();
  const wordEntries = Object.entries(grammarWords).sort(([a], [b]) => a.localeCompare(b));
  return PUBLIC_GRAMMAR_DEMOS.some((demo) => {
    if (demo.grammar.length !== sorted.length || !demo.grammar.every((slug, i) => slug === sorted[i])) {
      return false;
    }
    const demoWords = Object.entries(demo.grammarWords).sort(([a], [b]) => a.localeCompare(b));
    return (
      demoWords.length === wordEntries.length &&
      demoWords.every(([k, v], i) => wordEntries[i]?.[0] === k && wordEntries[i]?.[1] === v)
    );
  });
}

/** Free distinct grammar combinations a signed-in account gets per UTC day. */
export const DAILY_FREE_GRAMMAR_COMBOS = 5;

export async function readGrammarUsage(ds: DataSource, user: Pick<User, 'id' | 'role'>, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const unlimited = await canUseCustomTheme(user);
  const rows: Array<{ combo_key: string }> = unlimited
    ? []
    : await ds.query('SELECT combo_key FROM "GrammarComboTrial" WHERE user_id = $1 AND usage_date = $2::date', [
        user.id,
        day,
      ]);
  return { day, unlimited, limit: DAILY_FREE_GRAMMAR_COMBOS, combos: rows.map((row) => row.combo_key) };
}

/**
 * Spend (or reuse) one of today's free combinations: true when `comboKey` was already claimed today or fits within
 * `DAILY_FREE_GRAMMAR_COMBOS`, and false once today's allowance is spent on other combinations.
 */
export async function claimGrammarComboTrial(
  ds: DataSource,
  userId: number,
  comboKey: string,
  now: Date = new Date(),
): Promise<boolean> {
  const rows: Array<{ granted: boolean }> = await ds.query(
    `WITH existing AS (
       SELECT 1 FROM "GrammarComboTrial"
       WHERE user_id = $1 AND usage_date = $2::date AND combo_key = $3
     ),
     inserted AS (
       INSERT INTO "GrammarComboTrial" (user_id, usage_date, combo_key)
       SELECT $1, $2::date, $3
       WHERE NOT EXISTS (SELECT 1 FROM existing)
         AND (SELECT COUNT(*) FROM "GrammarComboTrial" WHERE user_id = $1 AND usage_date = $2::date) < $4
       ON CONFLICT (user_id, usage_date, combo_key) DO NOTHING
       RETURNING 1
     )
     SELECT EXISTS (SELECT 1 FROM existing) OR EXISTS (SELECT 1 FROM inserted) AS granted`,
    [userId, now.toISOString().slice(0, 10), comboKey, DAILY_FREE_GRAMMAR_COMBOS],
  );
  return Boolean(rows[0]?.granted);
}
