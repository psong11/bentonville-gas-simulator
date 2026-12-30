import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'

/** Serves api/ask.ts during `npm run dev`, the same handler Vercel runs in production. */
const localApi = (): Plugin => ({
  name: 'local-api',
  configureServer(server) {
    server.middlewares.use('/api/ask', async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const { default: handler } = await server.ssrLoadModule('/api/ask.ts')
      const out: Response = await handler.fetch(new Request('http://localhost/api/ask', { method: req.method, headers: { 'content-type': 'application/json' }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }))
      res.statusCode = out.status
      out.headers.forEach((v, k) => res.setHeader(k, v))
      if (out.body) for await (const c of out.body as unknown as AsyncIterable<Uint8Array>) res.write(c)
      res.end()
    })
  },
})

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  if (env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY ??= env.ANTHROPIC_API_KEY
  return {
    plugins: [react(), localApi()],
    build: { target: 'es2022', chunkSizeWarningLimit: 900 },
    test: { include: ['tests/**/*.test.ts'] },
  }
})
