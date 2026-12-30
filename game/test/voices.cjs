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
    p.on('pageerror', (e) => errors.push(String(e)))
    await p.routeWebSocket(/.*/, () => {})
    await p.addInitScript(() => {
      window.requestAnimationFrame = () => 1
      localStorage.quality = 'low'
      // Capture the real Web Audio mix at the output, including distance attenuation.
      window.cues = []
      const connect = AudioNode.prototype.connect
      AudioNode.prototype.connect = function (node, ...ports) {
        if (node === this.context.destination) {
          window.output = this.context.createAnalyser()
          output.fftSize = 16384
          connect.call(this, output)
        }
        return connect.call(this, node, ...ports)
      }
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.cues.push(args)
        return start.apply(this, args)
      }
    })
    await p.goto(process.env.TEST_URL || 'http://127.0.0.1:3000')
    await p.waitForFunction(() => window.lab, {}, { polling: 100, timeout: 90000 })
    await p.keyboard.press('Shift')
    await p.evaluate(() => {
      lab.npc.intent = { kind: 'talk', speaking: true, voice: 0 }
      lab.camera.position.set(0, 1.47, 1.5)
      window.listen = (paused = false) => lab.audio.voices(lab.actors, lab.camera, paused)
      listen(true)
    })
    assert.equal(await p.evaluate(() => cues.length), 0)
    await p.waitForFunction(
      () => {
        listen()
        return cues.length > 0
      },
      {},
      { polling: 50, timeout: 15000 },
    )
    const measure = () =>
      p.evaluate(async () => {
        let peak = 0
        const samples = new Float32Array(output.fftSize)
        for (let i = 0; i < 24; i++) {
          listen()
          output.getFloatTimeDomainData(samples)
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return peak
      })
    const near = await measure()
    assert.ok(near > 0, 'voice should be audible')
    assert.equal(await p.evaluate(() => cues.length), 1)
    assert.equal(await p.locator('.speech').count(), 0)
    await p.evaluate(() => {
      lab.npc.intent = null
      listen()
      lab.camera.position.z = 8
      lab.npc.intent = { kind: 'talk', speaking: true, voice: 0 }
      listen(true)
    })
    assert.equal(await p.evaluate(() => cues.length), 1)
    const far = await measure()
    assert.equal(await p.evaluate(() => cues.length), 2)
    assert.ok(far > 0 && far < near * 0.8, JSON.stringify({ near, far }))
    assert.deepEqual(errors, [])
    console.log('PASS NPC voices, no repeated cues, silence on pause and distance attenuation', {
      near,
      far,
    })
  } finally {
    await b.close()
  }
})()
