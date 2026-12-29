const { chromium } = require('playwright')
const assert = require('node:assert')
;(async () => {
  let browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  })
  try {
    const p = await browser.newPage({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(String(e)))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await p.addInitScript(() => {
      window.requestAnimationFrame = () => 1
      // Hold duration is independent of the test machine's software GPU.
      window.inputTime = 1000
      performance.now = () => window.inputTime
    })
    await p.goto(process.env.TEST_URL || 'http://127.0.0.1:3000')
    await p.waitForFunction(() => window.lab, {}, { polling: 100, timeout: 90000 })
    await p.screenshot({ path: 'test-phone.jpg', quality: 94 })
    const tap = async (id) => {
      let b = await p.locator('#' + id).boundingBox()
      await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
    }
    const step = async (n) =>
      p.evaluate((n) => {
        for (let i = 0; i < n; i++) lab.update()
      }, n)
    const active = (id) => p.locator('#' + id).evaluate((el) => el.classList.contains('active'))
    await tap('push')
    await step(10)
    assert.equal(await p.evaluate(() => lab.npc.phase), 'stumble')
    await tap('reset')
    await step(1)
    await tap('slow')
    assert(await active('slow'))
    await tap('slow')
    await tap('use')
    assert(await p.evaluate(() => !lab.player.enabled && lab.npc.soundTime <= 0))
    async function toggle() {
      await tap('menu')
      await tap('server')
      await tap('react')
      await tap('dismiss')
    }
    await toggle()
    await tap('use')
    assert(await p.evaluate(() => lab.player.enabled && lab.npc.soundTime > 1))
    await toggle()
    assert(await p.evaluate(() => !lab.player.enabled && !lab.npc.soundTime))
    await tap('run')
    assert(await active('run'))
    await tap('run')
    await tap('duck')
    await step(25)
    assert(await p.evaluate(() => lab.camera.position.y < 1))
    await tap('duck')
    await tap('jump')
    await step(20)
    assert(await p.evaluate(() => lab.camera.position.y > 2))
    await step(80)
    await tap('gear')
    assert(await p.evaluate(() => document.querySelector('#settings').open))
    await p.evaluate(() => {
      let quality = document.getElementById('quality')
      for (let v of ['low', 'high', 'medium']) {
        quality.value = v
        quality.onchange()
        if (lab.renderer.shadowMap.enabled !== (v !== 'low')) throw Error(v)
      }
      document.getElementById('settings').close()
      lab.camera.lookAt(lab.props[4].body.translation().x, 0.17, -0.12)
    })
    await tap('grab')
    assert(await active('grab'))
    await step(30)
    await tap('push')
    await step(1)
    assert(
      await p.evaluate(
        () =>
          !document.querySelector('#grab').classList.contains('active') &&
          lab.props[4].body.linvel().z < -2,
      ),
    )
    const cdp = await p.context().newCDPSession(p)
    const touch = async (type, touchPoints) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    const b = await p.locator('#stick').boundingBox()
    const x = b.x + b.width / 2,
      y = b.y + b.height / 2
    const old = await p.evaluate(() => lab.camera.rotation.y)
    await touch('touchStart', [
      { id: 1, x, y },
      { id: 2, x: 565, y: 90 },
    ])
    await touch('touchMove', [
      { id: 1, x, y: y - 30 },
      { id: 2, x: 612, y: 122 },
    ])
    await step(25)
    assert(await p.evaluate((a) => lab.camera.rotation.y !== a && lab.camera.position.z < 2.3, old))
    await touch('touchEnd', [])
    await p.evaluate(() => {
      lab.camera.position.set(4.1, 1.47, 0)
      lab.camera.rotation.set(0, 0, 0)
    })
    await p.keyboard.down('w')
    await step(125)
    await p.keyboard.up('w')
    assert(await p.evaluate(() => lab.camera.position.y > 3.4))
    await step(60)
    await tap('reset')
    await p.evaluate(() => lab.camera.position.set(0, 1.47, 1.06))
    await tap('focus')
    await step(20)
    assert(await active('focus'))
    await p.touchscreen.tap(422, 195)
    await step(35)
    assert.equal(await p.evaluate(() => lab.npc.trauma.level('nose')), 1)
    await tap('strike')
    await step(35)
    // A raised forearm can now intercept a second tap on the face.
    assert(await p.evaluate(() => lab.npc.defending && lab.npc.guard > 0.5))
    assert.match(await p.locator('#result').textContent(), /Нос|предплечье|кисть|плечо|губы|скула/i)
    assert.equal(await p.locator('#history li').count(), 2)
    await tap('reset')
    assert.equal(await p.locator('#history li').count(), 0)
    assert.equal(await p.evaluate(() => lab.npc.trauma.marks.length), 0)
    await step(20)
    const punch = await p.locator('#strike').boundingBox()
    for (let i = 0; i < 6; i++) {
      if (await p.evaluate(() => lab.npc.trauma.sleep > 0)) break
      await p.evaluate(() => {
        if (lab.npc.phase !== 'fall') return
        const [x, , z] = lab.npc.b.head.matrixWorld.elements.slice(12, 15)
        lab.camera.position.set(x + 0.32, 1.47, z + 0.35)
      })
      await step(3)
      await touch('touchStart', [{ id: 1, x: punch.x + punch.width / 2, y: punch.y + punch.height / 2 }])
      await p.evaluate(() => {
        window.inputTime += 660
      })
      await touch('touchEnd', [])
      await step(28)
    }
    assert.equal(await p.locator('#condition').textContent(), 'НОКАУТ')
    await step(75)
    // Follow the physical head after the fall, then use the real touch button.
    await p.evaluate(() => {
      const [x, , z] = lab.npc.b.head.matrixWorld.elements.slice(12, 15)
      lab.camera.position.set(x + 0.32, 1.47, z + 0.35)
    })
    await step(5)
    const previous = await p.locator('#history li').count()
    await tap('strike')
    await step(15)
    assert.equal(await p.locator('#history li').count(), previous + 1)
    assert(await p.evaluate(() => lab.npc.phase === 'fall' && lab.npc.riseDelay > 2))
    // The guard can spread damage over several zones. Aim back at the
    // exposed face after the blackout before checking the floor decals.
    for (let i = 0; i < 4; i++) {
      if (await p.evaluate(() => lab.blood.spots.count > 0)) break
      await p.evaluate(() => {
        const n = lab.npc
        const local = lab.camera.position.clone().set(0, 0.01, 1.08)
        const view = n.b.head.localToWorld(local)
        lab.camera.position.copy(view)
      })
      await step(3)
      await tap('strike')
      await step(24)
    }
    await step(680)
    assert(await p.evaluate(() => lab.blood.spots.count > 0 && lab.blood.spots.count <= 1024))
    assert.equal(await p.evaluate(() => lab.npc.phase), 'idle')
    await tap('reset')
    assert.equal(await p.evaluate(() => lab.blood.spots.count), 0)
    await tap('focus')
    for (const [type, action] of [
      ['rod', 'push'],
      ['box', 'strike'],
    ]) {
      await p.evaluate((type) => {
        const prop = lab.props.filter((a) => a.type === type).at(-1)
        if (type === 'box') prop.body.setTranslation({ x: 0.86, y: 0.39, z: 0.43 }, true)
        lab.camera.position.set(0, 1.47, type === 'box' ? 1.65 : 2.7)
      }, type)
      await step(30)
      await p.evaluate((type) => {
        const { x, y, z } = lab.props
          .filter((a) => a.type === type)
          .at(-1)
          .body.translation()
        lab.camera.lookAt(x, y, z)
      }, type)
      await tap('grab')
      assert.equal(await p.evaluate(() => lab.carry.held?.type), type)
      await step(30)
      await p.evaluate(() => lab.camera.lookAt(0, 1.36, 0))
      await step(50)
      await tap(action)
      await step(46)
      assert.equal(await p.evaluate(() => lab.npc.trauma.last?.source), type)
      assert.equal(await active('grab'), action === 'strike')
      if (action === 'strike') await tap('grab')
      await p.evaluate((type) => {
        const prop = lab.props.filter((a) => a.type === type).at(-1)
        prop.body.setTranslation({ x: 7, y: 0.5, z: 6 }, true)
        prop.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      }, type)
      await tap('reset')
    }
    await p.evaluate(() => {
      lab.camera.position.set(0, 1.47, 2.77)
      lab.camera.lookAt(0, 1.25, 0)
    })
    await step(20)
    assert.equal(await p.locator('#health,#inspect,#stats').count(), 0)
    await tap('grab')
    await step(45)
    assert(
      await p.evaluate(() => lab.carry.actor === lab.npc && lab.npc.phase === 'fall' && lab.npc.grabbed),
    )
    await tap('grab')
    assert(await p.evaluate(() => !lab.npc.grabbed && !lab.carry.held))
    await tap('reset')
    await step(15)
    await p.evaluate(() => {
      lab.camera.position.set(0, 1.47, 1.45)
      lab.camera.lookAt(0, 1.34, 0)
    })
    await tap('menu')
    await tap('weapons')
    await tap('knife')
    assert(await active('knife'))
    await tap('strike')
    await step(10)
    assert(
      await p.evaluate(
        () =>
          lab.knife.equipped &&
          lab.npc.trauma.last?.sharp &&
          lab.npc.trauma.last?.mark?.cloth &&
          lab.blood.flying.length === 0,
      ),
    )
    await step(310)
    assert(await p.evaluate(() => lab.blood.spots.count > 0))
    // Use real screen taps and the moving leg's position. Each strike
    // must pass both ray checks, animation delay and weapon cooldown.
    await tap('reset')
    await step(20)
    const joints = await p.evaluate(() => {
      lab.npc.push(lab.camera.position.clone().set(0, 0, -1), 2.4)
      lab.npc.trauma.sleep = 30
      return lab.world.impulseJoints.len()
    })
    await step(150)
    for (let i = 1; i <= 9; i++) {
      await p.evaluate(() => {
        const pos = lab.npc.body.parts.find((a) => a.name === 'calf_r').body.worldCom()
        lab.camera.position.set(pos.x - 0.18, 1.47, pos.z)
        lab.camera.lookAt(pos.x, pos.y, pos.z)
      })
      await tap('strike')
      await step(42)
      const [count, separated] = await p.evaluate(() => [
        lab.npc.sections.hits.get('calf_r'),
        lab.npc.trauma.lost.has('calf_r'),
      ])
      assert.equal(count, i)
      assert.equal(separated, i === 9)
    }
    await p.evaluate(() => lab.renderer.render(lab.scene, lab.camera))
    assert.equal(await p.evaluate(() => lab.world.impulseJoints.len()), joints - 1)
    await tap('reset')
    assert.equal(await p.evaluate(() => lab.world.impulseJoints.len()), joints)
    assert(await p.evaluate(() => !lab.npc.trauma.lost.size && !lab.npc.sections.caps.length))
    await tap('menu')
    await tap('weapons')
    await tap('unarmed')
    assert(!(await active('knife')))
    await tap('reset')
    await p.evaluate(() => lab.camera.position.set(0, 1.47, 2.77))
    await step(15)
    await tap('menu')
    await tap('enemy')
    await p.evaluate(() => lab.camera.lookAt(2, 0, 1))
    await p.touchscreen.tap(422, 195)
    // Check the first hit. A conscious NPC may counter later.
    await p.evaluate(() => {
      for (let i = 0; i < 320 && !lab.actors[0].health.total; i++) lab.update()
    })
    assert(
      await p.evaluate(
        () =>
          lab.actors.length === 2 &&
          lab.actors[1].hostile &&
          lab.actors[0].health.total > 0 &&
          lab.actors[1].health.total === 0,
      ),
    )
    await p.evaluate(() => {
      lab.camera.position.set(4.1, 1.47, 1)
      lab.camera.lookAt(4.1, 0.85, -2.14)
    })
    await tap('menu')
    await tap('peace')
    await p.touchscreen.tap(422, 195)
    await step(25)
    assert(await p.evaluate(() => lab.actors[2].home.y > 0.5 && lab.actors[2].root.position.y > 0.5))
    await p.evaluate(() => {
      lab.camera.position.set(-5.4, 1.47, -4)
      lab.camera.lookAt(-5.4, 0, 13.43)
    })
    await tap('menu')
    await tap('friend')
    await p.touchscreen.tap(422, 195)
    await step(12)
    assert(
      await p.evaluate(() => lab.actors[3]?.friendly && !lab.actors[3].hostile && lab.actors[3].enemy),
    )
    assert(await p.evaluate(() => lab.actors.length === 4 && lab.actors[3].home.z > 12))
    await p.evaluate(() => {
      const a = lab.actors[1]
      a.home = lab.camera.position.clone().set(7, 0, 5)
      a.reset()
      lab.camera.position.set(7, 1.47, 5.75)
    })
    await toggle()
    await step(24)
    assert(await p.evaluate(() => lab.player.hits > 0 && lab.actors[1].target === lab.player))
    await toggle()
    const hits = await p.evaluate(() => lab.player.hits)
    await step(65)
    assert(await p.evaluate((h) => lab.player.hits === h && lab.actors[1].target !== lab.player, hits))
    await tap('prone')
    await step(34)
    assert(await p.evaluate(() => lab.player.prone && lab.camera.position.y < 0.28))
    await tap('prone')
    await step(30)
    assert(await p.evaluate(() => !lab.player.prone && lab.camera.position.y > 1.4))
    await toggle()
    await p.evaluate(() => {
      lab.actors[1].reset()
      lab.camera.position.set(7, 1.47, 5.75)
    })
    const seen = await p.evaluate(() => {
      const modes = new Set()
      for (let i = 0; i < 1150; i++) {
        lab.update()
        if (lab.player.down) modes.add(lab.player.down)
        if (lab.player.down === 'ko') break
      }
      return [...modes]
    })
    assert(seen.includes('kd') && seen.includes('ko'))
    await step(33)
    const remaining = await p.evaluate(() => lab.player.remaining)
    assert(
      await p.evaluate(
        () =>
          document.getElementById('recovery').classList.contains('blackout') &&
          lab.camera.position.y < 0.3,
      ),
    )
    await p.screenshot({ path: 'test-blackout.jpg', quality: 90 })
    for (let i = 0; i < 6; i++) await p.touchscreen.tap(420, 198)
    assert(await p.evaluate((before) => lab.player.remaining < before - 1, remaining))
    await step(Math.ceil(remaining * 60))
    assert(await p.evaluate(() => !lab.player.down && document.getElementById('recovery').hidden))
    assert.deepEqual(errors, [])
    console.log('PASS mobile controls and camera, no runtime errors')
  } finally {
    await browser.close()
  }
})()
