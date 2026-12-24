import adapter from '@sveltejs/adapter-static'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'

export default {
  preprocess: vitePreprocess(),
  kit: {
    serviceWorker: { register: false },
    adapter: adapter(),
    paths: { base: process.env.BASE_PATH || '' },
    alias: { '@core': '../../packages' },
    csp: process.env.EMERGENS_DESKTOP
      ? {
          directives: {
            'default-src': ['self'],
            'script-src': ['self', 'wasm-unsafe-eval'],
            'style-src': ['self', 'unsafe-inline'],
            'img-src': ['self', 'data:', 'blob:'],
            'object-src': ['none'],
            'base-uri': ['none'],
          },
        }
      : undefined,
  },
}
