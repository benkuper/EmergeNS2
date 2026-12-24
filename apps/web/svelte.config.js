import adapter from '@sveltejs/adapter-static'
import {vitePreprocess} from '@sveltejs/vite-plugin-svelte'
export default {preprocess:vitePreprocess(),kit:{serviceWorker:{register:false},adapter:adapter(),paths:{base:process.env.BASE_PATH||''},alias:{'@core':'../../packages'}}}
