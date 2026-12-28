// Use only the files produced by Vite. Never empty the repository root.
const { copyFileSync, cpSync, existsSync } = require('node:fs')
const { resolve, join } = require('node:path')
const out = resolve(__dirname, '../dist')
const repo = resolve(__dirname, '../..')
if (!existsSync(join(repo, 'game', 'tools', 'pages.cjs'))) {
  throw new Error('Run this command inside the GTA-TIPO repository layout.')
}
cpSync(join(out, 'assets'), join(repo, 'assets'), { recursive: true })
for (const file of ['.nojekyll', 'NOTICE.txt', 'actor.glb', 'index.html']) {
  copyFileSync(join(out, file), join(repo, file))
}
