import adapter from '@sveltejs/adapter-vercel';
import type { Config } from '@sveltejs/kit';

const config: Config = {
  kit: { adapter: adapter({ runtime: 'nodejs26.x' }) }
};

export default config;
