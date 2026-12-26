import { env } from '$env/dynamic/private';
import pg from 'pg';

type Evaluation = {
  deck_id: string;
  deck_name: string;
  card_id: string;
  card_name: string;
  score: number;
  bucket: 'Staple' | 'Sleeper' | 'Skip';
  chaff_check: string;
  unverified: boolean;
};

let pool: pg.Pool | undefined;

export async function readDraftWatchlist(): Promise<Evaluation[]> {
  if (!pool) {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
    pool = new pg.Pool({
      connectionString: env.DATABASE_URL,
      max: 2,
      connectionTimeoutMillis: 5000,
      enableChannelBinding: true,
      allowExitOnIdle: true
    });
    pool.on('error', () => {
      console.error('An idle Draft Watchlist database connection failed.');
    });
  }

  const { rows } = await pool.query<Evaluation>(`
    SELECT deck_id, deck_name, card_id, card_name, score, bucket, chaff_check, unverified
    FROM (
      SELECT DISTINCT ON (deck_id, card_id)
        deck_id, deck_name, card_id, card_name, score, bucket, chaff_check, unverified, confirmed_at, created_at
      FROM evaluations
      ORDER BY deck_id, card_id, confirmed_at DESC, created_at DESC, gameplay_revision DESC
    ) AS latest
    ORDER BY confirmed_at DESC, deck_id, card_id
  `);
  return rows;
}
