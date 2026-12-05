import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist')
const appJson = JSON.parse(fs.readFileSync(path.join(distDir, 'app.json'), 'utf8'))

const subpackageRoots = (appJson.subpackages ?? appJson.subPackages ?? []).map((pkg) => pkg.root.replace(/^\/|\/$/g, ''))
const maxMainBytes = 1.8 * 1024 * 1024 // Leave headroom under WeChat's 2 MB main package hard limit
const maxTotalBytes = 18 * 1024 * 1024 // Leave headroom under WeChat's 20 MB total limit

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, list)
    else list.push(full)
  }
  return list
}

let mainBytes = 0
let totalBytes = 0
const perSubpackage = Object.fromEntries(subpackageRoots.map((r) => [r, 0]))

for (const file of walk(distDir)) {
  const size = fs.statSync(file).size
  totalBytes += size
  const rel = path.relative(distDir, file).split(path.sep).join('/')
  const matchedSub = subpackageRoots.find((sub) => rel.startsWith(`${sub}/`))
  if (matchedSub) {
    perSubpackage[matchedSub] += size
  } else {
    mainBytes += size
  }
}

const kb = (n) => `${(n / 1024).toFixed(1)} KiB`
console.log(`Bundle sizes: main=${kb(mainBytes)}, total=${kb(totalBytes)}, subpackages=${JSON.stringify(Object.fromEntries(Object.entries(perSubpackage).map(([k, v]) => [k, kb(v)])))}`)

if (mainBytes > maxMainBytes) {
  console.error(`FAIL: main package exceeds budget (${kb(mainBytes)} > ${kb(maxMainBytes)})`)
  process.exit(1)
}
for (const [sub, size] of Object.entries(perSubpackage)) {
  if (size > maxMainBytes) {
    console.error(`FAIL: subpackage ${sub} exceeds budget (${kb(size)} > ${kb(maxMainBytes)})`)
    process.exit(1)
  }
}
if (totalBytes > maxTotalBytes) {
  console.error(`FAIL: total bundle exceeds budget (${kb(totalBytes)} > ${kb(maxTotalBytes)})`)
  process.exit(1)
}
console.log('PASS: mini program bundle size budgets')
