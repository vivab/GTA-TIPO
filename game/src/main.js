import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import R from '@dimforge/rapier3d-compat'
import { pick } from './impact.js'
import { makeFist } from './fist.js'
import { Person } from './person.js'
import { makeRoom, ground, bounds } from './room.js'
import { controls, $ } from './input.js'
const V = T.Vector3,
  clamp = T.MathUtils.clamp
async function start() {
  const renderer = new T.WebGLRenderer({
    canvas: $('view'),
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.02
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(51, 1, 0.034, 65)
  scene.background = new T.Color(0xe4f0ff)
  scene.fog = new T.FogExp2(0xe0ebfa, 0.015)
  camera.position.set(0, 1.47, 2.77)
  camera.rotation.order = 'YXZ'
  camera.rotation.x = -0.181
  const [gltf] = await Promise.all([new GLTFLoader().loadAsync('./actor.glb'), R.init()])
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  const step = 1 / 60
  world.timestep = step
  world.numSolverIterations = 8
  const { props, sun } = makeRoom(scene, world, R)
  const npc = new Person(scene, gltf.scene, world, R, props)
  scene.add(camera)
  const fist = makeFist(gltf.scene, camera)
  let focus = false,
    offsetX = 0,
    offsetY = 0,
    resultUntil = 0,
    pending = null
  function aimFace() {
    if (!focus) return
    const center = npc.b.head.localToWorld(new V(0, 0.01, 0.093))
    const delta = center.sub(camera.position)
    camera.zoom = clamp(delta.length() * 2.2, 1, 7)
    camera.updateProjectionMatrix()
    camera.rotation.y = Math.atan2(-delta.x, -delta.z) + offsetX
    camera.rotation.x = clamp(Math.atan2(delta.y, Math.hypot(delta.x, delta.z)) + offsetY, -1.52, 1.52)
  }
  function focusOn(on) {
    focus = on
    offsetX = offsetY = 0
    $('focus').classList.toggle('active', on)
    if (on) aimFace()
    else {
      camera.zoom = 1
      camera.updateProjectionMatrix()
    }
  }
  const quality = $('quality')
  quality.value = localStorage.quality || (navigator.maxTouchPoints ? 'medium' : 'high')
  function resize() {
    camera.aspect = innerWidth / innerHeight
    camera.fov = camera.aspect < 1 ? 63 : 51
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      Math.min(devicePixelRatio, { low: 0.78, medium: 1.15, high: 1.8 }[quality.value]),
    )
    renderer.setSize(innerWidth, innerHeight, false)
    const n = quality.value === 'high' ? 2048 : 1024
    if (sun.shadow.mapSize.x !== n) {
      sun.shadow.mapSize.set(n, n)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    }
    renderer.shadowMap.enabled = quality.value !== 'low'
  }
  resize()
  window.onresize = resize
  quality.onchange = () => {
    localStorage.quality = quality.value
    resize()
  }
  let slow = false,
    held = null,
    duck = false,
    run = false,
    base = 0,
    vy = 0,
    clock = 0,
    notice = 0,
    audio
  const velocity = new V()
  function direction() {
    return camera.getWorldDirection(new V())
  }
  function target() {
    const dir = direction(),
      origin = camera.position
    let best = null,
      score = Infinity
    for (const obj of [...props, ...npc.body.parts]) {
      const delta = new V().copy(obj.body.worldCom()).sub(origin)
      const depth = delta.dot(dir)
      if (depth < 0 || depth > 3.65) continue
      const dist = delta.addScaledVector(dir, -depth).length()
      const weight = dist / (obj.size || 0.24) + depth * 0.18
      if (dist < (obj.size || 0.22) + depth * 0.07 && weight < score) {
        score = weight
        best = obj
      }
    }
    return best
  }
  function message(s) {
    $('hint').textContent = s
    notice = performance.now() + 1400
  }
  function sound() {
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!Audio) return
    audio ??= new Audio()
    audio.resume().catch(() => {})
    const o = audio.createOscillator(),
      g = audio.createGain()
    o.type = 'sine'
    o.frequency.value = 1050
    o.frequency.exponentialRampToValueAtTime(1580, audio.currentTime + 0.17)
    o.connect(g)
    g.connect(audio.destination)
    g.gain.value = 0.07
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.3)
    o.start()
    o.stop(audio.currentTime + 0.31)
  }
  function strike(power, screen) {
    if (held) {
      message('Сначала отпустите предмет')
      return
    }
    if (pending || npc.phase === 'fall' || npc.phase === 'rise' || npc.trauma.wait > 0) return
    camera.updateMatrixWorld(true)
    const dir = screen
      ? new V(screen.x, screen.y, 0.5).unproject(camera).sub(camera.position).normalize()
      : direction()
    const hit = pick(npc.root, camera.position, dir, 1.8)
    if (!hit) {
      message(
        npc.root.position.distanceTo(camera.position.clone().setY(npc.root.position.y)) > 1.91
          ? 'Подойдите ближе · до 1,8 м'
          : 'Промах',
      )
      return
    }
    const obstruction = world.castRay(
      new R.Ray(camera.position, dir),
      hit.distance,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (col) => !npc.body.parts.some((p) => p.col.handle === col.handle),
    )
    if (obstruction) {
      message('Путь закрыт')
      return
    }
    fist.swing(dir)
    pending = { hit, dir, power, ticks: 6 }
  }
  function contactStrike() {
    const { hit, dir, power } = pending
    pending = null
    const result = npc.strike(hit, dir, power)
    if (!result) return
    const row = document.createElement('li')
    row.textContent = [
      result.label,
      result.event,
      npc.trauma.down === 'ko' ? 'Нокаут' : npc.trauma.down === 'kd' ? 'Нокдаун' : '',
    ]
      .filter(Boolean)
      .join(' · ')
    $('history').prepend(row)
    if ($('history').children.length > 8) $('history').lastChild.remove()
    const label = document.createElement('b')
    label.textContent = result.label
    $('result').replaceChildren(label, document.createTextNode(result.event))
    resultUntil = performance.now() + 2300
    notice = 0
    $('hint').textContent = ''
    if (npc.trauma.down && focus) {
      focusOn(false)
      camera.rotation.x = -0.24
    }
  }
  function act(id, duration = 0, screen = null) {
    const t = target(),
      dir = direction()
    switch (id) {
      case 'focus':
        focusOn(!focus)
        break
      case 'strike':
        strike(clamp(duration / 620, 0, 1), screen)
        break
      case 'gear':
        $('settings').showModal()
        break
      case 'slow':
        slow = !slow
        $('slow').lastChild.textContent = slow ? '¼×' : '1×'
        break
      case 'reset':
        npc.reset()
        fist.reset()
        pending = null
        $('history').replaceChildren()
        $('result').textContent = ''
        $('condition').textContent = ''
        aimFace()
        message('NPC восстановлен')
        break
      case 'run':
        run = !run
        break
      case 'duck':
        duck = !duck
        break
      case 'jump':
        if (base <= ground(camera.position.x, camera.position.z) + 0.01 && vy <= 0) vy = 4.35
        break
      case 'use':
        if (t?.size) t.body.applyImpulse(dir.multiplyScalar(t.body.mass() * 1.25), true)
        else {
          sound()
          npc.hear(camera.position)
          message('Свист')
        }
        break
      case 'grab':
        if (held) held = null
        else if (t?.size) held = t
        else message('Наведите прицел на мяч или ящик')
        break
      case 'push': {
        const power = 0.69 + clamp(duration / 620, 0, 1) * 1.84
        if (held || t?.size) {
          const p = held || t
          p.body.setLinvel(dir.multiplyScalar(3 + power * 3), true)
          held = null
        } else if (t) {
          npc.push(dir, power, t.name)
          if (npc.phase === 'stumble') message('Удерживайте для сильного толчка')
        } else message('Подойдите ближе и наведите прицел')
        break
      }
    }
    for (const [id, value] of Object.entries({ duck, run, slow, grab: held }))
      $(id).classList.toggle('active', !!value)
  }
  const { keys, stick } = controls(act, (dx, dy) => {
    const speed = ($('sense').value * 1.52) / innerHeight
    if (focus) {
      offsetX = clamp(offsetX - (dx * speed) / camera.zoom, -0.65, 0.65)
      offsetY = clamp(offsetY - (dy * speed) / camera.zoom, -0.8, 0.8)
      aimFace()
      return
    }
    camera.rotation.y -= dx * speed
    camera.rotation.x = clamp(camera.rotation.x - dy * speed, -1.47, 1.47)
  })
  function update() {
    const dt = step,
      c = camera.position
    const input = new V(stick.x + +!!keys.KeyD - +!!keys.KeyA, 0, stick.y + +!!keys.KeyS - +!!keys.KeyW)
    input
      .clampLength(0, 1)
      .applyAxisAngle(new V(0, 1, 0), camera.rotation.y)
      .multiplyScalar(duck ? 1.41 : run || keys.ShiftLeft ? 5 : 2.55)
    velocity.lerp(input, 0.21)
    const next = c.clone().addScaledVector(velocity, dt)
    function obstacle(point, size) {
      const offset = next.clone().sub(point).setY(0)
      if (offset.length() < size) next.addScaledVector(offset.normalize(), size - offset.length())
    }
    if (npc.phase !== 'fall') obstacle(npc.root.position, 0.47)
    for (const p of props) {
      const a = p.body.translation()
      if (p !== held && a.y + p.size > base && a.y - p.size < c.y + 0.08) obstacle(a, p.size + 0.24)
    }
    const [l, h, b, f] = bounds
    next.x = clamp(next.x, l + 0.34, h - 0.34)
    next.z = clamp(next.z, b + 0.4, f - 0.34)
    if (ground(next.x, next.z) - base > 0.25) next.x = c.x
    if (
      next.z < -0.76 &&
      next.z > -5.8 &&
      [2.67, 5.53].some((x) => Math.abs(next.x - x) < 0.18) &&
      base < ground(4, next.z) + 0.92
    ) {
      if (c.z >= -0.76) next.z = c.z
      else next.x = c.x
    }
    c.x = next.x
    c.z = next.z
    const floor = ground(c.x, c.z)
    vy -= 9.81 * dt
    base += vy * dt
    if (base < floor) {
      base = floor
      vy = 0
    }
    clock += dt * velocity.length() * 4
    c.y = T.MathUtils.damp(
      c.y,
      base + (duck ? 0.94 : 1.47) + Math.sin(clock) * 0.012 * velocity.length(),
      19,
      dt,
    )
    if (held) {
      const delta = c
        .clone()
        .addScaledVector(direction(), 1.1 + held.size)
        .sub(held.body.translation())
      held.body.setLinvel(delta.multiplyScalar(10).clampLength(0, 10), true)
      held.body.setAngvel(new V(), true)
    }
    if (pending && --pending.ticks === 0) contactStrike()
    npc.tick(dt, c)
    world.step()
    npc.sync()
    if (focus && npc.phase === 'fall') focusOn(false)
    aimFace()
    fist.tick(dt)
    const state = npc.trauma.down
    const condition =
      state === 'ko'
        ? npc.trauma.sleep > 0
          ? 'НОКАУТ'
          : 'ПРИХОДИТ В СЕБЯ'
        : state === 'kd'
          ? 'НОКДАУН'
          : npc.phase === 'rise'
            ? 'ПОДНИМАЕТСЯ'
            : ''
    if ($('condition').textContent !== condition) $('condition').textContent = condition
  }
  const labels = [
    'Выносливость',
    'Усталость',
    'Страх',
    'Стресс',
    'Агрессия',
    'Боль',
    'Сознание',
    'Равновесие',
    'Сила мышц',
  ]
  let then = performance.now(),
    frames = 0,
    since = then,
    acc = 0
  function frame(now) {
    const elapsed = Math.min(0.1, (now - then) / 1000)
    then = now
    if (!$('settings').open) acc += elapsed * (slow ? 0.25 : 1)
    while (acc >= step) {
      update()
      acc -= step
    }
    for (const p of props) {
      const { x, y, z } = p.body.translation()
      p.mesh.position.set(x, y, z)
      p.mesh.quaternion.copy(p.body.rotation())
      const g = ground(x, z)
      p.shadow.position.set(x, g + 0.005, z)
      p.shadow.material.opacity = clamp(0.65 - (y - g - p.size), 0, 0.68)
    }
    if (now > resultUntil && $('result').textContent) $('result').textContent = ''
    if (now > notice) $('hint').textContent = ''
    frames++
    if (now - since > 600) {
      $('fps').textContent =
        ((1000 * frames) / (now - since)).toFixed((1000 * frames) / (now - since) < 1 ? 1 : 0) + ' FPS'
      frames = 0
      since = now
      $('status').textContent = $('stats').checked
        ? Object.values(npc.state)
            .map((v, i) => labels[i].padEnd(14) + Math.round(v * 100) + '%')
            .join('\n')
        : ''
    }
    renderer.render(scene, camera)
    requestAnimationFrame(frame)
  }
  if (import.meta.env.DEV)
    window.lab = { scene, npc, world, props, camera, act, target, update, renderer }
  update()
  frame(performance.now())
  $('load').remove()
}
start().catch((e) => {
  console.error(e)
  $('load').textContent = 'Ошибка запуска · ' + e.message
})
