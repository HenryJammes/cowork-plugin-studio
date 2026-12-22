import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: 'local-only',
    // Development needs Vite's live connection; the published editor needs none.
    // The runner build talks only to the local server that served it.
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: `connect-src ${mode === 'runner' ? "'self'" : "'none'"}; form-action 'none'; img-src 'self' data:; font-src 'self'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'`,
        },
        injectTo: 'head-prepend',
      }]
    },
  }],
}))
