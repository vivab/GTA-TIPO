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
    await tap('menu')
    await tap('weapons')
    await tap('pistol')
    assert.equal(await p.locator('#strike').getAttribute('aria-label'), 'Выстрел')
    await p.evaluate(() => {
      lab.camera.position.set(0, 1.47, 8)
      lab.camera.lookAt(0, 1.28, 0)
      lab.renderer.render(lab.scene, lab.camera)
    })
    await p.screenshot({ path: '/tmp/pistol.jpg', quality: 94, timeout: 90000 })
    await tap('strike')
    assert.ok(await p.evaluate(() => !lab.npc.alarm))
    const damage = await p.evaluate(() => lab.npc.health.total)
    assert.ok(damage > 0)
    assert.equal(await p.evaluate(() => lab.npc.trauma.last.weapon), 'pistol')
    assert.match(await p.locator('#history').textContent(), /Пистолет/)
    await tap('strike')
    assert.equal(await p.evaluate(() => lab.npc.health.total), damage)
    await p.evaluate(() => {
      lab.act('reset')
      lab.player.enabled = true
      lab.time.set(true)
      for (let i = 0; i < 18; i++) lab.update()
      lab.camera.lookAt(0, 1.28, 0)
    })
    await p.touchscreen.tap(422, 195)
    assert.equal(await p.evaluate(() => lab.npc.health.total), 0)
    assert.ok(await p.evaluate(() => !lab.npc.alarm && lab.time.actions.length > 0))
    await p.evaluate(() => {
      lab.time.set(false)
      lab.update()
    })
    assert.ok(await p.evaluate(() => lab.npc.alarm > 2 && lab.npc.health.total > 0))
    await p.keyboard.press('p')
    assert.ok(await p.evaluate(() => !lab.pistol.equipped))
    await p.keyboard.press('p')
    assert.ok(await p.evaluate(() => lab.pistol.equipped))
    await p.keyboard.press('k')
    assert.ok(await p.evaluate(() => lab.knife.equipped && !lab.pistol.equipped))
    assert.deepEqual(errors, [])
    console.log('PASS pistol: menu, ranged contact, cadence, time stop, keyboard switching')
  } finally {
    await b.close()
  }
})()
