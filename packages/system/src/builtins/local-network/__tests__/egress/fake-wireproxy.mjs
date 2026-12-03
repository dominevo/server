// A stand-in for wireproxy used by the egress specs: reads `-c <config>`, listens on the
// BindAddress of its [Socks5] section and serves SOCKS5 CONNECT straight out (no tunnel).
// FAKE_REPORT (when set) receives the mode of the config file and whether it held a key.
import * as fs from 'node:fs'
import * as net from 'node:net'

const file = process.argv[process.argv.indexOf('-c') + 1]
const text = fs.readFileSync(file, 'utf8')
if (process.env.FAKE_REPORT) {
  const mode = (fs.statSync(file).mode & 0o777).toString(8)
  fs.writeFileSync(process.env.FAKE_REPORT, JSON.stringify({ mode, file, hasKey: /PrivateKey = \S+/.test(text) }))
}
if (process.env.FAKE_EXIT_AFTER_MS) {
  setTimeout(() => process.exit(3), Number(process.env.FAKE_EXIT_AFTER_MS))
}
const bind = /BindAddress = ([\d.]+):(\d+)/.exec(text)
if (!bind) process.exit(2)

const server = net.createServer((client) => {
  let stage = 0
  let buf = Buffer.alloc(0)
  client.on('error', () => client.destroy())
  client.on('data', (chunk) => {
    if (stage === 2) return
    buf = Buffer.concat([buf, chunk])
    if (stage === 0 && buf.length >= 2 && buf.length >= 2 + buf[1]) {
      client.write(Buffer.from([5, 0]))
      buf = buf.subarray(2 + buf[1])
      stage = 1
    }
    if (stage === 1 && buf.length >= 5) {
      const atyp = buf[3]
      let host
      let end
      if (atyp === 1) { host = [...buf.subarray(4, 8)].join('.'); end = 8 }
      else { const len = buf[4]; host = buf.subarray(5, 5 + len).toString(); end = 5 + len }
      if (buf.length < end + 2) return
      const port = buf.readUInt16BE(end)
      stage = 2
      client.pause()
      const upstream = net.connect({ host, port }, () => {
        client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
        client.pipe(upstream)
        upstream.pipe(client)
        client.resume()
      })
      upstream.on('error', () => client.destroy())
      client.on('close', () => upstream.destroy())
    }
  })
})
server.listen(Number(bind[2]), bind[1])
