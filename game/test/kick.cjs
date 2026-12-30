const { chromium } = require('playwright')
const assert = require('node:assert/strict')
;(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  try {
    const p = await b.newPage({ isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 } })
    const errors = []
    p.on('pageerror', (e) => {
      errors.push(String(e))
      console.log(String(e))
    })
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await p.routeWebSocket(/.*/, () => {})
    await p.addInitScript(() => {
      window.requestAnimationFrame = () => 1
      localStorage.quality = 'low'
    })
    await p.goto(process.env.TEST_URL || 'http://127.0.0.1:3000')
    await p.waitForFunction(() => window.lab, {}, { polling: 100, timeout: 90000 })
    async function tap(id) {
      const { x, y, width, height } = await p.locator('#' + id).boundingBox()
      await p.touchscreen.tap(x + width / 2, y + height / 2)
    }
    const step = (count) =>
      p.evaluate((count) => {
        for (let i = 0; i < count; i++) lab.update()
      }, count)
    await p.evaluate(() => {
      lab.camera.position.set(0, 1.47, 1.08)
      lab.camera.lookAt(0, 1.22, 0)
    })
    await tap('kick')
    assert.ok(await p.evaluate(() => lab.kick.active))
    await step(16)
    assert.equal(await p.evaluate(() => lab.npc.health.total), 0)
    await tap('kick')
    await step(2)
    await p.evaluate(() => lab.renderer.render(lab.scene, lab.camera))
    await p.screenshot({ path: '/tmp/kick15.jpg', quality: 94, timeout: 90000 })
    assert.equal(await p.evaluate(() => lab.npc.trauma.last?.weapon), 'kick')
    assert.equal(await p.locator('#history li').count(), 1)
    await step(26)
    assert.ok(await p.evaluate(() => !lab.kick.active))
    await p.evaluate(() => {
      lab.act('reset')
      lab.time.set(true)
    })
    await p.keyboard.press('v')
    await step(19)
    assert.ok(await p.evaluate(() => lab.time.actions.length === 1 && lab.npc.health.total === 0))
    await p.evaluate(() => lab.time.set(false))
    await step(1)
    assert.equal(await p.evaluate(() => lab.npc.trauma.last?.weapon), 'kick')
    await p.evaluate(() => {
      lab.act('reset')
      lab.camera.position.z = 3.5
    })
    await tap('kick')
    await step(41)
    assert.equal(await p.evaluate(() => lab.npc.health.total), 0)
    await tap('prone')
    await tap('kick')
    assert.ok(await p.evaluate(() => !lab.kick.active))
    assert.deepEqual(errors, [])
    console.log('PASS player kick, reach, recovery, prone and frozen time')
  } finally {
    await b.close()
  }
})()
