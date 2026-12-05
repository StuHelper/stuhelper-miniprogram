import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const secretsPath = process.env.STUHELPER_DEV_SECRETS || path.join(os.homedir(), '.config', 'stuhelper-dev', 'secrets.env')

if (!fs.existsSync(secretsPath)) {
  console.error(`Secrets file not found: ${secretsPath}`)
  process.exit(1)
}

let appId = ''
for (const line of fs.readFileSync(secretsPath, 'utf8').split(/\r?\n/)) {
  const match = /^STUHELPER_WECHAT_MINIPROGRAM_APP_ID=(.+)$/.exec(line.trim())
  if (match) appId = match[1].trim()
}

if (!/^wx[0-9a-f]{16}$/i.test(appId)) {
  console.error('STUHELPER_WECHAT_MINIPROGRAM_APP_ID is missing or malformed in private secrets file')
  process.exit(1)
}

const privateConfig = {
  description: 'Local machine WeChat Mini Program config (gitignored; never commit)',
  projectname: 'stuhelper-miniprogram',
  appid: appId,
  setting: {
    urlCheck: false,
    compileHotReLoad: true,
  },
}

const outPath = path.join(root, 'project.private.config.json')
fs.writeFileSync(outPath, `${JSON.stringify(privateConfig, null, 2)}\n`, { mode: 0o600 })
console.log('Synced gitignored project.private.config.json from private dev secrets.')
