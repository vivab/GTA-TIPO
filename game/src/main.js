import { defend } from './defense.js'
import { copyRig, fight, scanner, report } from './actors.js'
import { status } from './health.js'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import R from '@dimforge/rapier3d-compat'
import { Drops } from './drops.js'
import { Carry } from './carry.js'
import { propNames } from './contacts.js'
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
  const { props, sun, supports } = makeRoom(scene, world, R)
  let npc = new Person(scene, copyRig(gltf.scene, false), world, R, props, supports)
  scene.add(camera)
  const blood = new Drops(scene, npc)
  const fist = makeFist(npc.root, camera)
  const actors = [npc],
    tool = scanner(camera)
  fist.grip(tool)
  npc.blood = blood
  npc.id = 1
  let aimed = null,
    mode = null
  $('spawn').onclick = () => $('modes').showModal()
  $('inspect').onclick = () => {
    if (aimed) report(aimed)
  }
  $('clearRoom').onclick = () => location.reload()
  for (const key of ['peace', 'enemy', 'off'])
    $(key).onclick = () => {
      mode = key === 'off' ? null : key
      focusOn(false)
      tool.visible = !!mode
      if (mode && carry.held) {
        carry.grab(null)
        $('grab').classList.remove('active')
      }
      $('spawn').textContent = mode ? (mode === 'enemy' ? 'Агрессор' : 'Обычный') : '＋ NPC'
      $('modes').close()
      if (mode) message('Коснитесь пола для создания NPC')
    }
  function spawn(dir) {
    if (actors.length >= 4) return message('Лимит 4 NPC · меню генератора')
    const ray = new R.Ray(camera.position, dir)
    const result = world.castRay(ray, 12, true)
    if (!result) return message('Наведите на пол')
    const p = new V().copy(ray.pointAt(result.timeOfImpact))
    if (
      Math.abs(p.y) > 0.05 ||
      p.distanceTo(camera.position) < 1.77 ||
      actors.some((n) => n.b.pelvis.getWorldPosition(new V()).setY(0).distanceTo(p) < 1.15) ||
      props.some((o) => new V().copy(o.body.translation()).setY(0).distanceTo(p) < o.size + 0.41)
    )
      return message('Выберите свободное место на полу')
    const n = new Person(scene, copyRig(gltf.scene, mode === 'enemy'), world, R, props, supports)
    n.home = p.setY(0)
    n.hostile = mode === 'enemy'
    n.id = actors.length + 1
    n.reset()
    n.blood = new Drops(scene, n)
    n.onImpact = impact(n)
    actors.push(n)
    $('off').click()
    message('Создан NPC №' + n.id)
  }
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
  const carry = new Carry(camera, world, R, message)
  let slow = false,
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
    for (const obj of [...props, ...actors.flatMap((n) => n.body.parts)]) {
      if (obj.type === 'rod') {
        const time = obj.col.castRay(new R.Ray(origin, dir), 3.65, true)
        if (time >= 0) return obj
      }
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
    if (pending) return
    camera.updateMatrixWorld(true)
    const dir = screen
      ? new V(screen.x, screen.y, 0.5).unproject(camera).sub(camera.position).normalize()
      : direction()
    if (mode) return spawn(dir)
    if (carry.held) {
      carry.swing(power, dir)
      return
    }
    let hit, who
    for (const n of actors) {
      const h = pick(n.root, camera.position, dir, hit?.distance ?? 4.5)
      if (h) {
        who = n
        hit = h
      }
    }

    if (who?.trauma.wait > 0) return
    if (!hit || hit.distance > 1.8) {
      message(hit ? 'Подойдите ближе · до 1,8 м' : 'Промах')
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
      (col) => !who.body.parts.some((p) => p.col.handle === col.handle),
    )
    if (obstruction) {
      message('Путь закрыт')
      return
    }
    fist.swing(dir)
    npc = who
    pending = { who, hit, dir, power, ticks: 6 }
  }
  function contactStrike() {
    const { who, hit, dir, power } = pending
    pending = null
    who.strike(hit, dir, power)
  }
  function impact(npc) {
    return (result) => {
      const row = document.createElement('li')
      row.textContent = [
        actors.length > 1 ? '№' + npc.id : '',
        propNames[result.source],
        result.label,
        result.event,
        npc.health.dead
          ? 'Погиб'
          : npc.trauma.down === 'ko'
            ? 'Нокаут'
            : npc.trauma.down === 'kd'
              ? 'Нокдаун'
              : '',
      ]
        .filter(Boolean)
        .join(' · ')
      $('history').prepend(row)
      if ($('history').children.length > 8) $('history').lastChild.remove()
      const label = document.createElement('b')
      label.textContent = result.source ? propNames[result.source] + ' · ' + result.label : result.label
      $('result').replaceChildren(label, document.createTextNode(result.event))
      resultUntil = performance.now() + 2300
      notice = 0
      $('hint').textContent = ''
    }
  }
  npc.onImpact = impact(npc)
  function act(id, duration = 0, screen = null) {
    const t = target(),
      dir = direction()
    switch (id) {
      case 'focus':
        if (mode) $('off').click()
        if (!focus && aimed) npc = aimed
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
        npc = aimed || npc
        npc.reset()
        fist.reset()
        npc.blood.reset()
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
        carry.grab(t)
        break
      case 'push': {
        const power = 0.69 + clamp(duration / 620, 0, 1) * 1.84
        if (carry.held) {
          carry.launch(3 + power * 3)
        } else if (t?.size) {
          t.body.setLinvel(dir.multiplyScalar(3 + power * 3), true)
        } else if (t) {
          npc = actors.find((n) => n.body.parts.includes(t)) || npc
          npc.push(dir, power, t.name)
          if (npc.phase === 'stumble') message('Удерживайте для сильного толчка')
        } else message('Подойдите ближе и наведите прицел')
        break
      }
    }
    for (const [id, value] of Object.entries({ duck, run, slow, grab: carry.held }))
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
    for (const npc of actors) if (npc.phase !== 'fall') obstacle(npc.root.position, 0.47)
    for (const p of props) {
      const a = p.body.translation()
      if (p !== carry.held && a.y + p.size > base && a.y - p.size < c.y + 0.08)
        obstacle(a, p.size + 0.24)
    }
    const [l, h, b, f] = bounds
    next.x = clamp(next.x, l + 0.34, h - 0.34)
    next.z = clamp(next.z, b + 0.4, f - 0.34)
    if (base < 0.96 && next.z > -1.88 && next.z < -0.16 && Math.abs(next.x + 0.76) < 0.23) {
      if (Math.abs(c.x + 0.76) < 0.23) next.z = c.z
      else next.x = c.x
    }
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
    carry.update(dt)
    if (pending && --pending.ticks === 0) contactStrike()
    for (const n of actors) {
      fight(n, actors, dt)
      defend(n, actors, dt)
      n.tick(dt, c)
    }
    world.step()
    for (const n of actors) {
      n.sync()
      n.blood.tick(dt)
    }
    const rayHit = world.castRay(new R.Ray(c, direction()), 12, true)
    aimed = actors.find((n) => n.body.parts.some((p) => p.col.handle === rayHit?.collider.handle))
    $('inspect').hidden = !aimed
    if (aimed && !focus) npc = aimed
    aimFace()
    fist.tick(dt)
    const state = npc.trauma.down
    const condition = npc.grip.current?.latched
      ? 'ДЕРЖИТСЯ'
      : state === 'ko'
        ? npc.trauma.sleep > 0
          ? 'НОКАУТ'
          : 'ПРИХОДИТ В СЕБЯ'
        : state === 'kd'
          ? 'НОКДАУН'
          : npc.phase === 'rise'
            ? 'ПОДНИМАЕТСЯ'
            : ''
    const label =
      npc.health.dead || npc.phase === 'sit' || npc.health.prone
        ? status(npc)
        : npc.riseDelay > 0 && npc.trauma.sleep <= 0
          ? 'НОКДАУН'
          : condition
    if ($('condition').textContent !== label) $('condition').textContent = label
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
    if (!document.querySelector('dialog[open]')) acc += elapsed * (slow ? 0.25 : 1)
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
      if (p.type === 'rod') {
        const along = new V(0, 1, 0).applyQuaternion(p.mesh.quaternion)
        p.shadow.rotation.order = 'YXZ'
        p.shadow.rotation.y = -Math.atan2(along.z, along.x)
        p.shadow.scale.set(Math.max(0.12, Math.hypot(along.x, along.z)), 0.18, 1)
      }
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
    window.lab = {
      actors,
      blood,
      scene,
      npc,
      world,
      props,
      carry,
      camera,
      act,
      target,
      update,
      renderer,
    }
  update()
  frame(performance.now())
  $('load').remove()
}
start().catch((e) => {
  console.error(e)
  $('load').textContent = 'Ошибка запуска · ' + e.message
})
