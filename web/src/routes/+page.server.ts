import { readDraftWatchlist } from '$lib/server/evaluations';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => ({
  evaluations: await readDraftWatchlist()
});
