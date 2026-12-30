const { chromium } = require('playwright')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  try {
    const p = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 844, height: 390 },
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(String(e)))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await p.addInitScript(() => {
      window.requestAnimationFrame = () => 1
      localStorage.quality = 'low'
    })
    await p.goto(process.env.TEST_URL || 'http://127.0.0.1:3000')
    await p.waitForFunction(() => window.lab, {}, { polling: 100, timeout: 95000 })
    const center = async (id) => {
      const box = await p.locator('#' + id).boundingBox()
      assert.ok(box, id)
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const tap = async (id) => {
      const { x, y } = await center(id)
      await p.touchscreen.tap(x, y)
    }
    const step = (n) =>
      p.evaluate((n) => {
        for (let i = 0; i < n; i++) lab.update()
      }, n)
    const snapshot = () =>
      p.evaluate(() => [
        lab.npc.t,
        lab.npc.age,
        lab.npc.trauma.wait,
        lab.npc.health.total,
        lab.npc.blood.spots.count,
        ...lab.npc.body.parts.map((p) => p.body.translation()),
        ...lab.props.map((p) => p.body.translation()),
      ])
    const cdp = await p.context().newCDPSession(p)
    const hold = async (id, n) => {
      const point = await center(id)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...point, id: 1 }],
      })
      await step(n)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await step(25)
    }
    const options = async (...ids) => {
      await tap('menu')
      await tap('server')
      for (const id of ids) await tap(id)
      await tap('dismiss')
    }
    await step(10)
    await p.evaluate(() => lab.props[0].body.setLinvel({ x: 1, y: 1, z: 0 }, true))
    await tap('menu')
    await tap('server')
    for (const id of ['react', 'freeze', 'immortal']) await tap(id)
    await p.screenshot({ path: '/tmp/kinetic-server.jpg', quality: 94, timeout: 75000 })
    await tap('dismiss')
    assert.equal(await p.locator('#slow b').textContent(), '0×')
    const frozen = await snapshot()
    await tap('push')
    await step(15)
    assert.deepEqual(await snapshot(), frozen)
    assert.equal(await p.evaluate(() => lab.time.actions.length), 1)
    await tap('slow')
    await step(3)
    assert.equal(await p.evaluate(() => lab.npc.phase), 'stumble')
    assert.notDeepEqual(await snapshot(), frozen)
    await tap('reset')
    await step(15)
    await options('freeze')
    await p.evaluate(() => {
      lab.camera.position.set(0, 1.47, 1.5)
      lab.camera.lookAt(0, 1.3, 0)
    })
    const still = await snapshot()
    await tap('strike')
    await step(24)
    assert.deepEqual(await snapshot(), still)
    assert.equal(await p.evaluate(() => lab.time.actions.length), 1)
    await options('flight')
    const y = () => p.evaluate(() => lab.camera.position.y)
    await hold('jump', 65)
    assert.ok((await y()) > 4.5)
    const high = await y()
    await step(45)
    assert.ok(Math.abs((await y()) - high) < 0.04)
    await hold('duck', 27)
    assert.ok((await y()) < high - 0.8)
    await p.keyboard.down('KeyD')
    await step(25)
    await p.keyboard.up('KeyD')
    assert.ok(await p.evaluate(() => lab.camera.position.x > 1))
    assert.deepEqual(await snapshot(), still)
    await tap('slow')
    await step(3)
    assert.ok(await p.evaluate(() => lab.npc.health.total > 0))
    await options('flight')
    await step(98)
    assert.ok(Math.abs((await y()) - 1.47) < 0.04)
    assert.equal(await p.locator('#jump').getAttribute('aria-label'), 'Прыжок')
    await p.evaluate(() => lab.player.strike({ zone: 'forehead' }, lab.camera.position.clone(), 1))
    assert.ok(
      await p.evaluate(
        () => lab.player.immortal && lab.player.enabled && !lab.player.health.total && !lab.player.flash,
      ),
    )
    await options('immortal', 'freeze')
    await p.evaluate(() => lab.player.strike({ zone: 'forehead' }, lab.camera.position.clone(), 1))
    assert.ok(await p.evaluate(() => lab.player.health.total > 0))
    console.log('PASS player protection, flight and time stop')
    await tap('menu')
    await tap('repeatSpawn')
    await tap('peace')
    for (let i = 0; i < 9; i++) {
      await p.evaluate((i) => {
        lab.camera.position.set(8, 6, 9)
        lab.camera.lookAt(6.5 + (i % 3) * 1.5, 0, 4.5 + Math.floor(i / 3) * 1.5)
      }, i)
      await p.touchscreen.tap(422, 195)
      assert.equal(await p.evaluate(() => lab.actors.length), i + 2)
    }
    await tap('menu')
    assert.equal(await p.locator('#population').textContent(), '10 / 10 NPC')
    await tap('friend')
    assert.equal(await p.evaluate(() => lab.actors.length), 10)
    assert.match(await p.locator('#hint').textContent(), /Лимит 10/)
    await tap('slow')
    await step(45)
    assert.ok(
      await p.evaluate(() =>
        lab.actors.every(
          (n) =>
            n.t > 0 && n.body.parts.length === 18 && Number.isFinite(n.b.head.matrixWorld.elements[13]),
        ),
      ),
    )
    await p.evaluate(() => {
      lab.camera.position.set(8, 4, 11)
      lab.camera.lookAt(8, 1, 6)
      lab.renderer.render(lab.scene, lab.camera)
    })
    await p.screenshot({ path: '/tmp/kinetic-crowd.jpg', quality: 92, timeout: 90000 })
    assert.deepEqual(errors, [])
    console.log('PASS ten NPCs, batch placement, limit and resume')
  } finally {
    await browser.close()
  }
})()
