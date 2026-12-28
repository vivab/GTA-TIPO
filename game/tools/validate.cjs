const { readFileSync } = require('node:fs')
const { validateBytes } = require('gltf-validator')
validateBytes(readFileSync('public/actor.glb'), { maxIssues: 1500 }).then(({ issues, info }) => {
  console.log(
    'GLB:',
    info?.totalTriangleCount,
    'triangles,',
    issues.numErrors,
    'errors,',
    issues.numWarnings,
    'warnings',
  )
  if (issues.numErrors || issues.numWarnings)
    console.log(issues.messages.filter((m) => m.severity < 2).slice(0, 5))
  if (issues.numErrors) process.exitCode = 1
})
