/**
 * `dsh-aio-relay`: run the All-in-one relay without DSH.
 *
 *   dsh-aio-relay [--host 127.0.0.1] [--port 7400] [--key-file FILE]
 *                 [--tls-cert FILE --tls-key FILE] [--allow-insecure]
 *
 * The access key comes from `AIO_RELAY_KEY`, else from `--key-file` (created
 * with a fresh key, mode 0600, when it does not exist), else a fresh key is
 * generated and printed once on this terminal.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { RelayServer, createRelayKey } from './index.ts'

const USAGE = `Usage: dsh-aio-relay [options]

  --host <ip>          address to listen on (default 127.0.0.1; 0.0.0.0 needs TLS or --allow-insecure)
  --port <n>           port (default 7400)
  --key-file <file>    file holding the access key; created with a new key when missing
  --tls-cert <file>    PEM certificate chain; with --tls-key the relay serves wss://
  --tls-key <file>     PEM private key
  --allow-insecure     allow plain ws:// on a non-loopback address (traffic stays end-to-end encrypted,
                       but the access key travels in clear)
  -h, --help           show this help

The access key is read from AIO_RELAY_KEY first.`

function readKey(keyFile: string | undefined): { key: string; announce?: string } {
  const fromEnv = process.env.AIO_RELAY_KEY?.trim()
  if (fromEnv !== undefined && fromEnv !== '') return { key: fromEnv }
  if (keyFile !== undefined) {
    if (existsSync(keyFile)) return { key: readFileSync(keyFile, 'utf8').trim() }
    const key = createRelayKey()
    writeFileSync(keyFile, `${key}\n`, { mode: 0o600 })
    return { key, announce: `Created a new access key in ${keyFile}.` }
  }
  const key = createRelayKey()
  return { key, announce: `Access key (shown once; give it to the machines that use this relay): ${key}` }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'host': { type: 'string', default: '127.0.0.1' },
      'port': { type: 'string', default: '7400' },
      'key-file': { type: 'string' },
      'tls-cert': { type: 'string' },
      'tls-key': { type: 'string' },
      'allow-insecure': { type: 'boolean', default: false },
      'help': { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    process.stdout.write(`${USAGE}\n`)
    return
  }
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`--port ${values.port} is not a port number`)
  const certFile = values['tls-cert']
  const keyFileTls = values['tls-key']
  if ((certFile === undefined) !== (keyFileTls === undefined)) throw new Error('--tls-cert and --tls-key go together')
  const { key, announce } = readKey(values['key-file'])
  const relay = new RelayServer({
    host: values.host,
    port,
    key,
    allowInsecure: values['allow-insecure'],
    allowWildcard: true,
    ...certFile === undefined || keyFileTls === undefined ? {} : { tls: { cert: readFileSync(certFile), key: readFileSync(keyFileTls) } },
    log: (level, message) => { (level === 'warn' ? process.stderr : process.stdout).write(`${new Date().toISOString()} ${message}\n`) },
  })
  await relay.listen()
  if (announce !== undefined) process.stdout.write(`${announce}\n`)
  const stop = (): void => {
    void relay.close().then(() => { process.exit(0) })
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main().catch((error: unknown) => {
  process.stderr.write(`dsh-aio-relay: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
