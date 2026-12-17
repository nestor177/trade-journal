import {defineConfig} from 'vite';
// GitHub Pages serves the site from /<repo>/; override with BASE_PATH=/ for a root domain
export default defineConfig({base: process.env.BASE_PATH ?? '/trade-journal/', build: {target: 'es2022'}});
