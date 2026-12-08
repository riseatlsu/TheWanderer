import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import sirv from 'sirv'
import { createRelay } from './relay.ts'

const serve = sirv(fileURLToPath(new URL('./dist/', import.meta.url)))
const server = createServer({ requestTimeout: 30_000 }, (request, response) => {
  relay(request, response, () => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405).end()
      return
    }
    response.setHeader('Permissions-Policy', 'camera=(self), microphone=()')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    serve(request, response, () => { response.writeHead(404).end('Not found') })
  })
})
const relay = createRelay(server, process.env.PUBLISH_TOKEN)
server.on('upgrade', (request, socket) => {
  if (request.url?.split('?')[0] !== '/ws') socket.destroy()
})
const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 8787)
server.listen(port, host, () => console.log(`The Wanderer is listening on ${host}:${port}`))
